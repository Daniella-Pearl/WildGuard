const { test, before, after } = require("node:test");
const assert = require("node:assert/strict");
const { spawn } = require("node:child_process");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

const ROOT = path.resolve(__dirname, "..");
let child;
let base;
let dataDir;
let adminCookie;

before(async () => {
  dataDir = fs.mkdtempSync(path.join(os.tmpdir(), "wildguard-public-"));
  const port = 41000 + Math.floor(Math.random() * 1000);
  base = `http://127.0.0.1:${port}`;
  child = spawn(process.execPath, [path.join(ROOT, "server.js")], {
    cwd: ROOT,
    env: {
      ...process.env,
      PORT: String(port),
      AT_MODE: "simulator",
      WG_DATA_DIR: dataDir,
    },
    stdio: ["ignore", "pipe", "pipe"],
  });
  child.stderr.on("data", (chunk) => process.stderr.write(chunk));
  let ready = false;
  for (let attempt = 0; attempt < 50; attempt += 1) {
    try {
      const response = await fetch(`${base}/api/health`);
      if (response.ok) {
        ready = true;
        break;
      }
    } catch {}
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  if (!ready) throw new Error("WildGuard server did not start");

  const signIn = await fetch(`${base}/api/auth/register`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      name: "Test Ranger",
      email: `ranger-${Date.now()}@example.com`,
      password: "password123",
      role: "ranger",
      park: "Queen Elizabeth National Park",
    }),
  });
  assert.equal(signIn.status, 200);
  adminCookie = String(signIn.headers.get("set-cookie") || "").split(";")[0];
});

after(() => {
  if (child) child.kill();
  if (dataDir) fs.rmSync(dataDir, { recursive: true, force: true });
});

async function post(pathname, payload, cookie) {
  const response = await fetch(`${base}${pathname}`, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      ...(cookie ? { cookie } : {}),
    },
    body: JSON.stringify(payload),
  });
  return { status: response.status, body: await response.json() };
}

function reportPayload(extra = {}) {
  return {
    type: "Wildlife near settlement",
    severity: "HIGH",
    park: "Queen Elizabeth National Park",
    zone: "Mweya",
    description: "Elephants close to the community path",
    channel: "PWA_PUBLIC",
    ...extra,
  };
}

test("public options provide parks and zones without a session", async () => {
  const response = await fetch(`${base}/api/auth/options`);
  assert.equal(response.status, 200);
  const body = await response.json();
  assert.ok(body.parks.includes("Queen Elizabeth National Park"));
  assert.ok(
    body.zones.some(
      (zone) =>
        zone.park === "Queen Elizabeth National Park" && zone.zone === "Mweya",
    ),
  );
});

test("public reports require a name and a valid phone", async () => {
  const missingPhone = await post("/api/public/incidents", reportPayload({ reporter: "Musa" }));
  assert.equal(missingPhone.status, 400);
  assert.match(missingPhone.body.error, /phone number/);

  const missingName = await post(
    "/api/public/incidents",
    reportPayload({ reporterPhone: "0755123456" }),
  );
  assert.equal(missingName.status, 400);
  assert.match(missingName.body.error, /name/);
});

test("a community member can report without an account and the report reaches staff", async () => {
  const created = await post(
    "/api/public/incidents",
    reportPayload({ reporter: "Musa the scout", reporterPhone: "0755123456" }),
  );
  assert.equal(created.status, 201);
  assert.equal(created.body.incident.channel, "PWA_PUBLIC");
  assert.equal(created.body.incident.reporterPhone, "+256755123456");
  assert.equal(created.body.incident.reporterUserId, null);

  const bootstrap = await (
    await fetch(`${base}/api/bootstrap`, { headers: { cookie: adminCookie } })
  ).json();
  assert.ok(
    bootstrap.incidents.some((item) => item.id === created.body.incident.id),
    "public report is missing from the staff workspace",
  );
});

test("verification rewards the public reporter on the phone they supplied", async () => {
  const created = await post(
    "/api/public/incidents",
    reportPayload({ reporter: "Amina the scout", reporterPhone: "0700999888" }),
  );
  assert.equal(created.status, 201);
  const verified = await post(
    `/api/incidents/${created.body.incident.id}/verify`,
    { actor: "Ranger Kim" },
    adminCookie,
  );
  assert.equal(verified.status, 200);
  assert.equal(verified.body.incident.status, "VERIFIED");
  assert.equal(verified.body.reward.phone, "+256700999888");
  assert.equal(verified.body.reward.status, "SIMULATED");
});

test("public reporting is rate limited per phone number", async () => {
  for (let index = 0; index < 5; index += 1) {
    const accepted = await post(
      "/api/public/incidents",
      reportPayload({
        reporter: "Rate limit tester",
        reporterPhone: "+256780000009",
        description: `Community report ${index + 1}`,
      }),
    );
    assert.equal(accepted.status, 201);
  }
  const rejected = await post(
    "/api/public/incidents",
    reportPayload({
      reporter: "Rate limit tester",
      reporterPhone: "+256780000009",
      description: "One report too many",
    }),
  );
  assert.equal(rejected.status, 429);
  assert.match(rejected.body.error, /Too many reports/);
});

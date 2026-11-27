const { test, before, after } = require("node:test");
const assert = require("node:assert/strict");
const { spawn } = require("node:child_process");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

const ROOT = path.resolve(__dirname, "..");
const children = [];
const sessionCookies = new Map();
let tempDir;
let sandboxBase;
let liveBase;
let logFile;
let modeFile;

async function startServer(name, env, preload = false) {
  const port = 40000 + children.length * 101 + Math.floor(Math.random() * 50);
  const base = `http://127.0.0.1:${port}`;
  const child = spawn(
    process.execPath,
    [
      ...(preload
        ? ["-r", path.join(ROOT, "test-support", "airtime-stub.js")]
        : []),
      path.join(ROOT, "server.js"),
    ],
    {
      cwd: ROOT,
      env: { ...process.env, PORT: String(port), WG_DATA_DIR: path.join(tempDir, name), ...env },
      stdio: ["ignore", "pipe", "pipe"],
    },
  );
  child.stderr.on("data", (chunk) => process.stderr.write(chunk));
  children.push(child);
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
  if (!ready) throw new Error(`${name} server did not start`);
  const signIn = await fetch(`${base}/api/auth/register`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      name: `Test ${name}`,
      email: `${name}-${Date.now()}@example.com`,
      password: "password123",
      role: "admin",
      park: "Queen Elizabeth National Park",
    }),
  });
  assert.equal(signIn.status, 200);
  sessionCookies.set(
    base,
    String(signIn.headers.get("set-cookie") || "").split(";")[0],
  );
  return base;
}

async function api(base, pathname, payload = {}) {
  const response = await fetch(`${base}${pathname}`, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      cookie: sessionCookies.get(base),
    },
    body: JSON.stringify(payload),
  });
  return { status: response.status, body: await response.json() };
}

before(async () => {
  tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "wildguard-airtime-"));
  logFile = path.join(tempDir, "airtime-calls.jsonl");
  modeFile = path.join(tempDir, "airtime-mode.txt");
  fs.writeFileSync(logFile, "");
  sandboxBase = await startServer(
    "sandbox",
    {
      AT_MODE: "sandbox",
      AT_SANDBOX_USERNAME: "sandbox",
      AT_SANDBOX_API_KEY: "test-key",
      AT_AIRTIME_REWARD_AMOUNT: "7000",
      WG_TEST_AIRTIME_LOG: logFile,
      WG_TEST_AIRTIME_MODE_FILE: modeFile,
    },
    true,
  );
  liveBase = await startServer("live", { AT_MODE: "live" });
});

after(() => {
  children.forEach((child) => child.kill());
  if (tempDir) fs.rmSync(tempDir, { recursive: true, force: true });
});

async function reportAndVerify(base, reporter) {
  const created = await api(base, "/api/incidents", {
    type: "Wildlife encounter",
    severity: "HIGH",
    park: "Queen Elizabeth National Park",
    zone: "Mweya",
    description: "Lion near the track",
    reporter,
    reporterPhone: "+256755123456",
    channel: "PWA",
  });
  assert.equal(created.status, 201);
  const verified = await api(
    base,
    `/api/incidents/${created.body.incident.id}/verify`,
    { actor: "Ranger Kim" },
  );
  assert.equal(verified.status, 200);
  return verified.body.reward;
}

test("sandbox verification posts a correctly formatted AT Airtime request", async () => {
  fs.writeFileSync(modeFile, "success");
  const reward = await reportAndVerify(sandboxBase, "Alice");
  assert.equal(reward.status, "SENT");
  assert.equal(reward.amount, 7000);
  assert.equal(reward.providerStatus, "Sent");
  assert.equal(reward.providerRequestId, "ATQid_test");
  const calls = fs
    .readFileSync(logFile, "utf8")
    .trim()
    .split("\n")
    .filter(Boolean)
    .map((line) => JSON.parse(line));
  const call = calls.at(-1);
  assert.match(call.url, /api\.sandbox\.africastalking\.com\/version1\/airtime\/send/);
  assert.equal(call.apiKey, "test-key");
  assert.equal(call.body.username, "sandbox");
  assert.deepEqual(JSON.parse(call.body.recipients), [
    { phoneNumber: "+256755123456", amount: "UGX 7000" },
  ]);
});

test("a provider rejection is recorded without losing the verification", async () => {
  fs.writeFileSync(modeFile, "fail");
  const reward = await reportAndVerify(sandboxBase, "Bob");
  assert.equal(reward.status, "FAILED");
  assert.match(reward.error, /Insufficient airtime balance/);
  const state = await (
    await fetch(`${sandboxBase}/api/bootstrap`, {
      headers: { cookie: sessionCookies.get(sandboxBase) },
    })
  ).json();
  const incident = state.incidents.find((item) => item.reporter === "Bob");
  assert.equal(incident.status, "VERIFIED");
});

test("live mode requires an explicit airtime opt-in before any dispatch", async () => {
  const reward = await reportAndVerify(liveBase, "Carol");
  assert.equal(reward.status, "AWAITING_LIVE_OPT_IN");
  assert.match(reward.note, /AT_LIVE_AUTO_AIRTIME=true/);
  const approved = await api(liveBase, "/api/rewards/approve", {
    id: reward.id,
    actor: "Admin",
  });
  assert.equal(approved.body.reward.status, "AWAITING_LIVE_OPT_IN");
});

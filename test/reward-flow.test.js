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
let cookie;

before(async () => {
  dataDir = fs.mkdtempSync(path.join(os.tmpdir(), "wildguard-reward-"));
  const port = 39000 + Math.floor(Math.random() * 1000);
  base = `http://127.0.0.1:${port}`;
  child = spawn(process.execPath, [path.join(ROOT, "server.js")], {
    cwd: ROOT,
    env: {
      ...process.env,
      PORT: String(port),
      AT_MODE: "simulator",
      WG_DATA_DIR: dataDir,
      AT_VERIFIER_NUMBERS: "+256700000001",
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
      name: "Test Admin",
      email: `admin-${Date.now()}@example.com`,
      password: "password123",
      role: "admin",
      park: "Queen Elizabeth National Park",
    }),
  });
  assert.equal(signIn.status, 200);
  cookie = String(signIn.headers.get("set-cookie") || "").split(";")[0];
});

after(() => {
  if (child) child.kill();
  if (dataDir) fs.rmSync(dataDir, { recursive: true, force: true });
});

async function api(pathname, payload = {}, headers = {}, session = cookie) {
  const response = await fetch(`${base}${pathname}`, {
    method: "POST",
    headers: { "content-type": "application/json", cookie: session, ...headers },
    body: JSON.stringify(payload),
  });
  return { status: response.status, body: await response.json() };
}

async function registerAccount(prefix, role, phone = "") {
  const signUp = await fetch(`${base}/api/auth/register`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      name: `${prefix} ${role}`,
      email: `${prefix}-${Date.now()}-${Math.random().toString(16).slice(2)}@example.com`,
      password: "password123",
      role,
      park: "Queen Elizabeth National Park",
      ...(phone ? { phone } : {}),
    }),
  });
  assert.equal(signUp.status, 200);
  return String(signUp.headers.get("set-cookie") || "").split(";")[0];
}

async function snapshot() {
  const response = await fetch(`${base}/api/bootstrap`, {
    headers: { cookie },
  });
  return response.json();
}

async function report(extra = {}) {
  const result = await api("/api/incidents", {
    type: "Wildlife near lodge",
    severity: "HIGH",
    park: "Queen Elizabeth National Park",
    zone: "Mweya",
    description: "Elephant close to the track",
    channel: "PWA",
    ...extra,
  });
  assert.equal(result.status, 201);
  return result.body.incident;
}

async function ussd(sessionId, phoneNumber, text) {
  const result = await api("/api/ussd", { sessionId, phoneNumber, text });
  assert.equal(result.status, 200);
  return result.body.response;
}

test("PWA verification automatically records the reporter's airtime reward", async () => {
  const incident = await report({ reporter: "Alice", reporterPhone: "0755123456" });
  const verified = await api(`/api/incidents/${incident.id}/verify`, {
    actor: "Ranger Kim",
  });
  assert.equal(verified.status, 200);
  assert.equal(verified.body.incident.status, "VERIFIED");
  assert.equal(verified.body.reward.status, "SIMULATED");
  assert.equal(verified.body.reward.phone, "+256755123456");
  assert.equal(verified.body.reward.amount, 5000);
  assert.equal(verified.body.reward.incidentId, incident.id);
});

test("a community reporter without a guest record is rewarded on their account phone", async () => {
  const communitySession = await registerAccount(
    "Musa",
    "reporter",
    "0755666777",
  );
  const created = await api(
    "/api/incidents",
    {
      type: "Road / trail hazard",
      severity: "HIGH",
      park: "Queen Elizabeth National Park",
      zone: "Mweya",
      description: "Broken bridge on the community path",
      reporter: "Musa the scout",
      channel: "PWA",
    },
    {},
    communitySession,
  );
  assert.equal(created.status, 201);
  assert.ok(created.body.incident.reporterUserId, "reporter account was not linked to the report");
  assert.equal(created.body.incident.reporterPhone, "+256755666777");

  const verified = await api(`/api/incidents/${created.body.incident.id}/verify`, {
    actor: "Ranger Kim",
  });
  assert.equal(verified.status, 200);
  assert.equal(verified.body.reward.phone, "+256755666777");
  assert.equal(verified.body.reward.status, "SIMULATED");
});

test("a phone typed on the report overrides the account phone", async () => {
  const communitySession = await registerAccount(
    "Amina",
    "reporter",
    "0744111222",
  );
  const created = await api(
    "/api/incidents",
    {
      type: "Wildlife near settlement",
      severity: "MEDIUM",
      park: "Queen Elizabeth National Park",
      zone: "Kasenyi",
      description: "Buffalo near the community water point",
      reporter: "Amina the scout",
      reporterPhone: "0700999888",
      channel: "PWA",
    },
    {},
    communitySession,
  );
  assert.equal(created.status, 201);
  assert.equal(created.body.incident.reporterPhone, "+256700999888");

  const verified = await api(`/api/incidents/${created.body.incident.id}/verify`, {
    actor: "Ranger Kim",
  });
  assert.equal(verified.body.reward.phone, "+256700999888");
});

test("re-verifying an incident never creates a second reward", async () => {
  const before = await snapshot();
  const id = before.incidents.find((item) => item.reporter === "Alice").id;
  const retry = await api(`/api/incidents/${id}/verify`, { actor: "Ranger Kim" });
  assert.equal(retry.status, 409);
  const after = await snapshot();
  assert.equal(after.rewards.filter((item) => item.incidentId === id).length, 1);
});

test("a missing report phone falls back to the registered guest's contact", async () => {
  const registration = await api(
    "/api/guests",
    {
      name: "Bob",
      park: "Queen Elizabeth National Park",
      room: "21",
      contact: "0777888999",
      actor: "Admin",
    },
    { "x-demo-role": "admin" },
  );
  assert.equal(registration.status, 201);
  const incident = await report({ reporter: "Room 21" });
  const verified = await api(`/api/incidents/${incident.id}/verify`, {
    actor: "Ranger Kim",
  });
  assert.equal(verified.body.reward.phone, "+256777888999");
  assert.equal(verified.body.reward.status, "SIMULATED");
});

test("an unknown reporter gets a SKIPPED_NO_PHONE record that can be retried", async () => {
  const incident = await report({ reporter: "Anonymous tourist" });
  const verified = await api(`/api/incidents/${incident.id}/verify`, {
    actor: "Ranger Kim",
  });
  assert.equal(verified.body.reward.status, "SKIPPED_NO_PHONE");
  const retry = await api("/api/rewards/approve", {
    id: verified.body.reward.id,
    phone: "0700111222",
    actor: "Admin",
  });
  assert.equal(retry.status, 200);
  assert.equal(retry.body.reward.status, "SIMULATED");
  assert.equal(retry.body.reward.phone, "+256700111222");
});

test("USSD staff verification rewards the USSD reporter on their sender number", async () => {
  const reporterSession = "reporter-session";
  const steps = ["", "1", "1", "1", "1", "1", "Lion near the gate"];
  let lastReply = "";
  for (const text of steps)
    lastReply = await ussd(reporterSession, "+256755123456", text);
  assert.match(lastReply, /airtime reward on this number/);

  const incident = (await snapshot()).incidents.find(
    (item) => item.channel === "USSD",
  );
  assert.ok(incident, "USSD report was not saved");

  const staffSession = "staff-session";
  const staffSteps = ["", "3", "Ranger Ann", "1", incident.id];
  let staffReply = "";
  for (const text of staffSteps)
    staffReply = await ussd(staffSession, "+256700000001", text);
  assert.match(staffReply, /verified/);
  assert.match(staffReply, /airtime simulated/);

  const reward = (await snapshot()).rewards.find(
    (item) => item.incidentId === incident.id,
  );
  assert.equal(reward.status, "SIMULATED");
  assert.equal(reward.phone, "+256755123456");
});

test("all verified reports have exactly one airtime transaction", async () => {
  const state = await snapshot();
  const verified = state.incidents.filter((item) => item.status === "VERIFIED");
  assert.ok(verified.length >= 6);
  for (const incident of verified) {
    const rewards = state.rewards.filter(
      (item) => item.incidentId === incident.id,
    );
    assert.equal(rewards.length, 1, `${incident.id} should have one reward`);
  }
});

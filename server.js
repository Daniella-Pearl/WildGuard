const http = require("node:http");
const fs = require("node:fs");
const path = require("node:path");
const crypto = require("node:crypto");

const ROOT = __dirname;
function loadEnvFile(file) {
  if (!fs.existsSync(file)) return;
  for (const line of fs.readFileSync(file, "utf8").split(/\r?\n/)) {
    const match = line.match(
      /^\s*(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)\s*$/,
    );
    if (!match || process.env[match[1]] !== undefined) continue;
    let value = match[2].trim();
    if (
      (value.startsWith('"') && value.endsWith('"')) ||
      (value.startsWith("'") && value.endsWith("'"))
    ) {
      const quote = value[0];
      value = value.slice(1, -1);
      if (quote === '"')
        value = value.replace(/\\n/g, "\n").replace(/\\r/g, "\r");
    } else {
      value = value.replace(/\s+#.*$/, "").trim();
    }
    process.env[match[1]] = value;
  }
}
loadEnvFile(path.join(ROOT, ".env"));
const DATA_DIR = process.env.WG_DATA_DIR
  ? path.resolve(process.env.WG_DATA_DIR)
  : path.join(ROOT, "data");
const DB_FILE = path.join(DATA_DIR, "demo-db.json");
const PORT = Number(process.env.PORT || 3000);
const AT_MODE = process.env.AT_MODE || "simulator";
const DEMO = AT_MODE !== "live";
fs.mkdirSync(DATA_DIR, { recursive: true });
function loadJSON(file, fallback) {
  try {
    return JSON.parse(fs.readFileSync(path.join(ROOT, file), "utf8"));
  } catch {
    return fallback;
  }
}
const loadZonesFromConfig = () => {
  const configured = loadJSON("config/zones.json", null);
  // An explicitly empty zones.json is respected; otherwise fall back to the
  // bundled example so the map and report forms work after a fresh clone.
  return Array.isArray(configured)
    ? configured
    : loadJSON("config/zones.example.json", []);
};
const loadContactsFromConfig = () => loadJSON("config/contacts.json", []);
const loadGuestsFromConfig = () => loadJSON("config/guests.json", []);

const iso = (offset = 0) => new Date(Date.now() - offset).toISOString();
function emptyDB() {
  return {
    incidents: [],
    sos: [],
    notifications: [],
    checkins: [],
    rewards: [],
    audit: [],
    ussdSessions: [],
    ussdActivity: [],
    smsLog: [],
    zones: loadZonesFromConfig(),
    contacts: loadContactsFromConfig(),
    guests: loadGuestsFromConfig(),
    stayBookings: [],
    users: [],
    authSessions: [],
  };
}
let db;
try {
  db = JSON.parse(fs.readFileSync(DB_FILE, "utf8"));
} catch {
  db = emptyDB();
  persist();
}
// Drop the original bundled demo records from existing local databases while
// preserving any records submitted by users. Zones and contacts come only from
// the administrator's config files.
db.incidents = (db.incidents || []).filter((x) => !/^WG-240[1-4]$/.test(x.id));
db.sos = (db.sos || []).filter((x) => x.id !== "SOS-018");
db.rewards = (db.rewards || []).filter((x) => x.id !== "RW-008");
db.zones = loadZonesFromConfig();
db.contacts = loadContactsFromConfig();
// Preserve the persisted guest list, including an intentionally empty list.
// Older databases without a guests field are initialized from config once.
if (!Array.isArray(db.guests)) db.guests = loadGuestsFromConfig();
db.stayBookings = db.stayBookings || [];
db.doorKnocks = db.doorKnocks || [];
db.ussdSessions = db.ussdSessions || [];
db.ussdActivity = db.ussdActivity || [];
db.users = db.users || [];
db.authSessions = db.authSessions || [];

persist();

function persist() {
  fs.writeFileSync(DB_FILE, JSON.stringify(db, null, 2));
}
function audit(action, actor = "Demo user", target = "system") {
  db.audit.unshift({
    id: crypto.randomUUID(),
    action,
    actor,
    target,
    at: iso(),
  });
  db.audit = db.audit.slice(0, 200);
}
const accountRoles = new Set(["admin", "ranger", "lodge", "security", "guide", "reporter", "guest"]);
function publicUser(user) {
  return {
    id: user.id,
    name: user.name,
    email: user.email,
    role: user.role,
    park: user.park,
    phone: user.phone || "",
  };
}
function cookieValue(req, name) {
  const cookies = String(req.headers.cookie || "").split(";");
  const entry = cookies.map((part) => part.trim()).find((part) => part.startsWith(`${name}=`));
  return entry ? decodeURIComponent(entry.slice(name.length + 1)) : "";
}
function accountForRequest(req) {
  const token = cookieValue(req, "wg_session");
  if (!token) return null;
  const tokenHash = crypto.createHash("sha256").update(token).digest("hex");
  const session = db.authSessions.find((item) => item.tokenHash === tokenHash && item.expiresAt > Date.now());
  return session ? db.users.find((user) => user.id === session.userId) || null : null;
}
function sessionCookie(token, req, maxAge = 2592000) {
  return `wg_session=${encodeURIComponent(token)}; HttpOnly; SameSite=Lax; Path=/; Max-Age=${maxAge}${req.headers["x-forwarded-proto"] === "https" ? "; Secure" : ""}`;
}
function issueSession(user, req, res) {
  const token = crypto.randomBytes(32).toString("hex");
  db.authSessions = db.authSessions.filter((item) => item.expiresAt > Date.now());
  db.authSessions.push({
    tokenHash: crypto.createHash("sha256").update(token).digest("hex"),
    userId: user.id,
    expiresAt: Date.now() + 30 * 24 * 60 * 60 * 1000,
  });
  persist();
  return send(res, 200, { user: publicUser(user) }, { "Set-Cookie": sessionCookie(token, req) });
}
function configuredParks() {
  return [...new Set([
    ...db.zones.map((zone) => zone.park),
    ...db.guests.map((guest) => guest.park),
  ].filter(Boolean))].sort();
}
function send(res, status, data, headers = {}) {
  res.writeHead(status, {
    "Content-Type": "application/json; charset=utf-8",
    "Access-Control-Allow-Origin": "*",
    "Access-Control-Allow-Headers": "Content-Type, X-Demo-Role",
    "Access-Control-Allow-Methods": "GET,POST,PATCH,OPTIONS",
    ...headers,
  });
  res.end(JSON.stringify(data));
}
function body(req) {
  return new Promise((resolve, reject) => {
    let raw = "";
    req.on("data", (x) => {
      raw += x;
      if (raw.length > 2e6) reject(new Error("Request too large"));
    });
    req.on("end", () => {
      try {
        const type = String(req.headers?.["content-type"] || "");
        resolve(
          raw
            ? type.includes("application/x-www-form-urlencoded")
              ? Object.fromEntries(new URLSearchParams(raw))
              : JSON.parse(raw)
            : {},
        );
      } catch {
        reject(new Error("Invalid request body"));
      }
    });
  });
}
function formBody(values) {
  return new URLSearchParams(
    Object.entries(values)
      .filter(([, v]) => v !== undefined && v !== null)
      .map(([k, v]) => [k, String(v)]),
  ).toString();
}
async function atRequest(url, values) {
  const mode = url.includes("sandbox") ? "sandbox" : "live";
  const credentials =
    mode === "live"
      ? {
          username: process.env.AT_LIVE_USERNAME || "",
          apiKey: process.env.AT_LIVE_API_KEY || "",
        }
      : {
          username:
            process.env.AT_SANDBOX_USERNAME || process.env.AT_USERNAME || "",
          apiKey:
            process.env.AT_SANDBOX_API_KEY || process.env.AT_API_KEY || "",
        };
  if (!credentials.username || !credentials.apiKey)
    throw new Error(
      `Set AT_${mode.toUpperCase()}_USERNAME and AT_${mode.toUpperCase()}_API_KEY on the server first.`,
    );
  if (mode === "live" && credentials.username.toLowerCase() === "sandbox")
    throw new Error(
      "Live API calls require your production application username, not the Sandbox username.",
    );
  const response = await fetch(url, {
    method: "POST",
    headers: {
      apiKey: credentials.apiKey,
      Accept: "application/json",
      "Content-Type": "application/x-www-form-urlencoded",
    },
    body: formBody({ username: credentials.username, ...values }),
  });
  const text = await response.text();
  let result;
  try {
    result = JSON.parse(text);
  } catch {
    result = { raw: text };
  }
  if (!response.ok)
    throw new Error(
      result?.SMSMessageData?.Message ||
        result?.errorMessage ||
        `Africa's Talking returned HTTP ${response.status}`,
    );
  return result;
}
function normalizeGuestPhone(value) {
  let phone = String(value || "").trim().replace(/[\s().-]/g, "");
  if (/^0\d{9}$/.test(phone)) phone = `+256${phone.slice(1)}`;
  else if (/^256\d{9}$/.test(phone)) phone = `+${phone}`;
  return /^\+[1-9]\d{7,14}$/.test(phone) ? phone : "";
}

const AIRTIME_ENDPOINTS = {
  sandbox: "https://api.sandbox.africastalking.com/version1/airtime/send",
  live: "https://api.africastalking.com/version1/airtime/send",
};
const DEFAULT_AIRTIME_REWARD_UGX = 5000;
function configuredAirtimeAmount() {
  const amount = Number(process.env.AT_AIRTIME_REWARD_AMOUNT);
  // Uganda networks accept UGX 50–200,000; the UI caps manual amounts at 50,000.
  return Number.isFinite(amount) && amount > 0
    ? Math.min(50000, Math.max(50, Math.round(amount)))
    : DEFAULT_AIRTIME_REWARD_UGX;
}
function reporterPhoneFor(incident) {
  // 1. A phone captured on the report itself (typed in the PWA or supplied by
  //    the USSD/SMS sender) is always authoritative.
  const supplied = normalizeGuestPhone(
    incident.reporterPhone || incident.phoneNumber || "",
  );
  if (supplied) return supplied;
  // 2. Any signed-in reporter — community member, guide, staff or guest —
  //    can be rewarded through the phone stored on their account.
  if (incident.reporterUserId) {
    const reporterAccount = db.users.find(
      (user) => user.id === incident.reporterUserId,
    );
    const accountPhone = normalizeGuestPhone(reporterAccount?.phone || "");
    if (accountPhone) return accountPhone;
  }
  // 3. Last resort: an older report may only name a registered guest by
  //    name or room, with no phone captured on the report or account.
  const reporter = String(incident.reporter || "")
    .trim()
    .toLocaleLowerCase();
  if (!reporter) return "";
  const guest = db.guests.find((candidate) => {
    if (
      incident.park &&
      String(candidate.park || "").toLocaleLowerCase() !==
        String(incident.park).toLocaleLowerCase()
    )
      return false;
    return [candidate.name, candidate.room, candidate.room && `Room ${candidate.room}`]
      .filter(Boolean)
      .some(
        (value) => String(value).trim().toLocaleLowerCase() === reporter,
      );
  });
  return guest ? normalizeGuestPhone(guest.contact) : "";
}
// One reward per incident. All verification channels (PWA, USSD and SMS) call
// this, so a verified report always produces a single airtime transaction.
async function rewardVerifiedIncident(incident, actor = "System", existing = null) {
  if (!incident || incident.status !== "VERIFIED") return existing;
  let reward = existing;
  if (!reward) {
    const duplicate = db.rewards.find((item) => item.incidentId === incident.id);
    if (duplicate) return duplicate;
    reward = {
      id: ref("RW"),
      reference: ref("REW"),
      reporter: incident.reporter || "Anonymous",
      incidentId: incident.id,
      phone: reporterPhoneFor(incident),
      amount: configuredAirtimeAmount(),
      currency: "UGX airtime",
      channel: "AIRTIME",
      mode: AT_MODE,
      actor,
      createdAt: iso(),
    };
  }
  const finish = (status, extra = {}) => {
    Object.assign(reward, extra, { status, updatedAt: iso() });
    if (!existing) db.rewards.unshift(reward);
    audit(`Airtime reward ${status.toLowerCase()}`, actor, reward.reference);
    persist();
    return reward;
  };
  if (!reward.phone)
    return finish("SKIPPED_NO_PHONE", {
      error: "No phone number on the report, the reporter's account, or a matching guest contact.",
    });
  if (AT_MODE === "simulator")
    return finish("SIMULATED", {
      note: "Simulator mode: no airtime was transferred.",
    });
  if (AT_MODE === "live" && process.env.AT_LIVE_AUTO_AIRTIME !== "true")
    return finish("AWAITING_LIVE_OPT_IN", {
      note: "Set AT_LIVE_AUTO_AIRTIME=true to enable live airtime dispatch.",
    });
  try {
    const result = await atRequest(AIRTIME_ENDPOINTS[AT_MODE], {
      recipients: JSON.stringify([
        { phoneNumber: reward.phone, amount: `UGX ${reward.amount}` },
      ]),
      requestMetadata: JSON.stringify({
        incidentId: incident.id,
        reference: reward.reference,
      }),
    });
    const entry = Array.isArray(result?.responses) ? result.responses[0] : null;
    const sent = entry?.status === "Sent";
    const extra = {
      providerResult: result,
      providerStatus: entry?.status || result?.status || null,
      providerRequestId:
        entry?.requestId && entry.requestId !== "None" ? entry.requestId : null,
    };
    if (!sent)
      extra.error = String(
        entry?.errorMessage ||
          result?.errorMessage ||
          "Africa's Talking rejected the airtime request.",
      );
    return finish(sent ? "SENT" : "FAILED", extra);
  } catch (error) {
    return finish("FAILED", { error: error.message });
  }
}
function rewardOutcomeText(reward) {
  if (!reward) return "";
  if (reward.status === "SENT")
    return `UGX ${reward.amount} airtime sent to ${reward.phone}.`;
  if (reward.status === "SIMULATED")
    return `UGX ${reward.amount} airtime simulated for ${reward.phone} (no transfer).`;
  if (reward.status === "SKIPPED_NO_PHONE")
    return "Airtime skipped: reporter has no phone number on file.";
  if (reward.status === "AWAITING_LIVE_OPT_IN")
    return `UGX ${reward.amount} reward queued for live dispatch.`;
  return `Airtime reward ${reward.status.toLowerCase()}; see the rewards page.`;
}
function liveControlAuthorized(req) {
  const expected = process.env.AT_LIVE_CONTROL_TOKEN || "";
  const received = String(req.headers?.["x-live-control-token"] || "");
  if (!expected || !received) return false;
  const expectedBytes = Buffer.from(expected);
  const receivedBytes = Buffer.from(received);
  return (
    expectedBytes.length === receivedBytes.length &&
    crypto.timingSafeEqual(expectedBytes, receivedBytes)
  );
}
function requireLiveControl(req, res) {
  if (AT_MODE !== "live" || liveControlAuthorized(req)) return false;
  send(res, 403, {
    error: "Live actions require the configured live control token.",
  });
  return true;
}
const DEAF_DOOR_KNOCK_RADIUS_KM = 5;
function zonePoint(park, zoneName) {
  const zone = db.zones.find((z) => z.park === park && z.zone === zoneName);
  if (!zone || zone.lat == null || zone.lng == null) return null;
  const lat = Number(zone.lat), lng = Number(zone.lng);
  return Number.isFinite(lat) && Number.isFinite(lng) ? { lat, lng } : null;
}
function recordPoint(record, zoneName) {
  if (record.lat != null && record.lng != null && record.lat !== "" && record.lng !== "") {
    const lat = Number(record.lat), lng = Number(record.lng);
    if (Number.isFinite(lat) && Number.isFinite(lng) && !(lat === 0 && lng === 0))
      return { lat, lng };
  }
  return zonePoint(record.park, zoneName || record.zone);
}
function distanceKm(a, b) {
  const radians = (degrees) => degrees * Math.PI / 180;
  const dLat = radians(b.lat - a.lat), dLng = radians(b.lng - a.lng);
  const h = Math.sin(dLat / 2) ** 2 +
    Math.cos(radians(a.lat)) * Math.cos(radians(b.lat)) * Math.sin(dLng / 2) ** 2;
  return 6371 * 2 * Math.atan2(Math.sqrt(h), Math.sqrt(1 - h));
}
function guestIncidentDistanceKm(guest, incident) {
  if (guest.park !== incident.park) return null;
  const guestZone = guest.lodgingZone || guest.zone;
  if (guestZone && guestZone === incident.zone) return 0;
  const guestPoint = recordPoint(guest, guestZone);
  const incidentPoint = recordPoint(incident, incident.zone);
  return guestPoint && incidentPoint ? distanceKm(guestPoint, incidentPoint) : null;
}
function createDoorKnocksForIncident(incident) {
  if (!["VERIFIED", "ESCALATED"].includes(incident.status)) return;
  const nearbyGuests = db.guests
    .map((guest) => ({ guest, distanceKm: guestIncidentDistanceKm(guest, incident) }))
    .filter(({ guest, distanceKm }) =>
      guest.accessibility === true && distanceKm !== null && distanceKm <= DEAF_DOOR_KNOCK_RADIUS_KM,
    );
  for (const { guest, distanceKm: distance } of nearbyGuests) {
    if (db.doorKnocks.some((task) => task.incidentId === incident.id && task.guestId === guest.id)) continue;
    db.doorKnocks.unshift({
      id: ref("DK"),
      incidentId: incident.id,
      guestId: guest.id,
      guestName: guest.name,
      room: guest.room,
      lodgingZone: guest.lodgingZone || guest.zone || "",
      zone: incident.zone,
      incidentType: incident.type,
      distanceKm: Math.round(distance * 10) / 10,
      status: "PENDING",
      createdAt: iso(),
      completedAt: null,
      completedBy: null,
    });
  }
}
function ref(prefix) {
  return `${prefix}-${String(Date.now()).slice(-5)}${crypto.randomInt(10, 99)}`;
}
async function notify(incident, critical = false) {
  const demoRecipients = db.contacts.filter(
    (c) => c.zone === incident.zone || incident.severity === "CRITICAL",
  );
  const guestRecipients = AT_MODE === "sandbox"
    ? [...new Map(db.guests
        .filter((guest) => guest.park === incident.park)
        .map((guest) => ({ guest, phone: normalizeGuestPhone(guest.contact) }))
        .filter(({ phone }) => phone)
        .map(({ guest, phone }) => [phone, { guest, phone }])).values()]
    : [];
  const liveRecipients = (process.env.AT_LIVE_RECIPIENTS || "")
    .split(",")
    .map((number) => number.trim())
    .filter((number) => /^\+[1-9]\d{7,14}$/.test(number));
  const liveAutoSms =
    AT_MODE === "live" && process.env.AT_LIVE_AUTO_NOTIFY === "true";
  const record = {
    id: crypto.randomUUID(),
    incidentId: incident.id,
    channel: "SMS",
    simulated: DEMO,
    status: AT_MODE === "sandbox"
      ? guestRecipients.length
        ? "PENDING_PROVIDER"
        : "NO_GUEST_NUMBERS"
      : DEMO
      ? demoRecipients.length
        ? "SIMULATED"
        : "NO_RECIPIENTS"
      : liveAutoSms
        ? liveRecipients.length
          ? "PENDING_PROVIDER"
          : "LIVE_RECIPIENTS_NOT_CONFIGURED"
        : "LIVE_AUTO_NOTIFY_DISABLED",
    recipients: AT_MODE === "sandbox"
      ? guestRecipients.map(({ guest }) => `${guest.name || `Room ${guest.room}`} · Room ${guest.room}`)
      : DEMO
      ? demoRecipients.map((x) => x.name)
      : liveAutoSms
        ? liveRecipients
        : [],
    message: `WILDGUARD ${incident.severity}: ${incident.type} at ${incident.zone}, ${incident.park}. ${incident.description} Follow local safety instructions. Ref ${incident.id}.`,
    createdAt: iso(),
  };
  db.notifications.unshift(record);
  createDoorKnocksForIncident(incident);

  if (AT_MODE === "sandbox" && guestRecipients.length) {
    const results = [];
    for (const { phone } of guestRecipients) {
      try {
        const result = await atRequest(
          "https://api.sandbox.africastalking.com/version1/messaging",
          { to: phone, message: record.message },
        );
        results.push({ to: phone, accepted: true, result });
      } catch (error) {
        results.push({ to: phone, accepted: false, error: error.message });
      }
    }
    record.providerResults = results;
    record.status = results.every((item) => item.accepted)
      ? "SUBMITTED_TO_PROVIDER"
      : results.some((item) => item.accepted)
        ? "PARTIALLY_SUBMITTED"
        : "PROVIDER_FAILED";
    persist();
  }

  if (liveAutoSms && liveRecipients.length) {
    const results = [];
    for (const to of liveRecipients) {
      try {
        const result = await atRequest(
          "https://api.africastalking.com/version1/messaging",
          {
            to,
            message: record.message,
            ...(process.env.AT_LIVE_SENDER_ID
              ? { from: process.env.AT_LIVE_SENDER_ID }
              : {}),
          },
        );
        results.push({ to, accepted: true, result });
      } catch (error) {
        results.push({ to, accepted: false, error: error.message });
      }
    }
    record.providerResults = results;
    record.status = results.every((item) => item.accepted)
      ? "SUBMITTED_TO_PROVIDER"
      : results.some((item) => item.accepted)
        ? "PARTIALLY_SUBMITTED"
        : "PROVIDER_FAILED";
    persist();
  }
  if (critical) {
    const voiceRecord = {
      ...record,
      id: crypto.randomUUID(),
      channel: "VOICE",
      message: DEMO
        ? "Simulated call queued for designated responders."
        : record.message,
    };
    if (DEMO) {
      voiceRecord.status = "SIMULATED";
    } else if (process.env.AT_LIVE_AUTO_VOICE === "true") {
      const recipients = liveRecipients;
      if (!process.env.AT_VOICE_NUMBER || !recipients.length) {
        voiceRecord.status = "LIVE_VOICE_CONFIGURATION_MISSING";
      } else {
        const callback = new URL(
          `${process.env.PUBLIC_BASE_URL || "http://localhost"}/callbacks/voice`,
        );
        if (process.env.AT_CALLBACK_TOKEN)
          callback.searchParams.set("token", process.env.AT_CALLBACK_TOKEN);
        callback.searchParams.set("message", record.message);
        const results = [];
        for (const to of recipients) {
          try {
            const result = await atRequest(
              "https://voice.africastalking.com/call",
              {
                from: process.env.AT_VOICE_NUMBER,
                to,
                callbackUrl: callback.toString(),
              },
            );
            results.push({ to, accepted: true, result });
          } catch (error) {
            results.push({ to, accepted: false, error: error.message });
          }
        }
        voiceRecord.providerResults = results;
        voiceRecord.status = results.every((item) => item.accepted)
          ? "SUBMITTED_TO_PROVIDER"
          : results.some((item) => item.accepted)
            ? "PARTIALLY_SUBMITTED"
            : "PROVIDER_FAILED";
      }
    } else {
      voiceRecord.status = "LIVE_AUTO_VOICE_DISABLED";
    }
    db.notifications.unshift(voiceRecord);
  }
  persist();
  return record;
}
async function sendGuestCatchupAlerts(guest) {
  if (AT_MODE !== "sandbox") return;
  const phone = normalizeGuestPhone(guest.contact);
  if (!phone) return;
  const active = db.incidents.filter((incident) =>
    incident.park === guest.park && ["VERIFIED", "ESCALATED"].includes(incident.status),
  );
  for (const incident of active) {
    const guestLabel = `${guest.name || `Room ${guest.room}`} · Room ${guest.room}`;
    const alreadySubmitted = db.notifications.some((notification) =>
      notification.channel === "SMS" && notification.incidentId === incident.id &&
      (
        (notification.providerResults || []).some((result) => result.to === phone && result.accepted) ||
        (notification.status === "PENDING_PROVIDER" && notification.recipients?.includes(guestLabel))
      ),
    );
    if (alreadySubmitted) continue;
    const record = {
      id: crypto.randomUUID(),
      incidentId: incident.id,
      channel: "SMS",
      simulated: true,
      status: "PENDING_PROVIDER",
      recipients: [guestLabel],
      message: `WILDGUARD ${incident.severity}: ${incident.type} at ${incident.zone}, ${incident.park}. ${incident.description} Follow local safety instructions. Ref ${incident.id}.`,
      providerResults: [],
      createdAt: iso(),
    };
    db.notifications.unshift(record);
    persist();
    try {
      const result = await atRequest(
        "https://api.sandbox.africastalking.com/version1/messaging",
        { to: phone, message: record.message },
      );
      record.providerResults.push({ to: phone, accepted: true, result });
      record.status = "SUBMITTED_TO_PROVIDER";
    } catch (error) {
      record.providerResults.push({ to: phone, accepted: false, error: error.message });
      record.status = "PROVIDER_FAILED";
    }
    persist();
  }
}
function createIncident(p, channel = "PWA", reporterAccount = null) {
  if (!p.type || !p.description)
    throw new Error("Type and description are required.");
  const z = db.zones.find((x) => x.zone === p.zone && x.park === p.park);
  const hasLat = p.lat !== null && p.lat !== undefined && p.lat !== "" && Number.isFinite(Number(p.lat));
  const hasLng = p.lng !== null && p.lng !== undefined && p.lng !== "" && Number.isFinite(Number(p.lng));
  const i = {
    id: ref("WG"),
    type: String(p.type).slice(0, 100),
    species: String(p.species || "").slice(0, 60),
    park: p.park ? String(p.park).slice(0, 100) : null,
    zone: p.zone ? String(p.zone).slice(0, 100) : null,
    severity: ["LOW", "MEDIUM", "HIGH", "CRITICAL"].includes(p.severity)
      ? p.severity
      : "MEDIUM",
    status: "PENDING_VERIFICATION",
    description: String(p.description).slice(0, 1000),
    lat: hasLat ? Number(p.lat) : (z?.lat ?? null),
    lng: hasLng ? Number(p.lng) : (z?.lng ?? null),
    reporter: String(p.reporter || reporterAccount?.name || "Anonymous"),
    reporterPhone:
      normalizeGuestPhone(
        p.reporterPhone || p.phone || reporterAccount?.phone || "",
      ) || null,
    reporterUserId: reporterAccount?.id || null,
    guestId: p.guestId || null,
    channel,
    createdAt: iso(),
    verifiedBy: null,
    verificationNotes: "",
    photo: p.photo || null,
    clientId: p.clientId || null,
  };
  if (i.clientId) {
    const existing = db.incidents.find((x) => x.clientId === i.clientId);
    if (existing) return existing;
  }
  db.incidents.unshift(i);
  audit("Incident submitted", i.reporter, i.id);
  persist();
  return i;
}
const USSD_MENU =
  "CON Welcome to WildGuard Access\n1. Report Wildlife / Trail Hazard\n2. Tourist Safety Check-In / SOS\n3. Staff Incident & Guest Check\n4. Park Safety & Emergency Info";
async function handleUssdCore({ sessionId, phoneNumber, text = "", source = "Africa's Talking" }) {
  if (!sessionId || !phoneNumber)
    throw new Error("sessionId and phoneNumber required.");
  let s = db.ussdSessions.find((x) => x.sessionId === sessionId);
  if (!s) {
    s = { sessionId, phoneNumber, step: "menu", draft: {}, createdAt: iso() };
    db.ussdSessions.push(s);
  }
  const parts = String(text).split("*").filter(Boolean);
  const last = parts.at(-1) || "";
  const stage = s.step;
  let recorded = "";
  let recordId = "";
  let response = "CON Invalid choice. Please try again.";
  const parks = ["Queen Elizabeth National Park", "Murchison Falls National Park", "Bwindi Impenetrable National Park"];
  const zones = {
    "Queen Elizabeth National Park": ["Mweya", "Ishasha", "Kasenyi", "Kyambura"],
    "Murchison Falls National Park": ["Paraa", "Bugungu", "Pakwach Gate", "Chobe"],
    "Bwindi Impenetrable National Park": ["Buhoma", "Ruhija", "Rushaga", "Nkuringo"],
  };
  const end = (message) => { response = `END ${message}`; };
  const ask = (message, next) => { s.step = next; response = `CON ${message}`; };
  const guestForRoom = (room) => db.guests.find((guest) =>
    String(guest.room || "").toLowerCase() === String(room).toLowerCase(),
  );
  const staffNumbers = (process.env.AT_VERIFIER_NUMBERS || "").split(",").map((x) => x.trim()).filter(Boolean);

  if (!last && s.step === "menu") {
    response = USSD_MENU;
  } else if (s.step === "menu") {
    if (last === "1") ask("Select National Park:\n1. Queen Elizabeth NP\n2. Murchison Falls NP\n3. Bwindi Impenetrable NP", "report_park");
    else if (last === "2") ask("Select language / Chagua lugha:\n1. English\n2. Kiswahili", "guest_language");
    else if (last === "3") {
      if (!staffNumbers.includes(String(phoneNumber).trim())) end("Staff actions are not enabled for this phone. Contact your administrator.");
      else ask("Enter your staff name:", "staff_name");
    } else if (last === "4") ask("Select Park:\n1. Queen Elizabeth NP\n2. Murchison Falls NP\n3. Bwindi Impenetrable NP", "info_park");
  } else if (s.step === "report_park") {
    const park = parks[Number(last) - 1];
    if (!park) end("Invalid park selection. Start again.");
    else { s.draft.park = park; ask(`Select Sector / Zone:\n${zones[park].map((zone, i) => `${i + 1}. ${zone}`).join("\n")}`, "report_zone"); }
  } else if (s.step === "report_zone") {
    const zone = zones[s.draft.park]?.[Number(last) - 1];
    if (!zone) end("Invalid zone selection. Start again.");
    else { s.draft.zone = zone; ask("Select hazard:\n1. Wildlife encounter\n2. Road / trail hazard\n3. Flood\n4. Other", "report_type"); }
  } else if (s.step === "report_type") {
    const type = { "1": "Wildlife encounter", "2": "Road / trail hazard", "3": "Flood", "4": "Other" }[last];
    if (!type) end("Invalid hazard selection. Start again.");
    else { s.draft.type = type; ask("Severity:\n1. High\n2. Medium\n3. Low", "report_severity"); }
  } else if (s.step === "report_severity") {
    const severity = { "1": "HIGH", "2": "MEDIUM", "3": "LOW" }[last];
    if (!severity) end("Invalid severity. Start again.");
    else { s.draft.severity = severity; ask("Briefly describe the hazard:", "report_description"); }
  } else if (s.step === "report_description") {
    if (!last) end("A short description is required. Start again.");
    else {
      const incident = createIncident({ type: s.draft.type, park: s.draft.park, zone: s.draft.zone, severity: s.draft.severity, description: last, reporter: phoneNumber, reporterPhone: phoneNumber }, "USSD");
      recorded = `Incident report created: ${incident.id}`;
      recordId = incident.id;
      end(`Report logged as ${incident.id}. If verified, you will receive an airtime reward on this number.`);
    }
  } else if (s.step === "guest_language") {
    if (!["1", "2"].includes(last)) end("Invalid language selection. Start again.");
    else { s.draft.language = last === "2" ? "sw" : "en"; ask(s.draft.language === "sw" ? "Menyu ya usalama:\n1. Niko salama\n2. SOS\n3. Tahadhari za hifadhi" : "Tourist Safety Menu:\n1. I Am SAFE (Check-In)\n2. SOS - Need Urgent Help\n3. View Active Park Alerts", "guest_menu"); }
  } else if (s.step === "guest_menu") {
    if (last === "1") { s.draft.action = "SAFE"; ask("Enter room / tent number, or 0 if you do not have one:", "guest_room"); }
    else if (last === "2") ask("Emergency type:\n1. Wildlife\n2. Medical\n3. Lost / stranded\n4. Other", "guest_sos_type");
    else if (last === "3") {
      const alerts = db.incidents.filter((i) => ["VERIFIED", "ESCALATED"].includes(i.status)).slice(0, 2);
      end(`Active park alerts:\n${alerts.length ? alerts.map((i) => `${i.type} at ${i.zone || "park"}`).join("\n") : "No active alerts."}`);
    } else end("Invalid selection. Start again.");
  } else if (s.step === "guest_sos_type") {
    const category = { "1": "Wildlife danger", "2": "Medical", "3": "Lost / stranded", "4": "Other" }[last];
    if (!category) end("Invalid emergency type. Start again.");
    else { s.draft.category = category; s.draft.action = "SOS"; ask("Enter room / tent number, or 0 if you do not have one:", "guest_room"); }
  } else if (s.step === "guest_room") {
    const room = last === "0" ? "" : last.slice(0, 20);
    const guest = room ? guestForRoom(room) : null;
    if (s.draft.action === "SAFE") {
      const checkin = { id: ref("CHK"), user: guest?.name || (room ? `Room ${room}` : phoneNumber), status: "I AM SAFE", zone: "USSD Check-in", channel: "USSD", createdAt: iso(), role: "guest", guestId: guest?.id || null, park: guest?.park || "", room };
      db.checkins.unshift(checkin); audit("Check-in via USSD", checkin.user, checkin.id);
      recorded = `SAFE check-in recorded: ${checkin.id}${room ? ` · Room ${room}` : ""}`;
      recordId = checkin.id;
      end(`SAFE check-in recorded${room ? ` for Room ${room}` : ""}. Lodge dashboard updated.`);
    } else {
      const sos = { id: ref("SOS"), name: guest?.name || (room ? `Room ${room}` : phoneNumber), guestId: guest?.id || null, room, park: guest?.park || "Unknown", zone: guest?.lodgingZone || guest?.zone || "Unknown", category: s.draft.category || "Emergency SOS", channel: "USSD", status: "RECEIVED", notes: "", createdAt: iso(), updatedAt: iso() };
      db.sos.unshift(sos); audit("SOS via USSD", sos.name, sos.id);
      recorded = `SOS request recorded: ${sos.id}${room ? ` · Room ${room}` : ""}`;
      recordId = sos.id;
      end(`SOS ${sos.id} received for ${sos.name} and saved to the staff dashboard. If Deaf/HoH, stay somewhere safe; staff can follow up in person.`);
    }
  } else if (s.step === "staff_name") {
    s.draft.staffName = last.slice(0, 80); ask(`Hello ${s.draft.staffName}. Select task:\n1. Verify hazard report\n2. Confirm Deaf guest door-knock\n3. Resolve incident`, "staff_task");
  } else if (s.step === "staff_task") {
    if (last === "1") { s.draft.task = "VERIFY"; ask("Enter incident reference:", "staff_incident"); }
    else if (last === "2") { s.draft.task = "DOOR"; ask("Enter guest room number:", "staff_room"); }
    else if (last === "3") { s.draft.task = "RESOLVE"; ask("Enter incident reference:", "staff_incident"); }
    else end("Invalid task. Start again.");
  } else if (s.step === "staff_incident") {
    const incident = db.incidents.find((i) => i.id === last || i.id.endsWith(last));
    if (!incident) end("Incident not found. Check the reference and try again.");
    else if (s.draft.task === "VERIFY") {
      incident.status = "VERIFIED"; incident.verifiedBy = `USSD:${s.draft.staffName}`; incident.updatedAt = iso();
      createDoorKnocksForIncident(incident);
      await notify(incident, incident.severity === "CRITICAL");
      const reward = await rewardVerifiedIncident(incident, `USSD:${s.draft.staffName}`);
      audit("Incident verified via USSD", s.draft.staffName, incident.id);
      recorded = `Incident verified: ${incident.id}`;
      recordId = incident.id;
      end(`Incident ${incident.id} verified. Alerts updated. ${rewardOutcomeText(reward)}`);
    } else {
      incident.status = "RESOLVED"; incident.updatedAt = iso(); audit("Incident resolved via USSD", s.draft.staffName, incident.id);
      recorded = `Incident resolved: ${incident.id}`;
      recordId = incident.id;
      end(`Incident ${incident.id} marked resolved.`);
    }
  } else if (s.step === "staff_room") {
    const task = db.doorKnocks.find((item) => item.room === last && item.status === "PENDING");
    if (!task) end("No pending door-knock was found for that room.");
    else { s.draft.room = last; s.draft.doorTaskId = task.id; ask("Outcome:\n1. Reached and safe\n2. Unavailable - escalate\n3. Needs assistance", "staff_door_outcome"); }
  } else if (s.step === "staff_door_outcome") {
    const task = db.doorKnocks.find((item) => item.id === s.draft.doorTaskId);
    const outcome = { "1": "COMPLETED", "2": "ESCALATED", "3": "ESCALATED" }[last];
    if (!task || !outcome) end("Invalid outcome. Start again.");
    else { task.status = outcome; task.completedBy = s.draft.staffName; task.notes = last === "1" ? "Reached and safe" : last === "2" ? "Guest unavailable" : "Guest needs assistance"; task.completedAt = iso(); audit("Door-knock outcome via USSD", s.draft.staffName, task.id); recorded = `Door-knock ${outcome.toLowerCase()}: ${task.id}`; recordId = task.id; end(`Room ${s.draft.room} door-knock recorded: ${task.notes}.`); }
  } else if (s.step === "info_park") {
    const park = parks[Number(last) - 1];
    if (!park) end("Invalid park. Start again.");
    else { s.draft.park = park; ask("Select information:\n1. Wildlife safety\n2. Trail and weather safety\n3. Emergency contacts", "info_topic"); }
  } else if (s.step === "info_topic") {
    if (last === "1") end("Keep a safe distance from wildlife. Never walk between lodges after dark. Follow ranger instructions.");
    else if (last === "2") end("Check local advisories before river or gorge trails. Stay on marked tracks and alert staff about hazards.");
    else if (last === "3") end("Contact park or lodge reception for current emergency numbers. Use SOS in this menu if you need urgent help.");
    else end("Invalid information choice. Start again.");
  }
  if (response.startsWith("END")) db.ussdSessions = db.ussdSessions.filter((x) => x.sessionId !== sessionId);
  db.ussdActivity.unshift({
    id: crypto.randomUUID(),
    sessionId,
    phoneNumber: String(phoneNumber),
    source,
    stage,
    input: last || "Start session",
    response,
    outcome: recorded || (response.startsWith("END") ? "Session ended · no record created on this step" : "Menu continued · awaiting next input"),
    recordId,
    createdAt: iso(),
  });
  db.ussdActivity = db.ussdActivity.slice(0, 500);
  persist();
  return { response };
}
async function handleSmsCore({ from, text }) {
  from = String(from || "").trim();
  text = String(text || "").trim();
  if (!from || !text) throw new Error("from and text required.");
  db.smsLog.unshift({ id: crypto.randomUUID(), from, text, at: iso() });
  db.smsLog = db.smsLog.slice(0, 500);
  let reply =
      "Unknown command. Reply SAFE, SOS <text>, or VERIFY <incident-id>.",
    upper = text.toUpperCase();
  if (upper === "SAFE") {
    const c = {
      id: ref("CHK"),
      user: from,
      status: "I AM SAFE",
      zone: "",
      channel: "SMS",
      createdAt: iso(),
    };
    db.checkins.unshift(c);
    audit("Check-in via SMS", from, c.id);
    reply = "WildGuard: Safe check-in recorded. Stay safe.";
  } else if (upper.startsWith("SOS")) {
    const x = {
      id: ref("SOS"),
      name: from,
      park: "",
      zone: "",
      category: text.slice(3).trim() || "SMS SOS",
      channel: "SMS",
      status: "RECEIVED",
      notes: "",
      createdAt: iso(),
      updatedAt: iso(),
    };
    db.sos.unshift(x);
    audit("SOS via SMS", from, x.id);
    reply = `WildGuard: SOS ${x.id} received.`;
  } else if (upper.startsWith("VERIFY ")) {
    const id = text.slice(7).trim(),
      i = db.incidents.find((x) => x.id === id);
    if (!i) reply = `WildGuard: Incident ${id} not found.`;
    else if (i.status === "VERIFIED")
      reply = `WildGuard: ${id} already verified by ${i.verifiedBy}.`;
    else if (!db.contacts.some((c) => c.phone === from && c.role === "ranger"))
      reply = "WildGuard: sender is not configured as a ranger.";
    else {
      i.status = "VERIFIED";
      i.verifiedBy = `SMS:${from}`;
      i.verificationNotes = "Verified via SMS";
      i.updatedAt = iso();
      audit("Incident verify (SMS)", from, id);
      await notify(i, i.severity === "CRITICAL");
      const reward = await rewardVerifiedIncident(i, `SMS:${from}`);
      reply = `WildGuard: ${id} verified. ${rewardOutcomeText(reward)}`;
    }
  }
  persist();
  return reply;
}
// Lightweight abuse guard for reports submitted without an account. In-memory
// only: this demo runs a single server process and restarts clear the window.
const PUBLIC_REPORT_WINDOW_MS = 10 * 60 * 1000;
const PUBLIC_REPORT_LIMIT = 5;
const publicReportHits = new Map();
function publicReportAccepted(phone, req) {
  const key = `${phone}|${req.socket?.remoteAddress || "unknown"}`;
  const now = Date.now();
  if (publicReportHits.size > 1000) {
    for (const [hitKey, times] of publicReportHits)
      if (!times.length || now - times.at(-1) > PUBLIC_REPORT_WINDOW_MS)
        publicReportHits.delete(hitKey);
  }
  const times = (publicReportHits.get(key) || []).filter(
    (at) => now - at < PUBLIC_REPORT_WINDOW_MS,
  );
  if (times.length >= PUBLIC_REPORT_LIMIT) return false;
  times.push(now);
  publicReportHits.set(key, times);
  return true;
}
const api = async (req, res, url) => {
  if (req.method === "OPTIONS") return send(res, 204, {});
  if (req.method === "GET" && url.pathname === "/api/health")
    return send(res, 200, {
      ok: true,
      mode: AT_MODE,
      database: "local-persistent-json-demo",
      at: iso(),
    });
  if (req.method === "GET" && url.pathname === "/api/auth/options")
    return send(res, 200, { parks: configuredParks(), zones: db.zones });
  // Public reporting: no account required, but a phone is mandatory so the
  // reporter can receive airtime automatically when a responder verifies.
  if (req.method === "POST" && url.pathname === "/api/public/incidents") {
    const p = await body(req);
    const reporter = String(p.reporter || "").trim();
    const phone = normalizeGuestPhone(p.reporterPhone || p.phone || "");
    if (!reporter || !phone)
      return send(res, 400, {
        error: "Enter your name and a valid phone number so we can send your airtime reward.",
      });
    if (!publicReportAccepted(phone, req))
      return send(res, 429, {
        error: "Too many reports from this number. Please wait a few minutes or use the USSD/SMS channel.",
      });
    try {
      const incident = createIncident(
        { ...p, reporter, reporterPhone: phone, guestId: null },
        "PWA_PUBLIC",
      );
      return send(res, 201, {
        incident,
        receipt: "RECEIVED_BY_SERVER",
        message: "Report received. A responder will review it; no account is needed.",
      });
    } catch (e) {
      return send(res, 400, { error: e.message });
    }
  }
  if (req.method === "POST" && url.pathname === "/api/auth/register") {
    const p = await body(req);
    const name = String(p.name || "").trim().slice(0, 100);
    const email = String(p.email || "").trim().toLowerCase();
    const password = String(p.password || "");
    const role = String(p.role || "reporter");
    const park = String(p.park || "").trim();
    const rawPhone = String(p.phone || p.contact || "").trim();
    const phone = normalizeGuestPhone(rawPhone);
    if (!name || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || password.length < 8)
      return send(res, 400, { error: "Enter your name, a valid email, and a password with at least 8 characters." });
    if (rawPhone && !phone)
      return send(res, 400, { error: "Enter a valid phone number, for example +2567XXXXXXXX." });
    if (!accountRoles.has(role)) return send(res, 400, { error: "Choose a valid account type." });
    if (!configuredParks().includes(park)) return send(res, 400, { error: "Choose a park configured for WildGuard." });
    if (db.users.some((user) => user.email === email))
      return send(res, 409, { error: "An account with that email already exists. Sign in instead." });
    const salt = crypto.randomBytes(16).toString("hex");
    const passwordHash = crypto.scryptSync(password, salt, 64).toString("hex");
    const user = { id: crypto.randomUUID(), name, email, role, park, phone, passwordSalt: salt, passwordHash, createdAt: iso() };
    db.users.push(user);
    audit("Account created", name, user.id);
    return issueSession(user, req, res);
  }
  if (req.method === "POST" && url.pathname === "/api/auth/login") {
    const p = await body(req);
    const email = String(p.email || "").trim().toLowerCase();
    const password = String(p.password || "");
    const user = db.users.find((item) => item.email === email);
    const candidate = crypto.scryptSync(password, user?.passwordSalt || "wildguard-invalid-account", 64);
    const expected = user ? Buffer.from(user.passwordHash, "hex") : Buffer.alloc(64);
    if (!user || expected.length !== candidate.length || !crypto.timingSafeEqual(expected, candidate))
      return send(res, 401, { error: "Email or password is incorrect." });
    audit("Account signed in", user.name, user.id);
    return issueSession(user, req, res);
  }
  if (req.method === "GET" && url.pathname === "/api/auth/me") {
    const user = accountForRequest(req);
    return user ? send(res, 200, { user: publicUser(user) }) : send(res, 401, { error: "Sign in to continue." });
  }
  if (req.method === "POST" && url.pathname === "/api/auth/logout") {
    const token = cookieValue(req, "wg_session");
    if (token) {
      const tokenHash = crypto.createHash("sha256").update(token).digest("hex");
      db.authSessions = db.authSessions.filter((item) => item.tokenHash !== tokenHash);
      persist();
    }
    return send(res, 200, { ok: true }, { "Set-Cookie": sessionCookie("", req, 0) });
  }
  if (url.pathname !== "/api/auth/me") {
    const user = accountForRequest(req);
    if (!user) return send(res, 401, { error: "Sign in to continue." });
  }
  if (req.method === "GET" && url.pathname === "/api/bootstrap") {
    return send(res, 200, {
  mode: AT_MODE,
  incidents: db.incidents,
  sos: db.sos,
  notifications: db.notifications,
  checkins: db.checkins,
  rewards: db.rewards,
  audit: db.audit,
  zones: db.zones,
  contacts: db.contacts,
  guests: db.guests,
  smsLog: db.smsLog,
  ussdSessions: db.ussdSessions,
  ussdActivity: db.ussdActivity || [],
  doorKnocks: db.doorKnocks || []
});
  }
  if (req.method === "POST" && url.pathname === "/api/incidents") {
    const p = await body(req);
    try {
      return send(res, 201, {
        incident: createIncident(p, p.channel || "PWA", accountForRequest(req)),
      });
    } catch (e) {
      return send(res, 400, { error: e.message });
    }
  }
  const actionMatch = url.pathname.match(
    /^\/api\/incidents\/([^/]+)\/(verify|reject|escalate|resolve)$/,
  );
  if (req.method === "POST" && actionMatch) {
    const action = actionMatch[2];
    if (
      ["verify", "escalate"].includes(action) &&
      (process.env.AT_LIVE_AUTO_NOTIFY === "true" ||
        process.env.AT_LIVE_AUTO_VOICE === "true") &&
      requireLiveControl(req, res)
    )
      return;
    const id = decodeURIComponent(actionMatch[1]),
      i = db.incidents.find((x) => x.id === id);
    if (!i) return send(res, 404, { error: "Incident not found" });
    const rules = {
        verify: [["PENDING_VERIFICATION", "UNDER_REVIEW"], "VERIFIED"],
        reject: [["PENDING_VERIFICATION", "UNDER_REVIEW"], "REJECTED"],
        escalate: [["VERIFIED", "UNDER_REVIEW"], "ESCALATED"],
        resolve: [["VERIFIED", "ESCALATED"], "RESOLVED"],
      },
      [from, to] = rules[action];
    if (!from.includes(i.status))
      return send(res, 409, {
        error: `Cannot ${action} an incident in status ${i.status}`,
      });
    const p = await body(req);
    i.status = to;
    i.updatedAt = iso();
    if (action === "verify") {
      i.verifiedBy = p.actor || "Unknown";
      i.verificationNotes = String(p.notes || "").slice(0, 500);
    }
    audit(`Incident ${action}`, p.actor || "Unknown", id);
    persist();
    let reward = null;
    if (action === "verify") {
      try {
        reward = await rewardVerifiedIncident(i, p.actor || "Unknown");
      } catch (error) {
        console.error("Airtime reward failed:", error);
      }
    }
    if (["VERIFIED", "ESCALATED"].includes(to)) {
      void notify(i, i.severity === "CRITICAL" || action === "escalate")
        .catch((error) => console.error(`Incident ${action} saved, but dispatch setup failed:`, error));
    }
    return send(res, 200, { incident: i, reward, notificationQueued: ["VERIFIED", "ESCALATED"].includes(to) });
  }
  if (req.method === "POST" && url.pathname === "/api/sos") {
    if (requireLiveControl(req, res)) return;
    const p = await body(req);
    if (!p.category) return send(res, 400, { error: "Category is required." });
    if (p.clientId && db.sos.some((x) => x.clientId === p.clientId))
      return send(res, 200, {
        sos: db.sos.find((x) => x.clientId === p.clientId),
        deduped: true,
      });
    const x = {
      id: ref("SOS"),
      clientId: p.clientId || null,
      name: String(p.name || "Anonymous").slice(0, 100),
      park: String(p.park || "").slice(0, 100),
      zone: String(p.zone || "").slice(0, 100),
      category: String(p.category).slice(0, 100),
      channel: p.channel || "PWA",
      status: "RECEIVED",
      lat: Number.isFinite(+p.lat) ? +p.lat : null,
      lng: Number.isFinite(+p.lng) ? +p.lng : null,
      notes: "",
      createdAt: iso(),
      updatedAt: iso(),
    };
    db.sos.unshift(x);
    audit("SOS received", x.name, x.id);
    persist();
    return send(res, 201, { sos: x });
  }
  if (req.method === "POST" && url.pathname === "/api/checkins") {
  const p = await body(req);
  if (!p.status) return send(res, 400, { error: "Status is required." });
  if (p.clientId && db.checkins.some((x) => x.clientId === p.clientId))
    return send(res, 200, {
      checkin: db.checkins.find((x) => x.clientId === p.clientId),
      deduped: true,
    });
  const c = {
    id: ref("CHK"),
    clientId: p.clientId || null,
    user: String(p.user || "Anonymous").slice(0, 100),
    status: p.status === "NEED_HELP" ? "NEED_HELP" : "I AM SAFE",
    zone: String(p.zone || "").slice(0, 100),
    channel: p.channel || "PWA",
    createdAt: iso(),
    // NEW — tourist identity fields
    guestId: p.guestId || null,
    park: String(p.park || "").slice(0, 100),
    room: String(p.room || "").slice(0, 20),
    role: p.role || (p.guestId ? "guest" : "staff"),
  };
  db.checkins.unshift(c);
  audit("Check-in", c.user, c.id);
  if (c.status === "NEED_HELP")
    db.sos.unshift({ /* …as before… */ });
  persist();
  return send(res, 201, { checkin: c });
}
  if (req.method === "POST" && url.pathname === "/api/ussd") {
    const p = await body(req);
    if (!p.sessionId || !p.phoneNumber)
      return send(res, 400, { error: "sessionId and phoneNumber required." });
    return send(res, 200, await handleUssdCore({ ...p, source: "Local simulator" }));
  }
  if (req.method === "POST" && url.pathname === "/api/sms/inbound") {
    const p = await body(req);
    try {
      return send(res, 200, {
        reply: await handleSmsCore(p),
        simulated: AT_MODE !== "live",
      });
    } catch (e) {
      return send(res, 400, { error: e.message });
    }
  }
  if (req.method === "POST" && url.pathname === "/api/sos/update") {
    const p = await body(req),
      s = db.sos.find((x) => x.id === p.id);
    if (!s) return send(res, 404, { error: "SOS not found" });
    if (
      ![
        "ACKNOWLEDGED",
        "ASSIGNED",
        "RESPONDING",
        "ASSISTANCE_COMPLETED",
        "CLOSED",
      ].includes(p.status)
    )
      return send(res, 400, { error: "Invalid status" });
    s.status = p.status;
    s.updatedAt = iso();
    if (p.notes) s.notes = String(p.notes).slice(0, 500);
    audit(`SOS ${p.status}`, p.actor || "Unknown", s.id);
    persist();
    return send(res, 200, { sos: s });
  }
  if (req.method === "POST" && url.pathname === "/api/rewards") {
    const p = await body(req),
      i = db.incidents.find((x) => x.id === p.incidentId);
    if (!i) return send(res, 404, { error: "Incident not found" });
    if (i.status !== "VERIFIED")
      return send(res, 409, {
        error: "Only VERIFIED incidents can be rewarded.",
      });
    const existing = db.rewards.find((x) => x.incidentId === i.id);
    if (existing) return send(res, 200, { transaction: existing, deduped: true });
    const amount = Number(p.amount);
    if (!Number.isFinite(amount) || amount < 0 || amount > 50000)
      return send(res, 400, { error: "Amount must be between 0 and 50000." });
    const tx = {
      id: ref("RW"),
      reference: ref("REW"),
      reporter: i.reporter,
      incidentId: i.id,
      phone: reporterPhoneFor(i),
      amount,
      currency: "UGX airtime",
      channel: "AIRTIME",
      mode: AT_MODE,
      status: "PENDING_REVIEW",
      createdAt: iso(),
    };
    db.rewards.unshift(tx);
    audit("Reward queued", p.actor || "Unknown", tx.reference);
    persist();
    return send(res, 201, { transaction: tx });
  }
  if (req.method === "GET" && url.pathname === "/api/integrations/status") {
    const base = process.env.PUBLIC_BASE_URL || "";
    const sandboxConfigured = !!(
      (process.env.AT_SANDBOX_USERNAME || process.env.AT_USERNAME) &&
      (process.env.AT_SANDBOX_API_KEY || process.env.AT_API_KEY)
    );
    const liveConfigured = !!(
      process.env.AT_LIVE_USERNAME &&
      process.env.AT_LIVE_API_KEY &&
      process.env.AT_LIVE_USERNAME.toLowerCase() !== "sandbox"
    );
    const configured =
      AT_MODE === "live"
        ? liveConfigured
        : AT_MODE === "sandbox" && sandboxConfigured;
    const liveRecipients = (process.env.AT_LIVE_RECIPIENTS || "")
      .split(",")
      .map((number) => number.trim())
      .filter((number) => /^\+[1-9]\d{7,14}$/.test(number));
    return send(res, 200, {
      mode: AT_MODE,
      configured,
      sandboxConfigured,
      liveConfigured,
      username:
        AT_MODE === "live"
          ? process.env.AT_LIVE_USERNAME || ""
          : process.env.AT_SANDBOX_USERNAME || process.env.AT_USERNAME || "",
      voiceNumber: process.env.AT_VOICE_NUMBER || "",
      liveRecipientCount: liveRecipients.length,
      liveAutoNotify: process.env.AT_LIVE_AUTO_NOTIFY === "true",
      liveAutoVoice: process.env.AT_LIVE_AUTO_VOICE === "true",
      liveControlConfigured: !!process.env.AT_LIVE_CONTROL_TOKEN,
      baseUrl: base,
      callbackTokenConfigured: !!process.env.AT_CALLBACK_TOKEN,
      autoReply:
        AT_MODE === "live"
          ? process.env.AT_LIVE_AUTO_REPLY === "true"
          : process.env.AT_AUTO_REPLY === "true",
      callbacks: {
        ussd: base
          ? `${base}/callbacks/ussd${process.env.AT_CALLBACK_TOKEN ? `?token=${encodeURIComponent(process.env.AT_CALLBACK_TOKEN)}` : ""}`
          : "",
        smsIncoming: base
          ? `${base}/callbacks/sms/incoming${process.env.AT_CALLBACK_TOKEN ? `?token=${encodeURIComponent(process.env.AT_CALLBACK_TOKEN)}` : ""}`
          : "",
        smsDelivery: base
          ? `${base}/callbacks/sms/delivery${process.env.AT_CALLBACK_TOKEN ? `?token=${encodeURIComponent(process.env.AT_CALLBACK_TOKEN)}` : ""}`
          : "",
        voice: base
          ? `${base}/callbacks/voice${process.env.AT_CALLBACK_TOKEN ? `?token=${encodeURIComponent(process.env.AT_CALLBACK_TOKEN)}` : ""}`
          : "",
        voiceStatus: base
          ? `${base}/callbacks/voice/status${process.env.AT_CALLBACK_TOKEN ? `?token=${encodeURIComponent(process.env.AT_CALLBACK_TOKEN)}` : ""}`
          : "",
      },
    });
  }
  if (req.method === "POST" && url.pathname === "/api/integrations/sms/send") {
    if (requireLiveControl(req, res)) return;
    const p = await body(req),
      to = String(p.to || "").trim(),
      message = String(p.message || "").trim();
    if (!/^\+[1-9]\d{7,14}$/.test(to) || !message || message.length > 500)
      return send(res, 400, {
        error:
          "Enter a valid international phone number and a message up to 500 characters.",
      });
    if (!["sandbox", "live"].includes(AT_MODE))
      return send(res, 400, {
        error:
          "Set AT_MODE=sandbox or AT_MODE=live in the server environment to send through Africa’s Talking. Simulator mode does not send.",
      });
    const endpoint =
      AT_MODE === "live"
        ? "https://api.africastalking.com/version1/messaging"
        : "https://api.sandbox.africastalking.com/version1/messaging";
    const result = await atRequest(endpoint, {
      to,
      message,
      ...(p.from || (AT_MODE === "live" ? process.env.AT_LIVE_SENDER_ID : "")
        ? { from: String(p.from || process.env.AT_LIVE_SENDER_ID).slice(0, 20) }
        : {}),
    });
    const entry = {
      id: crypto.randomUUID(),
      channel: "SMS",
      to,
      message,
      mode: AT_MODE,
      status: "PROVIDER_RESPONSE",
      result,
      createdAt: iso(),
    };
    db.notifications.unshift(entry);
    persist();
    return send(res, 200, {
      mode: AT_MODE,
      providerResult: result,
      record: entry,
      warning:
        AT_MODE === "sandbox"
          ? "Sandbox SMS is delivered to the Africa’s Talking simulator, not a handset."
          : "Live SMS was submitted to Africa’s Talking and may be billable.",
    });
  }
  if (
    req.method === "POST" &&
    url.pathname === "/api/integrations/voice/call"
  ) {
    if (requireLiveControl(req, res)) return;
    const p = await body(req),
      to = String(p.to || "").trim(),
      message = String(
        p.message ||
          "WildGuard safety alert. Please check your safety instructions.",
      ).slice(0, 500);
    if (!/^\+[1-9]\d{7,14}$/.test(to))
      return send(res, 400, {
        error:
          "Enter a valid international phone number, such as +2567XXXXXXXX.",
      });
    if (AT_MODE !== "live")
      return send(res, 400, {
        error:
          "Africa’s Talking currently states Voice Sandbox is not operational. Use the browser voice preview, or configure live Voice with a test number/account to call a handset.",
      });
    if (!process.env.AT_VOICE_NUMBER)
      return send(res, 400, {
        error:
          "Set AT_VOICE_NUMBER to your Africa’s Talking Voice test number first.",
      });
    const voiceCallback = new URL(
      `${process.env.PUBLIC_BASE_URL || "http://localhost"}/callbacks/voice`,
    );
    if (process.env.AT_CALLBACK_TOKEN)
      voiceCallback.searchParams.set("token", process.env.AT_CALLBACK_TOKEN);
    voiceCallback.searchParams.set("message", message);
    const result = await atRequest("https://voice.africastalking.com/call", {
      from: process.env.AT_VOICE_NUMBER,
      to,
      callbackUrl: voiceCallback.toString(),
    });
    const entry = {
      id: crypto.randomUUID(),
      channel: "VOICE",
      to,
      message,
      mode: AT_MODE,
      status: "API_ACCEPTED",
      simulated: false,
      result,
      createdAt: iso(),
    };
    db.notifications.unshift(entry);
    persist();
    return send(res, 200, {
      mode: AT_MODE,
      providerResult: result,
      record: entry,
      warning:
        "Africa’s Talking accepted the API request; check callbacks and provider logs to confirm call outcome.",
    });
  }
  if (req.method === "GET" && url.pathname === "/api/bootstrap")
    return send(res, 200, {
      incidents: db.incidents,
      sos: db.sos,
      notifications: db.notifications,
      checkins: db.checkins,
      rewards: db.rewards,
      audit: db.audit,
      zones: db.zones,
      contacts: db.contacts,
      mode: AT_MODE,
      ussdSessions: db.ussdSessions,
      ussdActivity: db.ussdActivity || [],
    });
  if (req.method === "GET" && url.pathname === "/api/incidents")
    return send(res, 200, db.incidents);
  if (req.method === "POST" && url.pathname === "/api/incidents") {
    const p = await body(req);
    const i = createIncident(p, p.channel || "PWA", accountForRequest(req));
    return send(res, 201, { incident: i, receipt: "RECEIVED_BY_SERVER" });
  }
  const match = url.pathname.match(
    /^\/api\/incidents\/([^/]+)\/(verify|reject|escalate|resolve|ack)$/,
  );
  if (req.method === "POST" && match) {
    if (
      ["verify", "escalate"].includes(match[2]) &&
      (process.env.AT_LIVE_AUTO_NOTIFY === "true" ||
        process.env.AT_LIVE_AUTO_VOICE === "true") &&
      requireLiveControl(req, res)
    )
      return;
    const p = await body(req),
      id = decodeURIComponent(match[1]),
      i = db.incidents.find((x) => x.id === id);
    if (!i) return send(res, 404, { error: "Incident not found" });
    const action = match[2],
      actor = p.actor || "Demo ranger";
    if (action === "verify") {
      i.status = "VERIFIED";
      i.verifiedBy = actor;
      i.verificationNotes = String(
        p.notes || "Verified by authorized demo responder",
      ).slice(0, 500);
      const n = await notify(i, i.severity === "CRITICAL");
      i.lastNotificationId = n.id;
      i.lastReward = (await rewardVerifiedIncident(i, actor))?.id || null;
    }
    if (action === "reject") i.status = "REJECTED";
    if (action === "escalate") {
      i.status = "ESCALATED";
      const n = await notify(i, true);
      i.lastNotificationId = n.id;
    }
    if (action === "resolve") i.status = "RESOLVED";
    if (action === "ack") i.acknowledgedBy = actor;
    i.updatedAt = iso();
    audit(`Incident ${action}`, actor, id);
    persist();
    return send(res, 200, {
      incident: i,
      notifications: db.notifications.filter((n) => n.incidentId === id),
    });
  }
  if (req.method === "POST" && url.pathname === "/api/sms/inbound") {
    if (
      ((AT_MODE === "live"
        ? process.env.AT_LIVE_AUTO_REPLY === "true"
        : process.env.AT_AUTO_REPLY === "true") ||
        process.env.AT_LIVE_AUTO_NOTIFY === "true" ||
        process.env.AT_LIVE_AUTO_VOICE === "true") &&
      requireLiveControl(req, res)
    )
      return;
    const p = await body(req),
      from = String(p.from || ""),
      text = String(p.text || "").trim(),
      parts = text.toUpperCase().split(/\s+/),
      cmd = parts[0],
      authorized = (process.env.AT_VERIFIER_NUMBERS || "")
        .split(",")
        .map((x) => x.trim())
        .includes(from);
    let reply = "Unknown command. Send HELP for options.";
    if (cmd === "HELP")
      reply =
        "WildGuard demo: VERIFY WGREF, ACK WGREF, STATUS WGREF, SAFE, SOS.";
    else if (cmd === "SAFE") {
      db.checkins.unshift({
        id: ref("SAFE"),
        user: from,
        status: "I AM SAFE",
        channel: "SMS",
        zone: "Not provided",
        createdAt: iso(),
      });
      reply = "Your SAFE check-in is recorded.";
    } else if (cmd === "SOS") {
      const s = {
        id: ref("SOS"),
        name: from,
        park: "Unknown",
        zone: "Unknown",
        category: "SMS SOS",
        channel: "SMS",
        status: "RECEIVED",
        createdAt: iso(),
        notes: "",
      };
      db.sos.unshift(s);
      reply = `SOS received. Ref ${s.id}.`;
    } else if (["VERIFY", "ACK", "STATUS"].includes(cmd)) {
      const i = db.incidents.find((x) => x.id === parts[1]);
      if (!i) reply = "Incident reference not found.";
      else if (cmd === "STATUS")
        reply = `${i.id}: ${i.status}. ${i.type} near ${i.zone}.`;
      else if (!authorized)
        reply = "This sender is not authorized for responder actions.";
      else {
        if (cmd === "VERIFY") {
          i.status = "VERIFIED";
          i.verifiedBy = "Authorized SMS verifier";
          i.verificationNotes = "Verified by inbound SMS command";
          await notify(i, i.severity === "CRITICAL");
        } else {
          i.acknowledgedBy = from;
        }
        reply = `${i.id} updated: ${cmd}.`;
        audit(`Incident ${cmd} by SMS`, from, i.id);
      }
    }
    db.smsLog.unshift({
      id: crypto.randomUUID(),
      from,
      text,
      reply,
      simulated: DEMO,
      createdAt: iso(),
    });
    persist();
    return send(res, 200, { reply, simulated: DEMO });
  }
  if (req.method === "POST" && url.pathname === "/api/sos") {
    if (
      (process.env.AT_LIVE_AUTO_NOTIFY === "true" ||
        process.env.AT_LIVE_AUTO_VOICE === "true") &&
      requireLiveControl(req, res)
    )
      return;
    const p = await body(req);
    const s = {
      id: ref("SOS"),
      name: String(p.name || "Anonymous"),
      park: p.park || "Unknown",
      zone: p.zone || "Unknown",
      category: p.category || "Emergency assistance",
      channel: p.channel || "PWA",
      status: "RECEIVED",
      createdAt: iso(),
      notes: "",
      lat: p.lat ?? null,
      lng: p.lng ?? null,
    };
    db.sos.unshift(s);
    audit("SOS request received", s.name, s.id);
    await notify(
      {
        id: s.id,
        severity: "HIGH",
        type: "SOS request",
        park: s.park,
        zone: s.zone,
        description: s.category,
      },
      true,
    );
    persist();
    return send(res, 201, { sos: s, receipt: "RECEIVED_BY_SERVER" });
  }
  
// Guest sign-in by park and room assigned by lodge staff.
if (req.method === "POST" && url.pathname === "/api/guests/login") {
  const p = await body(req);
  const park = String(p.park || "").trim().toLocaleLowerCase();
  const room = String(p.room || "").trim().toLocaleLowerCase();
  const guest = db.guests.find((g) =>
    String(g.park || "").trim().toLocaleLowerCase() === park &&
    String(g.room || "").trim().toLocaleLowerCase() === room &&
    g.stayType !== "day_visit"
  );
  if (!guest)
    return send(res, 404, { error: "Room not found in this park. Ask lodge staff to register you." });
  // A guest who signs in after an incident was verified should still receive
  // that active alert in the AT Sandbox simulator.
  void sendGuestCatchupAlerts(guest).catch((error) =>
    console.error("Guest alert catch-up failed:", error.message),
  );
  return send(res, 200, { guest });
}

// Guest registration (admin / lodge manager)
if (req.method === "POST" && url.pathname === "/api/guests") {
  if (!["admin", "lodge"].includes(String(req.headers["x-demo-role"] || "")))
    return send(res, 403, { error: "Only admin or lodge manager can register guests." });
  const p = await body(req);
  const park = String(p.park || "").trim();
  const room = String(p.room || "").trim();
  const name = String(p.name || "").trim();
  const lodgingZone = String(p.lodgingZone || "").trim();
  if (!park || !room || !name)
    return send(res, 400, { error: "name, park and room are required." });
  if (lodgingZone && !db.zones.some((z) => z.park === park && z.zone === lodgingZone))
    return send(res, 400, { error: "Choose a lodging zone configured for this park." });
  if (p.accessibility === true && !lodgingZone)
    return send(res, 400, { error: "Choose the guest's lodging zone to route physical alerts nearby." });
  if (db.guests.some((g) => g.park === park && g.room === room))
    return send(res, 409, { error: `Room ${room} in ${park} is already allocated.` });
  const guest = {
    id: ref("GST"),
    name,
    park,
    room,
    stayType: p.stayType === "day_visit" ? "day_visit" : "stay_in",
    days: Array.isArray(p.days) ? p.days.filter((d) => /^\d{4}-\d{2}-\d{2}$/.test(d)) : [],
    contact: String(p.contact || "").slice(0, 40),
    accessibility: p.accessibility === true,
    lodgingZone,
    createdAt: iso(),
  };
  db.guests.push(guest);
  db.stayBookings.unshift({
    id: ref("STAY"),
    guestId: guest.id,
    park, room,
    stayType: guest.stayType,
    days: guest.days,
    createdAt: iso(),
  });
  audit("Guest registered", p.actor || "Admin", guest.id);
  persist();
  return send(res, 201, { guest });
}

// Update a guest's booked days (calendar)
if (req.method === "PATCH" && url.pathname.match(/^\/api\/guests\/[^/]+\/accessibility$/)) {
  if (String(req.headers["x-demo-role"] || "") !== "guest")
    return send(res, 403, { error: "Guests must update their own accessibility profile from the guest page." });
  const id = decodeURIComponent(url.pathname.split("/")[3]);
  const guest = db.guests.find((x) => x.id === id);
  if (!guest) return send(res, 404, { error: "Guest not found" });
  const p = await body(req);
  const lodgingZone = String(p.lodgingZone || "").trim();
  if (p.accessibility === true && !lodgingZone)
    return send(res, 400, { error: "Choose a lodging zone to route nearby physical alerts." });
  if (lodgingZone && !db.zones.some((z) => z.park === guest.park && z.zone === lodgingZone))
    return send(res, 400, { error: "Choose a lodging zone configured for this park." });
  guest.accessibility = p.accessibility === true;
  guest.lodgingZone = lodgingZone;
  if (guest.accessibility) {
    db.incidents
      .filter((incident) => ["VERIFIED", "ESCALATED"].includes(incident.status) && incident.park === guest.park)
      .forEach(createDoorKnocksForIncident);
  }
  audit("Guest updated accessibility profile", guest.name, guest.id);
  persist();
  return send(res, 200, { guest });
}

if (req.method === "PATCH" && url.pathname.match(/^\/api\/guests\/[^/]+\/days$/)) {
  const id = decodeURIComponent(url.pathname.split("/")[3]);
  const g = db.guests.find((x) => x.id === id);
  if (!g) return send(res, 404, { error: "Guest not found" });
  const p = await body(req);
  g.days = Array.isArray(p.days) ? p.days.filter((d) => /^\d{4}-\d{2}-\d{2}$/.test(d)) : [];
  const booking = db.stayBookings.find((b) => b.guestId === id);
  if (booking) booking.days = g.days;
  persist();
  return send(res, 200, { guest: g });
}

  if (req.method === "POST" && url.pathname === "/api/sos/update") {
    const p = await body(req),
      s = db.sos.find((x) => x.id === p.id);
    if (!s) return send(res, 404, { error: "SOS not found" });
    s.status = p.status;
    s.notes = p.notes || s.notes;
    s.updatedAt = iso();
    audit(`SOS ${p.status}`, p.actor || "Demo security", s.id);
    persist();
    return send(res, 200, { sos: s });
  }
  if (req.method === "POST" && url.pathname === "/api/rewards") {
    const p = await body(req),
      i = db.incidents.find((x) => x.id === p.incidentId);
    if (!i || i.status !== "VERIFIED")
      return send(res, 400, {
        error: "Only verified reports may be considered for rewards.",
      });
    const t = {
      id: ref("RW"),
      reporter: i.reporter,
      incidentId: i.id,
      amount: Math.max(0, Math.min(50000, Number(p.amount) || 5000)),
      currency: "UGX airtime",
      status: "SIMULATED — ADMIN REVIEW",
      reference: ref("SIM-AT"),
      createdAt: iso(),
    };
    db.rewards.unshift(t);
    audit(
      "Reward queued for administrative review",
      p.actor || "Demo admin",
      t.id,
    );
    persist();
    return send(res, 201, { transaction: t });
  }

    if (req.method === "POST" && url.pathname === "/api/doorknocks/complete") {
    const p = await body(req);
    const task = db.doorKnocks.find((x) => x.id === p.id);
    if (!task) return send(res, 404, { error: "Task not found" });
    task.status = "COMPLETED";
    task.completedAt = iso();
    task.completedBy = p.actor || "Staff";
    audit("Door-knock completed", task.completedBy, task.id);
    persist();
    return send(res, 200, { task });
  }

  if (req.method === "POST" && url.pathname === "/api/rewards/approve") {
    const p = await body(req);
    const r = db.rewards.find((x) => x.id === p.id);
    if (!r) return send(res, 404, { error: "Reward not found" });
    const incident = db.incidents.find((x) => x.id === r.incidentId);
    if (!incident || incident.status !== "VERIFIED")
      return send(res, 409, {
        error: "Airtime can only be dispatched for a verified report.",
      });
    if (["SENT", "SIMULATED"].includes(r.status))
      return send(res, 200, { reward: r, alreadyDispatched: true });
    if (p.phone) r.phone = normalizeGuestPhone(p.phone) || r.phone;
    const dispatched = await rewardVerifiedIncident(
      incident,
      p.actor || "Admin",
      r,
    );
    return send(res, 200, { reward: dispatched });
  }

  send(res, 404, { error: "Route not found" });
};
async function invokeApi(pathname, payload) {
  const { Readable } = require("node:stream");
  const req = Readable.from([JSON.stringify(payload)]);
  req.method = "POST";
  req.headers = {
    "content-type": "application/json",
    "x-live-control-token": process.env.AT_LIVE_CONTROL_TOKEN || "",
  };
  let status = 200,
    raw = "";
  const res = {
    writeHead(code) {
      status = code;
    },
    end(value) {
      raw = String(value || "");
    },
  };
  await api(req, res, new URL(pathname, "http://localhost"));
  let result = {};
  try {
    result = JSON.parse(raw);
  } catch {}
  if (status >= 400)
    throw new Error(result.error || "Callback processing failed");
  return result;
}
function callbackAllowed(url) {
  const token = process.env.AT_CALLBACK_TOKEN;
  if (AT_MODE === "live" && !token) return false;
  return !token || url.searchParams.get("token") === token;
}
async function callback(req, res, url) {
  if (!callbackAllowed(url)) {
    res.writeHead(401, { "Content-Type": "text/plain" });
    return res.end("Unauthorized");
  }
  const p =
    req.method === "GET"
      ? Object.fromEntries(url.searchParams)
      : await body(req);
  if (url.pathname === "/callbacks/ussd") {
    const result = await handleUssdCore({
      sessionId: p.sessionId,
      phoneNumber: p.phoneNumber,
      text: p.text,
    });
    res.writeHead(200, { "Content-Type": "text/plain; charset=utf-8" });
    return res.end(result.response);
  }
  if (url.pathname === "/callbacks/sms/incoming") {
    let reply = await handleSmsCore({ from: p.from, text: p.text });
    if (
      (AT_MODE === "live"
        ? process.env.AT_LIVE_AUTO_REPLY === "true"
        : process.env.AT_AUTO_REPLY === "true") &&
      ["live", "sandbox"].includes(AT_MODE)
    ) {
      const endpoint =
        AT_MODE === "live"
          ? "https://api.africastalking.com/version1/messaging"
          : "https://api.sandbox.africastalking.com/version1/messaging";
      const outbound = await atRequest(endpoint, {
        to: p.from,
        message: reply,
        ...(AT_MODE === "live" && process.env.AT_LIVE_SENDER_ID
          ? { from: process.env.AT_LIVE_SENDER_ID }
          : {}),
      });
      db.smsLog.unshift({
        id: crypto.randomUUID(),
        from: "WildGuard",
        to: p.from,
        text: reply,
        simulated: AT_MODE !== "live",
        providerResult: outbound,
        createdAt: iso(),
      });
      persist();
    }
    res.writeHead(200, { "Content-Type": "text/plain; charset=utf-8" });
    return res.end("Accepted");
  }
  if (url.pathname === "/callbacks/sms/delivery") {
    const messageId = String(p.id || p.messageId || "").trim();
    const deliveryStatus = String(p.status || "UNKNOWN").trim();
    let matchedNotification = null;
    if (messageId) {
      for (const notification of db.notifications) {
        if (notification.channel !== "SMS") continue;
        for (const sendResult of notification.providerResults || []) {
          const recipients = sendResult.result?.SMSMessageData?.Recipients || [];
          const recipient = recipients.find((item) => item.messageId === messageId);
          if (!recipient) continue;
          sendResult.deliveryReport = {
            status: deliveryStatus,
            failureReason: String(p.failureReason || ""),
            retryCount: Number(p.retryCount || 0),
            receivedAt: iso(),
          };
          matchedNotification = notification;
          break;
        }
        if (matchedNotification) break;
      }
    }
    if (matchedNotification) {
      const recipientReports = (matchedNotification.providerResults || []).flatMap(
        (item) => item.result?.SMSMessageData?.Recipients || [],
      );
      const reports = (matchedNotification.providerResults || []).map(
        (item) => String(item.deliveryReport?.status || "").toLowerCase(),
      );
      const failed = reports.filter((status) => ["failed", "rejected", "deliveryfailure", "expired"].includes(status)).length;
      const delivered = reports.filter((status) => ["success", "delivered"].includes(status)).length;
      if (reports.length && reports.every((status) => ["success", "delivered"].includes(status)))
        matchedNotification.deliveryStatus = "DELIVERED";
      else if (failed && delivered) matchedNotification.deliveryStatus = "PARTIALLY_DELIVERED";
      else if (failed && failed === reports.length) matchedNotification.deliveryStatus = "DELIVERY_FAILED";
      else matchedNotification.deliveryStatus = deliveryStatus.toUpperCase();
      matchedNotification.deliveryUpdatedAt = iso();
      matchedNotification.matchedRecipientCount = recipientReports.length;
    }
    db.smsLog.unshift({
      id: crypto.randomUUID(),
      type: "delivery_callback",
      messageId,
      status: deliveryStatus,
      matchedIncidentId: matchedNotification?.incidentId || null,
      payload: p,
      simulated: DEMO,
      createdAt: iso(),
    });
    persist();
    res.writeHead(200, { "Content-Type": "text/plain" });
    return res.end("OK");
  }
  if (url.pathname === "/callbacks/voice/status") {
    db.notifications.unshift({
      id: crypto.randomUUID(),
      channel: "VOICE",
      status: String(
        p.status || p.callStatus || "CALLBACK_RECEIVED",
      ).toUpperCase(),
      simulated: DEMO,
      payload: p,
      createdAt: iso(),
    });
    persist();
    res.writeHead(200, { "Content-Type": "text/plain" });
    return res.end("OK");
  }
  if (url.pathname === "/callbacks/voice") {
    const message = String(
      url.searchParams.get("message") ||
        p.message ||
        "WildGuard safety alert. Please check your SMS or contact lodge reception for clear safety instructions.",
    ).slice(0, 500);
    const xml = `<?xml version="1.0" encoding="UTF-8"?><Response><Say>${message.replace(/[<>&"']/g, (c) => ({ "<": "&lt;", ">": "&gt;", "&": "&amp;", '"': "&quot;", "'": "&apos;" })[c])}</Say><Gather numDigits="1" timeout="8"><Say>Press 1 to acknowledge this alert.</Say></Gather></Response>`;
    res.writeHead(200, { "Content-Type": "application/xml; charset=utf-8" });
    return res.end(xml);
  }
  res.writeHead(404, { "Content-Type": "text/plain" });
  res.end("Unknown callback");
}
const types = {
  ".html": "text/html; charset=utf-8",
  ".js": "application/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".ico": "image/x-icon",
  ".webmanifest": "application/manifest+json",
};
http
  .createServer(async (req, res) => {
    const url = new URL(req.url, "http://localhost");
    if (url.pathname.startsWith("/api/")) {
      try {
        return await api(req, res, url);
      } catch (e) {
        console.error(e);
        return send(res, 500, { error: e.message || "Server error" });
      }
    }
    if (url.pathname.startsWith("/callbacks/")) {
      try {
        return await callback(req, res, url);
      } catch (e) {
        res.writeHead(400, { "Content-Type": "text/plain; charset=utf-8" });
        return res.end(e.message || "Callback failed");
      }
    }
    if (req.method !== "GET" && req.method !== "HEAD")
      return send(res, 405, { error: "Method not allowed" });
    let name =
      url.pathname === "/"
        ? "index.html"
        : decodeURIComponent(url.pathname).replace(/^\//, "");
    name = path.normalize(name).replace(/^(\.\.[/\\])+/, "");
    if (name.includes("..")) return send(res, 403, { error: "Forbidden" });
    let file = path.join(ROOT, "public", name);
    if (!fs.existsSync(file) || !fs.statSync(file).isFile())
      file = path.join(ROOT, "public", "index.html");
    fs.readFile(file, (e, data) => {
      if (e) {
        res.writeHead(500);
        return res.end("Application file unavailable");
      }
      res.writeHead(200, {
        "Content-Type": types[path.extname(file)] || "application/octet-stream",
        "Cache-Control":
          path.basename(file) === "sw.js" ? "no-cache" : "public, max-age=300",
      });
      res.end(req.method === "HEAD" ? undefined : data);
    });
  })
  .listen(PORT, "127.0.0.1", () =>
    console.log(
      `WildGuard Access running at http://localhost:${PORT} (Africa's Talking ${AT_MODE})`,
    ),
  );

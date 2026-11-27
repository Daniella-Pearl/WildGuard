// Test-only preload: intercepts Africa's Talking Airtime calls so no real
// airtime is ever purchased while exercising the sandbox provider path.
const fs = require("node:fs");
const originalFetch = global.fetch;

global.fetch = async (url, options = {}) => {
  if (!String(url).includes("/version1/airtime/send"))
    return originalFetch(url, options);
  const body = options.body
    ? Object.fromEntries(new URLSearchParams(options.body))
    : {};
  let recipients = [];
  try {
    recipients = JSON.parse(body.recipients || "[]");
  } catch {}
  fs.appendFileSync(
    process.env.WG_TEST_AIRTIME_LOG,
    `${JSON.stringify({ url: String(url), body, apiKey: options.headers?.apiKey })}\n`,
  );
  const fail =
    fs.existsSync(process.env.WG_TEST_AIRTIME_MODE_FILE) &&
    fs.readFileSync(process.env.WG_TEST_AIRTIME_MODE_FILE, "utf8").trim() === "fail";
  const entry = recipients[0] || {};
  const payload = fail
    ? { status: "error", errorMessage: "Insufficient airtime balance", responses: [] }
    : {
        status: "success",
        numSent: 1,
        totalAmount: entry.amount || "UGX 0",
        responses: [
          {
            phoneNumber: entry.phoneNumber,
            amount: entry.amount,
            status: "Sent",
            requestId: "ATQid_test",
            errorMessage: "None",
          },
        ],
      };
  return { ok: true, status: 200, text: async () => JSON.stringify(payload) };
};

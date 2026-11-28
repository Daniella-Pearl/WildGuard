# WildGuard Access

Community-powered wildlife corridor and tourism safety platform. PWA front-end + Node server + Africa's Talking USSD/SMS/Voice integration (simulator, sandbox, or live).

**This repository contains no demo records.** The database starts empty. Every incident, SOS, check-in, and reward you see in the UI comes from a real user action or from the config files described below.

---

## Requirements

- Node.js **>= 20**
- A modern browser (Chrome/Edge/Firefox)
- Optional: [ngrok](https://ngrok.com) for exposing AT callbacks during development

---

## Quick start

```bash
git clone <your-repo> wildguard-access
cd wildguard-access
npm install
cp .env.example .env          # edit if you need AT integration
cp config/zones.example.json config/zones.json        # optional; example is used if absent
cp config/contacts.example.json config/contacts.json  # optional
npm start                     # http://localhost:3000

---

## Reporting without an account

Community members can submit a report from the landing page with **Report incident** — no sign-in needed. A name and phone number are required; the phone is stored on the report so the airtime reward can be sent automatically when a responder verifies it. To limit casual abuse, each phone number may submit at most five public reports per ten minutes. Staff accounts still use the full workspace, and USSD/SMS remain available on basic phones.

## Airtime rewards

When an incident is **verified** from any channel (web dashboard, USSD staff
menu, or `VERIFY <id>` SMS), WildGuard automatically sends one UGX airtime
reward to whoever submitted the report — a community member, guest, guide, or
staff member:

- The reporter's phone is taken from the report's **Phone for airtime reward**
  field, the signed-in account's phone (captured at registration), the USSD/SMS
  sender number, or — as a last resort for older reports — the registered
  guest's contact when the reporter name/room matches a guest.
- `AT_AIRTIME_REWARD_AMOUNT` (default `5000`) sets the UGX amount.
- Exactly **one** reward is created per incident, even if verification is
  attempted twice. Records and status live on the **Rewards** page.
- `AT_MODE=simulator` records a `SIMULATED` transaction and transfers nothing.
- `AT_MODE=sandbox` posts to the Africa's Talking **Sandbox** Airtime endpoint
  (simulator handsets only). Sandbox credentials must be configured.
- `AT_MODE=live` posts to the production Airtime API. This needs both live
  credentials and `AT_LIVE_AUTO_AIRTIME=true`; without the opt-in the reward is
  recorded as `AWAITING_LIVE_OPT_IN` and no money is spent.
- If no phone number can be found, the reward is recorded as
  `SKIPPED_NO_PHONE`. An admin can open Rewards → **Approve & Dispatch** and
  supply the number to retry.

Run the reward-flow tests (isolated data, no real airtime) with `npm test`.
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
cp config/zones.example.json config/zones.json        # optional
cp config/contacts.example.json config/contacts.json  # optional
npm start                     # http://localhost:3000
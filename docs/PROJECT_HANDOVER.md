# DEVI Project Handover

As of 18 Nov 2026. What the DEVI app is, how it is built and everything done so far, for any developer who takes over the project. Commands are in [RUNBOOK.md](RUNBOOK.md). Shared copy: "DEVI Project Handover" Claude Doc (https://claude.ai/artifact/9EhmTrfPmjKotcCrL6EqBd). Keep both in step.

## What DEVI is, and where it stands

DEVI is a women's safety app by Macvel Software Solutions: pressing SOS sends the user's location to up to 3 guardians she chose, by WhatsApp message and an automated phone call. No one at DEVI watches alerts; the guardians are the ones who help, and the app tells the user to call 112 or 181 herself in danger.

- **Live since 18 Nov 2026:** Android app 1.0.2 (build 3) on Google Play, package `com.macvelsoftware.devi`, India only.
- **Users:** a registered user signs in with her mobile number and a WhatsApp code; anyone can also send an Instant SOS without an account (guest).
- **Team side:** a web admin dashboard (view only) shows SOS records, users and delivery status.
- **Work so far:** started 22 Sep 2026; 248 commits by 18 Nov 2026.
- **Next:** Phase 2 (app version 2 and the IoT device), see the last section.

## How it fits together

Every SOS goes through the backend to the guardians by WhatsApp and call.

```mermaid
flowchart LR
  App["DEVI app (Flutter)<br/>SOS, sign in, guardians"] --> API
  Dash["Admin dashboard (React)<br/>view only, 2FA login"] --> API
  Link["Guardian link page<br/>where SOS was pressed"] --> API
  API["Backend API (Node.js)<br/>Hostinger VPS, pm2<br/>devi-api.macvelsoftware.com<br/>SOS dispatch + retry queue"] <--> DB["Supabase (Postgres)<br/>encrypted personal data<br/>SOS retry queue, backups"]
  API --> WA["Meta WhatsApp<br/>alert + sign-in code"]
  API --> Calls["Plivo / Twilio<br/>voice call, press 1"]
  WA --> G["Guardians (up to 3)"]
  Calls --> G
```

The app, dashboard and guardian page only talk to the backend; only the backend talks to the database and to WhatsApp and the call providers.

## Code map

One repository holds everything: github.com/macvelsoftwaresolution/DEVI_APP, branch `main`.

| Folder | What it holds |
| --- | --- |
| `backend/src/routes/` | API endpoints: auth (OTP login, account delete), user, sos, dashboard, admin, ivr (call webhooks), health |
| `backend/src/services/` | The work behind them: SOS dispatch and retry queue, WhatsApp, IVR calls, OTP, retention, audit, health |
| `backend/src/utils/` | Encryption, phone number rules, shutdown handling |
| `backend/db/` | SQL files for Supabase (Runbook, Database section) |
| `backend/scripts/` | Admin accounts, 2FA, data migrations, test calls, load test |
| `backend/test/` | Unit tests (`npm test`) |
| `frontend/lib/screens/` | Flutter app screens: splash, onboarding and terms, login, SOS, profile (guardians), history, settings |
| `frontend/lib/services/` | API client, app state, onboarding state |
| `frontend/lib/legal/` | In-app terms text (`terms_content.dart`) |
| `frontend/lib/config/features.dart` | Feature switches (evidence recording is off) |
| `web/src/` | React admin dashboard, at /admin/ (login /admin/login), and the guardian /track/ page |
| `web/public/privacy/`, `web/public/delete-account/` | Public privacy policy and account deletion page (linked from Play Store) |
| `web/public/landing/` | Public landing page at https://devi.macvelsoftware.com/ (brand "DEVI Safety", steps, guardian guide, Play Store link + QR). Plain HTML, no JavaScript (CSP). Served at the root by NGINX `location = /` and by `vite.config.js` locally |
| `deploy/nginx/` | Reference copies of the server's NGINX configs |
| `docs/` | Architecture, security assessment, PSR analysis, Phase 2 plan, this handover, the Runbook |

## Features built

**In the app**

- SOS button with a 5-second countdown to cancel an accidental press, and "I'M SAFE" to end an alert.
- Location read once when SOS is pressed (no background tracking).
- An SOS pressed with no network is kept on the phone and sent when the network returns, even if the app was closed.
- Sign in with mobile number + 6-digit code on WhatsApp; Instant SOS without an account (guest).
- Up to 3 guardians, picked from contacts or typed; the last guardian cannot be removed.
- SOS history, settings, account deletion (also on the web).
- First-launch terms and a permission explanation before Android asks.

**On the server**

- WhatsApp alert (approved template) with the user's name, time and a Google Maps link to the SOS place.
- Automated voice call to each guardian (Plivo for India numbers, Twilio as backup); a guardian presses 1 to confirm.
- Retry queue: failed WhatsApp messages and calls are tried again; an SOS still goes out if the database is down, and is saved later.
- WhatsApp delivered / read / failed status per guardian, from Meta's webhook.
- Guardian web link showing where SOS was pressed and whether she marked herself safe; it expires 24 h after the alert ends.
- Admin dashboard: SOS records, users, delivery per guardian, operator accounts with 2FA, audit log.
- Daily clean-up of data that is no longer needed; deep health check.

**Removed on purpose (do not bring back without a decision)**

- Live location tracking (removed 27 Oct 2026): one location per SOS only.
- Responder / on-duty agent system and road routing on the dashboard (built early Oct, removed 24 Oct 2026).
- SMS alerts via Fast2SMS (tried in Sep, replaced by WhatsApp + calls; SMS is a Phase 2 idea).
- Control-room WhatsApp to the company (removed 15 Nov 2026): SOS goes only to guardians.
- "Call 112" button in the app (removed 11 Nov 2026); the terms still advise 112 and 181.
- Evidence recording (camera + microphone): built but switched off until Phase 2.

## What we did, in order

From the git history and project docs, newest first. Many commits are titled only "add"; their content is summarised under the nearest dated milestone.

| Date (2026) | What happened |
| --- | --- |
| 18 Nov | First Play review rejected (wrong sign-in number, OTP only on WhatsApp). Added a review account (`REVIEW_PHONE` + `REVIEW_OTP`), fixed Play Console details and Data safety; app 1.0.2 approved and published, India only |
| 17 Nov | WhatsApp Business account fixed (2,000 messages/day limit); admin audit log retention |
| 16 Nov | Server log rotation (180 days); decisions: no on-call person, Twilio paid plan moved to Phase 2 |
| 15 Nov | SOS goes only to guardians (control room removed); legally reviewed privacy policy and delete-account page; Android build tools updated for Flutter 3.50 |
| 14 Nov | Call signatures enforced on the live server; WhatsApp sends only the template, no extra location pin |
| 11 Nov | Account deletion in the app; last guardian kept; 112 button removed; WhatsApp status per guardian on the dashboard; first load test (1,000 SOS, none lost) |
| 10 Nov | Big reliability and security release: SOS survives server crash and database outage, WhatsApp delivery statuses, deep health check, call signatures, operator admin accounts with 2FA, revocable app logins, audit log, daily clean-up, dashboard paging; production database restarted fresh with new secrets; offline SOS kept on the phone |
| 4 Nov | Calls moved to Plivo (India) with Twilio backup; global readiness plan written |
| 26–27 Oct | Repo organised; database locked to the backend (RLS); webhook and dashboard security headers; guardian links expire 24 h after an alert; live tracking removed |
| 24 Oct | Responder / on-duty agent system removed |
| 1–9 Oct | Live server domains (devi-api and devi.macvelsoftware.com); responder duty system and road routing tried; Google Maps on the dashboard |
| 22–30 Sep | Project started: database and backend, Flutter app, SOS with idempotency key; SMS tried (Fast2SMS / Twilio) then WhatsApp Cloud API alerts; first admin dashboard |

## Security

Of 54 tracked security items, 49 are done and 5 are pending (as of 16 Nov 2026); the full list is in `docs/DEVI_PSR_SECURITY_ASSESSMENT.md` and the team's security list doc.

**In place**

- Personal data (names, numbers, addresses, SOS location) encrypted in the database with AES-256-GCM; numbers found by a keyed hash, never stored in plain text for lookup.
- Database tables locked to the backend only (RLS); the app and dashboard go through the API.
- Separate development and production databases; production restarted fresh with new secrets on 10 Nov.
- App logins can be revoked (sign out everywhere); deleted accounts stop working at once.
- Admin: operator accounts with 2FA, hashed passwords, audit log of who saw or changed what.
- Rate limits on sign-in codes and SOS to unverified numbers, to stop bots spending the WhatsApp and call balance.
- Call webhooks check the provider's signature; call links carry no name or place.
- Logs mask personal data; server logs kept 180 days, backups 7 days.

**Pending**

- How long SOS history is kept (today: until the account is deleted; a legal decision).
- Encryption key in a key management service (Phase 2).
- Encrypted database backups (Phase 2).
- Video encryption and background upload, for when evidence recording is turned on (Phase 2).
- A penetration test.

## Outside services and accounts

Every service below is reached with keys in the server `backend/.env`; logins to their websites are held by the company, not in this doc.

| Service | Used for | Plan / note |
| --- | --- | --- |
| Hostinger VPS | Runs the backend and serves the web pages (NGINX, pm2) | Shared with other company apps |
| Supabase | Database, retry queue, daily backups | Pro plan; separate dev and prod projects |
| Meta WhatsApp Business (Cloud API) | SOS alerts and sign-in codes | 2,000 messages/day limit; display name change still open (17 Nov) |
| Plivo | Automated SOS calls to India numbers | Professional plan; low-balance email at ₹500 |
| Twilio | Backup calls and calls outside India | Trial (verified numbers only); paid plan in Phase 2 |
| BigDataCloud | Turns GPS into a place name | |
| Google Maps | Map link to the SOS place in the WhatsApp alert | |
| Google Play Console | Android app listing and releases | Organisation account (D-U-N-S); managed publishing on; trader status to declare by 1 Feb 2027 |
| GitHub | Code repository | macvelsoftwaresolution/DEVI_APP |
| Domain macvelsoftware.com | devi-api (API) and devi (dashboard, privacy, delete page) subdomains | |

## Decisions a new developer must respect

These were decided by management or for legal reasons; change them only with a new decision.

- DEVI provides the product only: no on-call person, agent, control room or security monitor. Failure alerts stay in server logs, and the app tells the user to call when an SOS is not delivered.
- SOS goes only to the user's guardians; at most 3 guardians, and the last one cannot be removed.
- One location per SOS, no live tracking; the WhatsApp alert carries one Google Maps link.
- India only for now (`ALLOWED_COUNTRIES=IN`); calls to India go through Plivo.
- SOS history is kept until the user deletes the account, as the privacy policy says; security logs 180 days.
- Evidence recording stays off (`kEvidenceRecordingEnabled = false`) until Phase 2, with terms and privacy policy updated first.
- The app, privacy policy and Play Store Data safety must always say the same thing; change all three together.
- Keep the Google review account working for every release.

## Next work and where to read more

Phase 2 is planned in `docs/DEVI_NEXT_STEPS_AND_PHASE2.md` (and the shared "DEVI App – Next Steps and Phase 2 Plan" doc): app version 2 (home-screen shortcuts, terms privacy link, Android 15/16 check), the IoT device as a linked project, paid Twilio, SMS as a third channel, more servers, new countries, and the pending security items.

| Read | For |
| --- | --- |
| `docs/RUNBOOK.md` | Every command: setup, deploy, restart, admin accounts, database, release |
| `docs/DEVI_SYSTEM_ARCHITECTURE.md` | API endpoints, SOS flow end to end, database tables |
| `docs/DEVI_ARCHITECTURE_ANALYSIS.md` | Architecture review |
| `docs/DEVI_PSR_SECURITY_ASSESSMENT.md` | Security items, done and pending |
| `docs/DEVI_PSR_ANALYSIS.md` | Reliability work and live test results |
| `docs/DEVI_NEXT_STEPS_AND_PHASE2.md` | Phase 2 plan and decisions |
| `docs/IVR_SMS_WHATSAPP_A_TO_Z_ANALYSIS.md` | Call, SMS and WhatsApp provider comparison |
| `backend/.env.example` | Every server setting, explained |

Keep this doc current: add a row to "What we did, in order" after each release or big change.

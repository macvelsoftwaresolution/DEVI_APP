# DEVI App – Next Steps and Phase 2 Plan

16 Nov 2026 · Live copy (kept up to date): [Claude Docs](https://claude.ai/artifact/5ye3okxazAdYvEFCnXDtJY)

## Where we are today

App 1.0.0+1 is in Google Play review, India only. No critical or high security item is open: 49 of 54 security items are done.

| Area (out of 5) | 5 Nov | Now | What holds it back |
| --- | --- | --- | --- |
| SOS delivery (no silent loss) | 2 | 4 | No SMS, one API address, no person watching failures (by decision) |
| Performance | 3 | 4 | Dashboard runs with SOS on one process; evidence upload in memory (Phase 2) |
| Scalability | 1.5 | 2 | One server, some state in memory, slow retry worker |
| Reliability and operations | 1.5 | 3 | One shared server, no point-in-time database recovery |
| Security | 3 | 4 | No penetration test yet |
| Country readiness | 1.5 | 1.5 | India time zone, English only, WhatsApp-only sign-in |
| **Overall** | **2** | **3** | Infrastructure (Phase 2) and business decisions |

The score is measured against the long-term goal of 10+ countries. For an India-only launch, delivery, performance and security are at 4.

**Finished on 16 Nov:**

- Closed the direct server port: the API is reachable only through HTTPS (tested from outside on IPv4 and IPv6).
- Turned off the admin key header in production; limited request size to 100 KB.
- Fixed a false WhatsApp alarm in the health check; set the Plivo low-balance alert correctly (the API reports USD).
- Replaced the health check key; server logs now auto-delete after 180 days, as the privacy policy says.
- Tested account deletion in the app and on the web: OTP, delete, back to the sign-in page.
- Checked the production database: all tables, columns and functions present, row-level security on for all 9 tables.
- Deep health check: all green, except Twilio (trial) and on-call (not used), both by decision.

## Tomorrow (17 Nov)

The most important action is adding a payment method on Meta, because without it SOS WhatsApp and OTP will stop once the free allowance ends.

- [ ] **Add a payment method in WhatsApp Manager** (company card, Macvel Software Solutions). Meta shows "Missing valid payment method": only customer-started chats are allowed, and every DEVI message (SOS alert, OTP code) is business-started.
- [ ] **Check the WhatsApp messaging limit** in WhatsApp Manager → Account tools → Messaging limits (250, 1K, 10K per day). A new account starts at 250 people a day, OTP included.
- [ ] **Change the WhatsApp business category** from "Automotive" to a fitting one (for example Public and government service, or Other). Guardians see it.
- [ ] **Run the deep health check** and confirm the retention job shows "ok" (it runs once a day; on 16 Nov it had not run yet since the restart).
- [ ] **Check Supabase → Database → Backups** shows daily backups.

## Pending (before or right after launch)

No code work blocks the launch; these are waits and one small code item.

| Item | Owner | When | Note |
| --- | --- | --- | --- |
| Google Play review result | Play Store | Waiting | Fix and resubmit if anything is rejected |
| WhatsApp display name "Devi Safety" | Meta | 1 to 2 days | Changed from "juno-product-1", in review |
| Admin audit log auto-delete after 180+ days | Development | Next deploy | Privacy policy says security logs are deleted after at least 180 days; server logs already do this, the audit table does not yet |
| Operator dashboard accounts (own login + 2FA per person) | Development | Only when another person needs the dashboard | Built and tested in code; not yet used live |
| Penetration test | Business | After launch, before large growth | Independent security test of app, API and dashboard (CERT-In empanelled auditor). Raises security from 4 towards 4.5 |

## Later, when needed

These are parked on purpose: each one matters only when a trigger comes.

| Item | Do it when | Why it waits |
| --- | --- | --- |
| Raise the WhatsApp messaging limit | Users grow near the daily limit | Meta raises it on its own while quality stays High (it is High now) |
| Check the Twilio call signature | First real Twilio call (after Twilio is paid) | Plivo signatures are verified and enforced; Twilio has not been used yet |
| Guest SOS history clean-up rule | If guests ask for deletion often | Guests have no account; the policy lets them request deletion by email |
| Load test from the server's own network | Before a big user push | The 11 Nov test ran from a laptop (1,000 SOS, none lost), so it says little about server speed |
| Supabase point-in-time recovery | When losing up to one day of data is no longer acceptable | Daily backups (kept 7 days) cover today's needs |

## Phase 2

Phase 2 turns the India app into one that can scale and open new countries; infrastructure is what lifts scalability above 2 and the overall score above 3.

**Delivery**

- Upgrade Twilio to a paid account: backup calls when Plivo fails, and calls to non-India numbers (today Plivo calls India only, and trial Twilio reaches verified numbers only).
- SMS as a third channel (MSG91), so an SOS still reaches a guardian when WhatsApp and calls both fail.
- A second API address built into the app, so one domain or server problem does not stop SOS.

**App version 2 (next Play release, after 1.0.2 went live on 18 Nov)**

- App shortcuts: long-pressing the DEVI icon shows SOS, Guardians and SOS History. The SOS shortcut only opens the SOS screen with the 5-second countdown; it never sends an alert by itself, so an accidental long press cannot alarm guardians.
- Pick a guardian from contacts in Settings: the "Add guardian" box in Settings today has only name and phone fields to type. Add the same contacts search used in first-time setup and Profile, so tapping a contact fills the name and number. Contacts permission is asked only when the user taps the contacts icon; typing by hand still works if it is denied.
- Privacy policy link on the first-launch terms screen (today it is only in Settings).
- Remove the "draft" label from the in-app terms version once legal sign-off is final.
- Check that buttons are not hidden behind the system bars on Android 15 and 16 phones (Play Console's edge-to-edge note; all screens already use safe areas).
- Before release: Google uses the same review sign-in details (review account) for every update, so keep that account and its code working.
- Optional email field: the user can add an email in Profile, but it is never required. Sign-in stays phone + code. If it is added, the privacy policy and the Play Data safety form must list email as collected.

**Guardian alert message (link and time)**

- Send a DEVI link, not a Google Maps link. Today the WhatsApp alert carries a plain Google Maps link (maps.google.com/?q=lat,lng). Anyone the message is forwarded to can open it, and it never expires, so her location stays visible for good. Send a link like devi.macvelsoftware.com/track/<alert>?k=<key> instead. The page shows the location and has an "Open in Google Maps" button.
- Most of this is already built: the /track page, the secret key on each link, and expiry (the link stops working 24 hours after the alert is closed). Only the WhatsApp message still sends the Google Maps link.
- Expiry hours to decide: how many hours after the alert is closed (24 today). Also set a top limit for alerts that are never closed (for example 48 hours after the SOS), because today a link for an alert that is never closed never expires.
- Check that the approved WhatsApp template accepts the new link in its location field. If not, a new Utility template needs Meta approval first.
- Time in the message: today the message shows the time it was sent (hour and minute only, no date). A retry can go out up to about 2 hours after the SOS (15 tries, 10 minutes apart at the end), and it then shows the retry time, which is wrong. Show the time she pressed SOS, with the date, for example "SOS at 10:42 PM, 26 Nov".
- Late note for queued alerts: when a message goes out later than a set limit (for example 5 minutes) after the SOS, add "sent 25 min late" so the guardian knows the location may be old. The same goes for an SOS saved while the phone or server was offline and sent later: use the time it was pressed, not the time it reached the server.

**IoT device (separate project, linked to DEVI)**

The IoT device is its own project with its own plan; it is listed here so both are discussed together. Questions to settle before work starts:

- What the device is and who wears or carries it.
- How it starts an SOS: through the phone app (Bluetooth), or by itself (own SIM or Wi-Fi) straight to the DEVI server.
- How a device is paired to a user's account, and how the server checks a request really comes from that device.
- Whether it sends location itself or uses the phone's location.
- App and Play Store changes it needs: new permissions such as Bluetooth, privacy policy and Data safety updates, and a new review.
- Battery, offline behaviour, and what the user sees when the device cannot reach the phone or server.

**Evidence recording (camera and microphone, off today)**

- Upload video straight from the phone to storage, not through server memory.
- Encrypt the video files; upload in the background (WorkManager).
- Turn the feature on, update the terms and privacy policy, and review recording laws.

**Infrastructure (scalability)**

- Move shared limits and live connections to Redis, so more than one server can run.
- Run the retry worker and the dashboard as separate services.
- Two or more servers off the shared VPS, with load tests from the server network.
- Supabase point-in-time recovery.

**New countries**

- Local time zone in messages and dashboard, translated app and templates, local voice for calls.
- SMS sign-in for users without WhatsApp.
- Per-country legal review, sender registration and approved templates.

**Security**

- Move the encryption key to a key management service.
- Penetration test (if not already done after launch).

## Country readiness, explained

Country readiness (1.5 out of 5) measures how ready DEVI is to work outside India; it is low because the app is built for India only, which is fine for the India launch.

| Area | Today (India only) | Needed for each new country |
| --- | --- | --- |
| Time | Alert time is always India time (`Asia/Kolkata`, fixed in 7 places). A guardian in Dubai would see 10:00 for 8:30 local | Show the guardian's local time in WhatsApp, calls and dashboard |
| Language | App, WhatsApp and calls in English only, Indian English voice | Translated app, approved local-language templates, local call voice |
| Phone numbers | Server allows India only (`ALLOWED_COUNTRIES=IN`); some paths assume `+91` | Open the country in settings; remove `+91` assumptions |
| Calls | Plivo account calls India numbers only; Twilio is trial | Paid Twilio or a local call provider |
| Sign-in | OTP by WhatsApp only | SMS OTP where WhatsApp is weak or blocked |
| Legal | India privacy law (DPDP); terms name India's 112 and 181 | Local privacy law (for example GDPR in Europe), sender registration (for example 10DLC in the US), local emergency numbers in the terms |

Work on a country starts only after management decides which countries come first (see Decisions).

## Decisions

**Taken (16 Nov):**

- No on-call person, agent or security monitor: DEVI provides the product only. Failure alerts stay in server logs; the app tells the user to call when an SOS is not delivered.
- Twilio paid account moves to Phase 2; India calls go through Plivo for now.
- SOS history is kept until the user deletes the account, as the privacy policy says.
- Server security logs are kept 180 days, then deleted.
- Plivo low-balance email alert at ₹500; the server health check warns below ₹800.

**Still needed before opening a new country:**

1. Which countries come first.
2. How long an SOS keeps alerting, and who can stop it.
3. Whether guardians must confirm before they receive alerts.
4. Budget for extra servers and a monthly spend cap per country.
5. Expected users and peak traffic per country.

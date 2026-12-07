  # DEVI – Fresh legal draft for lawyer review

**Prepared:** 1 December 2026
**For:** the company's lawyer, to check and correct before release
**Covers:** Terms of Use, Privacy Policy, the guardian request (WhatsApp message and web page), and the other texts people see in the app

Everything below describes what the DEVI app and server actually do today, as checked in the code on 1 December 2026. Text in **[square brackets]** is for the lawyer to fill in or decide. Nothing here is final until the lawyer approves it.

---

## Part 0 – Notes for the lawyer

### How DEVI works, in short

1. A person installs DEVI (Android). Before anything else they see the consent screen: a notice that DEVI is not an emergency service, and three separate checkboxes (Terms of Use, Privacy Policy, 18 or older).
2. They enter their name and one guardian (name and mobile number). They can use SOS straight away as a **guest**, without an account. Signing in later with a WhatsApp code makes it a **registered account**.
3. A guardian is a person the user chooses to alert. Up to 3 guardians.
4. When the user presses SOS (with a 5-second countdown to cancel), DEVI reads the phone's location once and sends it to the server. The server sends each guardian a WhatsApp message with the user's name, the time and a link to a page that shows the location on a map, and makes an automated phone call to each guardian. If the guardian does not press 1 on the call, the call is tried again.
5. When the user taps "I am safe", the alert ends, the calls stop, and guardians get a WhatsApp message saying the user marked themselves safe.
6. Nobody at DEVI watches alerts. There is no control room. DEVI does not contact police.

### Points the lawyer needs to decide

1. **Retention periods.** Every period in Part 2, section 7 is marked [LAWYER]. The current system settings are given next to each so you can see what happens today.
2. **Guardians before they accept.** A guardian receives an invitation on WhatsApp and can accept, decline or stop. Until they answer, a real SOS still reaches them (so that a user is never left with nobody). A guardian who declines, stops, or does not answer in 7 days gets no SOS. Please confirm this is acceptable, and on what legal basis we process the guardian's number before they answer.
3. **Guardian invitations** go to every guardian a user adds. Part 3 describes the flow.
4. **Guests.** Guest SOS works without any sign-in. Guest guardians must have Indian (+91) numbers. A guest is identified only by a random ID stored on their phone.
5. **Where data is stored.** Database: Supabase, Mumbai region. Application server: Hostinger, India (as noted in your 26 Nov report). Meta (WhatsApp), Google Maps and the call providers (Plivo, Twilio) may process data outside India. OpenStreetMap Nominatim and BigDataCloud are no longer used: place names now come from Google only.
5a. **Retention (your report, Issue 6).** Your report recommends security logs for 1 year, and keeping delivery evidence (WhatsApp message IDs, call logs, "press 1" confirmations) for 2 years because of the consumer complaint period. The table in Part 2, section 7 is left for you to fill in with the final periods.
5b. **Guardian opt-out by phone (your report, Issue 2).** Your report asked for an opt-out "by phone and WhatsApp". Today guardians can opt out by replying STOP on WhatsApp, or on the guardian web page. A "press 9" option on the automated call was removed at the client's request. Please confirm this is enough.
5c. **Language.** The company decided on English only for the Terms, Privacy Policy and consent screen (your report suggested local languages too). Please confirm.
5d. **Age check.** 18+ by checkbox (not date of birth), as you confirmed on 30 Nov 2026.
6. **Grievance Officer.** DPDP requires a named contact. [Name, designation, email, phone.]
7. **Deleting data also withdraws consent.** Delete my data (guest) and Delete account (registered) now also withdraw consent. The consent record and a record of the deletion are kept as proof. Withdrawing consent alone does not delete data.
8. **Phone call permission.** The app asks for phone call permission. It is used only when the user taps a "Call" button inside DEVI (for example "Call Ravi" when an alert could not be sent). DEVI no longer places any call automatically from the user's phone. The old Privacy Policy says it does; this draft removes that.
8a. **App usage analytics (Firebase Analytics).** DEVI uses Firebase Analytics. Covered in Part 2 below. Please confirm whether agreeing to the Privacy Policy is enough, or whether users need a separate on/off choice for analytics.
9. **Camera and microphone.** Evidence recording (video and audio) exists in the code but is switched off and the permissions are removed from the app. If it is switched on later (planned "Phase 2"), the Terms, the Privacy Policy and the consent screen must change, and users must agree again.
10. **Governing law and courts.** [Confirm: laws of India, courts at ___.]
11. **Company details.** Macvel Software Solutions Private Limited, State Bank Colony, Ragland Nursery and Primary School, Satchiyapuram, Sivakasi, Tamil Nadu 626124, India. Email admin@macvelsoftware.com. [Confirm CIN and registered office if different.]

---

## Part 1 – Terms of Use

**DEVI – Terms of Use**
Last updated: [date] · Version: [version]

These Terms of Use ("Terms") apply to the DEVI mobile application and the DEVI websites at devi.macvelsoftware.com ("DEVI"). DEVI is provided by Macvel Software Solutions Private Limited ("we", "us", "our"). By ticking "I agree to the Terms of Use" and using DEVI, you agree to these Terms. How we handle personal data is explained separately in our Privacy Policy.

> **DEVI is not an emergency service.** No one at DEVI watches SOS alerts. In danger, call 112 (emergency) or 181 (women's helpline) yourself, as well as pressing SOS.

### 1. What DEVI does

DEVI helps you alert people you trust when you need help. You choose up to 3 people as your guardians. When you press SOS, DEVI:

- reads your phone's location once, at that moment;
- sends each guardian a WhatsApp message with your name, the time and a link that shows that location on a map;
- makes an automated phone call to each guardian about your alert, and calls again if they do not confirm.

When you tap "I am safe", DEVI ends your alert, stops the calls and tells your guardians on WhatsApp that you marked yourself safe.

### 2. DEVI is not an emergency service

- No one at DEVI watches, answers or follows up SOS alerts, at any time of day.
- DEVI does not send police, an ambulance or anyone else.
- DEVI does not pass your alert to the police or to any control room.
- An alert depends on your phone, battery, location (GPS) signal, mobile network, internet, WhatsApp, and our service providers. Any of these can fail. An alert can be late, or may not reach a guardian at all.
- A guardian may not see the message or answer the call.

In danger, always call 112 or 181 yourself, as well as pressing SOS. Do not rely on DEVI alone.

### 3. Who can use DEVI

You must be 18 years or older. By ticking "I confirm I am 18 years or older" you confirm that you are. DEVI is for personal use only.

### 4. Guest use and accounts

- **Guest:** you can use SOS without an account. Your guest data is linked to a random ID stored on your phone. As a guest, your guardians must have Indian (+91) mobile numbers.
- **Account:** you can sign in with your mobile number and a code we send on WhatsApp. Keep your phone and WhatsApp secure. You are responsible for what is done with your account.

### 5. Your guardians

- Add only people you know and trust, who are willing to help you.
- When you add a guardian, DEVI sends them a WhatsApp message asking them to accept or decline. A guardian who declines, stops, or does not answer within 7 days will not get your SOS alerts. Until they answer, they may still get your SOS alerts.
- You can see each guardian's status in Settings, and change or remove guardians at any time. You must keep at least one guardian.
- Do not add anyone to annoy, harass or frighten them.

### 6. Using SOS responsibly

- SOS starts after a 5-second countdown so you can cancel a mistake.
- Do not press SOS for fun, to test, or to trick anyone. If you want to test DEVI, tell your guardians first.
- Do not use DEVI to send false alerts, to harass anyone, or for anything unlawful.
- Do not try to break, overload or misuse DEVI, or get around its limits.

We may limit, suspend or stop your use of DEVI if you break these Terms or misuse DEVI.

### 7. Messages and calls to your guardians

WhatsApp messages and automated calls to your guardians are sent by our service providers in our name. We do not record the calls. We keep whether a guardian pressed 1 to confirm. Messages already delivered stay on your guardians' phones; we cannot delete them.

### 8. Your choices

In the app (Settings) you can:

- add, change or remove guardians;
- **Withdraw consent:** SOS then stops working on your phone until you agree again. Your data is not deleted.
- **Delete my data** (guest) or **Delete account** (registered): this deletes your data and also withdraws your consent. It cannot be undone. Some records may be kept where the law requires (see the Privacy Policy).

You can also delete a registered account on the web at devi.macvelsoftware.com/delete-account, or by email.

### 9. Our service

We work to keep DEVI running, but we cannot promise it will always be available, without errors, or that every alert will be delivered. We may change, pause or stop parts of DEVI. We will try to tell you in the app before an important change.

### 10. Limitation of liability

[LAWYER: draft the disclaimer of warranties and limitation of liability under Indian law. Points to cover: DEVI is provided "as is"; we are not liable for harm caused by an alert that is late or not delivered, a guardian not responding, or failure of networks, devices, WhatsApp or other providers; nothing limits liability that cannot be limited by law.]

### 11. Changes to these Terms

If we change these Terms in a way that matters, the app will show the new Terms and ask you to agree before you continue using SOS. The date and version at the top will change.

### 12. Governing law

These Terms are governed by the laws of India. [LAWYER: courts / dispute resolution.]

### 13. Contact

Macvel Software Solutions Private Limited
[Address]
Email: admin@macvelsoftware.com

---

## Part 2 – Privacy Policy

**DEVI – Privacy Policy**
Last updated: [date] · Version: [version]

This Privacy Policy explains what personal data DEVI collects, why, who it is shared with, how long it is kept, and your rights. DEVI is provided by Macvel Software Solutions Private Limited ("we", "us", "our"), the Data Fiduciary for the personal data described here.

### At a glance

- Your location is read only when you press SOS, once. DEVI does not track you.
- Your SOS goes only to the guardians you add. There is no control room, and we do not send it to the police.
- DEVI does not use your camera or microphone.
- Your contact list never leaves your phone.
- We do not sell your data or show ads, and we use no advertising trackers. We use Google Firebase Analytics to understand how the app is used; it never receives your SOS location, your guardians or your contact details.

### 1. Data we collect

**About you (the user):**

| Data | When | Why |
|---|---|---|
| Name | First setup, or your profile | To tell your guardians who needs help |
| Mobile number (registered accounts) | Sign up / sign in | To identify your account and send sign-in codes |
| Address (optional) | If you add it to your profile | To help your guardians find you |
| Guest ID (a random code) | When you use DEVI as a guest | To link your guest guardians and alerts without an account |
| Location: GPS position, accuracy and time | Only when you press SOS | To show your guardians where you were |
| Place name for that location | Right after an SOS | To show a readable address with the alert |
| SOS history: time, location, who was alerted, delivery and call results | When you press SOS | To send the alert, show you your history, and check problems |
| Consent records: which Terms and Privacy Policy versions you accepted or withdrew, and when | When you agree or withdraw | Proof of your consent, as the law requires |
| Sign-in codes (stored in a protected form) | When you request a code | To check the code you enter |
| Technical data: IP address, time of requests, app version, phone type (Android) | When the app talks to our server | Security, preventing misuse, fixing problems |
| App usage data (Firebase Analytics): a random app instance ID, phone model, Android version, app version, language, approximate country/region/city worked out from the IP address, and usage events (first open, sessions, time spent, app updates and removal) | While you use the app | To count users, understand how the app is used, and find problems on particular phones or versions. Never includes your SOS location, name, number, address or guardians |

**About your guardians:**

| Data | When | Why |
|---|---|---|
| Guardian's name and mobile number, as you entered them | When you add a guardian | To send the invitation and your SOS alerts |
| Guardian's answer (accepted, declined, stopped) and its time | When the guardian answers | To send SOS only to guardians who have not said no |
| Whether the guardian confirmed a call (pressed 1) | During an SOS | To know whether the alert was received |
| WhatsApp delivery status (sent, delivered, read, failed) and error code. No message text. | After each message | To know whether the alert reached them, and try again if not |

**Kept only on your phone:**

- the guardians you entered as a guest, and your setup name (encrypted on the phone);
- the date and version of the Terms and Privacy Policy you accepted;
- your contact list. If you pick a guardian from contacts, only that one name and number is saved. Your contact list is never uploaded.

### 2. Why we use your data

- To send your SOS to your guardians by WhatsApp and automated call, and to tell them when you are safe.
- To send guardians an invitation, and to respect their answer.
- To create and protect your account (sign-in codes on WhatsApp).
- To show your SOS history.
- To keep records of your consent and of deletion requests.
- To keep DEVI secure, prevent misuse (for example, limits on how many alerts unverified numbers can receive), and fix problems.
- To meet legal obligations and lawful requests.

We do not use your data for advertising or profiling, and we do not sell it.

[LAWYER: confirm the legal basis under the DPDP Act 2023 for each purpose: consent for users; for guardians before they accept, consent given through the user, or a legitimate use.]

### 3. Your consent

- On first use you agree separately to the Terms of Use, to this Privacy Policy, and confirm you are 18 or older.
- **Withdraw consent:** Settings → Withdraw consent. SOS stops working on your phone until you agree again. Your data is not deleted by this.
- **Delete my data / Delete account:** deletes your data and also withdraws your consent.
- Withdrawal does not affect anything done before it.
- If this Privacy Policy changes in a way that needs your agreement, the app will ask you again.

### 4. App permissions

- **Location (needed for SOS):** read once when you press SOS. Not read in the background, and not tracked.
- **Phone calls (optional):** used only when you tap a Call button inside DEVI, for example to call a guardian when an alert could not be sent. DEVI never calls anyone from your phone on its own.
- **Contacts (optional):** only to help you pick a guardian. Your contact list stays on your phone. You can type the name and number instead.
- DEVI does not ask for camera or microphone access.

### 5. Who receives your data

**Your guardians.** During an SOS they receive your name, the time, and a link to a page showing your location at the time of SOS, by WhatsApp; and an automated call with your name and location. When you tap "I am safe" they get a WhatsApp message saying so. The location page stops showing your location [24] hours after the alert ends, or [48] hours after the SOS if it is never ended. Guardians do not get live location. We cannot control what guardians do with messages after they receive them.

**Our service providers.** They process data only to provide their service to us:

| Provider | What they do | Data involved |
|---|---|---|
| Supabase (Mumbai, India) | Database | All data on our server (sensitive fields encrypted by us) |
| Hostinger (India) | Runs our server | All data passing through our server |
| Meta (WhatsApp Business Platform) | Sends SOS messages, guardian invitations, "I am safe" messages and sign-in codes | Mobile numbers, names, message contents |
| Plivo and/or Twilio | Automated SOS calls | Guardian numbers, your name and location in the call |
| Google Maps Platform | Shows the location on a map, and turns coordinates into a place name | Location coordinates |
| Google Firebase Analytics | App usage analytics | App usage data listed in section 1. No advertising ID; ad personalisation and Google signals off |

Some providers may process data outside India. [LAWYER: cross-border transfer wording.]

**Authorities.** We do not send alerts to the police automatically. We share data with police or other authorities only when the law requires it (for example a court order or lawful request), or when needed to help in an emergency you or your guardians ask for help with.

**DEVI staff.** Only authorised staff, only to look into a problem or your request. Every access to alert data in our admin dashboard is logged.

### 6. How we protect your data

- All traffic between the app, websites and our server is encrypted (HTTPS).
- Names, addresses, guardian details and alert addresses are encrypted in our database (AES-256-GCM). Mobile numbers used for lookup are stored as keyed hashes.
- Phone numbers are masked in our server logs.
- Access to the admin dashboard is restricted and logged.

No system is completely secure. If a personal data breach affects you, we will inform you and the Data Protection Board of India as the law requires.

### 7. How long we keep data

| Data | Kept for | Current system setting (for the lawyer) |
|---|---|---|
| Account and profile | Until you delete your account | Same |
| Guardians | Until you or they remove them, or you delete your data | Same |
| SOS history (location, times, delivery results) | [LAWYER] | Kept until deleted by the user (no automatic deletion yet) |
| Guest data for guests who stop using DEVI | [LAWYER] | Kept (no automatic deletion yet) |
| WhatsApp delivery statuses of SOS messages | As long as the SOS itself | Same |
| Other WhatsApp delivery statuses | [LAWYER] | 30 days |
| Sign-in codes | [LAWYER] | 7 days |
| SOS sending queue records | [LAWYER] | 30 days |
| Location page link for guardians | [LAWYER] | Location shown until 24 h after the alert ends (48 h max) |
| Pending guardian invitation not answered | 7 days, then removed | Same |
| Consent records | [LAWYER] | Kept; cannot be changed or deleted |
| Deletion records (who asked, when) | [LAWYER] | Kept |
| Admin access logs | [LAWYER] | 365 days (never under 180) |
| Server technical logs | [LAWYER] | [confirm] |
| App usage analytics (held by Google) | [LAWYER] | Google setting: 2 or 14 months [confirm] |
| Backups | [LAWYER] | [confirm] |

Records needed for a police investigation or legal case ("legal hold") are kept only while needed, then deleted.

### 8. Deleting your data

- **Guest:** Settings → Delete my data. Deleted at once from your phone and our server.
- **Registered:** Settings → Delete account (confirmed with a WhatsApp code), or on the web at devi.macvelsoftware.com/delete-account.
- **By email:** admin@macvelsoftware.com, subject "Delete my DEVI data". Use this if you lost access to your number. We may ask for details to confirm it is you. We aim to finish within [30] days.

Deleting removes your profile, guardians and SOS history, and withdraws your consent. If an SOS is still being sent, deletion waits until it is finished.

**What may be kept:** your consent records and a record that you asked for deletion (proof required by law), records under legal hold, and backups and logs until their period ends. WhatsApp messages already delivered stay on your guardians' phones.

Uninstalling the app does not delete data on our server. Use Delete my data or Delete account first.

### 9. Your rights

Under the Digital Personal Data Protection Act, 2023 and its Rules, you can:

- ask what personal data we hold about you and who we shared it with;
- ask us to correct or complete it;
- ask us to delete it;
- withdraw your consent at any time;
- nominate someone to act for you if you die or cannot act;
- complain to our Grievance Officer, and then to the Data Protection Board of India.

Contact us (section 12). We will reply within [LAWYER: period].

**Guardians** can stop at any time: reply STOP to DEVI's WhatsApp message, or, after accepting, open the link in the invitation and tap "Stop being a guardian". They can also contact us to use the rights above.

### 10. Children

DEVI is only for people aged 18 or older. We do not knowingly collect data from children. If you believe a child is using DEVI, contact us and we will delete their data.

### 11. Not an emergency service

DEVI only alerts the guardians you add. It does not replace police, ambulance or other emergency services, and alerts can be late or fail. In danger, call 112 (emergency) or 181 (women's helpline).

### 12. Contact and Grievance Officer

Macvel Software Solutions Private Limited
[Address]
Grievance Officer: [Name], [Designation]
Email: [email] · Phone: [phone]

### 13. Changes to this policy

We will publish any change here with a new date and version. If a change needs your agreement, the app will ask you again before you continue.

---

## Part 3 – Guardian request

### 3A. WhatsApp invitation (template `devi_guardian_invite`, approved by Meta 28 Nov 2026)

Sent when a user adds a guardian, and once more after 2 days if there is no answer.

> **Emergency contact request**
>
> Hello {guardian name},
>
> {user name} has added your number as an emergency contact on DEVI, a women safety app.
>
> If {user name} presses SOS, you will get a WhatsApp message with their location at that moment and an automated phone call.
>
> Please tap the button below to see what is shared and to accept or decline. This request expires on {date}.
>
> *Not expecting this? Reply STOP*
>
> [Button: Review request]

Note: changing this text means Meta must approve it again.

### 3B. Guardian web page (devi.macvelsoftware.com/guardian, opened from the button)

Two changes from the live page: it now says guardians also get a message when the user marks themselves safe, and "What DEVI keeps" now mentions delivery and call results. The live page will be updated after the lawyer approves.

**Request screen (not answered yet):**

> **{User name} has asked you to be their emergency contact**
>
> Hello {guardian name}, {user name} added your number as a guardian on DEVI, a women safety app.
>
> **What you will receive**
> Only when {user name} presses SOS:
> - a WhatsApp message with their name, their location at that moment, and the time;
> - an automated phone call about the same alert;
> - a WhatsApp message when they mark themselves safe.
>
> Nothing else. No tracking. No other messages.
>
> **DEVI is not an emergency service.** No one at DEVI watches alerts or contacts the police. If you get an alert, contact {user name} and, if needed, call 112.
>
> **What DEVI keeps about you**
> Your name and mobile number as {user name} saved them (encrypted), your answer here and its time, and whether messages and calls reached you. Until you answer, a real SOS from {user name} may still reach you.
>
> **You can stop at any time**
> Don't want any more requests? Reply STOP to DEVI's WhatsApp message. After you accept, you can also stop on this page.
>
> This request expires on {date}.
>
> By accepting, you agree to the DEVI Terms of Use and Privacy Policy. [links]
>
> [Accept, I will be a guardian]
> [Decline]

**After Accept:**

> **You are {user name}'s guardian**
> When {user name} presses SOS, you will get a WhatsApp message with their location and an automated call.
> DEVI is not an emergency service. If you get an alert, contact {user name} and, if needed, call 112.
> [Stop being a guardian]

**After Decline:**

> **You declined**
> You will not be their guardian. They may ask you again later; you can always decline.

**After "Stop being a guardian" (or a STOP reply on WhatsApp):**

Confirmation first:
> Stop for good? You will get no alerts from this person, and they cannot add you again.

Then:
> **You will not be asked again**
> You are not their guardian, and they cannot add you again.

**Link problems:**

- Expired: **This request has expired**
- No longer valid (removed or already answered): **This link is no longer active**
- Incomplete link: **This link is not complete.** Open the full link from the WhatsApp message.

[LAWYER: Should a guardian who accepts be asked to agree to the full Terms of Use, or only to a short guardian notice? Today the page says "By accepting, you agree to the DEVI Terms of Use and Privacy Policy".]

---

## Part 4 – Other texts people see (for checking)

### 4A. Consent screen (first screen of the app)

> **DEVI is not an emergency service**
> No one at DEVI watches SOS alerts. In danger, call 112 (emergency) or 181 (women's helpline) yourself, as well as pressing SOS.
>
> - Only when you press SOS, your name and your location at that moment go to your guardians by WhatsApp and an automated call.
> - No location tracking. DEVI does not use your camera or microphone.
> - Add only people who have agreed to be your guardians.
> - We never sell your data. The full Terms of Use and Privacy Policy are linked below.
>
> ☐ I agree to the Terms of Use
> ☐ I agree to the Privacy Policy
> ☐ I confirm I am 18 years or older
>
> [Continue] (works only when all three are ticked)

### 4B. Permission notice (shown before Android asks for permissions)

> **Location, calls & contacts**
> When you press SOS:
> - Your location is sent to your guardians when you press SOS. Only once, no tracking.
> - Phone calls are made only when you tap a Call button in DEVI.
> - Contacts are read only to help you pick a guardian. They stay on your phone and are never uploaded.
>
> Your location is not read when SOS is not active.
> [Not now] [Continue]

### 4C. SOS WhatsApp message to guardians (template `devi_agent_welcome`)

[Copy the exact approved text from Meta WhatsApp Manager. It contains: the user's name, their location (place name and a link to the location page), and the time of SOS.]

### 4D. Automated call to guardians (spoken, Indian English, woman's voice)

> Emergency SOS alert! {user name} has triggered an emergency alert in DEVI Safety {near place name}. Please check your WhatsApp and help immediately.
> Press 1 on your dial pad to acknowledge and confirm you received this alert.

The call is not recorded. If the guardian does not press 1, the call is tried again.

### 4E. "I am safe" message to guardians (template `devi_user_safe`)

> Update on the SOS alert from {user name}: they marked themselves as safe in the DEVI app at {time}.
>
> If you are not sure they are safe, please call {user name} directly.
>
> *DEVI – Women Safety*

### 4F. In-app dialogs

**Delete my data (guest):**
> This deletes your guardians and SOS history, and withdraws your consent. This cannot be undone.
> Some records, such as your consent record, may be kept where the law requires. See our Privacy Policy.

**Delete account (registered):**
> This deletes your account, guardians and SOS history, and withdraws your consent. This cannot be undone.
> Some records, such as your consent record, may be kept where the law requires. See our Privacy Policy.
> We will send a code on WhatsApp to confirm.

**Withdraw consent:**
> SOS will not work on this phone until you agree again.
> Your data is not deleted. To delete it, use Delete my data.

**Are you safe now?**
> This ends your alert and stops the calls to your guardians.

### 4G. SOS warnings in the app

- No guardian: *No guardian added. Nobody was alerted. Call 112 or someone you trust now.*
- No message sent: *Message not sent to anyone. Call 112 or someone you trust now.*
- Guardian did not agree: *{Name} did not agree to be your guardian. Nobody was alerted. Call 112 or someone you trust now.*
- One guardian not reached: *Message did not reach {name}. Call them now.*
- No internet: *No internet. Your alert is not sent yet. We keep trying. Call 112 now.*
- Sent: *Alert sent to your guardians.*

### 4H. Guardian status in the user's Settings

- *Accepted*
- *Waiting for reply*
- *Declined. Gets no SOS.*
- *Stopped alerts. Gets no SOS.*
- *No guardian will get your SOS. Add someone who agrees.*

# DEVI App Overview and Terms & Privacy Gap Review

Prepared 23 Nov 2026. This doc explains the DEVI app first: what it is, what it does, how data flows and what it's built with. Then it lists what's missing from DEVI's Terms of Use and Privacy Policy and what we should add.

The gap list comes from checking DEVI's current live documents against another safety app's Terms and Privacy Policy (My SOS Family, version of 29 Aug 2026). We'll write our own wording. This doc only lists the topics we're missing.

**Rule:** our documents must only say what the app really does today. If we write a promise the app doesn't keep, that's a bigger risk with Google Play and the DPDP Act than leaving a topic out. So each item below is marked:
- **Text only:** we can add it to the document now.
- **Code first:** the app must do it before we write it.

---

## 1. About the DEVI app

DEVI is a women's safety app by Macvel Software Solutions Private Limited. Pressing SOS sends the user's location at that moment to up to 3 guardians she chose, by a WhatsApp message and an automated phone call.

No one at DEVI watches alerts. The guardians are the ones who help, and the app tells the user to call 112 or 181 herself.

- **Live:** Android app 1.0.2 (build 3) on Google Play since 18 Nov 2026, package `com.macvelsoftware.devi`, India only.
- **Registered user:** signs in with a mobile number and a 6-digit code on WhatsApp.
- **Guest:** can send an Instant SOS without an account. The guest is identified by a random Guest ID on the phone.
- **Guardians** don't need to install the app.
- **Team side:** a web admin dashboard (view only) shows SOS records, users and delivery status.

---

## 2. Functionality

### In the app
- **SOS button:**
  - A tap starts a 5-second countdown, so an accidental press can be cancelled.
  - Pressing and holding for 1.5 seconds sends the SOS straight away, with no countdown.
  - "I'M SAFE" ends an alert, after a confirmation.
- **Location** is read once when SOS is pressed. There's no background or live tracking.
- **Offline SOS:** if there's no internet, the SOS is saved on the phone and sent automatically when the network returns, even if the app was closed. Meanwhile the phone calls the first guardian directly using the SIM.
- **Guardians:** up to 3, picked from contacts or typed in. The last guardian can't be removed.
- **SOS history and settings.**
- **Account deletion,** in the app and on the web (devi.macvelsoftware.com/delete-account/).
- **First launch:** a Terms screen, then a separate permission explanation before Android asks for each permission.

### On the server
- **WhatsApp alert** from an approved template: the user's name, the time and a Google Maps link.
- **Automated call** to each guardian (Plivo for India, Twilio as backup). The guardian presses 1 to confirm.
- **Retry queue:** failed messages and calls are tried again. An SOS still goes out even if the database is down.
- **Delivery status** per guardian (delivered, read, failed), from Meta's webhook.
- **Guardian web link** showing where SOS was pressed and whether the user marked herself safe. It expires 24 hours after the alert ends.
- **Admin dashboard:** 2FA login, with SOS records, users and delivery status. Every view is written to an audit log.
- **Daily clean-up** of data that's no longer needed.

### Turned off or removed on purpose
- Evidence recording with the camera and microphone (built, off until Phase 2).
- Live location tracking.
- Control room.
- SMS alerts.
- The in-app 112 button.

---

## 3. App flow (data flow)

**How data moves between the parts**

![DEVI data flow](diagrams/devi_data_flow.png)

**What happens when SOS is pressed**

![DEVI SOS flow](diagrams/devi_sos_flow.png)

Only the backend talks to the database and the outside providers. The app, the dashboard and the guardian page talk only to the backend.

**Step 1. First launch**
- The app shows the Terms screen, and the user taps "Agree & Continue".
- The accepted version and time are saved **on the phone only**.
- A permission explanation follows, then Android's own prompts (location, phone, contacts).

**Step 2. Guest setup**
- The user enters a name (optional) and a guardian.
- The app makes a random Guest ID and sends the Guest ID and guardians to the server (`POST /api/user/guest`).
- The server stores the guardians encrypted.

**Step 3. Registered sign-in**
- The user enters a mobile number, and the server sends a 6-digit code on WhatsApp.
- When the code checks out, the server gives the app a login token that can be revoked.
- OTP rows are deleted after 7 days.

**Step 4. SOS pressed**
- The app reads GPS once (latitude, longitude, accuracy, time).
- The app saves the SOS on the phone **before** sending, so it isn't lost if the app is killed.
- The app sends it to the server (`POST /api/sos/trigger`) with an idempotency key, so a retry never creates a second alert.
- The server stores the SOS with encrypted coordinates and address, then turns the coordinates into a place name using a geocoding service.
- For each guardian, the server sends a WhatsApp message (name, time, map link) and places an automated call that speaks the user's name and place. The guardian presses 1 to confirm.
- Meta's webhook sends back delivered, read or failed. The call provider's webhook (signature checked) sends back answered or pressed 1.
- If something fails, the retry queue tries again.

**Step 5. No internet**
- The SOS stays on the phone, and a background job keeps trying to send it.
- The phone calls the first guardian directly with the SIM. This call doesn't go through our server, and we don't receive its audio.

**Step 6. "I'M SAFE"**
- The app tells the server, which stops further calls.
- The guardian link shows "safe" and expires 24 hours later.

**Step 7. Admin view**
- Staff sign in with a password and a 2FA code.
- Opening an SOS record writes who opened it and when to the audit log, which is kept for 365 days.

**Step 8. Account deletion**
- In the app or on the web page, the user gets a fresh WhatsApp code, and the server deletes the profile, guardians and SOS history.
- If an SOS is still being sent, deletion waits.
- Guests can only email us today. There's no guest delete button yet.

**Step 9. Daily clean-up**
- OTP after 7 days.
- WhatsApp delivery statuses after 30 days.
- Finished retry jobs after 30 days.
- Audit log after 365 days.
- Server logs rotate after 180 days.
- SOS history is kept until the account is deleted.

---

## 4. Tech stack

**Mobile app**
- Flutter (Dart), Android. iOS and web folders exist but aren't released.
- Main packages:
  - `geolocator`: GPS
  - `flutter_contacts`: picking guardians
  - `shared_preferences` and `flutter_secure_storage`: local data and the login token
  - `workmanager`: offline SOS retry
  - `http`: API calls
  - `url_launcher`: calls and links
  - `uuid`: idempotency key and Guest ID
  - `phone_numbers_parser` and `country_picker`: phone numbers
  - `audioplayers`: siren
- Android permissions:
  - Internet
  - Location (fine and coarse, **foreground only**)
  - Phone call (CALL_PHONE, for the offline fallback)
  - Contacts (optional)
  - Wake lock and Foreground service
- Camera and microphone are removed from the manifest. Background location isn't requested.

**Backend**
- Node.js with Express 4, plus WebSocket (`ws`) for the live dashboard.
- Security: `helmet` (headers), `express-rate-limit`, JWT login tokens, AES-256-GCM field encryption with keyed-hash lookup for phone numbers, and audit logging.
- Providers: `@supabase/supabase-js`, `plivo`, `twilio`, and the Meta WhatsApp Cloud API over HTTPS.
- `cloudinary` is installed for evidence upload. It's used only when evidence recording is turned on (off now).

**Database**
- Supabase (Postgres) with row-level security, so only the backend can reach it.
- The retry queue uses Supabase Queues.
- Separate development and production projects, with daily backups.

**Web**
- React 19, Vite and React Router 7.
- The admin dashboard is at `/admin/` and the guardian page at `/track/`.
- The public pages `/privacy/`, `/delete-account/` and the landing page `/` are plain HTML.

**Hosting**
- A Hostinger VPS running NGINX and pm2.
- `devi-api.macvelsoftware.com` (API) and `devi.macvelsoftware.com` (website, dashboard, privacy, delete page).

**Outside services that receive personal data**
- **Supabase:** all stored data.
- **Meta WhatsApp:** guardian numbers, the user's name, alert time, map link, OTP.
- **Plivo and Twilio:** guardian numbers, the user's name, the spoken place.
- **Geocoding:** BigDataCloud, OpenStreetMap Nominatim, and Google if the key is set. They receive SOS coordinates only.
- **Google Maps:** the coordinates inside the map link, when the guardian opens it.

---

## 5. Terms of Use: what's missing

**DEVI today:** there's no full public Terms of Use page. The app shows only a 7-point summary (`frontend/lib/legal/terms_content.dart`): what DEVI does, the "not an emergency service" notice, what we collect, who can see the data, guardians, false alarms, and your choices.

**Add:** a full Terms of Use page at `devi.macvelsoftware.com/terms/`, the same style as `/privacy/`. Link it from the app's Terms screen, the landing page and the Play listing. Keep the short version in the app, with a link to the full page.

These are the topics the full page is missing.

### T1. Age and acceptance
- **Missing:** an age rule. The app never asks the user's age.
- **Add:** "You must be 18 or older. By tapping Agree you accept these Terms." This is **text only**.
- **Code first:** an 18+ checkbox in the app.

### T2. No guarantee that a guardian will act
- **Missing:** a clear line on this.
- **Add:** "We don't guarantee that a guardian will see, answer or act on an alert." This is **text only**.

### T3. Keep another way to ask for help
- **Missing:** this line. The 112 / 181 advice is already there.
- **Add:** "Keep another way to ask for help. Don't rely on DEVI alone." This is **text only**.

### T4. Guardian permission and opt-out
- **Missing:**
  - The user's duty to tell guardians before adding them.
  - A ban on adding emergency or helpline numbers as guardians.
  - Any way for a guardian to opt out.
- **Add now (text only):** the user must tell guardians first, and must not add 112, 181, 100 or any helpline as a guardian.
- **Code first:**
  - A guardian opt-out route, such as IVR "press 9", email, or STOP handled by our webhook. Our WhatsApp number doesn't read replies today, so **don't write "reply STOP"** until we build it.
  - Blocking helpline numbers on the add-guardian screen.

### T5. Provider rules
- **Missing:** that WhatsApp and the call providers have their own rules.
- **Add:** they may block or limit messages, and that's outside our control. This is **text only**.

### T6. Acceptable use
- **Missing:** everything except the false-alarm line.
- **Add:**
  - Don't use DEVI to harass or track anyone.
  - Don't add people as guardians to spam them.
  - Don't send fake alerts.
  - Don't try to break or overload the service.
  - We may block numbers that misuse it.

  This is **text only**. The backend already rate-limits SOS from unverified numbers.

### T7. Account and device responsibility
- **Missing.**
- **Add:** keep your phone and WhatsApp code safe, keep your guardians' numbers up to date, and keep the app updated. This is **text only**.

### T8. Price
- **Missing.**
- **Add:** "DEVI is free today. If we ever charge, we'll tell you first and you can choose." This is **text only**.

### T9. "As is" service
- **Missing.**
- **Add:**
  - An "as is" clause.
  - "Pressed 1" means only that the call was answered and 1 was pressed. It doesn't mean help is on the way.

  This is **text only**, and the lawyer should word it.

### T10. Limits on our liability
- **Missing.** This is the **biggest legal gap**.
- **Add:** a liability clause written for Indian law. The Consumer Protection Act 2019 limits what we can exclude, so **the lawyer must write this**.

### T11. Suspension and termination
- **Missing.**
- **Add:**
  - We can suspend misuse.
  - The user can delete their account at any time, in the app or at /delete-account/.
  - What happens to their data after that (link to the privacy policy).

  This is **text only**. Deletion already exists.

### T12. Governing law and courts
- **Missing.**
- **Add:** the laws of India and the courts at a city the lawyer chooses. This is **text only**.

### T13. Ownership and licence
- **Missing.**
- **Add:** Macvel owns DEVI, the user gets a personal, limited licence, and the user must not copy or reverse-engineer the app. This is **text only**.

### T14. Changes to the Terms
- **Missing in the text.** The app already shows the Terms again when the version changes.
- **Add:**
  - "We'll show you the new Terms in the app before they apply."
  - A version number and exact date.
  - Remove the "draft" label from `v4-draft`.

  This is **text only**.

### T15. Contact and defined words
- **Missing:** a legal contact address and short definitions.
- **Add:**
  - The company address and contact email.
  - Definitions of "guardian", "SOS" and "guest".

  This is **text only**.

### T16. Google Play
- **Missing.**
- **Add:** a short line that Google Play's terms also apply to the download. This is **text only**.

---

## 6. Privacy Policy: what's missing

**DEVI today:** the live policy at devi.macvelsoftware.com/privacy/ is honest and matches the app. It has 12 sections, a clear "at a glance" summary, an exact retention table, and states plainly that there are no ads or analytics, no live tracking, and no camera or microphone. Keep all of that. These are the topics it's missing.

### P1. A section for guardians
- **Missing:** guardians are covered only from the user's side.
- **Add now (text only):**
  - What we hold about a guardian: their name and number as entered by the user, and their delivery and "pressed 1" records.
  - We use them only for SOS, never for marketing.
  - A guardian can email us to be removed.
- **Code first:** "We tell guardians when they are added" and "reply STOP".

### P2. Where the data comes from
- **Missing.**
- **Add:** data comes from the user, from their phone (location and technical data), and from providers (WhatsApp and call delivery status). This is **text only**.

### P3. Legal basis
- **Missing:** the policy only says "consent" in general terms.
- **Add:** we rely on consent, and in a threat to life we may also rely on the DPDP Act's "legitimate uses" (the lawyer should confirm the exact clause). This is **text only**.

### P4. No marketing messages
- **Missing as a clear line.**
- **Add:** we only send SOS alerts and sign-in codes, never marketing or promotional messages. This is **text only**, and it's true today.

### P5. Website and cookies
- **Missing.**
- **Add:** a short paragraph about our website. **Check first** what the admin dashboard keeps in the browser (login token) before writing "no cookies". The landing page has no JavaScript. This is **text only, after checking**.

### P6. More recipients
- **Missing:**
  - Professional advisers (lawyers, auditors).
  - What happens to data if DEVI or Macvel is merged or sold.
  - **Google Geocoding API.** The backend sends SOS coordinates to Google when `GOOGLE_MAPS_API_KEY` is set (`backend/src/services/geocode.service.js`). The list says only "map links".
- **Add:**
  - Advisers, when needed.
  - A business-transfer line: the data moves under the same promises, and users are told.
  - Google Geocoding in the provider list.

  This is **text only**. **Check the live server .env first** for Google.

### P7. Country of each provider
- **Missing:** only one general "outside India" line.
- **Add:** the country or region for each provider: the Supabase region, Meta, Plivo, Twilio, Google and BigDataCloud. **Check the Supabase project region** in its dashboard. This is **text only, after checking**.

### P8. More rights
- **Missing:**
  - The right to nominate someone (DPDP Act Section 14).
  - The right to complain to the Data Protection Board of India.
  - How long we take to reply.
- **Add:** all three. Nominations can be handled by email for now. This is **text only**. An in-app nominee form is Phase 2.

### P9. Who we are and contact
- **Missing:**
  - The company registration number (CIN).
  - A named Grievance Officer.
  - A separate privacy email.
  - A reply time.
- **Add:**
  - The CIN.
  - The Grievance Officer's name and designation.
  - privacy@macvelsoftware.com instead of admin@.
  - "We acknowledge within 48 hours" (or whatever time we choose).

  This is **text only**, but someone has to own that mailbox.

### P10. Version and changes
- **Missing:** the policy says only "November 2026".
- **Add:** "Version 1.0, last updated [exact date]", and how we tell users about big changes. The app showing the new version on its next launch already works. This is **text only**.

### P11. Age, to match Play
- **DEVI today:** the policy says 18+, which is fine.
- **Add:** nothing in the text. Make sure the Play Console target audience is "18 and over" so the two match.

---

## 7. Fixes to our current text

These are mistakes in DEVI's own current documents.

1. **In-app Terms, "Your choices":** "You can withdraw consent by uninstalling the app" is wrong, because uninstalling doesn't delete data on our server. Change it to "Delete your account in Settings or at devi.macvelsoftware.com/delete-account/, or email us."
2. **In-app Terms, "False alarms":** "A 5-second countdown lets you cancel an accidental SOS" is true only for a tap. Holding SOS sends at once. Change it to "Tap SOS for a 5-second countdown you can cancel; press and hold to send at once."
3. **Privacy policy, "Stored locally":** it says guest guardian details "are not necessarily transmitted". In fact, guest guardians **are** sent to our server. Remove "guest guardian details" from that list.
4. **Privacy policy, providers:** add Google Geocoding (see P6).
5. **BigDataCloud:** we call their free `reverse-geocode-client` endpoint from our server. Check their terms. If it's for apps only, it may be blocked, and we'd need their server API or would have to remove it.
6. **Same text in three places:** the in-app Terms, the privacy page and Play Data safety must say the same thing. Change all three together.

---

## 8. Order of work

1. **Now, text only.**
   - Write the full Terms of Use page (section 5).
   - Add the "text only" parts of section 6.
   - Fix section 7.
   - Send it all to the lawyer.
2. **Before publishing**, check three facts on the live system: whether `GOOGLE_MAPS_API_KEY` is set, the Supabase region, and the BigDataCloud terms.
3. **Code first, then text.** Build these, then update the documents:
   - an 18+ checkbox and a consent record on the server
   - guest data delete
   - guardian opt-out (IVR "press 9" and email first, a WhatsApp notice after Meta approves the template)
   - blocking helpline numbers as guardians
4. **Publish together:** the new Terms page, the privacy update, the in-app Terms version bump and Play Data safety, all in one release.

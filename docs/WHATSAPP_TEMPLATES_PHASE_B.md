# DEVI – WhatsApp templates for Phase B (guardian consent) and "I am safe"

Drafted 27 Nov 2026, updated the same day. To submit in Meta WhatsApp Manager, in the same WhatsApp
Business Account as `devi_agent_welcome` (SOS) and `devi_agent_pin` (OTP).

Based on: "DEVI – Guardian Consent Flow" (docs) and the legal review of 26 Nov 2026 (Issue 2:
guardians must be told and must be able to say no).

Decided 27 Nov 2026:
- `devi_guardian_invite` is the only template Phase B needs. The 2-day reminder sends the same
  template again (the expiry date is a variable, so it is right both times).
- A guardian who declines, stops or does not answer is shown to the user in the app only (no message).
- `devi_user_safe` ("I am safe", Phase C) is optional, submitted now only to save waiting time later.

## How to submit

1. WhatsApp Manager → **Message templates** → **Create template**
2. Category: **Utility** (never Marketing: Meta holds back Marketing messages per person, error 131049,
   which is what stopped every SOS on 11 Nov)
3. Name: exactly as below (lower case, underscores)
4. Language: **English (US)** (`en_US`, same as the SOS template)
5. Variable type: **Name** (named variables like `{{user_name}}`, same as the SOS template)
6. Paste the header, body, footer and button as written, fill in the sample values, submit.

If Meta changes the category to Marketing, do not accept it: edit the wording (keep it about this one
request, no "join", "download", "free", offers or app-store words) and submit again, or appeal.

The guardian page in the button (`https://devi.macvelsoftware.com/guardian/`) is built in Phase B.
Meta does not open the link when approving, so the template can be submitted now.

---

## 1. `devi_guardian_invite` (required)

**Sent to:** a guardian, right after a user adds them; once more after 2 days if they have not
answered; once to every guardian already saved when Phase B goes live.

**Header** (Text):
```
Emergency contact request
```

**Body:**
```
Hello {{guardian_name}},

{{user_name}} has added your number as an emergency contact on DEVI, a women safety app.

If {{user_name}} presses SOS, you will get a WhatsApp message with their location at that moment and an automated phone call.

Please tap the button below to see what is shared and to accept or decline. This request expires on {{expiry_date}}.
```

**Footer:**
```
Not expecting this? Reply STOP
```

**Button:** Call to action → **Visit website** → URL type **Dynamic**
- Button text: `Review request`
- URL: `https://devi.macvelsoftware.com/guardian/?t={{1}}`

**Sample values for Meta:**
- `guardian_name`: `Ravi`
- `user_name`: `Priya`
- `expiry_date`: `4 Dec 2026`
- URL `{{1}}`: `a1B2c3D4e5F6g7H8i9J0`

---

## 2. `devi_user_safe` (optional, Phase C)

**Sent to:** every guardian who got an SOS alert, when the user taps "I am safe".

**Body:**
```
Update on the SOS alert from {{user_name}}: they marked themselves as safe in the DEVI app at {{time}}.

If you are not sure they are safe, please call {{user_name}} directly.
```

**Footer:**
```
DEVI – Women Safety
```

**Buttons:** none

**Sample values for Meta:**
- `user_name`: `Priya`
- `time`: `08:45 pm, 27 Nov`

Why the last line: someone could force the user to tap "I am safe". The guardian is told to check
for themselves rather than stand down.

---

## After approval

Both templates were approved by Meta as Utility on 28 Nov 2026.

`devi_guardian_invite` is the backend's default, like the SOS template: nothing to add in `.env`.
To stop invitations and reminders without a code change, set `WHATSAPP_GUARDIAN_INVITE_TEMPLATE=off`
in `backend/.env` and restart. SOS and everything else keep working as today.

`devi_user_safe` is not used yet: the "I am safe" message (Phase C) is still to be built.

## Not changed now

The SOS template `devi_agent_welcome` is not changed. A version with an opt-out line
("Not expecting this? Reply STOP") for guardians who have not accepted yet can come after Phase B is
tested, because changing the SOS template is the riskiest change of all.

## Cost

Each template message is a paid Utility conversation. Per new guardian: 1 invite, at most 1 reminder
(the same template). One-time backfill: 1 invite per guardian already saved.

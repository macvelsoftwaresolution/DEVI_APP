# DEVI Commands Runbook

As of 18 Nov 2026. Every command the team runs for DEVI, on a laptop and on the server, with what each one is for. Shared copy: "DEVI Commands Runbook" Claude Doc (https://claude.ai/artifact/XpwnuuJijaLuiPUq5XBwBf). Keep both in step.

## Where things live

The backend runs on one Hostinger VPS under pm2 as `devi-backend`; other company apps share that pm2, so commands always name `devi-backend`.

| What | Where |
| --- | --- |
| Code repository | github.com/macvelsoftwaresolution/DEVI_APP (branch `main`) |
| Server folder | `/var/www/DEVI_APP` (backend in `backend/`, admin web in `web/`) |
| pm2 app | `devi-backend`, settings in `backend/ecosystem.config.cjs` |
| API | https://devi-api.macvelsoftware.com/api |
| Public landing page ("DEVI Safety", Play Store link + QR) | https://devi.macvelsoftware.com/ (root only; file `web/public/landing/index.html`) |
| Admin dashboard, privacy policy, delete-account page | https://devi.macvelsoftware.com/admin/login (all admin pages under /admin/; old /login goes to the landing page), /privacy/, /delete-account/ (served from `web/dist`) |
| NGINX config copies | `deploy/nginx/` in the repo |
| Backend settings and secrets | `backend/.env` on the server (never in git); every key is explained in `backend/.env.example` |
| Database | Supabase: separate development and production projects since 10 Nov 2026 |
| Android signing key | `frontend/android/key.properties` + the `.jks` file it names (never in git; keep a backup) |

## Local setup (developer laptop)

Needs Node.js 18 or newer, the Flutter SDK, Git and Chrome. A local backend always uses the **development** Supabase project, never production.

**Get the code**

```bash
git clone https://github.com/macvelsoftwaresolution/DEVI_APP.git
cd DEVI_APP
```

**Backend (API, port 5005)**

```bash
cd backend
npm install                 # first time, or after package.json changes
cp .env.example .env        # then fill it with the development values
npm run dev                 # starts on http://localhost:5005, restarts on file changes
npm test                    # unit tests, no database needed
```

**Admin web (dashboard and public pages)**

```bash
cd web
npm install
npm run dev                 # http://localhost:5173
npm run lint                # code style check
npm run build               # production build into web/dist
```

**Flutter app**

```bash
cd frontend
flutter pub get                               # first time, or after pubspec.yaml changes
flutter run                                   # on a connected phone or emulator
flutter run -d chrome                         # in the browser, uses the local backend
flutter run --dart-define=SERVER=live         # force the live server
flutter run --dart-define=SERVER=local        # force the local server
```

## Server (live)

Connect with SSH, then work in `/var/www/DEVI_APP`. Each block below is one task.

**Deploy new backend code**

```bash
cd /var/www/DEVI_APP
git pull
cd backend
npm ci --omit=dev           # exact versions from package-lock.json, no dev tools
pm2 restart devi-backend
pm2 logs devi-backend --lines 50   # watch it start without errors
```

**Deploy the admin web and public pages**

```bash
cd /var/www/DEVI_APP/web
npm ci
npm run build               # NGINX serves web/dist, no restart needed
```

**After changing backend/.env**

```bash
pm2 restart devi-backend    # .env is read only when the server starts
```

**Status and logs**

```bash
pm2 status                              # is devi-backend online?
pm2 logs devi-backend --lines 100       # recent output
pm2 logs devi-backend --err --lines 100 # errors only
```

**Health check**

```bash
curl https://devi-api.macvelsoftware.com/api/health
curl -H "X-Health-Key: <HEALTH_CHECK_KEY>" https://devi-api.macvelsoftware.com/api/health/deep
```

The first only says the server is up; the deep check also tests the database, queue and provider balances. Never paste the key into chats or tickets.

**First start on a new server (once)**

```bash
cd /var/www/DEVI_APP/backend
pm2 start ecosystem.config.cjs
pm2 save                    # start again after a reboot
```

**After editing an NGINX config**

```bash
sudo nginx -t               # check the config first
sudo systemctl reload nginx
```

## Admin dashboard accounts and 2FA

Give every person their own operator account; never share your own password or 2FA setup key. Run these on the server in `/var/www/DEVI_APP/backend`. Passwords and setup keys are printed once: hand them over in person or over a channel you trust.

**Operator accounts (one per person)**

```bash
npm run admin:user -- create ravi            # new account: prints password + 2FA setup key
npm run admin:user -- list                   # all accounts
npm run admin:user -- reset-password ravi    # new password, signs them out everywhere
npm run admin:user -- reset-2fa ravi         # new setup key (lost phone), signs them out everywhere
npm run admin:user -- signout ravi           # end all their sessions
npm run admin:user -- disable ravi           # stop access; open sessions end within a minute
npm run admin:user -- enable ravi
```

Usernames are 3 to 40 characters: a-z, 0-9, dot, dash, underscore. The first `create` fails with "run db/login-security.sql first" until that file has been run in Supabase.

**Adding the setup key on a phone:** Google Authenticator (or Microsoft Authenticator) → + → Enter a setup key → paste the key → Time based. Sign in then asks for username, password and the 6-digit code.

**The shared .env admin (ADMIN_USERNAME)**

```bash
npm run admin:hash     # new ADMIN_PASSWORD_HASH line for .env (asks for the password twice)
npm run admin:2fa      # new ADMIN_TOTP_SECRET line for .env
pm2 restart devi-backend
```

A new hash or 2FA key signs every open admin session out. When every operator has an account, set `ADMIN_ENV_LOGIN=off` in `.env` and restart, to retire the shared login.

## Database (Supabase)

SQL files live in `backend/db/` and run in Supabase Dashboard → SQL Editor; production and development are separate projects, so check the project name at the top before every run. A new database needs them all; otherwise run a file only when a code change brings it, before deploying that code. Keep a note of which files each project has had (open question: confirm login-security.sql on production).

| File | What it does |
| --- | --- |
| `schema.sql` | Main tables, for a brand-new project |
| `rls.sql` | Locks tables to the backend only (put the secret key in `.env` first, or every SOS fails) |
| `grants.sql` | Lets the backend role use every DEVI table |
| `otp.sql` | WhatsApp login codes; nobody can sign in without it |
| `login-security.sql` | Sign-out everywhere and operator accounts with 2FA |
| `sos-coords.sql` | Encrypted SOS location column |
| `resolved-by.sql` | Who closed an SOS and when |
| `guardian-acks.sql` | Guardians who pressed 1 on the SOS call |
| `sos-queue.sql` | SOS retry queue (install Queues in Integrations first, with "Expose Queues via PostgREST" on) |
| `sos-dispatch.sql` | SOS sends survive a crash between saving and queueing |
| `sos-health.sql` | Queue numbers for the health check |
| `whatsapp-status.sql` | WhatsApp delivered / read / failed statuses from Meta |
| `sos-whatsapp-sends.sql` | Which WhatsApp went to which guardian, for the dashboard |
| `dashboard.sql` | Dashboard counts done in the database |
| `audit.sql` | Admin audit log |
| `retention.sql` | Daily clean-up of data no longer needed |
| `fresh-start-2026-10-27.sql`, `fresh-start-2026-11-10.sql` | **Delete all data.** Never run on production now that the app is live |

**Data scripts (backend folder, with the same .env as the server)**

Each is a dry run that only shows what would change, until `-- --apply` is added.

```bash
npm run migrate:phone              # dry run: old numbers to +91 format
npm run migrate:phone -- --apply   # writes the change
npm run rotate:key -- --apply      # re-encrypt data after a new ENCRYPTION_KEY (old key in ENCRYPTION_OLD_KEYS)
```

## App release (Google Play)

The live app is 1.0.2 (build 3), package `com.macvelsoftware.devi`, India only, published 18 Nov 2026.

1. Raise the version in `frontend/pubspec.yaml`. `version: 1.1.0+4` = version name 1.1.0 (what users see) + build number 4 (must be higher than every build already uploaded, today 3).
2. Make sure `frontend/android/key.properties` and the `.jks` key are on the build laptop. Without the same key, Play rejects the upload; if the key is lost the app can never be updated.
3. Build:

    ```bash
    cd frontend
    flutter clean
    flutter pub get
    flutter build appbundle --release   # output: build/app/outputs/bundle/release/app-release.aab
    ```

4. Play Console → Test and release → Production → Create new release → upload the `.aab` → release notes → Save → Publishing overview → Send for review.
5. Managed publishing is on: after approval, press **Publish changes** yourself.

Before every submit, check Play Console → App content: sign-in details (review account `REVIEW_PHONE` + `REVIEW_OTP` from the server `.env`, 10 digits without +91), Data safety still matches the privacy policy, and any new permission is declared.

## Tests and checks before a deploy

Run these from the repo root, one line at a time, on a laptop before pushing to `main`; all must pass.

```bash
cd backend && npm test            # backend unit tests (347 passing on 18 Nov 2026)
cd web && npm run lint && npm run build
cd frontend && flutter analyze
```

**Test calls and load (development only)**

```bash
node scripts/test-plivo-call.js +91XXXXXXXXXX    # one Plivo test call to that number
node scripts/test-twilio-call.js +91XXXXXXXXXX   # one Twilio test call
node scripts/load-test.js --total 300 --concurrency 50   # many SOS at once; refuses the production API
```

Run the test call scripts from the backend folder. They cost money and ring a real phone: always give a team number (with no number, the Twilio script calls a default number in the code). Run the load test only against a local server on the development database, with no WhatsApp, call or Maps keys.

**After a deploy:** health check (Server section), then one login and one test SOS to a team guardian on the live app.

## Rules: never do these

- Never `pm2 restart all` or `pm2 stop all`: other company apps run on the same pm2. Always name `devi-backend`.
- Never `npm install` on the server: use `npm ci --omit=dev`, so the server runs exactly the tested versions.
- Never run a `fresh-start-*.sql` file now: they delete all users, guardians and SOS history.
- Never commit `.env`, `key.properties`, the `.jks` key or the Data safety CSV export.
- Never point a local backend or a load test at the production database.
- Never share your admin password or 2FA setup key; make an operator account instead.
- Never paste secrets (keys, tokens, `HEALTH_CHECK_KEY`, `REVIEW_OTP`) into chats, tickets or AI tools. If one leaks, change it and restart.
- Never delete the Google review account: Google uses it for every app update.

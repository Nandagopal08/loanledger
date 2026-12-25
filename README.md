# LoanLedger

Android loan EMI calculator and loan-management app for an admin and a team of
field staff. They can calculate loans, register borrowers, approve and disburse
loans, collect daily / weekly / 15-day / monthly / yearly instalments, issue PDF
receipts, track outstanding and overdue balances, and export reports. All amounts
are in Indian Rupees (₹).

```
LOAN EMI/
├── backend/   Node.js + Express + TypeScript REST API, PostgreSQL / Supabase (Drizzle ORM), EMI engine, tests
├── mobile/    React Native + Expo (SDK 58) + TypeScript Android app, also exported as the web admin panel
└── docs/      API, EMI engine, database, Android build and deployment guides
```

| Document | What it covers |
| --- | --- |
| [docs/EMI_ENGINE.md](docs/EMI_ENGINE.md) | Formulas, day-count conventions, calendar rules, rounding, allocation, early closure |
| [docs/API.md](docs/API.md) | Every REST endpoint, roles, request/response shapes, error format |
| [docs/SUPABASE.md](docs/SUPABASE.md) | Connecting the backend to your Supabase project |
| [docs/DATABASE.md](docs/DATABASE.md) | PostgreSQL tables, constraints, money representation, audit trail |
| [docs/ANDROID_BUILD.md](docs/ANDROID_BUILD.md) | Dev builds, APK and AAB, signing, icons, push setup |
| [docs/DEPLOYMENT.md](docs/DEPLOYMENT.md) | Production backend deployment, security checklist, backups |

## Quick start (local development)

Prerequisites: Node 20+ (tested on Node 25), PostgreSQL 15+ client/server tools on PATH
for local development (`brew install postgresql@18`), and,
for Android, Android Studio / SDK with JDK 17 or 21.

### 1. Backend

```bash
cd backend
npm install
cp .env.example .env          # then set JWT_SECRET (see the comment in the file)
npm run db:dev                # local PostgreSQL on port 54329 (data in backend/.data/pg); skip when using Supabase
npm run seed                  # creates the admin from SEED_ADMIN_EMAIL / SEED_ADMIN_PASSWORD
npm run seed -- --demo        # optional: 2 staff, 4 borrowers, sample loans (no payments)
npm run dev                   # API on http://localhost:4000/api/v1
```

**Database:**
- **Production:** Supabase. Put its *Session pooler* connection string in `DATABASE_URL` in `backend/.env`; see [docs/SUPABASE.md](docs/SUPABASE.md).
- **Local development:** with `DATABASE_URL` empty, the server uses the local PostgreSQL started by `npm run db:dev`. That server runs on its own port (54329) and never touches another Postgres you may be running.
- **Schema setup:** tables are created by the SQL migrations in `backend/migrations` on startup, or with `npm run db:migrate`.

If you seed without `SEED_ADMIN_PASSWORD`, a random admin password is printed
once. Alternatively, open the app on an empty database: the first sign-up becomes
the administrator.

### 2. Mobile app

```bash
cd mobile
npm install
npx expo start                # then scan the QR code with Expo Go on your phone
```

With `EXPO_PUBLIC_API_URL` left unset, the app talks to the backend on the computer
running `npx expo start` (port 4000), so Expo Go works on a phone on the same Wi-Fi.
If your Wi-Fi blocks phone-to-computer traffic (common on office/college networks),
connect the phone and computer to a phone hotspot instead. (`npx expo start --tunnel`
only helps the app itself load; API calls still need a backend the phone can reach,
set with `EXPO_PUBLIC_API_URL`.)

Expo Go needs to support SDK 58; if it says the project is incompatible, update
Expo Go from the Play Store. Expo Go on Android has no remote push notifications;
`npx expo run:android` builds a development build with everything.
See [docs/ANDROID_BUILD.md](docs/ANDROID_BUILD.md) for APK/AAB commands.

### Web admin panel

The same app runs in a browser, with a sidebar layout on wide screens:

```bash
cd mobile && npm run build:web      # writes ../dist/admin
cd ../backend && npm run dev        # serves it at http://localhost:4000/admin
```

Open `http://localhost:4000/admin` (or `http://<your-LAN-IP>:4000/admin` from another
computer) and sign in with any LoanLedger account; admin-only pages and actions are
enforced by the API exactly as in the Android app. PDFs and Excel files download
through the browser, and the sign-in token is kept in the tab's session storage
(closing the browser signs you out). Rebuild with `npm run build:web` after changing
the app. For live development use `npm run web` (opens on port 8081 and calls the
API on port 4000). Set `ADMIN_WEB_DIR` in the backend `.env` to serve it from elsewhere.

### 3. Tests and checks

```bash
cd backend
npm test                      # engine + API integration tests (local Postgres, database loanledger_test)
npm run test:engine           # financial engine only, no database
npm run typecheck
cd ../mobile && npm run typecheck && npx expo-doctor
```

The API tests need `npm run db:dev` running.
- **Which database:** they only ever use `TEST_DATABASE_URL`, never `DATABASE_URL`.
- **Safety check:** they refuse to run unless the database name ends in `_test`, so they can't wipe your Supabase data.

## Roles

| Capability | Admin | Staff |
| --- | :---: | :---: |
| Dashboard | whole business | own portfolio & collections |
| EMI calculator | ✓ | ✓ |
| Register / edit borrowers | ✓ (any, can reassign) | ✓ (assigned to them) |
| Create loans | ✓ | only if "can create loans" is granted |
| Approve, disburse, cancel, reschedule, close loans | ✓ | – |
| Collect payments, partial / advance / settlement | ✓ | ✓ (assigned loans) |
| Receipts (download / share / print) | ✓ | ✓ (own & assigned) |
| Reports & export | all 12 | collection, transaction, overdue & staff reports for own data |
| Staff management, app settings, audit log | ✓ | – |

Role checks are enforced by the API on every request. The app also hides
admin-only screens from staff.

## Feature status

Implemented and covered by automated tests or verified against the running API:

- EMI engine: flat and reducing balance; daily, weekly, 15-day, monthly and yearly frequencies; calendar-aware due dates (month-end, leap year); three day-count conventions; final-instalment rounding; zero interest; processing fee.
- JWT auth with server-side sessions (logout revokes the token), bcrypt hashing, role-based access, rate limiting, helmet, input validation (zod), safe error responses.
- Borrowers: CRUD, search and filters, soft deactivation, loan and payment history, outstanding and overdue totals. Identity documents keep only type + last 4 characters.
- Loans: create → approve (schedule generated) → disburse → active/overdue → completed, plus cancel, edit before approval with an audit diff, documented rescheduling (superseded instalments are kept), statement PDF.
- Payments: regular, partial, advance and full settlement (early closure with future interest waived). Atomic transactions, idempotency keys plus a confirm-before-repeat guard against duplicate submits, PDF receipts with frozen snapshots.
- Overdue: automatic marking (every 15 minutes and on each payment), ageing buckets 1–7 / 8–15 / 16–30 / 30+, staff and borrower filters, call/SMS reminder shortcuts. Optional late fees are off by default and stored separately.
- Dashboard: all totals and charts computed from the database (SQL aggregates).
- Reports: 12 report types with date, staff, borrower, frequency, status and method filters; PDF and Excel export.
- Staff: create, edit, activate/deactivate (ends their sessions), reset password, borrower/loan assignment, performance, activity log.
- Notifications: in-app list, Expo push with delivery status taken only from Expo receipts, per-user preferences, reminder job with de-duplication.

Known limitations and items for a next iteration:

- **Payment reversal** is not implemented. Payments are immutable; correcting a wrongly recorded payment needs an admin-approved reversal workflow (planned). Until then, record corrections as an adjusting note and contact the developer.
- **Borrower SMS/WhatsApp sending** is done from the staff member's phone (pre-filled SMS / WhatsApp link). No SMS gateway is integrated, because that needs provider credentials.
- **Payment gateway** is intentionally not integrated (out of scope unless configured).
- **Document uploads** (KYC images) are not stored. Only a masked reference is kept, by design.
- Remote push needs an EAS project ID (`EAS_PROJECT_ID`) and a development or production build.
- Settlement quotes accrue interest pro-rata on the current period's scheduled interest (see EMI_ENGINE.md). Lenders with a different foreclosure policy should adjust `settlementQuote`.

## Run it publicly from your Mac (ngrok)

Your Mac can act as the public server through an [ngrok](https://ngrok.com) tunnel,
so the app works on any network without paid hosting:

```bash
brew install ngrok
ngrok config add-authtoken <your-token>     # once, from dashboard.ngrok.com
cd backend && npm run public                # production server + tunnel; Ctrl+C stops both
```

- Public address: `https://freely-laboring-plausible.ngrok-free.dev` (your ngrok account's
  free fixed domain; change it with `NGROK_DOMAIN=... npm run public`).
- App download page: `/download`. Web admin panel: `/admin`.
- The public APK is built with that address baked in (HTTPS only):
  `EXPO_PUBLIC_API_URL=https://freely-laboring-plausible.ngrok-free.dev/api/v1`.
- Everyone's app works **only while `npm run public` is running and the Mac is awake
  and online**. The script keeps the Mac from idle-sleeping while it runs.
- Browsers see ngrok's one-time "You are about to visit" notice on the first visit;
  tap **Visit Site**. The app's own API calls skip it.
- Set `TRUST_PROXY=true` (the script does) so sign-in rate limits apply per visitor.
- Change the default admin password before sharing the link.

## Download the Android APK

The built APK is at `dist/LoanLedger.apk`. While the backend is running, it is also served at `http://<server>:4000/download`. See [docs/ANDROID_BUILD.md](docs/ANDROID_BUILD.md#downloadable-apk).

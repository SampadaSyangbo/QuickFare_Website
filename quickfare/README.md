# QuickFare

One card for every bus in Kathmandu Valley. Passengers tap in and tap out with a QR code (on their phone or a printed card), fares are worked out by distance, and bus companies get exact records of every rupee.

This build covers **every user story in the project report**: the core release (fares, QR cards, validator, recharge, admin, live map) and the second round (family cards, discounts, daily free ride, self-correction, settlement, operator portal, alerts, route simulation and the Nepali/English switch).

---

## 1. Run it on your computer (5 minutes, no accounts needed)

You need **Node.js 20 or newer** ([nodejs.org](https://nodejs.org), choose the LTS version).

1. Unzip the project and open the `quickfare` folder in **VS Code** (File → Open Folder).
2. Open the terminal in VS Code (**Terminal → New Terminal**) and run:

   ```bash
   cd web
   npm install
   npm run dev
   ```

3. Open **http://localhost:5173** in your browser.

That's it. The app starts in **local demo mode**: everything runs inside your browser and the data is saved in that browser only. There are no servers to set up.

### Demo accounts (local mode)

The password for all of them is `demo1234`.

| Role | Phone | What to try |
| --- | --- | --- |
| Passenger (Rs. 500 balance) | 9800000010 | Home QR code, recharge, trips, report a problem, apply for a printed card |
| Passenger (low balance, Rs. 15) | 9800000011 | Gets the "low balance" message at the validator |
| Student passenger (Rs. 300, approved student discount) | 9800000012 | Student fare badge, expiry reminder, lower fare at the validator |
| Conductor (buses on route R1) | 9800000003 | Start a trip, scan, Next Stop / Undo, end trip |
| Conductor (routes R2 to R4) | 9800000004 | Second bus, to test boarding another bus without tapping out |
| Cashier | 9800000002 | Cash top-up with receipt |
| Admin | 9800000001 | Dashboard, cards, applications and discount checks, disputes and corrections, alerts, settlement, routes and simulation, fares, fleet, reports, audit log |
| Bus company manager (Bagmati Demo Yatayat) | 9800000005 | Own buses, today's takings, recent trips, settlements |

You can also register a brand-new passenger. In demo mode the OTP appears on screen instead of being sent by SMS.

### Try a full journey (two browser tabs)

1. **Tab 1:** log in as the passenger (9800000010). You will see the QR code that changes every 30 seconds.
2. **Tab 2:** log in as the conductor (9800000003), choose the bus and direction, and press **Start trip**.
3. Point the laptop webcam at the QR code in tab 1 (or show it on another screen). You will see a green **BOARDED** banner.
4. Press **Next stop** a few times, wait at least 10 seconds, then scan again. You will see a green **FARE DEDUCTED** banner, and the balance in tab 1 updates by itself.
5. No webcam? Use **"Type card number"** on the validator with the passenger's 16-digit card number.

There is also a printed demo card (for a passenger with no smartphone). Its QR text is `QFP.0f1e2d3c4b5a69788796a5b4c3d2e1f0`: put it into any QR generator, print it or show it on screen, and scan it.

A second printed card is not linked to anyone, so you can try **family card linking**: log in as Sita, open **Cards**, and link card number `9779 2026 1207 0013` with activation code `135790`.

### Try the second-round features

- **Nepali:** press **नेपाली** at the top. The **१२३ / 123** button next to it switches between Nepali and English numerals.
- **Discount:** as the student (9800000012), scan his card number at the validator: the banner says **🎓 STUDENT - check ID card** and 4 km costs Rs. 13.75 instead of Rs. 25. Passengers apply on the **Cards** page with a photo of their ID; the admin checks it under **Applications → Discount ID checks**.
- **Daily free ride:** after Rs. 100 of fares in one day (Nepal time), the next ride is free. The passenger home page shows the progress bar.
- **Forgot to tap out?** End the conductor's trip while a passenger is on board. The passenger then uses **Correct exit stop** in **Trips**. Small refunds are paid at once; refunds above Rs. 30 wait in **Disputes → Fare corrections**.
- **Settlement:** yesterday's draft appears by itself under **Settlement**. Approve it to lock it for good. The bus company manager sees only their own line.
- **Simulation:** **More → Routes & Simulation → Start** puts a purple "SIMULATED" bus on the live map.

Each browser tab keeps its own login, so the passenger and the conductor can be logged in side by side. Use **"Reset demo data"** at the top of the page to start over.

> **Camera and security need https:// or localhost.** Opening the dev server from your phone at `http://192.168.x.x:5173` will not work: browsers block the camera and the encryption features on plain http addresses. To test on phones, deploy the app (section 3) and open the https link.

---

## 2. Online mode with Supabase (real accounts that work on any phone)

Local mode keeps data in one browser. For a real shared database, use the free **Supabase** plan.

### 2.1 Create the database

1. Create a free account at [supabase.com](https://supabase.com) and click **New project**.
2. Open **SQL Editor** and run these files **in this order** (open each file, copy all of it, paste it, and press Run):
   1. `supabase/migrations/20261207000001_schema.sql`
   2. `supabase/migrations/20261207000002_functions.sql`
   3. `supabase/migrations/20261207000003_security.sql`
   4. `supabase/migrations/20261207000004_cron.sql`. Before this one, turn on **pg_cron** under Database → Extensions. It closes forgotten tap-outs every 10 minutes.
   5. `supabase/migrations/20261207000005_round2.sql`. Discounts, free ride, corrections, family cards, settlement (with a nightly pg_cron job at 00:15 Nepal time), operator managers, alerts and simulation. It also makes the private storage bucket `discount-ids` for ID card photos.
   6. `supabase/seed.sql`. This adds the demo bus companies, stops, routes, buses and fare rules.

   If you use the Supabase CLI instead, `supabase link` and then `supabase db push` runs the migrations for you.
3. Go to **Authentication → Sign In / Providers → Email** and turn **off** "Confirm email". QuickFare logs people in with their phone number through an internal email address, so there is no inbox to confirm.

### 2.2 Point the web app at Supabase

In the `web` folder, copy `.env.example` to `.env` and fill it in. You'll find both values under **Project Settings → API**:

```
VITE_DATA_MODE=supabase
VITE_SUPABASE_URL=https://YOUR-PROJECT.supabase.co
VITE_SUPABASE_ANON_KEY=your-anon-public-key
```

Stop `npm run dev` (Ctrl + C) and start it again.

### 2.3 Make yourself admin

1. Register your own account in the app.
2. In the Supabase SQL Editor run `select public.qf_promote('98XXXXXXXX', 'ADMIN');` with your phone number.
3. Log out and log in again. From now on, give staff their roles in **Admin → Fleet & Staff**: the person registers first, then you change their role and assign conductors to buses. For a **bus company manager**, also choose their company.

### 2.4 Online payments (eSewa and Khalti test mode). Optional.

Payments go through two **edge functions** in `supabase/functions`. Install the [Supabase CLI](https://supabase.com/docs/guides/cli), then run:

```bash
supabase login
supabase link --project-ref YOUR-PROJECT-REF
supabase secrets set SITE_URL=https://your-site.vercel.app
supabase secrets set KHALTI_SECRET_KEY=your-khalti-sandbox-secret-key   # from Khalti's test merchant dashboard
supabase functions deploy payment-init
supabase functions deploy payment-verify
```

- **eSewa** works without extra secrets. It uses eSewa's public test merchant (`EPAYTEST`). When you have a real merchant account, set `ESEWA_PRODUCT_CODE`, `ESEWA_SECRET_KEY` and `ESEWA_ENV=live`.
- **Khalti** needs a sandbox secret key. Set `KHALTI_ENV=live` and a live key later.
- The app never trusts the redirect. `payment-verify` asks the gateway for the real status, and the database credits each payment **only once** (story E-03).

### 2.5 SMS for OTP

Sending SMS in Nepal costs money, so OTPs are in **demo mode**: the code is shown on screen. To send real SMS, connect a provider such as Sparrow SMS inside the `request_otp` function in `20261207000002_functions.sql`. It has a comment marking the spot.

---

## 3. Put it online (free) with Vercel

1. Push the project to GitHub.
2. On [vercel.com](https://vercel.com), click **Add New → Project** and import the repository.
3. Set **Root Directory** to `web`. Vercel detects Vite by itself (build command `npm run build`, output `dist`).
4. Under **Environment Variables**, add the three `VITE_...` values from section 2.2. Leave them out to deploy in local demo mode.
5. Click **Deploy**. You get an `https://...vercel.app` link that works on any phone. It can be installed with "Add to Home Screen" and the camera works.

Netlify works too: the `public/_redirects` file is already there.

---

## 4. What is built

| Area | Stories |
| --- | --- |
| Accounts | P-01 registration with OTP, P-02 login, persistent session, password reset |
| Cards | P-03 QR that changes every 30 s with countdown, P-04 live balance, P-08 block and unblock (password + OTP), P-11 printed QR cards, P-16 online card application |
| Money | P-05 online recharge (demo gateway locally, eSewa/Khalti sandbox in Supabase mode), P-07 full ledger with running balance, P-12 low-balance message with recharge link, A-07 cash top-up with receipt, E-03 duplicate callbacks credited once, E-05 small overdraft at exit |
| Journeys | C-01 to C-08 validator (start trip, Next Stop / Undo, camera scanner with torch, green/red result with sound and vibration, automatic tap-in/tap-out with override, 10-second double-scan guard), C-09 manual card number, C-10 run summary, C-11 end trip with auto-close, E-01 auto-close on trip end / boarding another bus / after 3 hours, E-02 expired and reused QR codes rejected, E-04 safe retries with scan IDs |
| History | P-06 trip history, P-13 report a problem, A-09 dispute queue with refunds |
| Admin | A-01 routes and stops with cumulative km, A-02 fare rules with effective dates, A-03 buses, companies and staff, A-04 printed card batches (print / save as PDF), A-05 card and ledger lookup, A-06 block / unblock / replace with reason, A-10 dashboard, A-11 reports with CSV and PDF, A-13 audit log that cannot be edited |
| Map | P-15 live map (Leaflet + OpenStreetMap, road lines from OSRM), arrival estimates, crowding colours, bus shown at its last stop when there is no GPS, C-13 optional GPS from the conductor's phone |

**Second round**

| Area | Stories |
| --- | --- |
| Family and cards | P-09 link a printed card with its card number and activation code, top it up remotely, unlink (the balance stays with the cardholder), P-10 self-service replacement of a lost card (balance and discount move to the new card) |
| Language | P-14 Nepali / English switch with an option for Nepali numerals (passenger, public and login pages; admin pages stay in English) |
| Discounts | F-07 apply with an ID photo (made smaller on the phone first), F-08 admin review with the photo beside the details, F-09 discount applied on every trip and switched off by itself on the expiry date, with reminders 30 and 7 days before, C-12 STUDENT / SENIOR badge on the validator |
| Free ride | F-01 progress on the home page, F-02 single free ride after the daily amount or a daily cap, F-03 both modes and amounts set in the fare rules with effective dates |
| Corrections | F-10 passenger picks the real exit stop after a forgotten tap-out, F-11 at most 2 a month, within 7 days, refunds above Rs. 30 held for admin review (all three numbers are in the fare rules) |
| Bus companies | F-04 every trip records its company, F-05 nightly settlement per company (draft, then approved and locked for good, CSV and PDF), F-06 bus company manager portal |
| Admin | A-08 manual credit or debit with a reason, A-12 alerts for two buses within 5 minutes, blocked card shown, reused or expired QR, many forgotten tap-outs, many corrections and large corrections, A-14 route simulation on the live map |

---

## 5. How it is organised

```
quickfare/
├── web/                         React + Vite + TypeScript + Tailwind CSS
│   └── src/
│       ├── core/                fare formula, card numbers, money, types (shared rules)
│       ├── api/
│       │   ├── types.ts         the one interface every screen uses
│       │   ├── local/           local demo mode: whole backend in the browser + unit tests
│       │   ├── supabase/        Supabase mode: calls the SQL functions and edge functions
│       │   └── seedData.ts      demo companies, stops, routes, buses, fares, accounts
│       ├── lib/                 router, data hooks, i18n (Nepali text in i18n-ne.ts), photo resize
│       ├── pages/               public, passenger, validator, staff (cashier), admin, operator
│       └── components/          UI kit, QR code, camera scanner, bus map, print sheet
└── supabase/
    ├── migrations/              tables, row-level security, SQL functions, scheduled job
    ├── functions/               payment-init and payment-verify (eSewa, Khalti)
    ├── seed.sql                 starting data (made from web/src/api/seedData.ts)
    └── tests/                   SQL tests for the database
```

**Rules that keep the money safe**

- Money is stored as whole **paisa** (no decimals), so balances are always exact.
- Every balance change writes a ledger row with the running balance. In Supabase mode this happens only inside locked database functions, and the ledger and audit log refuse edits and deletes.
- Row-level security means each person can only read their own cards and trips. Staff see what their role needs.
- QR codes are signed and expire after 45 seconds. Printed card codes are stored only as scrambled hashes.

---

## 6. Tests

```bash
cd web
npm test            # 67 unit tests: fares, discounts, free ride, scanning, ledger, payments,
                    # disputes, corrections, family cards, alerts, settlement, simulation
```

The database tests run against a local PostgreSQL. `00_local_supabase_stub.sql` stands in for Supabase's `auth` schema. On a fresh database, run the stub, then the five migrations, then `seed.sql`, then **one** of the test files with `psql`: `quickfare_test.sql` (core) or `quickfare_round2_test.sql` (second round). Each expects a fresh database.

Where possible, test names use the test case IDs from the project report (TC-01 to TC-27).

---

## 7. Known limitations

- **OTP is in demo mode** and **payments use the gateways' test mode** until an SMS provider and merchant accounts are connected.
- **Local mode** keeps data in one browser, so a conductor's phone and a passenger's phone do not share data. Use Supabase mode for that.
- Arrival times are estimates (distance at 15 km/h). Stop coordinates are approximate, so check them on OpenStreetMap in Admin → Routes.
- The OSRM road-line service is a free public demo. If it is down, the map draws straight lines between stops.
- `npm run typecheck` runs the TypeScript checker. The build does not depend on it, so a type warning never blocks a deployment.
- The **Nepali text** was written for this project and should be checked by a native speaker before real use. Admin and conductor screens are in English.
- In local mode the ID photo is kept in the browser's storage (it is resized to about 100-200 KB first). In Supabase mode it goes to the private `discount-ids` bucket, which only the owner and admins can open.
- The nightly settlement and the 3-hour auto-close run on a schedule in Supabase (pg_cron). In local mode they run when someone opens the app.

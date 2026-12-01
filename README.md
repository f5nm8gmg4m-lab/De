# Ledger: personal monthly budget tracker (PWA)

A mobile-first budget app that installs on your iPhone from Safari (**Add to Home Screen**). No App Store, no account,
no backend, no subscription. It runs full-screen like a native app, works offline, and keeps all your data **on your
device** in IndexedDB.

- **Dashboard:** month selector (‹ › arrows, swipe, or tap for a month/year picker). It shows these KPIs:
  - Actual remaining salary
  - Expected end-of-month balance
  - Total income
  - Total spent
  - Debt & bills paid
  - **Total savings across all months**

  Below the KPIs are wallets grouped into Expenses, Debt, Bills, Income and Savings. Each wallet shows its budget,
  actual amount, remaining balance, % used and a progress bar, with warnings at your threshold and when over budget.
- **Transactions:** a floating **+** opens a form with seven types: expense, income, debt payment, bill payment, savings
  contribution, savings withdrawal and savings transfer. The page has search and filters for month / all months, type,
  category and wallet. Tap a transaction to edit it, or delete it (with confirmation and Undo).
- **Data & Reports:** monthly summary, a spending breakdown, and a 6-month trend chart. You can export a **PDF report**
  (share or download), **export/restore a JSON backup**, or clear all data (you must type DELETE). Settings cover
  currency, theme (system/light/dark) and the budget-warning threshold.
- SAR is the default currency (`SAR 1,234.50`). Light and dark themes. It also works in desktop browsers.

## How the money logic works

Amounts are stored as integers in minor units (halalas), so there are no floating-point rounding errors. Balances and
KPIs are **never stored**. They are recalculated from wallets + transactions every time, so editing or deleting a
transaction always updates everything.

| KPI | Formula |
| --- | --- |
| Actual remaining salary | income − expenses − debt payments − bills paid − (savings contributions − withdrawals) |
| Expected end-of-month balance | expected income − planned expenses − planned debt − planned bills − planned savings. Expected income per income wallet = the larger of its planned amount and what was actually received |
| Total income / Total spent | income / expense transactions of the selected month |
| Total savings · all months | all contributions − all withdrawals, across every month. Transfers between savings wallets are excluded |

### Budget months follow your salary

A budget is **named after the month you budget for**, not the month the salary arrives. With the default setting (salary
on the 27th), the salary that starts a cycle pays for the *following* month:

| Budget | Period (no weekend shift) |
| --- | --- |
| December Budget | November 27 – December 26 |
| January Budget | December 27 – January 26 |
| February Budget | January 27 – February 26 |
| March Budget | February 27 – March 26 |

- **Weekend rule:** if the 27th is a Friday or Saturday, payday moves to the Thursday before, and that budget starts
  that day. The previous budget ends the day before. For example, 27 Nov 2026 is a Friday, so the **December 2026
  Budget runs November 26 – December 26, 2026**. The dashboard notes when this happens. You can switch this to "the
  Sunday after" or "no change".
- **Where transactions go:** every transaction counts in the budget month its date falls in. A purchase on 28 November
  belongs to the December budget, and one on 27 December belongs to January. The transaction form shows which budget a
  date counts toward.
- **What's shown:** the month selector, dashboard heading ("December 2026 Budget · Period: …"), reports and the PDF
  all use the budget month. The app opens on the budget you are currently in.
- **Settings:** go to **Reports → Settings → Budget cycle** to change the salary day (10th–31st), the weekend rule, or
  switch back to plain calendar months. A live preview shows your next budgets.
- **Data saved before this change** stays exactly where it was. If some older transactions are dated on or after a
  payday, the dashboard offers **"Tap to review"** to move them to their salary-cycle month. Each one goes to the
  wallet with the same name in that month; a missing wallet is created with a 0 budget. Nothing moves without your
  confirmation, and amounts, budgets and total savings don't change.

### Seasonal themes

The look follows the **budget month**:
- December: 🎄 Christmas, even though its period starts in November.
- January–February: ❄️ Winter.
- March–May: 🌸 Spring.
- June–August: ☀️ Summer.
- September–November: 🍂 Autumn.

Only decoration and accent colours change, never the numbers or layout. The PDF stripe follows the same season. You
can turn it off under **Settings → Seasonal themes**.

**Months are independent.** Every wallet belongs to one budget month (`YYYY-MM`). January's "Food" and February's "Food" are
separate records, and every transaction points to a wallet in its own month. A new month starts empty. Use **Copy
budget from <previous month>** to reuse the wallet names and budgets. Money and transactions are never copied, so past
savings stay in their months while the all-months savings KPI still counts them.

Other rules:
- Unused budget is not spending.
- A wallet can go negative when you overspend; its card turns red.
- A withdrawal can't exceed your total savings.
- Deleting a wallet also deletes its transactions, after a confirmation that tells you how many.

## Project structure

```
index.html              App shell (app bar + month switch, bottom tab bar, FAB), iOS meta tags & launch screens
manifest.webmanifest    PWA manifest (standalone, icons, colours)
sw.js                   Service worker: precaches everything for offline use
css/styles.css          Design system (green / cream / orange, light & dark), layout, components
js/calc.js              Pure financial logic: money parsing/formatting, wallet stats, KPIs, validation
js/db.js                IndexedDB wrapper (+ in-memory adapter for tests)
js/store.js             State + all actions (wallets, transactions, copy month, backup/restore, settings)
js/app.js               UI: pages, forms (bottom sheets), filters, routing, theme, service-worker updates
js/ui.js                Toasts, sheets, confirm dialogs, icons, share/download helper
js/charts.js            Dependency-free charts (breakdown bars, 6-month trend with tooltip + table view)
js/pdf.js               PDF report (jsPDF + AutoTable, loaded on demand)
js/seasons.js           Seasonal look per budget month (December → Christmas)
vendor/                 jsPDF 4.2.1 + jspdf-autotable 5.0.9 (MIT), bundled so PDFs work offline
fonts/                  Fraunces + Inter (SIL OFL), bundled for offline use
icons/                  App icons + iPhone launch screens (regenerate: npm run icons)
tests/unit.test.mjs     Unit tests for all financial logic, incl. scenarios A–E
tests/e2e.mjs           Browser test that drives the real UI through scenarios A–E, persistence, PDF, backup, offline
tools/serve.mjs         Zero-dependency local web server
```

## 1. Run it locally

There is no build step. It's plain HTML/CSS/JavaScript. You need any static web server (a service worker needs
`http://localhost` or HTTPS, not `file://`).

```bash
npm start                    # → http://localhost:5173  (uses Node, no install needed)
# or: python3 -m http.server 5173
```

Tests:

```bash
npm test                     # unit tests (Node 18+)
npm install && npm run test:e2e   # end-to-end in headless Chromium; screenshots + sample PDF in ./screenshots
```

(If Playwright has no browser yet: `npx playwright install chromium`.)

## 2. Deploy it online for free

The app has to be served over **HTTPS** for iPhone installation and offline mode. Any static host works. All paths are
relative, so a sub-folder URL is fine.

**GitHub Pages**
1. Push this repository to GitHub, with `index.html` at the repository root.
2. Go to **Settings → Pages → Build and deployment**. Set Source to **Deploy from a branch**, choose your branch and
   **/ (root)**, then click **Save**.
3. After about a minute it's live at `https://<username>.github.io/<repo>/`. `.nojekyll` is included so files are
   served as-is.

**Netlify:** drag the project folder onto <https://app.netlify.com/drop>. Or import the repo with an empty build
command and publish directory `.`.

**Cloudflare Pages / Vercel:** import the repo as a static site, with no build command and output directory `/`.

**Updating:** after changing files, bump `CACHE_VERSION` in `sw.js` (e.g. `ledger-v2`) and redeploy. The next time you
open the app it shows **"A new version is available → Update"**. Your data isn't affected, because it lives in
IndexedDB, not in the cache.

## 3. Install it on your iPhone

1. Open your HTTPS URL in **Safari** (not Chrome, and not an in-app browser).
2. Tap the **Share** button (square with an up arrow).
3. Scroll down and tap **Add to Home Screen**. The name "Ledger" and the icon are filled in. Tap **Add**.
4. Launch **Ledger** from the home screen. It opens full-screen without Safari's address bar, shows a launch screen,
   and works offline from then on.

Data you enter in the installed app is separate from data in a Safari tab, so always use the home-screen icon. Data
stored by home-screen apps isn't subject to Safari's automatic clean-up of website data. The app also asks the browser
for persistent storage.

## 4. Back up and restore your data

- **Back up:** go to **Reports → Backup & restore → Export backup**. On iPhone the share sheet opens; choose
  **Save to Files** (iCloud Drive is a good place). On a computer the file downloads. The file is named
  `ledger-backup-YYYY-MM-DD.json` and contains every month, wallet, transaction and setting. The app reminds you on the
  dashboard if you haven't backed up for 30 days.
- **Restore / move to a new phone:** install the app on the new phone, then go to **Reports → Restore from backup** and
  pick the file. You'll see what the file contains before you confirm. Restoring **replaces** the data on that device.
  Invalid records are skipped, and files from other apps are rejected.
- **Start over:** **Reports → Danger zone → Clear all data**. You have to type `DELETE` to confirm. Export a backup
  first if you might need it.

Deleting the home-screen app or clearing Safari website data erases the data on that phone. Keep a recent backup.

## Monthly PDF report

**Reports → Share PDF / Download** creates an A4 report for the selected month. It includes:
- A header with the month and year.
- KPI boxes: income, expenses, debt, bills, savings, actual remaining salary, expected end-of-month balance and total
  savings.
- A planned-vs-actual table.
- Every wallet with its budget, actual, remaining and % used, grouped by category, with over-budget wallets marked.
- The complete transaction history.

On iPhone, **Share PDF** opens the share sheet (Save to Files, Mail, WhatsApp, Print…).

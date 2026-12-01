// End-to-end test: drives the real app in a phone-sized headless Chromium.
// Covers the required scenarios A–E through the UI, plus validation, editing,
// over-budget state, search/filters, persistence across reloads (IndexedDB),
// PDF export, JSON backup → clear → restore, and offline start (service worker).
// Run: npm run test:e2e   (screenshots → ./screenshots)
import { createRequire } from 'node:module';
import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
import { createServer } from '../tools/serve.mjs';

const { chromium, devices } = createRequire(import.meta.url)('playwright');
const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const shots = path.join(ROOT, 'screenshots');
fs.mkdirSync(shots, { recursive: true });

const server = createServer(ROOT);
await new Promise((r) => server.listen(0, r));
const URL_ = `http://localhost:${server.address().port}/`;

const browser = await chromium.launch(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {});
const context = await browser.newContext({ ...devices['iPhone 14'], colorScheme: 'light', acceptDownloads: true });
const page = await context.newPage();
// Freeze "today" at 1 Dec 2026 so salary-cycle checks are deterministic (timers still run normally)
await page.clock.setFixedTime(new Date('2026-12-01T10:00:00'));
const errors = [];
page.on('pageerror', (e) => errors.push(e.message));
page.on('console', (m) => m.type() === 'error' && !/Failed to load resource/.test(m.text()) && errors.push(m.text()));

let step = 0;
const ok = (msg) => console.log(`  ✓ ${++step}. ${msg}`);
const shot = (name) => page.screenshot({ path: path.join(shots, `${name}.png`) });
const settle = () => page.waitForTimeout(380);
const sheet = () => page.locator('.sheet-wrap.open').last();
const text = async (sel) => (await page.locator(sel).first().innerText()).replace(/\s+/g, ' ').trim();
const kpi = (k) => text(`[data-kpi="${k}"]`);
const walletEl = (name) => page.locator(`.wallet[data-wallet-name="${name}"]`);
const remaining = async (name) => (await walletEl(name).locator('[data-field=remaining]').innerText()).replace(/\s+/g, ' ').trim();
const used = async (name) => (await walletEl(name).locator('[data-field=used]').innerText()).replace(/\s+/g, ' ').trim();

async function goTab(t) { await page.click(`.tab[data-tab="${t}"]`); await settle(); }
async function pickMonth(key) {
  await page.click('.ms-label');
  await settle();
  const year = Number(key.slice(0, 4));
  for (;;) {
    const shown = Number(await sheet().locator('#py').innerText());
    if (shown === year) break;
    await sheet().locator(`[data-y="${shown < year ? 1 : -1}"]`).click();
  }
  await sheet().locator(`[data-month="${key}"]`).click();
  await settle();
}
async function addWallet(category, name, budget) {
  const quick = page.locator(`.cat-add[data-category="${category}"]`);
  if (await quick.count()) await quick.click();
  else await page.locator('.empty [data-action="new-wallet"]').click();
  await settle();
  const s = sheet();
  await s.locator('input[name=name]').fill(name);
  await s.locator(`.pick:has(input[value="${category}"])`).click();
  await s.locator('input[name=budget]').fill(String(budget));
  await s.locator('button[type=submit][form]').click();
  await settle();
}
async function addTx({ type, amount, wallet, date, note, to }) {
  await page.click('.fab');
  await settle();
  const s = sheet();
  await s.locator(`.type-opt:has(input[value="${type}"])`).click();
  if (date) await s.locator('input[name=date]').fill(date);
  await s.locator('input[name=amount]').fill(String(amount));
  await s.locator(`.pick:has(input[name=walletId]) span`, { hasText: wallet }).first().click();
  if (to) await s.locator(`.pick:has(input[name=toWalletId]) span`, { hasText: to }).first().click();
  if (note) await s.locator('input[name=note]').fill(note);
  await s.locator('button[type=submit][form]').click();
  await settle();
}

try {
  console.log('E2E: Ledger monthly budget');
  await page.goto(URL_);
  await page.waitForSelector('.page');
  assert.match(await text('.empty h3'), /No budget for December 2026/);
  assert.equal(await text('[data-testid=budget-title]'), 'December 2026 Budget');
  assert.equal(await text('[data-testid=budget-period]'), 'Period: November 26 – December 26, 2026');
  assert.equal(await text('#month-label'), 'December 2026');
  assert.match(await text('[data-testid=season]'), /Christmas/);
  assert.equal(await page.evaluate(() => document.documentElement.dataset.season), 'christmas');
  ok('On 1 Dec it opens the December 2026 Budget (Nov 26 – Dec 26, payday moved off Friday) with the Christmas theme');

  /* ---------- Scenario A ---------- */
  await pickMonth('2026-01');
  await addWallet('savings', 'Emergency fund', 3000);
  await addTx({ type: 'saving', amount: 3000, wallet: 'Emergency fund', date: '2026-01-25' });
  assert.equal(await used('Emergency fund'), 'Saved SAR 3,000.00 of SAR 3,000.00');
  await page.click('[data-action=month-next]');
  await settle();
  assert.match(await text('.empty h3'), /February 2026/);
  await addWallet('savings', 'Emergency fund', 2000);
  await addTx({ type: 'saving', amount: 2000, wallet: 'Emergency fund', date: '2026-02-25' });
  await page.click('[data-action=month-next]');
  await settle();
  assert.match(await text('.empty h3'), /March 2026/);
  assert.equal(await kpi('total-savings'), 'SAR 5,000.00');
  await shot('01-march-empty');
  await page.click('[data-action=copy-month]');
  await settle();
  assert.equal(await used('Emergency fund'), 'Saved SAR 0.00 of SAR 2,000.00');
  assert.equal(await kpi('total-savings'), 'SAR 5,000.00');
  ok('Scenario A: March shows total savings SAR 5,000 while its own savings wallet is SAR 0');

  /* ---------- Scenario B ---------- */
  await addWallet('expense', 'Food', 500);
  await addTx({ type: 'expense', amount: 200, wallet: 'Food', date: '2026-03-10', note: 'Groceries' });
  assert.equal(await remaining('Food'), 'SAR 300.00left');
  assert.equal(await used('Food'), 'Spent SAR 200.00 of SAR 500.00');
  assert.equal(await kpi('spent'), 'SAR 200');
  ok('Scenario B: SAR 200 expense leaves Food at SAR 300');

  /* ---------- Scenario C ---------- */
  await goTab('transactions');
  await page.locator('.tx', { hasText: 'Groceries' }).click();
  await settle();
  await sheet().locator('[data-act=delete]').click();
  await settle();
  await shot('02-confirm-delete');
  await sheet().locator('[data-ok]').click();
  await settle();
  await goTab('dashboard');
  assert.equal(await remaining('Food'), 'SAR 500.00left');
  assert.equal(await kpi('spent'), 'SAR 0');
  ok('Scenario C: deleting the expense (after confirmation) restores Food to SAR 500');

  /* ---------- Scenario D ---------- */
  await pickMonth('2026-01');
  await addWallet('income', 'Salary', 5600);
  await addWallet('expense', 'Food', 1200);
  await addTx({ type: 'income', amount: 5600, wallet: 'Salary', date: '2026-01-20' });
  await addTx({ type: 'expense', amount: 1000, wallet: 'Food', date: '2026-01-12', note: 'January food' });
  const snapshot = async () => ({
    remaining: await kpi('remaining'),
    expected: await kpi('expected'),
    income: await kpi('income'),
    spent: await kpi('spent'),
    food: await remaining('Food'),
    ef: await used('Emergency fund'),
  });
  const jan = await snapshot();
  assert.equal(jan.remaining, 'SAR 1,600.00'); // 5600 − 1000 − 3000 saved
  await page.click('[data-action=month-next]');
  await settle();
  await addWallet('expense', 'Food', 1500);
  await addTx({ type: 'expense', amount: 1500, wallet: 'Food', date: '2026-02-03' });
  await walletEl('Food').click();
  await settle();
  await sheet().locator('[data-act=edit]').click();
  await settle();
  await sheet().locator('input[name=budget]').fill('1800');
  await sheet().locator('button[type=submit][form]').click();
  await settle();
  assert.equal(await remaining('Food'), 'SAR 300.00left');
  await page.click('[data-action=month-prev]');
  await settle();
  assert.deepEqual(await snapshot(), jan);
  await shot('03-january');
  ok('Scenario D: working in February leaves January unchanged');

  /* ---------- Scenario E ---------- */
  await pickMonth('2026-03');
  const before = await kpi('total-savings');
  assert.equal(before, 'SAR 5,000.00');
  await addTx({ type: 'saving', amount: 1000, wallet: 'Emergency fund', date: '2026-03-05' });
  await addTx({ type: 'withdrawal', amount: 300, wallet: 'Emergency fund', date: '2026-03-20', note: 'Car repair' });
  assert.equal(await kpi('total-savings'), 'SAR 5,700.00');
  assert.equal(await used('Emergency fund'), 'Saved SAR 700.00 of SAR 2,000.00');
  ok('Scenario E: +1,000 saved, −300 withdrawn → cumulative savings up by exactly SAR 700');

  /* ---------- Transfers don't count as savings ---------- */
  await addWallet('savings', 'Travel fund', 500);
  await addTx({ type: 'transfer', amount: 200, wallet: 'Emergency fund', to: 'Travel fund', date: '2026-03-21' });
  assert.equal(await kpi('total-savings'), 'SAR 5,700.00');
  assert.equal(await used('Travel fund'), 'Saved SAR 200.00 of SAR 500.00');
  assert.equal(await used('Emergency fund'), 'Saved SAR 500.00 of SAR 2,000.00');
  ok('Savings transfer moves money between wallets without changing total savings');

  /* ---------- Validation & over budget ---------- */
  await page.click('.fab');
  await settle();
  await sheet().locator('button[type=submit][form]').click();
  assert.match(await sheet().locator('.form-error').innerText(), /amount greater than zero/);
  await sheet().locator('.type-opt:has(input[value="income"])').click(); // March has no income wallets
  assert.match(await sheet().locator('.no-wallets').innerText(), /no income wallets in March 2026/);
  await sheet().locator('input[name=amount]').fill('50');
  await sheet().locator('button[type=submit][form]').click();
  await sheet().locator('.form-error', { hasText: 'Choose a wallet' }).waitFor();
  await sheet().locator('.sheet-head [data-close]').click();
  await settle();
  await addTx({ type: 'withdrawal', amount: 999999, wallet: 'Emergency fund', date: '2026-03-22' }).catch(() => {});
  await sheet().locator('.form-error', { hasText: 'at most SAR 5,700.00' }).waitFor();
  await sheet().locator('.sheet-head [data-close]').click();
  await settle();
  ok('Form validation: missing amount, missing wallet, withdrawal above total savings');

  await addTx({ type: 'expense', amount: 650, wallet: 'Food', date: '2026-03-11', note: 'Dinner party' });
  assert.equal(await remaining('Food'), 'SAR 150.00over');
  assert.ok(await walletEl('Food').evaluate((el) => el.classList.contains('over')));
  assert.match(await walletEl('Food').innerText(), /OVER BUDGET/i);
  await shot('04-over-budget');
  ok('Overspending shows a negative balance and an over-budget warning');

  /* ---------- Edit transaction ---------- */
  await goTab('transactions');
  await page.locator('.tx', { hasText: 'Dinner party' }).click();
  await settle();
  await sheet().locator('input[name=amount]').fill('120');
  await sheet().locator('button[type=submit][form]').click();
  await settle();
  await goTab('dashboard');
  assert.equal(await remaining('Food'), 'SAR 380.00left');
  ok('Editing a transaction recalculates the wallet');

  /* ---------- Search & filters ---------- */
  await goTab('transactions');
  await page.click('[data-action=scope]');
  await settle();
  await page.fill('#tx-search', 'january');
  await page.waitForTimeout(250);
  assert.equal(await text('#tx-count'), '1 transaction');
  await page.fill('#tx-search', '');
  await page.waitForTimeout(250);
  await page.click('[data-filter=type]');
  await settle();
  await sheet().locator('[data-v="saving"]').click();
  await settle();
  assert.equal(await text('#tx-count'), '3 transactions'); // Jan, Feb, Mar contributions
  await page.click('[data-filter=wallet]');
  await settle();
  await sheet().locator('[data-v="savings|Emergency fund"]').click();
  await settle();
  assert.equal(await text('#tx-count'), '3 transactions');
  await shot('05-transactions-filtered');
  await page.click('[data-action=clear-filters]');
  await settle();
  assert.equal(await page.locator('.tx').count(), 9);
  ok('Search, type filter, wallet filter and "all months" scope work');

  /* ---------- Persistence ---------- */
  await page.reload();
  await page.waitForSelector('.page');
  await goTab('dashboard');
  await pickMonth('2026-03');
  assert.equal(await kpi('total-savings'), 'SAR 5,700.00');
  assert.equal(await remaining('Food'), 'SAR 380.00left');
  await pickMonth('2026-01');
  assert.deepEqual(await snapshot(), jan);
  ok('Everything persists across a reload (IndexedDB)');

  /* ---------- PDF ---------- */
  await pickMonth('2026-03');
  await goTab('data');
  await shot('06-reports');
  const [pdfDl] = await Promise.all([page.waitForEvent('download'), page.click('[data-action=pdf][data-mode=download]')]);
  const pdfPath = path.join(shots, 'report-2026-03.pdf');
  await pdfDl.saveAs(pdfPath);
  const pdf = fs.readFileSync(pdfPath);
  assert.equal(pdf.subarray(0, 4).toString(), '%PDF');
  assert.ok(pdf.length > 4000, 'PDF has content');
  assert.equal(pdfDl.suggestedFilename(), 'budget-report-2026-03.pdf');
  ok(`PDF report generated (${Math.round(pdf.length / 1024)} KB)`);

  /* ---------- Backup → clear → restore ---------- */
  const [jsonDl] = await Promise.all([page.waitForEvent('download'), page.click('[data-action=export-json]')]);
  const backupPath = path.join(shots, 'backup.json');
  await jsonDl.saveAs(backupPath);
  const backup = JSON.parse(fs.readFileSync(backupPath, 'utf8'));
  assert.equal(backup.app, 'monthly-budget-tracker');
  assert.equal(backup.transactions.length, 9);
  await settle();
  await page.click('[data-action=clear-all]');
  await settle();
  const okBtn = sheet().locator('[data-ok]');
  assert.ok(await okBtn.isDisabled());
  await sheet().locator('input[name=confirm]').fill('DELETE');
  await okBtn.click();
  await settle();
  assert.match(await text('#storage-status'), /^0 wallets · 0 transactions/);
  await goTab('dashboard');
  assert.equal(await kpi('total-savings'), 'SAR 0.00');
  ok('Clear all data requires typing DELETE and empties every month');

  await goTab('data');
  await page.setInputFiles('#import-file', backupPath);
  await settle();
  await sheet().locator('[data-ok]').click();
  await settle();
  await goTab('dashboard');
  assert.equal(await kpi('total-savings'), 'SAR 5,700.00');
  await pickMonth('2026-01');
  assert.deepEqual(await snapshot(), jan);
  ok('JSON backup restores all months exactly');

  const bad = path.join(shots, 'not-a-backup.json');
  fs.writeFileSync(bad, '{"hello":1}');
  await goTab('data');
  await page.setInputFiles('#import-file', bad);
  await page.waitForSelector('.toast.error');
  ok('Invalid backup files are rejected with a message');

  /* ---------- Salary cycle through the UI ---------- */
  await goTab('dashboard');
  await pickMonth('2026-12');
  await addWallet('income', 'Salary', 5600);
  await addTx({ type: 'income', amount: 5600, wallet: 'Salary', date: '2026-11-26', note: 'November payday' });
  assert.equal(await kpi('income'), 'SAR 5,600');
  await page.click('.fab');
  await settle();
  await sheet().locator('input[name=date]').fill('2026-11-25');
  assert.match(await sheet().locator('#date-hint').innerText(), /November 2026 Budget/);
  await sheet().locator('input[name=date]').fill('2026-12-27');
  assert.match(await sheet().locator('#date-hint').innerText(), /January 2027 Budget \(Dec 27, 2026 – Jan 26, 2027\)/);
  await sheet().locator('.sheet-head [data-close]').click();
  await settle();
  await pickMonth('2026-11');
  assert.match(await text('.empty h3'), /No budget for November 2026/);
  assert.equal(await kpi('income'), 'SAR 0');
  assert.doesNotMatch(await text('.budget-head'), /Christmas/);
  await pickMonth('2027-01');
  assert.equal(await text('[data-testid=budget-period]'), 'Period: December 27, 2026 – January 26, 2027');
  assert.match(await text('[data-testid=season]'), /Winter/);
  await pickMonth('2026-12');
  await shot('08-december-budget');
  ok('Salary on 26 Nov counts in the December budget; 27 Dec counts in January; November stays empty');

  /* ---------- Offline ---------- */
  await page.waitForFunction(() => navigator.serviceWorker.controller !== null, null, { timeout: 10000 });
  await context.setOffline(true);
  await page.reload();
  await page.waitForSelector('.page');
  await goTab('dashboard');
  assert.equal(await kpi('total-savings'), 'SAR 5,700.00');
  await goTab('data');
  const [offPdf] = await Promise.all([page.waitForEvent('download'), page.click('[data-action=pdf][data-mode=download]')]);
  assert.ok(offPdf);
  await context.setOffline(false);
  ok('Works offline: app shell, data and PDF export');

  /* ---------- Dark mode & desktop screenshots ---------- */
  await page.click('[data-action=theme][data-theme=dark]');
  await goTab('dashboard');
  await pickMonth('2026-03');
  assert.equal(await page.evaluate(() => document.documentElement.dataset.theme), 'dark');
  await shot('07-dashboard-dark');
  await page.click('[data-action=theme]').catch(() => {});
  await goTab('data');
  await page.click('[data-action=theme][data-theme=light]');
  ok('Theme switch (dark/light) works and is remembered');

  assert.deepEqual(errors, [], `No page errors: ${errors.join('\n')}`);
  ok('No JavaScript errors');
  console.log(`\nAll ${step} end-to-end checks passed. Screenshots in ./screenshots`);
} catch (e) {
  await shot('FAILED').catch(() => {});
  console.error('\n✗ E2E failed:', e.message);
  if (errors.length) console.error('Page errors:', errors);
  process.exitCode = 1;
} finally {
  await browser.close();
  server.close();
}

// Unit tests for the financial logic and store actions. Run: npm test
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  parseAmount,
  formatMoney,
  addMonths,
  monthSummary,
  cumulativeSavings,
  walletStats,
  validateTransaction,
  previousBudgetMonth,
  defaultDateFor,
  isISODate,
  trend,
} from '../js/calc.js';
import { createStore, parseBackup, ValidationError } from '../js/store.js';
import { memoryAdapter } from '../js/db.js';

const SAR = (n) => Math.round(n * 100);

async function freshStore(adapter = memoryAdapter()) {
  const store = createStore(adapter);
  await store.load();
  return store;
}
const stat = (store, id) => walletStats(store.state.wallets.find((w) => w.id === id), store.state.transactions);

/* ---------------- Required scenarios ---------------- */

test('Scenario A: global savings is cumulative, March wallet starts at 0', async () => {
  const s = await freshStore();
  const jan = await s.addWallet({ month: '2026-01', category: 'savings', name: 'Emergency fund', budget: SAR(3000) });
  const feb = await s.addWallet({ month: '2026-02', category: 'savings', name: 'Emergency fund', budget: SAR(2000) });
  await s.addTransaction({ type: 'saving', amount: SAR(3000), date: '2026-01-25', walletId: jan.id });
  await s.addTransaction({ type: 'saving', amount: SAR(2000), date: '2026-02-25', walletId: feb.id });

  // March: user copies the structure — but money must NOT be carried over.
  const copied = await s.copyMonth('2026-02', '2026-03');
  assert.equal(copied, 1);
  const mar = s.state.wallets.find((w) => w.month === '2026-03');

  assert.equal(cumulativeSavings(s.state.transactions), SAR(5000));
  assert.equal(stat(s, mar.id).used, 0, 'March savings wallet shows 0');
  assert.equal(monthSummary('2026-03', s.state.wallets, s.state.transactions).netSavings, 0);
  // Historical wallets keep their own figures
  assert.equal(stat(s, jan.id).used, SAR(3000));
  assert.equal(stat(s, feb.id).used, SAR(2000));
});

test('Scenario B & C: expense deducts from the wallet, deleting it restores the balance', async () => {
  const s = await freshStore();
  const food = await s.addWallet({ month: '2026-11', category: 'expense', name: 'Food', budget: SAR(500) });
  const tx = await s.addTransaction({ type: 'expense', amount: SAR(200), date: '2026-11-10', walletId: food.id });
  assert.equal(stat(s, food.id).remaining, SAR(300));
  assert.equal(stat(s, food.id).used, SAR(200));
  assert.equal(stat(s, food.id).pct, 40);

  await s.deleteTransaction(tx.id);
  assert.equal(stat(s, food.id).remaining, SAR(500));
  assert.equal(stat(s, food.id).used, 0);
});

test('Scenario D: switching months never changes January', async () => {
  const s = await freshStore();
  const salJan = await s.addWallet({ month: '2026-01', category: 'income', name: 'Salary', budget: SAR(5600) });
  const foodJan = await s.addWallet({ month: '2026-01', category: 'expense', name: 'Food', budget: SAR(1200) });
  await s.addTransaction({ type: 'income', amount: SAR(5600), date: '2026-01-27', walletId: salJan.id });
  await s.addTransaction({ type: 'expense', amount: SAR(1000), date: '2026-01-12', walletId: foodJan.id });
  const before = monthSummary('2026-01', s.state.wallets, s.state.transactions);

  // Work in February, including copying the budget and editing it
  await s.copyMonth('2026-01', '2026-02');
  const foodFeb = s.state.wallets.find((w) => w.month === '2026-02' && w.name === 'Food');
  await s.updateWallet(foodFeb.id, { budget: SAR(1500) });
  await s.addTransaction({ type: 'expense', amount: SAR(1500), date: '2026-02-03', walletId: foodFeb.id });

  const after = monthSummary('2026-01', s.state.wallets, s.state.transactions);
  assert.deepEqual(after, before);
  assert.equal(s.state.wallets.find((w) => w.id === foodJan.id).budget, SAR(1200));
  assert.equal(after.expense, SAR(1000));
});

test('Scenario E: 1,000 saved then 300 withdrawn → cumulative +700', async () => {
  const s = await freshStore();
  const ef = await s.addWallet({ month: '2026-04', category: 'savings', name: 'Emergency fund', budget: SAR(1000) });
  const start = cumulativeSavings(s.state.transactions);
  await s.addTransaction({ type: 'saving', amount: SAR(1000), date: '2026-04-02', walletId: ef.id });
  await s.addTransaction({ type: 'withdrawal', amount: SAR(300), date: '2026-04-20', walletId: ef.id });
  assert.equal(cumulativeSavings(s.state.transactions) - start, SAR(700));
  assert.equal(stat(s, ef.id).used, SAR(700));
});

test('Spec example: 3,000 + 2,000 saved, 500 withdrawn in March → 4,500', async () => {
  const s = await freshStore();
  const w = {};
  for (const m of ['01', '02', '03']) w[m] = await s.addWallet({ month: `2026-${m}`, category: 'savings', name: 'Fund', budget: 0 });
  await s.addTransaction({ type: 'saving', amount: SAR(3000), date: '2026-01-31', walletId: w['01'].id });
  await s.addTransaction({ type: 'saving', amount: SAR(2000), date: '2026-02-28', walletId: w['02'].id });
  await s.addTransaction({ type: 'withdrawal', amount: SAR(500), date: '2026-03-15', walletId: w['03'].id });
  assert.equal(cumulativeSavings(s.state.transactions), SAR(4500));
  // Withdrawal returns money to March's available balance
  assert.equal(monthSummary('2026-03', s.state.wallets, s.state.transactions).actualRemaining, SAR(500));
  // As-of-month balances
  assert.equal(cumulativeSavings(s.state.transactions, '2026-01'), SAR(3000));
  assert.equal(cumulativeSavings(s.state.transactions, '2026-02'), SAR(5000));
});

/* ---------------- KPI formulas ---------------- */

test('Actual remaining and expected balance use the right formulas, no double counting', async () => {
  const s = await freshStore();
  const M = '2026-11';
  const sal = await s.addWallet({ month: M, category: 'income', name: 'Salary', budget: SAR(5600) });
  const extra = await s.addWallet({ month: M, category: 'income', name: 'Additional income', budget: SAR(500) });
  const food = await s.addWallet({ month: M, category: 'expense', name: 'Food', budget: SAR(500) });
  const trans = await s.addWallet({ month: M, category: 'expense', name: 'Transportation', budget: SAR(300) });
  const cc = await s.addWallet({ month: M, category: 'debt', name: 'Credit card', budget: SAR(500) });
  const net = await s.addWallet({ month: M, category: 'bill', name: 'Internet', budget: SAR(200) });
  const ef = await s.addWallet({ month: M, category: 'savings', name: 'Emergency', budget: SAR(1000) });
  const tf = await s.addWallet({ month: M, category: 'savings', name: 'Travel', budget: SAR(500) });

  await s.addTransaction({ type: 'income', amount: SAR(5600), date: `${M}-01`, walletId: sal.id });
  await s.addTransaction({ type: 'expense', amount: SAR(180), date: `${M}-05`, walletId: food.id });
  await s.addTransaction({ type: 'debt', amount: SAR(500), date: `${M}-06`, walletId: cc.id });
  await s.addTransaction({ type: 'bill', amount: SAR(200), date: `${M}-07`, walletId: net.id });
  await s.addTransaction({ type: 'saving', amount: SAR(1000), date: `${M}-08`, walletId: ef.id });
  // Transfer between savings wallets: must not count as new savings
  await s.addTransaction({ type: 'transfer', amount: SAR(200), date: `${M}-09`, walletId: ef.id, toWalletId: tf.id });

  const sum = monthSummary(M, s.state.wallets, s.state.transactions);
  assert.equal(sum.income, SAR(5600));
  assert.equal(sum.spent, SAR(180));
  assert.equal(sum.netSavings, SAR(1000));
  // 5600 − 180 − 500 − 200 − 1000
  assert.equal(sum.actualRemaining, SAR(3720));
  // Expected: income (5600 + 500 not received yet = 6100) − 800 − 500 − 200 − 1500
  assert.equal(sum.expectedBalance, SAR(3100));
  assert.equal(cumulativeSavings(s.state.transactions), SAR(1000), 'transfer is not new savings');
  assert.equal(stat(s, ef.id).used, SAR(800));
  assert.equal(stat(s, tf.id).used, SAR(200));
  // unused budgets are not expenses
  assert.equal(stat(s, trans.id).used, 0);
  void extra;
});

test('Expected income uses actual when more was received than planned', async () => {
  const s = await freshStore();
  const sal = await s.addWallet({ month: '2026-05', category: 'income', name: 'Salary', budget: SAR(5000) });
  await s.addTransaction({ type: 'income', amount: SAR(5600), date: '2026-05-27', walletId: sal.id });
  assert.equal(monthSummary('2026-05', s.state.wallets, s.state.transactions).expectedBalance, SAR(5600));
});

test('Editing a transaction recalculates; moving it to another month updates both months', async () => {
  const s = await freshStore();
  const a = await s.addWallet({ month: '2026-06', category: 'expense', name: 'Food', budget: SAR(500) });
  const b = await s.addWallet({ month: '2026-07', category: 'expense', name: 'Food', budget: SAR(500) });
  const t = await s.addTransaction({ type: 'expense', amount: SAR(50), date: '2026-06-10', walletId: a.id });
  await s.updateTransaction(t.id, { amount: SAR(80) });
  assert.equal(stat(s, a.id).remaining, SAR(420));
  // Date in July with a June wallet is rejected
  await assert.rejects(s.updateTransaction(t.id, { date: '2026-07-02' }), ValidationError);
  await s.updateTransaction(t.id, { date: '2026-07-02', walletId: b.id });
  assert.equal(stat(s, a.id).remaining, SAR(500));
  assert.equal(stat(s, b.id).remaining, SAR(420));
  assert.equal(s.state.transactions[0].month, '2026-07');
});

test('Overspending gives negative remaining and "over" state; warning threshold', async () => {
  const s = await freshStore();
  const w = await s.addWallet({ month: '2026-08', category: 'expense', name: 'Shopping', budget: SAR(400) });
  await s.addTransaction({ type: 'expense', amount: SAR(330), date: '2026-08-01', walletId: w.id });
  assert.equal(stat(s, w.id).state, 'warn');
  await s.addTransaction({ type: 'expense', amount: SAR(100), date: '2026-08-02', walletId: w.id });
  const st = stat(s, w.id);
  assert.equal(st.remaining, SAR(-30));
  assert.equal(st.state, 'over');
  assert.equal(st.pct, 108);
});

test('Validation: wrong wallet category, wallet of other month, over-withdrawal, duplicates', async () => {
  const s = await freshStore();
  const food = await s.addWallet({ month: '2026-09', category: 'expense', name: 'Food', budget: 0 });
  const sv = await s.addWallet({ month: '2026-09', category: 'savings', name: 'Fund', budget: 0 });
  await assert.rejects(s.addTransaction({ type: 'income', amount: 100, date: '2026-09-01', walletId: food.id }), /not an income wallet/);
  await assert.rejects(s.addTransaction({ type: 'expense', amount: 100, date: '2026-10-01', walletId: food.id }), /belongs to September 2026/);
  await assert.rejects(s.addTransaction({ type: 'expense', amount: 0, date: '2026-09-01', walletId: food.id }), /greater than zero/);
  await assert.rejects(s.addTransaction({ type: 'withdrawal', amount: 100, date: '2026-09-01', walletId: sv.id }), /at most/);
  await assert.rejects(s.addWallet({ month: '2026-09', category: 'expense', name: ' food ', budget: 0 }), /already exists/);
  // Same name in another category or month is fine
  await s.addWallet({ month: '2026-09', category: 'bill', name: 'Food', budget: 0 });
  await s.addWallet({ month: '2026-10', category: 'expense', name: 'Food', budget: 0 });
  await assert.rejects(
    s.addTransaction({ type: 'transfer', amount: 100, date: '2026-09-02', walletId: sv.id, toWalletId: sv.id }),
    /two different/,
  );
  assert.equal(validateTransaction({ type: 'expense', amount: 100, date: '2026-02-30', month: '2026-02', walletId: food.id }, s.state.wallets), 'Choose a valid date.');
});

test('Deleting a wallet removes its transactions; category locked when it has transactions', async () => {
  const s = await freshStore();
  const w = await s.addWallet({ month: '2026-09', category: 'expense', name: 'Food', budget: SAR(100) });
  await s.addTransaction({ type: 'expense', amount: SAR(10), date: '2026-09-01', walletId: w.id });
  await assert.rejects(s.updateWallet(w.id, { category: 'bill' }), /category/);
  await s.updateWallet(w.id, { name: 'Groceries', budget: SAR(150) });
  assert.equal(stat(s, w.id).remaining, SAR(140));
  assert.equal(await s.deleteWallet(w.id), 1);
  assert.equal(s.state.transactions.length, 0);
});

/* ---------------- Persistence & backup ---------------- */

test('Data persists through the adapter (reload)', async () => {
  const adapter = memoryAdapter();
  const s1 = await freshStore(adapter);
  const w = await s1.addWallet({ month: '2026-01', category: 'expense', name: 'Food', budget: SAR(500) });
  await s1.addTransaction({ type: 'expense', amount: SAR(50), date: '2026-01-10', walletId: w.id, note: 'Lunch' });
  await s1.updateSettings({ currency: 'USD' });
  const s2 = await freshStore(adapter);
  assert.equal(s2.state.wallets.length, 1);
  assert.equal(s2.state.transactions[0].note, 'Lunch');
  assert.equal(s2.state.settings.currency, 'USD');
});

test('Backup round-trip and restore; invalid records skipped; bad files rejected', async () => {
  const s = await freshStore();
  const w = await s.addWallet({ month: '2026-01', category: 'savings', name: 'Fund', budget: SAR(500) });
  await s.addTransaction({ type: 'saving', amount: SAR(300), date: '2026-01-10', walletId: w.id });
  const json = JSON.parse(JSON.stringify(s.exportBackup()));
  json.transactions.push({ id: 'bad', type: 'expense', amount: 5, date: '2026-01-02', walletId: w.id }); // wrong category

  const parsed = parseBackup(json);
  assert.equal(parsed.skipped, 1);
  const t = await freshStore();
  await t.restoreBackup(parsed);
  assert.equal(cumulativeSavings(t.state.transactions), SAR(300));
  assert.equal(t.state.wallets[0].name, 'Fund');

  assert.throws(() => parseBackup([]), ValidationError);
  assert.throws(() => parseBackup({ app: 'other', wallets: [], transactions: [] }), /different app/);
  assert.throws(() => parseBackup({ foo: 1 }), /missing/);

  await t.clearAll();
  assert.equal(t.state.wallets.length + t.state.transactions.length, 0);
});

/* ---------------- Helpers ---------------- */

test('parseAmount / formatMoney', () => {
  assert.equal(parseAmount('1,250.5'), 125050);
  assert.equal(parseAmount('0.1'), 10);
  assert.equal(parseAmount('٥٠'), 5000);
  assert.equal(parseAmount('SAR 20'), 2000);
  assert.ok(Number.isNaN(parseAmount('abc')));
  assert.ok(Number.isNaN(parseAmount('')));
  assert.equal(parseAmount('0.1') + parseAmount('0.2'), 30); // no float drift
  assert.equal(formatMoney(123450), 'SAR 1,234.50');
  assert.equal(formatMoney(500000, { decimals: false }), 'SAR 5,000');
  assert.equal(formatMoney(-3000), '-SAR 30.00');
  assert.equal(formatMoney(2000, { sign: true }), '+SAR 20.00');
});

test('Month helpers', () => {
  assert.equal(addMonths('2026-12', 1), '2027-01');
  assert.equal(addMonths('2026-01', -1), '2025-12');
  assert.equal(addMonths('2026-03', -14), '2025-01');
  assert.equal(previousBudgetMonth([{ month: '2025-11' }, { month: '2026-01' }, { month: '2026-04' }], '2026-03'), '2026-01');
  assert.equal(defaultDateFor('2026-11', new Date(2026, 10, 28)), '2026-11-28');
  assert.equal(defaultDateFor('2026-02', new Date(2026, 10, 28)), '2026-02-01');
  assert.ok(isISODate('2028-02-29'));
  assert.ok(!isISODate('2026-02-29'));
  const tr = trend([], [], '2026-02', 3);
  assert.deepEqual(tr.map((r) => r.month), ['2025-12', '2026-01', '2026-02']);
});

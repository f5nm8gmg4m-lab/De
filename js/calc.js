/**
 * calc.js — pure financial logic. No DOM, no storage: everything here is a
 * plain function of (wallets, transactions), so it is unit-tested in Node.
 *
 * Money is always stored and computed as INTEGER minor units (halalas for SAR,
 * cents for USD…) to avoid floating-point drift. 1 SAR = 100.
 *
 * Data model
 *   Wallet       { id, month: 'YYYY-MM', category, name, budget, createdAt, updatedAt }
 *   Transaction  { id, month: 'YYYY-MM', date: 'YYYY-MM-DD', type, amount, walletId,
 *                  toWalletId?, note, createdAt, updatedAt }
 *
 * Every wallet belongs to exactly one month, so months are fully independent:
 * January's "Food" and February's "Food" are two different records. A
 * transaction always points at a wallet of its own month.
 */

/* ------------------------------------------------------------------ */
/* Categories & transaction types                                      */
/* ------------------------------------------------------------------ */

export const CATEGORIES = ['expense', 'debt', 'bill', 'income', 'savings'];

export const CATEGORY_INFO = {
  expense: { label: 'Expenses', single: 'Expense', usedLabel: 'Spent', leftLabel: 'left', outflow: true },
  debt: { label: 'Debt', single: 'Debt', usedLabel: 'Paid', leftLabel: 'left', outflow: true },
  bill: { label: 'Bills', single: 'Bill', usedLabel: 'Paid', leftLabel: 'left', outflow: true },
  income: { label: 'Income', single: 'Income', usedLabel: 'Received', leftLabel: 'to come', outflow: false },
  savings: { label: 'Savings', single: 'Savings', usedLabel: 'Saved', leftLabel: 'to goal', outflow: false },
};

/**
 * Transaction types. `category` is the kind of wallet the transaction must
 * point at. Withdrawal and transfer exist so savings can be used correctly:
 *  - withdrawal: money leaves savings and becomes spendable again;
 *  - transfer:   money moves between two savings wallets (not new savings).
 */
export const TX_TYPES = {
  expense: { label: 'Expense', short: 'Expense', category: 'expense' },
  income: { label: 'Income', short: 'Income', category: 'income' },
  debt: { label: 'Debt payment', short: 'Debt', category: 'debt' },
  bill: { label: 'Bill payment', short: 'Bill', category: 'bill' },
  saving: { label: 'Savings contribution', short: 'Save', category: 'savings' },
  withdrawal: { label: 'Savings withdrawal', short: 'Withdraw', category: 'savings' },
  transfer: { label: 'Savings transfer', short: 'Transfer', category: 'savings' },
};
export const TX_TYPE_KEYS = Object.keys(TX_TYPES);

/* ------------------------------------------------------------------ */
/* Money                                                               */
/* ------------------------------------------------------------------ */

/** Parse user input ("1,250.5", "1250", "١٢٥٠") into minor units, or NaN. */
export function parseAmount(input) {
  if (typeof input === 'number') return Number.isFinite(input) ? Math.round(input * 100) : NaN;
  if (input == null) return NaN;
  let s = String(input)
    .trim()
    // Arabic-Indic and Persian digits → ASCII
    .replace(/[٠-٩]/g, (d) => String(d.charCodeAt(0) - 0x0660))
    .replace(/[۰-۹]/g, (d) => String(d.charCodeAt(0) - 0x06f0))
    .replace(/٫/g, '.') // Arabic decimal separator
    .replace(/[\s,٬]/g, '') // thousands separators / spaces
    .replace(/^(SAR|SR|ر\.س)/i, '');
  if (!/^-?\d*(\.\d*)?$/.test(s) || s === '' || s === '.' || s === '-') return NaN;
  const n = Number(s);
  return Number.isFinite(n) ? Math.round(n * 100) : NaN;
}

/** Minor units → plain decimal string for an <input> ("1250.5" → "1250.50"). */
export function toInputValue(minor) {
  if (!Number.isFinite(minor)) return '';
  return (minor / 100).toFixed(2).replace(/\.00$/, '');
}

const fmtCache = new Map();
function getFormatter(currency, locale, opts) {
  const key = `${currency}|${locale}|${JSON.stringify(opts)}`;
  if (!fmtCache.has(key)) {
    let f;
    try {
      f = new Intl.NumberFormat(locale, { style: 'currency', currency, currencyDisplay: 'code', ...opts });
    } catch {
      f = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'SAR', currencyDisplay: 'code', ...opts });
    }
    fmtCache.set(key, f);
  }
  return fmtCache.get(key);
}

/**
 * Format minor units as currency: 123450 → "SAR 1,234.50".
 * options.decimals=false hides the fraction when it is zero (compact KPI display).
 * options.sign=true prefixes "+" on positive values.
 */
export function formatMoney(minor, { currency = 'SAR', locale = 'en-US', decimals = true, sign = false } = {}) {
  const v = Number.isFinite(minor) ? minor : 0;
  const whole = v % 100 === 0;
  const digits = decimals || !whole ? 2 : 0;
  const f = getFormatter(currency, locale, { minimumFractionDigits: digits, maximumFractionDigits: digits });
  let s = f.format(v / 100).replace(/ | /g, ' ');
  if (sign && v > 0) s = '+' + s;
  return s;
}

/** Number without currency code: 123450 → "1,234.50". */
export function formatNumber(minor, { locale = 'en-US', decimals = true } = {}) {
  const v = Number.isFinite(minor) ? minor : 0;
  const digits = decimals || v % 100 !== 0 ? 2 : 0;
  return new Intl.NumberFormat(locale, { minimumFractionDigits: digits, maximumFractionDigits: digits }).format(v / 100);
}

/* ------------------------------------------------------------------ */
/* Dates & months                                                      */
/* ------------------------------------------------------------------ */

const pad = (n) => String(n).padStart(2, '0');

/** Today's date in the device's local time zone, 'YYYY-MM-DD'. */
export function todayISO(now = new Date()) {
  return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
}
export function currentMonthKey(now = new Date()) {
  return todayISO(now).slice(0, 7);
}
export function isMonthKey(k) {
  return typeof k === 'string' && /^\d{4}-(0[1-9]|1[0-2])$/.test(k);
}
export function isISODate(d) {
  if (typeof d !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(d)) return false;
  const [y, m, day] = d.split('-').map(Number);
  return m >= 1 && m <= 12 && day >= 1 && day <= daysInMonth(`${y}-${pad(m)}`);
}
export function monthOf(date) {
  return String(date).slice(0, 7);
}
export function addMonths(key, n) {
  const [y, m] = key.split('-').map(Number);
  const idx = y * 12 + (m - 1) + n;
  return `${Math.floor(idx / 12)}-${pad((idx % 12) + 1)}`;
}
export function daysInMonth(key) {
  const [y, m] = key.split('-').map(Number);
  return new Date(y, m, 0).getDate();
}
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
export const MONTH_SHORT = MONTHS.map((m) => m.slice(0, 3));
export function monthLabel(key, short = false) {
  const [y, m] = key.split('-').map(Number);
  return `${short ? MONTH_SHORT[m - 1] : MONTHS[m - 1]} ${y}`;
}
/** 'YYYY-MM-DD' → "Tue, 10 Nov 2026" (or without the year). */
export function formatDate(iso, { year = true, weekday = true } = {}) {
  if (!isISODate(iso)) return iso || '';
  const [y, m, d] = iso.split('-').map(Number);
  const dt = new Date(y, m - 1, d);
  const wd = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'][dt.getDay()];
  return `${weekday ? wd + ', ' : ''}${d} ${MONTH_SHORT[m - 1]}${year ? ' ' + y : ''}`;
}
/* ------------------------------------------------------------------ */
/* Budget cycles (salary periods)                                      */
/* ------------------------------------------------------------------ */

/**
 * A budget month is named after the month you budget FOR. With a salary
 * cycle (default: payday on the 27th) the "December 2026" budget starts on
 * November's payday and ends the day before December's payday:
 *     December budget = 27 Nov → 26 Dec,  January budget = 27 Dec → 26 Jan …
 * If payday falls on the weekend (Friday or Saturday in Saudi Arabia) it is
 * moved to the previous working day (Thursday) by default, so the cycle
 * starts that day. `mode: 'calendar'` gives plain 1st → last-day months.
 */
export const DEFAULT_CYCLE = { mode: 'salary', payday: 27, weekend: 'previous' };
export const CALENDAR_CYCLE = { mode: 'calendar', payday: 1, weekend: 'none' };
const WEEKEND_DAYS = [5, 6]; // Friday, Saturday

function parseISO(iso) {
  const [y, m, d] = iso.split('-').map(Number);
  return new Date(y, m - 1, d, 12); // noon: no DST edge cases
}
function toISO(dt) {
  return `${dt.getFullYear()}-${pad(dt.getMonth() + 1)}-${pad(dt.getDate())}`;
}
export function addDays(iso, n) {
  const dt = parseISO(iso);
  dt.setDate(dt.getDate() + n);
  return toISO(dt);
}
export function normalizeCycle(c) {
  if (!c || c.mode === 'calendar') return c?.mode === 'calendar' ? { ...CALENDAR_CYCLE } : { ...DEFAULT_CYCLE };
  const payday = Number.isInteger(c.payday) && c.payday >= 10 && c.payday <= 31 ? c.payday : DEFAULT_CYCLE.payday;
  const weekend = ['previous', 'next', 'none'].includes(c.weekend) ? c.weekend : DEFAULT_CYCLE.weekend;
  return { mode: 'salary', payday, weekend };
}

/** Nominal payday in calendar month `key` (clamped to the month's length). */
export function nominalPayday(key, cycle = DEFAULT_CYCLE) {
  const c = normalizeCycle(cycle);
  return `${key}-${pad(Math.min(c.payday, daysInMonth(key)))}`;
}
/** Actual payday in calendar month `key`, after the weekend adjustment. */
export function paydayDate(key, cycle = DEFAULT_CYCLE) {
  const c = normalizeCycle(cycle);
  const nominal = nominalPayday(key, c);
  const dow = parseISO(nominal).getDay();
  if (c.weekend === 'none' || !WEEKEND_DAYS.includes(dow)) return nominal;
  // previous: Fri → Thu (−1), Sat → Thu (−2).  next: Fri → Sun (+2), Sat → Sun (+1)
  if (c.weekend === 'previous') return addDays(nominal, dow === 5 ? -1 : -2);
  return addDays(nominal, dow === 5 ? 2 : 1);
}

/** The budget month ('YYYY-MM') a date belongs to. */
export function budgetMonthOf(date, cycle = DEFAULT_CYCLE) {
  const c = normalizeCycle(cycle);
  const m = monthOf(date);
  if (c.mode === 'calendar') return m;
  return date >= paydayDate(m, c) ? addMonths(m, 1) : m;
}
/** First and last date of a budget month. */
export function budgetPeriod(month, cycle = DEFAULT_CYCLE) {
  const c = normalizeCycle(cycle);
  if (c.mode === 'calendar') return { start: `${month}-01`, end: `${month}-${pad(daysInMonth(month))}` };
  return { start: paydayDate(addMonths(month, -1), c), end: addDays(paydayDate(month, c), -1) };
}
/** Info about how this budget's start date was moved for the weekend, or null. */
export function periodAdjustment(month, cycle = DEFAULT_CYCLE) {
  const c = normalizeCycle(cycle);
  if (c.mode === 'calendar') return null;
  const prev = addMonths(month, -1);
  const nominal = nominalPayday(prev, c);
  const actual = paydayDate(prev, c);
  return nominal === actual ? null : { nominal, actual };
}
export function currentBudgetMonth(now = new Date(), cycle = DEFAULT_CYCLE) {
  return budgetMonthOf(todayISO(now), cycle);
}
export function budgetLabel(month, short = false) {
  return `${monthLabel(month, short)} Budget`;
}
const MONTH_FULL = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
/** "November 27 – December 26, 2026" (years shown on both sides when they differ). */
export function formatPeriod({ start, end }, { short = false } = {}) {
  const names = short ? MONTH_SHORT : MONTH_FULL;
  const [y1, m1, d1] = start.split('-').map(Number);
  const [y2, m2, d2] = end.split('-').map(Number);
  const a = `${names[m1 - 1]} ${d1}`;
  const b = `${names[m2 - 1]} ${d2}`;
  return y1 === y2 ? `${a} – ${b}, ${y2}` : `${a}, ${y1} – ${b}, ${y2}`;
}
/** A transaction may be filed under its calendar month or the following (salary-cycle) month. */
export function isAllowedTxMonth(month, date) {
  const m = monthOf(date);
  return month === m || month === addMonths(m, 1);
}

/** Default date for a new transaction in budget `month`: today if inside the period, else its first day. */
export function defaultDateFor(month, now = new Date(), cycle = DEFAULT_CYCLE) {
  const today = todayISO(now);
  const { start, end } = budgetPeriod(month, cycle);
  return today >= start && today <= end ? today : start;
}

/* ------------------------------------------------------------------ */
/* Wallet statistics                                                   */
/* ------------------------------------------------------------------ */

/**
 * Actual amount "used" by a wallet, from its own transactions only.
 *  expense/debt/bill → sum of matching payments (money out)
 *  income            → sum of income received
 *  savings           → contributions − withdrawals + transfers in − transfers out
 */
export function walletUsed(wallet, transactions) {
  let used = 0;
  for (const t of transactions) {
    if (t.walletId !== wallet.id && t.toWalletId !== wallet.id) continue;
    switch (wallet.category) {
      case 'expense':
        if (t.type === 'expense' && t.walletId === wallet.id) used += t.amount;
        break;
      case 'debt':
        if (t.type === 'debt' && t.walletId === wallet.id) used += t.amount;
        break;
      case 'bill':
        if (t.type === 'bill' && t.walletId === wallet.id) used += t.amount;
        break;
      case 'income':
        if (t.type === 'income' && t.walletId === wallet.id) used += t.amount;
        break;
      case 'savings':
        if (t.type === 'saving' && t.walletId === wallet.id) used += t.amount;
        else if (t.type === 'withdrawal' && t.walletId === wallet.id) used -= t.amount;
        else if (t.type === 'transfer') {
          if (t.walletId === wallet.id) used -= t.amount;
          if (t.toWalletId === wallet.id) used += t.amount;
        }
        break;
    }
  }
  return used;
}

/**
 * Full wallet card numbers.
 *   state: 'over'  outflow wallet spent more than budget (negative remaining)
 *          'warn'  outflow wallet at/above the warning threshold
 *          'done'  income received / savings goal reached / bill or debt paid in full
 *          'ok'    everything else
 */
export function walletStats(wallet, transactions, warnAt = 0.8) {
  const used = walletUsed(wallet, transactions);
  const budget = wallet.budget || 0;
  const remaining = budget - used;
  const ratio = budget > 0 ? used / budget : used > 0 ? Infinity : 0;
  const outflow = CATEGORY_INFO[wallet.category]?.outflow ?? true;
  let state = 'ok';
  if (outflow) {
    if (used > budget) state = 'over';
    // A bill or debt paid exactly in full is done, not a warning.
    else if (budget > 0 && used === budget && (wallet.category === 'bill' || wallet.category === 'debt')) state = 'done';
    else if (budget > 0 && ratio >= warnAt) state = 'warn';
  } else if (budget > 0 && used >= budget) {
    state = 'done';
  }
  const pct = Number.isFinite(ratio) ? Math.round(ratio * 100) : null;
  return { wallet, budget, used, remaining, ratio, pct, state, outflow };
}

/* ------------------------------------------------------------------ */
/* Monthly summary & KPIs                                              */
/* ------------------------------------------------------------------ */

export function walletsForMonth(wallets, month) {
  return wallets.filter((w) => w.month === month);
}
export function txForMonth(transactions, month) {
  return transactions.filter((t) => t.month === month);
}

/** Sum actual transaction amounts per type for a list of transactions. */
export function actualTotals(transactions) {
  const a = { income: 0, expense: 0, debt: 0, bill: 0, saving: 0, withdrawal: 0, transfer: 0 };
  for (const t of transactions) if (t.type in a) a[t.type] += t.amount;
  return a;
}

/**
 * Everything the dashboard needs for one month.
 *
 * Actual remaining salary
 *   = income − expenses − debt payments − bills paid − net savings
 *   where net savings = contributions − withdrawals. Transfers between savings
 *   wallets move money inside savings and do not change anything here.
 *
 * Expected end-of-month balance (forecast from budgets, not spending)
 *   = expected income − planned expenses − planned debt − planned bills − planned savings
 *   Expected income per income wallet = max(budget, actually received): if the
 *   salary has not arrived yet the plan is used, if more arrived than planned
 *   the real figure is used. Income recorded without a wallet budget still counts.
 */
export function monthSummary(month, wallets, transactions) {
  const mw = walletsForMonth(wallets, month);
  const mt = txForMonth(transactions, month);
  const a = actualTotals(mt);

  const planned = { expense: 0, debt: 0, bill: 0, income: 0, savings: 0 };
  for (const w of mw) planned[w.category] = (planned[w.category] || 0) + (w.budget || 0);

  let expectedIncome = 0;
  const incomeWalletIds = new Set();
  for (const w of mw) {
    if (w.category !== 'income') continue;
    incomeWalletIds.add(w.id);
    expectedIncome += Math.max(w.budget || 0, walletUsed(w, mt));
  }
  for (const t of mt) if (t.type === 'income' && !incomeWalletIds.has(t.walletId)) expectedIncome += t.amount;

  const netSavings = a.saving - a.withdrawal;
  const spent = a.expense; // "Total spent" KPI = actual expenses
  const outflow = a.expense + a.debt + a.bill + netSavings;
  const actualRemaining = a.income - outflow;
  const expectedBalance = expectedIncome - planned.expense - planned.debt - planned.bill - planned.savings;

  return {
    month,
    walletCount: mw.length,
    txCount: mt.length,
    income: a.income,
    expense: a.expense,
    debt: a.debt,
    bill: a.bill,
    savingsIn: a.saving,
    savingsOut: a.withdrawal,
    netSavings,
    transfers: a.transfer,
    spent,
    outflow,
    actualRemaining,
    planned,
    expectedIncome,
    expectedBalance,
  };
}

/**
 * Accumulated savings across ALL months: every contribution minus every
 * withdrawal ever recorded. Transfers are ignored (money already saved).
 * Independent of the month being viewed. Pass `uptoMonth` to get the balance
 * as it stood at the end of that month (used for reports/trends).
 */
export function cumulativeSavings(transactions, uptoMonth = null) {
  let total = 0;
  for (const t of transactions) {
    if (uptoMonth && t.month > uptoMonth) continue;
    if (t.type === 'saving') total += t.amount;
    else if (t.type === 'withdrawal') total -= t.amount;
  }
  return total;
}

/** Months that have any wallet or transaction, sorted ascending. */
export function monthsWithData(wallets, transactions) {
  const s = new Set();
  for (const w of wallets) s.add(w.month);
  for (const t of transactions) s.add(t.month);
  return [...s].filter(isMonthKey).sort();
}

/** Most recent month before `month` that has wallets (for "copy budget"), or null. */
export function previousBudgetMonth(wallets, month) {
  let best = null;
  for (const w of wallets) if (w.month < month && (!best || w.month > best)) best = w.month;
  return best;
}

/**
 * Wallet copies for `targetMonth` built from `sourceMonth`'s structure
 * (name, category, budget). Wallets that already exist in the target month
 * (same category + name, case-insensitive) are skipped. Transactions are never copied.
 */
export function planCopy(wallets, sourceMonth, targetMonth) {
  const existing = new Set(
    walletsForMonth(wallets, targetMonth).map((w) => `${w.category}|${w.name.trim().toLowerCase()}`),
  );
  return walletsForMonth(wallets, sourceMonth)
    .filter((w) => !existing.has(`${w.category}|${w.name.trim().toLowerCase()}`))
    .map((w) => ({ month: targetMonth, category: w.category, name: w.name, budget: w.budget || 0 }));
}

/** Per-month series for the trend chart, ending at `endMonth`. */
export function trend(wallets, transactions, endMonth, count = 6) {
  const out = [];
  for (let i = count - 1; i >= 0; i--) {
    const m = addMonths(endMonth, -i);
    const s = monthSummary(m, wallets, transactions);
    out.push({ month: m, income: s.income, spending: s.expense + s.debt + s.bill, saved: s.netSavings, remaining: s.actualRemaining });
  }
  return out;
}

/* ------------------------------------------------------------------ */
/* Validation                                                          */
/* ------------------------------------------------------------------ */

export const MAX_AMOUNT = 100_000_000_00; // 100 million in minor units

export function validateWallet(w, wallets = []) {
  if (!w || typeof w !== 'object') return 'Invalid wallet.';
  if (!CATEGORIES.includes(w.category)) return 'Choose a category.';
  if (!isMonthKey(w.month)) return 'Invalid month.';
  const name = String(w.name || '').trim();
  if (!name) return 'Give the wallet a name.';
  if (name.length > 40) return 'Name is too long (max 40 characters).';
  if (!Number.isInteger(w.budget) || w.budget < 0) return 'Budget must be zero or a positive amount.';
  if (w.budget > MAX_AMOUNT) return 'Budget is too large.';
  const dup = wallets.find(
    (o) => o.id !== w.id && o.month === w.month && o.category === w.category && o.name.trim().toLowerCase() === name.toLowerCase(),
  );
  if (dup) return `A ${CATEGORY_INFO[w.category].single.toLowerCase()} wallet called “${dup.name}” already exists this month.`;
  return null;
}

/**
 * Validate a transaction against the wallets that exist.
 * `transactions` is used to stop withdrawals larger than accumulated savings.
 */
export function validateTransaction(t, wallets, transactions = []) {
  if (!t || typeof t !== 'object') return 'Invalid transaction.';
  const type = TX_TYPES[t.type];
  if (!type) return 'Choose a transaction type.';
  if (!Number.isInteger(t.amount) || t.amount <= 0) return 'Enter an amount greater than zero.';
  if (t.amount > MAX_AMOUNT) return 'Amount is too large.';
  if (!isISODate(t.date)) return 'Choose a valid date.';
  if (!isMonthKey(t.month) || !isAllowedTxMonth(t.month, t.date)) return 'Date and budget month do not match.';
  const w = wallets.find((x) => x.id === t.walletId);
  if (!w) return t.type === 'transfer' ? 'Choose the wallet to move money from.' : 'Choose a wallet.';
  if (w.category !== type.category) {
    const word = CATEGORY_INFO[type.category].single.toLowerCase();
    return `“${w.name}” is not ${/^[aeiou]/.test(word) ? 'an' : 'a'} ${word} wallet.`;
  }
  if (w.month !== t.month) return `“${w.name}” belongs to the ${budgetLabel(w.month)}. Pick a wallet from the ${budgetLabel(t.month)}.`;
  if (t.type === 'transfer') {
    const to = wallets.find((x) => x.id === t.toWalletId);
    if (!to) return 'Choose the wallet to move money to.';
    if (to.id === w.id) return 'Choose two different savings wallets.';
    if (to.category !== 'savings' || to.month !== t.month) return 'Transfers must be between savings wallets of the same month.';
  }
  if (t.type === 'withdrawal') {
    const others = transactions.filter((x) => x.id !== t.id);
    const available = cumulativeSavings(others);
    if (t.amount > available) return `You can withdraw at most ${formatMoney(Math.max(0, available))} (your total savings).`;
  }
  if (t.note != null && String(t.note).length > 140) return 'Description is too long (max 140 characters).';
  return null;
}

/* ------------------------------------------------------------------ */
/* Starter structure (optional; user chooses it, budgets start at 0)   */
/* ------------------------------------------------------------------ */

export const STARTER_WALLETS = [
  ['income', 'Salary'],
  ['income', 'Additional income'],
  ['expense', 'Food'],
  ['expense', 'Transportation'],
  ['expense', 'Entertainment'],
  ['expense', 'Shopping'],
  ['bill', 'Internet'],
  ['bill', 'Electricity'],
  ['bill', 'Phone'],
  ['debt', 'Credit card'],
  ['savings', 'Emergency fund'],
  ['savings', 'Travel fund'],
];

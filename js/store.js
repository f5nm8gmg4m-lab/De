/**
 * store.js — application state + every data-changing action.
 *
 * State is held in memory for instant rendering and written through to the
 * database adapter (IndexedDB in the browser) on every change; a write must
 * succeed before memory is updated, so what you see is what is saved.
 * All balances/KPIs are DERIVED from wallets + transactions (see calc.js),
 * never stored, so editing or deleting a transaction can't leave stale totals.
 */
import {
  CATEGORIES,
  TX_TYPES,
  isMonthKey,
  isISODate,
  monthOf,
  planCopy,
  validateTransaction,
  validateWallet,
  STARTER_WALLETS,
  MAX_AMOUNT,
} from './calc.js';

export const BACKUP_APP_ID = 'monthly-budget-tracker';
export const BACKUP_VERSION = 1;

export const DEFAULT_SETTINGS = {
  currency: 'SAR',
  locale: 'en-US',
  theme: 'system', // 'system' | 'light' | 'dark'
  warnAt: 80, // % of budget at which a wallet card turns amber
  lastBackupAt: null,
};

export const CURRENCIES = [
  ['SAR', 'Saudi Riyal'],
  ['AED', 'UAE Dirham'],
  ['KWD', 'Kuwaiti Dinar'],
  ['BHD', 'Bahraini Dinar'],
  ['QAR', 'Qatari Riyal'],
  ['OMR', 'Omani Rial'],
  ['EGP', 'Egyptian Pound'],
  ['USD', 'US Dollar'],
  ['EUR', 'Euro'],
  ['GBP', 'British Pound'],
];

export const uid = () =>
  globalThis.crypto?.randomUUID?.() ?? `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;

const nowISO = () => new Date().toISOString();

export class ValidationError extends Error {}

export function createStore(db) {
  const state = { wallets: [], transactions: [], settings: { ...DEFAULT_SETTINGS }, ready: false };
  const listeners = new Set();
  const emit = () => listeners.forEach((fn) => fn(state));

  async function load() {
    const [wallets, transactions, settings] = await Promise.all([
      db.getAll('wallets'),
      db.getAll('transactions'),
      db.getMeta('settings'),
    ]);
    state.wallets = wallets;
    state.transactions = transactions;
    state.settings = { ...DEFAULT_SETTINGS, ...(settings || {}) };
    state.ready = true;
    emit();
    return state;
  }

  /* ---------------- Wallets ---------------- */

  function buildWallet(input, existing) {
    return {
      id: existing?.id ?? uid(),
      month: input.month ?? existing?.month,
      category: input.category ?? existing?.category,
      name: String(input.name ?? existing?.name ?? '').trim(),
      budget: input.budget ?? existing?.budget ?? 0,
      createdAt: existing?.createdAt ?? nowISO(),
      updatedAt: nowISO(),
    };
  }

  async function addWallet(input) {
    const w = buildWallet(input);
    const err = validateWallet(w, state.wallets);
    if (err) throw new ValidationError(err);
    await db.put('wallets', w);
    state.wallets = [...state.wallets, w];
    emit();
    return w;
  }

  async function updateWallet(id, patch) {
    const existing = state.wallets.find((w) => w.id === id);
    if (!existing) throw new ValidationError('Wallet not found.');
    const w = buildWallet({ ...patch, month: existing.month }, existing);
    if (w.category !== existing.category && state.transactions.some((t) => t.walletId === id || t.toWalletId === id)) {
      throw new ValidationError('This wallet has transactions, so its category can’t change.');
    }
    const err = validateWallet(w, state.wallets);
    if (err) throw new ValidationError(err);
    await db.put('wallets', w);
    state.wallets = state.wallets.map((x) => (x.id === id ? w : x));
    emit();
    return w;
  }

  /** Transactions that would be removed together with the wallet. */
  function walletTransactions(id) {
    return state.transactions.filter((t) => t.walletId === id || t.toWalletId === id);
  }

  /** Delete a wallet and (atomically) every transaction that references it. */
  async function deleteWallet(id) {
    const txIds = walletTransactions(id).map((t) => t.id);
    await db.delete({ wallets: [id], transactions: txIds });
    const gone = new Set(txIds);
    state.wallets = state.wallets.filter((w) => w.id !== id);
    state.transactions = state.transactions.filter((t) => !gone.has(t.id));
    emit();
    return txIds.length;
  }

  /** Copy the wallet structure (names, categories, budgets) of one month into another. */
  async function copyMonth(sourceMonth, targetMonth) {
    const plan = planCopy(state.wallets, sourceMonth, targetMonth).map((p) => buildWallet(p));
    if (!plan.length) return 0;
    await db.put('wallets', plan);
    state.wallets = [...state.wallets, ...plan];
    emit();
    return plan.length;
  }

  /** Add the optional starter wallets (budget 0) to a month, skipping ones that exist. */
  async function addStarterWallets(month) {
    const have = new Set(state.wallets.filter((w) => w.month === month).map((w) => `${w.category}|${w.name.toLowerCase()}`));
    const list = STARTER_WALLETS.filter(([c, n]) => !have.has(`${c}|${n.toLowerCase()}`)).map(([category, name]) =>
      buildWallet({ month, category, name, budget: 0 }),
    );
    if (!list.length) return 0;
    await db.put('wallets', list);
    state.wallets = [...state.wallets, ...list];
    emit();
    return list.length;
  }

  /* ---------------- Transactions ---------------- */

  function buildTx(input, existing) {
    const date = input.date ?? existing?.date;
    const type = input.type ?? existing?.type;
    return {
      id: existing?.id ?? uid(),
      type,
      amount: input.amount ?? existing?.amount,
      date,
      month: monthOf(date),
      walletId: input.walletId ?? existing?.walletId,
      toWalletId: type === 'transfer' ? (input.toWalletId ?? existing?.toWalletId ?? null) : null,
      note: String(input.note ?? existing?.note ?? '').trim(),
      createdAt: existing?.createdAt ?? nowISO(),
      updatedAt: nowISO(),
    };
  }

  async function addTransaction(input) {
    const t = buildTx(input);
    const err = validateTransaction(t, state.wallets, state.transactions);
    if (err) throw new ValidationError(err);
    await db.put('transactions', t);
    state.transactions = [...state.transactions, t];
    emit();
    return t;
  }

  async function updateTransaction(id, patch) {
    const existing = state.transactions.find((t) => t.id === id);
    if (!existing) throw new ValidationError('Transaction not found.');
    const t = buildTx(patch, existing);
    const err = validateTransaction(t, state.wallets, state.transactions);
    if (err) throw new ValidationError(err);
    await db.put('transactions', t);
    state.transactions = state.transactions.map((x) => (x.id === id ? t : x));
    emit();
    return t;
  }

  async function deleteTransaction(id) {
    await db.delete({ transactions: [id] });
    state.transactions = state.transactions.filter((t) => t.id !== id);
    emit();
  }

  /* ---------------- Settings ---------------- */

  async function updateSettings(patch) {
    const next = { ...state.settings, ...patch };
    await db.setMeta('settings', next);
    state.settings = next;
    emit();
    return next;
  }

  /* ---------------- Backup ---------------- */

  function exportBackup() {
    return {
      app: BACKUP_APP_ID,
      version: BACKUP_VERSION,
      exportedAt: nowISO(),
      note: 'Amounts are in minor units (1/100 of the currency, e.g. halalas for SAR).',
      settings: { ...state.settings },
      wallets: state.wallets.map((w) => ({ ...w })),
      transactions: state.transactions.map((t) => ({ ...t })),
    };
  }

  /** Replace all data with a parsed backup (after `parseBackup`). */
  async function restoreBackup(parsed) {
    const settings = { ...DEFAULT_SETTINGS, ...parsed.settings, lastBackupAt: state.settings.lastBackupAt };
    await db.replaceAll({ wallets: parsed.wallets, transactions: parsed.transactions, meta: [{ key: 'settings', value: settings }] });
    state.wallets = parsed.wallets;
    state.transactions = parsed.transactions;
    state.settings = settings;
    emit();
  }

  /** Delete every wallet and transaction. Settings (currency, theme) are kept. */
  async function clearAll() {
    await db.replaceAll({ wallets: [], transactions: [] });
    state.wallets = [];
    state.transactions = [];
    emit();
  }

  return {
    state,
    subscribe: (fn) => (listeners.add(fn), () => listeners.delete(fn)),
    load,
    addWallet,
    updateWallet,
    deleteWallet,
    walletTransactions,
    copyMonth,
    addStarterWallets,
    addTransaction,
    updateTransaction,
    deleteTransaction,
    updateSettings,
    exportBackup,
    restoreBackup,
    clearAll,
  };
}

/**
 * Validate and normalise a backup object (from JSON.parse). Throws a
 * ValidationError with a friendly message if the file isn't usable.
 * Returns { wallets, transactions, settings, skipped }.
 */
export function parseBackup(obj) {
  if (!obj || typeof obj !== 'object' || Array.isArray(obj)) throw new ValidationError('This file is not a valid backup.');
  if (obj.app && obj.app !== BACKUP_APP_ID) throw new ValidationError('This backup was made by a different app.');
  if (!Array.isArray(obj.wallets) || !Array.isArray(obj.transactions)) {
    throw new ValidationError('This file does not contain budget data (wallets and transactions are missing).');
  }
  if (typeof obj.version === 'number' && obj.version > BACKUP_VERSION) {
    throw new ValidationError('This backup comes from a newer version of the app. Update the app first.');
  }
  let skipped = 0;
  const wallets = [];
  const seenW = new Set();
  for (const raw of obj.wallets) {
    const w = {
      id: typeof raw?.id === 'string' && raw.id ? raw.id : uid(),
      month: raw?.month,
      category: raw?.category,
      name: String(raw?.name ?? '').trim().slice(0, 40),
      budget: Number.isFinite(raw?.budget) ? Math.round(raw.budget) : 0,
      createdAt: typeof raw?.createdAt === 'string' ? raw.createdAt : nowISO(),
      updatedAt: typeof raw?.updatedAt === 'string' ? raw.updatedAt : nowISO(),
    };
    if (seenW.has(w.id) || !isMonthKey(w.month) || !CATEGORIES.includes(w.category) || !w.name || w.budget < 0 || w.budget > MAX_AMOUNT) {
      skipped++;
      continue;
    }
    seenW.add(w.id);
    wallets.push(w);
  }
  const byId = new Map(wallets.map((w) => [w.id, w]));
  const transactions = [];
  const seenT = new Set();
  for (const raw of obj.transactions) {
    const t = {
      id: typeof raw?.id === 'string' && raw.id ? raw.id : uid(),
      type: raw?.type,
      amount: Number.isFinite(raw?.amount) ? Math.round(raw.amount) : NaN,
      date: raw?.date,
      month: typeof raw?.date === 'string' ? monthOf(raw.date) : null,
      walletId: raw?.walletId,
      toWalletId: raw?.type === 'transfer' ? (raw?.toWalletId ?? null) : null,
      note: String(raw?.note ?? '').slice(0, 140),
      createdAt: typeof raw?.createdAt === 'string' ? raw.createdAt : nowISO(),
      updatedAt: typeof raw?.updatedAt === 'string' ? raw.updatedAt : nowISO(),
    };
    const w = byId.get(t.walletId);
    const to = t.type === 'transfer' ? byId.get(t.toWalletId) : null;
    const valid =
      !seenT.has(t.id) &&
      TX_TYPES[t.type] &&
      Number.isInteger(t.amount) &&
      t.amount > 0 &&
      t.amount <= MAX_AMOUNT &&
      isISODate(t.date) &&
      w &&
      w.category === TX_TYPES[t.type].category &&
      w.month === t.month &&
      (t.type !== 'transfer' || (to && to.id !== w.id && to.category === 'savings' && to.month === t.month));
    if (!valid) {
      skipped++;
      continue;
    }
    seenT.add(t.id);
    transactions.push(t);
  }
  const s = obj.settings && typeof obj.settings === 'object' ? obj.settings : {};
  const settings = {};
  if (typeof s.currency === 'string' && /^[A-Z]{3}$/.test(s.currency)) settings.currency = s.currency;
  if (['system', 'light', 'dark'].includes(s.theme)) settings.theme = s.theme;
  if (Number.isFinite(s.warnAt) && s.warnAt >= 50 && s.warnAt <= 100) settings.warnAt = Math.round(s.warnAt);
  return { wallets, transactions, settings, skipped };
}

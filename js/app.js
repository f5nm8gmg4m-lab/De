/**
 * app.js — the user interface: three pages (Dashboard, Transactions,
 * Data & Reports), bottom sheets for forms, and app-level wiring
 * (routing, month selection, theme, service worker).
 */
import {
  CATEGORIES,
  CATEGORY_INFO,
  TX_TYPES,
  TX_TYPE_KEYS,
  MONTH_SHORT,
  addMonths,
  currentMonthKey,
  cumulativeSavings,
  defaultDateFor,
  formatDate,
  formatMoney,
  isISODate,
  monthLabel,
  monthSummary,
  monthsWithData,
  parseAmount,
  previousBudgetMonth,
  toInputValue,
  trend,
  txForMonth,
  walletStats,
  walletsForMonth,
  budgetLabel,
  budgetMonthOf,
  budgetPeriod,
  currentBudgetMonth,
  formatPeriod,
  normalizeCycle,
  periodAdjustment,
} from './calc.js';
import { seasonFor } from './seasons.js';
import { createStore, parseBackup, ValidationError, CURRENCIES } from './store.js';
import { openIndexedDB, memoryAdapter } from './db.js';
import { esc, icon, toast, openSheet, confirmDialog, setFormError, saveFile, CATEGORY_ICON, TYPE_ICON } from './ui.js';
import { breakdownBars, trendChart } from './charts.js';

/* ------------------------------------------------------------------ */
/* Boot                                                                */
/* ------------------------------------------------------------------ */

let db;
let storageWarning = null;
try {
  db = await openIndexedDB();
} catch (e) {
  console.error(e);
  db = memoryAdapter();
  storageWarning = 'Storage is unavailable in this browser mode (private browsing?). Changes will be lost when you close the app.';
}
const store = createStore(db);
const S = store.state;

const ui = {
  page: 'dashboard',
  month: currentMonthKey(),
  filters: { scope: 'month', type: '', category: '', wallet: '', q: '' },
};

const view = document.getElementById('view');
const fab = document.querySelector('.fab');
const PAGES = { dashboard: 'Dashboard', transactions: 'Transactions', data: 'Data & Reports' };

const warnAt = () => (S.settings.warnAt || 80) / 100;
const cycle = () => S.settings.cycle;
const periodText = (month, o) => formatPeriod(budgetPeriod(month, cycle()), o);
const m = (v, o = {}) => formatMoney(v, { currency: S.settings.currency, ...o });
const mShort = (v) => {
  const a = Math.abs(v / 100);
  const s = a >= 1e6 ? `${+(a / 1e6).toFixed(1)}M` : a >= 1e3 ? `${+(a / 1e3).toFixed(1)}k` : `${Math.round(a)}`;
  return (v < 0 ? '-' : '') + s;
};
const catColor = (c) => `var(--c-${c})`;
const walletById = (id) => S.wallets.find((w) => w.id === id);

/* ------------------------------------------------------------------ */
/* Rendering                                                           */
/* ------------------------------------------------------------------ */

function render({ keepScroll = true } = {}) {
  const y = window.scrollY;
  document.body.dataset.page = ui.page;
  document.getElementById('page-title').textContent = PAGES[ui.page];
  document.getElementById('month-label').textContent = monthLabel(ui.month);
  document.getElementById('month-period').textContent = periodText(ui.month, { short: true });
  applySeason();
  document.querySelectorAll('.tab').forEach((t) => (t.dataset.tab === ui.page ? t.setAttribute('aria-current', 'page') : t.removeAttribute('aria-current')));
  fab.hidden = ui.page === 'data';

  if (ui.page === 'dashboard') view.innerHTML = `<div class="page">${renderDashboard()}</div>`;
  else if (ui.page === 'transactions') {
    view.innerHTML = `<div class="page">${renderTransactionsPage()}</div>`;
    renderTxResults();
  } else {
    view.innerHTML = `<div class="page">${renderDataPage()}</div>`;
    mountDataPage();
  }
  if (keepScroll) window.scrollTo(0, y);
}

/* ---------------- Dashboard ---------------- */

function renderDashboard() {
  const s = monthSummary(ui.month, S.wallets, S.transactions);
  const total = cumulativeSavings(S.transactions);
  const mw = walletsForMonth(S.wallets, ui.month);
  const mt = txForMonth(S.transactions, ui.month);

  const leftPct = s.income > 0 ? Math.round((Math.max(0, s.actualRemaining) / s.income) * 100) : 0;
  const base = Math.max(s.income, s.outflow, 1);
  const segs = [
    ['expense', 'Expenses', s.expense],
    ['debt', 'Debt', s.debt],
    ['bill', 'Bills', s.bill],
    ['savings', 'Savings', Math.max(0, s.netSavings)],
    ['left', 'Left', Math.max(0, s.actualRemaining)],
  ];
  const hasMoney = s.income > 0 || s.outflow > 0;

  const adj = periodAdjustment(ui.month, cycle());
  const season = S.settings.seasonal ? seasonFor(ui.month) : null;
  const head = `
    <header class="budget-head">
      <div class="budget-head-text">
        <h2 class="budget-title" data-testid="budget-title">${esc(budgetLabel(ui.month))}</h2>
        <p class="budget-period" data-testid="budget-period">Period: ${esc(periodText(ui.month))}</p>
        ${adj ? `<p class="budget-note">Salary day moved from ${esc(formatDate(adj.nominal, { year: false }))} to ${esc(formatDate(adj.actual, { year: false }))} (weekend)</p>` : ''}
      </div>
      ${season ? `<span class="season-chip" data-testid="season">${season.emoji} ${esc(season.label)}</span>` : ''}
    </header>`;
  const hero = head + `
    <section class="hero" aria-label="Actual remaining salary">
      <div class="eyebrow">Actual remaining salary</div>
      <div class="hero-amount num ${s.actualRemaining < 0 ? 'negative' : ''}" data-kpi="remaining">${esc(m(s.actualRemaining))}</div>
      <div class="hero-sub">${
        s.income > 0
          ? `<b>${leftPct}%</b> of ${esc(m(s.income, { decimals: false }))} income left`
          : s.outflow > 0
            ? 'No income recorded this month yet'
            : 'Record income and spending to see what’s left'
      }</div>
      ${
        hasMoney
          ? `<div class="usage">
        <div class="usage-bar" role="img" aria-label="How this month's income is used">${segs
          .filter(([, , v]) => v > 0)
          .map(([k, , v]) => `<span class="sw-${k}" style="flex-basis:${(v / base) * 100}%"></span>`)
          .join('')}</div>
        <div class="usage-legend">${segs
          .filter(([k, , v]) => v > 0 || k === 'left')
          .map(([k, label, v]) => `<span><i class="sw-${k}"></i>${label} <b class="num">${esc(mShort(v))}</b></span>`)
          .join('')}</div>
      </div>`
          : ''
      }
    </section>`;

  const kpis = `
    <div class="kpi-grid">
      <button class="kpi" data-action="explain" style="text-align:left">
        <div class="kpi-label"><span class="dot" style="background:var(--accent)"></span>Expected end of month ${icon('info', 'icon-sm')}</div>
        <div class="kpi-value num ${s.expectedBalance < 0 ? 'negative' : ''}" data-kpi="expected">${esc(m(s.expectedBalance, { decimals: false }))}</div>
        <div class="kpi-note">Based on your budgets</div>
      </button>
      <div class="kpi">
        <div class="kpi-label"><span class="dot bg-income"></span>Total income</div>
        <div class="kpi-value num" data-kpi="income">${esc(m(s.income, { decimals: false }))}</div>
        <div class="kpi-note">${s.planned.income ? `of ${esc(m(s.planned.income, { decimals: false }))} expected` : 'This month'}</div>
      </div>
      <div class="kpi">
        <div class="kpi-label"><span class="dot bg-expense"></span>Total spent</div>
        <div class="kpi-value num" data-kpi="spent">${esc(m(s.spent, { decimals: false }))}</div>
        <div class="kpi-note">${s.planned.expense ? `of ${esc(m(s.planned.expense, { decimals: false }))} budgeted` : 'Expenses this month'}</div>
      </div>
      <div class="kpi">
        <div class="kpi-label"><span class="dot bg-bill"></span>Debt &amp; bills paid</div>
        <div class="kpi-value num" data-kpi="debtbills">${esc(m(s.debt + s.bill, { decimals: false }))}</div>
        <div class="kpi-note">${esc(m(s.debt, { decimals: false }))} debt · ${esc(m(s.bill, { decimals: false }))} bills</div>
      </div>
      <div class="kpi wide">
        <div class="kpi-icon">${icon('piggy')}</div>
        <div class="kpi-body">
          <div class="kpi-label" style="color:var(--ink-2)">Total savings · all months</div>
          <div class="kpi-value num ${total < 0 ? 'negative' : ''}" data-kpi="total-savings">${esc(m(total))}</div>
          <div class="kpi-note">${s.netSavings ? `${esc(m(s.netSavings, { sign: true }))} in ${MONTH_SHORT[+ui.month.slice(5) - 1]}` : `Nothing saved in ${MONTH_SHORT[+ui.month.slice(5) - 1]} yet`}</div>
        </div>
      </div>
    </div>`;

  let notices = '';
  const misfiled = store.misfiledTransactions().length;
  if (misfiled) {
    notices += `<button class="callout" style="margin-top:12px;width:100%;text-align:left" data-action="reassign">${icon('calendar')}<div><b>${misfiled} transaction${misfiled === 1 ? ' is' : 's are'} filed by calendar month.</b> Under your salary cycle ${misfiled === 1 ? 'it belongs' : 'they belong'} to a different budget month. Tap to review.</div></button>`;
  }
  if (storageWarning) notices += `<div class="callout" style="margin-top:12px">${icon('alert')}<div>${esc(storageWarning)}</div></div>`;
  const last = S.settings.lastBackupAt ? new Date(S.settings.lastBackupAt) : null;
  if (S.transactions.length >= 10 && (!last || Date.now() - last.getTime() > 30 * 864e5)) {
    notices += `<button class="callout info" style="margin-top:12px;width:100%;text-align:left" data-action="goto-backup">${icon('shield')}<div><b>Back up your data.</b> ${
      last ? `Last backup was ${daysAgo(last)}.` : 'You haven’t made a backup yet.'
    } Tap to export a copy.</div></button>`;
  }

  let body;
  if (!mw.length) {
    const prev = previousBudgetMonth(S.wallets, ui.month);
    body = `
      <section class="section card empty">
        <div class="empty-art">${icon('wallet')}</div>
        <h3>No budget for ${esc(monthLabel(ui.month))} yet</h3>
        <p>Each month has its own wallets and budgets. ${prev ? 'Start from last month’s structure, or build a fresh one.' : 'Create wallets for your income, expenses, bills, debt and savings.'}</p>
        <div class="empty-actions">
          ${prev ? `<button class="btn btn-primary" data-action="copy-month" data-from="${prev}">${icon('copy')}Copy budget from ${esc(monthLabel(prev))}</button>` : ''}
          <button class="btn ${prev ? 'btn-soft' : 'btn-primary'}" data-action="starter">${icon('sparkle')}Use suggested wallets</button>
          <button class="btn btn-soft" data-action="new-wallet">${icon('plus')}Add a wallet</button>
        </div>
        ${mt.length ? '' : ''}
      </section>`;
  } else {
    body = CATEGORIES.map((cat) => renderCategory(cat, mw, mt)).join('');
    const prev = previousBudgetMonth(S.wallets, ui.month);
    if (prev) {
      body += `<div class="section" style="text-align:center"><button class="btn btn-ghost btn-sm" data-action="copy-month" data-from="${prev}">${icon('copy', 'icon-sm')}Copy missing wallets from ${esc(monthLabel(prev))}</button></div>`;
    }
  }
  return hero + kpis + notices + body;
}

function renderCategory(cat, mw, mt) {
  const info = CATEGORY_INFO[cat];
  const list = mw.filter((w) => w.category === cat).sort((a, b) => a.createdAt.localeCompare(b.createdAt));
  const stats = list.map((w) => walletStats(w, mt, warnAt()));
  const tb = stats.reduce((a, s) => a + s.budget, 0);
  const tu = stats.reduce((a, s) => a + s.used, 0);
  return `
    <section class="section" data-category="${cat}">
      <div class="cat-head">
        <span class="cat-badge bg-${cat}">${icon(CATEGORY_ICON[cat])}</span>
        <div>
          <h2 class="cat-title">${info.label}</h2>
          <div class="cat-meta num">${list.length ? `${info.usedLabel} ${esc(m(tu, { decimals: false }))} of ${esc(m(tb, { decimals: false }))}` : 'No wallets yet'}</div>
        </div>
        <button class="cat-add" data-action="new-wallet" data-category="${cat}" aria-label="Add ${info.single.toLowerCase()} wallet">${icon('plus')}Wallet</button>
      </div>
      <div class="wallet-list">
        ${
          stats.length
            ? stats.map(walletCard).join('')
            : `<button class="cat-empty" data-action="new-wallet" data-category="${cat}">+ Add your first ${info.label.toLowerCase()} wallet</button>`
        }
      </div>
    </section>`;
}

function walletCard(st) {
  const { wallet: w, budget, used, remaining, ratio, pct, state, outflow } = st;
  const info = CATEGORY_INFO[w.category];
  let right;
  if (outflow) right = remaining >= 0 ? `${esc(m(remaining))}<small>left</small>` : `${esc(m(-remaining))}<small>over</small>`;
  else if (state === 'done') right = `${esc(m(used))}<small>${w.category === 'income' ? 'received' : 'saved'}</small>`;
  else right = `${esc(m(Math.max(0, remaining)))}<small>${info.leftLabel}</small>`;
  const flag =
    state === 'over'
      ? `<span class="flag flag-over">${icon('alert')}Over budget</span>`
      : state === 'warn'
        ? `<span class="flag flag-warn">${icon('alert')}${pct}% used</span>`
        : state === 'done'
          ? `<span class="flag flag-done">${icon('check')}${w.category === 'income' ? 'Received' : w.category === 'savings' ? 'Goal met' : 'Paid'}</span>`
          : '';
  const width = Number.isFinite(ratio) ? Math.min(100, Math.max(0, ratio * 100)) : used > 0 ? 100 : 0;
  return `
    <button class="wallet ${state}" data-action="wallet" data-id="${w.id}" data-wallet-name="${esc(w.name)}">
      <div class="w-top"><span class="w-name">${esc(w.name)}</span><span class="w-left num" data-field="remaining">${right}</span></div>
      <div class="w-bar" role="progressbar" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${Math.round(width)}" aria-label="${esc(w.name)} ${pct ?? 0}% used"><span style="width:${width}%;background:${catColor(w.category)}"></span></div>
      <div class="w-bottom">
        <span class="num" data-field="used">${info.usedLabel} ${esc(m(used))} of ${esc(m(budget))}</span>
        ${flag || `<span class="w-pct num" data-field="pct">${pct == null ? '—' : `${pct}%`}</span>`}
      </div>
    </button>`;
}

/* ---------------- Transactions page ---------------- */

const TYPE_TONE = { income: 'income', withdrawal: 'savings', saving: 'savings', transfer: 'savings', expense: 'expense', debt: 'debt', bill: 'bill' };

function renderTransactionsPage() {
  const f = ui.filters;
  const chip = (key, label, active) =>
    `<button class="chip ${active ? 'active' : ''}" data-action="filter" data-filter="${key}">${esc(label)}${icon('down', 'icon-sm')}</button>`;
  const walletLabel = f.wallet ? f.wallet.split('|').slice(1).join('|') : 'Wallet';
  return `
    <div class="search">
      ${icon('search')}
      <input type="search" id="tx-search" placeholder="Search transactions" value="${esc(f.q)}" autocomplete="off" enterkeyhint="search" aria-label="Search transactions">
      <button class="icon-btn clear-search" data-action="clear-search" aria-label="Clear search" ${f.q ? '' : 'hidden'}>${icon('x', 'icon-sm')}</button>
    </div>
    <div class="chips" role="toolbar" aria-label="Filters">
      <button class="chip ${f.scope === 'month' ? 'active' : ''}" data-action="scope" aria-pressed="${f.scope === 'month'}">${icon('calendar', 'icon-sm')}${f.scope === 'month' ? esc(monthLabel(ui.month, true)) : 'All months'}</button>
      ${chip('type', f.type ? TX_TYPES[f.type].label : 'Type', !!f.type)}
      ${chip('category', f.category ? CATEGORY_INFO[f.category].label : 'Category', !!f.category)}
      ${chip('wallet', walletLabel, !!f.wallet)}
      ${f.type || f.category || f.wallet || f.q ? `<button class="chip" data-action="clear-filters">${icon('x', 'icon-sm')}Clear</button>` : ''}
    </div>
    <div id="tx-results"></div>`;
}

function filteredTransactions() {
  const f = ui.filters;
  const q = f.q.trim().toLowerCase();
  return S.transactions.filter((t) => {
    if (f.scope === 'month' && t.month !== ui.month) return false;
    if (f.type && t.type !== f.type) return false;
    const w = walletById(t.walletId);
    const to = t.toWalletId ? walletById(t.toWalletId) : null;
    if (f.category && TX_TYPES[t.type].category !== f.category) return false;
    if (f.wallet) {
      const key = (x) => x && `${x.category}|${x.name.toLowerCase()}`;
      if (key(w) !== f.wallet.toLowerCase() && key(to) !== f.wallet.toLowerCase()) return false;
    }
    if (q) {
      const hay = [t.note, w?.name, to?.name, TX_TYPES[t.type].label, w && CATEGORY_INFO[w.category].label, toInputValue(t.amount), formatDate(t.date)]
        .join(' ')
        .toLowerCase();
      if (!hay.includes(q)) return false;
    }
    return true;
  });
}

function renderTxResults() {
  const host = document.getElementById('tx-results');
  if (!host) return;
  const list = filteredTransactions().sort((a, b) => b.date.localeCompare(a.date) || b.createdAt.localeCompare(a.createdAt));
  const f = ui.filters;
  const anyTx = S.transactions.some((t) => f.scope !== 'month' || t.month === ui.month);

  if (!list.length) {
    host.innerHTML = `<div class="card empty section">
      <div class="empty-art">${icon(anyTx ? 'search' : 'list')}</div>
      <h3>${anyTx ? 'No matches' : 'No transactions yet'}</h3>
      <p>${anyTx ? 'Try a different search or clear the filters.' : `Tap the + button to record your first transaction${f.scope === 'month' ? ` for ${esc(monthLabel(ui.month))}` : ''}.`}</p>
      ${anyTx ? '<div class="empty-actions"><button class="btn btn-soft" data-action="clear-filters">Clear filters</button></div>' : '<div class="empty-actions"><button class="btn btn-accent" data-action="new-tx">' + icon('plus') + 'Add transaction</button></div>'}
    </div>`;
    return;
  }

  let inc = 0;
  let out = 0;
  let saved = 0;
  for (const t of list) {
    if (t.type === 'income') inc += t.amount;
    else if (t.type === 'expense' || t.type === 'debt' || t.type === 'bill') out += t.amount;
    else if (t.type === 'saving') saved += t.amount;
    else if (t.type === 'withdrawal') saved -= t.amount;
  }
  const groups = new Map();
  for (const t of list) {
    if (!groups.has(t.date)) groups.set(t.date, []);
    groups.get(t.date).push(t);
  }
  const thisYear = String(new Date().getFullYear());
  host.innerHTML = `
    <div class="tx-summary">
      <div><span class="eyebrow">Income</span><b class="num amt-in">${esc(m(inc, { decimals: false }))}</b></div>
      <div><span class="eyebrow">Paid out</span><b class="num">${esc(m(out, { decimals: false }))}</b></div>
      <div><span class="eyebrow">Saved</span><b class="num amt-save">${esc(m(saved, { decimals: false }))}</b></div>
    </div>
    <div class="section-sub" style="margin:6px 4px 0" id="tx-count">${list.length} transaction${list.length === 1 ? '' : 's'}</div>
    ${[...groups]
      .map(
        ([date, items]) => `
      <div class="day">
        <div class="day-head"><span>${esc(formatDate(date, { year: date.slice(0, 4) !== thisYear }))}</span></div>
        <div class="tx-list">${items.map(txRow).join('')}</div>
      </div>`,
      )
      .join('')}`;
}

function txRow(t) {
  const w = walletById(t.walletId);
  const to = t.toWalletId ? walletById(t.toWalletId) : null;
  const type = TX_TYPES[t.type];
  const title = t.note || (to ? `${w?.name} → ${to.name}` : w?.name) || type.label;
  const walletText = to ? `${w?.name ?? '—'} → ${to.name}` : (w?.name ?? '—');
  const cat = CATEGORY_INFO[type.category].label;
  let cls = '';
  let sign = '−';
  if (t.type === 'income') { cls = 'amt-in'; sign = '+'; }
  else if (t.type === 'saving') { cls = 'amt-save'; sign = ''; }
  else if (t.type === 'withdrawal') { cls = 'amt-in'; sign = '+'; }
  else if (t.type === 'transfer') sign = '';
  return `
    <button class="tx" data-action="edit-tx" data-id="${t.id}">
      <span class="tx-icon bg-${TYPE_TONE[t.type]}">${icon(TYPE_ICON[t.type])}</span>
      <span class="tx-main">
        <span class="tx-title" style="display:block">${esc(title)}</span>
        <span class="tx-meta" style="display:block" title="${esc(cat)}">${esc(t.note ? `${walletText} · ${type.label}` : type.label)}</span>
      </span>
      <span class="tx-amount num ${cls}">${sign}${esc(m(t.amount))}</span>
    </button>`;
}

/* ---------------- Data & Reports page ---------------- */

let pendingChart = null;
function renderDataPage() {
  const s = monthSummary(ui.month, S.wallets, S.transactions);
  const total = cumulativeSavings(S.transactions);
  const mw = walletsForMonth(S.wallets, ui.month);
  const mt = txForMonth(S.transactions, ui.month);
  const canShare = !!(navigator.canShare && navigator.canShare({ files: [new File([''], 'x.pdf', { type: 'application/pdf' })] }));

  const rows = [
    ['Total income', s.income],
    ['Actual expenses', s.expense],
    ['Debt payments', s.debt],
    ['Bills paid', s.bill],
    [`Savings contributions${s.savingsOut ? ' (net)' : ''}`, s.netSavings],
  ];
  const report = `
    <section class="section">
      <div class="section-head"><h2 class="section-title">Monthly report</h2><span class="section-sub">${esc(budgetLabel(ui.month))}</span></div>
      <div class="card card-pad">
        <div class="report-rows num">
          ${rows.map(([l, v]) => `<div class="rrow"><span>${l}</span><b>${esc(m(v))}</b></div>`).join('')}
          <div class="rrow total"><span>Actual remaining salary</span><b class="${s.actualRemaining < 0 ? 'amt-neg' : ''}" style="${s.actualRemaining < 0 ? 'color:var(--bad)' : ''}">${esc(m(s.actualRemaining))}</b></div>
          <div class="rrow"><span>Expected end-of-month balance</span><b>${esc(m(s.expectedBalance))}</b></div>
          <div class="rrow"><span>Total savings (all months)</span><b>${esc(m(total))}</b></div>
        </div>
        <div class="btn-row" style="margin-top:14px">
          ${canShare ? `<button class="btn btn-accent" data-action="pdf" data-mode="share">${icon('share')}Share PDF</button>` : ''}
          <button class="btn ${canShare ? 'btn-soft' : 'btn-accent'}" data-action="pdf" data-mode="download">${icon('download')}${canShare ? 'Download' : 'Download PDF'}</button>
        </div>
        <p class="hint">Period ${esc(periodText(ui.month))}. ${mw.length} wallets and ${mt.length} transactions will be included.</p>
      </div>
    </section>`;

  const usedRows = mw
    .filter((w) => w.category !== 'income')
    .map((w) => ({ w, used: walletStats(w, mt).used }))
    .filter((x) => x.used > 0)
    .sort((a, b) => b.used - a.used);
  const top = usedRows.slice(0, 8);
  const rest = usedRows.slice(8).reduce((a, x) => a + x.used, 0);
  const barRows = top.map((x) => ({ label: x.w.name, value: x.used, color: catColor(x.w.category), note: CATEGORY_INFO[x.w.category].single }));
  if (rest > 0) barRows.push({ label: 'Other wallets', value: rest, color: 'var(--muted)' });
  const breakdown = `
    <section class="section">
      <div class="section-head"><h2 class="section-title">Where the money went</h2><span class="section-sub">${esc(monthLabel(ui.month, true))}</span></div>
      <div class="card card-pad">
        ${barRows.length ? breakdownBars(barRows, (v) => m(v, { decimals: false })) : `<p class="section-sub" style="margin:0">No spending, payments or savings recorded in ${esc(monthLabel(ui.month))}.</p>`}
      </div>
    </section>`;

  pendingChart = trendChart(trend(S.wallets, S.transactions, ui.month, 6), (v) => m(v, { decimals: false }), mShort);
  const trendHtml = `
    <section class="section">
      <div class="section-head"><h2 class="section-title">Last 6 months</h2><span class="section-sub">to ${esc(monthLabel(ui.month, true))}</span></div>
      <div class="card card-pad">${pendingChart.html}</div>
    </section>`;

  const last = S.settings.lastBackupAt ? new Date(S.settings.lastBackupAt) : null;
  const backup = `
    <section class="section" id="backup">
      <div class="section-head"><h2 class="section-title">Backup &amp; restore</h2></div>
      <div class="card list-card">
        <button class="list-item" data-action="export-json">
          <span class="li-icon">${icon('download')}</span>
          <span class="li-main"><span class="li-title" style="display:block">Export backup</span><span class="li-sub" style="display:block">All months as a JSON file · last backup ${last ? daysAgo(last) : 'never'}</span></span>
          <span class="li-end">${icon('chevron', 'icon-sm')}</span>
        </button>
        <label class="list-item" style="cursor:pointer">
          <span class="li-icon">${icon('upload')}</span>
          <span class="li-main"><span class="li-title" style="display:block">Restore from backup</span><span class="li-sub" style="display:block">Import a JSON file you exported earlier</span></span>
          <span class="li-end">${icon('chevron', 'icon-sm')}</span>
          <input type="file" id="import-file" accept="application/json,.json" class="sr-only">
        </label>
      </div>
      <p class="hint" style="margin:8px 6px 0">Your data is stored only on this device. Export a backup regularly and before changing phones; on the new phone, choose <b>Restore from backup</b>.</p>
    </section>`;

  const theme = S.settings.theme;
  const settings = `
    <section class="section">
      <div class="section-head"><h2 class="section-title">Settings</h2></div>
      <div class="card list-card">
        <label class="list-item">
          <span class="li-icon">${icon('coin')}</span>
          <span class="li-main"><span class="li-title" style="display:block">Currency</span><span class="li-sub" style="display:block">Display only, no conversion</span></span>
          <select id="set-currency" aria-label="Currency">${CURRENCIES.map(([c, n]) => `<option value="${c}" ${c === S.settings.currency ? 'selected' : ''}>${c} (${esc(n)})</option>`).join('')}</select>
        </label>
        <div class="list-item">
          <span class="li-icon">${icon('sun')}</span>
          <span class="li-main"><span class="li-title" style="display:block">Appearance</span></span>
          <div class="segmented" role="group" aria-label="Theme">
            ${['system', 'light', 'dark'].map((t) => `<button data-action="theme" data-theme="${t}" aria-pressed="${theme === t}">${t[0].toUpperCase() + t.slice(1)}</button>`).join('')}
          </div>
        </div>
        <label class="list-item">
          <span class="li-icon">${icon('gauge')}</span>
          <span class="li-main"><span class="li-title" style="display:block">Budget warning</span><span class="li-sub" style="display:block">Highlight a wallet when this much is used</span></span>
          <select id="set-warn" aria-label="Budget warning threshold">${[70, 75, 80, 85, 90, 95, 100].map((v) => `<option value="${v}" ${v === S.settings.warnAt ? 'selected' : ''}>${v}%</option>`).join('')}</select>
        </label>
        <button class="list-item" data-action="cycle">
          <span class="li-icon">${icon('calendar')}</span>
          <span class="li-main"><span class="li-title" style="display:block">Budget cycle</span><span class="li-sub" style="display:block" data-testid="cycle-summary">${esc(cycleSummary())}</span></span>
          <span class="li-end">${icon('chevron', 'icon-sm')}</span>
        </button>
        <div class="list-item">
          <span class="li-icon">${icon('sparkle')}</span>
          <span class="li-main"><span class="li-title" style="display:block">Seasonal themes</span><span class="li-sub" style="display:block">Follow the budget month (December → Christmas)</span></span>
          <div class="segmented" role="group" aria-label="Seasonal themes">
            <button data-action="seasonal" data-on="1" aria-pressed="${!!S.settings.seasonal}">On</button>
            <button data-action="seasonal" data-on="0" aria-pressed="${!S.settings.seasonal}">Off</button>
          </div>
        </div>
        <button class="list-item" data-action="explain">
          <span class="li-icon">${icon('info')}</span>
          <span class="li-main"><span class="li-title" style="display:block">How the numbers work</span><span class="li-sub" style="display:block">Formulas for every KPI</span></span>
          <span class="li-end">${icon('chevron', 'icon-sm')}</span>
        </button>
      </div>
    </section>`;

  const standalone = matchMedia('(display-mode: standalone)').matches || navigator.standalone;
  const install = standalone
    ? ''
    : `
    <section class="section">
      <div class="section-head"><h2 class="section-title">Install on iPhone</h2></div>
      <div class="card card-pad">
        <div class="callout info">${icon('phone')}<div>Use it like a real app: full screen, its own icon, and it works offline.</div></div>
        <ol class="steps">
          <li>Open this page in <b>Safari</b>.</li>
          <li>Tap the <b>Share</b> button (square with an arrow).</li>
          <li>Scroll and choose <b>Add to Home Screen</b>, then <b>Add</b>.</li>
          <li>Open <b>Ledger</b> from your home screen.</li>
        </ol>
      </div>
    </section>`;

  const danger = `
    <section class="section">
      <div class="section-head"><h2 class="section-title">Danger zone</h2></div>
      <div class="card list-card">
        <button class="list-item" data-action="clear-all">
          <span class="li-icon warn">${icon('trash')}</span>
          <span class="li-main"><span class="li-title" style="display:block;color:var(--bad)">Clear all data</span><span class="li-sub" style="display:block">Delete every wallet and transaction in all months</span></span>
        </button>
      </div>
      <p class="hint" style="margin:10px 6px 0" id="storage-status">${S.wallets.length} wallets · ${S.transactions.length} transactions · ${(() => { const n = monthsWithData(S.wallets, S.transactions).length; return `${n} month${n === 1 ? '' : 's'}`; })()} stored on this device</p>
    </section>`;

  return report + breakdown + trendHtml + backup + settings + install + danger;
}

function mountDataPage() {
  pendingChart?.mount(view);
  document.getElementById('set-currency')?.addEventListener('change', async (e) => {
    await store.updateSettings({ currency: e.target.value });
    toast(`Currency set to ${e.target.value}`);
  });
  document.getElementById('set-warn')?.addEventListener('change', async (e) => {
    await store.updateSettings({ warnAt: Number(e.target.value) });
    toast(`Warning at ${e.target.value}% of budget`);
  });
  document.getElementById('import-file')?.addEventListener('change', onImportFile);
  navigator.storage?.persisted?.().then((p) => {
    const el = document.getElementById('storage-status');
    if (el && p) el.textContent += ' · persistent storage on';
  });
}

/* ------------------------------------------------------------------ */
/* Sheets: wallet form, wallet detail, transaction form, month picker  */
/* ------------------------------------------------------------------ */

function walletFormSheet({ wallet = null, category = 'expense', month = ui.month, onSaved } = {}) {
  const editing = !!wallet;
  const hasTx = editing && store.walletTransactions(wallet.id).length > 0;
  const cat = wallet?.category ?? category;
  const mo = wallet?.month ?? month;
  openSheet({
    title: editing ? 'Edit wallet' : 'New wallet',
    body: `
      <form id="wallet-form" novalidate>
        <label class="field"><span class="field-label">Name</span>
          <input class="input" name="name" maxlength="40" required value="${esc(wallet?.name ?? '')}" placeholder="e.g. Food, Salary, Internet" autocomplete="off" autocapitalize="words" enterkeyhint="next"></label>
        <div class="field"><span class="field-label">Category</span>
          <div class="pick-grid" role="radiogroup" aria-label="Category">
            ${CATEGORIES.map(
              (c) => `<label class="pick"><input type="radio" name="category" value="${c}" ${c === cat ? 'checked' : ''} ${hasTx && c !== cat ? 'disabled' : ''}><span><i class="bg-${c}"></i>${CATEGORY_INFO[c].label}</span></label>`,
            ).join('')}
          </div>
          ${hasTx ? '<p class="hint">The category can’t change because this wallet has transactions.</p>' : ''}
        </div>
        <label class="field"><span class="field-label" id="budget-label">Monthly budget</span>
          <div class="amount-field"><span class="cur">${esc(S.settings.currency)}</span>
          <input class="input num" name="budget" inputmode="decimal" autocomplete="off" placeholder="0" value="${wallet ? esc(toInputValue(wallet.budget)) : ''}" enterkeyhint="done"></div>
          <p class="hint">For the ${esc(budgetLabel(mo))} only (${esc(periodText(mo, { short: true }))}). Other months keep their own budgets.</p>
        </label>
        <button type="submit" hidden></button>
      </form>`,
    footer: `<button type="button" class="btn btn-soft" data-close>Cancel</button><button type="submit" form="wallet-form" class="btn btn-primary">${editing ? 'Save changes' : 'Create wallet'}</button>`,
    onMount(el, close) {
      const form = el.querySelector('#wallet-form');
      const label = el.querySelector('#budget-label');
      const updLabel = () => {
        const c = form.category.value;
        label.textContent = c === 'income' ? 'Expected this month' : c === 'savings' ? 'Monthly savings goal' : 'Monthly budget';
      };
      form.addEventListener('change', updLabel);
      updLabel();
      form.addEventListener('submit', async (e) => {
        e.preventDefault();
        const raw = form.budget.value.trim();
        const budget = raw === '' ? 0 : parseAmount(raw);
        if (Number.isNaN(budget)) return setFormError(form, 'Enter the budget as a number, e.g. 500 or 1,250.50');
        const data = { name: form.name.value, category: form.category.value, budget, month: mo };
        try {
          const w = editing ? await store.updateWallet(wallet.id, data) : await store.addWallet(data);
          close();
          toast(editing ? 'Wallet updated' : `“${w.name}” created`);
          onSaved?.(w);
        } catch (err) {
          handleError(err, form);
        }
      });
    },
  });
}

function walletDetailSheet(id) {
  const w = walletById(id);
  if (!w) return;
  const mt = txForMonth(S.transactions, w.month);
  const st = walletStats(w, mt, warnAt());
  const info = CATEGORY_INFO[w.category];
  const txs = store.walletTransactions(id).sort((a, b) => b.date.localeCompare(a.date) || b.createdAt.localeCompare(a.createdAt));
  const width = Number.isFinite(st.ratio) ? Math.min(100, st.ratio * 100) : st.used > 0 ? 100 : 0;
  const remainingLabel = st.outflow ? (st.remaining < 0 ? 'Over by' : 'Remaining') : info.leftLabel === 'to come' ? 'Still to come' : 'To goal';
  openSheet({
    title: w.name,
    body: `
      <div class="section-sub">${info.label} wallet · ${esc(budgetLabel(w.month))}</div>
      <div class="big-bar"><span style="width:${width}%;background:${st.state === 'over' ? 'var(--bad)' : catColor(w.category)}"></span></div>
      <div class="section-sub num" style="text-align:right">${st.pct == null ? 'No budget set' : `${st.pct}% ${st.outflow ? 'used' : info.usedLabel.toLowerCase()}`}</div>
      <div class="detail-stats num" style="margin-top:12px">
        <div><span class="eyebrow">${w.category === 'income' ? 'Expected' : w.category === 'savings' ? 'Goal' : 'Budget'}</span><b>${esc(m(st.budget))}</b></div>
        <div><span class="eyebrow">${info.usedLabel}</span><b>${esc(m(st.used))}</b></div>
        <div><span class="eyebrow">${remainingLabel}</span><b class="${st.outflow && st.remaining < 0 ? 'neg' : ''}">${esc(m(st.outflow ? Math.abs(st.remaining) : Math.max(0, st.remaining)))}</b></div>
      </div>
      ${st.state === 'over' ? `<div class="callout" style="margin-top:12px">${icon('alert')}<div>This wallet is <b>${esc(m(-st.remaining))}</b> over its budget.</div></div>` : ''}
      <div class="section-head" style="margin-top:20px"><h3 class="section-title" style="font-size:17px">Transactions</h3><span class="section-sub">${txs.length}</span></div>
      ${txs.length ? `<div class="tx-list">${txs.map(txRow).join('')}</div>` : '<p class="section-sub">No transactions in this wallet yet.</p>'}
      <div class="btn-row" style="margin-top:16px">
        <button class="btn btn-soft" data-act="edit">${icon('edit')}Edit</button>
        <button class="btn btn-danger-soft" data-act="delete">${icon('trash')}Delete</button>
      </div>`,
    footer: `<button class="btn btn-accent" data-act="add">${icon('plus')}Add transaction</button>`,
    onMount(el, close) {
      el.addEventListener('click', async (e) => {
        const a = e.target.closest('[data-act]');
        const txb = e.target.closest('[data-action="edit-tx"]');
        if (txb) { e.stopPropagation(); close(); return txFormSheet({ tx: S.transactions.find((t) => t.id === txb.dataset.id) }); }
        if (!a) return;
        if (a.dataset.act === 'edit') { close(); walletFormSheet({ wallet: w }); }
        if (a.dataset.act === 'add') { close(); txFormSheet({ preset: { walletId: w.id, type: defaultTypeFor(w.category), date: defaultDateFor(w.month, new Date(), cycle()) } }); }
        if (a.dataset.act === 'delete') {
          const n = txs.length;
          const ok = await confirmDialog({
            title: `Delete “${w.name}”?`,
            message: n
              ? `This wallet has <b>${n} transaction${n === 1 ? '' : 's'}</b> in ${esc(monthLabel(w.month))}. They will be deleted too and all totals recalculated. Other months are not affected.`
              : `The wallet will be removed from ${esc(monthLabel(w.month))}. Other months are not affected.`,
            confirmText: 'Delete wallet',
            danger: true,
          });
          if (!ok) return;
          try {
            await store.deleteWallet(w.id);
            close();
            toast('Wallet deleted');
          } catch (err) {
            handleError(err);
          }
        }
      });
    },
  });
}

const defaultTypeFor = (cat) => ({ expense: 'expense', debt: 'debt', bill: 'bill', income: 'income', savings: 'saving' })[cat];

function txFormSheet({ tx = null, preset = {} } = {}) {
  const editing = !!tx;
  const st = {
    type: tx?.type ?? preset.type ?? 'expense',
    date: tx?.date ?? preset.date ?? defaultDateFor(ui.month, new Date(), cycle()),
    walletId: tx?.walletId ?? preset.walletId ?? null,
    toWalletId: tx?.toWalletId ?? null,
  };
  const TYPE_COLOR = { expense: 'expense', income: 'income', debt: 'debt', bill: 'bill', saving: 'savings', withdrawal: 'savings', transfer: 'savings' };
  openSheet({
    title: editing ? 'Edit transaction' : 'New transaction',
    body: `
      <form id="tx-form" novalidate>
        <div class="field"><span class="field-label">Type</span>
          <div class="type-grid" role="radiogroup" aria-label="Transaction type">
            ${TX_TYPE_KEYS.map(
              (k) => `<label class="type-opt" style="--tc:${catColor(TYPE_COLOR[k])}"><input type="radio" name="type" value="${k}" ${k === st.type ? 'checked' : ''}><span>${icon(TYPE_ICON[k])}${esc(TX_TYPES[k].short)}</span></label>`,
            ).join('')}
          </div>
          <p class="hint" id="type-hint"></p>
        </div>
        <label class="field"><span class="field-label">Amount</span>
          <div class="amount-field"><span class="cur">${esc(S.settings.currency)}</span>
          <input class="input num" name="amount" inputmode="decimal" autocomplete="off" placeholder="0.00" value="${tx ? esc(toInputValue(tx.amount)) : ''}" required></div>
        </label>
        <div class="field" id="wallet-area"></div>
        <label class="field"><span class="field-label">Date</span>
          <input class="input" type="date" name="date" value="${esc(st.date)}" required>
          <p class="hint" id="date-hint"></p></label>
        <label class="field"><span class="field-label">Description <span style="text-transform:none;letter-spacing:0;font-weight:400">(optional)</span></span>
          <input class="input" name="note" maxlength="140" value="${esc(tx?.note ?? '')}" placeholder="e.g. Groceries at Panda" autocomplete="off" enterkeyhint="done"></label>
        <button type="submit" hidden></button>
      </form>`,
    footer: editing
      ? `<button type="button" class="btn btn-danger-soft" data-act="delete" style="flex:0 0 auto;width:52px;padding:0" aria-label="Delete transaction">${icon('trash')}</button><button type="submit" form="tx-form" class="btn btn-primary">Save changes</button>`
      : `<button type="button" class="btn btn-soft" data-close>Cancel</button><button type="submit" form="tx-form" class="btn btn-primary">Add transaction</button>`,
    onMount(el, close) {
      const form = el.querySelector('#tx-form');
      const area = el.querySelector('#wallet-area');
      const hint = el.querySelector('#type-hint');

      const HINTS = {
        expense: 'Money spent from an expense wallet.',
        income: 'Money received into an income wallet.',
        debt: 'A payment toward a debt such as a card or loan.',
        bill: 'A paid bill like internet or electricity.',
        saving: 'Money set aside. Adds to your total savings.',
        withdrawal: () => `Money taken out of savings to spend. Available: ${m(cumulativeSavings(S.transactions.filter((t) => t.id !== tx?.id)))}.`,
        transfer: 'Move money between two savings wallets. Not counted as new savings.',
      };

      // Budget month this transaction is filed under: an unchanged date keeps its
      // existing month (older records); otherwise the salary cycle decides.
      const stMonth = () => {
        if (!isISODate(st.date)) return ui.month;
        if (editing && st.date === tx.date) return tx.month;
        return budgetMonthOf(st.date, cycle());
      };
      const renderWallets = () => {
        const mo = stMonth();
        const dh = el.querySelector('#date-hint');
        if (dh) dh.textContent = isISODate(st.date) ? `Counts toward the ${budgetLabel(mo)} (${periodText(mo, { short: true })})` : '';
        const cat = TX_TYPES[st.type].category;
        const list = walletsForMonth(S.wallets, mo).filter((w) => w.category === cat).sort((a, b) => a.createdAt.localeCompare(b.createdAt));
        if (!list.some((w) => w.id === st.walletId)) st.walletId = list.length === 1 && st.type !== 'transfer' ? list[0].id : null;
        if (!list.some((w) => w.id === st.toWalletId)) st.toWalletId = null;
        const h = HINTS[st.type];
        hint.textContent = typeof h === 'function' ? h() : h;
        if (!list.length) {
          area.innerHTML = `<span class="field-label">Wallet</span><div class="no-wallets">There are no ${CATEGORY_INFO[cat].label.toLowerCase()} wallets in ${esc(monthLabel(mo))} yet.
            <button type="button" class="btn btn-soft btn-sm btn-block" data-act="new-wallet">${icon('plus', 'icon-sm')}Create ${/^[aeiou]/i.test(CATEGORY_INFO[cat].single) ? 'an' : 'a'} ${CATEGORY_INFO[cat].single.toLowerCase()} wallet</button></div>`;
          return;
        }
        const picks = (name, selected, exclude) =>
          `<div class="pick-grid" role="radiogroup">${list
            .map((w) => {
              const s = walletStats(w, txForMonth(S.transactions, mo));
              const extra = cat === 'income' || cat === 'savings' ? '' : ` <small class="num">${esc(mShort(s.remaining))}</small>`;
              return `<label class="pick"><input type="radio" name="${name}" value="${w.id}" ${w.id === selected ? 'checked' : ''} ${w.id === exclude ? 'disabled' : ''}><span><i class="bg-${cat}"></i>${esc(w.name)}${extra}</span></label>`;
            })
            .join('')}</div>`;
        if (st.type === 'transfer') {
          area.innerHTML = `<span class="field-label">From wallet</span>${picks('walletId', st.walletId)}
            <span class="field-label" style="margin-top:14px">To wallet</span>${picks('toWalletId', st.toWalletId, st.walletId)}
            ${list.length < 2 ? `<p class="hint">You need two savings wallets in ${esc(monthLabel(mo))} to transfer. <button type="button" class="btn btn-ghost btn-sm" data-act="new-wallet">${icon('plus', 'icon-sm')}New wallet</button></p>` : ''}`;
        } else {
          area.innerHTML = `<span class="field-label">Wallet${mo !== ui.month ? ` · ${esc(budgetLabel(mo))}` : ''}</span>${picks('walletId', st.walletId)}`;
        }
      };
      renderWallets();

      form.addEventListener('change', (e) => {
        const t = e.target;
        if (t.name === 'type') { st.type = t.value; renderWallets(); }
        else if (t.name === 'walletId') { st.walletId = t.value; if (st.type === 'transfer') { if (st.toWalletId === st.walletId) st.toWalletId = null; renderWallets(); } }
        else if (t.name === 'toWalletId') st.toWalletId = t.value;
        else if (t.name === 'date') {
          const before = st.walletId ? walletById(st.walletId) : null;
          st.date = t.value;
          if (before && isISODate(st.date) && before.month !== stMonth()) {
            // keep the same wallet by name in the new budget month, if it exists
            const same = S.wallets.find((w) => w.month === stMonth() && w.category === before.category && w.name.toLowerCase() === before.name.toLowerCase());
            st.walletId = same?.id ?? null;
          }
          renderWallets();
        }
      });
      form.date.addEventListener('input', () => form.dispatchEvent(new Event('change')));

      el.addEventListener('click', async (e) => {
        const a = e.target.closest('[data-act]');
        if (!a) return;
        if (a.dataset.act === 'new-wallet') {
          const mo = stMonth();
          walletFormSheet({
            category: TX_TYPES[st.type].category,
            month: mo,
            onSaved: (w) => {
              if (st.type === 'transfer' && st.walletId) st.toWalletId = w.id;
              else st.walletId = w.id;
              renderWallets();
            },
          });
        }
        if (a.dataset.act === 'delete') {
          const ok = await confirmDialog({
            title: 'Delete transaction?',
            message: `${esc(TX_TYPES[tx.type].label)} of <b>${esc(m(tx.amount))}</b> on ${esc(formatDate(tx.date))}. Wallet balances and totals will be recalculated.`,
            confirmText: 'Delete',
            danger: true,
          });
          if (!ok) return;
          try {
            const copy = { ...tx };
            await store.deleteTransaction(tx.id);
            close();
            toast('Transaction deleted', {
              action: 'Undo',
              onAction: () => store.addTransaction(copy).then(() => toast('Transaction restored')).catch((err) => handleError(err)),
            });
          } catch (err) {
            handleError(err);
          }
        }
      });

      form.addEventListener('submit', async (e) => {
        e.preventDefault();
        const amount = parseAmount(form.amount.value);
        if (Number.isNaN(amount) || amount <= 0) return setFormError(form, 'Enter an amount greater than zero, e.g. 50 or 1,250.50');
        if (!isISODate(form.date.value)) return setFormError(form, 'Choose a valid date.');
        const data = {
          type: st.type,
          amount,
          date: form.date.value,
          walletId: st.walletId,
          toWalletId: st.type === 'transfer' ? st.toWalletId : null,
          note: form.note.value,
          month: stMonth(),
        };
        try {
          const saved = editing ? await store.updateTransaction(tx.id, data) : await store.addTransaction(data);
          close();
          const w = walletById(saved.walletId);
          toast(editing ? 'Transaction updated' : `${TX_TYPES[saved.type].short === 'Save' ? 'Saved' : TX_TYPES[saved.type].label} of ${m(saved.amount)} recorded${w ? ` · ${w.name}` : ''}`);
          if (saved.month !== ui.month && ui.filters.scope === 'month') {
            toast(`It was added to the ${budgetLabel(saved.month)}`, { type: 'info', action: 'View', onAction: () => setMonth(saved.month) });
          }
        } catch (err) {
          handleError(err, form);
        }
      });
    },
  });
}

function monthPickerSheet() {
  let year = Number(ui.month.slice(0, 4));
  const withData = new Set(monthsWithData(S.wallets, S.transactions));
  const cur = currentBudgetMonth(new Date(), cycle());
  const grid = () =>
    MONTH_SHORT.map((label, i) => {
      const key = `${year}-${String(i + 1).padStart(2, '0')}`;
      return `<button class="month-cell ${key === ui.month ? 'selected' : ''} ${key === cur ? 'current' : ''}" data-month="${key}" aria-label="${monthLabel(key)}${withData.has(key) ? ', has data' : ''}">${label}${withData.has(key) ? '<span class="has"></span>' : ''}</button>`;
    }).join('');
  openSheet({
    title: 'Choose budget month',
    body: `<div class="year-row"><button class="icon-btn" data-y="-1" aria-label="Previous year">${icon('chevronL')}</button><b id="py">${year}</b><button class="icon-btn" data-y="1" aria-label="Next year">${icon('chevron')}</button></div>
      <div class="month-grid" id="mg">${grid()}</div>
      <p class="hint" style="text-align:center;margin-top:12px">Each budget is named after the month it pays for${cycle().mode === 'salary' ? `: it starts on the previous month’s salary day (the ${budgetLabel(ui.month)} runs ${esc(periodText(ui.month, { short: true }))})` : ''}. A dot marks months with data.</p>`,
    footer: `<button class="btn btn-soft" data-today>${icon('calendar')}This month</button>`,
    onMount(el, close) {
      el.addEventListener('click', (e) => {
        const y = e.target.closest('[data-y]');
        if (y) {
          year += Number(y.dataset.y);
          el.querySelector('#py').textContent = year;
          el.querySelector('#mg').innerHTML = grid();
        }
        const mc = e.target.closest('[data-month]');
        if (mc) { setMonth(mc.dataset.month); close(); }
        if (e.target.closest('[data-today]')) { setMonth(cur); close(); }
      });
    },
  });
}

function explainSheet() {
  openSheet({
    title: 'How the numbers work',
    body: `
      <div class="report-rows" style="font-size:14px">
        <div class="rrow" style="display:block"><b>Actual remaining salary</b><br><span>Income − expenses − debt payments − bills paid − savings contributions (net of withdrawals). Only real, recorded transactions count.</span></div>
        <div class="rrow" style="display:block"><b>Expected end-of-month balance</b><br><span>Expected income − planned expenses − planned debt − planned bills − planned savings. It uses your budgets, not your spending. For each income wallet the larger of its expected amount and what was actually received is used.</span></div>
        <div class="rrow" style="display:block"><b>Total income / Total spent</b><br><span>Income and expense transactions recorded in the selected month.</span></div>
        <div class="rrow" style="display:block"><b>Total savings · all months</b><br><span>Every savings contribution minus every withdrawal, across all months, whatever month you are viewing. Transfers between savings wallets don’t count as new savings.</span></div>
        <div class="rrow" style="display:block"><b>Budget months &amp; salary cycle</b><br><span>A budget is named after the month you are budgeting for. Your salary on the 27th starts the next month’s budget: the December budget runs from November’s payday to December 26. If payday is a Friday or Saturday it moves to Thursday. Each transaction is counted in the budget month its date falls in.</span></div>
        <div class="rrow" style="display:block"><b>Monthly independence</b><br><span>Each month has its own wallets and budgets. A new month starts empty: past savings are never moved into it, and changing one month never changes another.</span></div>
        <div class="rrow" style="display:block"><b>Wallet balance</b><br><span>Remaining = budget − actual. It can go negative when you overspend; the card turns red.</span></div>
      </div>`,
  });
}

/* ---------------- Budget cycle & seasons ---------------- */

const WEEKEND_TEXT = { previous: 'moves to Thursday if it falls on Fri/Sat', next: 'moves to Sunday if it falls on Fri/Sat', none: 'never moved' };
function cycleSummary() {
  const c = cycle();
  if (c.mode === 'calendar') return 'Calendar months (1st to last day)';
  return `Salary on the ${ordinal(c.payday)} starts next month’s budget; ${WEEKEND_TEXT[c.weekend]}`;
}
const ordinal = (n) => `${n}${n % 10 === 1 && n !== 11 ? 'st' : n % 10 === 2 && n !== 12 ? 'nd' : n % 10 === 3 && n !== 13 ? 'rd' : 'th'}`;

function applySeason() {
  const root = document.documentElement;
  if (S.settings.seasonal) root.dataset.season = seasonFor(ui.month).id;
  else delete root.dataset.season;
}

function cycleSheet() {
  const c = cycle();
  const days = Array.from({ length: 22 }, (_, i) => i + 10);
  openSheet({
    title: 'Budget cycle',
    body: `
      <form id="cycle-form" novalidate>
        <div class="field"><span class="field-label">Budget months</span>
          <div class="pick-grid" role="radiogroup" aria-label="Budget months">
            <label class="pick"><input type="radio" name="mode" value="salary" ${c.mode === 'salary' ? 'checked' : ''}><span>Follow my salary day</span></label>
            <label class="pick"><input type="radio" name="mode" value="calendar" ${c.mode === 'calendar' ? 'checked' : ''}><span>Calendar months</span></label>
          </div>
        </div>
        <div id="salary-fields">
          <label class="field"><span class="field-label">Salary day</span>
            <select name="payday">${days.map((d) => `<option value="${d}" ${d === (c.mode === 'salary' ? c.payday : 27) ? 'selected' : ''}>${ordinal(d)} of each month</option>`).join('')}</select></label>
          <label class="field"><span class="field-label">If it falls on Friday or Saturday</span>
            <select name="weekend">
              <option value="previous" ${c.weekend === 'previous' || c.mode === 'calendar' ? 'selected' : ''}>Paid the Thursday before</option>
              <option value="next" ${c.weekend === 'next' ? 'selected' : ''}>Paid the Sunday after</option>
              <option value="none" ${c.weekend === 'none' && c.mode === 'salary' ? 'selected' : ''}>No change</option>
            </select></label>
        </div>
        <div class="field"><span class="field-label">Your next budgets</span><div class="card list-card" id="cycle-preview"></div></div>
        <p class="hint">Changing this affects new transactions. Existing ones stay where they are; if any fall into a different budget month you can move them from the dashboard.</p>
        <button type="submit" hidden></button>
      </form>`,
    footer: `<button type="button" class="btn btn-soft" data-close>Cancel</button><button type="submit" form="cycle-form" class="btn btn-primary">Save</button>`,
    onMount(el, close) {
      const form = el.querySelector('#cycle-form');
      const read = () => normalizeCycle(form.mode.value === 'calendar' ? { mode: 'calendar' } : { mode: 'salary', payday: Number(form.payday.value), weekend: form.weekend.value });
      const preview = () => {
        const cc = read();
        el.querySelector('#salary-fields').hidden = cc.mode === 'calendar';
        const start = currentBudgetMonth(new Date(), cc);
        el.querySelector('#cycle-preview').innerHTML = [0, 1, 2, 3]
          .map((i) => {
            const mo = addMonths(start, i);
            const adj = periodAdjustment(mo, cc);
            return `<div class="list-item"><span class="li-main"><span class="li-title" style="display:block">${esc(budgetLabel(mo))}${i === 0 ? ' <small class="section-sub">(now)</small>' : ''}</span><span class="li-sub" style="display:block">${esc(formatPeriod(budgetPeriod(mo, cc)))}${adj ? ' · moved for the weekend' : ''}</span></span></div>`;
          })
          .join('');
      };
      form.addEventListener('change', preview);
      preview();
      form.addEventListener('submit', async (e) => {
        e.preventDefault();
        const next = read();
        await store.updateSettings({ cycle: next });
        close();
        setMonth(currentBudgetMonth(new Date(), next));
        const n = store.misfiledTransactions().length;
        toast(n ? `Budget cycle saved. ${n} transaction${n === 1 ? '' : 's'} can be moved; see the dashboard` : 'Budget cycle saved', { duration: 3800 });
      });
    },
  });
}

async function reassignFlow() {
  const list = store.misfiledTransactions();
  if (!list.length) return toast('Every transaction is already in its budget month', { type: 'info' });
  const groups = new Map();
  for (const t of list) {
    const to = budgetMonthOf(t.date, cycle());
    const k = `${t.month}|${to}`;
    groups.set(k, (groups.get(k) || 0) + 1);
  }
  const lines = [...groups]
    .map(([k, n]) => {
      const [from, to] = k.split('|');
      return `<li>${n} from the <b>${esc(budgetLabel(from))}</b> to the <b>${esc(budgetLabel(to))}</b></li>`;
    })
    .join('');
  const ok = await confirmDialog({
    title: 'Move to salary-cycle months?',
    message: `These transactions are dated on or after a salary day, so under your budget cycle they belong to the following budget month:<ul class="steps">${lines}</ul>
      Each one moves to the wallet with the same name in that month; missing wallets are created with a 0 budget. Amounts, dates, budgets and total savings don’t change. Export a backup first if you want a copy of the current layout.`,
    confirmText: 'Move transactions',
  });
  if (!ok) return;
  try {
    const r = await store.reassignToCycle();
    toast(`Moved ${r.moved} transaction${r.moved === 1 ? '' : 's'}${r.walletsCreated ? `, created ${r.walletsCreated} wallet${r.walletsCreated === 1 ? ' (set its budget)' : 's (set their budgets)'}` : ''}`, { duration: 4200 });
  } catch (err) {
    handleError(err);
  }
}

/* ------------------------------------------------------------------ */
/* Backup                                                              */
/* ------------------------------------------------------------------ */

async function exportJSON() {
  const data = store.exportBackup();
  const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
  const stamp = new Date().toISOString().slice(0, 10);
  const r = await saveFile(blob, `ledger-backup-${stamp}.json`, { title: 'Ledger backup' });
  if (r === 'cancelled') return;
  await store.updateSettings({ lastBackupAt: new Date().toISOString() });
  toast(r === 'shared' ? 'Backup ready. Save it to Files or iCloud Drive' : 'Backup downloaded');
}

async function onImportFile(e) {
  const file = e.target.files?.[0];
  e.target.value = '';
  if (!file) return;
  let parsed;
  try {
    const text = await file.text();
    let obj;
    try { obj = JSON.parse(text); } catch { throw new ValidationError('This file isn’t valid JSON. Choose a backup exported from this app.'); }
    parsed = parseBackup(obj);
  } catch (err) {
    return handleError(err);
  }
  const months = monthsWithData(parsed.wallets, parsed.transactions);
  const ok = await confirmDialog({
    title: 'Restore this backup?',
    message: `The backup contains <b>${parsed.wallets.length} wallets</b> and <b>${parsed.transactions.length} transactions</b> across ${months.length} month${months.length === 1 ? '' : 's'}${
      parsed.skipped ? ` (${parsed.skipped} invalid record${parsed.skipped === 1 ? '' : 's'} will be skipped)` : ''
    }.<br><br>It will <b>replace all current data</b> on this device (${S.wallets.length} wallets, ${S.transactions.length} transactions).`,
    confirmText: 'Replace & restore',
    danger: true,
  });
  if (!ok) return;
  try {
    await store.restoreBackup(parsed);
    applyTheme();
    toast(`Restored ${parsed.transactions.length} transactions`);
  } catch (err) {
    handleError(err);
  }
}

async function clearAllData() {
  const ok = await confirmDialog({
    title: 'Clear all data?',
    message: `This permanently deletes <b>all ${S.wallets.length} wallets and ${S.transactions.length} transactions</b> in every month. This can’t be undone. Export a backup first if you might need it.`,
    confirmText: 'Delete everything',
    danger: true,
    requireText: 'DELETE',
  });
  if (!ok) return;
  await store.clearAll();
  toast('All data cleared');
}

/* ------------------------------------------------------------------ */
/* PDF                                                                 */
/* ------------------------------------------------------------------ */

async function exportPDF(btn, mode) {
  const label = btn.innerHTML;
  btn.disabled = true;
  btn.innerHTML = '<span class="spinner" style="width:18px;height:18px;border-width:2px"></span>Preparing…';
  try {
    const { buildMonthlyReport, reportFilename } = await import('./pdf.js');
    const blob = await buildMonthlyReport({ month: ui.month, wallets: S.wallets, transactions: S.transactions, settings: S.settings });
    const r = await saveFile(blob, reportFilename(ui.month), { preferShare: mode === 'share', title: `Budget report ${monthLabel(ui.month)}` });
    if (r !== 'cancelled') toast(r === 'shared' ? 'Report shared' : 'PDF report downloaded');
  } catch (err) {
    console.error(err);
    toast(err.message || 'Could not create the PDF', { type: 'error' });
  } finally {
    btn.disabled = false;
    btn.innerHTML = label;
  }
}

/* ------------------------------------------------------------------ */
/* Events                                                              */
/* ------------------------------------------------------------------ */

function handleError(err, form) {
  if (!(err instanceof ValidationError)) console.error(err);
  const msg = err instanceof ValidationError ? err.message : `Something went wrong: ${err?.message || err}`;
  if (form && form.isConnected) setFormError(form, msg);
  else toast(msg, { type: 'error', duration: 4500 });
}

function setMonth(key) {
  if (key === ui.month) return;
  ui.month = key;
  render({ keepScroll: false });
  window.scrollTo({ top: 0 });
}

function go(page) {
  if (!PAGES[page]) page = 'dashboard';
  if (location.hash !== `#${page}`) history.replaceState(null, '', `#${page}`);
  if (ui.page === page) { window.scrollTo({ top: 0, behavior: 'smooth' }); return; }
  ui.page = page;
  render({ keepScroll: false });
}

document.addEventListener('click', async (e) => {
  const tab = e.target.closest('.tab');
  if (tab) return go(tab.dataset.tab);
  const el = e.target.closest('[data-action]');
  if (!el || el.closest('.sheet-wrap')) return;
  const a = el.dataset.action;
  switch (a) {
    case 'month-prev': return setMonth(addMonths(ui.month, -1));
    case 'month-next': return setMonth(addMonths(ui.month, 1));
    case 'month-pick': return monthPickerSheet();
    case 'new-tx': return txFormSheet();
    case 'new-wallet': return walletFormSheet({ category: el.dataset.category || 'expense' });
    case 'wallet': return walletDetailSheet(el.dataset.id);
    case 'edit-tx': return txFormSheet({ tx: S.transactions.find((t) => t.id === el.dataset.id) });
    case 'explain': return explainSheet();
    case 'cycle': return cycleSheet();
    case 'reassign': return reassignFlow();
    case 'seasonal':
      await store.updateSettings({ seasonal: el.dataset.on === '1' });
      return toast(el.dataset.on === '1' ? 'Seasonal themes on' : 'Seasonal themes off');
    case 'copy-month': {
      const n = await store.copyMonth(el.dataset.from, ui.month);
      return toast(n ? `Copied ${n} wallet${n === 1 ? '' : 's'} from ${monthLabel(el.dataset.from)}. Transactions and money weren’t copied` : 'All of those wallets already exist this month', { type: n ? 'success' : 'info', duration: 3800 });
    }
    case 'starter': {
      const n = await store.addStarterWallets(ui.month);
      return toast(`${n} wallets added. Tap a wallet to set its budget`, { duration: 3800 });
    }
    case 'goto-backup':
      go('data');
      return setTimeout(() => document.getElementById('backup')?.scrollIntoView({ behavior: 'smooth' }), 50);
    case 'scope':
      ui.filters.scope = ui.filters.scope === 'month' ? 'all' : 'month';
      return render();
    case 'filter': return filterSheet(el.dataset.filter);
    case 'clear-filters':
      Object.assign(ui.filters, { type: '', category: '', wallet: '', q: '' });
      return render();
    case 'clear-search':
      ui.filters.q = '';
      return render();
    case 'pdf': return exportPDF(el, el.dataset.mode);
    case 'export-json': return exportJSON();
    case 'clear-all': return clearAllData();
    case 'theme':
      await store.updateSettings({ theme: el.dataset.theme });
      return applyTheme();
  }
});

let searchTimer;
view.addEventListener('input', (e) => {
  if (e.target.id !== 'tx-search') return;
  ui.filters.q = e.target.value;
  document.querySelector('.clear-search')?.toggleAttribute('hidden', !ui.filters.q);
  clearTimeout(searchTimer);
  searchTimer = setTimeout(renderTxResults, 120);
});

function filterSheet(kind) {
  const f = ui.filters;
  let options;
  let title;
  if (kind === 'type') {
    title = 'Transaction type';
    options = [['', 'All types'], ...TX_TYPE_KEYS.map((k) => [k, TX_TYPES[k].label])];
  } else if (kind === 'category') {
    title = 'Category';
    options = [['', 'All categories'], ...CATEGORIES.map((c) => [c, CATEGORY_INFO[c].label])];
  } else {
    title = 'Wallet';
    const src = f.scope === 'month' ? walletsForMonth(S.wallets, ui.month) : S.wallets;
    const seen = new Map();
    for (const w of src) {
      if (f.category && w.category !== f.category) continue;
      const key = `${w.category}|${w.name}`;
      if (!seen.has(key.toLowerCase())) seen.set(key.toLowerCase(), [key, `${w.name}`, w.category]);
    }
    options = [['', 'All wallets'], ...[...seen.values()].sort((a, b) => CATEGORIES.indexOf(a[2]) - CATEGORIES.indexOf(b[2]) || a[1].localeCompare(b[1]))];
  }
  const current = f[kind];
  openSheet({
    title,
    body: `<div class="card list-card">${options
      .map(
        ([v, label, cat]) => `<button class="list-item" data-v="${esc(v)}">
          ${cat ? `<span class="cat-badge bg-${cat}" style="width:26px;height:26px">${icon(CATEGORY_ICON[cat])}</span>` : ''}
          <span class="li-main"><span class="li-title" style="display:block;font-weight:${v === current ? 700 : 500}">${esc(label)}</span>${cat ? `<span class="li-sub" style="display:block">${CATEGORY_INFO[cat].label}</span>` : ''}</span>
          ${v === current ? `<span class="li-end" style="color:var(--accent)">${icon('check')}</span>` : ''}
        </button>`,
      )
      .join('')}${options.length === 1 ? '<p class="section-sub" style="padding:12px 0">No wallets to filter by.</p>' : ''}</div>`,
    onMount(el, close) {
      el.addEventListener('click', (e) => {
        const b = e.target.closest('[data-v]');
        if (!b) return;
        f[kind] = b.dataset.v;
        close();
        render();
      });
    },
  });
}

/* ------------------------------------------------------------------ */
/* Theme, routing, service worker                                      */
/* ------------------------------------------------------------------ */

const darkMQ = matchMedia('(prefers-color-scheme: dark)');
function applyTheme() {
  const t = S.settings.theme || 'system';
  try { localStorage.setItem('ledger:theme', t); } catch {}
  document.documentElement.dataset.theme = t === 'system' ? (darkMQ.matches ? 'dark' : 'light') : t;
}
darkMQ.addEventListener?.('change', applyTheme);

function daysAgo(d) {
  const days = Math.floor((Date.now() - d.getTime()) / 864e5);
  return days <= 0 ? 'today' : days === 1 ? 'yesterday' : `${days} days ago`;
}

window.addEventListener('hashchange', () => go(location.hash.slice(1)));

// Re-render when data changes (but not while a sheet is mid-animation of its own content)
store.subscribe(() => render());

// Swipe left/right on the app bar month switch to change month
(() => {
  const sw = document.querySelector('.month-switch');
  let x0 = null;
  sw.addEventListener('touchstart', (e) => (x0 = e.touches[0].clientX), { passive: true });
  sw.addEventListener('touchend', (e) => {
    if (x0 == null) return;
    const dx = e.changedTouches[0].clientX - x0;
    if (Math.abs(dx) > 50) setMonth(addMonths(ui.month, dx < 0 ? 1 : -1));
    x0 = null;
  });
})();

try {
  await store.load();
} catch (e) {
  console.error(e);
  storageWarning = `Could not read saved data: ${e.message}`;
}
applyTheme();
// Open on the budget month we are in now (after the 27th → next month's budget)
ui.month = currentBudgetMonth(new Date(), cycle());
ui.page = PAGES[location.hash.slice(1)] ? location.hash.slice(1) : 'dashboard';
render({ keepScroll: false });

// Ask the browser to keep our storage (prevents eviction under storage pressure).
navigator.storage?.persist?.().catch(() => {});

// When a new month begins while the app stays open, follow it if the user was on the current month.
let lastCurrent = currentBudgetMonth(new Date(), cycle());
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState !== 'visible') return;
  const now = currentBudgetMonth(new Date(), cycle());
  if (now !== lastCurrent) {
    if (ui.month === lastCurrent) setMonth(now);
    lastCurrent = now;
  }
});

if ('serviceWorker' in navigator && location.protocol !== 'file:') {
  (async () => {
    try {
      const hadController = !!navigator.serviceWorker.controller;
      const reg = await navigator.serviceWorker.register('./sw.js');
      const notify = (w) =>
        toast('A new version is available', { type: 'info', action: 'Update', onAction: () => w.postMessage('skip-waiting') });
      if (reg.waiting && hadController) notify(reg.waiting);
      reg.addEventListener('updatefound', () => {
        const w = reg.installing;
        w?.addEventListener('statechange', () => {
          if (w.state === 'installed' && navigator.serviceWorker.controller) notify(w);
        });
      });
      // Reload once when an update takes over (not on the very first install).
      let reloaded = false;
      navigator.serviceWorker.addEventListener('controllerchange', () => {
        if (!hadController || reloaded) return;
        reloaded = true;
        location.reload();
      });
      // Check for updates when the app comes back to the foreground.
      document.addEventListener('visibilitychange', () => document.visibilityState === 'visible' && reg.update().catch(() => {}));
    } catch (e) {
      console.warn('Service worker registration failed', e);
    }
  })();
}

// Expose for debugging / tests
window.__ledger = { store, ui, setMonth, go };

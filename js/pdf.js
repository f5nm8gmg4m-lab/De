/**
 * pdf.js — builds the monthly PDF report with jsPDF + AutoTable (bundled in
 * /vendor and cached by the service worker, so it works offline). The
 * libraries are loaded lazily the first time a report is made.
 */
import {
  CATEGORIES,
  CATEGORY_INFO,
  TX_TYPES,
  formatDate,
  formatMoney,
  monthSummary,
  cumulativeSavings,
  walletsForMonth,
  txForMonth,
  walletStats,
  budgetLabel,
  budgetPeriod,
  formatPeriod,
} from './calc.js';
import { seasonFor } from './seasons.js';

let loading = null;
function loadScript(src) {
  return new Promise((resolve, reject) => {
    const s = document.createElement('script');
    s.src = src;
    s.onload = resolve;
    s.onerror = () => reject(new Error(`Could not load ${src}. Open the app once while online.`));
    document.head.appendChild(s);
  });
}
export function loadPdfLib() {
  if (window.jspdf?.jsPDF?.API?.autoTable) return Promise.resolve(window.jspdf.jsPDF);
  if (!loading) {
    loading = loadScript(new URL('../vendor/jspdf.umd.min.js', import.meta.url).href)
      .then(() => loadScript(new URL('../vendor/jspdf.plugin.autotable.min.js', import.meta.url).href))
      .then(() => {
        const { jsPDF } = window.jspdf;
        if (!jsPDF.API.autoTable && window.jspdf_autotable?.applyPlugin) window.jspdf_autotable.applyPlugin(jsPDF);
        return jsPDF;
      })
      .catch((e) => {
        loading = null;
        throw e;
      });
  }
  return loading;
}

const C = {
  green: [31, 58, 46],
  green2: [44, 82, 65],
  cream: [243, 237, 223],
  paper: [251, 248, 241],
  line: [227, 218, 198],
  ink: [29, 42, 35],
  muted: [122, 124, 112],
  orange: [200, 105, 45],
  bad: [179, 65, 46],
  good: [46, 125, 82],
  cat: { expense: [208, 106, 42], debt: [122, 79, 160], bill: [184, 144, 30], income: [46, 125, 82], savings: [47, 111, 174] },
};

/** Build the report and return a Blob. */
export async function buildMonthlyReport({ month, wallets, transactions, settings }) {
  const jsPDF = await loadPdfLib();
  const money = (v, o = {}) => formatMoney(v, { currency: settings.currency, ...o });
  const s = monthSummary(month, wallets, transactions);
  const totalSavings = cumulativeSavings(transactions);
  const mw = walletsForMonth(wallets, month);
  const mt = txForMonth(transactions, month).sort((a, b) => a.date.localeCompare(b.date) || a.createdAt.localeCompare(b.createdAt));
  const byId = new Map(wallets.map((w) => [w.id, w]));

  const doc = new jsPDF({ unit: 'mm', format: 'a4', compress: true });
  doc.setProperties({ title: `${budgetLabel(month)} report`, subject: 'Monthly budget report', creator: 'Ledger' });
  const W = doc.internal.pageSize.getWidth();
  const M = 14;

  // ---- Header band
  doc.setFillColor(...C.green);
  doc.rect(0, 0, W, 38, 'F');
  // Accent stripe follows the budget month's season (December → Christmas red)
  doc.setFillColor(...(settings.seasonal !== false ? seasonFor(month).pdfAccent : C.orange));
  doc.rect(0, 38, W, 1.4, 'F');
  doc.setTextColor(...C.cream);
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(9);
  doc.text('MONTHLY BUDGET REPORT', M, 14, { charSpace: 0.6 });
  doc.setFont('times', 'bold');
  doc.setFontSize(26);
  doc.text(budgetLabel(month), M, 25);
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(9.5);
  doc.text(`Period: ${formatPeriod(budgetPeriod(month, settings.cycle))}`, M, 32);
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(9);
  const now = new Date();
  const gen = `Generated ${formatDate(`${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`, { weekday: false })}`;
  doc.text(gen, W - M, 14, { align: 'right' });
  doc.text(`Currency: ${settings.currency}`, W - M, 20, { align: 'right' });
  doc.text(`${s.txCount} transactions · ${s.walletCount} wallets`, W - M, 26, { align: 'right' });

  // ---- KPI boxes (2 rows × 4)
  const kpis = [
    ['Total income', s.income, C.cat.income],
    ['Actual expenses', s.expense, C.cat.expense],
    ['Debt payments', s.debt, C.cat.debt],
    ['Bills paid', s.bill, C.cat.bill],
    ['Savings (net)', s.netSavings, C.cat.savings, s.savingsOut ? `${money(s.savingsIn)} in · ${money(s.savingsOut)} out` : null],
    ['Remaining salary', s.actualRemaining, C.green, 'Income minus all money out'],
    ['Expected month end', s.expectedBalance, C.orange, 'Based on budgets'],
    ['Savings, all months', totalSavings, C.cat.savings, 'Accumulated to date'],
  ];
  const gap = 3;
  const bw = (W - 2 * M - 3 * gap) / 4;
  const bh = 22;
  let y = 46;
  kpis.forEach(([label, value, color, note], i) => {
    const x = M + (i % 4) * (bw + gap);
    const yy = y + Math.floor(i / 4) * (bh + gap);
    doc.setFillColor(...C.paper);
    doc.setDrawColor(...C.line);
    doc.roundedRect(x, yy, bw, bh, 2.5, 2.5, 'FD');
    doc.setFillColor(...color);
    doc.roundedRect(x, yy, 1.6, bh, 0.8, 0.8, 'F');
    doc.setTextColor(...C.muted);
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(7.2);
    doc.text(label.toUpperCase(), x + 4.5, yy + 6, { charSpace: 0.15 });
    doc.setTextColor(...(value < 0 ? C.bad : C.ink));
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(11.5);
    doc.text(money(value), x + 4.5, yy + 13.5, { maxWidth: bw - 6 });
    if (note) {
      doc.setFont('helvetica', 'normal');
      doc.setFontSize(6.5);
      doc.setTextColor(...C.muted);
      doc.text(note, x + 4.5, yy + 18.5, { maxWidth: bw - 6 });
    }
  });
  y += 2 * bh + gap + 10;

  // ---- Section helper
  const section = (title, sub) => {
    doc.setTextColor(...C.ink);
    doc.setFont('times', 'bold');
    doc.setFontSize(15);
    doc.text(title, M, y);
    if (sub) {
      doc.setFont('helvetica', 'normal');
      doc.setFontSize(8.5);
      doc.setTextColor(...C.muted);
      doc.text(sub, W - M, y, { align: 'right' });
    }
    y += 3;
  };

  const baseTable = {
    margin: { left: M, right: M, top: 18, bottom: 16 },
    theme: 'plain',
    styles: { font: 'helvetica', fontSize: 8.6, textColor: C.ink, cellPadding: { top: 2.2, bottom: 2.2, left: 2.5, right: 2.5 }, lineColor: C.line, overflow: 'linebreak' },
    headStyles: { fillColor: C.green, textColor: C.cream, fontStyle: 'bold', fontSize: 8 },
    alternateRowStyles: { fillColor: [248, 244, 235] },
    bodyStyles: { lineWidth: { bottom: 0.15 } },
  };

  // ---- Summary table (planned vs actual)
  section('Planned vs actual');
  const plannedRows = [
    ['Income', money(s.planned.income), money(s.income), money(s.income - s.planned.income, { sign: true })],
    ['Expenses', money(s.planned.expense), money(s.expense), money(s.planned.expense - s.expense, { sign: true })],
    ['Debt', money(s.planned.debt), money(s.debt), money(s.planned.debt - s.debt, { sign: true })],
    ['Bills', money(s.planned.bill), money(s.bill), money(s.planned.bill - s.bill, { sign: true })],
    ['Savings', money(s.planned.savings), money(s.netSavings), money(s.netSavings - s.planned.savings, { sign: true })],
  ];
  doc.autoTable({
    ...baseTable,
    startY: y,
    head: [['Category', 'Planned', 'Actual', 'Difference']],
    body: plannedRows,
    columnStyles: { 1: { halign: 'right' }, 2: { halign: 'right' }, 3: { halign: 'right' } },
    didParseCell: (d) => {
      if (d.section === 'head' && d.column.index > 0) d.cell.styles.halign = 'right';
      if (d.section === 'body' && d.column.index === 3 && String(d.cell.raw).startsWith('-')) d.cell.styles.textColor = C.bad;
    },
  });
  y = doc.lastAutoTable.finalY + 10;

  // ---- Wallets table
  section('Wallets', `${mw.length} wallet${mw.length === 1 ? '' : 's'}`);
  const walletRows = [];
  const catRowIdx = new Map();
  const rowCat = []; // category of every row, so only spending wallets turn red when negative
  for (const cat of CATEGORIES) {
    const list = mw.filter((w) => w.category === cat).sort((a, b) => a.name.localeCompare(b.name));
    if (!list.length) continue;
    const stats = list.map((w) => walletStats(w, mt, (settings.warnAt || 80) / 100));
    const tb = stats.reduce((a, x) => a + x.budget, 0);
    const tu = stats.reduce((a, x) => a + x.used, 0);
    catRowIdx.set(walletRows.length, cat);
    rowCat.push(cat);
    walletRows.push([CATEGORY_INFO[cat].label, money(tb), money(tu), money(tb - tu), tb > 0 ? `${Math.round((tu / tb) * 100)}%` : '—']);
    for (const st of stats) {
      rowCat.push(cat);
      walletRows.push([
        `   ${st.wallet.name}${st.state === 'over' ? '  (over budget)' : ''}`,
        money(st.budget),
        money(st.used),
        money(st.remaining),
        st.pct == null ? '—' : `${st.pct}%`,
      ]);
    }
  }
  if (walletRows.length) {
    doc.autoTable({
      ...baseTable,
      startY: y,
      head: [['Wallet', 'Budget', 'Actual', 'Remaining', 'Used']],
      body: walletRows,
      columnStyles: { 0: { cellWidth: 70 }, 1: { halign: 'right' }, 2: { halign: 'right' }, 3: { halign: 'right' }, 4: { halign: 'right', cellWidth: 18 } },
      didParseCell: (d) => {
        if (d.section === 'head' && d.column.index > 0) d.cell.styles.halign = 'right';
        if (d.section !== 'body') return;
        const cat = catRowIdx.get(d.row.index);
        if (cat) {
          d.cell.styles.fontStyle = 'bold';
          d.cell.styles.fillColor = [236, 229, 212];
          if (d.column.index === 0) d.cell.styles.textColor = C.cat[cat];
        } else if (d.column.index === 3 && String(d.cell.raw).startsWith('-') && CATEGORY_INFO[rowCat[d.row.index]]?.outflow) {
          d.cell.styles.textColor = C.bad;
          d.cell.styles.fontStyle = 'bold';
        }
      },
    });
    y = doc.lastAutoTable.finalY + 10;
  } else {
    doc.setFont('helvetica', 'italic');
    doc.setFontSize(9);
    doc.setTextColor(...C.muted);
    doc.text('No wallets were set up for this month.', M, y + 5);
    y += 14;
  }

  // ---- Transactions
  if (y > 250) { doc.addPage(); y = 22; }
  section('Transaction history', `${mt.length} transaction${mt.length === 1 ? '' : 's'}`);
  if (mt.length) {
    doc.autoTable({
      ...baseTable,
      startY: y,
      head: [['Date', 'Description', 'Wallet', 'Category', 'Type', 'Amount']],
      body: mt.map((t) => {
        const w = byId.get(t.walletId);
        const to = t.toWalletId ? byId.get(t.toWalletId) : null;
        const sign = t.type === 'income' || t.type === 'withdrawal' ? '+' : t.type === 'transfer' ? '' : '-';
        return [
          formatDate(t.date, { weekday: false }),
          t.note || TX_TYPES[t.type].label,
          to ? `${w?.name ?? '?'} > ${to.name}` : (w?.name ?? '—'),
          w ? CATEGORY_INFO[w.category].label : '—',
          TX_TYPES[t.type].label,
          `${sign}${money(t.amount)}`,
        ];
      }),
      columnStyles: { 0: { cellWidth: 22 }, 5: { halign: 'right', cellWidth: 30 } },
      didParseCell: (d) => {
        if (d.section === 'head' && d.column.index === 5) d.cell.styles.halign = 'right';
        if (d.section === 'body' && d.column.index === 5) {
          const raw = String(d.cell.raw);
          d.cell.styles.fontStyle = 'bold';
          if (raw.startsWith('+')) d.cell.styles.textColor = C.good;
        }
      },
    });
  } else {
    doc.setFont('helvetica', 'italic');
    doc.setFontSize(9);
    doc.setTextColor(...C.muted);
    doc.text('No transactions were recorded this month.', M, y + 5);
  }

  // ---- Footer on every page
  const pages = doc.getNumberOfPages();
  for (let p = 1; p <= pages; p++) {
    doc.setPage(p);
    const H = doc.internal.pageSize.getHeight();
    doc.setDrawColor(...C.line);
    doc.setLineWidth(0.2);
    doc.line(M, H - 11, W - M, H - 11);
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(7.5);
    doc.setTextColor(...C.muted);
    doc.text(`Ledger · ${budgetLabel(month)} report`, M, H - 6.5);
    doc.text(`Page ${p} of ${pages}`, W - M, H - 6.5, { align: 'right' });
  }

  return doc.output('blob');
}

export function reportFilename(month) {
  // Named after the budget month (e.g. December budget, even if it began in November)
  return `budget-report-${month}.pdf`;
}

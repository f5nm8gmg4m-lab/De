/**
 * charts.js — small dependency-free charts.
 *  - breakdownBars: horizontal bars, direct-labelled (name + value), one per row
 *  - trendChart:   grouped vertical bars (income vs spending vs saved) per month,
 *                  with legend, hover/tap tooltip and a table view.
 * Colours come from CSS custom properties so light/dark themes stay in sync.
 */
import { esc } from './ui.js';
import { MONTH_SHORT } from './calc.js';

/** rows: [{ label, value, color (css var), note }] — value in minor units. */
export function breakdownBars(rows, fmt) {
  const max = Math.max(1, ...rows.map((r) => r.value));
  return `<div class="bars">${rows
    .map(
      (r) => `<div class="bar-row">
        <span class="bl"><i style="background:${r.color}"></i>${esc(r.label)}</span>
        <span class="bv num">${esc(fmt(r.value))}${r.note ? ` <small class="section-sub">${esc(r.note)}</small>` : ''}</span>
        <span class="bt"><span style="width:${Math.max(r.value > 0 ? 1.5 : 0, (r.value / max) * 100)}%;background:${r.color}"></span></span>
      </div>`,
    )
    .join('')}</div>`;
}

const SERIES = [
  { key: 'income', label: 'Income', color: 'var(--c-income)' },
  { key: 'spending', label: 'Spending', color: 'var(--c-expense)' },
  { key: 'saved', label: 'Saved', color: 'var(--c-savings)' },
];

/** data: [{ month, income, spending, saved }] */
export function trendChart(data, fmt, fmtShort) {
  const W = 340;
  const H = 180;
  const padL = 44;
  const padB = 22;
  const padT = 8;
  const innerW = W - padL - 4;
  const innerH = H - padB - padT;
  const values = data.flatMap((d) => SERIES.map((s) => d[s.key]));
  const maxV = Math.max(1, ...values);
  const minV = Math.min(0, ...values);
  const nice = niceScale(minV, maxV);
  const y = (v) => padT + innerH - ((v - nice.min) / (nice.max - nice.min)) * innerH;
  const groupW = innerW / data.length;
  const barW = Math.min(12, (groupW - 10) / SERIES.length - 2);

  let grid = '';
  for (let v = nice.min; v <= nice.max + 1e-9; v += nice.step) {
    const yy = y(v).toFixed(1);
    grid += `<line x1="${padL}" x2="${W - 4}" y1="${yy}" y2="${yy}" stroke="var(--line)" stroke-width="1" ${v === 0 ? '' : 'stroke-dasharray="2 4"'}/>
      <text x="${padL - 6}" y="${yy}" dy="3.5" text-anchor="end" font-size="10" fill="var(--muted)">${esc(fmtShort(v))}</text>`;
  }
  let bars = '';
  let hits = '';
  data.forEach((d, i) => {
    const gx = padL + i * groupW;
    const total = SERIES.length * barW + (SERIES.length - 1) * 2;
    const x0 = gx + (groupW - total) / 2;
    SERIES.forEach((s, j) => {
      const v = d[s.key];
      const x = x0 + j * (barW + 2);
      const y0 = y(0);
      const y1 = y(v);
      const h = Math.abs(y1 - y0);
      if (h < 0.5) return;
      const top = Math.min(y0, y1);
      // rounded data-end, square at the baseline
      const r = Math.min(4, h, barW / 2);
      const path =
        v >= 0
          ? `M${x},${y0} V${top + r} Q${x},${top} ${x + r},${top} H${x + barW - r} Q${x + barW},${top} ${x + barW},${top + r} V${y0} Z`
          : `M${x},${y0} V${top + h - r} Q${x},${top + h} ${x + r},${top + h} H${x + barW - r} Q${x + barW},${top + h} ${x + barW},${top + h - r} V${y0} Z`;
      bars += `<path d="${path}" fill="${s.color}"/>`;
    });
    const [yy, mm] = d.month.split('-');
    bars += `<text x="${gx + groupW / 2}" y="${H - 6}" text-anchor="middle" font-size="10.5" fill="var(--muted)">${MONTH_SHORT[+mm - 1]}${mm === '01' ? ` ’${yy.slice(2)}` : ''}</text>`;
    hits += `<rect class="hit" data-i="${i}" x="${gx}" y="${padT}" width="${groupW}" height="${innerH + padB}" fill="transparent"/>`;
  });

  const id = `tc${Math.random().toString(36).slice(2, 8)}`;
  const legend = `<div class="chart-legend">${SERIES.map((s) => `<span><i style="background:${s.color}"></i>${s.label}</span>`).join('')}</div>`;
  const table = `<details class="table-toggle"><summary>Show as table</summary><table class="data-table num"><thead><tr><th>Month</th>${SERIES.map(
    (s) => `<th>${s.label}</th>`,
  ).join('')}</tr></thead><tbody>${data
    .map((d) => `<tr><td>${esc(labelOf(d.month))}</td>${SERIES.map((s) => `<td>${esc(fmt(d[s.key]))}</td>`).join('')}</tr>`)
    .join('')}</tbody></table></details>`;

  const html = `${legend}<div class="chart-wrap" id="${id}">
    <svg viewBox="0 0 ${W} ${H}" role="img" aria-label="Income, spending and savings for the last ${data.length} months">${grid}${bars}${hits}</svg>
    <div class="chart-tip" aria-hidden="true"></div></div>${table}`;

  const mount = (root) => {
    const wrap = root.querySelector(`#${id}`);
    if (!wrap) return;
    const tip = wrap.querySelector('.chart-tip');
    const svg = wrap.querySelector('svg');
    const show = (rect) => {
      const d = data[+rect.dataset.i];
      tip.innerHTML = `<b>${esc(labelOf(d.month))}</b>${SERIES.map((s) => `${s.label}: ${esc(fmt(d[s.key]))}`).join('<br>')}`;
      const box = svg.getBoundingClientRect();
      const scale = box.width / W;
      const cx = (+rect.getAttribute('x') + +rect.getAttribute('width') / 2) * scale;
      const clamped = Math.min(Math.max(cx, 80), box.width - 80);
      tip.style.left = `${clamped}px`;
      tip.style.top = `${padT * scale}px`;
      tip.classList.add('show');
    };
    wrap.querySelectorAll('.hit').forEach((r) => {
      r.addEventListener('pointerenter', () => show(r));
      r.addEventListener('click', () => show(r));
    });
    wrap.addEventListener('pointerleave', () => tip.classList.remove('show'));
  };
  return { html, mount };
}

function labelOf(m) {
  const [y, mm] = m.split('-');
  return `${MONTH_SHORT[+mm - 1]} ${y}`;
}

function niceScale(min, max, ticks = 4) {
  const range = max - min || 1;
  const rough = range / ticks;
  const mag = Math.pow(10, Math.floor(Math.log10(rough)));
  const norm = rough / mag;
  const step = (norm <= 1 ? 1 : norm <= 2 ? 2 : norm <= 2.5 ? 2.5 : norm <= 5 ? 5 : 10) * mag;
  return { min: Math.floor(min / step) * step, max: Math.ceil(max / step) * step || step, step };
}

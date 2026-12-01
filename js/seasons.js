/**
 * seasons.js — seasonal look, chosen by the BUDGET month (the month you are
 * budgeting for), never by the salary/payment month. The December budget
 * starts in late November but is always Christmas.
 *
 * Each season only changes decoration and a few accent colours (see the
 * [data-season] rules in styles.css and the PDF accent). Layout, numbers
 * and readability stay the same. Can be turned off in Settings.
 */

export const SEASONS = {
  christmas: { id: 'christmas', label: 'Christmas', emoji: '🎄', pdfAccent: [178, 58, 47] },
  winter: { id: 'winter', label: 'Winter', emoji: '❄️', pdfAccent: [63, 112, 140] },
  spring: { id: 'spring', label: 'Spring', emoji: '🌸', pdfAccent: [190, 95, 120] },
  summer: { id: 'summer', label: 'Summer', emoji: '☀️', pdfAccent: [214, 150, 40] },
  autumn: { id: 'autumn', label: 'Autumn', emoji: '🍂', pdfAccent: [200, 105, 45] },
};

/** Season for a budget month key 'YYYY-MM'. */
export function seasonFor(month) {
  const m = Number(String(month).slice(5, 7));
  if (m === 12) return SEASONS.christmas;
  if (m <= 2) return SEASONS.winter;
  if (m <= 5) return SEASONS.spring;
  if (m <= 8) return SEASONS.summer;
  return SEASONS.autumn;
}

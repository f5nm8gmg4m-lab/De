// Generates PNG icons and iPhone launch screens from icons/icon.svg.
// Run: node tools/make-icons.mjs   (uses Playwright's Chromium)
import { createRequire } from 'node:module';
const { chromium } = createRequire(import.meta.url)('playwright'); // works with a local or global install
import fs from 'node:fs';
import path from 'node:path';

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const svg = fs.readFileSync(path.join(ROOT, 'icons/icon.svg'), 'utf8');
const square = svg.replace(/rx="112"/, 'rx="0"'); // iOS masks the corners itself
const inner = svg.replace(/<rect width="512" height="512" rx="112" fill="url\(#g\)"\/>/, '');

const browser = await chromium.launch();
const page = await browser.newPage();

async function png(html, w, h, out) {
  await page.setViewportSize({ width: w, height: h });
  await page.setContent(`<html><body style="margin:0;background:transparent;width:${w}px;height:${h}px;overflow:hidden">${html}</body></html>`);
  await page.screenshot({ path: path.join(ROOT, out), omitBackground: true });
  console.log('wrote', out);
}
const sized = (s, size) => s.replace('<svg ', `<svg width="${size}" height="${size}" style="display:block" `);

await png(sized(svg, 192), 192, 192, 'icons/icon-192.png');
await png(sized(svg, 512), 512, 512, 'icons/icon-512.png');
await png(sized(square, 180), 180, 180, 'icons/apple-touch-icon.png');
// maskable: full-bleed background, artwork inside the 80% safe zone
await png(
  `<div style="width:512px;height:512px;background:linear-gradient(#2c5241,#1f3a2e);display:grid;place-items:center">${sized(inner, 410)}</div>`,
  512, 512, 'icons/maskable-512.png',
);

// Launch screens (portrait) for common iPhones: [width, height] in device pixels
const splashes = [[1320, 2868], [1206, 2622], [1290, 2796], [1179, 2556], [1284, 2778], [1170, 2532], [1125, 2436], [828, 1792], [750, 1334]];
for (const [w, h] of splashes) {
  const size = Math.round(w * 0.3);
  await png(
    `<div style="width:${w}px;height:${h}px;background:#1f3a2e;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:${Math.round(w * 0.05)}px;font-family:Georgia,serif;color:#f3eddf">
      ${sized(svg.replace('rx="112"', 'rx="120"'), size)}
      <div style="font-size:${Math.round(w * 0.075)}px;font-weight:600;letter-spacing:.02em">Ledger</div>
    </div>`,
    w, h, `icons/splash/splash-${w}x${h}.png`,
  );
}
await browser.close();

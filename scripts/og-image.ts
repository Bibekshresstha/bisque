/**
 * Renders public/og.png (1200x630), the demo's default share image, with the theme's own
 * fonts and the hero render of our procedural pots. Run after `npm run build` (which copies
 * the fonts to public/fonts) whenever the design changes: npx tsx scripts/og-image.ts
 */
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { chromium } from '@playwright/test';
import sharp from 'sharp';

const root = fileURLToPath(new URL('..', import.meta.url));
const font = (name: string) => `data:font/woff2;base64,${readFileSync(`${root}public/fonts/${name}`).toString('base64')}`;
// 1440x1800 is 4:5, the shape of the picture panel, so nothing is cropped.
const hero = await sharp(`${root}media/posters/hero.jpg`).resize(504, 630).jpeg({ quality: 88 }).toBuffer();

const html = `<!doctype html><html><head><style>
@font-face{font-family:Alegreya;src:url(${font('alegreya-latin-400-normal.woff2')})}
@font-face{font-family:Sans;src:url(${font('alegreya-sans-latin-400-normal.woff2')})}
@font-face{font-family:Sans;font-weight:500;src:url(${font('alegreya-sans-latin-500-normal.woff2')})}
html,body{margin:0;width:1200px;height:630px;background:#efeae1;color:#2a211c;font-family:Sans}
.wrap{display:grid;grid-template-columns:1fr 504px;height:630px}
.copy{padding:72px 64px 60px;display:flex;flex-direction:column;justify-content:space-between}
h1{font-family:Alegreya;font-weight:400;font-size:156px;line-height:.9;letter-spacing:-.015em;margin:0}
p{font-size:34px;line-height:1.25;margin:28px 0 0;max-width:15em;color:#2a211c}
.rule{width:72px;height:4px;background:#8e3b22;margin-bottom:36px}
.foot{font-size:23px;color:#5c4f45;display:flex;gap:28px}
.foot span+span{border-left:1px solid #cbbfae;padding-left:28px}
.plate{background:#e5ddd0}
img{width:504px;height:630px;object-fit:contain;display:block}
</style></head><body><div class="wrap"><div class="copy">
<div><div class="rule"></div><h1>Bisque</h1><p>A Shopify theme for studio potters, with the pots in real 3D.</p></div>
<div class="foot"><span>Demo store: Wedge &amp; Wheel</span><span>by Bibek Shrestha</span></div>
</div><div class="plate"><img src="data:image/jpeg;base64,${hero.toString('base64')}" alt=""></div></div></body></html>`;

const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 1200, height: 630 } });
await page.setContent(html, { waitUntil: 'load' });
await page.evaluate(() => document.fonts.ready);
const shot = await page.screenshot();
await sharp(shot).png({ palette: true, quality: 90, compressionLevel: 9 }).toFile(`${root}public/og.png`);
await browser.close();
console.log('public/og.png written');

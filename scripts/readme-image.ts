/**
 * docs/bisque.webp for the README: the home page on a desktop beside a product page on a
 * phone, side by side on the plate colour. Needs the runner: npm run dev, then
 * npx tsx scripts/readme-image.ts   (BASE=http://localhost:3125 by default)
 */
import { mkdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { chromium, devices } from '@playwright/test';
import sharp from 'sharp';

const root = fileURLToPath(new URL('..', import.meta.url));
const base = process.env.BASE ?? 'http://localhost:3125';
const H = 790;
const PAD = 40;
const GAP = 32;

const browser = await chromium.launch();
async function shot(path: string, options: Parameters<typeof browser.newContext>[0], width: number): Promise<Buffer> {
  const context = await browser.newContext({ ...options, deviceScaleFactor: 2 });
  const page = await context.newPage();
  await page.goto(base + path, { waitUntil: 'networkidle' });
  await page.evaluate(() => document.fonts.ready);
  const png = await page.screenshot();
  await context.close();
  return sharp(png).resize(width, H).toBuffer();
}

const desktopWidth = Math.round((H * 1366) / 900);
const desktop = await shot('/', { viewport: { width: 1366, height: 900 } }, desktopWidth);
const phoneWidth = Math.round((H * 390) / 844);
const phone = await shot('/products/tea-bowl', { ...devices['iPhone 13'], viewport: { width: 390, height: 844 } }, phoneWidth);
await browser.close();

mkdirSync(`${root}docs`, { recursive: true });
await sharp({ create: { width: PAD * 2 + desktopWidth + GAP + phoneWidth, height: PAD * 2 + H, channels: 3, background: '#e5ddd0' } })
  .composite([
    { input: desktop, left: PAD, top: PAD },
    { input: phone, left: PAD + desktopWidth + GAP, top: PAD },
  ])
  .webp({ quality: 80 })
  .toFile(`${root}docs/bisque.webp`);
console.log('docs/bisque.webp written');

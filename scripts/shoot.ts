/**
 * Screenshots for visual review: npx tsx scripts/shoot.ts <path> [<path>...]
 * Env: WIDTHS=390,1366  FULL=1 (full page)  OUT=.verify/shots  ACTION=<js to run before the shot>
 */
import { mkdirSync } from 'node:fs';
import { chromium } from '@playwright/test';

const base = process.env.BASE ?? 'http://localhost:3125';
const widths = (process.env.WIDTHS ?? '390,1366').split(',').map(Number);
const out = process.env.OUT ?? '.verify/shots';
mkdirSync(out, { recursive: true });
const browser = await chromium.launch();
const errors: string[] = [];
for (const path of process.argv.slice(2)) {
  for (const width of widths) {
    const page = await browser.newPage({ viewport: { width, height: width < 700 ? 844 : 900 }, deviceScaleFactor: 1 });
    page.on('console', (message) => {
      if (message.type() === 'error') errors.push(`${path} @${width}: ${message.text()}`);
    });
    page.on('pageerror', (error) => errors.push(`${path} @${width}: ${error.message}`));
    await page.goto(`${base}${path}`, { waitUntil: 'networkidle' });
    if (process.env.ACTION) {
      await page.evaluate(process.env.ACTION);
      await page.waitForTimeout(Number(process.env.WAIT ?? 600));
    }
    if (process.env.SCROLL) {
      // Walk the page so lazy images and in-view modules load before a full shot.
      await page.evaluate(async () => {
        for (let y = 0; y < document.body.scrollHeight; y += 500) {
          window.scrollTo(0, y);
          await new Promise((resolve) => setTimeout(resolve, 120));
        }
        window.scrollTo(0, 0);
      });
      await page.waitForTimeout(500);
    }
    const name = `${path.replace(/[^a-z0-9]+/gi, '_').replace(/^_|_$/g, '') || 'home'}-${width}${process.env.TAG ? `-${process.env.TAG}` : ''}.png`;
    await page.screenshot({ path: `${out}/${name}`, fullPage: Boolean(process.env.FULL) });
    console.log(`${out}/${name}`);
    await page.close();
  }
}
await browser.close();
if (errors.length) console.log(`CONSOLE ERRORS:\n${errors.join('\n')}`);

/** Renders a few URLs through the runner and prints status, size and any Liquid errors. */
import { writeFileSync } from 'node:fs';
import { loadStoreFromDisk, loadThemeFromDisk } from '../src/runner/disk';
import { Runner } from '../src/runner/runner';

const runner = new Runner({ bundle: loadThemeFromDisk(), store: loadStoreFromDisk(), site: 'http://localhost:3125' });
const urls = process.argv.slice(2).length ? process.argv.slice(2) : ['/'];
for (const path of urls) {
  const started = performance.now();
  const response = await runner.handle(new Request(`http://localhost:3125${path}`));
  const body = await response.text();
  const ms = (performance.now() - started).toFixed(0);
  const missing = [...new Set(body.match(/Translation missing: [\w.]+/g) ?? [])];
  console.log(`${response.status} ${path} ${body.length}B ${ms}ms${missing.length ? ` MISSING ${missing.join(', ')}` : ''}`);
  if (process.env.DUMP) writeFileSync(`.verify/${path.replace(/[^a-z0-9]+/gi, '_') || 'root'}.html`, body);
  if (response.status >= 500 || process.env.SHOW) console.log(body.slice(0, Number(process.env.SHOW ?? 600)));
}

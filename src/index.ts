/**
 * Vercel entry: Hono adapter around the runner. Static files (theme assets, fonts, the
 * theme zip, og.png) are served from public/ by Vercel's CDN; everything else is here.
 */
import { Hono } from 'hono';
import catalog from './generated/catalog.json' with { type: 'json' };
import content from './generated/content.json' with { type: 'json' };
import theme from './generated/theme.json' with { type: 'json' };
import type { Catalog } from './catalog/types.js';
import { Runner } from './runner/runner.js';
import { Store, type Content } from './runner/store.js';
import type { ThemeBundle } from './runner/theme.js';

const runner = new Runner({
  bundle: theme as ThemeBundle,
  store: new Store(catalog as unknown as Catalog, content as unknown as Content),
});

const app = new Hono();
app.all('*', (c) => runner.handle(c.req.raw));

export default app;

/**
 * Local server on port 3125 (run `npm run build` once first, for the photos and models): the same runner as production, plus what Vercel's CDN does
 * there (static files from public/, theme assets, gzip). Theme edits show up on reload.
 */
import { readFileSync, watch } from 'node:fs';
import { createSecureServer } from 'node:http2';
import { serve } from '@hono/node-server';
import { serveStatic } from '@hono/node-server/serve-static';
import { Hono } from 'hono';
import { compress } from 'hono/compress';
import { loadStoreFromDisk, loadThemeFromDisk, ROOT, THEME_DIR } from './runner/disk.js';
import { Runner } from './runner/runner.js';

const PORT = Number(process.env.PORT ?? 3125);
// DEV_HTTPS=key.pem,cert.pem serves https over HTTP/2, as Vercel does (for local Lighthouse runs that mirror
// production: over HTTP/1.1 Lighthouse models six connections per host and queues the stylesheets).
const tls = process.env.DEV_HTTPS?.split(',');
const origin = `${tls ? 'https' : 'http'}://localhost:${PORT}`;
const runner = new Runner({ bundle: loadThemeFromDisk(), store: loadStoreFromDisk(), site: origin });

let timer: NodeJS.Timeout | undefined;
watch(THEME_DIR, { recursive: true }, () => {
  clearTimeout(timer);
  timer = setTimeout(() => runner.reload(loadThemeFromDisk()), 60);
});

const app = new Hono();
app.use(compress());
const immutable = (_path: string, c: { header: (name: string, value: string) => void }) =>
  c.header('Cache-Control', 'public, max-age=31536000, immutable');
app.use('/cdn/assets/*', serveStatic({ root: THEME_DIR, rewriteRequestPath: (path) => path.replace(/^\/cdn/, ''), onFound: immutable }));
app.use('/fonts/*', serveStatic({ root: `${ROOT}public`, onFound: immutable }));
app.use('/bisque-theme.zip', serveStatic({ root: `${ROOT}public` }));
app.use('/cdn/images/*', serveStatic({ root: `${ROOT}public`, onFound: immutable }));
app.use('/cdn/models/*', serveStatic({ root: `${ROOT}public`, onFound: immutable }));
app.use('/vendor/*', serveStatic({ root: `${ROOT}public` }));
app.use('/og.png', serveStatic({ root: `${ROOT}public` }));
app.use('/favicon.svg', serveStatic({ root: `${ROOT}public` }));
app.all('*', (c) => runner.handle(c.req.raw));

const options = tls
  ? { createServer: createSecureServer, serverOptions: { key: readFileSync(tls[0]), cert: readFileSync(tls[1]), allowHTTP1: true } }
  : {};
serve({ fetch: app.fetch, port: PORT, ...options }, () => console.log(`Bisque demo on ${origin}`));

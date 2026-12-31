/** Reads the studio's data files from the repo (Node only: dev server, tests and scripts). */
import { createHash } from 'node:crypto';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { buildCatalog, type CatalogFile, type FormsFile, type GlazesFile, type StudioData } from './studio.js';
import type { Catalog } from './types.js';

export function readStudioData(root: string): StudioData {
  const read = <T>(path: string): T => JSON.parse(readFileSync(join(root, path), 'utf8')) as T;
  const catalog = read<CatalogFile>('data/catalog.json');
  const forms = read<FormsFile>('data/forms.json');
  const glazes = read<GlazesFile>('data/glazes.json');
  return { catalog, forms: forms.forms, wheel: forms.wheel, glazes: glazes.glazes, clays: glazes.clays };
}

/**
 * A short content hash per photo, poster and model, keyed by file name. The demo serves these
 * files with a year-long immutable cache, so their URLs carry ?v=<hash> (as Shopify's CDN URLs
 * carry ?v=) and a re-rendered file gets a new URL instead of a stale copy.
 */
export function mediaVersions(root: string): Record<string, string> {
  const versions: Record<string, string> = {};
  for (const dir of ['media/photos', 'media/posters', 'media/models']) {
    const path = join(root, dir);
    if (!existsSync(path)) continue;
    for (const name of readdirSync(path).filter((file) => /\.(jpg|glb)$/.test(file) && !file.endsWith('.preview.jpg'))) {
      versions[name] = createHash('sha1').update(readFileSync(join(path, name))).digest('hex').slice(0, 10);
    }
  }
  return versions;
}

export function loadCatalog(root: string): Catalog {
  return buildCatalog({ ...readStudioData(root), versions: mediaVersions(root) });
}

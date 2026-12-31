/** Loads everything the runner needs straight from the repo (dev server and tests). */
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { loadCatalog } from '../catalog/load.js';
import { Store, type Content } from './store.js';
import { readThemeBundle } from './theme-disk.js';

export const ROOT = fileURLToPath(new URL('../../', import.meta.url));
export const THEME_DIR = `${ROOT}theme`;

function readJson<T>(path: string): T {
  return JSON.parse(readFileSync(`${ROOT}${path}`, 'utf8')) as T;
}

export function loadStoreFromDisk(): Store {
  return new Store(loadCatalog(ROOT), readJson<Content>('data/content.json'));
}

export function loadThemeFromDisk() {
  return readThemeBundle(THEME_DIR);
}

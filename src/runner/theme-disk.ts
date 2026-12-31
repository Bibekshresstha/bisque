/** Reads theme/ from disk into a ThemeBundle (dev server, tests and the build). */
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { contentHash, type ThemeBundle } from './theme.js';

const TEXT_DIRS = ['layout', 'sections', 'snippets', 'templates', 'config', 'locales', 'blocks'];

function walk(dir: string): string[] {
  let entries: string[];
  try {
    entries = readdirSync(dir);
  } catch {
    return [];
  }
  return entries.flatMap((entry) => {
    const path = join(dir, entry);
    return statSync(path).isDirectory() ? walk(path) : [path];
  });
}

export function readThemeBundle(themeDir: string): ThemeBundle {
  const files: Record<string, string> = {};
  const assets: Record<string, string> = {};
  for (const dir of TEXT_DIRS) {
    for (const path of walk(join(themeDir, dir))) {
      files[relative(themeDir, path).split('\\').join('/')] = readFileSync(path, 'utf8');
    }
  }
  for (const path of walk(join(themeDir, 'assets'))) {
    const name = relative(join(themeDir, 'assets'), path);
    const bytes = readFileSync(path);
    assets[name] = contentHash(bytes);
    if (name.endsWith('.svg')) files[`assets/${name}`] = bytes.toString('utf8');
  }
  return { files, assets };
}

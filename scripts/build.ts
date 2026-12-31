/**
 * Build for Vercel (and the typecheck step):
 *  1. catalog: the studio's data (data/*.json) as the Liquid-shaped catalog, plus content
 *  2. theme bundle: every text file of theme/ for the runner function
 *  3. static files for the CDN (public/): theme assets, the photos and posters as WebP
 *     at every srcset width, the product GLBs, model-viewer for 3D media, the theme zip
 * Nothing here needs the network or Blender: photos and models are committed in media/.
 * Flags: --data-only (steps 1–2 only).
 */
import { copyFileSync, cpSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { basename, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { zipSync } from 'fflate';
import sharp from 'sharp';
import { widthsFor } from '../src/catalog/images';
import { loadCatalog } from '../src/catalog/load';
import { readThemeBundle } from '../src/runner/theme-disk';

const root = fileURLToPath(new URL('..', import.meta.url));
const dataOnly = process.argv.includes('--data-only');
const generated = join(root, 'src/generated');
mkdirSync(generated, { recursive: true });

// 1. Catalog
const catalog = loadCatalog(root);
writeFileSync(join(generated, 'catalog.json'), JSON.stringify(catalog));
writeFileSync(join(generated, 'content.json'), readFileSync(join(root, 'data/content.json')));
console.log(`catalog: ${catalog.products.length} products, ${catalog.collections.length} collections, ${Object.keys(catalog.files).length} files`);

// 2. Theme bundle
const bundle = readThemeBundle(join(root, 'theme'));
writeFileSync(join(generated, 'theme.json'), JSON.stringify(bundle));
console.log(`theme: ${Object.keys(bundle.files).length} files, ${Object.keys(bundle.assets).length} assets`);

if (!dataOnly) {
  // 3a. Theme assets
  const assetsOut = join(root, 'public/cdn/assets');
  rmSync(assetsOut, { recursive: true, force: true });
  mkdirSync(assetsOut, { recursive: true });
  cpSync(join(root, 'theme/assets'), assetsOut, { recursive: true });

  // 3b. Photos and posters: WebP at each srcset width (kept between local builds)
  const imagesOut = join(root, 'public/cdn/images');
  mkdirSync(imagesOut, { recursive: true });
  const masters = ['media/photos', 'media/posters'].flatMap((dir) =>
    readdirSync(join(root, dir))
      .filter((name) => name.endsWith('.jpg') && !name.endsWith('.preview.jpg'))
      .map((name) => join(root, dir, name)),
  );
  let written = 0;
  await Promise.all(
    masters.map(async (master) => {
      const name = basename(master, '.jpg');
      const { width = 0 } = await sharp(master).metadata();
      for (const target of widthsFor(width)) {
        const out = join(imagesOut, `${name}-${target}.webp`);
        if (existsSync(out) && statSync(out).mtimeMs >= statSync(master).mtimeMs) continue;
        await sharp(master).resize({ width: target }).webp({ quality: 80, effort: 5 }).toFile(out);
        written++;
      }
    }),
  );
  const missing = [...catalog.products.flatMap((product) => product.images), ...Object.values(catalog.files)].filter(
    (image) => !existsSync(join(imagesOut, `${basename(image.src.split('?')[0], '.jpg')}-${image.width}.webp`)),
  );
  if (missing.length) throw new Error(`No master photo for: ${missing.map((image) => image.src).join(', ')} (run npm run renders)`);
  console.log(`images: ${masters.length} masters, ${written} WebP files written`);

  // 3c. Product 3D media and model-viewer (the runner's stand-in for Shopify.loadFeatures)
  const modelsOut = join(root, 'public/cdn/models');
  mkdirSync(modelsOut, { recursive: true });
  for (const name of readdirSync(join(root, 'media/models')).filter((file) => file.endsWith('.glb'))) {
    copyFileSync(join(root, 'media/models', name), join(modelsOut, name));
  }
  mkdirSync(join(root, 'public/vendor'), { recursive: true });
  copyFileSync(join(root, 'node_modules/@google/model-viewer/dist/model-viewer.min.js'), join(root, 'public/vendor/model-viewer.min.js'));

  // 3d. The demo's self-hosted fonts (Shopify serves font_picker fonts from its own CDN)
  mkdirSync(join(root, 'public/fonts'), { recursive: true });
  for (const family of ['alegreya', 'alegreya-sans']) {
    const dir = join(root, 'node_modules/@fontsource', family, 'files');
    for (const name of readdirSync(dir).filter((file) => /^[a-z-]+-latin-(400|500|700)-(normal|italic)\.woff2$/.test(file))) {
      copyFileSync(join(dir, name), join(root, 'public/fonts', name));
    }
  }

  // 3e. Theme zip (folders at the root, as Shopify's theme upload expects)
  const files: Record<string, Uint8Array> = {};
  const walk = (dir: string) => {
    for (const entry of readdirSync(dir)) {
      const path = join(dir, entry);
      if (statSync(path).isDirectory()) walk(path);
      else if (!entry.startsWith('.') && !entry.endsWith('.helper.json')) files[relative(join(root, 'theme'), path).split('\\').join('/')] = readFileSync(path);
    }
  };
  walk(join(root, 'theme'));
  const zip = zipSync(files, { level: 9, mtime: new Date('2026-12-31T00:00:00Z') });
  writeFileSync(join(root, 'public/bisque-theme.zip'), zip);
  console.log(`zip: ${Object.keys(files).length} files, ${(zip.length / 1024).toFixed(0)} KB`);
}

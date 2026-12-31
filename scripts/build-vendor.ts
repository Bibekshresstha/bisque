/**
 * The three.js vendor asset: only the parts the three home scenes use, bundled into one
 * minified ES module at theme/assets/vendor-three.js. The theme reaches it through the
 * import map entry `three`, and only by dynamic import once a scene is near the screen.
 *
 * Shopify's rule allows minified files for ES6 and third-party libraries only, so this is
 * the one minified asset; the scene code (bisque-scenes.js, scene-*.js) ships readable.
 * Run after a three.js upgrade: npm run build:vendor.
 */
import { readFileSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';

const root = fileURLToPath(new URL('..', import.meta.url));
const out = join(root, 'theme/assets/vendor-three.js');
const version = (JSON.parse(readFileSync(join(root, 'node_modules/three/package.json'), 'utf8')) as { version: string }).version;

/** Every name the scene modules read from `three` (THREE.Name in the files below), found by
    reading them, so the bundle can never miss a part the scenes use. */
const SCENE_FILES = ['bisque-scenes.js', 'bisque-forms.js', 'scene-wheel.js', 'scene-glaze.js', 'scene-kiln.js'];
const ADDONS = new Set(['RoomEnvironment']);
export const THREE_EXPORTS = [
  ...new Set(SCENE_FILES.flatMap((file) => [...readFileSync(join(root, 'theme/assets', file), 'utf8').matchAll(/THREE\.([A-Z][A-Za-z0-9]*)/g)].map((match) => match[1]))),
]
  .filter((name) => !ADDONS.has(name))
  .sort();

const entry = [
  `export { ${THREE_EXPORTS.join(', ')} } from 'three';`,
  `export { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';`,
].join('\n');

await build({
  stdin: { contents: entry, resolveDir: root, loader: 'js', sourcefile: 'vendor-three-entry.js' },
  bundle: true,
  format: 'esm',
  platform: 'browser',
  target: ['es2022'],
  minify: true,
  legalComments: 'none',
  banner: { js: `/* three.js r${version.split('.')[1]} (${version}), MIT licence, https://threejs.org. A subset bundled for the Bisque theme by scripts/build-vendor.ts. */` },
  outfile: out,
  logLevel: 'warning',
});

const size = statSync(out).size;
writeFileSync(out, readFileSync(out, 'utf8').trimEnd() + '\n');
console.log(`vendor-three.js: ${(size / 1024).toFixed(1)} KB (three ${version}, ${THREE_EXPORTS.length + 1} exports)`);

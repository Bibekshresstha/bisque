/**
 * Renders the shop's photography from our own procedural pots (no stock, no AI images):
 *   media/photos/<handle>--<glaze>.jpg    one product photo per glaze, 1440x1800 (4:5)
 *   media/photos/intro-to-the-wheel.jpg   the class photo (a cylinder half-pulled on the wheel)
 *   media/posters/*.jpg                   section posters: hero, throwing stages, kiln trio, shelf
 * Blender (Cycles) renders transparent PNGs with a shadow catcher; this script flattens
 * them onto the theme's plate colour, so every picture pads to the same tone.
 *
 *   npm run renders                      everything (about 10 minutes on an M-series Mac)
 *   npm run renders -- photos            product photos only
 *   npm run renders -- posters           posters only
 *   npm run renders -- everyday-mug      one product
 *   npm run renders -- --preview         quarter size, low samples, for framing checks
 */
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import sharp from 'sharp';
import { handleize, photoNames, PHOTO } from '../src/catalog/studio';
import { readStudioData } from './studio-data';

const BLENDER = process.env.BLENDER ?? '/opt/homebrew/bin/blender';
/** The theme's image plate colour (settings_schema "plate" default). */
export const PLATE = '#e5ddd0';

const root = fileURLToPath(new URL('..', import.meta.url));
const cache = join(root, 'media/.cache');
const renderGlb = (name: string) => join(cache, 'render', `${name}.glb`);
const png = join(cache, 'png');
const photosDir = join(root, 'media/photos');
const postersDir = join(root, 'media/posters');
for (const dir of [png, photosDir, postersDir]) mkdirSync(dir, { recursive: true });

const args = process.argv.slice(2);
const preview = args.includes('--preview');
const filters = args.filter((arg) => !arg.startsWith('-'));
const want = (group: string, handle?: string) =>
  filters.length === 0 || filters.includes(group) || (handle !== undefined && filters.includes(handle));

type Spec = { glb: string; location?: [number, number, number]; rotation?: number; scale?: number; material?: Record<string, unknown> };
type Job = {
  out: string;
  final: string;
  width: number;
  height: number;
  samples?: number;
  objects: Spec[];
  props?: string[];
  frameProps?: boolean;
  camera?: Record<string, number>;
  plate?: string;
};

const studio = readStudioData(root);
const { catalog, clays, glazes } = studio;
const jobs: Job[] = [];

/** Camera per kind of pot: plates and bowls are seen from higher up so the well shows. */
function cameraFor(type: string): Record<string, number> {
  if (type === 'Plate') return { elevation: 34, lens: 85, fill: 0.8 };
  if (type === 'Bowl') return { elevation: 24, lens: 85, fill: 0.78 };
  return { elevation: 12, lens: 85, fill: 0.72 };
}

function job(name: string, dir: string, size: { width: number; height: number }, rest: Omit<Job, 'out' | 'final' | 'width' | 'height'>): Job {
  return { out: join(png, `${name}.png`), final: join(dir, `${name}.jpg`), ...size, samples: 160, ...rest };
}

// Product photos: each glaze of each product, the handle turned to the right.
for (const product of catalog.products) {
  if (!product.form || !want('photos', product.handle)) continue;
  for (const photo of photoNames(product)) {
    const glaze = handleize(photo.glaze ?? '');
    jobs.push(
      job(photo.name, photosDir, PHOTO, {
        objects: [{ glb: renderGlb(`${product.handle}--${glaze}`), rotation: 68 }],
        camera: cameraFor(product.type),
      }),
    );
  }
}

const bisqueMaterial = (clay: string) => ({ color: clays[clay].bisque, roughness: 0.95 });
const rawMaterial = (clay: string) => ({ color: clays[clay].raw, roughness: 0.62, coat: 0.25, coatRoughness: 0.45 });

if (want('posters') || want('photos', 'intro-to-the-wheel')) {
  // The class photo: a cylinder half-pulled on the wheel head, still wet.
  jobs.push(
    job('intro-to-the-wheel', photosDir, PHOTO, {
      objects: [{ glb: renderGlb('wheel--pull'), material: rawMaterial('buff-stoneware') }],
      props: ['wheel'],
      frameProps: true,
      camera: { elevation: 26, lens: 70, fill: 0.88, centreY: 0.5 },
    }),
  );
}

if (want('posters')) {
  const poster = { width: 1440, height: 1800 };
  // Hero: the studio line, grouped on the plate.
  jobs.push(
    job('hero', postersDir, poster, {
      objects: [
        { glb: renderGlb('moon-jar-no-7--ash'), location: [0.09, 0.16, 0], rotation: 40 },
        { glb: renderGlb('tall-shoulder-vase--celadon'), location: [-0.1, 0.05, 0], rotation: 10 },
        { glb: renderGlb('tea-bowl--tenmoku'), location: [0.1, -0.08, 0], rotation: 0 },
        { glb: renderGlb('everyday-mug--speckled-white'), location: [-0.07, -0.16, 0], rotation: 75 },
      ],
      camera: { elevation: 16, lens: 70, fill: 0.8, centreY: 0.52 },
    }),
  );
  // Throwing stages, for the wheel section when it runs without WebGL or motion.
  for (const stage of studio.wheel.stages) {
    jobs.push(
      job(`wheel-${stage.id}`, postersDir, { width: 960, height: 1200 }, {
        objects: [{ glb: renderGlb(`wheel--${stage.id}`), material: rawMaterial('buff-stoneware') }],
        props: ['wheel'],
        frameProps: true,
        camera: { elevation: 24, lens: 70, fill: 0.92, centreY: 0.5 },
      }),
    );
  }
  // Kiln: the same vase raw (leather-hard), bisque-fired and glaze-fired.
  const kilnPot = 'wheel-vase';
  const kilnGlaze = glazes.find((glaze) => glaze.handle === 'celadon')?.handle ?? 'celadon';
  jobs.push(
    job('kiln-raw', postersDir, { width: 960, height: 1200 }, { objects: [{ glb: renderGlb(`${kilnPot}--${kilnGlaze}`), rotation: 68, material: rawMaterial('buff-stoneware') }], camera: cameraFor('Vase') }),
    job('kiln-bisque', postersDir, { width: 960, height: 1200 }, { objects: [{ glb: renderGlb(`${kilnPot}--${kilnGlaze}`), rotation: 68, material: bisqueMaterial('buff-stoneware') }], camera: cameraFor('Vase') }),
    job('kiln-glazed', postersDir, { width: 960, height: 1200 }, { objects: [{ glb: renderGlb(`${kilnPot}--${kilnGlaze}`), rotation: 68 }], camera: cameraFor('Vase') }),
  );
  // On your shelf: pots in a row on an oak shelf, for the AR section.
  jobs.push(
    job('shelf', postersDir, { width: 1800, height: 1200 }, {
      objects: [
        { glb: renderGlb('ribbed-bottle-no-3--tenmoku'), location: [-0.32, 0, 0], rotation: 0 },
        { glb: renderGlb('bud-vase--celadon'), location: [-0.17, 0.02, 0], rotation: 0 },
        { glb: renderGlb('lidded-jar--ash'), location: [-0.03, 0, 0], rotation: 30 },
        { glb: renderGlb('wheel-vase--iron-red'), location: [0.14, 0.01, 0], rotation: 0 },
        { glb: renderGlb('cylinder-planter--ash'), location: [0.32, 0, 0], rotation: 0 },
      ],
      props: ['shelf'],
      camera: { elevation: 9, lens: 85, fill: 0.9 },
    }),
  );
}

if (jobs.length === 0) {
  console.log('Nothing to render for', filters.join(' '));
  process.exit(0);
}
for (const entry of jobs) {
  for (const spec of entry.objects) if (!existsSync(spec.glb)) throw new Error(`Missing ${spec.glb}: run npm run models first`);
  if (preview) {
    entry.width = Math.round(entry.width / 4);
    entry.height = Math.round(entry.height / 4);
    entry.samples = 24;
  }
}

const jobsFile = join(cache, 'jobs.json');
writeFileSync(jobsFile, JSON.stringify(jobs, null, 2));
const started = Date.now();
execFileSync(BLENDER, ['-b', '--factory-startup', '--python-exit-code', '1', '--python', join(root, 'scripts/blender/render.py'), '--', jobsFile], {
  stdio: ['ignore', 'inherit', 'inherit'],
});
console.log(`blender: ${jobs.length} renders in ${((Date.now() - started) / 1000).toFixed(0)} s`);

for (const entry of jobs) {
  const final = preview ? entry.final.replace(/\.jpg$/, '.preview.jpg') : entry.final;
  await sharp(entry.out).flatten({ background: entry.plate ?? PLATE }).jpeg({ quality: 88, mozjpeg: true, chromaSubsampling: '4:4:4' }).toFile(final);
  rmSync(entry.out);
}
console.log(`renders: ${jobs.length} pictures written`);


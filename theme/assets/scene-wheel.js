/* Throwing on the wheel. The clay's lathe profile follows the five steps beside the plate:
   a wedged ball, centred, opened, pulled into a cylinder, shaped into the section's pot. Each
   stage is a profile loop (base centre, up the outside, over the rim, down the inside); the
   loops are resampled to the same point count and blended by how far the visitor has read,
   so scrolling back reverses it. The page scrolls normally: nothing is pinned or hijacked. */
import { clayFor, clayMaterial, colour, formFrom, readingProgress } from '@theme/scenes';

/** The keyframes from data/forms.json (wheel.stages); a unit test keeps the two in step. */
export const WHEEL_STAGES = [
  { id: 'wedge', outer: [[0, 0], [5.6, 0], [6.3, 1.2], [6.5, 3.5], [5.8, 6.4], [3.8, 8.6], [0, 9.6]], inner: [], wobble: 0.9 },
  { id: 'centre', outer: [[0, 0], [5, 0], [5.3, 1], [5.2, 4], [4.5, 7.5], [2.5, 10], [0, 10.7]], inner: [], wobble: 0 },
  { id: 'open', outer: [[0, 0], [5.4, 0], [5.6, 1], [5.6, 4.5], [5.3, 6.8], [4.7, 7.4]], inner: [[3.4, 6.7], [3, 3.5], [2.6, 1.9], [0, 1.7]], wobble: 0 },
  { id: 'pull', outer: [[0, 0], [5.2, 0], [5, 1.5], [4.8, 10], [4.6, 16], [4.5, 18]], inner: [[3.7, 17.7], [3.9, 10], [4, 2.2], [0, 1.6]], wobble: 0 },
  { id: 'shape', form: 'wheel-vase', wobble: 0 },
];

const POINTS = 120;
const SEGMENTS = 72;
const SCALE = 0.01; // profiles are in cm, the scene in metres
const SPIN = 2.4; // radians a second: slow enough for the specks to read as turning

export function createScene({ THREE, forms, stage, data, section, host }) {
  const final = formFrom(data);
  const clay = clayFor(final);
  // One stage per step block, in the order the merchant set them (a step names its stage).
  const steps = [...section.querySelectorAll('[data-step]')].filter((step) => WHEEL_STAGES.some((entry) => entry.id === step.dataset.stage));
  const picked = steps.length >= 2 ? steps.map((step) => WHEEL_STAGES.find((entry) => entry.id === step.dataset.stage)) : WHEEL_STAGES;
  const stages = picked.map((entry) => (entry.form ? { ...entry, form: 'final' } : entry));
  const loops = stages.map((entry) => forms.resample(forms.stageLoop(entry, { final }), POINTS));

  // Wheel head and the wet slip ring, as in the posters (scripts/blender/render.py).
  const head = new THREE.Mesh(new THREE.CylinderGeometry(0.16, 0.16, 0.03, 96), new THREE.MeshStandardMaterial({ color: colour(THREE, '#8f8d88'), roughness: 0.55 }));
  head.position.y = -0.015;
  const slip = new THREE.Mesh(
    new THREE.CylinderGeometry(0.088, 0.088, 0.0006, 96),
    new THREE.MeshPhysicalMaterial({ color: colour(THREE, '#76614f'), roughness: 0.25, clearcoat: 0.6, clearcoatRoughness: 0.05 }),
  );
  slip.position.y = 0.0003;

  const turntable = new THREE.Group();
  const clayMesh = new THREE.Mesh(new THREE.BufferGeometry(), clayMaterial(THREE, forms, final, clay, 'raw'));
  turntable.add(clayMesh);
  stage.scene.add(head, slip, turntable);

  const top = Math.max(...loops.flat().map((point) => point[1])) * SCALE;
  stage.frame({ top, bottom: -0.03, radius: 0.16, elevation: 24, fill: 0.92, fov: 28.8 });

  let current = -1;
  let built = -1;
  let angle = 1.2;

  const build = (progress) => {
    const index = Math.min(loops.length - 2, Math.floor(progress));
    const t = progress - index;
    const loop = forms.blendLoops(loops[index], loops[index + 1], t);
    const geometry = new THREE.LatheGeometry(
      loop.map(([r, y]) => new THREE.Vector2(r * SCALE, y * SCALE)),
      SEGMENTS,
    );
    clayMesh.geometry.dispose();
    clayMesh.geometry = geometry;
    // Off-centre clay wobbles once a turn until it is centred.
    const wobble = (stages[index].wobble * (1 - t) + stages[index + 1].wobble * t) * 0.003;
    clayMesh.position.set(wobble, 0, 0);
    built = progress;
  };

  const target = () => (steps.length >= 2 ? readingProgress(host, steps) : loops.length - 1);

  return {
    update(delta) {
      const goal = target();
      current = current < 0 ? goal : current + (goal - current) * (1 - Math.exp(-delta * 9));
      if (Math.abs(goal - current) < 0.0005) current = goal;
      if (built < 0 || Math.abs(current - built) > 0.0015) build(current);
      angle += delta * SPIN;
      turntable.rotation.y = angle;
      return true;
    },
  };
}

/* Bisque scenes: the shared stage for the three live pots on the home page (throwing on the
   wheel, the glaze library, the kiln). The poster <img> inside each <pot-scene> is the first
   paint and the fallback; this file only adds a canvas over it when the visitor allows motion,
   the device draws WebGL on a graphics chip and Save-Data is off. three.js (the `three` import map entry) and the
   scene module load by dynamic import once the section nears the screen, render only while it
   is on screen and the tab is visible, keep the pixel ratio at 2 or less, and release the GPU
   when the theme editor unloads the section. */
import { failedByLeaving, prefersReducedMotion } from '@theme/global';

/** Clay bodies, as in data/glazes.json (a unit test keeps the two in step). */
export const CLAYS = {
  'buff-stoneware': { raw: '#8d735c', bisque: '#dcc8b2', fired: '#cdb08f', speckle: 0.55 },
  porcelain: { raw: '#a7a49c', bisque: '#efe6da', fired: '#ece8e1', speckle: 0 },
  'red-stoneware': { raw: '#6e4e3c', bisque: '#c98a62', fired: '#9a5638', speckle: 0.25 },
};

/** The Wheel Vase profile from data/forms.json, for a section that has no product picked. */
export const DEFAULT_FORM = {
  outer: [[0, 0.5], [3.6, 0.5], [3.8, 0], [4.6, 0], [5.4, 1], [7, 5], [7.5, 9.5], [6.8, 14], [4.6, 18], [3.4, 20.5], [3.3, 22.5], [3.7, 24]],
  foot: 5,
  thickness: 0.6,
  floor: 1.4,
  rings: { count: 12, depth: 0.07, from: 2, to: 21 },
  clay: 'buff-stoneware',
};

/** The pot profile a section passes in (a product's bisque.profile metafield), or the default. */
export function formFrom(data) {
  return Array.isArray(data?.form?.outer) ? data.form : DEFAULT_FORM;
}

export function clayFor(form) {
  return CLAYS[form.clay] || CLAYS['buff-stoneware'];
}

let renderer;

// Renderers that draw on the processor: SwiftShader (Chrome), llvmpipe, softpipe and lavapipe
// (Mesa), Microsoft Basic Render Driver (WARP) and Apple's software renderer.
const SOFTWARE = /swiftshader|llvmpipe|softpipe|lavapipe|software|basic render/i;

/** 'gpu', 'software' or 'none': what would draw a scene here. A software renderer draws every
    frame of a turning pot on the processor and starves the rest of the page (scrolling, taps,
    the cart), so the scenes treat it like no WebGL and keep their posters. Asked once, then the
    probe context is let go, so a browser without WebGL never downloads three.js. */
export function webglRenderer() {
  if (renderer) return renderer;
  renderer = 'none';
  try {
    // Firefox and headed Chrome refuse this context on a software renderer; headless Chrome
    // gives it anyway, so the renderer's name is checked as well.
    let gl = document.createElement('canvas').getContext('webgl2', { failIfMajorPerformanceCaveat: true });
    let software = false;
    if (!gl) {
      gl = document.createElement('canvas').getContext('webgl2');
      software = Boolean(gl);
    }
    if (!gl) return renderer;
    let name = String(gl.getParameter(gl.RENDERER) || '');
    // Chrome and Safari mask RENDERER ("WebKit WebGL"); Firefox gives the real name there.
    if (/^webkit webgl$/i.test(name)) {
      const info = gl.getExtension('WEBGL_debug_renderer_info');
      if (info) name = String(gl.getParameter(info.UNMASKED_RENDERER_WEBGL) || '');
    }
    renderer = software || SOFTWARE.test(name) ? 'software' : 'gpu';
    gl.getExtension('WEBGL_lose_context')?.loseContext();
  } catch {
    renderer = 'none';
  }
  return renderer;
}

export function sceneAllowed() {
  if (prefersReducedMotion()) return false;
  if (navigator.connection && navigator.connection.saveData) return false;
  return webglRenderer() === 'gpu';
}

const smooth = (t) => t * t * (3 - 2 * t);

/** Continuous step index (0 … n-1) from the steps' centres (viewport y, top to bottom) and the
    reading line. Each stage holds while its step is near the line and blends between steps. */
export function stepProgress(centres, line, hold = 0.2) {
  if (!centres.length || line <= centres[0]) return 0;
  for (let i = 1; i < centres.length; i++) {
    if (line <= centres[i]) {
      const t = (line - centres[i - 1]) / Math.max(1, centres[i] - centres[i - 1]);
      return i - 1 + smooth(Math.min(1, Math.max(0, (t - hold) / (1 - hold * 2))));
    }
  }
  return centres.length - 1;
}

/** Where the visitor is reading: the middle of the screen, or on phones (where the plate sits
    stuck across the top) the middle of what is left below it. */
export function readingProgress(host, steps) {
  const viewport = window.innerHeight;
  const plate = host.getBoundingClientRect();
  const line = plate.bottom < viewport * 0.62 && plate.top < viewport * 0.25 ? (plate.bottom + viewport) / 2 : viewport / 2;
  const centres = steps.map((step) => {
    const box = step.getBoundingClientRect();
    return box.top + box.height / 2;
  });
  return stepProgress(centres, line);
}

/** The section's steps (the five wheel stages) also drive the posters, with or without three.js:
    the step being read shows its poster on the plate. */
function setupSteps(host) {
  const section = host.closest('.shopify-section') || host.parentElement;
  const posters = [...host.querySelectorAll('[data-step-poster]')];
  const steps = [...section.querySelectorAll('[data-step]')];
  if (posters.length < 2 || steps.length < 2) return null;
  let active = -1;
  let queued = 0;
  const show = () => {
    queued = 0;
    const index = Math.round(readingProgress(host, steps));
    if (index === active) return;
    active = index;
    for (const poster of posters) poster.classList.toggle('is-active', poster.dataset.stepPoster === String(index));
    steps.forEach((step, i) => step.classList.toggle('is-active', i === index));
  };
  const onScroll = () => {
    if (!queued) queued = requestAnimationFrame(show);
  };
  window.addEventListener('scroll', onScroll, { passive: true });
  window.addEventListener('resize', onScroll, { passive: true });
  show();
  return {
    disconnect() {
      cancelAnimationFrame(queued);
      window.removeEventListener('scroll', onScroll);
      window.removeEventListener('resize', onScroll);
    },
  };
}

export function colour(THREE, hex) {
  return new THREE.Color().setStyle(hex, THREE.SRGBColorSpace);
}

/** RGBA pixels from bisque-forms.js (glazeTexture / clayTexture) as a wrapping sRGB texture. */
export function pixelsTexture(THREE, pixels) {
  const data = new Uint8Array(pixels.data.buffer, pixels.data.byteOffset, pixels.data.byteLength);
  const texture = new THREE.DataTexture(data, pixels.width, pixels.height, THREE.RGBAFormat);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.wrapS = THREE.RepeatWrapping;
  texture.wrapT = THREE.ClampToEdgeWrapping;
  texture.magFilter = THREE.LinearFilter;
  texture.minFilter = THREE.LinearMipmapLinearFilter;
  texture.generateMipmaps = true;
  texture.needsUpdate = true;
  return texture;
}

/** A glaze the way the product GLBs describe it: base map with pooling, breaks and specks,
    roughness, and a clear coat for the glossy ones. */
export function glazeMaterial(THREE, forms, form, glaze, clay, size = 512) {
  const pixels = forms.glazeTexture(form, glaze.pbr, clay, { width: size, height: size });
  return new THREE.MeshPhysicalMaterial({
    map: pixelsTexture(THREE, pixels),
    roughness: glaze.pbr.roughness,
    clearcoat: glaze.pbr.clearcoat || 0,
    clearcoatRoughness: glaze.pbr.clearcoatRoughness || 0,
  });
}

/** Bare clay at one point in its life: raw (wet or leather-hard), bisque, or fired. Same
    values the posters were rendered with (scripts/render.ts). */
export function clayMaterial(THREE, forms, form, clay, stage) {
  const pixels = forms.clayTexture(form, clay, stage, { width: 256, height: 128 });
  const raw = stage === 'raw';
  return new THREE.MeshPhysicalMaterial({
    map: pixelsTexture(THREE, pixels),
    roughness: raw ? 0.62 : 0.95,
    clearcoat: raw ? 0.25 : 0,
    clearcoatRoughness: 0.45,
  });
}

/** A soft round shadow on the plate under a pot (no shadow maps: one textured quad). */
export function contactShadow(THREE, radius, strength = 0.32) {
  const size = 64;
  const data = new Uint8Array(size * size * 4);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const d = Math.hypot(x - size / 2 + 0.5, y - size / 2 + 0.5) / (size / 2);
      const alpha = Math.max(0, 1 - d) ** 2.2 * strength;
      const i = (y * size + x) * 4;
      data[i] = 42;
      data[i + 1] = 33;
      data[i + 2] = 28;
      data[i + 3] = Math.round(alpha * 255);
    }
  }
  const texture = new THREE.DataTexture(data, size, size, THREE.RGBAFormat);
  texture.magFilter = THREE.LinearFilter;
  texture.needsUpdate = true;
  const plane = new THREE.Mesh(
    new THREE.PlaneGeometry(radius * 3.2, radius * 3.2),
    new THREE.MeshBasicMaterial({ map: texture, transparent: true, depthWrite: false }),
  );
  plane.rotation.x = -Math.PI / 2;
  plane.position.y = 0.0005;
  plane.renderOrder = -1;
  return plane;
}

/** Renderer, environment light, camera and framing for one canvas. */
export function createStage(THREE, canvas) {
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true, powerPreference: 'low-power' });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.toneMapping = THREE.NeutralToneMapping;
  renderer.toneMappingExposure = 0.95;
  renderer.localClippingEnabled = true;

  const scene = new THREE.Scene();
  const pmrem = new THREE.PMREMGenerator(renderer);
  const room = new THREE.RoomEnvironment();
  scene.environment = pmrem.fromScene(room, 0.04).texture;
  scene.environmentIntensity = 0.6;
  room.dispose();
  pmrem.dispose();

  const key = new THREE.DirectionalLight(0xfff3e4, 2);
  key.position.set(-1.4, 2.2, 1.6);
  scene.add(key, new THREE.HemisphereLight(0xf4efe6, 0x5a4636, 0.6));

  const camera = new THREE.PerspectiveCamera(24, 1, 0.01, 20);
  let framing = null;

  /** Frames a pot standing on y = 0 the way the posters do: `elevation` degrees above it,
      the subject filling `fill` of the frame, whichever of height or width is tighter. */
  const frame = (options = framing) => {
    if (!options) return;
    framing = options;
    const { top, bottom = 0, radius, elevation = 12, fill = 0.72, fov = 24 } = options;
    const tilt = THREE.MathUtils.degToRad(elevation);
    camera.fov = fov;
    const tall = (top - bottom) * Math.cos(tilt) + radius * 2 * Math.sin(tilt);
    const extent = Math.max(tall, (radius * 2) / Math.max(camera.aspect, 0.3)) / fill;
    const distance = extent / 2 / Math.tan(THREE.MathUtils.degToRad(fov / 2)) + radius;
    const target = new THREE.Vector3(0, (top + bottom) / 2, 0);
    camera.position.set(0, target.y + Math.sin(tilt) * distance, Math.cos(tilt) * distance);
    camera.lookAt(target);
    camera.updateProjectionMatrix();
  };
  const resize = (width, height) => {
    renderer.setSize(width, height, false);
    camera.aspect = width / Math.max(1, height);
    frame();
  };
  const dispose = () => {
    scene.traverse((node) => {
      if (node.geometry) node.geometry.dispose();
      const materials = Array.isArray(node.material) ? node.material : node.material ? [node.material] : [];
      for (const material of materials) {
        material.map?.dispose();
        material.dispose();
      }
    });
    scene.environment?.dispose();
    renderer.dispose();
    renderer.forceContextLoss();
  };
  return { renderer, scene, camera, frame, resize, dispose };
}

class PotScene extends HTMLElement {
  connectedCallback() {
    this.init();
  }

  disconnectedCallback() {
    this.dispose();
  }

  init() {
    if (this.initialised) return;
    this.initialised = true;
    this.steps = setupSteps(this);
    if (!sceneAllowed()) return;
    this.visible = false;
    // Starts a little before the plate reaches the screen, so the canvas is ready on arrival.
    this.inView = new IntersectionObserver(
      ([entry]) => {
        this.visible = entry.isIntersecting;
        if (this.visible) this.start();
        this.loop();
      },
      { rootMargin: '200px 0px' },
    );
    this.inView.observe(this);
    this.onVisibility = () => this.loop();
    document.addEventListener('visibilitychange', this.onVisibility);
  }

  async start() {
    if (this.loading) return;
    this.loading = true;
    try {
      const [THREE, forms, module] = await Promise.all([import('three'), import('@theme/forms'), import(this.dataset.sceneSrc)]);
      if (!this.isConnected || !this.initialised) return;
      const data = JSON.parse(this.querySelector('[data-scene-data]')?.textContent || '{}');
      const canvas = document.createElement('canvas');
      canvas.className = 'pot-scene__canvas';
      canvas.setAttribute('aria-hidden', 'true');
      this.append(canvas);
      this.stage = createStage(THREE, canvas);
      const section = this.closest('.shopify-section') || document;
      this.scene = module.createScene({ THREE, forms, stage: this.stage, data, section, host: this, invalidate: () => this.invalidate() });
      this.resizer = new ResizeObserver(([entry]) => {
        const { width, height } = entry.contentRect;
        if (!width || !height) return;
        this.stage.resize(width, height);
        this.invalidate();
      });
      this.resizer.observe(this);
    } catch (error) {
      // No WebGL context, or a download failed: the poster stays, which is the designed fallback.
      // A download the page's departure cut off is not worth a word.
      this.dropScene();
      if (!(await failedByLeaving(error))) console.warn('[bisque] the scene stayed on its poster:', error?.message || error);
    }
  }

  /** Draw on the next frame even if the scene reports no change (a resize, a new glaze). */
  invalidate() {
    this.dirty = true;
    this.loop();
  }

  loop() {
    const running = this.scene && this.visible && document.visibilityState === 'visible';
    if (!running) {
      cancelAnimationFrame(this.frameId);
      this.frameId = 0;
      this.last = 0;
      return;
    }
    if (this.frameId) return;
    const tick = (now) => {
      this.frameId = requestAnimationFrame(tick);
      const delta = this.last ? Math.min(0.05, (now - this.last) / 1000) : 0;
      this.last = now;
      const changed = this.scene.update(delta, now / 1000);
      if (changed || this.dirty) {
        this.stage.renderer.render(this.stage.scene, this.stage.camera);
        this.dirty = false;
        if (!this.classList.contains('is-live')) this.classList.add('is-live');
      }
    };
    this.frameId = requestAnimationFrame(tick);
  }

  /** Release the GPU side only; the posters keep following the steps. */
  dropScene() {
    cancelAnimationFrame(this.frameId);
    this.frameId = 0;
    this.inView?.disconnect();
    this.resizer?.disconnect();
    if (this.onVisibility) document.removeEventListener('visibilitychange', this.onVisibility);
    this.scene?.dispose?.();
    this.stage?.dispose();
    this.querySelector('.pot-scene__canvas')?.remove();
    this.classList.remove('is-live');
    this.scene = null;
    this.stage = null;
  }

  dispose() {
    this.dropScene();
    this.steps?.disconnect();
    this.steps = null;
    this.initialised = false;
    this.loading = false;
  }
}

if (!customElements.get('pot-scene')) customElements.define('pot-scene', PotScene);

// Theme editor: release the GPU when a section is removed or re-rendered, and set up the new
// markup when it arrives (connecting the element already does; init() runs once).
document.addEventListener('shopify:section:unload', (event) => {
  for (const host of event.target.querySelectorAll('pot-scene')) host.dispose();
});
document.addEventListener('shopify:section:load', (event) => {
  for (const host of event.target.querySelectorAll('pot-scene')) host.init();
});

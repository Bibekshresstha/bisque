/**
 * Bisque forms: turns a pot's lathe profile (centimetres, [radius, height]) into geometry.
 * The same file builds the product GLBs in Node and the live scenes in the browser, so
 * the photos, the 3D media and the scenes always show the same pot. It never imports
 * three.js itself: callers pass the THREE namespace in.
 */

const AXIS = 0.0001; // LatheGeometry needs x > 0

function lerp(a, b, t) {
  return a + (b - a) * t;
}

function smoothstep(edge0, edge1, x) {
  const t = Math.min(1, Math.max(0, (x - edge0) / (edge1 - edge0)));
  return t * t * (3 - 2 * t);
}

/** Centripetal Catmull-Rom through 2D points; keeps the first and last point exactly. */
export function spline(points, samples = 8) {
  if (points.length < 3) return points.map((p) => [p[0], p[1]]);
  const out = [];
  const at = (i) => points[Math.max(0, Math.min(points.length - 1, i))];
  for (let i = 0; i < points.length - 1; i++) {
    const p0 = at(i - 1);
    const p1 = at(i);
    const p2 = at(i + 1);
    const p3 = at(i + 2);
    const d = (a, b) => Math.max(1e-4, Math.hypot(b[0] - a[0], b[1] - a[1]) ** 0.5);
    const t0 = 0;
    const t1 = t0 + d(p0, p1);
    const t2 = t1 + d(p1, p2);
    const t3 = t2 + d(p2, p3);
    for (let s = 0; s < samples; s++) {
      const t = lerp(t1, t2, s / samples);
      const mix = (a, b, ta, tb) => [
        ((tb - t) / (tb - ta)) * a[0] + ((t - ta) / (tb - ta)) * b[0],
        ((tb - t) / (tb - ta)) * a[1] + ((t - ta) / (tb - ta)) * b[1],
      ];
      const a1 = mix(p0, p1, t0, t1);
      const a2 = mix(p1, p2, t1, t2);
      const a3 = mix(p2, p3, t2, t3);
      const b1 = mix(a1, a2, t0, t2);
      const b2 = mix(a2, a3, t1, t3);
      out.push(mix(b1, b2, t1, t2));
    }
  }
  const last = points[points.length - 1];
  out.push([last[0], last[1]]);
  return out;
}

/** Throwing rings and seams: small ripples in the radius, like the potter's fingers leave. */
function texture(points, form) {
  const rings = form.rings;
  const seam = form.seam;
  return points.map(([r, y]) => {
    let dr = 0;
    if (rings && y > rings.from && y < rings.to) {
      const t = (y - rings.from) / (rings.to - rings.from);
      const fade = Math.sin(Math.PI * t);
      dr += rings.depth * fade * Math.sin(2 * Math.PI * rings.count * t);
    }
    if (seam) dr -= seam.depth * Math.exp(-(((y - seam.height) / 0.35) ** 2));
    return [Math.max(AXIS, r + dr), y];
  });
}

function outwardNormal(points, i) {
  const a = points[Math.max(0, i - 1)];
  const b = points[Math.min(points.length - 1, i + 1)];
  const tr = b[0] - a[0];
  const ty = b[1] - a[1];
  const length = Math.hypot(tr, ty) || 1;
  return [ty / length, -tr / length];
}

/**
 * The pot as two lathe loops: `foot` (bare clay, from the centre of the base out to
 * where the glaze starts) and `glaze` (up the outside, over a rounded rim, down the
 * inside to the centre of the floor).
 */
export function profileLoop(form) {
  const footCount = Math.max(1, form.foot ?? 1);
  const foot = form.outer.slice(0, footCount).map(([r, y]) => [Math.max(AXIS, r), y]);
  const body = texture(spline(form.outer.slice(footCount - 1), 10), form);
  const top = body[body.length - 1];
  const thickness = form.thickness;

  // Inside wall: the outside pushed in by the wall thickness, from the rim down to the floor.
  const inner = [];
  for (let i = body.length - 1; i >= 0; i--) {
    const [nr, ny] = outwardNormal(body, i);
    const point = [body[i][0] - nr * thickness, body[i][1] - ny * thickness];
    const previous = inner[inner.length - 1];
    if (point[1] <= form.floor) {
      if (previous) {
        const t = (previous[1] - form.floor) / Math.max(1e-6, previous[1] - point[1]);
        inner.push([Math.max(AXIS, lerp(previous[0], point[0], t)), form.floor]);
      }
      break;
    }
    if (point[0] > AXIS && (!previous || point[1] < previous[1])) inner.push(point);
  }
  inner.push([AXIS, form.floor]);

  // Rounded rim between the outer top and the inner top.
  const innerTop = inner[0];
  const cx = (top[0] + innerTop[0]) / 2;
  const cy = (top[1] + innerTop[1]) / 2;
  const radius = Math.hypot(top[0] - innerTop[0], top[1] - innerTop[1]) / 2;
  const start = Math.atan2(top[1] - cy, top[0] - cx);
  const rim = [];
  for (let s = 1; s < 8; s++) {
    const angle = start + (Math.PI * s) / 8;
    rim.push([cx + Math.cos(angle) * radius, cy + Math.sin(angle) * radius]);
  }
  return {
    foot,
    glaze: [...body, ...rim, ...inner],
    bodyCount: body.length,
    rimCount: rim.length,
    height: Math.max(top[1], ...rim.map((p) => p[1])),
  };
}

/** Cumulative arc length of a loop (cm) and the total. */
export function arcLengths(loop) {
  const s = [0];
  for (let i = 1; i < loop.length; i++) s.push(s[i - 1] + Math.hypot(loop[i][0] - loop[i - 1][0], loop[i][1] - loop[i - 1][1]));
  return { s, total: s[s.length - 1] || 1 };
}

/** Outer silhouette of the pot (cm) as an SVG path, base at y = height, for scale drawings. */
export function silhouettePath(form) {
  const { foot, glaze } = profileLoop(form);
  const outside = [...foot, ...glaze.slice(0, glaze.findIndex((p, i) => i > 0 && p[1] < glaze[i - 1][1] - 1e-6) + 1 || glaze.length)];
  const height = Math.max(...outside.map((p) => p[1]));
  const round = (n) => Math.round(n * 100) / 100;
  const right = outside.map(([r, y]) => `${round(r)} ${round(height - y)}`);
  const left = outside
    .slice()
    .reverse()
    .map(([r, y]) => `${round(-r)} ${round(height - y)}`);
  return `M${right.join('L')}L${left.join('L')}Z`;
}

/**
 * The wall in section (cm) as an SVG path on the left half (x = -r), in the same frame as
 * silhouettePath: the archaeological drawing fills it to show how thick the clay is.
 */
export function sectionPath(form) {
  const { foot, glaze } = profileLoop(form);
  const outside = [...foot, ...glaze.slice(0, glaze.findIndex((p, i) => i > 0 && p[1] < glaze[i - 1][1] - 1e-6) + 1 || glaze.length)];
  const height = Math.max(...outside.map((p) => p[1]));
  const round = (n) => Math.round(n * 100) / 100;
  const points = [...foot, ...glaze].map(([r, y]) => `${round(-r)} ${round(height - y)}`);
  return `M${points.join('L')}Z`;
}

/** Resample a loop to `count` points evenly spaced along its length (for morphing). */
export function resample(loop, count) {
  const lengths = [0];
  for (let i = 1; i < loop.length; i++) {
    lengths.push(lengths[i - 1] + Math.hypot(loop[i][0] - loop[i - 1][0], loop[i][1] - loop[i - 1][1]));
  }
  const total = lengths[lengths.length - 1] || 1;
  const out = [];
  let j = 1;
  for (let i = 0; i < count; i++) {
    const target = (total * i) / (count - 1);
    while (j < loop.length - 1 && lengths[j] < target) j++;
    const span = lengths[j] - lengths[j - 1] || 1;
    const t = Math.min(1, Math.max(0, (target - lengths[j - 1]) / span));
    out.push([lerp(loop[j - 1][0], loop[j][0], t), lerp(loop[j - 1][1], loop[j][1], t)]);
  }
  return out;
}

/** One stage of the throwing sequence as a single loop (cm). */
export function stageLoop(stage, forms) {
  if (stage.form) {
    const { foot, glaze } = profileLoop(forms[stage.form]);
    return [...foot, ...glaze.slice(1)];
  }
  const outer = spline(stage.outer, 8);
  if (!stage.inner || stage.inner.length === 0) return outer.map(([r, y]) => [Math.max(AXIS, r), y]);
  const inner = spline(stage.inner, 8);
  const top = outer[outer.length - 1];
  const innerTop = inner[0];
  const cx = (top[0] + innerTop[0]) / 2;
  const cy = (top[1] + innerTop[1]) / 2;
  const radius = Math.hypot(top[0] - innerTop[0], top[1] - innerTop[1]) / 2;
  const start = Math.atan2(top[1] - cy, top[0] - cx);
  const rim = [];
  for (let s = 1; s < 8; s++) {
    const angle = start + (Math.PI * s) / 8;
    rim.push([cx + Math.cos(angle) * radius, cy + Math.sin(angle) * radius]);
  }
  return [...outer, ...rim, ...inner].map(([r, y]) => [Math.max(AXIS, r), y]);
}

/** Blend two equal-length loops. */
export function blendLoops(a, b, t) {
  return a.map((p, i) => [Math.max(AXIS, lerp(p[0], b[i][0], t)), lerp(p[1], b[i][1], t)]);
}

/** LatheGeometry with v measured along the profile's length, so textures do not stretch. */
function latheFrom(THREE, loop, scale, segments) {
  const geometry = new THREE.LatheGeometry(
    loop.map(([r, y]) => new THREE.Vector2(r * scale, y * scale)),
    segments,
  );
  const { s, total } = arcLengths(loop);
  const uv = geometry.attributes.uv;
  for (let i = 0; i <= segments; i++) {
    for (let j = 0; j < loop.length; j++) uv.setY(i * loop.length + j, s[j] / total);
  }
  uv.needsUpdate = true;
  return geometry;
}

/** Pull the rim out into a pouring lip around `pinch.angle` (pitchers). */
function pinchRim(geometry, pinch, height, scale) {
  const position = geometry.attributes.position;
  const from = (height - pinch.height) * scale;
  for (let i = 0; i < position.count; i++) {
    const x = position.getX(i);
    const y = position.getY(i);
    const z = position.getZ(i);
    if (y <= from) continue;
    const phi = Math.atan2(x, z);
    let d = Math.abs(phi - pinch.angle);
    if (d > Math.PI) d = 2 * Math.PI - d;
    const weight = Math.exp(-((d / pinch.spread) ** 2));
    const t = smoothstep(from, height * scale, y);
    const push = pinch.amount * scale * weight * t * t;
    const r = Math.hypot(x, z);
    if (r < 1e-6) continue;
    position.setXYZ(i, x + (x / r) * push, y + push * 0.32, z + (z / r) * push);
  }
  position.needsUpdate = true;
  geometry.computeVertexNormals();
}

/** A tube with an elliptical (or tapering round) cross-section along a curve in the pot's r-y plane. */
function sweep(THREE, curve, angle, width, depth, steps, sides, taper) {
  const radial = new THREE.Vector3(Math.sin(angle), 0, Math.cos(angle));
  const side = new THREE.Vector3().crossVectors(radial, new THREE.Vector3(0, 1, 0)).normalize();
  const positions = [];
  const uvs = [];
  const indices = [];
  const point = new THREE.Vector3();
  const tangent = new THREE.Vector3();
  const inPlane = new THREE.Vector3();
  for (let i = 0; i <= steps; i++) {
    const u = i / steps;
    curve.getPointAt(u, point);
    curve.getTangentAt(u, tangent);
    inPlane.crossVectors(side, tangent).normalize();
    const scale = taper ? taper(u) : 1;
    for (let j = 0; j <= sides; j++) {
      const v = (j / sides) * Math.PI * 2;
      const a = Math.cos(v) * (width / 2) * scale;
      const b = Math.sin(v) * (depth / 2) * scale;
      positions.push(point.x + side.x * a + inPlane.x * b, point.y + side.y * a + inPlane.y * b, point.z + side.z * a + inPlane.z * b);
      uvs.push(u, j / sides);
    }
  }
  for (let i = 0; i < steps; i++) {
    for (let j = 0; j < sides; j++) {
      const a = i * (sides + 1) + j;
      const b = a + sides + 1;
      indices.push(a, b, a + 1, b, b + 1, a + 1);
    }
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geometry.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geometry.setIndex(indices);
  geometry.computeVertexNormals();
  return geometry;
}

function planePoint(THREE, angle, r, y, scale) {
  return new THREE.Vector3(Math.sin(angle) * r * scale, y * scale, Math.cos(angle) * r * scale);
}

function handleGeometry(THREE, handle, scale) {
  const { top, bottom, reach } = handle;
  const drop = top[1] - bottom[1];
  const points = [
    [top[0] - 0.35, top[1]],
    [top[0] + reach * 0.5, top[1] + 0.45],
    [top[0] + reach * 0.95, top[1] - drop * 0.3],
    [bottom[0] + reach * 0.7, bottom[1] + drop * 0.12],
    [bottom[0] - 0.35, bottom[1]],
  ].map(([r, y]) => planePoint(THREE, handle.angle, r, y, scale));
  const curve = new THREE.CatmullRomCurve3(points, false, 'centripetal');
  return sweep(THREE, curve, handle.angle, handle.width * scale, handle.depth * scale, 48, 14, (u) => 1 + 0.18 * Math.cos(Math.PI * u) ** 2);
}

function spoutGeometry(THREE, spout, scale) {
  const points = spout.path.map(([r, y]) => planePoint(THREE, spout.angle, r, y, scale));
  const curve = new THREE.CatmullRomCurve3(points, false, 'centripetal');
  const [r0, r1] = spout.radius;
  return sweep(THREE, curve, spout.angle, 2 * r0 * scale, 2 * r0 * scale, 40, 20, (u) => lerp(1, r1 / r0, u ** 0.8));
}

/**
 * The pot as a THREE.Group: mesh "foot" (bare clay) and meshes "glaze", "lid", "handle",
 * "spout" (all take the glaze material). `scale` converts cm to scene units (0.01 = metres).
 */
export function buildPot(THREE, form, { scale = 0.01, segments = 96, glaze, clay } = {}) {
  const group = new THREE.Group();
  const loops = profileLoop(form);
  const glazeMaterial = glaze ?? new THREE.MeshStandardMaterial({ color: 0xdddddd });
  const clayMaterial = clay ?? new THREE.MeshStandardMaterial({ color: 0xc9a27e, roughness: 0.9 });

  const footGeometry = latheFrom(THREE, loops.foot, scale, segments);
  const glazeGeometry = latheFrom(THREE, loops.glaze, scale, segments);
  if (form.pinch) pinchRim(glazeGeometry, form.pinch, loops.height, scale);
  const add = (name, geometry, material) => {
    const mesh = new THREE.Mesh(geometry, material);
    mesh.name = name;
    group.add(mesh);
    return mesh;
  };
  add('foot', footGeometry, clayMaterial);
  add('glaze', glazeGeometry, glazeMaterial);
  // Attachments read the glaze texture where the wall is at the same height, so their
  // colour and specks match the body they are joined to.
  const wallV = outerWallV(form, loops);
  const remap = (geometry, along) => {
    const position = geometry.attributes.position;
    const uv = geometry.attributes.uv;
    // x runs along the handle or spout plus a little around the tube, so a speck stays a
    // speck instead of smearing into a ring; y is the wall row at the same height.
    for (let i = 0; i < uv.count; i++) {
      uv.setXY(i, uv.getX(i) * along + uv.getY(i) * 0.05, wallV(position.getY(i) / scale));
    }
    uv.needsUpdate = true;
    return geometry;
  };
  // Lid profiles are written top-down; the lathe wants them bottom-up so normals face out.
  if (form.lid) {
    const lidLoop = spline(form.lid.slice().reverse(), 4).map(([r, y]) => [Math.max(AXIS, r), y]);
    const lid = latheFrom(THREE, lidLoop, scale, segments);
    const top = loops.height;
    // The lid takes a band of the wall texture as tall as its own profile, so specks keep their size.
    const band = arcLengths(lidLoop).total / arcLengths(loops.glaze).total;
    const start = Math.max(0, wallV(top - 1.5) - band);
    const uv = lid.attributes.uv;
    for (let i = 0; i < uv.count; i++) uv.setY(i, start + uv.getY(i) * band);
    uv.needsUpdate = true;
    add('lid', lid, glazeMaterial);
  }
  if (form.handle) add('handle', remap(handleGeometry(THREE, form.handle, scale), 0.35), glazeMaterial);
  if (form.spout) add('spout', remap(spoutGeometry(THREE, form.spout, scale), 0.3), glazeMaterial);
  group.userData.height = Math.max(loops.height, ...(form.lid ?? []).map((p) => p[1])) * scale;
  group.userData.radius = Math.max(...form.outer.map((p) => p[0]), form.handle ? form.handle.top[0] + form.handle.reach : 0, form.spout ? Math.max(...form.spout.path.map((p) => p[0])) : 0) * scale;
  return group;
}

/** v (0–1 along the glaze loop) of the outside wall at height y (cm). */
export function outerWallV(form, loops = profileLoop(form)) {
  const outside = loops.glaze.slice(0, loops.bodyCount);
  const { s, total } = arcLengths(loops.glaze);
  return (y) => {
    if (y <= outside[0][1]) return 0;
    for (let i = 1; i < outside.length; i++) {
      if (outside[i][1] >= y) {
        const t = (y - outside[i - 1][1]) / Math.max(1e-6, outside[i][1] - outside[i - 1][1]);
        return lerp(s[i - 1], s[i], t) / total;
      }
    }
    return s[outside.length - 1] / total;
  };
}

/* ---------- Glaze textures ----------
 * The colour of a fired glaze depends on how thick it lies: it pools darker in grooves,
 * on the floor and at the bottom edge, and breaks to a paler or rustier colour where it
 * runs thin over the rim and ridges. Speckled clays push iron specks through it. This
 * paints that into a texture laid out like the lathe UVs: u around, v along the profile.
 */

export function hexToRgb(hex) {
  const value = Number.parseInt(hex.replace('#', ''), 16);
  return [((value >> 16) & 255) / 255, ((value >> 8) & 255) / 255, (value & 255) / 255];
}

function hash(x, y, seed) {
  let h = (x * 374761393 + y * 668265263 + seed * 2147483647) | 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  h ^= h >>> 16;
  return (h >>> 0) / 4294967296;
}

function noise(x, y, seed) {
  const xi = Math.floor(x);
  const yi = Math.floor(y);
  const xf = x - xi;
  const yf = y - yi;
  const u = xf * xf * (3 - 2 * xf);
  const v = yf * yf * (3 - 2 * yf);
  const a = hash(xi, yi, seed);
  const b = hash(xi + 1, yi, seed);
  const c = hash(xi, yi + 1, seed);
  const d = hash(xi + 1, yi + 1, seed);
  return lerp(lerp(a, b, u), lerp(c, d, u), v);
}

/** Wrapping 1D noise around the pot, `count` features per turn. */
function ringNoise(u, count, seed) {
  const x = u * count;
  const xi = Math.floor(x);
  const t = x - xi;
  const a = hash(((xi % count) + count) % count, 0, seed);
  const b = hash((((xi + 1) % count) + count) % count, 0, seed);
  return lerp(a, b, t * t * (3 - 2 * t));
}

function mix3(a, b, t) {
  return [lerp(a[0], b[0], t), lerp(a[1], b[1], t), lerp(a[2], b[2], t)];
}

const IRON = [0.23, 0.16, 0.12];
const IRON_BLEED = [0.54, 0.41, 0.3];

function speck(xCm, yCm, texel, density, seed) {
  if (density <= 0) return [0, 0];
  const cell = 0.34;
  const cx = Math.floor(xCm / cell);
  const cy = Math.floor(yCm / cell);
  let core = 0;
  let halo = 0;
  for (let oy = -1; oy <= 1; oy++) {
    for (let ox = -1; ox <= 1; ox++) {
      const h = hash(cx + ox, cy + oy, seed);
      if (h > density) continue;
      const px = (cx + ox + hash(cx + ox, cy + oy, seed + 1)) * cell;
      const py = (cy + oy + hash(cx + ox, cy + oy, seed + 2)) * cell;
      const radius = 0.02 + 0.045 * hash(cx + ox, cy + oy, seed + 3);
      const d = Math.hypot(xCm - px, yCm - py);
      core = Math.max(core, smoothstep(radius + texel, radius - texel * 0.5, d));
      halo = Math.max(halo, smoothstep(radius * 2.6 + texel, radius, d));
    }
  }
  return [core, halo];
}

/**
 * Texture size for a form's glaze map: 512 px, or 1024 px in a direction where the pot is
 * big enough that 512 texels would blur its specks (wide bowls and plates, tall vases).
 */
export function textureSize(form) {
  const loops = profileLoop(form);
  const circumference = 2 * Math.PI * Math.max(...form.outer.map((p) => p[0]));
  const { total } = arcLengths(loops.glaze);
  return { width: circumference > 40 ? 1024 : 512, height: total > 34 ? 1024 : 512 };
}

/**
 * RGBA pixels for one glaze on one form. `pbr` is a glaze's pbr entry from glazes.json,
 * `clay` a clay body. Returns { data, width, height }.
 */
export function glazeTexture(form, pbr, clay, { width = 512, height = 512, seed = 7 } = {}) {
  const loops = profileLoop(form);
  const loop = loops.glaze;
  const { s, total } = arcLengths(loop);
  const rimApex = s[loops.bodyCount + Math.floor(loops.rimCount / 2)];
  const bodyTop = loops.height;
  const base = hexToRgb(pbr.color);
  const pool = hexToRgb(pbr.pool);
  const brk = hexToRgb(pbr.break);
  const density = (clay?.speckle ?? 0) * (0.25 + 0.75 * (pbr.speckle ?? 0)) * 0.34;
  const bleed = (pbr.speckle ?? 0) > 0.5;
  const runs = pbr.runs ?? 0;
  const data = new Uint8ClampedArray(width * height * 4);
  const rings = form.rings;
  let segment = 1;

  for (let j = 0; j < height; j++) {
    const target = (j / (height - 1)) * total;
    while (segment < loop.length - 1 && s[segment] < target) segment++;
    const t = Math.min(1, Math.max(0, (target - s[segment - 1]) / Math.max(1e-6, s[segment] - s[segment - 1])));
    const r = lerp(loop[segment - 1][0], loop[segment][0], t);
    const y = lerp(loop[segment - 1][1], loop[segment][1], t);
    const outside = segment < loops.bodyCount;
    const inside = segment > loops.bodyCount + loops.rimCount;

    let poolRow = 0;
    let breakRow = Math.exp(-(((target - rimApex) / 0.5) ** 2)) * 0.85;
    if (rings && y > rings.from && y < rings.to && !(!outside && !inside)) {
      const k = (y - rings.from) / (rings.to - rings.from);
      const fade = Math.sin(Math.PI * k);
      const wave = Math.sin(2 * Math.PI * rings.count * k);
      const strength = Math.min(1.4, rings.depth / 0.07);
      poolRow += Math.max(0, -wave) ** 1.6 * fade * strength * 0.75;
      breakRow += Math.max(0, wave) ** 3 * fade * strength * 0.45;
    }
    if (form.seam) poolRow += 0.5 * Math.exp(-(((y - form.seam.height) / 0.5) ** 2));
    if (outside && target < 0.7) poolRow += 0.65 * (1 - target / 0.7);
    if (inside) poolRow += 0.75 * Math.max(0, 1 - (y - form.floor) / 1.6);
    const runWindow = outside ? smoothstep(bodyTop * 0.92, bodyTop * 0.35, y) : 0;
    const circumference = 2 * Math.PI * Math.max(r, 0.3);
    // Edge softness of one texel in the finer direction: specks stay crisp on big pots.
    const texelCm = Math.max(0.012, Math.min(circumference / width, total / height));

    for (let i = 0; i < width; i++) {
      const u = i / (width - 1);
      let poolW = poolRow;
      if (runs > 0 && runWindow > 0) {
        const drip = ringNoise(u, 23, seed);
        const reach = ringNoise(u, 7, seed + 5);
        if (drip > 0.58 && y < bodyTop * (0.55 + 0.4 * reach)) poolW += runs * ((drip - 0.58) / 0.42) * runWindow * 1.3;
      }
      const mottle = noise(u * 9, (target / total) * 9, seed + 11) - 0.5;
      poolW = Math.min(1, Math.max(0, poolW + mottle * 0.25));
      let colour = mix3(base, pool, poolW);
      colour = mix3(colour, brk, Math.min(1, breakRow));
      const shade = 1 + mottle * 0.08;
      colour = [colour[0] * shade, colour[1] * shade, colour[2] * shade];
      const [core, halo] = speck(u * circumference, target, texelCm, density, seed + 21);
      if (bleed && halo > 0) colour = mix3(colour, IRON_BLEED, halo * 0.35);
      if (core > 0) colour = mix3(colour, IRON, core * 0.9);
      const o = (j * width + i) * 4;
      data[o] = colour[0] * 255;
      data[o + 1] = colour[1] * 255;
      data[o + 2] = colour[2] * 255;
      data[o + 3] = 255;
    }
  }
  return { data, width, height };
}

/** RGBA pixels for bare clay (the foot, or a whole pot in the kiln before glazing). */
export function clayTexture(form, clay, stage = 'fired', { width = 256, height = 64, seed = 3 } = {}) {
  const loop = stage === 'fired' ? profileLoop(form).foot : stageLoopForClay(form);
  const { total } = arcLengths(loop);
  const colour0 = hexToRgb(clay[stage] ?? clay.fired);
  // Iron specks only bloom in the glaze firing: raw and bisque clay show just a fine grain,
  // as on the rendered posters, so a scene that swaps in over its poster matches it.
  const density = stage === 'fired' ? (clay.speckle ?? 0) * 0.6 : 0;
  const maxR = Math.max(...loop.map((p) => p[0]));
  const circumference = 2 * Math.PI * maxR;
  const texelCm = Math.max(circumference / width, total / height);
  const data = new Uint8ClampedArray(width * height * 4);
  for (let j = 0; j < height; j++) {
    const v = j / (height - 1);
    for (let i = 0; i < width; i++) {
      const u = i / (width - 1);
      const grain = noise(u * 40, v * 12, seed) - 0.5;
      const shade = 1 + grain * 0.09;
      let colour = [colour0[0] * shade, colour0[1] * shade, colour0[2] * shade];
      const [core] = speck(u * circumference, v * total, texelCm, density, seed + 21);
      if (core > 0) colour = mix3(colour, IRON, core * 0.85);
      const o = (j * width + i) * 4;
      data[o] = colour[0] * 255;
      data[o + 1] = colour[1] * 255;
      data[o + 2] = colour[2] * 255;
      data[o + 3] = 255;
    }
  }
  return { data, width, height };
}

function stageLoopForClay(form) {
  const loops = profileLoop(form);
  return [...loops.foot, ...loops.glaze.slice(1)];
}

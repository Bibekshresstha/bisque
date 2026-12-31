/* The glaze library: one pot turning slowly on the plate, wearing the glaze chosen in the radio
   group beside it. A new glaze climbs the pot from the foot to the rim, the way it covers a pot
   lowered into the bucket. The radios, names and descriptions are the real content; this only
   repaints the picture. */
import { clayFor, clayMaterial, contactShadow, formFrom, glazeMaterial } from '@theme/scenes';

const TURN = 0.3; // radians a second
const DIP = 0.7; // seconds for a new glaze to climb the pot
const OPEN = 10; // a clipping constant that keeps the whole pot

export function createScene({ THREE, forms, stage, data, section, invalidate }) {
  const form = formFrom(data);
  const clay = clayFor(form);
  const glazes = data.glazes || {};
  // Each glaze keeps one clipping plane for life, so a dip only moves the plane (a uniform)
  // and never makes three.js compile a new shader in the middle of an interaction.
  const cache = new Map();
  const materialFor = (handle) => {
    if (!cache.has(handle)) {
      const material = glazeMaterial(THREE, forms, form, glazes[handle], clay);
      material.clippingPlanes = [new THREE.Plane(new THREE.Vector3(0, -1, 0), OPEN)];
      cache.set(handle, material);
    }
    return cache.get(handle);
  };
  const radios = [...section.querySelectorAll('input[data-glaze]')];
  const chosen = () => radios.find((radio) => radio.checked)?.value;

  let handle = glazes[chosen()] ? chosen() : Object.keys(glazes)[0];
  const pot = forms.buildPot(THREE, form, { glaze: materialFor(handle), clay: clayMaterial(THREE, forms, form, clay, 'fired') });
  const glazed = pot.children.filter((mesh) => mesh.name !== 'foot');
  // The incoming coat: the same meshes again, kept below the rising line.
  const coat = glazed.map((mesh) => {
    const copy = new THREE.Mesh(mesh.geometry, mesh.material);
    copy.visible = false;
    pot.add(copy);
    return copy;
  });
  const height = pot.userData.height;
  pot.rotation.y = 1.2;
  stage.scene.add(contactShadow(THREE, pot.userData.radius), pot);
  stage.frame({ top: height, radius: pot.userData.radius, elevation: 12, fill: 0.72, fov: 24 });

  let dip = null;
  const finish = () => {
    if (!dip) return;
    const [plane] = dip.incoming.clippingPlanes;
    plane.normal.set(0, -1, 0);
    plane.constant = OPEN;
    const [old] = dip.previous.clippingPlanes;
    old.normal.set(0, -1, 0);
    old.constant = OPEN;
    for (const mesh of glazed) mesh.material = dip.incoming;
    for (const copy of coat) copy.visible = false;
    dip = null;
  };
  const onChange = (event) => {
    if (!event.target.matches?.('input[data-glaze]')) return;
    const next = chosen();
    if (!glazes[next] || next === handle) return;
    finish();
    const previous = materialFor(handle);
    const incoming = materialFor(next);
    handle = next;
    previous.clippingPlanes[0].normal.set(0, 1, 0);
    for (const copy of coat) {
      copy.material = incoming;
      copy.visible = true;
    }
    dip = { time: 0, previous, incoming };
    invalidate();
  };
  section.addEventListener('change', onChange);

  // Make the other glazes while the visitor reads, a few milliseconds at a time.
  const idle = window.requestIdleCallback || ((callback) => setTimeout(callback, 200));
  let warm = Object.keys(glazes).filter((key) => key !== handle);
  let idleId = 0;
  const warmNext = () => {
    const next = warm.shift();
    if (!next) return;
    materialFor(next);
    idleId = idle(warmNext);
  };
  idleId = idle(warmNext);

  return {
    update(delta) {
      pot.rotation.y += delta * TURN;
      if (dip) {
        dip.time += delta;
        const t = Math.min(1, dip.time / DIP);
        // Quick up the belly, slowing at the rim.
        const level = (1 - (1 - t) ** 3) * (height + 0.01) - 0.005;
        dip.incoming.clippingPlanes[0].constant = level;
        dip.previous.clippingPlanes[0].constant = -level;
        if (t >= 1) finish();
      }
      return true;
    },
    dispose() {
      warm = [];
      (window.cancelIdleCallback || clearTimeout)(idleId);
      section.removeEventListener('change', onChange);
      for (const material of cache.values()) {
        material.map?.dispose();
        material.dispose();
      }
    },
  };
}

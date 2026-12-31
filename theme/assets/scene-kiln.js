/* The kiln: the same pot raw, after the bisque firing, and after the glaze firing, chosen in
   the radio group beside it. A change comes out of the kiln still glowing and cools on the
   plate in about a second. The radios and the text under them carry the content. */
import { clayFor, clayMaterial, contactShadow, formFrom, glazeMaterial } from '@theme/scenes';

const TURN = 0.25; // radians a second
const COOL = 1.1; // seconds from kiln-hot to cold

export function createScene({ THREE, forms, stage, data, section, invalidate }) {
  const form = formFrom(data);
  const clay = clayFor(form);
  const glow = new THREE.Color().setStyle('#ff5b1f', THREE.SRGBColorSpace);
  const hot = (material) => {
    material.emissive.copy(glow);
    material.emissiveIntensity = 0;
    return material;
  };
  const looks = {
    raw: { body: hot(clayMaterial(THREE, forms, form, clay, 'raw')) },
    bisque: { body: hot(clayMaterial(THREE, forms, form, clay, 'bisque')) },
    glazed: {
      body: data.glaze ? hot(glazeMaterial(THREE, forms, form, data.glaze, clay)) : hot(clayMaterial(THREE, forms, form, clay, 'fired')),
      foot: hot(clayMaterial(THREE, forms, form, clay, 'fired')),
    },
  };
  const radios = [...section.querySelectorAll('input[data-kiln]')];
  const chosen = () => {
    const value = radios.find((radio) => radio.checked)?.value;
    return looks[value] ? value : 'raw';
  };

  const pot = forms.buildPot(THREE, form, { glaze: looks.raw.body, clay: looks.raw.body });
  pot.rotation.y = 1.2;
  stage.scene.add(contactShadow(THREE, pot.userData.radius), pot);
  stage.frame({ top: pot.userData.height, radius: pot.userData.radius, elevation: 12, fill: 0.72, fov: 24 });

  let state = '';
  let cooling = null;
  const dress = (name) => {
    state = name;
    const look = looks[name];
    for (const mesh of pot.children) mesh.material = mesh.name === 'foot' ? look.foot || look.body : look.body;
  };
  dress(chosen());

  const onChange = (event) => {
    if (!event.target.matches?.('input[data-kiln]')) return;
    const next = chosen();
    if (next === state) return;
    dress(next);
    // Raw clay has not been in the kiln, so it does not glow.
    cooling = next === 'raw' ? null : { time: 0, materials: [looks[next].body, looks[next].foot].filter(Boolean) };
    for (const look of Object.values(looks)) for (const material of Object.values(look)) material.emissiveIntensity = 0;
    invalidate();
  };
  section.addEventListener('change', onChange);

  return {
    update(delta) {
      pot.rotation.y += delta * TURN;
      if (cooling) {
        cooling.time += delta;
        const t = Math.min(1, cooling.time / COOL);
        const heat = 0.85 * (1 - t) ** 2;
        for (const material of cooling.materials) material.emissiveIntensity = heat;
        if (t >= 1) cooling = null;
      }
      return true;
    },
    dispose() {
      section.removeEventListener('change', onChange);
      for (const look of Object.values(looks)) {
        for (const material of Object.values(look)) {
          material.map?.dispose();
          material.dispose();
        }
      }
    },
  };
}

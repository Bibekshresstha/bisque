/**
 * Builds every pot in data/catalog.json as a GLB from its lathe profile (data/forms.json)
 * and its glazes (data/glazes.json):
 *   media/models/<handle>.glb             product 3D media: one glaze per KHR_materials_variants
 *                                         variant (named like the Shopify option value), metres
 *   media/.cache/render/<handle>--<glaze>.glb   one glaze each, for the Blender photo renders
 * Deterministic: the same data always gives the same files.
 */
import { mkdirSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Document, NodeIO, type Material, type Texture } from '@gltf-transform/core';
import { KHRMaterialsClearcoat, KHRMaterialsVariants } from '@gltf-transform/extensions';
import sharp from 'sharp';
import * as THREE from 'three';
import { buildPot, clayTexture, glazeTexture, stageLoop, textureSize } from '../theme/assets/bisque-forms.js';
import { glazeByName, readStudioData, type Glaze } from './studio-data';

const root = fileURLToPath(new URL('..', import.meta.url));
const out = join(root, 'media/models');
const renderOut = join(root, 'media/.cache/render');
mkdirSync(out, { recursive: true });
mkdirSync(renderOut, { recursive: true });

const studio = readStudioData(root);
const { catalog, forms, glazes, clays } = studio;
const only = process.argv.slice(2).filter((arg) => !arg.startsWith('-'));

async function jpeg(pixels: { data: Uint8ClampedArray; width: number; height: number }, quality = 84): Promise<Uint8Array> {
  const buffer = await sharp(Buffer.from(pixels.data.buffer), { raw: { width: pixels.width, height: pixels.height, channels: 4 } })
    .removeAlpha()
    .jpeg({ quality, mozjpeg: true })
    .toBuffer();
  return new Uint8Array(buffer);
}

type GlazeSet = { glaze: Glaze; texture: Uint8Array };

function writeDocument(
  name: string,
  group: THREE.Group,
  clayJpeg: Uint8Array,
  sets: GlazeSet[],
  withVariants: boolean,
  allClay = false,
): Document {
  const doc = new Document();
  doc.getRoot().getAsset().generator = 'Bisque build-models (three.js lathe + glTF-Transform)';
  const buffer = doc.createBuffer();
  const clearcoatExt = doc.createExtension(KHRMaterialsClearcoat);
  const variantsExt = withVariants && sets.length > 1 ? doc.createExtension(KHRMaterialsVariants) : null;
  const scene = doc.createScene(name);
  const rootNode = doc.createNode(name);
  scene.addChild(rootNode);

  const texture = (id: string, image: Uint8Array): Texture => doc.createTexture(id).setImage(image).setMimeType('image/jpeg').setURI(`${id}.jpg`);
  const clayMaterial = doc
    .createMaterial('Bare clay')
    .setBaseColorTexture(texture('clay', clayJpeg))
    .setMetallicFactor(0)
    .setRoughnessFactor(0.92);

  const glazeMaterials: Material[] = sets.map(({ glaze, texture: image }) => {
    const material = doc
      .createMaterial(glaze.name)
      .setBaseColorTexture(texture(`glaze-${glaze.handle}`, image))
      .setMetallicFactor(0)
      .setRoughnessFactor(glaze.pbr.roughness)
      .setDoubleSided(true);
    if (glaze.pbr.clearcoat > 0) {
      material.setExtension(
        'KHR_materials_clearcoat',
        clearcoatExt.createClearcoat().setClearcoatFactor(glaze.pbr.clearcoat).setClearcoatRoughnessFactor(glaze.pbr.clearcoatRoughness),
      );
    }
    return material;
  });
  const variants = variantsExt ? sets.map(({ glaze }) => variantsExt.createVariant(glaze.name)) : [];

  for (const child of group.children) {
    const mesh = child as THREE.Mesh;
    const geometry = mesh.geometry as THREE.BufferGeometry;
    const attribute = (key: string) => geometry.getAttribute(key).array as Float32Array;
    const index = geometry.getIndex();
    if (!index) throw new Error(`${name}/${mesh.name} has no index`);
    const positions = doc.createAccessor().setType('VEC3').setArray(new Float32Array(attribute('position'))).setBuffer(buffer);
    const normals = doc.createAccessor().setType('VEC3').setArray(new Float32Array(attribute('normal'))).setBuffer(buffer);
    const uvs = doc.createAccessor().setType('VEC2').setArray(new Float32Array(attribute('uv'))).setBuffer(buffer);
    const count = positions.getCount();
    const indexArray = count < 65535 ? new Uint16Array(index.array) : new Uint32Array(index.array);
    const indices = doc.createAccessor().setType('SCALAR').setArray(indexArray).setBuffer(buffer);
    const isClay = allClay || mesh.name === 'foot';
    const primitive = doc
      .createPrimitive()
      .setAttribute('POSITION', positions)
      .setAttribute('NORMAL', normals)
      .setAttribute('TEXCOORD_0', uvs)
      .setIndices(indices)
      .setMaterial(isClay ? clayMaterial : glazeMaterials[0]);
    if (!isClay && variantsExt) {
      const list = variantsExt.createMappingList();
      glazeMaterials.forEach((material, i) => list.addMapping(variantsExt.createMapping().setMaterial(material).addVariant(variants[i])));
      primitive.setExtension('KHR_materials_variants', list);
    }
    const node = doc.createNode(mesh.name).setMesh(doc.createMesh(mesh.name).addPrimitive(primitive));
    rootNode.addChild(node);
  }
  return doc;
}

const io = new NodeIO().registerExtensions([KHRMaterialsClearcoat, KHRMaterialsVariants]);
const summary: string[] = [];

for (const product of catalog.products) {
  if (!product.form) continue;
  if (only.length > 0 && !only.includes(product.handle)) continue;
  const form = forms[product.form];
  if (!form) throw new Error(`${product.handle}: unknown form ${product.form}`);
  const clay = clays[product.clay];
  const glazeOption = product.options.find((option) => option.name === 'Glaze');
  const productGlazes = (glazeOption?.values ?? []).map((value) => glazeByName(glazes, value));

  const sets: GlazeSet[] = [];
  const size = textureSize(form);
  for (const glaze of productGlazes) sets.push({ glaze, texture: await jpeg(glazeTexture(form, glaze.pbr, clay, size)) });
  const clayJpeg = await jpeg(clayTexture(form, clay, 'fired', { width: 256, height: 64 }), 82);
  const group: THREE.Group = buildPot(THREE, form, { scale: 0.01, segments: 72 });

  const doc = writeDocument(product.handle, group, clayJpeg, sets, true);
  const file = join(out, `${product.handle}.glb`);
  writeFileSync(file, await io.writeBinary(doc));
  for (const set of sets) {
    const single = writeDocument(`${product.handle}--${set.glaze.handle}`, group, clayJpeg, [set], false);
    writeFileSync(join(renderOut, `${product.handle}--${set.glaze.handle}.glb`), await io.writeBinary(single));
  }
  const vertices = group.children.reduce((sum, child) => sum + (child as THREE.Mesh).geometry.getAttribute('position').count, 0);
  summary.push(`${product.handle.padEnd(22)} ${(statSync(file).size / 1024).toFixed(0).padStart(5)} KB  ${String(vertices).padStart(6)} verts  ${sets.map((set) => set.glaze.name).join(', ')}`);
}

// Studio props for the posters: lumps on the wheel, one per throwing stage.
if (only.length === 0) {
  for (const stage of studio.wheel.stages) {
    const loop = stageLoop(stage, forms) as Array<[number, number]>;
    const geometry = latheFromLoop(loop);
    const group = new THREE.Group();
    const mesh = new THREE.Mesh(geometry);
    mesh.name = 'clay';
    group.add(mesh);
    const doc = writeDocument(`wheel--${stage.id}`, group, await jpeg(clayTexture(forms['wheel-vase'], clays['buff-stoneware'], 'raw', { width: 256, height: 128 })), [], false, true);
    writeFileSync(join(renderOut, `wheel--${stage.id}.glb`), await io.writeBinary(doc));
  }
  summary.push(`wheel stages: ${studio.wheel.stages.map((stage) => stage.id).join(', ')}`);
}

function latheFromLoop(loop: Array<[number, number]>): THREE.BufferGeometry {
  return new THREE.LatheGeometry(
    loop.map(([r, y]) => new THREE.Vector2(r * 0.01, y * 0.01)),
    96,
  );
}

console.log(summary.join('\n'));
console.log('models written to media/models and media/.cache/render');

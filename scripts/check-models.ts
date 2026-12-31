/**
 * Checks every built product GLB: finite numbers, face winding that agrees with the
 * normals, no degenerate triangles, and the file under the size budget. Exits 1 on failure.
 */
import { readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { NodeIO } from '@gltf-transform/core';
import { KHRMaterialsClearcoat, KHRMaterialsVariants } from '@gltf-transform/extensions';

const BUDGET = 1.5 * 1024 * 1024;
const dir = fileURLToPath(new URL('../media/models', import.meta.url));
const io = new NodeIO().registerExtensions([KHRMaterialsClearcoat, KHRMaterialsVariants]);
const failures: string[] = [];

for (const file of readdirSync(dir).filter((name) => name.endsWith('.glb'))) {
  const size = statSync(join(dir, file)).size;
  if (size > BUDGET) failures.push(`${file}: ${(size / 1024).toFixed(0)} KB is over the 1.5 MB budget`);
  const doc = await io.read(join(dir, file));
  for (const mesh of doc.getRoot().listMeshes()) {
    for (const primitive of mesh.listPrimitives()) {
      const p = primitive.getAttribute('POSITION')?.getArray();
      const n = primitive.getAttribute('NORMAL')?.getArray();
      const index = primitive.getIndices()?.getArray();
      if (!p || !n || !index) {
        failures.push(`${file}/${mesh.getName()}: missing position, normal or index data`);
        continue;
      }
      if (![...p, ...n].every(Number.isFinite)) failures.push(`${file}/${mesh.getName()}: non-finite vertex data`);
      let flipped = 0;
      let degenerate = 0;
      for (let t = 0; t < index.length; t += 3) {
        const [a, b, c] = [index[t] * 3, index[t + 1] * 3, index[t + 2] * 3];
        const u = [p[b] - p[a], p[b + 1] - p[a + 1], p[b + 2] - p[a + 2]];
        const v = [p[c] - p[a], p[c + 1] - p[a + 1], p[c + 2] - p[a + 2]];
        const f = [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]];
        if (Math.hypot(f[0], f[1], f[2]) < 1e-12) {
          degenerate++;
          continue;
        }
        const normal = [0, 1, 2].map((k) => n[a + k] + n[b + k] + n[c + k]);
        if (f[0] * normal[0] + f[1] * normal[1] + f[2] * normal[2] <= 0) flipped++;
      }
      if (flipped) failures.push(`${file}/${mesh.getName()}: ${flipped} faces wound against their normals`);
      if (degenerate) failures.push(`${file}/${mesh.getName()}: ${degenerate} degenerate faces`);
    }
  }
  console.log(`ok  ${file.padEnd(26)} ${(size / 1024).toFixed(0).padStart(5)} KB`);
}

if (failures.length) {
  console.error(failures.join('\n'));
  process.exit(1);
}

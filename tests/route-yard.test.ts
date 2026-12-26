import { Mesh, Vector3 } from 'three';
import { expect, test } from 'vitest';
import { SKIN, STEP } from '../src/world/street-skin';
import { open } from './route-kit';

// 3つめは、区画の境目のすぐ先に道がある所
test('家の前の敷き物は、道の上に出ない', async () => {
  const { w } = await open();
  const bad = new Set<string>();
  let n = 0;
  for (const [cx, cz] of [[-1244, 11924], [-1480, 11219], [-1450, 10890]]) {
    await w.load!(cx, cz);
    const v = new Vector3();
    w.root.updateMatrixWorld(true);
    w.root.traverse((o) => {
      if (!(o instanceof Mesh)) return;
      const { position, normal, uv } = o.geometry.attributes;
      if (!uv || !normal) return;
      for (let i = 0; i < uv.count; i++) {
        const f = Math.floor(uv.getX(i) / STEP);
        if (f < SKIN.gravel || f > SKIN.slab || normal.getY(i) < 0.9) continue;
        v.fromBufferAttribute(position, i).applyMatrix4(o.matrixWorld);
        if (Math.hypot(v.x - cx, v.z - cz) > 150) continue;
        n++;
        if (w.ground.surface(v.x, v.z).kind === 'road') bad.add(`${v.x.toFixed(1)},${v.z.toFixed(1)}`);
      }
    });
  }
  expect(n).toBeGreaterThan(150);
  expect([...bad], [...bad].join(' / ')).toEqual([]);
}, 60000);

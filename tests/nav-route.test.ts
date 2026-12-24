import './canvas';
import { expect, test } from 'vitest';
import { Router } from '../src/nav/router';
import { open } from './route-kit';

test('足立〜野田のどの道順も、街のデータがある所だけを通り、通行止めや建物に当たらない', async () => {
  const { ix, w } = await open();
  const router = new Router(w.lanes!);
  const tiles = new Set(ix.tiles.map(([i, j]) => `${i},${j}`));
  // 道順は重なりが多いので、同じ点は一度だけ調べる
  const points = new Map<string, Map<string, [number, number]>>();
  for (const p of w.map!.places) {
    const field = router.field(p);
    for (const s of w.spawns) {
      const path = router.path(field, s.x, s.z, s.yaw);
      expect(path, `${s.name} → ${p.name}`).not.toBeNull();
      path!.x.forEach((x, k) => {
        const z = path!.z[k];
        const id = `${Math.floor(x / ix.tile)},${Math.floor(z / ix.tile)}`;
        if (!points.has(id)) points.set(id, new Map());
        points.get(id)!.set(`${x.toFixed(1)},${z.toFixed(1)}`, [x, z]);
      });
    }
  }
  expect([...points.keys()].filter((id) => !tiles.has(id))).toEqual([]);
  const hit = new Set<string>();
  for (const [id, list] of points) {
    const [i, j] = id.split(',').map(Number);
    await w.load!((i + 0.5) * ix.tile, (j + 0.5) * ix.tile);
    for (const [x, z] of list.values()) for (const c of w.grid!.near(x, z, 3, [])) {
      const [dx, dz] = [x - c.x, z - c.z];
      const u = Math.abs(dx * Math.cos(c.rot) - dz * Math.sin(c.rot)) - c.hx;
      const v = Math.abs(dx * Math.sin(c.rot) + dz * Math.cos(c.rot)) - c.hz;
      if (Math.hypot(Math.max(u, 0), Math.max(v, 0)) - c.r < 0.8) hit.add(`${c.label} ${c.x.toFixed(0)},${c.z.toFixed(0)}`);
    }
  }
  expect([...hit]).toEqual([]);
}, 180000);

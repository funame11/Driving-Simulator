import './canvas';
import { readFileSync } from 'node:fs';
import { Texture } from 'three';
import { expect, test } from 'vitest';
import { Router } from '../src/nav/router';
import { TrafficSim } from '../src/traffic/sim';
import { Materials } from '../src/world/materials';
import { buildRoute } from '../src/world/route';
import { parseIndex, type RouteSource } from '../src/world/route-data';

const read = async (n: string) => new Uint8Array(readFileSync(new URL(`../public/route/${n}`, import.meta.url)));
export const source: RouteSource = { index: () => read('index.bin'), names: () => read('names.bin'), map: () => read('map.bin'), bin: (i, j) => read(`${i}_${j}.bin`), photo: async () => null, walls: (i, j) => read(`${i}_${j}.wall.bin`), wallPhoto: async () => new Texture() };
export const open = async () => ({ ix: await parseIndex(await source.index()), w: await buildRoute(new Materials(), source) });

/** 長い道を part 個に分けた k 番目の区画で、車線の上に物がないか調べる */
export const laneTest = (k: number, part: number) =>
  test('車線はどこも車道の上にあり、柱や建物が出ていない', async () => {
    const { ix, w } = await open();
    const off: string[] = [];
    const hit = new Set<string>();
    // 区画ごとに読み込んで、その中の車線を調べる
    const byTile = new Map<string, [number, number][]>();
    for (const l of w.lanes!.lanes) for (let i = 0; i < l.x.length; i += 2) {
      const q = `${Math.floor(l.x[i] / ix.tile)},${Math.floor(l.z[i] / ix.tile)}`;
      byTile.set(q, [...(byTile.get(q) ?? []), [l.x[i], l.z[i]]]);
    }
    const rows = [...byTile].map(([q, pts]) => ({ q: q.split(',').map(Number), pts })).sort((a, b) => a.q[1] - b.q[1] || a.q[0] - b.q[0]);
    for (const { q: [i, j], pts } of rows.slice(Math.floor((rows.length * k) / part), Math.floor((rows.length * (k + 1)) / part))) {
      await w.load!((i + 0.5) * ix.tile, (j + 0.5) * ix.tile);
      for (const [x, z] of pts) {
        // 路面に、車が跳ねるような段差がない
        for (const [u, v] of [[0.5, 0], [0, 0.5]]) if (Math.abs(w.ground.height(x + u, z + v) - w.ground.height(x, z)) > 0.07) hit.add(`段差 ${x.toFixed(0)},${z.toFixed(0)}`);
        if ([-0.7, 0, 0.7].some((o) => w.ground.surface(x + o, z).kind !== 'road' || w.ground.surface(x, z + o).kind !== 'road')) off.push(`${x.toFixed(0)},${z.toFixed(0)}`);
        for (const c of w.grid!.near(x, z, 3, [])) {
          const [dx, dz] = [x - c.x, z - c.z];
          const u = Math.abs(dx * Math.cos(c.rot) - dz * Math.sin(c.rot)) - c.hx;
          const v = Math.abs(dx * Math.sin(c.rot) + dz * Math.cos(c.rot)) - c.hz;
          if (c.label !== '通行止め' && c.label !== '街の端' && Math.hypot(Math.max(u, 0), Math.max(v, 0)) - c.r < 0.9) hit.add(`${c.label} ${c.x.toFixed(0)},${c.z.toFixed(0)}`);
        }
      }
    }
    const bad = [...off, ...hit];
    expect(bad, bad.join(' / ')).toEqual([]);
  }, 180000);


/** 出発地点のまわりを走る車を見張る */
export const trafficTest = (list: number[]) =>
  test.each(list)('他の車が、出発地点 %i のまわりを、追突も信号無視も立ち往生もせずに走り続ける', async (spawn) => {
    const { w } = await open();
    const s = w.spawns[spawn];
    const sim = new TrafficSim(w.lanes!, w.signals, w.traffic, s, undefined, w.roam);
    w.signals!.time = 0;
    const at = { x: s.x, z: s.z, dx: 0, dz: 1, speed: 0, length: 4, width: 1.7, blinker: 0 as const };
    // プレイヤーは、近くの、どの車線からも離れたところから見ているだけにする
    const clear = (x: number, z: number) => w.lanes!.lanes.every((l) => l.x.every((u, i) => Math.hypot(u - x, l.z[i] - z) > 14));
    for (let a = 0; !clear(at.x, at.z); a++) [at.x, at.z] = [s.x + Math.cos(a) * (20 + a * 2), s.z + Math.sin(a) * (20 + a * 2)];
    expect(sim.cars.length).toBeGreaterThan(15);
    let [worst, overlaps, ran, far] = [0, 0, 0, 0];
    const dt = 1 / 30;
    for (let t = 0; t < 420; t += dt) {
      w.signals!.time += dt;
      const before = sim.cars.map((c) => ({ l: c.lane, next: c.next, out: c.s + c.length / 2 > c.lane.len }));
      sim.update(dt, at);
      sim.cars.forEach((c, i) => {
        worst = Math.max(worst, c.stuck);
        // 車の前の端が、赤信号の停止線を越えたか
        const { l, next, out } = before[i];
        if (!out && next && l.signal >= 0 && !l.clear && (c.lane === next || (c.lane === l && c.s + c.length / 2 > l.len)) && w.signals!.state(l.signal) === 'r' && w.signals!.remaining(l.signal) < 24.4) ran++;
        far = Math.max(far, Math.hypot(c.x - at.x, c.z - at.z));
      });
      if (Math.round(t / dt) % 15 === 0)
        for (let a = 0; a < sim.cars.length; a++) for (let b = a + 1; b < sim.cars.length; b++) if (Math.hypot(sim.cars[a].x - sim.cars[b].x, sim.cars[a].z - sim.cars[b].z) < 1.9) overlaps++;
    }
    expect(overlaps, '重なり').toBe(0);
    expect(ran, '信号無視').toBe(0);
    expect(worst, '最長の停止時間').toBeLessThan(130);
    expect(far, '車の広がり').toBeLessThan(w.roam! + 350);
  }, 60000);

/** 出発位置と行き先の、すべての組の道順を調べる。物に当たらないかは、区画を part 個に分けた k 番目だけを見る */
export const navTest = (k: number, part: number) =>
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
        path!.x.forEach((x, n) => {
          const z = path!.z[n];
          const id = `${Math.floor(x / ix.tile)},${Math.floor(z / ix.tile)}`;
          if (!points.has(id)) points.set(id, new Map());
          points.get(id)!.set(`${x.toFixed(1)},${z.toFixed(1)}`, [x, z]);
        });
      }
    }
    expect([...points.keys()].filter((id) => !tiles.has(id))).toEqual([]);
    const hit = new Set<string>();
    // となりの区画から順に読み込む
    const rows = [...points].map(([id, list]) => ({ q: id.split(',').map(Number), list })).sort((a, b) => a.q[1] - b.q[1] || a.q[0] - b.q[0]);
    for (const { q: [i, j], list } of rows.slice(Math.floor((rows.length * k) / part), Math.floor((rows.length * (k + 1)) / part))) {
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

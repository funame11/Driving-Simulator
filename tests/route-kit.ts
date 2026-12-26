import './canvas';
import { readFileSync } from 'node:fs';
import { Texture } from 'three';
import { expect, test } from 'vitest';
import { Router } from '../src/nav/router';
import { PeopleSim } from '../src/traffic/people';
import { TrafficSim } from '../src/traffic/sim';
import { Materials } from '../src/world/materials';
import { buildRoute } from '../src/world/route';
import { parseIndex, type RouteSource } from '../src/world/route-data';

const read = async (n: string) => new Uint8Array(readFileSync(new URL(`../public/route/${n}`, import.meta.url)));
export const source: RouteSource = { index: () => read('index.bin'), names: () => read('names.bin'), roofs: () => read('roof.bin'), map: () => read('map.bin'), bin: (i, j) => read(`${i}_${j}.bin`), photo: async () => null, walls: (i, j) => read(`${i}_${j}.wall.bin`), wallPhoto: async () => new Texture() };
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
          if (c.label !== '街の端' && Math.hypot(Math.max(u, 0), Math.max(v, 0)) - c.r < 0.9) hit.add(`${c.label} ${c.x.toFixed(0)},${c.z.toFixed(0)}`);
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
  test('関東の街のどの道順も、街のデータがある所だけを通り、柱や建物に当たらない', async () => {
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

/** 出発地点のまわりの歩行者と自転車を、他の車と一緒に動かして見張る */
export const peopleTest = (list: [string, number, number][]) =>
  test.each(list)('%s：人は歩道と横断歩道だけを通り、信号を守り、車にひかれない', async (_, x0, z0) => {
    const { w } = await open();
    // 車の通り道をふさがない所から見る
    let [x, z] = [x0, z0];
    for (let a = 0; w.lanes!.lanes.some((l) => l.x.some((u, i) => Math.hypot(u - x, l.z[i] - z) < 14)); a++) [x, z] = [x0 + Math.cos(a) * (20 + a * 2), z0 + Math.sin(a) * (20 + a * 2)];
    await w.load!(x, z);
    const map = w.walk!;
    const eye = { x, z };
    const sim = new PeopleSim(map, 60, 12, 150, eye);
    const cars = new TrafficSim(w.lanes!, w.signals, w.traffic, eye, undefined, w.roam);
    cars.crossings = sim.crossings;
    const bad = new Set<string>();
    const at = (p: { x: number; z: number }) => `${p.x.toFixed(0)},${p.z.toFixed(0)}`;
    let [crossed, on, n, moved, jump, held, stuck] = [0, 0, 0, 0, 0, 0, 0];
    const dt = 1 / 30;
    for (let t = 0; t < 150; t += dt) {
      w.signals!.time += dt;
      const before = sim.people.map((p) => ({ x: p.x, z: p.z, on: p.on, state: p.state, edge: p.edge }));
      cars.update(dt, { ...eye, dx: 0, dz: 1, speed: 0, length: 0, width: 0, blinker: 0 });
      sim.update(dt, eye, null, cars.cars);
      for (const c of cars.cars) stuck = Math.max(stuck, c.stuck);
      const look = Math.round(t / dt) % 10 === 0;
      sim.people.forEach((p, i) => {
        const b = before[i];
        if (!p.on || !b.on) return;
        const d = Math.hypot(p.x - b.x, p.z - b.z);
        // 遠くで使い直したとき以外は、飛ばない
        if (d > 0.3 && Math.hypot(b.x - x, b.z - z) < 150) jump++;
        if (d < 5) moved += d;
        if (b.state === 'wait' && p.state === 'cross') {
          crossed++;
          if (p.zebra!.group >= 0 && w.signals!.state(p.zebra!.group) !== 'r') bad.add(`信号無視 ${at(p)}`);
        }
        if (!look) return;
        n++;
        if (p.state === 'wait') held++;
        if (p.state !== 'cross' && w.lanes!.close(p.x, p.z, 1.3)) bad.add(`車道 ${p.state} ${at(p)}`);
        if (p.state !== 'cross' && !map.free(p.x, p.z, 0.05)) bad.add(`物の中 ${p.state} ${at(p)}`);
        // 車の形に、体の中心が入っていないか
        for (const c of cars.cars) {
          const [u, v] = [p.x - c.x, p.z - c.z];
          if (Math.abs(u * Math.cos(c.yaw) - v * Math.sin(c.yaw)) < 0.95 && Math.abs(u * Math.sin(c.yaw) + v * Math.cos(c.yaw)) < c.length / 2 + 0.1) bad.add(`車と重なる ${p.state} ${at(p)} 車 ${c.v.toFixed(1)}`);
        }
      });
      if (look) on += sim.people.filter((p) => p.on).length;
    }
    const note = `出ている割合 ${(on / (450 * sim.people.length)).toFixed(2)}、横断 ${crossed} 回、平均の速さ ${(moved / (n / 3)).toFixed(2)}、待ち ${(held / n).toFixed(2)}`;
    expect([...bad]).toEqual([]);
    expect(jump, '飛んだ回数').toBe(0);
    expect(stuck, '車の最長の停止時間').toBeLessThan(60);
    expect(on / (450 * sim.people.length), note).toBeGreaterThan(0.75);
    expect(crossed, note).toBeGreaterThan(0);
  }, 90000);

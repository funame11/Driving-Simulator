import './canvas';
import { readFileSync } from 'node:fs';
import { beforeAll, describe, expect, test } from 'vitest';
import { CARS, carById } from '../src/physics/specs';
import { Vehicle } from '../src/physics/vehicle';
import { TrafficSim } from '../src/traffic/sim';
import { LESSONS } from '../src/lessons';
import { Materials } from '../src/world/materials';
import { buildRoute } from '../src/world/route';
import { parseIndex, type RouteIndex, type RouteSource } from '../src/world/route-data';
import type { World } from '../src/world/types';

const read = async (n: string) => new Uint8Array(readFileSync(new URL(`../public/route/${n}`, import.meta.url)));
const source: RouteSource = { index: () => read('index.bin'), bin: (i, j) => read(`${i}_${j}.bin`), photo: async () => null };

let w: World;
let ix: RouteIndex;
beforeAll(async () => {
  ix = await parseIndex(await source.index());
  w = await buildRoute(new Materials(), source);
});

describe('野田', () => {
  test('練習の一覧と、出発位置の名前がそろっている', () => {
    expect(LESSONS.route.map((l) => l.spot)).toEqual(w.spawns.map((s) => s.name));
  });

  test('どの開始位置も道路の上で、どの車種でも何にもぶつからない', async () => {
    for (const s of w.spawns) {
      await w.load!(s.x, s.z);
      expect(w.ground.surface(s.x, s.z).kind, s.name).toBe('road');
      for (const c of CARS) {
        const v = new Vehicle(c);
        v.place(s.x, s.z, s.yaw, w.ground);
        const near = w.grid!.near(v.pos.x, v.pos.z, 8, []);
        for (let i = 0; i < 40; i++) v.advance(1 / 60, w.ground, near);
        expect(v.impact, `${s.name} ${c.name}`).toBeNull();
        expect(Math.abs(v.kmh), `${s.name} ${c.name}`).toBeLessThan(0.3);
      }
    }
  }, 60000);

  test('車線はどこも車道の上にあり、柱や建物が出ていない', async () => {
    const off: string[] = [];
    const hit = new Set<string>();
    // 区画ごとに読み込んで、その中の車線を調べる
    const byTile = new Map<string, [number, number][]>();
    for (const l of w.lanes!.lanes) for (let i = 0; i < l.x.length; i += 2) {
      const k = `${Math.floor(l.x[i] / ix.tile)},${Math.floor(l.z[i] / ix.tile)}`;
      byTile.set(k, [...(byTile.get(k) ?? []), [l.x[i], l.z[i]]]);
    }
    for (const [k, pts] of byTile) {
      const [i, j] = k.split(',').map(Number);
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
    expect([...off, ...hit]).toEqual([]);
  }, 180000);

  test.each([0, 1, 2, 3, 4])('他の車が、出発地点 %i のまわりを、追突も信号無視も立ち往生もせずに走り続ける', (spawn) => {
    const s = w.spawns[spawn];
    const sim = new TrafficSim(w.lanes!, w.signals, w.traffic, s, undefined, w.roam);
    w.signals!.time = 0;
    const at = { x: s.x, z: s.z, dx: 0, dz: 1, speed: 0, length: 4, width: 1.7, blinker: 0 as const };
    expect(sim.cars.length).toBeGreaterThan(15);
    let [worst, overlaps, ran, far] = [0, 0, 0, 0];
    const dt = 1 / 30;
    for (let t = 0; t < 420; t += dt) {
      w.signals!.time += dt;
      const before = sim.cars.map((c) => c.lane);
      // プレイヤーは道の外から見ているだけにする
      sim.update(dt, { ...at, x: at.x + 60 });
      sim.cars.forEach((c, i) => {
        worst = Math.max(worst, c.stuck);
        const l = before[i];
        if (c.lane !== l && l.signal >= 0 && l.next.some((n) => w.lanes!.lanes[n] === c.lane) && w.signals!.state(l.signal) === 'r' && w.signals!.remaining(l.signal) < (c.lane.turn > 0 ? 22.5 : 24)) ran++;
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

  test('標高どおりに高低差があり、急な段差はない', () => {
    const main = ix.edges.filter((e) => e.big);
    const h = main.flatMap((e) => [...e.h]);
    expect(Math.max(...h) - Math.min(...h)).toBeGreaterThan(8);
    for (const e of ix.edges) for (let i = 1; i < e.h.length; i++) expect(Math.abs(e.h[i] - e.h[i - 1]) / (e.s[i] - e.s[i - 1])).toBeLessThan(0.09);
  });

  test('車を止めたまま区画がそろい、離れると捨てられる', async () => {
    const [a, b] = [w.spawns[0], w.spawns[4]];
    await w.load!(a.x, a.z);
    expect(w.follow!(a.x, a.z)).toBe(true);
    expect(w.follow!(b.x, b.z)).toBe(false);
    await w.load!(b.x, b.z);
    expect(w.follow!(b.x, b.z)).toBe(true);
    expect(w.grid!.near(a.x, a.z, 30, []).filter((c) => c.label !== '信号機の柱')).toEqual([]);
  }, 60000);

  test('野田橋の上り坂を、軽自動車でも上れる', async () => {
    const s = w.spawns[3];
    await w.load!(s.x, s.z);
    const v = new Vehicle(carById('kei'));
    v.place(s.x, s.z, s.yaw, w.ground);
    v.input.brake = 0.4;
    v.power.startEngine();
    for (let i = 0; i < 90; i++) v.advance(1 / 60, w.ground, []);
    v.tryShift('D');
    v.input.parkingBrake = false;
    v.input.brake = 0;
    v.input.throttle = 0.3;
    for (let i = 0; i < 240; i++) v.advance(1 / 60, w.ground, []);
    expect(v.kmh).toBeGreaterThan(12);
  }, 60000);
});

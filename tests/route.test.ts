import './canvas';
import { Mesh, type Material } from 'three';
import { beforeAll, describe, expect, test } from 'vitest';
import { CARS, carById } from '../src/physics/specs';
import { Vehicle } from '../src/physics/vehicle';
import { LESSONS } from '../src/lessons';
import { Materials } from '../src/world/materials';
import { buildRoute } from '../src/world/route';
import { loadTile, parseIndex, type RouteIndex } from '../src/world/route-data';
import type { World } from '../src/world/types';
import { source } from './route-kit';

let w: World;
let ix: RouteIndex;
beforeAll(async () => {
  ix = await parseIndex(await source.index());
  w = await buildRoute(new Materials(), source);
});

describe('足立〜野田', () => {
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

  test('綾瀬駅のまわりの建物には、遠くで見せる写真の壁が、描いた建物と同じ場所に付く', async () => {
    expect(ix.walls!.length).toBeGreaterThan(5);
    const s = w.spawns[0];
    await w.load!(s.x, s.z);
    w.root.updateMatrixWorld(true);
    const photos: Mesh[] = [];
    w.root.traverse((o) => { if (o instanceof Mesh && (o.material as Material).customProgramCacheKey() === 'photo-wall') photos.push(o); });
    expect(photos.length).toBeGreaterThan(2);
    // 1棟ごとに、写真の壁の範囲の中に、描いた建物の当たり判定がある
    let [hit, all] = [0, 0];
    for (const [i, j] of ix.walls!) {
      const t = await loadTile(source, i, j, ix.tile, true);
      const [P, count, own, B] = [t.walls!.get('P'), t.walls!.get('count'), t.walls!.get('own'), t.get('bldg')];
      for (let b = 0, at = 0; b < own.length; b++) {
        const box = [Infinity, -Infinity, Infinity, -Infinity];
        for (const end = at + count[b]; at < end; at++) {
          box[0] = Math.min(box[0], P[at * 3]); box[1] = Math.max(box[1], P[at * 3]);
          box[2] = Math.min(box[2], P[at * 3 + 2]); box[3] = Math.max(box[3], P[at * 3 + 2]);
        }
        const [x, z] = [B[own[b] * 9], B[own[b] * 9 + 1]];
        all++;
        if (x > box[0] && x < box[1] && z > box[2] && z < box[3]) hit++;
      }
    }
    expect(all).toBeGreaterThan(200);
    expect(hit).toBe(all);
  }, 60000);

  test('標高どおりに高低差があり、急な段差はない', () => {
    const main = ix.edges.filter((e) => e.big);
    const h = main.flatMap((e) => [...e.h]);
    expect(Math.max(...h) - Math.min(...h)).toBeGreaterThan(8);
    for (const e of ix.edges) for (let i = 1; i < e.h.length; i++) expect(Math.abs(e.h[i] - e.h[i - 1]) / (e.s[i] - e.s[i - 1])).toBeLessThan(0.1);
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

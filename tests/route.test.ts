import './canvas';
import { readFileSync } from 'node:fs';
import { beforeAll, describe, expect, test } from 'vitest';
import { CARS, carById } from '../src/physics/specs';
import { Vehicle } from '../src/physics/vehicle';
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

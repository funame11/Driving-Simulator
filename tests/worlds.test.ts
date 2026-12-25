import './canvas';
import { describe, expect, test } from 'vitest';
import { CARS, carById } from '../src/physics/specs';
import { ColliderGrid } from '../src/physics/ground';
import { Vehicle } from '../src/physics/vehicle';
import { TrafficSim } from '../src/traffic/sim';
import { Materials } from '../src/world/materials';
import { buildCity } from '../src/world/city';
import { buildGinza } from '../src/world/ginza';
import { parseGinza } from '../src/world/ginza-data';
import { buildParking } from '../src/world/parking';
import { buildSchool } from '../src/world/school';
import { buildSuburb } from '../src/world/suburb';
import { ginzaBytes } from './ginza-kit';

const ginza = await parseGinza(ginzaBytes);
const worlds = [buildSchool, buildParking, buildCity, buildSuburb, (m: Materials) => buildGinza(m, ginza)].map((f) => f(new Materials()));

describe.each(worlds.map((w) => [w.name, w] as const))('%s', (_n, w) => {
  test('どの開始位置も道路の上で、どの車種でも何にもぶつからない', () => {
    const grid = new ColliderGrid(w.colliders);
    for (const s of w.spawns) for (const c of CARS) {
      const v = new Vehicle(c);
      v.place(s.x, s.z, s.yaw, w.ground);
      expect(w.ground.surface(s.x, s.z).kind, s.name).toBe('road');
      const near = grid.near(v.pos.x, v.pos.z, 8, []);
      for (let i = 0; i < 40; i++) v.advance(1 / 60, w.ground, near);
      expect(v.impact, `${s.name} ${c.name}`).toBeNull();
      expect(Math.abs(v.kmh), `${s.name} ${c.name}`).toBeLessThan(0.3);
    }
  });

  test('他の車が、追突も信号無視も立ち往生もせずに走り続ける', () => {
    const sim = new TrafficSim(w.lanes!, w.signals, w.traffic, w.spawns[0]);
    expect(sim.cars.length).toBeGreaterThanOrEqual(Math.min(w.traffic, 1));
    const moved = sim.cars.map(() => 0);
    let worst = 0;
    let overlaps = 0;
    let ran = 0;
    const dt = 1 / 30;
    for (let t = 0; t < 420; t += dt) {
      w.signals && (w.signals.time += dt);
      const before = sim.cars.map((c) => ({ l: c.lane, next: c.next, out: c.s + c.length / 2 > c.lane.len }));
      sim.update(dt, null);
      sim.cars.forEach((c, i) => {
        moved[i] += c.v * dt;
        worst = Math.max(worst, c.stuck);
        // 車の前の端が、赤信号の停止線を越えたか（青のうちに中へ進んで待つ右折車は、越えたあとなので数えない）
        const { l, next, out } = before[i];
        if (!out && next && l.signal >= 0 && (c.lane === next || (c.lane === l && c.s + c.length / 2 > l.len)) && w.signals!.state(l.signal) === 'r' && w.signals!.remaining(l.signal) < 24.4) ran++;
      });
      if (Math.round(t / dt) % 15 === 0)
        for (let a = 0; a < sim.cars.length; a++) for (let b = a + 1; b < sim.cars.length; b++) if (Math.hypot(sim.cars[a].x - sim.cars[b].x, sim.cars[a].z - sim.cars[b].z) < 1.9) overlaps++;
    }
    expect(overlaps, '重なり').toBe(0);
    expect(ran, '信号無視').toBe(0);
    expect(worst, '最長の停止時間').toBeLessThan(110);
    expect(Math.min(...moved)).toBeGreaterThan(200);
  }, 30000);
});

test('他の車は、道をふさいで止まっているプレイヤーの手前で止まる', () => {
  const w = worlds[3];
  const lane = w.lanes!.lanes[4];
  const sim = new TrafficSim(w.lanes!, null, 40, { x: 9999, z: 0 });
  const i = 200;
  const dx = (lane.x[i + 1] - lane.x[i]) / (lane.s[i + 1] - lane.s[i]);
  const dz = (lane.z[i + 1] - lane.z[i]) / (lane.s[i + 1] - lane.s[i]);
  const p = { x: lane.x[i], z: lane.z[i], dx, dz, speed: 0, length: 4, width: 1.7, blinker: 0 as const };
  for (const c of sim.cars) if (Math.hypot(c.x - p.x, c.z - p.z) < 40) c.s = (c.s + 120) % c.lane.len;
  let min = 1e9;
  for (let t = 0; t < 90; t += 1 / 30) {
    sim.update(1 / 30, p);
    for (const c of sim.cars) if (c.lane === lane) min = Math.min(min, Math.hypot(c.x - p.x, c.z - p.z));
  }
  expect(min).toBeGreaterThan(3.6);
  expect(min).toBeLessThan(12);
});

test('銀座の車線は、どこも実際の車道の上にある', () => {
  const w = worlds[4];
  const off: string[] = [];
  for (const l of w.lanes!.lanes) for (let i = 0; i < l.x.length; i += 4) {
    const [x, z] = [l.x[i], l.z[i]];
    if (Math.abs(x) > 330 || Math.abs(z) > 330) continue;
    if ([-0.75, 0, 0.75].some((o) => w.ground.surface(x + o, z).kind !== 'road' || w.ground.surface(x, z + o).kind !== 'road')) off.push(`${x.toFixed(0)},${z.toFixed(0)}`);
  }
  expect(off).toEqual([]);
});

test('銀座の車線の上に、柱や建物が出ていない', () => {
  const w = worlds[4];
  const grid = new ColliderGrid(w.colliders);
  const hit = new Set<string>();
  for (const l of w.lanes!.lanes) for (let i = 0; i < l.x.length; i += 2) for (const c of grid.near(l.x[i], l.z[i], 3, [])) {
    if (c.label === '街の端') continue;
    const [dx, dz] = [l.x[i] - c.x, l.z[i] - c.z];
    const u = Math.abs(dx * Math.cos(c.rot) - dz * Math.sin(c.rot)) - c.hx;
    const v = Math.abs(dx * Math.sin(c.rot) + dz * Math.cos(c.rot)) - c.hz;
    if (Math.hypot(Math.max(u, 0), Math.max(v, 0)) - c.r < 0.9) hit.add(`${c.label} ${c.x.toFixed(0)},${c.z.toFixed(0)}`);
  }
  for (const c of w.colliders) if (c.r && w.ground.surface(c.x, c.z).kind !== 'walk') hit.add(`車道の${c.label} ${c.x.toFixed(0)},${c.z.toFixed(0)}`);
  expect([...hit]).toEqual([]);
});

test('坂道コースの頂上は、ふもとより1.5mほど高い', () => {
  const g = worlds[0].ground;
  expect(g.height(-31, 18) - g.height(-56, 18)).toBeCloseTo(1.5, 1);
});

test('高速道路へ入口ランプから軽いアクセルで進んでも、段差で止まらない', () => {
  const w = worlds[3];
  const s = w.spawns[1];
  const v = new Vehicle(carById('compact'));
  v.place(s.x, s.z, s.yaw, w.ground);
  v.input.brake = 0.4;
  v.power.startEngine();
  for (let i = 0; i < 90; i++) v.advance(1 / 60, w.ground, []);
  v.tryShift('D');
  v.input.parkingBrake = false;
  v.input.brake = 0;
  v.input.throttle = 0.12;
  let top = 0;
  for (let i = 0; i < 300; i++) {
    v.advance(1 / 60, w.ground, []);
    top = Math.max(top, v.kmh);
  }
  expect(top).toBeGreaterThan(8);
});

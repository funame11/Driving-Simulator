import { describe, expect, test } from 'vitest';
import { box } from '../src/physics/ground';
import { CARS, carById } from '../src/physics/specs';
import { Vehicle } from '../src/physics/vehicle';
import { flat, ready, run, slope } from './drive';

const cruise = (v: Vehicle, kmh: number, sec: number) =>
  run(v, sec, flat, () => {
    v.input.brake = 0;
    v.input.throttle = Math.max(0, Math.min(1, (kmh - v.kmh) * 0.08));
  });

describe.each(CARS.map((c) => [c.id, c] as const))('%s', (id, spec) => {
  test('ブレーキを離すとクリープでゆっくり進む', () => {
    const v = ready(id);
    expect(Math.abs(v.kmh)).toBeLessThan(0.05);
    v.input.brake = 0;
    run(v, 15);
    expect(v.kmh).toBeGreaterThan(4);
    expect(v.kmh).toBeLessThan(9);
  });

  test('0-100km/h 加速がそのクラスの車らしい', () => {
    const v = ready(id);
    v.input.brake = 0;
    v.input.throttle = 1;
    const t = run(v, 40, flat, () => v.kmh >= 100);
    const [min, max] = { sports: [5.5, 7.5], ev: [7, 9.5], kei: [14, 20], truck: [13, 22] }[id] ?? [8.5, 12];
    expect(t).toBeGreaterThan(min);
    expect(t).toBeLessThan(max);
  });

  test('100km/hからの急ブレーキで、真っすぐ止まる', () => {
    const v = ready(id);
    cruise(v, 102, 40);
    run(v, 20, flat, () => { v.input.throttle = 1; return v.kmh >= 100; });
    v.input.throttle = 0;
    v.input.brake = 1;
    const from = v.odo;
    run(v, 15, flat, () => v.kmh < 0.2);
    expect(v.odo - from).toBeGreaterThan(34);
    expect(v.odo - from).toBeLessThan(56);
    expect(Math.abs(v.pos.x)).toBeLessThan(0.3);
    run(v, 2);
    expect(Math.abs(v.kmh)).toBeLessThan(0.05);
  });

  test('最小回転半径が諸元どおり', () => {
    const v = ready(id);
    v.input.steerHold = -99;
    run(v, 2);
    v.input.brake = 0;
    let lo = 1e9;
    let hi = -1e9;
    run(v, 40, flat, (t) => {
      if (t < 8) return;
      const w = v.wheels[0]; // 右旋回なので左前輪が最も外側
      const p = v.toWorld(v.pos.clone().set(w.x, 0, w.z), v.pos.clone());
      lo = Math.min(lo, p.x);
      hi = Math.max(hi, p.x);
    });
    expect((hi - lo) / 2).toBeCloseTo(spec.minTurnRadius, 0);
    expect(Math.abs((hi - lo) / 2 - spec.minTurnRadius)).toBeLessThan(0.15);
  });

  test('坂道でブレーキを踏めば動かない', () => {
    const hill = slope(0.12);
    const v = ready(id, hill);
    const z = v.pos.z;
    run(v, 6, hill);
    expect(Math.abs(v.pos.z - z)).toBeLessThan(0.01);
  });

  test('坂道でPまたはパーキングブレーキだけでも動かない', () => {
    const hill = slope(0.1);
    const v = ready(id, hill);
    v.input.parkingBrake = true;
    v.tryShift('N');
    v.input.brake = 0;
    run(v, 1, hill);
    const z = v.pos.z;
    run(v, 4, hill);
    expect(Math.abs(v.pos.z - z)).toBeLessThan(0.05);
  });

  test('走行中に手を離すとハンドルが中央へ戻る', () => {
    const v = ready(id);
    cruise(v, 30, 12);
    v.input.steerHold = 1.8;
    cruise(v, 30, 1.5);
    v.input.steerHold = null;
    cruise(v, 30, 4);
    expect(Math.abs(v.steerAngle)).toBeLessThan(0.35);
  });
});

describe('操作の手順', () => {
  test('ブレーキを踏まないとPから動かない。エンジン停止中も動かない', () => {
    const v = new Vehicle(carById('compact'));
    v.place(0, 0, 0, flat);
    v.input.brake = 0.5;
    expect(v.tryShift('D')).toContain('エンジン');
    v.power.startEngine();
    run(v, 1.5);
    v.input.brake = 0;
    expect(v.tryShift('D')).toContain('ブレーキ');
    v.input.brake = 0.5;
    expect(v.tryShift('D')).toBeNull();
    expect(v.power.gear).toBe('D');
  });

  test('走行中はPやRに入らない', () => {
    const v = ready('sedan');
    cruise(v, 30, 8);
    expect(v.tryShift('P')).not.toBeNull();
    expect(v.tryShift('R')).not.toBeNull();
    expect(v.power.gear).toBe('D');
  });

  test('Rでは後ろへ進む', () => {
    const v = ready('compact');
    expect(v.tryShift('R')).toBeNull();
    v.input.brake = 0;
    run(v, 5);
    expect(v.kmh).toBeLessThan(-3);
  });

  test('停車中はハンドルがその場に残る', () => {
    const v = ready('compact');
    v.input.steerHold = 5;
    run(v, 1.5);
    v.input.steerHold = null;
    run(v, 2);
    expect(v.steerAngle).toBeGreaterThan(4.8);
  });
});

test('雨の日は止まるまでの距離が伸びる', () => {
  const stop = (wet: number) => {
    const v = ready('compact');
    v.wet = wet;
    run(v, 30, flat, () => { v.input.brake = 0; v.input.throttle = 1; return v.kmh >= 60; });
    v.input.throttle = 0;
    v.input.brake = 1;
    const o = v.odo;
    run(v, 15, flat, () => v.kmh < 0.2);
    return v.odo - o;
  };
  expect(stop(0.7)).toBeGreaterThan(stop(1) * 1.25);
});

test('壁に当たると止まり、突き抜けない', () => {
  const v = ready('compact');
  const wall = box(0, -30, 5, 0.3, 0, '壁');
  v.input.brake = 0;
  v.input.throttle = 0.5;
  for (let t = 0; t < 10; t += 1 / 60) v.advance(1 / 60, flat, [wall]);
  const front = v.toWorld(v.pos.clone().set(0, 0, -v.spec.wheelbase / 2 - v.spec.frontOverhang), v.pos.clone());
  expect(front.z).toBeGreaterThan(-29.9);
  expect(v.impact?.label).toBe('壁');
});

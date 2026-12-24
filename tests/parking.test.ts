import './canvas';
import { describe, expect, it } from 'vitest';
import { LESSONS } from '../src/lessons';
import { CARS, type CarSpec } from '../src/physics/specs';
import { Vehicle } from '../src/physics/vehicle';
import { buildCity } from '../src/world/city';
import { Materials } from '../src/world/materials';
import { buildParking } from '../src/world/parking';
import { buildSchool } from '../src/world/school';
import { Adviser, findTarget, poseIn, reverseAdvice, type Advice } from '../src/world/stall';
import { buildSuburb } from '../src/world/suburb';
import type { Stall } from '../src/world/types';
import { flat } from './drive';

const stall: Stall = { x: 0, z: 0, yaw: 0, width: 2.5, length: 5 };
const midOf = (c: CarSpec) => c.length / 2 - c.frontOverhang - c.wheelbase / 2;

it('練習と出発位置が、同じ順に対応している', () => {
  for (const w of [buildSchool, buildParking, buildCity, buildSuburb].map((f) => f(new Materials()))) expect(LESSONS[w.id].map((l) => l.spot)).toEqual(w.spawns.map((s) => s.name));
}, 30_000); // 4つの場所をすべて組み立てるので、遅い環境では時間がかかる

/** 画面の助言どおりにハンドルを回しながら、ゆっくり下がる */
function follow(spec: CarSpec, off: number, along: number, tilt: number) {
  const v = new Vehicle(spec);
  const mid = midOf(spec);
  const yaw = (tilt * Math.PI) / 180;
  v.place(off - Math.sin(yaw) * mid, -along - Math.cos(yaw) * mid, yaw, flat);
  v.input.brake = 0.4;
  v.power.startEngine();
  for (let i = 0; i < 90; i++) v.advance(1 / 60, flat, []);
  v.tryShift('R');
  v.input.parkingBrake = false;
  const at = v.pos.clone();
  let retry = false;
  const adviser = new Adviser();
  let last: Advice | null = null;
  let since = 0;
  /** 読み終わらないうちに変わった助言の数。左右の言い直しは、とくに迷わせる */
  let hasty = 0;
  for (let t = 0; t < 40; t += 1 / 60) {
    v.origin(at);
    const p = poseIn(stall, spec, at.x, at.z, v.yaw, mid);
    const a = adviser.update(1 / 60, p, spec, v.steerAngle, v.limits.ratio, v.limits.maxWheelAngle);
    if (last && a.state !== 'done' && (a.turn !== last.turn || a.full !== last.full)) {
      if (t - since < (a.turn && a.turn === -last.turn ? 1.4 : 0.5)) hasty++;
      since = t;
    }
    last = a;
    if (a.state === 'done') return { p, retry, hasty };
    if (a.state === 'retry') retry = true;
    // 人が回す速さ（1秒に1回転ほど）で、言われた向きへ
    v.input.steerHold = null;
    const to = a.turn * (a.full ? v.limits.maxWheelAngle : Math.PI);
    v.input.steerRate = Math.max(-6, Math.min(6, (to - v.steerAngle) * 8));
    v.input.brake = Math.abs(v.kmh) > 3 ? 0.2 : 0;
    v.input.throttle = Math.abs(v.kmh) < 1.5 ? 0.06 : 0;
    v.advance(1 / 60, flat, []);
  }
  v.origin(at);
  return { p: poseIn(stall, spec, at.x, at.z, v.yaw, mid), retry, hasty };
}

describe('バック駐車の助言', () => {
  /** 枠の手前でよくある位置。右へのずれ [m]、枠の中央までの距離 [m]、傾き [度] */
  const usual: [number, number, number][] = [[0, 5, 0], [0.3, 6, 0], [-0.3, 6, 0], [-0.7, 6, 15], [0.7, 6, -15], [-1.6, 6.5, 30], [1.6, 6.5, -30], [-2.6, 6.5, 45], [2.6, 6.5, -45]];
  const cars = CARS.filter((c) => c.length < 5);
  it.each(cars.map((c) => [c.name, c] as const))('%s：言われたとおりに回すと、枠に入る', (_n, c) => {
    const bad: string[] = [];
    for (const [o, al, t] of usual) {
      const { p, retry, hasty } = follow(c, o, al, t);
      if (retry || hasty || !p.inside || Math.abs(p.tilt) > 5) bad.push(`右へ${o}m 手前${al}m 傾き${t}° → 左${p.left.toFixed(2)} 右${p.right.toFixed(2)} 傾き${p.tilt.toFixed(1)} 奥${p.remain.toFixed(2)} ${retry ? 'やり直し' : ''}${hasty ? ` すぐ変わる助言${hasty}` : ''}`);
    }
    expect(bad).toEqual([]);
  });
  it('はみ出したまま奥まで来たら、やり直しをすすめる', () => {
    const c = CARS[0];
    const l = new Vehicle(c).limits;
    expect(reverseAdvice(poseIn(stall, c, 0.9, -1 - midOf(c), 0, midOf(c)), c, 0, l.ratio, l.maxWheelAngle).state).toBe('retry');
  });
});

describe('ねらっている枠', () => {
  const c = CARS[0];
  const row = [-5, -2.5, 0, 2.5, 5].map((x): Stall => ({ x, z: 0, yaw: 0, width: 2.5, length: 5 }));
  it('まうしろの枠を選ぶ', () => expect(findTarget(row, c, 2.4, -6, 0, 0)!.stall.x).toBe(2.5));
  it('枠の奥のほうを向いているときや、遠いときは選ばない', () => {
    expect(findTarget(row, c, 0, -5, Math.PI, 0)).toBeNull();
    expect(findTarget(row, c, 0, -14, 0, 0)).toBeNull();
  });
  it('前に選んだ枠を、少しのずれでは変えない', () => {
    expect(findTarget(row, c, 1.35, -5, 0, 0)!.stall.x).toBe(2.5);
    expect(findTarget(row, c, 1.35, -5, 0, 0, row[2])!.stall.x).toBe(0);
  });
});

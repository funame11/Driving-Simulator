import './canvas';
import { expect, test } from 'vitest';
import { carById } from '../src/physics/specs';
import { Vehicle } from '../src/physics/vehicle';
import { turnBack } from '../src/turnback';
import { open } from './route-kit';

const { ix, w } = await open();
const near = (x: number, z: number, r: number) => w.grid!.near(x, z, r, []);
/** 物までの、いちばん短い距離 [m] */
const gap = (x: number, z: number) => Math.min(9, ...near(x, z, 3).map((c) => {
  const [dx, dz, cs, sn] = [x - c.x, z - c.z, Math.cos(c.rot), Math.sin(c.rot)];
  return Math.hypot(Math.max(Math.abs(dx * cs - dz * sn) - c.hx, 0), Math.max(Math.abs(dx * sn + dz * cs) - c.hz, 0)) - c.r;
}));
/** 道の終わり方。u は道の終わりへ向かう向き */
const ends = ix.nodes.flatMap((n, i) => {
  if (!n.end) return [];
  const e = ix.edges.find((q) => q.a === i || q.b === i)!;
  const [p, q] = e.b === i ? [e.x.length - 1, e.x.length - 4] : [0, 3];
  const [ux, uz] = [e.x[p] - e.x[q], e.z[p] - e.z[q]];
  const l = Math.hypot(ux, uz);
  return [{ x: e.x[p], z: e.z[p], ux: ux / l, uz: uz / l }];
});

test('車の流れがなくなる所にも通せんぼがなく、そのまま先へ走れる', async () => {
  // 街のまん中で、まっすぐ先にも道の面が 30 m 続く所を、広く選んで走る
  let ran = 0;
  for (let i = 0; i < ends.length && ran < 8; i += 7) {
    const { x, z, ux, uz } = ends[i];
    const at = (s: number, o = 0): [number, number] => [x + ux * s - uz * o, z + uz * s + ux * o];
    if ([0, 20, 40].some((s) => w.outside!(...at(s)))) continue;
    await w.load!(x, z);
    expect(near(x, z, 20).filter((c) => /通行止め|バリケード/.test(c.label))).toEqual([]);
    let open = true;
    for (let s = -8; s < 32; s++) for (const o of [-1.4, 0, 1.4]) open &&= w.ground.surface(...at(s, o)).kind === 'road' && gap(...at(s, o)) > 0.3;
    if (!open) continue;
    ran++;
    const v = new Vehicle(carById('kei'));
    v.place(...at(-5), Math.atan2(-ux, -uz), w.ground);
    v.power.startEngine();
    v.input.brake = 0.4;
    for (let k = 0; k < 60; k++) v.advance(1 / 60, w.ground, []);
    v.tryShift('D');
    v.input.parkingBrake = false;
    v.input.brake = 0;
    v.input.throttle = 0.35;
    for (let k = 0; k < 420 && (v.pos.x - x) * ux + (v.pos.z - z) * uz < 16; k++) v.advance(1 / 60, w.ground, near(v.pos.x, v.pos.z, 6));
    expect((v.pos.x - x) * ux + (v.pos.z - z) * uz, `${x.toFixed(0)},${z.toFixed(0)}`).toBeGreaterThan(15);
    expect(v.impact).toBeNull();
  }
  expect(ran).toBe(8);
}, 120000);

test('一方通行の道の端では、逆走にならないように、となりの反対向きの道へ移る', async () => {
  // 国道298号
  const at = { x: -4, z: 2771, yaw: Math.atan2(-0.96, -0.26) };
  await w.load!(at.x, at.z);
  const p = turnBack(at, carById('kei'), w, near);
  let best = Infinity;
  for (const l of w.lanes!.lanes) for (let i = 1; i < l.x.length; i++) {
    const [ux, uz] = [l.x[i] - l.x[i - 1], l.z[i] - l.z[i - 1]];
    if (-Math.sin(p.yaw) * ux - Math.cos(p.yaw) * uz > 0) best = Math.min(best, Math.hypot(l.x[i - 1] - p.x, l.z[i - 1] - p.z));
  }
  expect(best).toBeLessThan(0.5);
}, 60000);

test('街の端に着いた車は、来たほうを向いて、何にも触れない所に置かれる', async () => {
  const spec = carById('kei');
  let ran = 0;
  for (const { x, z, ux, uz } of ends) {
    // 端の手前 5 m まで走ってきたところ
    let s = 0;
    while (s < 60 && !w.outside!(x + ux * (s + 5), z + uz * (s + 5))) s++;
    if (s >= 60 || ran >= 8) continue;
    const at = { x: x + ux * s, z: z + uz * s, yaw: Math.atan2(-ux, -uz) };
    await w.load!(at.x, at.z);
    if (w.ground.surface(at.x, at.z).kind !== 'road') continue;
    ran++;
    const p = turnBack(at, spec, w, near);
    expect(-Math.sin(p.yaw) * ux - Math.cos(p.yaw) * uz, `${x.toFixed(0)},${z.toFixed(0)}`).toBeLessThan(-0.6);
    expect(Math.hypot(p.x - at.x, p.z - at.z)).toBeLessThan(48);
    expect(w.outside!(p.x, p.z)).toBe(false);
  }
  expect(ran).toBe(8);
}, 120000);

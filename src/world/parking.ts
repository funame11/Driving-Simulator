import { Group } from 'three';
import { box, circle, GRASS, ROAD, type Collider } from '../physics/ground';
import { LaneNet } from '../traffic/lanes';
import { Builder, still, type P3 } from './builder';
import { market } from './buildings';
import { building, Kit, WHITE } from './kit';
import { rng, type Materials } from './materials';
import { CAR_COLORS, parkedCar, placeCars } from './props';
import { Region, roundRect } from './region';
import { smooth, type Stall, type World } from './types';

const CURB = 0.13;

/** 駐車場：前向き・バック駐車の列、斜めの列、縦列駐車、柱のある屋根下の列 */
export function buildParking(m: Materials): World {
  const root = still(new Group());
  const b = new Builder(80);
  const k = new Kit(b, m);
  const colliders: Collider[] = [];
  const lamps: [number, number, number][] = [];
  const stalls: Stall[] = [];
  const r = rng(77);

  const reg = new Region(-60, -46, 60, 46);
  reg.box(-50, -37, 50, 30).box(-5, 25, 5, 46);
  for (const z of [-20, 1]) for (const s of [-1, 1]) reg.island(s < 0 ? -39 : 36.2, z - 4.9, s < 0 ? -36.2 : 39, z + 4.9, 1.2);
  reg.bake();

  // ---- 車止め（1mの升目で検索） ----
  const stops = new Map<number, [number, number, number, number][]>();
  const cell = (x: number, z: number) => Math.floor(x) * 4099 + Math.floor(z);
  const addStop = (x: number, z: number, yaw: number) => {
    const c = Math.cos(yaw);
    const s = Math.sin(yaw);
    for (const o of [-0.62, 0.62]) {
      const sx = x + o * c;
      const sz = z - o * s;
      b.box(m.concrete, sx, 0, sz, 0.55, 0.1, 0.13, { rot: yaw, color: 0xc9c8c2 });
      for (let i = -1; i <= 1; i++) for (let j = -1; j <= 1; j++) {
        const key = cell(sx + i, sz + j);
        const l = stops.get(key);
        if (l) l.push([sx, sz, c, s]);
        else stops.set(key, [[sx, sz, c, s]]);
      }
    }
  };
  const height = (x: number, z: number) => {
    let h = reg.curb(x, z, CURB);
    const l = stops.get(cell(x, z));
    if (l) for (const [sx, sz, c, s] of l) {
      const dx = x - sx;
      const dz = z - sz;
      const u = Math.abs(dx * c - dz * s) - 0.275;
      const v = Math.abs(dx * s + dz * c) - 0.02;
      h = Math.max(h, 0.1 * (1 - smooth(0, 0.07, Math.max(u, v))));
    }
    return h;
  };

  // ---- 地面 ----
  for (let x = -60; x < 60; x += 20) for (let z = -46; z < 46; z += 23) b.poly(m.asphalt, [[x, 0, z + 23], [x + 20, 0, z + 23], [x + 20, 0, z], [x, 0, z]]);
  const flat = (y: number) => (pts: [number, number][]) => pts.map(([x, z]): P3 => [x, y, z]);
  reg.trace(0.07, (p) => b.poly(m.concrete, flat(CURB)(p), { color: 0xb5b4ae, normal: [0, 1, 0] }), (p, q) =>
    b.poly(m.solid, [[p[0], 0, p[1]], [q[0], 0, q[1]], [q[0], CURB, q[1]], [p[0], CURB, p[1]]], { color: 0xa3a29c }));
  reg.trace(0.24, (p) => b.poly(m.grass, flat(CURB + 0.02)(p), { normal: [0, 1, 0] }));
  b.poly(m.grass, [[-300, -0.06, 300], [300, -0.06, 300], [300, -0.06, -300], [-300, -0.06, -300]], { normal: [0, 1, 0] });

  // ---- 駐車枠。日本でよく見る二重線（U字）の枠 ----
  const W = 2.5;
  const D = 5;
  /** yaw: 枠の奥から出口へ向かう向き（バックで入れた車の向き） */
  const stall = (x: number, z: number, yaw: number, w = W, d = D, wheelStop = true) => {
    const c = Math.cos(yaw);
    const s = Math.sin(yaw);
    const at = (lx: number, lz: number): [number, number] => [x + lx * c + lz * s, z - lx * s + lz * c];
    const e = w / 2 - 0.16;
    k.line([at(-e, -d / 2), at(-e, d / 2 - 0.1), at(e, d / 2 - 0.1), at(e, -d / 2)], 0.1, WHITE);
    stalls.push({ x, z, yaw, width: w, length: d });
    if (wheelStop) addStop(...at(0, d / 2 - 0.95), yaw);
  };
  const row = (z: number, yaw: number, occupied: number, skip: (i: number) => boolean = () => false) => {
    for (let i = 0; i < 28; i++) {
      const x = -35 + W / 2 + i * W;
      stall(x, z, yaw);
      if (r() < occupied && !skip(i)) park(x + (r() - 0.5) * 0.25, z + (r() - 0.5) * 0.3, r() < 0.6 ? yaw : yaw + Math.PI);
    }
  };
  const types = [0, 0, 1, 1, 2, 3, 4, 4, 6];
  const park = (x: number, z: number, yaw: number) => parkedCar(k, colliders, types[(r() * types.length) | 0], x, z, yaw + (r() - 0.5) * 0.035, CAR_COLORS[(r() * CAR_COLORS.length) | 0]);

  row(-34, Math.PI, 0.45, (i) => i > 9 && i < 15);
  row(-22.5, 0, 0.55, (i) => i > 16 && i < 21);
  row(-17.5, Math.PI, 0.5, (i) => i === 12 || i === 13);
  row(-1.5, 0, 0.6, (i) => i === 8);
  row(3.5, Math.PI, 0.35, (i) => i > 18);
  // 斜めの枠
  for (let i = 0; i < 17; i++) {
    const x = -34 + i * 3.1;
    const yaw = Math.PI + Math.PI / 6;
    if (Math.abs(x) < 7.6) continue;
    stall(x, 17.8, yaw + Math.PI, 2.5, 5);
    if (r() < 0.35 && i !== 13) park(x, 17.8, yaw);
  }
  // 縦列駐車（南の端）
  for (let i = 0; i < 6; i++) {
    const x = 11.5 + i * 6.6;
    k.line([[x - 3.2, 26.3], [x - 3.2, 28.8], [x + 3.2, 28.8], [x + 3.2, 26.3]], 0.1);
    stalls.push({ x, z: 27.6, yaw: Math.PI / 2, width: 2.5, length: 6.4, kind: 'parallel' });
    if (i === 0 || i === 2 || i === 4) park(x, 27.65, Math.PI / 2);
  }

  // ---- 屋根と柱（西側の列） ----
  for (let i = 0; i <= 5; i++) {
    const x = -35 + i * 5;
    b.pole(m.metal, x, 0, -31.6, 0.13, 2.9, 0xd9dcdc, 0.13, 10);
    colliders.push(circle(x, -31.6, 0.14, '柱'));
  }
  b.box(m.solid, -22.5, 2.9, -34, 26.4, 0.16, 5.8, { color: 0xc3c9cb, bottom: true });

  // ---- 通路の矢印と文字 ----
  for (const x of [-22, 0, 22]) {
    k.arrow(x, -27.9, Math.PI / 2, 's');
    k.arrow(x, -9.5, Math.PI / 2, 's');
    k.arrow(x + 6, 10.6, -Math.PI / 2, 's');
  }
  k.arrow(-44, 0, Math.PI, 's');
  k.arrow(44, 0, 0, 's');
  k.text('徐行', 44.4, 14, 0, 2, 4);
  k.text('徐行', -44.4, -16, Math.PI, 2, 4);
  k.text('出口', 2.4, 33, Math.PI, 2, 4);
  k.text('入口', -2.4, 37, 0, 2, 4);
  k.line([[0, 30.5], [0, 45]], 0.15, WHITE, [2, 2]);
  for (const x of [-9, 9]) k.crosswalk(x < 0 ? -12 : 14, 22.6, Math.PI / 2, 4, 2.6);

  // ---- 店舗と周囲 ----
  market(k);
  colliders.push(box(0, -43, 39, 3.5, 0, '店舗'));
  k.plate('スーパーマーケット', '#b9482f', '#fff', 0, 5.2, -39.3, 0, 15, 1.7);
  k.sign('parking', -7.4, 31.4, 0, { h: 2.8, size: 0.9 });
  k.sign('limit20', 7.4, 30.8, Math.PI, { h: 2.1 });
  for (const [x, z, yaw] of [[-37.6, -20, 0], [37.6, -20, Math.PI], [-37.6, 1, 0], [37.6, 1, Math.PI], [-20, 31.4, 0], [24, 31.4, 0]] as const) {
    k.streetLight(x, z, yaw, lamps, 6.5, 1.4);
    colliders.push(circle(x, z, 0.12, '街灯'));
  }
  const tree = (x: number, z: number, s: number) => {
    k.tree(x, z, s, r);
    colliders.push(circle(x, z, 0.2 * s, '木'));
  };
  for (const s of [-1, 1]) for (const z of [-23, -17, -2, 4]) tree(s * 37.6, z, 0.9 + r() * 0.3);
  for (let z = -32; z < 30; z += 8) for (const s of [-1, 1]) tree(s * (53.5 + r()), z + r() * 3, 1.2 + r() * 0.5);
  for (let x = -46; x < 48; x += 8) if (Math.abs(x) > 9) tree(x + r() * 3, 33.8 + r(), 1.1 + r() * 0.5);
  for (let i = 0; i < 46; i++) {
    const a = r() * Math.PI * 2;
    const R = 85 + r() * 80;
    const x = Math.cos(a) * R * 1.1;
    const z = Math.sin(a) * R;
    if (Math.abs(x) < 66 && Math.abs(z) < 62) continue;
    building(k, x, z, 9 + r() * 8, 8 + r() * 6, r() < 0.65 ? 2 : 4 + ((r() * 5) | 0), i + 300, Math.round(r() * 4) * (Math.PI / 2), { plain: Math.hypot(x, z) > 120 });
  }
  // 前の道路
  b.poly(m.asphalt, [[-200, -0.03, 54], [200, -0.03, 54], [200, -0.03, 46], [-200, -0.03, 46]]);
  for (const [x, z, hx, hz] of [[0, 47, 60, 0.3], [-57, 0, 0.3, 47], [57, 0, 0.3, 47]]) colliders.push(box(x, z, hx, hz, 0, '敷地の端'));
  for (const s of [-1, 1]) for (let z = -46; z < 46; z += 23) k.guardPipe([s * 57, z], [s * 57, z + 23], 0xe4e6e3, 0.1);
  const rr = rng(5);
  for (let i = 0; i < 26; i++) {
    const x = (rr() * 2 - 1) * 46;
    const z = [-28, -9.5, 10.6, 22.6][(rr() * 4) | 0] + (rr() - 0.5) * 3;
    if (rr() < 0.5) k.crack(x, z, rr() * 6, 2 + rr() * 2);
    else k.patch(x, z, rr() < 0.5 ? 0 : Math.PI / 2, 1 + rr() * 1.5, 2 + rr() * 5, 0.8);
  }
  for (const s of [-1, 1]) for (const z of [-20, 1]) k.hedge(s * 37.6, z, 0, 6, 1, 0.5);

  // ---- 通路をゆっくり回る車 ----
  const net = new LaneNet();
  const loop = net.add([...roundRect(43.8, 18.2, 6, 0, -9.3)].map(([x, z]): [number, number] => [x, z]).reverse(), 11 / 3.6);
  net.link(loop, loop);
  net.finalize();

  b.finish(root);
  const detail = placeCars(k, root);
  return {
    id: 'parking', name: '駐車場', root, detail, colliders, stalls, lamps, lanes: net, signals: null, traffic: 1, far: 380,
    ground: { height, surface: (x, z) => (reg.dist(x, z) > 0.45 ? GRASS : ROAD) },
    limitAt: () => 20,
    spawns: [
      { name: '入口', x: -2.4, z: 40, yaw: 0 },
      { name: '空いている列（練習しやすい）', x: 14, z: -28.2, yaw: Math.PI / 2 },
      { name: '1台分だけ空いた枠', x: -4, z: -10.6, yaw: Math.PI / 2 },
      { name: '縦列駐車', x: 6, z: 24.4, yaw: -Math.PI / 2 },
      { name: '斜めの枠', x: 28, z: 11.6, yaw: Math.PI / 2 },
    ],
  };
}

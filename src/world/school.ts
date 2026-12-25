import { Group } from 'three';
import { box, circle, GRASS, ROAD, type Collider } from '../physics/ground';
import { LaneNet } from '../traffic/lanes';
import { buildNetwork, type NetEdge, type NetNode } from '../traffic/network';
import { SignalSystem } from '../traffic/signals';
import { Builder, still, type P3 } from './builder';
import { schoolHouse } from './buildings';
import { building, Kit, WHITE, YELLOW } from './kit';
import { rng, type Materials } from './materials';
import { Region, roundRect, turtle } from './region';
import { roadside } from './roadside';
import { smooth, type Stall, type World } from './types';

type Pt = [number, number];
const CURB = 0.11;

/** 教習所：外周、信号のある交差点、S字、クランク、坂道、踏切、縦列駐車、方向変換 */
export function buildSchool(m: Materials): World {
  const root = still(new Group());
  const b = new Builder();
  const colliders: Collider[] = [];
  const lamps: [number, number, number][] = [];
  const signals = new SignalSystem();
  const net = new LaneNet();
  const r = rng(11);

  // ---- 坂道の高さ（x: -50 から -14、z = 18 が中心） ----
  const elev = (x: number, z: number) => {
    if (x < -52 || x > -10 || z < 6 || z > 30) return 0;
    const up = smoothLine((x + 50) / 15);
    const down = smoothLine((-13 - x) / 12);
    return 1.5 * Math.min(up, down) * (1 - smooth(4.6, 11, Math.abs(z - 18)));
  };

  // ---- 道路の形 ----
  const reg = new Region(-82, -56, 82, 58);
  const outer = roundRect(60, 36, 13);
  reg.stroke(outer, 4).stroke([[0, -36], [0, 36]], 3.5).stroke([[-60, 0], [60, 0]], 3.5);
  reg.stroke([[-60, 18], [0, 18]], 3.5);
  const sPath = turtle(-24, -36, 180).go(9.4).arc(7.5, -108).arc(7.5, 108).go(12);
  const sPts = sPath.pts.filter((p) => p[1] <= 0);
  const sEnd = sPts[sPts.length - 1][0];
  reg.stroke([...sPts, [sEnd, 0]], 1.75);
  const crank: Pt[] = [[24, -36], [24, -24.5], [39, -24.5], [39, 0]];
  crank[2][1] = crank[1][1] = -23;
  const crankPath: Pt[] = [[24, -36], [24, -23], [39, -23], [39, -12], [39, 0]];
  reg.stroke(crankPath, 1.75);
  // 縦列駐車（幅 2.4m・長さ 7m のくぼみ）と、方向変換（幅 3.5m・奥行き 5.5m）
  reg.stroke([[17, 0], [17, 36]], 1.75).box(18.75, 14.5, 21.1, 21.5);
  reg.stroke([[40, 0], [40, 36]], 1.75).box(41.75, 15.5, 47.25, 19);
  // 発着所
  reg.box(-30, 39.5, 30, 46);
  // 角の丸み
  reg.fillet(0, 0, 3.5, 3.5, 5)
    .fillet(0, -36, 3.5, 4, 5, [1, 2]).fillet(0, 36, 3.5, 4, 5, [3, 4])
    .fillet(-60, 0, 4, 3.5, 5, [1, 4]).fillet(60, 0, 4, 3.5, 5, [2, 3])
    .fillet(-60, 18, 4, 3.5, 4, [1, 4]).fillet(0, 18, 3.5, 3.5, 4, [2, 3])
    .fillet(-24, -36, 1.75, 4, 3.5, [1, 2]).fillet(sEnd, 0, 1.75, 3.5, 3.5, [3, 4])
    .fillet(24, -36, 1.75, 4, 3.5, [1, 2]).fillet(39, 0, 1.75, 3.5, 3.5, [3, 4])
    .fillet(24, -23, 1.75, 1.75, 0.9, [4]).fillet(39, -23, 1.75, 1.75, 0.9, [2]);
  for (const x of [17, 40]) reg.fillet(x, 0, 1.75, 3.5, 3.2, [1, 2]).fillet(x, 36, 1.75, 4, 3.2, [3, 4]);
  reg.bake();

  const height = (x: number, z: number) => reg.curb(x, z, CURB) + elev(x, z);
  const ground = { height, surface: (x: number, z: number) => (reg.dist(x, z) > 0.45 ? GRASS : ROAD) };
  const k = new Kit(b, m, elev);

  // ---- 地面 ----
  const quad = (x0: number, z0: number, x1: number, z1: number, step: number) => {
    for (let x = x0; x < x1; x += step) for (let z = z0; z < z1; z += step) {
      const p = (a: number, c: number): P3 => [a, elev(a, c), c];
      b.poly(m.asphalt, [p(x, z + step), p(x + step, z + step), p(x + step, z), p(x, z)], { normal: [0, 1, 0] });
    }
  };
  quad(-82, -56, -54, 58, 2);
  quad(-54, -56, -8, 6, 2);
  quad(-54, 6, -8, 30, 1);
  quad(-54, 30, -8, 58, 2);
  quad(-8, -56, 82, 58, 2);
  const fine = (x: number, z: number) => x > -54 && x < -8 && z > 6 && z < 30;
  const CONC = 0xb5b4ae;
  reg.trace(0.07, (pts) => b.poly(m.concrete, pts.map(([x, z]): P3 => [x, elev(x, z) + CURB, z]), { color: CONC, normal: [0, 1, 0] }), (p, q) => {
    b.poly(m.solid, [[p[0], elev(...p), p[1]], [q[0], elev(...q), q[1]], [q[0], elev(...q) + CURB, q[1]], [p[0], elev(...p) + CURB, p[1]]], { color: 0xa3a29c });
  }, fine);
  reg.trace(0.24, (pts) => b.poly(m.grass, pts.map(([x, z]): P3 => [x, elev(x, z) + CURB + 0.02, z]), { normal: [0, 1, 0] }), undefined, fine);
  // 敷地の外
  b.poly(m.grass, [[-400, -0.05, 400], [400, -0.05, 400], [400, -0.05, -400], [-400, -0.05, -400]], { normal: [0, 1, 0] });

  // ---- 車線と交差点 ----
  const nodes: NetNode[] = [
    { x: 0, z: 0, kind: 'signal' },
    { x: 0, z: -36, kind: 'stop', main: 'x' },
    { x: 0, z: 36, kind: 'stop', main: 'x' },
    { x: -60, z: 0, kind: 'stop', main: 'z' },
    { x: 60, z: 0, kind: 'stop', main: 'z' },
  ];
  const base = { n: 1, w: 3, limit: 30 };
  const ne = outer.slice(0, 13);
  const se = outer.slice(13, 26);
  const sw = outer.slice(26, 39);
  const nw = outer.slice(39, 52);
  const T = { stopA: 9, stopB: 9, startA: 8, startB: 8 };
  const edges: NetEdge[] = [
    { a: 1, b: 4, pts: [[0, -36], ...ne, [60, 0]], ...base, ...T },
    { a: 4, b: 2, pts: [[60, 0], ...se, [0, 36]], ...base, ...T },
    { a: 2, b: 3, pts: [[0, 36], ...sw, [-60, 0]], ...base, ...T },
    { a: 3, b: 1, pts: [[-60, 0], ...nw, [0, -36]], ...base, ...T },
    { a: 0, b: 1, pts: [[0, 0], [0, -36]], ...base, ...T, stopA: 9.5, stopB: 7 },
    { a: 0, b: 2, pts: [[0, 0], [0, 36]], ...base, ...T, stopA: 9.5, stopB: 7 },
    { a: 0, b: 3, pts: [[0, 0], [-60, 0]], ...base, ...T, stopA: 9.5, stopB: 7 },
    { a: 0, b: 4, pts: [[0, 0], [60, 0]], ...base, ...T, stopA: 9.5, stopB: 7 },
  ];
  const approaches = buildNetwork(net, signals, nodes, edges);
  net.finalize();
  roadside({ k, approaches, nodes, signals, colliders, hw: (ap) => (Math.abs(ap.dx) > 0.5 && nodes[ap.node].z !== 0 ? 4 : 3.5), crosswalk: true, lamps });

  // ---- 中央線と外側線 ----
  const line = (pts: Pt[], dash?: [number, number], color = WHITE, w = 0.15) => k.line(pts, w, color, dash);
  const seg = (from: Pt[], a: number, c: number) => line(cut(from, a, c), [3, 3]);
  for (const e of edges) seg(e.pts, e.stopA + 0.5, e.stopB + 0.5);
  line([[-55, 18], [-6, 18]], undefined, YELLOW);

  // S字・クランクの看板、ポール
  const pole = (x: number, z: number) => {
    k.b.pole(m.solid, x, elev(x, z) + CURB, z, 0.03, 1.1, 0xf2f2ee);
    k.b.pole(m.solid, x, elev(x, z) + CURB + 0.75, z, 0.034, 0.2, 0xd23a2a);
    colliders.push(circle(x, z, 0.05, 'ポール'));
  };
  for (const [x, z] of [[25.95, -24.95], [22.05, -21.05], [40.95, -24.95], [37.05, -21.05], [22.05, -25.2], [40.95, -20.8], [27, -21.05], [36, -24.95]]) pole(x, z);
  for (let i = 4; i < sPts.length - 4; i += 5) {
    const [x, z] = sPts[i];
    const [px, pz] = sPts[i - 1];
    const l = Math.hypot(x - px, z - pz);
    const nx = (z - pz) / l;
    const nz = -(x - px) / l;
    for (const s of [2.02, -2.02]) if (reg.dist(x + nx * s, z + nz * s) > 0.12) pole(x + nx * s, z + nz * s);
  }
  k.sign('s-course', -28.4, -30.6, Math.PI, { h: 1.5, size: 0.7 });
  k.sign('crank', 19.8, -30.6, Math.PI, { h: 1.5, size: 0.7 });
  k.sign('parallel', 13.6, 5.6, Math.PI, { h: 1.5, size: 0.7 });
  k.sign('garage', 36.4, 5.6, Math.PI, { h: 1.5, size: 0.7 });
  k.sign('hill', -55, 13.2, -Math.PI / 2, { h: 1.5, size: 0.7 });
  // 縦列駐車・方向変換のポール
  for (const [x, z] of [[18.9, 14.3], [18.9, 21.7], [21.3, 14.3], [21.3, 21.7], [41.9, 15.3], [41.9, 19.2], [47.4, 15.3], [47.4, 19.2]]) pole(x, z);
  // 坂道：頂上手前の停止位置
  k.mark(-37.5, 19.7, -Math.PI / 2, 3, 0.3);

  // ---- 踏切（x = -34） ----
  const rx = -34;
  for (const s of [-0.53, 0.53]) b.box(m.solid, rx + s, 0.005, 0, 0.07, 0.02, 21, { color: 0x8d8f92 });
  b.box(m.solid, rx, 0.002, 0, 2.6, 0.006, 6.9, { color: 0x8a8378, cast: false });
  for (let z = -10; z <= 10; z += 0.7) if (Math.abs(z) > 3.8) b.box(m.solid, rx, CURB, z, 2, 0.07, 0.22, { color: 0x5d5148 });
  for (const s of [-0.53, 0.53]) for (const z of [-7.2, 7.2]) b.box(m.solid, rx + s, CURB + 0.07, z, 0.07, 0.12, 6.8, { color: 0x9a9c9f });
  for (const d of [-1, 1]) {
    // 東向き(d=-1の側から進入)と西向き
    const x = rx + d * 3.4;
    const z = d < 0 ? -4.3 : 4.3;
    const yaw = d < 0 ? -Math.PI / 2 : Math.PI / 2;
    b.pole(m.solid, x, CURB, z, 0.07, 3.2, 0xe8b91f);
    for (const h of [0.4, 1.2, 2]) b.pole(m.solid, x, CURB + h, z, 0.075, 0.4, 0x1f1f1f);
    const c = Math.cos(yaw);
    const s = Math.sin(yaw);
    for (const t of [-1, 1]) b.beam(m.solid, [x - 0.5 * c, 2.7 - 0.3 * t, z + 0.5 * s], [x + 0.5 * c, 2.7 + 0.3 * t, z - 0.5 * s], 0.12, t > 0 ? 0xf0c21f : 0x222222);
    // 上がったままの遮断機
    b.beam(m.solid, [x, 1.1, z + (d < 0 ? 0.3 : -0.3)], [x, 5.6, z + (d < 0 ? 0.55 : -0.55)], 0.07, 0xeec12a);
    colliders.push(circle(x, z, 0.1, '踏切の柱'));
    k.mark(rx + d * 4.6, d < 0 ? -1.6 : 1.6, yaw, 3, 0.35);
    k.sign('rail', rx + d * 16, d < 0 ? -4.6 : 4.6, yaw, { h: 1.9 });
  }

  // ---- 発着所 ----
  k.line([[-30, 40.1], [30, 40.1]], 0.12, WHITE, [1.5, 1.5]);
  const stalls: Stall[] = [
    { x: 19.93, z: 18, yaw: 0, width: 2.35, length: 7, kind: 'parallel' },
    { x: 44.5, z: 17.25, yaw: Math.PI / 2, width: 3.5, length: 5.5 },
  ];
  for (let i = 0; i < 6; i++) {
    const x = -22.5 + i * 9;
    k.line([[x - 3.6, 41.8], [x - 3.6, 45], [x + 3.6, 45], [x + 3.6, 41.8]], 0.12);
    stalls.push({ x, z: 43.4, yaw: Math.PI / 2, width: 3.2, length: 7.2, kind: 'stop' });
  }
  k.sign('start', 0, 47.2, Math.PI, { h: 2.2, size: 0.9 });
  schoolHouse(k);
  colliders.push(box(0, 52.5, 17, 3.5, 0, '校舎'));

  // ---- フェンス、木、街灯 ----
  const F = { x: 74, z: 49.5 };
  const fence = (x0: number, z0: number, x1: number, z1: number) => {
    const len = Math.hypot(x1 - x0, z1 - z0);
    const n = Math.round(len / 3);
    for (let i = 0; i <= n; i++) b.pole(m.metal, x0 + ((x1 - x0) * i) / n, CURB, z0 + ((z1 - z0) * i) / n, 0.035, 1.4, 0x8fa39a, 0.035, 5);
    for (const h of [0.35, 0.85, 1.35]) b.beam(m.solid, [x0, h, z0], [x1, h, z1], 0.035, 0x9db0a8);
    colliders.push(box((x0 + x1) / 2, (z0 + z1) / 2, Math.abs(x1 - x0) / 2 + 0.1, Math.abs(z1 - z0) / 2 + 0.1, 0, 'フェンス'));
  };
  fence(-F.x, -F.z, F.x, -F.z);
  fence(-F.x, -F.z, -F.x, F.z);
  fence(F.x, -F.z, F.x, F.z);
  fence(-F.x, F.z, -18, F.z);
  fence(18, F.z, F.x, F.z);
  const tree = (x: number, z: number, s: number) => {
    k.tree(x, z, s, r);
    colliders.push(circle(x, z, 0.2 * s, '木'));
  };
  for (let x = -70; x <= 70; x += 9.5) tree(x + r() * 3, -45.5 - r() * 2, 1.1 + r() * 0.5);
  for (let z = -36; z <= 40; z += 11) for (const x of [-69.5, 69.5]) tree(x + r(), z + r() * 3, 1.1 + r() * 0.5);
  for (const [x, z] of [[-48, -20], [-14, -12], [10, -20], [52, -22], [10, 24], [30, 14], [30, 27], [52, 10], [52, 27], [-48, 8]]) tree(x, z, 1 + r() * 0.4);
  for (let i = 0; i < 60; i++) {
    const x = (r() - 0.5) * 130;
    const z = (r() - 0.5) * 80;
    if (reg.dist(x, z) > 1.6 && elev(x, z) < 0.05 && !(Math.abs(x - rx) < 3 && Math.abs(z) < 12)) k.shrub(x, z, 0.4 + r() * 0.35, r);
  }
  for (const [x, z, yaw] of [[-32, -42, -Math.PI / 2], [32, -42, -Math.PI / 2], [-66, -14, 0], [66, 14, Math.PI], [36, 47, Math.PI / 2], [-36, 47, Math.PI / 2], [6, 10, 0], [-6, -10, Math.PI]] as const) {
    k.streetLight(x, z, yaw, lamps);
    colliders.push(circle(x, z, 0.12, '街灯'));
  }
  const rr = rng(8);
  for (let i = 0; i < 90; i++) {
    const x = (rr() - 0.5) * 124;
    const z = (rr() - 0.5) * 78;
    const e = reg.dist(x, z);
    if (e < -1.2 && Math.abs(x - rx) > 5) {
      if (rr() < 0.55) k.crack(x, z, rr() * 6, 1.6 + rr() * 2);
      else k.patch(x, z, rr() < 0.5 ? 0 : Math.PI / 2, 0.8 + rr(), 1.5 + rr() * 2.5, 0.8);
    } else if (e > 0.6 && elev(x, z) < 0.05) for (let q = 0; q < 3; q++) k.grass(x + rr(), z + rr(), 0.28 + rr() * 0.2, rr);
  }
  // まわりの街並み
  for (let i = 0; i < 74; i++) {
    const a = r() * Math.PI * 2;
    const R = 105 + r() * 90;
    const x = Math.cos(a) * R * 1.15;
    const z = Math.sin(a) * R;
    if (Math.abs(x) < 88 && Math.abs(z) < 66) continue;
    building(k, x, z, 8 + r() * 7, 7 + r() * 5, r() < 0.75 ? 2 : 4 + ((r() * 4) | 0), i + 100, Math.round(r() * 4) * (Math.PI / 2), { plain: Math.hypot(x, z) > 140 });
  }
  for (let i = 0; i < 70; i++) {
    const a = r() * Math.PI * 2;
    const R = 92 + r() * 70;
    if (Math.abs(Math.cos(a) * R) > 80 || Math.abs(Math.sin(a) * R) > 60) k.tree(Math.cos(a) * R, Math.sin(a) * R, 1.2 + r() * 0.8, r);
  }

  b.finish(root);
  root.add(signals.buildMesh());

  return {
    id: 'school', name: '教習所', root, ground, colliders, stalls, lanes: net, signals, traffic: 4, far: 420, lamps,
    limitAt: () => 30,
    spawns: [
      { name: '発着所', x: 4.5, z: 43.4, yaw: Math.PI / 2 },
      { name: 'S字の手前', x: -24, z: -30.5, yaw: Math.PI },
      { name: 'クランクの手前', x: 24, z: -30.2, yaw: Math.PI },
      { name: '坂道の手前', x: -54.4, z: 16.4, yaw: -Math.PI / 2 },
      { name: '縦列駐車の手前', x: 17, z: 7, yaw: Math.PI },
      { name: '方向変換の手前', x: 40, z: 7, yaw: Math.PI },
      { name: '踏切の手前', x: -48, z: -1.6, yaw: -Math.PI / 2 },
      { name: '信号のある交差点', x: -1.6, z: 24, yaw: 0 },
    ],
  };
}

/** 角をなめらかにした 0→1 の坂 */
function smoothLine(t: number) {
  if (t <= 0) return 0;
  if (t >= 1) return 1;
  const e = 0.18;
  if (t < e) return (t * t) / (2 * e) / (1 - e);
  if (t > 1 - e) return 1 - ((1 - t) * (1 - t)) / (2 * e) / (1 - e);
  return (t - e / 2) / (1 - e);
}

function cut(pts: Pt[], from: number, to: number): Pt[] {
  let len = 0;
  for (let i = 1; i < pts.length; i++) len += Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]);
  const out: Pt[] = [];
  let s = 0;
  for (let i = 1; i < pts.length; i++) {
    const [ax, az] = pts[i - 1];
    const [bx, bz] = pts[i];
    const d = Math.hypot(bx - ax, bz - az);
    if (d < 1e-6) continue;
    const lo = Math.max(s, from);
    const hi = Math.min(s + d, len - to);
    if (hi > lo) {
      if (!out.length) out.push([ax + ((bx - ax) * (lo - s)) / d, az + ((bz - az) * (lo - s)) / d]);
      out.push([ax + ((bx - ax) * (hi - s)) / d, az + ((bz - az) * (hi - s)) / d]);
    }
    s += d;
  }
  return out;
}

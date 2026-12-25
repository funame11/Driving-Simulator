import { Group } from 'three';
import { box, circle, ROAD, WALK, type Collider } from '../physics/ground';
import { LaneNet } from '../traffic/lanes';
import { buildNetwork, type NetEdge, type NetNode } from '../traffic/network';
import { SignalSystem } from '../traffic/signals';
import { Builder, still, type P3 } from './builder';
import { building, Kit, WHITE, YELLOW } from './kit';
import { rng, type Materials } from './materials';
import { CAR_COLORS, parkedCar, placeCars } from './props';
import { roadside } from './roadside';
import { smooth, type World } from './types';

const X = [-220, -110, 0, 110, 220];
const Z = [-180, -90, 0, 90, 180];
const EDGE = 62;
const CURB = 0.15;
const R = 5;
const half = (v: number) => (v === 0 ? 7 : 3.6);

interface Block { x0: number; x1: number; z0: number; z1: number }

/** 市街地：片側2車線の大通りと、住宅街の細い道 */
export function buildCity(m: Materials): World {
  const root = still(new Group());
  const b = new Builder(170);
  const k = new Kit(b, m);
  const colliders: Collider[] = [];
  const lamps: [number, number, number][] = [];
  const signals = new SignalSystem();
  const net = new LaneNet();
  const r = rng(2025);
  const rr = rng(77); // 見た目だけの飾りに使う

  // ---- 区画 ----
  const xs: [number, number][] = [[X[0] - EDGE, X[0] - half(X[0])]];
  const zs: [number, number][] = [[Z[0] - EDGE, Z[0] - half(Z[0])]];
  for (let i = 0; i < 4; i++) {
    xs.push([X[i] + half(X[i]), X[i + 1] - half(X[i + 1])]);
    zs.push([Z[i] + half(Z[i]), Z[i + 1] - half(Z[i + 1])]);
  }
  xs.push([X[4] + half(X[4]), X[4] + EDGE]);
  zs.push([Z[4] + half(Z[4]), Z[4] + EDGE]);
  const find = (list: [number, number][], v: number) => {
    for (const p of list) if (v < p[1] + 7.2) return p;
    return list[list.length - 1];
  };
  /** 歩道の縁からの距離。正なら歩道の上 */
  const inside = (x: number, z: number) => {
    let best = -1e9;
    const a = find(xs, x);
    const c = find(zs, z);
    // 道路の真ん中付近では、隣の区画のほうが近いこともあるので両方見る
    for (const p of [a, xs[Math.min(xs.length - 1, xs.indexOf(a) + 1)]]) for (const q of [c, zs[Math.min(zs.length - 1, zs.indexOf(c) + 1)]]) {
      const qx = Math.abs(x - (p[0] + p[1]) / 2) - (p[1] - p[0]) / 2 + R;
      const qz = Math.abs(z - (q[0] + q[1]) / 2) - (q[1] - q[0]) / 2 + R;
      best = Math.max(best, R - Math.hypot(Math.max(qx, 0), Math.max(qz, 0)) - Math.min(Math.max(qx, qz), 0));
    }
    return best;
  };

  // ---- 路面 ----
  const x0 = X[0] - EDGE;
  const x1 = X[4] + EDGE;
  const z0 = Z[0] - EDGE;
  const z1 = Z[4] + EDGE;
  const road = (a: number, c: number, d: number, e: number) => b.poly(m.asphalt, [[a, 0, e], [d, 0, e], [d, 0, c], [a, 0, c]]);
  for (let i = 0; i < 5; i++) for (let s = z0; s < z1; s += 40) road(X[i] - half(X[i]) - R, s, X[i] + half(X[i]) + R, Math.min(z1, s + 40));
  for (let j = 0; j < 5; j++) for (let i = 0; i < 4; i++) for (let s = 0; s < 3; s++) {
    const a = X[i] + half(X[i]) + R;
    const w = (X[i + 1] - half(X[i + 1]) - R - a) / 3;
    road(a + w * s, Z[j] - half(Z[j]) - R, a + w * (s + 1), Z[j] + half(Z[j]) + R);
  }
  for (let j = 0; j < 5; j++) {
    road(x0, Z[j] - half(Z[j]) - R, X[0] - half(X[0]) - R, Z[j] + half(Z[j]) + R);
    road(X[4] + half(X[4]) + R, Z[j] - half(Z[j]) - R, x1, Z[j] + half(Z[j]) + R);
  }

  // ---- 歩道と建物 ----
  const blocks: (Block & { i: number; j: number })[] = [];
  xs.forEach((p, i) => zs.forEach((q, j) => blocks.push({ x0: p[0], x1: p[1], z0: q[0], z1: q[1], i, j })));
  let seed = 1;
  for (const B of blocks) {
    const ring: [number, number][] = [];
    for (const [cx, cz, a0] of [[B.x1 - R, B.z1 - R, 0], [B.x0 + R, B.z1 - R, 90], [B.x0 + R, B.z0 + R, 180], [B.x1 - R, B.z0 + R, 270]])
      for (let i = 0; i <= 6; i++) {
        const a = ((a0 + i * 15) * Math.PI) / 180;
        ring.push([cx + Math.cos(a) * R, cz + Math.sin(a) * R]);
      }
    ring.reverse();
    const top = (inset: number, y: number, mt: typeof m.walk, color = 0xffffff) => {
      const cx = (B.x0 + B.x1) / 2;
      const cz = (B.z0 + B.z1) / 2;
      const sx = 1 - (inset * 2) / (B.x1 - B.x0);
      const sz = 1 - (inset * 2) / (B.z1 - B.z0);
      b.poly(mt, ring.map(([x, z]): P3 => [cx + (x - cx) * sx, y, cz + (z - cz) * sz]), { normal: [0, 1, 0], color, uv: (x, _y, z) => [x / 2, z / 2] });
    };
    top(0, CURB, m.concrete, 0xc2c0b9);
    top(0.18, CURB + 0.004, m.walk, near0(B) ? 0xd9b8a4 : 0xe2e0da);
    ring.forEach((p, i) => {
      const q = ring[(i + 1) % ring.length];
      b.poly(m.concrete, [[p[0], 0, p[1]], [q[0], 0, q[1]], [q[0], CURB, q[1]], [p[0], CURB, p[1]]], { color: 0xa5a49e });
    });
    fill(B);
  }

  /** 大通りに面した区画 */
  function near0(B: Block) {
    return Math.min(Math.abs(B.x0), Math.abs(B.x1), Math.abs(B.z0), Math.abs(B.z1)) < 8;
  }

  function fill(B: Block & { i: number; j: number }) {
    const inner = B.i > 0 && B.i < 5 && B.j > 0 && B.j < 5;
    const s = 3.2; // 歩道の幅
    const a = { x0: B.x0 + s, x1: B.x1 - s, z0: B.z0 + s, z1: B.z1 - s };
    if (inner && B.i === 2 && B.j === 4) return park(a);
    // 敷地
    b.poly(m.concrete, [[a.x0, CURB + 0.01, a.z1], [a.x1, CURB + 0.01, a.z1], [a.x1, CURB + 0.01, a.z0], [a.x0, CURB + 0.01, a.z0]], { color: 0x9b978d });
    const busy = (x: number, z: number) => Math.min(Math.abs(x), Math.abs(z)) < 32;
    const place = (x: number, z: number, w: number, d: number, rot: number) => {
      const near = busy(x, z);
      const f = near ? 3 + ((r() * r() * 7) | 0) : r() < 0.8 ? 2 : 3 + ((r() * 2) | 0);
      const shop = near && r() < 0.8 ? SHOPS[(r() * SHOPS.length) | 0] : undefined;
      building(k, x, z, w, d, f, seed++, rot, { shop });
      colliders.push(box(x, z, w / 2, d / 2, rot, '建物'));
      if (!near && r() < 0.5) k.shrub(x + (r() - 0.5) * w, z + Math.cos(rot) * (d / 2 + 0.7), 0.5, r);
    };
    // 南北の辺に沿って並べ、東西の残りも埋める
    const depth = 12.5;
    const sides: [number, number, 1 | -1][] = [];
    if (inner || B.j !== 0) sides.push([a.z0, 1, -1]);
    if (inner || B.j !== 5) sides.push([a.z1, -1, 1]);
    for (const [z, dir, face] of sides) for (let x = a.x0; x < a.x1 - 6; ) {
      const w = Math.min(8 + r() * 7, a.x1 - x);
      if (a.x1 - x - w < 6 && w < 10) { place(x + (a.x1 - x) / 2, z + dir * (depth / 2 + 0.6), a.x1 - x - 0.8, depth, face > 0 ? 0 : Math.PI); break; }
      place(x + w / 2, z + dir * (depth / 2 + 0.6), w - 0.8, depth - r() * 2, face > 0 ? 0 : Math.PI);
      x += w;
    }
    const za = a.z0 + depth + 2;
    const zb = a.z1 - depth - 2;
    for (const [x, dir, rot] of [[a.x0, 1, -Math.PI / 2], [a.x1, -1, Math.PI / 2]] as const) {
      if ((B.i === 0 && dir > 0) || (B.i === 5 && dir < 0)) continue;
      for (let z = za; z < zb - 6; ) {
        const w = Math.min(8 + r() * 6, zb - z);
        place(x + dir * (depth / 2 + 0.6), z + w / 2, w - 0.8, depth - r() * 2, rot);
        z += w;
      }
    }
  }

  function park(a: Block) {
    b.poly(m.grass, [[a.x0, CURB + 0.02, a.z1], [a.x1, CURB + 0.02, a.z1], [a.x1, CURB + 0.02, a.z0], [a.x0, CURB + 0.02, a.z0]], { normal: [0, 1, 0] });
    const cx = (a.x0 + a.x1) / 2;
    const cz = (a.z0 + a.z1) / 2;
    b.pole(m.solid, cx, CURB, cz, 7, 0.06, 0xc9b896, 7, 24);
    b.poly(m.solid, Array.from({ length: 24 }, (_, i): P3 => [cx + Math.cos((-i / 24) * Math.PI * 2) * 7, CURB + 0.06, cz + Math.sin((-i / 24) * Math.PI * 2) * 7]), { color: 0xc9b896, normal: [0, 1, 0] });
    for (let i = 0; i < 38; i++) {
      const x = a.x0 + 2 + r() * (a.x1 - a.x0 - 4);
      const z = a.z0 + 2 + r() * (a.z1 - a.z0 - 4);
      if (Math.hypot(x - cx, z - cz) < 10) continue;
      const s = 1.1 + r() * 0.8;
      k.tree(x, z, s, r);
      colliders.push(circle(x, z, 0.2 * s, '木'));
    }
  }

  // ---- 車線網 ----
  const nodes: NetNode[] = [];
  const id = (i: number, j: number) => i * 5 + j;
  for (let i = 0; i < 5; i++) for (let j = 0; j < 5; j++) {
    const ex = i === 0 || i === 4;
    const ez = j === 0 || j === 4;
    const major = X[i] === 0 || Z[j] === 0;
    nodes[id(i, j)] = { x: X[i], z: Z[j], kind: ex && ez ? 'free' : major ? 'signal' : 'stop', main: ez ? 'x' : 'z' };
  }
  const stopAt = (n: NetNode, axis: 'x' | 'z') => {
    const other = half(axis === 'x' ? n.x : n.z);
    return other + (n.kind === 'signal' ? 8.4 : n.kind === 'stop' && n.main !== axis ? 4 : 4.4);
  };
  const startAt = (n: NetNode, axis: 'x' | 'z') => half(axis === 'x' ? n.x : n.z) + (n.kind === 'signal' ? 8 : 5);
  const edges: NetEdge[] = [];
  const link = (a: number, c: number, axis: 'x' | 'z') => {
    const A = nodes[a];
    const C = nodes[c];
    const major = axis === 'x' ? A.z === 0 : A.x === 0;
    edges.push({
      a, b: c, pts: [[A.x, A.z], [C.x, C.z]], n: major ? 2 : 1, w: major ? 3.25 : 3.1, limit: major ? 50 : 30,
      stopA: stopAt(A, axis), stopB: stopAt(C, axis), startA: startAt(A, axis), startB: startAt(C, axis),
    });
  };
  for (let i = 0; i < 5; i++) for (let j = 0; j < 5; j++) {
    if (i < 4) link(id(i, j), id(i + 1, j), 'x');
    if (j < 4) link(id(i, j), id(i, j + 1), 'z');
  }
  const approaches = buildNetwork(net, signals, nodes, edges);
  net.finalize();
  roadside({ k, approaches, nodes, signals, colliders, lamps, crosswalk: true, hw: (ap) => (Math.abs(ap.dx) > 0.5 ? half(nodes[ap.node].z) : half(nodes[ap.node].x)) });

  // ---- 区画線、街路樹、街灯、電柱 ----
  for (const e of edges) {
    const A = nodes[e.a];
    const C = nodes[e.b];
    const alongX = A.z === C.z;
    const major = e.n === 2;
    const lo = (alongX ? A.x : A.z) + e.stopA;
    const hi = (alongX ? C.x : C.z) - e.stopB;
    const c = alongX ? A.z : A.x;
    const L = (o: number, s = lo, t = hi): [number, number][] => (alongX ? [[s, c + o], [t, c + o]] : [[c + o, s], [c + o, t]]);
    const yaw = alongX ? Math.PI / 2 : 0;
    if (major) {
      k.line(L(-0.12), 0.12, YELLOW);
      k.line(L(0.12), 0.12, YELLOW);
      for (const s of [-1, 1]) {
        // 交差点の手前30mは車線変更禁止の黄色い線
        const near = s < 0 ? (alongX ? [lo, hi - 30] : [lo + 30, hi]) : alongX ? [lo + 30, hi] : [lo, hi - 30];
        k.line(L(s * 3.25, near[0], near[1]), 0.12, WHITE, [5, 5]);
        const rest = near[0] === lo ? [hi - 30, hi] : [lo, lo + 30];
        k.line(L(s * 3.25, rest[0], rest[1]), 0.12, YELLOW);
        k.line(L(s * 6.55, lo - 3, hi + 3), 0.12);
      }
    } else {
      k.line(L(0), 0.12, WHITE, [4, 4]);
      for (const s of [-1, 1]) k.line(L(s * 3.12, lo - 1, hi + 1), 0.1);
    }
    const hw = half(c);
    const mid = (lo + hi) / 2;
    const at = (t: number, o: number): [number, number] => (alongX ? [t, c + o] : [c + o, t]);
    for (const s of [-1, 1]) k.strip(at(lo - 4, s * (hw - 0.2)), at(hi + 4, s * (hw - 0.2)), 0.4, 0xb9b6ad);
    // 路面の使い込まれた跡
    for (let i = 0; i < (major ? 5 : 3); i++) {
      const [px, pz] = at(lo + rr() * (hi - lo), (rr() * 2 - 1) * (hw - 1.4));
      const q = rr();
      if (q < 0.4) k.manhole(px, pz, rr() * 6);
      else if (q < 0.75) k.patch(px, pz, yaw, 0.9 + rr() * 1.4, 2 + rr() * 6, 0.8);
      else k.crack(px, pz, yaw + (rr() - 0.5), 2 + rr() * 2);
    }
    if (major) for (const s of [-1, 1]) k.tactile(at(lo - 2, s * (hw + 2.25)), at(hi + 2, s * (hw + 2.25)), CURB + 0.012);
    if (major) {
      for (const s of [-1, 1]) for (let t = lo + 4, n = 0; t < hi - 2; t += 9, n++) {
        const [x, z] = at(t, s * (hw + 0.95));
        if (t + 9 < hi - 2) {
          const mid2 = at(t + 4.5, s * (hw + 0.95));
          const face = alongX ? Math.PI / 2 : 0;
          if ((n + (s > 0 ? 1 : 0)) % 4 !== 3) {
            k.hedge(mid2[0], mid2[1], face, 6.6);
            colliders.push(box(mid2[0], mid2[1], 0.36, 3.3, face, '植え込み'));
          } else {
            const g = s * (hw + 0.42);
            k.guardPipe(at(t + 1, g), at(t + 8, g), 0xdfe1de, CURB);
            const gm = at(t + 4.5, g);
            colliders.push(box(gm[0], gm[1], 0.05, 3.5, face, 'ガードパイプ'));
          }
        }
        if (n % 3 === 1) {
          k.streetLight(x, z, alongX ? (s > 0 ? 0 : Math.PI) + Math.PI / 2 - Math.PI / 2 : s > 0 ? Math.PI : 0, lamps, 7.5, 2.2);
          colliders.push(circle(x, z, 0.12, '街灯'));
        } else {
          k.tree(x, z, 0.95 + r() * 0.3, r);
          colliders.push(circle(x, z, 0.16, '街路樹'));
        }
      }
    } else {
      const posts: [number, number][] = [];
      for (let t = lo; t < hi + 6; t += 27) posts.push(at(t, hw + 0.55));
      posts.forEach(([x, z], i) => {
        k.utilityPole(x, z, yaw);
        colliders.push(circle(x, z, 0.18, '電柱'));
        if (i) k.wires(posts[i - 1], [x, z], yaw);
      });
      const [x, z] = at(mid + 12, -(hw + 0.55));
      k.streetLight(x, z, alongX ? -Math.PI / 2 : 0, lamps, 5.2, 1.2);
      colliders.push(circle(x, z, 0.1, '街灯'));
      // 路上駐車（ときどき）
      if (r() < 0.16) {
        const o = hw - 1.15;
        const [px, pz] = at(mid - 8 + r() * 10, o);
        parkedCar(k, colliders, [0, 1, 4][(r() * 3) | 0], px, pz, alongX ? Math.PI / 2 : Math.PI, CAR_COLORS[(r() * CAR_COLORS.length) | 0]);
      }
      if (r() < 0.6) k.text('30', ...at(mid, alongX ? 1.6 : -1.6), alongX ? Math.PI / 2 : 0, 1.4, 4, '#e9ab1c');
    }
  }
  // 自動販売機
  for (let i = 0; i < 26; i++) {
    const e = edges[(r() * edges.length) | 0];
    const A = nodes[e.a];
    const alongX = A.z === nodes[e.b].z;
    const t = (alongX ? A.x : A.z) + 24 + r() * 50;
    const s = r() < 0.5 ? -1 : 1;
    const c = alongX ? A.z : A.x;
    const o = c + s * (half(c) + 2.9);
    const [x, z, rot] = alongX ? [t, o, s > 0 ? Math.PI : 0] : [o, t, s > 0 ? -Math.PI / 2 : Math.PI / 2];
    k.vending(x, CURB, z, rot, [0xc4342c, 0xf0f0ee, 0x2c5fa6][(r() * 3) | 0]);
  }
  // 街の外側
  b.poly(m.grass, [[-900, -0.1, 900], [900, -0.1, 900], [900, -0.1, -900], [-900, -0.1, -900]], { normal: [0, 1, 0] });
  for (let i = 0; i < 60; i++) {
    const a = r() * Math.PI * 2;
    const D = 330 + r() * 170;
    const x = Math.cos(a) * D * 1.1;
    const z = Math.sin(a) * D;
    if (Math.abs(x) < x1 + 12 && Math.abs(z) < z1 + 12) continue;
    building(k, x, z, 14 + r() * 14, 12 + r() * 10, 3 + ((r() * 9) | 0), seed++, 0, { plain: true });
  }
  for (const [x, z, hx, hz] of [[0, z0 + 0.5, x1, 0.5], [0, z1 - 0.5, x1, 0.5], [x0 + 0.5, 0, 0.5, z1], [x1 - 0.5, 0, 0.5, z1]]) colliders.push(box(x, z, hx, hz, 0, '街の端'));

  b.finish(root);
  const detail = placeCars(k, root);
  root.add(signals.buildMesh());
  return {
    id: 'city', name: '市街地', root, detail, colliders, stalls: [], lanes: net, signals, traffic: 30, far: 520, lamps,
    map: {
      north: 0,
      roads: [
        ...X.map((x) => ({ name: x ? '' : '南北の大通り', x: Z.map(() => x), z: Z, w: half(x) * 2, big: !x })),
        ...Z.map((z) => ({ name: z ? '' : '東西の大通り', x: X, z: X.map(() => z), w: half(z) * 2, big: !z })),
      ],
      signals: nodes.filter((n) => n.kind === 'signal').map((n) => ({ x: n.x, z: n.z, name: '' })),
      places: [
        ['大通りの交差点', 0, 0], ['大通りの北の端', 0, -180], ['大通りの南の端', 0, 180], ['大通りの東の端', 220, 0], ['大通りの西の端', -220, 0],
        ['街の北東の角', 220, -180], ['街の南東の角', 220, 180], ['街の南西の角', -220, 180], ['街の北西の角', -220, -180],
      ].map(([name, x, z]) => ({ name: name as string, x: x as number, z: z as number, r: 20, main: true })),
      houses: colliders.filter((c) => c.label === '建物'),
      credit: '',
    },
    ground: {
      height: (x, z) => CURB * smooth(0, 0.15, inside(x, z)),
      surface: (x, z) => (inside(x, z) > 0.2 ? WALK : ROAD),
    },
    spawns: [
      { name: '大通り（片側2車線）', x: -4.9, z: 66, yaw: 0 },
      { name: '住宅街の道', x: -112, z: -30, yaw: Math.PI },
      { name: '信号のある交差点の手前', x: 60, z: 4.9, yaw: Math.PI / 2 },
      { name: '一時停止の手前', x: 146, z: -88.4, yaw: Math.PI / 2 },
    ].map((s) => (s.name === '住宅街の道' ? { ...s, x: -108.4 } : s)),
  };
}

const SHOPS: [string, string, string][] = [
  ['コンビニ', '#1f7a57', '#fff'], ['ラーメン', '#b8322a', '#fff'], ['薬局', '#fff', '#1f6fae'], ['書店', '#2c4a7a', '#fff'], ['喫茶', '#5a3d2b', '#f3e4c8'],
  ['歯科医院', '#fff', '#2a8a86'], ['クリーニング', '#2f77b8', '#fff'], ['不動産', '#e0a21b', '#1c1c1c'], ['花屋', '#7a9c4b', '#fff'], ['そば処', '#26303a', '#f0e2c0'], ['銀行', '#17365f', '#fff'], ['パン工房', '#f0dfc2', '#6d3f1e'],
];

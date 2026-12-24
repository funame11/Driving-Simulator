import { BufferAttribute, BufferGeometry, Group, Mesh, type Material } from 'three';
import { box, circle, ROAD, WALK, type Collider } from '../physics/ground';
import { LaneNet } from '../traffic/lanes';
import { SignalSystem } from '../traffic/signals';
import { Builder, linear, type P3 } from './builder';
import type { GinzaData } from './ginza-data';
import { paintedCity } from './ginza-paint';
import { storefronts, type Base } from './ginza-fronts';
import { buildLanes, kindOf, lateral, onWay, SIGNALS, WAYS, type Way } from './ginza-roads';
import { Kit, WHITE, YELLOW } from './kit';
import { rng, type Materials } from './materials';
import { roadMap } from './ginza-ground';
import { signalPole } from './roadside';
import { leftOf, smooth, type World } from './types';

const CURB = 0.15;
/** 走れる範囲 */
const LIMIT = { x0: -262, x1: 300, z0: -290, z1: 300 };
/** 建物と道の両わきを作り込む範囲 */
const NEAR = 330;

type XZ = [number, number];

const covered = (x: number, z: number) => COVERS.some(({ a, b }) => within([a[0], a[1], b[1], b[0]], x, z));

/** 道の上をまたぐ建物。両側の口の [左右の端] と、横の壁があるか */
const COVERS: { a: [XZ, XZ]; b: [XZ, XZ]; walls: boolean }[] = [
  { a: [[-160.7, -259.8], [-160.7, -242.8]], b: [[-155.1, -259.8], [-155.1, -242.8]], walls: false },
  { a: [[55, -193.7], [68, -194.2]], b: [[55, -188.2], [68, -189]], walls: false },
  { a: [[-60, 174.9], [-46, 174.8]], b: [[-60, 179.3], [-46, 179.2]], walls: false },
  // あづま通りは、大きな商業ビルの1階を通り抜ける
  { a: [[55.4, 143.8], [64, 143.8]], b: [[49.4, 257.7], [57.9, 257.7]], walls: true },
];

/** 銀座四丁目のまわり。道路・建物の形と壁の写真は国土交通省 PLATEAU、一方通行と信号は OpenStreetMap */
export function buildGinza(m: Materials, data: GinzaData): World {
  const root = new Group();
  const b = new Builder(150);
  const colliders: Collider[] = [];
  const lamps: P3[] = [];
  const signals = new SignalSystem();
  const net = new LaneNet();
  const r = rng(1872); // 銀座煉瓦街ができはじめた年

  const map = roadMap(data);
  const { walk } = map;
  const height = (x: number, z: number) => CURB * smooth(0, 0.15, walk(x, z));
  const k = new Kit(b, m, height);

  ground(root, b, m, data, map);
  if (data.paint) paintedCity(root, k, data.paint);
  else {
    photoWalls(root, m, data);
    windows(root, m, data);
  }
  const bases = footings(data);

  // ---- 建物の足もと ----
  const near = new Map<number, Base[]>();
  const cell = (x: number, z: number) => Math.floor(x / 10) * 4096 + Math.floor(z / 10);
  const isMain = (x: number, z: number) => WAYS.some((w) => {
    if (!w.two) return false;
    const [a, l] = w.axis === 'x' ? [x, z] : [z, x];
    return Math.abs(l - lateral(w.tracks[0], a)) < 17;
  });
  const fronts: Base[] = [];
  for (const q of bases) {
    const cx = (q.x0 + q.x1) / 2;
    const cz = (q.z0 + q.z1) / 2;
    if (Math.abs(cx) > NEAR || Math.abs(cz) > NEAR) continue;
    const dx = q.x1 - q.x0;
    const dz = q.z1 - q.z0;
    const len = Math.hypot(dx, dz);
    // 壁の内側へ 0.5m の厚みを持たせる
    colliders.push(box(cx + (dz / len) * 0.25, cz - (dx / len) * 0.25, len / 2, 0.25, Math.atan2(-dz, dx), '建物'));
    for (let t = 0; t <= len + 2; t += 2) {
      const key = cell(q.x0 + dx * Math.min(1, t / len), q.z0 + dz * Math.min(1, t / len));
      const list = near.get(key);
      if (!list) near.set(key, [q]);
      else if (list[list.length - 1] !== q) list.push(q);
    }
    if (q.front) {
      q.main = isMain(cx, cz);
      fronts.push(q);
    }
  }
  /** いちばん近い壁までの距離 */
  const toWall = (x: number, z: number) => {
    let best = 9;
    for (let i = -1; i <= 1; i++) for (let j = -1; j <= 1; j++) for (const q of near.get(cell(x + i * 10, z + j * 10)) ?? []) {
      const dx = q.x1 - q.x0;
      const dz = q.z1 - q.z0;
      const t = Math.max(0, Math.min(1, ((x - q.x0) * dx + (z - q.z0) * dz) / (dx * dx + dz * dz)));
      best = Math.min(best, Math.hypot(x - q.x0 - dx * t, z - q.z0 - dz * t));
    }
    return best;
  };
  storefronts(k, fronts, isMain);

  // ---- 車線と信号 ----
  const entries = buildLanes(net, signals);
  /** (x, z) から (dx, dz) の向きに、車道の縁まで何mあるか */
  const reach = (x: number, z: number, dx: number, dz: number, max = 30) => {
    for (let d = 0; d < max; d += 0.1) if (walk(x + dx * d, z + dz * d) > 0) return d;
    return max;
  };
  const inside = (x: number, z: number, e = 0) => x > LIMIT.x0 - e && x < LIMIT.x1 + e && z > LIMIT.z0 - e && z < LIMIT.z1 + e;
  /** 歩道に立てる物。置いた場所を覚えておき、重ならないようにする */
  const put: XZ[] = [];
  const post = (x: number, z: number, rad: number, label: string) => {
    put.push([x, z]);
    colliders.push(circle(x, z, rad, label));
  };
  /** 進入路の横断面。中心と、左右の縁までの幅 */
  const section = (w: Way, a: number) => {
    const p = onWay(w, w.tracks[0], a);
    const [lx, lz] = leftOf(p.dx, p.dz);
    const left = reach(p.x, p.z, lx, lz);
    const right = reach(p.x, p.z, -lx, -lz, 40);
    return { ...p, lx, lz, left, right, yaw: Math.atan2(-p.dx, -p.dz) };
  };
  /** 標示の実測データがない交差点の口か */
  const bare = (w: Way, node: string) => (node === 'v11h3' ? w.name === '昭和通り' : !node.startsWith('v1h') && !node.endsWith('h3'));

  for (const e of entries) {
    const w = e.way;
    const kind = kindOf(e.node);
    const s = section(w, e.stop);
    if (!inside(s.x, s.z, 40)) continue;
    const curbL = (back: number, out: number): XZ => {
      const q = section(w, e.stop - w.dir * back);
      return [q.x + q.lx * (q.left + out), q.z + q.lz * (q.left + out)];
    };
    const paint = bare(w, e.node) || (!w.two && kind !== 'signal' && !e.node.startsWith('v1h'));
    const give = e.lanes[0].stop;
    const last = onWay(w, w.tracks[w.tracks.length - 1], e.stop);
    // 停止線：いちばん左の縁から、右の車線の端まで
    const span = Math.hypot(last.x - s.x, last.z - s.z);
    const rightEnd = w.two ? span + 1.5 : s.right - 0.3;
    const mid = (rightEnd - s.left + 0.3) / 2;
    if (paint && (kind === 'signal' || give)) {
      k.mark(s.x - s.lx * mid, s.z - s.lz * mid, s.yaw, rightEnd + s.left - 0.3, 0.42);
    }
    if (paint && kind === 'signal') {
      const c = (s.right - s.left) / 2;
      k.crosswalk(s.x + s.dx * 3.4 - s.lx * c, s.z + s.dz * 3.4 - s.lz * c, s.yaw, s.left + s.right - 0.5, 3.6);
      if (e.lanes.length > 1) e.turns.forEach((t, i) => {
        const p = onWay(w, w.tracks[i], e.stop - w.dir * 9);
        const a = ((t.has(0) ? 's' : '') + (t.has(-1) ? 'l' : '') + (t.has(1) ? 'r' : '')) as 's';
        if (a.length < 3) k.arrow(p.x, p.z, s.yaw, a);
      });
    }
    if (give) {
      const t = onWay(w, w.tracks[0], e.stop - w.dir * 4.4);
      if (paint) k.text('止まれ', t.x, t.z, s.yaw, 1.8, 5);
      // 角が丸く削れているところでは、少し手前に立てる
      let [x, z] = curbL(0.3, 0.45);
      for (let q = 1; q < 6 && walk(x, z) < 0.25; q++) [x, z] = curbL(0.3 + q, 0.45);
      k.sign('stop', x, z, s.yaw, { h: 2.0, size: 0.7 });
      post(x, z, 0.05, '標識');
    }
    if (kind === 'left' && w.two) continue;
    if (kind === 'signal') {
      // 信号機は、交差点を渡った先の左の角に立てる
      const at = w.at.find(([n]) => n === e.node)!;
      let px: number;
      let pz: number;
      let room = 6;
      if (at[2] != null) {
        const q = section(w, at[2]);
        px = q.x + q.lx * (q.left + 0.8);
        pz = q.z + q.lz * (q.left + 0.8);
        room = q.left + (w.two ? span / 2 : 0);
      } else {
        // 突き当たり：左の歩道の並びを前へたどり、交わる道を渡った先の歩道に立てる
        const o = s.left + 0.8;
        let d = 0;
        while (d < 60 && walk(s.x + s.lx * o + s.dx * d, s.z + s.lz * o + s.dz * d) > 0) d += 0.25;
        while (d < 60 && walk(s.x + s.lx * o + s.dx * d, s.z + s.lz * o + s.dz * d) < 0.7) d += 0.25;
        if (d >= 60) d = 0;
        px = s.x + s.lx * o + s.dx * d;
        pz = s.z + s.lz * o + s.dz * d;
        room = s.left;
      }
      const arm = Math.max(2.4, Math.min(6, room));
      signalPole(k, signals, px, pz, s.yaw, arm, e.group);
      post(px, pz, 0.14, '信号機の柱');
      const name = SIGNALS[e.node];
      const c = Math.cos(s.yaw);
      const n = Math.sin(s.yaw);
      if (name) {
        const o = Math.max(0.9, arm * 0.42);
        const len = Math.max(1.5, name.length * 0.42);
        k.plate(name, '#f6f6f2', '#17479c', px + o * c, height(px, pz) + 5.55, pz - o * n, s.yaw, len, 0.44);
      }
    }
  }

  // ---- 一方通行の出口（こちらからは入れない） ----
  for (const w of WAYS) {
    if (w.two) continue;
    const back = (a: number, side: number): [number, number, number] | null => {
      const q = section(w, a);
      if (!inside(q.x, q.z, 20)) return null;
      // 出口から見た左右。向かってくる車に見せるので、向きは逆
      const d = side < 0 ? q.left : -q.right;
      const o = d + Math.sign(d) * 0.45;
      return [q.x + q.lx * o, q.z + q.lz * o, q.yaw + Math.PI];
    };
    w.at.forEach(([node, stop, start], i) => {
      const minor = kindOf(node) !== 'stop' || w.axis === 'z';
      if (stop != null) for (const side of [-1, 1]) {
        const p = back(stop + w.dir * 0.6, side);
        if (!p || walk(p[0], p[1]) < 0.25) continue;
        k.sign('noentry', p[0], p[1], p[2], { h: 2.2, size: 0.6 });
        post(p[0], p[1], 0.05, '標識');
      }
      // 入口には一方通行の標識
      if (start == null) return;
      const s = section(w, start + w.dir * 1.5);
      if (!inside(s.x, s.z, 20)) return;
      const x = s.x + s.lx * (s.left + 0.45);
      const z = s.z + s.lz * (s.left + 0.45);
      k.sign('limit30', x, z, s.yaw, { h: 2.15, size: 0.6 });
      post(x, z, 0.05, '標識');
      // 交わる道から見える向きにも付ける
      const cross = w.axis === 'x' ? 0 : Math.PI / 2;
      for (const f of [cross, cross + Math.PI]) {
        k.sign(s.dx * Math.cos(f) - s.dz * Math.sin(f) > 0 ? 'onewayR' : 'oneway', x, z, f, { h: 2.85, size: 0.3, pole: false });
      }
      if (w.name && minor && i < w.at.length) k.plate(w.name, '#2a5a3c', '#fff', x, height(x, z) + 1.72, z, s.yaw, Math.max(0.9, w.name.length * 0.2), 0.26);
      const mid = onWay(w, w.tracks[0], start + w.dir * 14);
      if (r() < 0.6) k.text('30', mid.x, mid.z, s.yaw, 1.4, 4, '#e9ab1c');
      if (r() < 0.8) k.arrow(...(Object.values(onWay(w, w.tracks[0], start + w.dir * 6)).slice(0, 2) as XZ), s.yaw, 's');
    });
  }

  // ---- 区画線・街路樹・街灯 ----
  const far = (x: number, z: number, d: number) => put.every(([a, c]) => Math.abs(a - x) > d || Math.abs(c - z) > d);
  for (const w of WAYS) {
    const nodes = w.at.map(([n, stop, start]) => ({ n, stop, start }));
    for (let i = 0; i < nodes.length - 1; i++) {
      const lo = nodes[i].start;
      const hi = nodes[i + 1].stop;
      if (lo == null || hi == null) continue;
      const a0 = Math.max(Math.min(lo, hi), w.axis === 'x' ? LIMIT.x0 - 60 : LIMIT.z0 - 60);
      const a1 = Math.min(Math.max(lo, hi), w.axis === 'x' ? LIMIT.x1 + 60 : LIMIT.z1 + 60);
      const road = (o: (a: number) => number): XZ[] => {
        const pts: XZ[] = [];
        const n = Math.max(1, Math.ceil((a1 - a0) / 8));
        for (let j = 0; j <= n; j++) {
          const a = a0 + ((a1 - a0) * j) / n;
          pts.push(w.axis === 'x' ? [a, o(a)] : [o(a), a]);
        }
        return pts;
      };
      if (w.two && w.paint) {
        // 大通りの車線の線。中央の線は片方の向きのときに1度だけ引く
        const T = w.tracks;
        const inner = T[T.length - 1];
        for (let j = 1; j < T.length; j++) k.line(road((a) => (lateral(T[j - 1], a) + lateral(T[j], a)) / 2), 0.12, WHITE, [5, 5]);
        const other = WAYS.find((v) => v.name === w.name && v.dir !== w.dir)!;
        const oi = other.tracks[other.tracks.length - 1];
        const gap = Math.abs(lateral(oi, (a0 + a1) / 2) - lateral(inner, (a0 + a1) / 2));
        if (gap < 6) {
          if (w.dir < 0) for (const s of [-0.12, 0.12]) k.line(road((a) => (lateral(inner, a) + lateral(oi, a)) / 2 + s), 0.12, YELLOW);
        } else k.line(road((a) => lateral(inner, a) + Math.sign(lateral(inner, a) - lateral(T[0], a)) * 1.6), 0.14, WHITE);
      } else if (!w.two) {
        // 路側帯の白い線。車道の縁に沿わせる
        for (const s of [-1, 1]) {
          const pts: XZ[] = [];
          for (let a = a0 + 1; a <= a1 - 1; a += 4) {
            const q = section(w, a);
            const d = s < 0 ? q.left : -q.right;
            if (Math.abs(d) > 5.5) { if (pts.length > 1) k.line(pts.splice(0), 0.12); pts.length = 0; continue; }
            pts.push([q.x + q.lx * (d - Math.sign(d) * 0.28), q.z + q.lz * (d - Math.sign(d) * 0.28)]);
          }
          if (pts.length > 1) k.line(pts, 0.12);
        }
      }
      // 路面の使い込まれた跡
      for (let a = a0 + 6; a < a1 - 6; a += 11 + r() * 12) {
        const q = section(w, a);
        const o = q.left - 0.8 - r() * 2.4;
        const x = q.x + q.lx * o;
        const z = q.z + q.lz * o;
        const v = r();
        if (v < 0.45) k.manhole(x, z, r() * 6);
        else if (v < 0.8) k.patch(x, z, q.yaw, 0.9 + r() * 1.2, 2 + r() * 5, 0.82);
        else k.crack(x, z, q.yaw + r() - 0.5, 2 + r() * 2);
      }
      // 歩道の木と街灯
      const trees = w.two || w.name === '並木通り';
      const sides = w.two ? [-1] : [-1, 1];
      for (const s of sides) {
        let n = s > 0 ? 1 : 0;
        for (let a = a0 + 4; a < a1 - 3; a += w.two ? 7.5 : 9, n++) {
          const q = section(w, a);
          const d = s < 0 ? q.left : q.right;
          if (d > 9 || !inside(q.x, q.z, 30)) continue;
          const o = -s * (d + (w.two ? 0.95 : 0.55));
          const x = q.x + q.lx * o;
          const z = q.z + q.lz * o;
          if (walk(x, z) < 0.35 || covered(x, z) || toWall(x, z) < (w.two ? 1.9 : 1.1) || !far(x, z, 2)) continue;
          const lampYaw = q.yaw + (s < 0 ? 0 : Math.PI);
          if (n % 4 === 1) {
            k.streetLight(x, z, lampYaw, lamps, w.two ? 8 : 6, w.two ? 2.2 : 0.9);
            post(x, z, 0.12, '街灯');
          } else if (trees && toWall(x, z) > 2.2) {
            k.tree(x, z, w.two ? 1.05 + r() * 0.3 : 0.75 + r() * 0.15, r);
            post(x, z, 0.15, '街路樹');
            if (w.two && r() < 0.5) {
              const g: XZ = [x + q.dx * 3.6, z + q.dz * 3.6];
              if (walk(g[0] - q.dx * 1.4, g[1] - q.dz * 1.4) > 0.5 && walk(g[0] + q.dx * 1.4, g[1] + q.dz * 1.4) > 0.5) {
                k.hedge(g[0], g[1], q.yaw, 2.8, 0.7, 0.5);
                colliders.push(box(g[0], g[1], 0.32, 1.4, q.yaw, '植え込み'));
              }
            }
          } else if (!w.two) {
            // 細い通りは、車止めの柱を並べる
            b.pole(m.metal, x, height(x, z), z, 0.05, 0.78, 0x3b3d3e, 0.05, 8);
            post(x, z, 0.06, '車止め');
          }
        }
      }
    }
  }

  // ---- 中央分離帯 ----
  for (const loop of map.isles) {
    const cx = loop.reduce((s, p) => s + p[0], 0) / loop.length;
    const cz = loop.reduce((s, p) => s + p[1], 0) / loop.length;
    if (!inside(cx, cz, 60)) continue;
    const zs = loop.map((p) => p[1]);
    const xs = loop.map((p) => p[0]);
    for (let i = 0; i < 40; i++) {
      const x = Math.min(...xs) + r() * (Math.max(...xs) - Math.min(...xs));
      const z = Math.min(...zs) + r() * (Math.max(...zs) - Math.min(...zs));
      if (walk(x, z) < 0.6 || !within(loop, x, z) || !far(x, z, 1.1) || put.length > 4000) continue;
      if (i % 6 === 0 && walk(x, z) > 0.9) {
        k.tree(x, z, 0.8 + r() * 0.3, r);
        post(x, z, 0.14, '街路樹');
      } else k.shrub(x, z, 0.5, r);
    }
  }

  for (const { a, b: e, walls } of COVERS) if (walls) for (const i of [0, 1]) {
    const [dx, dz] = [e[i][0] - a[i][0], e[i][1] - a[i][1]];
    const out = i ? 0.3 : -0.3;
    colliders.push(box((a[i][0] + e[i][0]) / 2 + out, (a[i][1] + e[i][1]) / 2, Math.hypot(dx, dz) / 2, 0.25, Math.atan2(-dz, dx), '建物'));
  }
  const { x0, x1, z0, z1 } = LIMIT;
  const cx = (x0 + x1) / 2;
  const cz = (z0 + z1) / 2;
  for (const [x, z, hx, hz] of [[cx, z0, (x1 - x0) / 2, 0.5], [cx, z1, (x1 - x0) / 2, 0.5], [x0, cz, 0.5, (z1 - z0) / 2], [x1, cz, 0.5, (z1 - z0) / 2]]) colliders.push(box(x, z, hx, hz, 0, '街の端'));
  for (const [a, c] of map.parapets) {
    if (!inside((a[0] + c[0]) / 2, (a[1] + c[1]) / 2, 30)) continue;
    colliders.push(box((a[0] + c[0]) / 2, (a[1] + c[1]) / 2, Math.hypot(c[0] - a[0], c[1] - a[1]) / 2, 0.15, Math.atan2(a[1] - c[1], c[0] - a[0]), '地下道の壁'));
  }

  b.finish(root);
  root.add(signals.buildMesh());
  const roads = WAYS.map((w) => ({ w, t: w.tracks[Math.floor(w.tracks.length / 2)] }));
  return {
    id: 'ginza', name: '銀座', root, colliders, stalls: [], lanes: net, signals, traffic: 42, far: 620, lamps,
    ground: { height, surface: (x, z) => (walk(x, z) > 0.2 ? WALK : ROAD) },
    limitAt: (x, z) => {
      let best = 9;
      let limit: number | null = null;
      for (const { w, t } of roads) {
        const [a, l] = w.axis === 'x' ? [x, z] : [z, x];
        const [e0, e1] = [t[0][0], t[t.length - 1][0]];
        if (a < Math.min(e0, e1) || a > Math.max(e0, e1)) continue;
        const d = Math.abs(l - lateral(t, a));
        if (d < best) [best, limit] = [d, w.limit];
      }
      return limit;
    },
    spawns: [
      { name: '中央通り（四丁目の手前）', x: -6.3, z: 104, yaw: 0 },
      { name: '晴海通り（数寄屋橋へ）', x: 104, z: 10.4, yaw: Math.PI / 2 },
      { name: '並木通り（一方通行）', x: -138.3, z: 232, yaw: 0 },
      { name: 'みゆき通り（信号のない交差点）', x: -166, z: 135.4, yaw: -Math.PI / 2 },
      { name: '外堀通り（高速道路の下）', x: -212.7, z: 92, yaw: Math.PI },
    ],
  };
}

function within(loop: XZ[], x: number, z: number) {
  let c = false;
  loop.forEach(([ax, az], i) => {
    const [bx, bz] = loop[(i + 1) % loop.length];
    if (az > z !== bz > z && x < ((bx - ax) * (z - az)) / (bz - az) + ax) c = !c;
  });
  return c;
}

/** 平らな面をまとめて1つの網目にする。三角形の向きは上向きにそろえる */
function sheet(root: Group, mt: Material, p: ArrayLike<number>, idx: ArrayLike<number>, unit: number, y: number, uv: number, color: (i: number) => number) {
  const n = p.length / 2;
  const pos = new Float32Array(n * 3);
  const nor = new Float32Array(n * 3);
  const tex = new Float32Array(n * 2);
  const col = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) {
    const x = p[i] * unit;
    const z = p[n + i] * unit;
    pos.set([x, y, z], i * 3);
    nor[i * 3 + 1] = 1;
    tex.set([x / uv, z / uv], i * 2);
    col.set(linear(color(i)), i * 3);
  }
  const index = new Uint32Array(idx);
  for (let t = 0; t < index.length; t += 3) {
    const [a, c, d] = [index[t], index[t + 1], index[t + 2]];
    if ((p[c] - p[a]) * (p[n + d] - p[n + a]) - (p[n + c] - p[n + a]) * (p[d] - p[a]) > 0) [index[t + 1], index[t + 2]] = [d, c];
  }
  const g = new BufferGeometry();
  g.setAttribute('position', new BufferAttribute(pos, 3));
  g.setAttribute('normal', new BufferAttribute(nor, 3));
  g.setAttribute('uv', new BufferAttribute(tex, 2));
  g.setAttribute('color', new BufferAttribute(col, 3));
  g.setIndex(new BufferAttribute(index, 1));
  const mesh = new Mesh(g, mt);
  mesh.receiveShadow = true;
  root.add(mesh);
}

/** 車道・歩道・縁石・標示・高架 */
function ground(root: Group, b: Builder, m: Materials, data: GinzaData, map: ReturnType<typeof roadMap>) {
  const E = 640;
  for (let x = -E; x < E; x += 80) for (let z = -E; z < E; z += 80) b.poly(m.asphalt, [[x, 0, z + 80], [x + 80, 0, z + 80], [x + 80, 0, z], [x, 0, z]]);
  sheet(root, m.concrete, data.get('lotP'), data.get('lotI'), data.unit, CURB, 3, () => 0x9b978d);
  sheet(root, m.walk, data.get('walkP'), data.get('walkI'), data.unit, CURB + 0.004, 2, () => 0xd9d5cd);
  const orange = data.get('markC');
  sheet(root, m.paint, data.get('markP'), data.get('markI'), data.unit, 0.012, 3, (i) => (orange[i] ? YELLOW : WHITE));

  // 縁石：車道の輪郭に沿って、立ち上がりと上の面と側溝を作る
  for (const loop of map.roads) for (let i = 0; i < loop.length; i++) {
    let p = loop[i];
    let q = loop[(i + 1) % loop.length];
    if (Math.max(Math.abs(p[0]), Math.abs(p[1]), Math.abs(q[0]), Math.abs(q[1])) > 440) continue;
    const len = Math.hypot(q[0] - p[0], q[1] - p[1]);
    if (len < 0.05) continue;
    let nx = (q[1] - p[1]) / len;
    let nz = -(q[0] - p[0]) / len;
    const mx = (p[0] + q[0]) / 2;
    const mz = (p[1] + q[1]) / 2;
    // n は歩道の側を向かせる
    if (map.walk(mx + nx * 0.5, mz + nz * 0.5) < map.walk(mx - nx * 0.5, mz - nz * 0.5)) {
      [p, q] = [q, p];
      nx = -nx;
      nz = -nz;
    }
    const at = (v: XZ, o: number, y: number): P3 => [v[0] + nx * o, y, v[1] + nz * o];
    b.poly(m.concrete, [at(p, 0, 0), at(q, 0, 0), at(q, 0, CURB), at(p, 0, CURB)], { color: 0xa5a49e, normal: [-nx, 0, -nz] });
    b.poly(m.concrete, [at(p, 0, CURB + 0.006), at(q, 0, CURB + 0.006), at(q, 0.18, CURB + 0.006), at(p, 0.18, CURB + 0.006)], { color: 0xc2c0b9, normal: [0, 1, 0] });
    b.poly(m.gutter, [at(p, -0.4, 0.005), at(q, -0.4, 0.005), at(q, 0, 0.005), at(p, 0, 0.005)], { color: 0xb9b6ad, normal: [0, 1, 0] });
  }
  for (const loop of map.isles) b.poly(m.concrete, flatUp(loop).map(([x, z]): P3 => [x, CURB + 0.002, z]), { color: 0x7d8a63, normal: [0, 1, 0] });

  // 道をまたぐ建物の下：天井と明かり、通り抜けの壁
  for (const { a, b: e, walls } of COVERS) {
    const Y = 4.7;
    const n = walls ? 12 : 1;
    const mix = (p: XZ, q: XZ, t: number): XZ => [p[0] + (q[0] - p[0]) * t, p[1] + (q[1] - p[1]) * t];
    for (let i = 0; i < n; i++) {
      const [p, q, u, v] = [mix(a[0], e[0], i / n), mix(a[1], e[1], i / n), mix(a[1], e[1], (i + 1) / n), mix(a[0], e[0], (i + 1) / n)];
      const roof = [p, q, u, v];
      const s = roof.reduce((t, c, j) => t + c[0] * roof[(j + 1) % 4][1] - c[1] * roof[(j + 1) % 4][0], 0);
      if (s < 0) roof.reverse();
      b.poly(m.wall, roof.map(([x, z]): P3 => [x, Y, z]), { color: 0xb9b6ae, normal: [0, -1, 0], cast: true });
      const c = mix(mix(p, q, 0.5), mix(v, u, 0.5), 0.5);
      b.box(m.glow, c[0], Y - 0.06, c[1], walls ? 1.6 : 0.5, 0.05, walls ? 0.3 : 0.5, { color: 0xfff1d6, bottom: true, cast: false });
      if (walls) for (const [g, h] of [[p, v], [u, q]]) b.poly(m.wall, [[h[0], 0, h[1]], [g[0], 0, g[1]], [g[0], Y, g[1]], [h[0], Y, h[1]]], { color: 0xcfc9bd, cast: true });
    }
  }

  // 地下道の口のまわりの低い壁
  for (const [a, c] of map.parapets) {
    const len = Math.hypot(c[0] - a[0], c[1] - a[1]);
    b.box(m.concrete, (a[0] + c[0]) / 2, 0, (a[1] + c[1]) / 2, len + 0.2, 1, 0.3, { rot: Math.atan2(a[1] - c[1], c[0] - a[0]), color: 0xb4b2ab, cast: true });
  }
  for (const loop of map.lows) sheetLoop(b, m, loop);

  // 高架の道路。上の面だけのデータに、裏側と縁の壁を付ける
  const d = data.get('deck');
  const n = d.length / 3;
  const v = (i: number): P3 => [d[i] * data.unit, d[n + i] * data.unit, d[2 * n + i] * data.unit];
  const edges = new Map<string, [P3, P3, number]>();
  const key = (p: P3) => p.map((s) => Math.round(s * 20)).join();
  const down = (p: P3): P3 => [p[0], p[1] - 0.9, p[2]];
  for (let i = 0; i < n; i += 3) {
    let t = [v(i), v(i + 1), v(i + 2)];
    if ((t[1][0] - t[0][0]) * (t[2][2] - t[0][2]) - (t[1][2] - t[0][2]) * (t[2][0] - t[0][0]) > 0) t = [t[0], t[2], t[1]];
    if (t[0][1] < 3.6) continue; // 地面に近いところは、建物の中の床
    b.poly(m.concrete, t, { color: 0x8e8d88, cast: true });
    b.poly(m.concrete, [down(t[0]), down(t[2]), down(t[1])], { color: 0xa3a19a, cast: true });
    for (let j = 0; j < 3; j++) {
      const p = t[j];
      const q = t[(j + 1) % 3];
      const rev = edges.get(`${key(q)}|${key(p)}`);
      if (rev) rev[2]++;
      else edges.set(`${key(p)}|${key(q)}`, [p, q, 1]);
    }
  }
  for (const [p, q, c] of edges.values()) {
    if (c > 1) continue;
    const up = (s: P3): P3 => [s[0], s[1] + 1, s[2]];
    b.poly(m.concrete, [down(p), down(q), up(q), up(p)], { color: 0xb6b4ad, cast: true });
    b.poly(m.concrete, [q, p, up(p), up(q)], { color: 0xa5a39c });
  }
}

const flatUp = (loop: XZ[]): XZ[] => {
  const a = loop.reduce((s, [x, z], i) => s + x * loop[(i + 1) % loop.length][1] - z * loop[(i + 1) % loop.length][0], 0);
  return a > 0 ? [...loop].reverse() : loop;
};

function sheetLoop(b: Builder, m: Materials, loop: XZ[]) {
  b.poly(m.solid, flatUp(loop).map(([x, z]): P3 => [x, CURB + 0.01, z]), { color: 0x2c2d2e, normal: [0, 1, 0] });
}

/** 写真を貼った壁。写真のページごとに1つの網目にまとめる */
function photoWalls(root: Group, m: Materials, data: GinzaData) {
  const wall = data.get('wall');
  const p = data.get('pos');
  const glazed = data.get('wallW');
  const uv = data.get('uv');
  const idx = data.get('idx');
  const N = p.length / 3;
  const sum = new Map<number, [number, number]>();
  for (let i = 0; i < wall.length; i += 3) {
    const s = sum.get(wall[i]) ?? [0, 0];
    s[0] += wall[i + 1];
    s[1] += wall[i + 2] * 3;
    sum.set(wall[i], s);
  }
  const out = new Map([...sum].map(([page, [nv, ni]]) => [page, { pos: new Float32Array(nv * 3), nor: new Float32Array(nv * 3), uv: new Float32Array(nv * 2), kind: new Float32Array(nv), idx: new Uint32Array(ni), v: 0, i: 0 }]));
  let v0 = 0;
  let i0 = 0;
  for (let w = 0; w < wall.length; w += 3) {
    const o = out.get(wall[w])!;
    const nv = wall[w + 1];
    const ni = wall[w + 2] * 3;
    // 1枚の壁は平らなので、三角形の向きを足し合わせて法線にする
    let nx = 0;
    let ny = 0;
    let nz = 0;
    const at = (i: number, c: number) => p[c * N + v0 + idx[i]] * data.unit;
    for (let i = i0; i < i0 + ni; i += 3) {
      const [ax, ay, az] = [at(i, 0), at(i, 1), at(i, 2)];
      const [bx, by, bz] = [at(i + 1, 0) - ax, at(i + 1, 1) - ay, at(i + 1, 2) - az];
      const [cx, cy, cz] = [at(i + 2, 0) - ax, at(i + 2, 1) - ay, at(i + 2, 2) - az];
      nx += by * cz - bz * cy;
      ny += bz * cx - bx * cz;
      nz += bx * cy - by * cx;
    }
    const l = Math.hypot(nx, ny, nz) || 1;
    // 同じ平面の上にある壁は、同じ仕上げにする
    const plane = Math.round((nx * at(i0, 0) + nz * at(i0, 2)) / l) * 0.618 + Math.round((Math.atan2(nz, nx) * 12) / Math.PI) * 0.377;
    // 窓を別に作ってある壁は 2 を足して、写真の暗いところに明かりをともさないようにする
    const kind = plane - Math.floor(plane) + (glazed[w / 3] ? 2 : 0);
    for (let i = 0; i < nv; i++) {
      const j = o.v + i;
      o.kind[j] = kind;
      for (let c = 0; c < 3; c++) o.pos[j * 3 + c] = p[c * N + v0 + i] * data.unit;
      o.nor.set([nx / l, ny / l, nz / l], j * 3);
      o.uv[j * 2] = uv[v0 + i] / 65535;
      o.uv[j * 2 + 1] = uv[N + v0 + i] / 65535;
    }
    for (let i = 0; i < ni; i++) o.idx[o.i + i] = idx[i0 + i] + o.v;
    o.v += nv;
    o.i += ni;
    v0 += nv;
    i0 += ni;
  }
  for (const [page, o] of out) {
    const g = new BufferGeometry();
    g.setAttribute('position', new BufferAttribute(o.pos, 3));
    g.setAttribute('normal', new BufferAttribute(o.nor, 3));
    g.setAttribute('uv', new BufferAttribute(o.uv, 2));
    g.setAttribute('kind', new BufferAttribute(o.kind, 1));
    g.setIndex(new BufferAttribute(o.idx, 1));
    const mesh = new Mesh(g, m.cityPhoto(data.pages[page] ?? null));
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    root.add(mesh);
  }
}

/** 建物の足もとの線 */
function footings(data: GinzaData): (Base & { front: boolean })[] {
  const bp = data.get('baseP');
  const h = data.get('baseH');
  const f = data.get('baseF');
  const n = h.length;
  return Array.from(h, (top, i) => ({ x0: bp[i] * data.unit, z0: bp[n + i] * data.unit, x1: bp[2 * n + i] * data.unit, z1: bp[3 * n + i] * data.unit, h: top, front: !!f[i], main: false }));
}

/** 写真から読み取った位置に窓をはめる。見えない区画を省けるよう、120m ごとに分ける */
function windows(root: Group, m: Materials, data: GinzaData) {
  const P = data.get('winP');
  const C = data.get('winC');
  const n = P.length / 6;
  const at = (c: number, i: number) => P[c * n + i] * data.unit;
  const blocks = new Map<string, number[]>();
  for (let i = 0; i < n; i++) {
    const key = `${Math.floor(at(0, i) / 120)},${Math.floor(at(2, i) / 120)}`;
    const list = blocks.get(key);
    if (list) list.push(i);
    else blocks.set(key, [i]);
  }
  const material = m.cityWindow();
  for (const list of blocks.values()) {
    const N = list.length * 4;
    const pos = new Float32Array(N * 3);
    const nor = new Float32Array(N * 3);
    const uv = new Float32Array(N * 2);
    const span = new Float32Array(N * 2);
    const tone = new Uint8Array(N * 3);
    const skin = new Uint8Array(N * 3);
    const idx = new Uint32Array(list.length * 6);
    list.forEach((i, k) => {
      const [x, y, z, dx, dz, h] = [0, 1, 2, 3, 4, 5].map((c) => at(c, i));
      const w = Math.hypot(dx, dz);
      const nx = -dz / w;
      const nz = dx / w;
      for (let c = 0; c < 4; c++) {
        const j = k * 4 + c;
        const s = c === 1 || c === 2 ? 1 : 0;
        const t = c > 1 ? 1 : 0;
        pos.set([x + dx * s + nx * 0.02, y + h * t, z + dz * s + nz * 0.02], j * 3);
        nor.set([nx, 0, nz], j * 3);
        uv.set([w * s, h * t], j * 2);
        span.set([w, h], j * 2);
        for (let q = 0; q < 3; q++) {
          tone[j * 3 + q] = C[q * n + i];
          skin[j * 3 + q] = C[(q + 3) * n + i];
        }
      }
      idx.set([0, 1, 2, 0, 2, 3].map((q) => q + k * 4), k * 6);
    });
    const g = new BufferGeometry();
    g.setAttribute('position', new BufferAttribute(pos, 3));
    g.setAttribute('normal', new BufferAttribute(nor, 3));
    g.setAttribute('at', new BufferAttribute(uv, 2));
    g.setAttribute('span', new BufferAttribute(span, 2));
    g.setAttribute('tone', new BufferAttribute(tone, 3, true));
    g.setAttribute('skin', new BufferAttribute(skin, 3, true));
    g.setIndex(new BufferAttribute(idx, 1));
    const mesh = new Mesh(g, material);
    mesh.receiveShadow = true;
    root.add(mesh);
  }
}

import { ColliderGrid, box, circle, type Collider } from '../physics/ground';
import { atGate, atStation, EAST_ZEBRA } from './ayase-site';
import type { P3 } from './builder';
import type { Kit } from './kit';
import { getQuality, rng } from './materials';
import { along, type At, type RouteEdge, type TileData, type XZ } from './route-data';
import { vendingFace, roundFace, crossingFace, type TileSigns } from './route-signs';
import { mainPole, type Cycle, type Plan } from './route-tile';

/** 電柱 [x, z, 線の向き] */
export type Pole = [number, number, number];

/** 写真で、青い帯の横にオレンジのポールが並んでいるのを確かめた道 */
const POSTED = new Set(['川の手通り']);

const shift = (q: At, o: number): XZ => [q.x + q.lx * o, q.z + q.lz * o];
const seedOf = (x: number, z: number) => Math.abs(Math.round(x * 13.7 + z * 7.3)) + 3;

interface Site {
  P: Plan;
  k: Kit;
  t: TileData;
  board: TileSigns;
  grid: ColliderGrid;
  inside: (x: number, z: number) => boolean;
  put: (c: Collider) => void;
  /** (x, z) から r [m] に物がないか。skip は、重なってもよい物 */
  free: (x: number, z: number, r: number, skip?: RegExp) => boolean;
  tops: Map<Collider, number>;
}

/** 道ばたの細かい物：引き込み線、脇道の電柱、植え込み、標識、カーブミラー、自動販売機。ほかの物を置いたあとに、空いている所へ足す */
export function* dressStreet(P: Plan, k: Kit, t: TileData, board: TileSigns, colliders: Collider[], poles: Pole[], tops: Map<Collider, number>, inside: (x: number, z: number) => boolean) {
  const grid = new ColliderGrid(colliders);
  const near: Collider[] = [];
  const S: Site = {
    P, k, t, board, grid, inside, tops,
    put: (c) => { colliders.push(c); grid.add(c); },
    free: (x, z, r, skip) => grid.near(x, z, r + 0.1, near).every((c) => {
      if (skip?.test(c.label)) return true;
      const [dx, dz, cs, sn] = [x - c.x, z - c.z, Math.cos(c.rot), Math.sin(c.rot)];
      const [u, v] = [Math.max(0, Math.abs(dx * cs - dz * sn) - c.hx), Math.max(0, Math.abs(dx * sn + dz * cs) - c.hz)];
      return Math.hypot(u, v) - c.r >= r;
    }),
  };
  yield* sidePoles(S, poles);
  yield* joints(S, poles);
  for (const [i, p] of poles.entries()) {
    drops(S, p);
    if (i % 6 === 5) yield;
  }
  const reach = t.size * 0.75 + 20;
  const [mx, mz] = [t.x0 + t.size / 2, t.z0 + t.size / 2];
  for (const e of P.ix.edges) {
    if (!e.x.some((x, i) => Math.abs(x - mx) < reach && Math.abs(e.z[i] - mz) < reach)) continue;
    signs(S, e);
    shrubs(S, e);
    if (POSTED.has(e.name)) flexPosts(S, e, P.cycle.get(e) ?? []);
    yield;
  }
  mirrors(S);
  yield;
  yield* vendings(S);
}

/** 脇道の電柱。口から奥へ、道の真ん中をたどりながら立てる */
function* sidePoles(S: Site, poles: Pole[]) {
  const { P, k, t, inside, free, put } = S;
  const low = getQuality() === 'low';
  const road = (x: number, z: number) => inside(x, z) && t.kindAt(x, z) === 1;
  /** 道の真ん中から横へ、車道の終わるところまで */
  const width = (x: number, z: number, lx: number, lz: number) => {
    let d = 0.5;
    while (d < 6 && road(x + lx * d, z + lz * d)) d += 0.5;
    return d;
  };
  for (const [x0, z0, ux, uz, half] of P.ix.side) {
    if (!inside(x0, z0) || half > 5 || P.nearMain(x0, z0) > 25) continue;
    let [x, z, dx, dz] = [x0 - ux * 3, z0 - uz * 3, -ux, -uz];
    const side = seedOf(x0, z0) % 2 ? 1 : -1;
    let last: Pole | null = null;
    // 大通りの電柱が近くにあれば、そこから線を引く
    const from = poles.reduce<{ p: Pole; d: number } | null>((b, p) => { const d = Math.hypot(p[0] - x, p[1] - z); return d < 34 && (!b || d < b.d) ? { p, d } : b; }, null);
    for (let s = 3; s < (low ? 42 : 76); s += 3) {
      if (!road(x, z)) break;
      const [l, r] = [width(x, z, dz, -dx), width(x, z, -dz, dx)];
      if (l + r > 9) { if (s > 12) break; }
      else {
        x += dz * (l - r) * 0.3;
        z -= dx * (l - r) * 0.3;
      }
      if (s === 12 || s === 39 || s === 66) {
        const w = side > 0 ? l : r;
        let at: XZ | null = null;
        for (const o of [w + 0.3, w + 0.7, w + 1.1]) {
          const [px, pz] = [x + dz * side * o, z - dx * side * o];
          if (!inside(px, pz) || t.kindAt(px, pz) === 1 || !free(px, pz, 0.35) || P.covered(px, pz) || P.nearLane(px, pz, 2.4) || atStation(px, pz)) continue;
          at = [px, pz];
          break;
        }
        if (at && !poles.some((p) => Math.hypot(p[0] - at[0], p[1] - at[1]) < 17)) {
          const pole: Pole = [at[0], at[1], Math.atan2(-dx, -dz)];
          k.utilityPole(...pole, true);
          put(circle(at[0], at[1], 0.17, '電柱'));
          poles.push(pole);
          const prev: Pole | null = last ?? from?.p ?? null;
          if (prev && Math.hypot(prev[0] - at[0], prev[1] - at[1]) < 46 && ![0.25, 0.5, 0.75].some((f) => P.covered(prev[0] + (at[0] - prev[0]) * f, prev[1] + (at[1] - prev[1]) * f) || inBuilding(S, prev[0] + (at[0] - prev[0]) * f, prev[1] + (at[1] - prev[1]) * f))) k.wires([prev[0], prev[1]], at, pole[2], true);
          last = pole;
        } else last = null;
      }
      // 次の一歩：まっすぐ行けなければ、少し向きを変える
      const turn = [0, 0.15, -0.15, 0.35, -0.35, 0.6, -0.6].find((a) => {
        const [c, q] = [Math.cos(a), Math.sin(a)];
        const [vx, vz] = [dx * c - dz * q, dx * q + dz * c];
        return road(x + vx * 3, z + vz * 3) && road(x + vx * 6, z + vz * 6);
      });
      if (turn === undefined) break;
      [dx, dz] = [dx * Math.cos(turn) - dz * Math.sin(turn), dx * Math.sin(turn) + dz * Math.cos(turn)];
      x += dx * 3;
      z += dz * 3;
    }
    yield;
  }
}

/** 交差点の上を渡して、道と道の電線をつなぐ */
function* joints(S: Site, poles: Pole[]) {
  const { P, k, inside } = S;
  const arms = new Map<number, { at: XZ; yaw: number }[]>();
  for (const e of P.ix.edges) {
    if (e.ow || e.inner) continue;
    const last = Math.floor((e.len - 22 - 24) / 31);
    for (const [node, n] of [[e.a, 0], [e.b, last]] as const) {
      const at = mainPole(P, e, n);
      // 建物などがあって立てられなかった電柱からは、線を引かない
      if (!at || !poles.some((p) => p[0] === at[0] && p[1] === at[1])) continue;
      const l = arms.get(node) ?? [];
      l.push({ at, yaw: along(e, n ? e.len : 0).yaw });
      arms.set(node, l);
    }
  }
  yield;
  for (const [node, l] of arms) {
    if (P.ix.nodes[node].end) continue;
    const done = new Set<string>();
    l.forEach(({ at, yaw }, i) => {
      // いちばん近い2本へ渡す
      const to = l.map((q, j) => ({ q, j, d: Math.hypot(q.at[0] - at[0], q.at[1] - at[1]) })).filter((v) => v.j !== i && v.d > 6 && v.d < 78).sort((a, b) => a.d - b.d).slice(0, 2);
      for (const { q, j } of to) {
        const id = `${Math.min(i, j)}:${Math.max(i, j)}`;
        if (done.has(id)) continue;
        done.add(id);
        const mid = (f: number): XZ => [at[0] + (q.at[0] - at[0]) * f, at[1] + (q.at[1] - at[1]) * f];
        if (!inside(...mid(0.5)) || [0, 0.2, 0.4, 0.6, 0.8, 1].some((f) => P.covered(...mid(f)))) continue;
        if ([0.15, 0.3, 0.45, 0.6, 0.75, 0.9].some((f) => inBuilding(S, ...mid(f)))) continue;
        k.wires(at, q.at, Math.cos(yaw - Math.atan2(at[0] - q.at[0], at[1] - q.at[1])) >= 0 ? yaw : yaw + Math.PI, true);
      }
    });
  }
}

const found: Collider[] = [];
const inBuilding = (S: Site, x: number, z: number, but?: Collider) => S.grid.near(x, z, 0.1, found).some((c) => c !== but && c.label === '建物' && Math.abs((x - c.x) * Math.cos(c.rot) - (z - c.z) * Math.sin(c.rot)) < c.hx && Math.abs((x - c.x) * Math.sin(c.rot) + (z - c.z) * Math.cos(c.rot)) < c.hz);

/** 電柱から、まわりの建物へ引き込む線。道の向かい側へも渡す */
function drops(S: Site, [x, z, yaw]: Pole) {
  const { P, k, grid, tops } = S;
  const low = getQuality() === 'low';
  const [lx, lz] = [Math.cos(yaw), -Math.sin(yaw)];
  const list: { c: Collider; d: number; x: number; z: number; far: boolean }[] = [];
  for (const c of grid.near(x, z, 21, []).filter((c) => tops.has(c))) {
    const [cs, sn] = [Math.cos(c.rot), Math.sin(c.rot)];
    const [dx, dz] = [x - c.x, z - c.z];
    const u = Math.max(-c.hx + 0.3, Math.min(c.hx - 0.3, dx * cs - dz * sn));
    const v = Math.max(-c.hz + 0.3, Math.min(c.hz - 0.3, dx * sn + dz * cs));
    // いちばん近い壁の上の点
    const [a, b] = Math.abs(dx * cs - dz * sn) - c.hx > Math.abs(dx * sn + dz * cs) - c.hz ? [Math.sign(dx * cs - dz * sn) * c.hx, v] : [u, Math.sign(dx * sn + dz * cs) * c.hz];
    const [px, pz] = [c.x + a * cs + b * sn, c.z - a * sn + b * cs];
    const d = Math.hypot(px - x, pz - z);
    if (d < 1.2 || d > 20) continue;
    if ([0.3, 0.6, 0.85].some((f) => P.covered(x + (px - x) * f, z + (pz - z) * f) || inBuilding(S, x + (px - x) * f, z + (pz - z) * f, c))) continue;
    list.push({ c, d, x: px, z: pz, far: P.nearMain((x + px) / 2, (z + pz) / 2) < P.nearMain(x, z) - 2 });
  }
  list.sort((a, b) => a.d - b.d);
  const own = list.filter((q) => !q.far);
  const over = list.filter((q) => q.far);
  const y = k.h(x, z);
  for (const [i, q] of [...own.slice(0, low ? 1 : 3), ...over.slice(0, low ? 1 : 2)].entries()) {
    const g = k.h(q.x, q.z);
    const e = Math.sign((q.x - x) * lx + (q.z - z) * lz) || 1;
    const from: P3 = [x + lx * e * 0.2, y + 7.1 - (i % 3) * 0.35, z + lz * e * 0.2];
    // 道をまたぐ線は、車の上に余裕をとる
    const to: P3 = [q.x, g + Math.min(q.far ? 7 : 6, Math.max(q.far ? 5 : 2.7, tops.get(q.c)! * 0.72)), q.z];
    if (q.far && tops.get(q.c)! < 5.4) continue;
    const sag = q.far ? 0.28 : 0.2 + q.d * 0.02;
    let prev = from;
    const n = low ? 2 : 4;
    for (let j = 1; j <= n; j++) {
      const f = j / n;
      const cur: P3 = [from[0] + (to[0] - from[0]) * f, from[1] + (to[1] - from[1]) * f - sag * 4 * f * (1 - f), from[2] + (to[2] - from[2]) * f];
      k.b.limb(k.m.solid, prev, cur, 0.013, 0.013, 0x26282a, 3, 1, false);
      prev = cur;
    }
  }
}

/** 道の左右の縁で、車道のすぐ外に物を立てられる所 */
function verge(S: Site, e: RouteEdge, s: number, side: 1 | -1, r = 0.3): { x: number; z: number; q: At } | null {
  const q = along(e, s);
  const room = (side > 0 ? q.L : q.R) - q.car / 2;
  for (const d of room > 1.5 ? [0.36, 0.5] : [room + 0.35, room - 0.3]) {
    const [x, z] = shift(q, side * (q.car / 2 + d));
    if (!S.inside(x, z) || (S.t.kindAt(x, z) === 1 && S.t.walk(x, z) < 0.15) || !S.free(x, z, r) || S.P.covered(x, z) || atGate(x, z)) continue;
    return { x, z, q };
  }
  return null;
}

const mouthAt = (P: Plan, e: RouteEdge, s: number, side: number, pad: number) => (P.mouths.get(e) ?? []).some((g) => g.side === side && Math.abs(g.s - s) < g.half + pad);

/** 駐車禁止と、自転車も通れる歩道の標識 */
function signs(S: Site, e: RouteEdge) {
  if (!e.big || e.len < 90) return;
  const { k, board } = S;
  const low = getQuality() === 'low';
  const post = (at: { x: number; z: number; q: At }, side: number, plates: ['parking' | 'shared' | 'crossing', number][]) => {
    const y = k.h(at.x, at.z);
    const yaw = at.q.yaw + (side > 0 ? 0 : Math.PI);
    const top = plates.reduce((a, [, h]) => Math.max(a, h), 0);
    k.b.pole(k.m.metal, at.x, y, at.z, 0.035, top + 0.6, 0xc9ccce, 0.035, 6);
    for (const [kind, h] of plates) board.face(`t:${kind}`, at.x + Math.sin(yaw) * 0.05, y + h, at.z + Math.cos(yaw) * 0.05, yaw, 0.6, 0.6, low ? 120 : 110, kind === 'crossing' ? crossingFace : roundFace(kind));
    S.put(circle(at.x, at.z, 0.05, '標識'));
  };
  for (const side of e.ow ? [1] as const : [1, -1] as const) for (let d = 46; d < e.len - 34; d += 165) {
    const s = side > 0 ? d : e.len - d;
    const at = [0, 5, 10, 15].map((o) => (mouthAt(S.P, e, s + side * o, side, 1.5) ? null : verge(S, e, s + side * o, side, 0.9))).find(Boolean);
    if (!at) continue;
    const wide = (side > 0 ? at.q.L : at.q.R) - at.q.car / 2 > 2.8;
    post(at, side, wide ? [['parking', 1.95], ['shared', 2.6]] : [['parking', 2.2]]);
  }
  // 信号のない横断歩道
  for (const [zx, zz] of [EAST_ZEBRA]) {
    const i = e.x.reduce((b, x, n) => (Math.hypot(x - zx, e.z[n] - zz) < Math.hypot(e.x[b] - zx, e.z[b] - zz) ? n : b), 0);
    if (Math.hypot(e.x[i] - zx, e.z[i] - zz) > 12) continue;
    for (const side of [1, -1] as const) {
      const at = [15, 18, 21, 25, 30].map((o) => verge(S, e, e.s[i] - side * o, side)).find(Boolean);
      if (at) post(at, side, [['crossing', 2.1]]);
    }
  }
}

/** 車道ぎわの低い植え込み。広い歩道で、柵のない区間に植える */
function shrubs(S: Site, e: RouteEdge) {
  if (!e.big) return;
  const { P, k, t, inside, free, put } = S;
  const seed = Math.abs(Math.round(e.x[0] * 3 + e.z[0]));
  const L = 2;
  /** s から 2 m に植えられるなら、その両はし */
  const spot = (side: 1 | -1, s: number, n: number): [XZ, XZ] | null => {
    // 12 m 続けて、2 m あける。道ごとに、植える側と休む区間がある
    if (n % 7 === 6 || (seed + Math.floor(n / 14) * 5 + (side > 0 ? 2 : 0)) % 4 === 0 || mouthAt(P, e, s + 1, side, 2.4) || e.bridge.some(([a, b]) => s > a - 6 && s < b + 6)) return null;
    const [a, b] = [along(e, s), along(e, s + L)];
    if (Math.min(...[a, b].map((q) => (side > 0 ? q.L : q.R) - q.car / 2)) < 3.1) return null;
    const [u, v] = [a, b].map((q) => shift(q, side * (q.car / 2 + 0.52)));
    const [x, z] = [(u[0] + v[0]) / 2, (u[1] + v[1]) / 2];
    if (!inside(x, z) || t.walk(...u) < 0.2 || t.walk(...v) < 0.2 || atGate(x, z) || Math.hypot(x - EAST_ZEBRA[0], z - EAST_ZEBRA[1]) < 26) return null;
    if (![u, [x, z] as XZ, v].every(([px, pz]) => free(px, pz, 0.36, /^(標識|街灯|電柱|植え込み)$/)) || P.nearLane(x, z, 1.75)) return null;
    return [u, v];
  };
  const from = Math.max(30, e.stop[0] + 12);
  const h = 0.5 + (seed % 3) * 0.08;
  for (const side of [1, -1] as const) {
    let last = false;
    let cur = spot(side, from, 0);
    for (let s = from, n = 0; s < e.len - Math.max(30, e.stop[1] + 12); s += L, n++) {
      const next = spot(side, s + L, n + 1);
      if (cur) {
        const [u, v] = cur;
        const [x, z] = [(u[0] + v[0]) / 2, (u[1] + v[1]) / 2];
        const yaw = Math.atan2(u[0] - v[0], u[1] - v[1]);
        k.b.box(k.m.concrete, x, k.h(x, z) - 0.05, z, 0.74, 0.12, L, { rot: yaw, color: 0xb6b3aa, cast: false });
        k.verge(u, v, 0.6, h, [!last, !next]);
        put(box(x, z, 0.3, L / 2, yaw, '植え込み'));
      }
      last = !!cur;
      cur = next;
    }
  }
}

/** 青い帯と車線の間に並ぶ、やわらかいポール。踏んでも倒れて戻る物なので、ぶつからない */
function flexPosts(S: Site, e: RouteEdge, cyc: Cycle[]) {
  const { P, k, t, inside } = S;
  const p = getQuality() === 'low' ? 5 : 7;
  for (const c of cyc) {
    if (!c.lane) continue;
    const end = c.side > 0 ? e.len - e.stop[1] : e.stop[0];
    for (let d = 7; d < 58; d += 2.6) {
      const s = end - c.side * d;
      if (s < c.from + 3 || s > c.to - 3 || mouthAt(P, e, s, c.side, 3)) continue;
      const q = along(e, s);
      const [x, z] = shift(q, c.side * (q.car / 2 - 1.5));
      if (!inside(x, z) || t.kindAt(x, z) !== 1) continue;
      const y = t.base(x, z);
      k.b.pole(k.m.metal, x, y, z, 0.1, 0.04, 0xff8038, 0.09, p);
      k.b.pole(k.m.metal, x, y + 0.04, z, 0.04, 0.72, 0xff9248, 0.036, p);
      for (const h of [0.42, 0.6]) k.b.pole(k.m.metal, x, y + h, z, 0.043, 0.07, 0xf2f2ee, 0.043, p);
    }
  }
}

/** 見通しの悪い、脇道の角のカーブミラー */
function mirrors(S: Site) {
  const { P, k, t, inside, free, put } = S;
  for (const [x, z, ux, uz, half] of P.ix.side) {
    if (!inside(x, z) || half < 1.5 || half > 4 || P.nearMain(x, z) > 25 || seedOf(x, z) % 3) continue;
    if (P.approaches.some((a) => a.group >= 0 && Math.hypot(P.ix.nodes[a.node].x - x, P.ix.nodes[a.node].z - z) < 26)) continue;
    // 止まれの標識の、反対側の角
    const [rx, rz] = [-uz, ux];
    for (const d of [half + 0.4, half + 0.8, half + 1.2]) {
      const [px, pz] = [x - ux * 0.6 + rx * d, z - uz * 0.6 + rz * d];
      if (!inside(px, pz) || (t.kindAt(px, pz) === 1 && t.walk(px, pz) < 0.2) || !free(px, pz, 0.4) || P.covered(px, pz) || atStation(px, pz)) continue;
      const y = k.h(px, pz);
      const C = 0xe06a1c;
      k.b.pole(k.m.metal, px, y, pz, 0.04, 2.75, C, 0.04, 7);
      // 出てくる車に、大通りを左右から見せる
      const [fx, fz] = [-ux * 0.8 - rx * 0.6, -uz * 0.8 - rz * 0.6];
      const at = (f: number): P3 => [px + fx * f, y + 2.42 - f * 0.12, pz + fz * f];
      k.b.limb(k.m.metal, at(0.05), at(0.12), 0.34, 0.36, C, 14, 1);
      k.b.limb(k.m.metal, at(0.12), at(0.125), 0.36, 0.3, C, 14, 1, false);
      k.b.limb(k.m.glass, at(0.12), at(0.16), 0.3, 0.17, 0xb9c6cc, 14, 1, false);
      k.b.limb(k.m.glass, at(0.16), at(0.172), 0.17, 0.001, 0xb9c6cc, 14, 1, false);
      put(circle(px, pz, 0.05, 'カーブミラー'));
      break;
    }
  }
}

/** 建物の壁ぎわの自動販売機 */
function* vendings(S: Site) {
  const { P, k, t, board, tops, inside, free, put } = S;
  const COLORS = [0xc8312b, 0xe9ebea, 0x2a62ae, 0xe9ebea, 0x2f3437];
  const placed: XZ[] = [];
  let n = 0;
  for (const c of tops.keys()) {
    if (n++ % 40 === 39) yield;
    const r = rng(seedOf(c.x, c.z));
    if (r() > 0.2 || c.hx < 2 || c.hz < 2) continue;
    const m = P.toMain(c.x, c.z);
    if (m.d > 75) continue;
    // 道のある側の面を選ぶ
    let best: { rot: number; w: number; d: number; x: number; z: number; go: number } | null = null;
    for (let i = 0; i < 4; i++) {
      const rot = c.rot + (i * Math.PI) / 2;
      const [w, d] = i % 2 ? [c.hz, c.hx] : [c.hx, c.hz];
      const [nx, nz] = [Math.sin(rot), Math.cos(rot)];
      const o = [2, 3, 4, 5.5, 7].find((q) => t.kindAt(c.x + nx * (d + q), c.z + nz * (d + q)) === 1 || t.walk(c.x + nx * (d + q), c.z + nz * (d + q)) > 0.2);
      if (o && (!best || o < best.go)) best = { rot, w, d, x: nx, z: nz, go: o };
    }
    if (!best) continue;
    const { rot, w, d } = best;
    const count = r() < 0.35 && w > 3 ? 2 : 1;
    const e = r() < 0.5 ? -1 : 1;
    const first = Math.floor(r() * COLORS.length);
    for (let i = 0; i < count; i++) {
      const u = e * (w - 0.75 - i * 1.08);
      const [x, z] = [c.x + u * Math.cos(rot) + best.x * (d + 0.48), c.z - u * Math.sin(rot) + best.z * (d + 0.48)];
      const [fx, fz] = [x + best.x * 1.1, z + best.z * 1.1];
      if (!inside(x, z) || t.kindAt(x, z) === 1 || P.nearLane(x, z, 2.6) || atStation(x, z) || P.covered(x, z)) break;
      if (!free(x, z, 0.42, /^(建物|自動販売機)$/) || inBuilding(S, x, z) || !free(fx, fz, 0.35) || (!i && placed.some(([a, b]) => Math.hypot(a - x, b - z) < 34))) break;
      // 狭い歩道はふさがない
      if (t.walk(x, z) > 0 && [0.9, 1.5, 2].some((q) => t.walk(x + best.x * q, z + best.z * q) < 0.1)) break;
      const y = k.h(x, z);
      const v = (first + i) % COLORS.length;
      k.b.box(k.m.concrete, x, y - 0.1, z, 1.02, 0.17, 0.74, { rot, color: 0xa9a69d, cast: false });
      k.b.box(k.m.metal, x, y + 0.07, z, 1, 1.83, 0.7, { rot, color: COLORS[v] });
      board.face(`v:${v}`, x + best.x * 0.356, y + 0.09, z + best.z * 0.356, rot, 0.96, 1.79, 230, vendingFace(v));
      put(box(x, z, 0.5, 0.36, rot, '自動販売機'));
      if (!i) placed.push([x, z]);
    }
    // 空き缶の箱
    const u = e * (w - 0.75 - count * 1.08 + 0.18);
    const [x, z] = [c.x + u * Math.cos(rot) + best.x * (d + 0.4), c.z - u * Math.sin(rot) + best.z * (d + 0.4)];
    const last = placed.at(-1);
    if (last && Math.hypot(last[0] - x, last[1] - z) < 2.6 && inside(x, z) && t.kindAt(x, z) !== 1 && free(x, z, 0.24, /^(建物|自動販売機)$/) && !inBuilding(S, x, z)) k.b.box(k.m.metal, x, k.h(x, z), z, 0.36, 0.85, 0.42, { rot, color: 0x3f79b8 });
  }
}

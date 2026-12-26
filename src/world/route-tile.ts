import { BufferAttribute, BufferGeometry, Group, Matrix4, Mesh, Quaternion, Vector3, type Material } from 'three';
import { box, circle, type Collider } from '../physics/ground';
import { CARS } from '../physics/specs';
import { Builder, lend, linear, still, type P3 } from './builder';
import { Kit, WHITE, YELLOW } from './kit';
import { atGate } from './ayase-site';
import { ayase } from './landmark-ayase';
import { getQuality, orderOf, rng, type Materials } from './materials';
import { CAR_COLORS } from './props';
import { tileBuildings, type ToMain } from './route-buildings';
import { photoWalls } from './route-walls';
import { along, CURB, type At, type Over, type Roofs, type RouteEdge, type RouteIndex, type TileData, type XZ } from './route-data';
import type { Parked, Tree } from './route-field';
import { buildOver, type overSides } from './route-over';
import { dressStreet, type Pole } from './route-street';
import { crossFace, guideFace, paintFace, routeFace, TileSigns, type RouteNames } from './route-signs';
import { SHORT, profile, storage, widen, type Approach } from './route-roads';
import { signalPole } from './roadside';
import type { SignalSystem } from '../traffic/signals';
import { stain } from './street-build';

/** 道沿いの、脇道が口をあけているところ */
export interface Mouth { s: number; side: 1 | -1; half: number }

/** 自転車の通るところ。side は左が 1。lane は青い帯、そうでなければ矢羽根 */
export interface Cycle { side: 1 | -1; lane: boolean; from: number; to: number }
/** 青い帯の幅 [m] */
const CYCLE = 1.3;
const BLUE = 0x3a5078;

/** 区画を作るときに、道全体から引く情報 */
export interface Plan {
  ix: RouteIndex;
  m: Materials;
  water: Material;
  approaches: Approach[];
  mouths: Map<RouteEdge, Mouth[]>;
  cycle: Map<RouteEdge, Cycle[]>;
  /** 大通りの n 本目の電柱が立ったか。まだ作っていない区画の分は、入っていない */
  poles: Map<RouteEdge, boolean[]>;
  /** どの区画の上でも使える高さ */
  height: (x: number, z: number) => number;
  base: (x: number, z: number) => number;
  nearMain: (x: number, z: number) => number;
  toMain: ToMain;
  /** 店や町や路線の名前 */
  names: RouteNames;
  roofs: Roofs;
  /** 道と位置から [市区町村, 町名] */
  townAt: (edge: number, s: number) => [string, string];
  has: (i: number, j: number) => boolean;
  /** 車の通り道から r [m] より近いか */
  nearLane: (x: number, z: number, r: number) => boolean;
  over: { o: Over; n: ReturnType<typeof overSides> }[];
  /** 高架の下か */
  covered: (x: number, z: number) => boolean;
}

/** できあがった区画 */
export interface TileParts {
  root: Group;
  colliders: Collider[];
  lamps: P3[];
  trees: Tree[];
  cars: Parked[];
  own: Material[];
}

const Y = new Vector3(0, 1, 0);

/** 地面・道路・歩道の面 */
function sheet(t: TileData, name: string, mat: Material, y: (x: number, z: number) => number, slope: (x: number, z: number) => number, period: number, color?: number) {
  const V = t.get(`${name}V`);
  const n = V.length / 2;
  if (!n) return null;
  const pos = new Float32Array(n * 3);
  const nor = new Float32Array(n * 3);
  const uv = new Float32Array(n * 2);
  for (let i = 0; i < n; i++) {
    const u = V[i * 2] / 100;
    const v = V[i * 2 + 1] / 100;
    const [x, z] = [t.x0 + u, t.z0 + v];
    pos[i * 3] = u;
    pos[i * 3 + 1] = y(x, z);
    pos[i * 3 + 2] = v;
    const dx = slope(x + 3, z) - slope(x - 3, z);
    const dz = slope(x, z + 3) - slope(x, z - 3);
    const l = Math.hypot(dx, 6, dz);
    nor[i * 3] = -dx / l;
    nor[i * 3 + 1] = 6 / l;
    nor[i * 3 + 2] = -dz / l;
    uv[i * 2] = u / period;
    uv[i * 2 + 1] = v / period;
  }
  const g = new BufferGeometry();
  g.setAttribute('position', new BufferAttribute(pos, 3));
  g.setAttribute('normal', new BufferAttribute(nor, 3));
  g.setAttribute('uv', new BufferAttribute(uv, 2));
  if (color !== undefined) {
    const c = linear(color);
    const a = new Float32Array(n * 3);
    for (let i = 0; i < n; i++) a.set(c, i * 3);
    g.setAttribute('color', new BufferAttribute(a, 3));
  }
  const I = t.get(`${name}I`) as Uint16Array;
  g.setIndex(new BufferAttribute(I.slice(), 1));
  return place(new Mesh(lend(g), mat), t);
}

function place(o: Mesh, t: TileData) {
  o.position.set(t.x0, 0, t.z0);
  o.updateMatrix();
  o.matrixAutoUpdate = false;
  o.receiveShadow = true;
  o.renderOrder = orderOf(o.material as Material);
  o.geometry.computeBoundingSphere();
  return o;
}

/** 1つの区画を、少しずつ作る。yield のたびに、ほかの処理へゆずれる */
export function* buildTile(t: TileData, P: Plan, out: TileParts) {
  const { m } = P;
  const { root, colliders } = out;
  const b = new Builder(128, [t.x0, t.z0], 30000);
  const height = (x: number, z: number) => (x >= t.x0 && z >= t.z0 && x < t.x0 + t.size && z < t.z0 + t.size ? t.height(x, z) : P.height(x, z));
  /** 建物や塀や木を置く高さ */
  const k = new Kit(b, m, height);
  /** 車道に描く線の高さ */
  const p = new Kit(b, m, t.base);
  /** 敷地に描く線の高さ */
  const lot = new Kit(b, m, (x, z) => t.under(x, z) + t.lift(x, z) + 0.03);
  const inside = (x: number, z: number) => x >= t.x0 && z >= t.z0 && x < t.x0 + t.size && z < t.z0 + t.size;
  const low = getQuality() === 'low';

  // ---- 地面 ----
  let land: Material = m.grass;
  if (t.photo) {
    land = m.land(t.photo);
    out.own.push(land);
  }
  const lift = (x: number, z: number) => t.under(x, z) + t.lift(x, z);
  for (const o of [
    sheet(t, 'land', land, lift, t.under, t.size),
    sheet(t, 'road', m.asphalt, t.base, t.base, 3.2),
    sheet(t, 'walk', m.slabs, (x, z) => t.base(x, z) + CURB, t.base, 3.2, 0xdcdad4),
  ]) if (o) { root.add(o); yield; }
  water(t, P.water, root);
  curbs(t, b, m);
  yield;

  // ---- 建物 ----
  const ground = new Map<number, number>();
  const board = new TileSigns();
  const skip = new Set(P.names.plain[`${t.i},${t.j}`]);
  /** 1階を通りの顔にした建物 */
  const fronts: XZ[] = [];
  /** 建物の高さ */
  const tops = new Map<Collider, number>();
  const poles: Pole[] = [];
  yield* tileBuildings(k, t, colliders, P.toMain, ground, board, P.names.places[`${t.i},${t.j}`] ?? [], skip, fronts, tops, P.roofs.get(`${t.i},${t.j}`) ?? []);
  if (t.walls) {
    const w = photoWalls(m, t, ground, skip);
    root.add(w);
    out.own.push(w.material as Material);
    yield;
  }
  const walls = colliders.slice();
  const free = (x: number, z: number, r: number) => walls.every((c) => {
    const [dx, dz] = [x - c.x, z - c.z];
    if (Math.abs(dx) + Math.abs(dz) > c.hx + c.hz + r + 3) return true;
    const [cs, sn] = [Math.cos(c.rot), Math.sin(c.rot)];
    return Math.abs(dx * cs - dz * sn) > c.hx + r || Math.abs(dx * sn + dz * cs) > c.hz + r;
  });

  // ---- 道の標示と、道ばたの物 ----
  const reach = t.size * 0.75 + 20;
  const [mx, mz] = [t.x0 + t.size / 2, t.z0 + t.size / 2];
  for (const e of P.ix.edges) {
    if (!e.x.some((x, i) => Math.abs(x - mx) < reach && Math.abs(e.z[i] - mz) < reach)) continue;
    const cyc = P.cycle.get(e) ?? [];
    paintEdge(e, P, p, t, inside, cyc);
    cycleLane(e, P, p, t, inside, cyc);
    wear(e, p, t, inside);
    furnish(e, P, k, t, out, inside, free, poles);
    bridge(P, e, t, k, colliders, inside);
    yield;
  }
  for (const a of P.approaches) approach(a, P, p, k, t, colliders, inside, free);
  yield;
  const posts = yield* roadSigns(P, k, t, board, colliders, inside, free);
  for (const [x, z, ux, uz, half] of P.ix.side) if (inside(x, z)) sideMouth(x, z, ux, uz, half, P, p, k, t, colliders, free);
  yield;
  for (const [pts, w] of P.ix.bridges) smallBridge(P, pts, w, t, k, colliders, inside);
  for (const [x, z, kind, name] of P.ix.stops) if (kind === 'bus_stop' && inside(x, z)) busStop(x, z, name, k, t, board, colliders, free);
  yield* railway(P, t, k, inside);
  yield* buildOver(P.over, t, k, colliders, inside);
  yield* ayase(k, t, P.over, colliders, inside, P.nearLane, board, p);
  yield* fences(t, k, colliders, (x, z) => P.nearMain(x, z) < 26 && fronts.some(([a, b]) => Math.hypot(a - x, b - z) < 16) && walls.some((c) => Math.hypot(c.x - x, c.z - z) < Math.hypot(c.hx, c.hz) + 2));
  yield* dressStreet(P, k, t, board, colliders, poles, tops, inside);

  // ---- 駐車場 ----
  const S = t.get('stall');
  const spots = new Set<string>();
  for (let i = 0; i < S.length; i += 3) spots.add(cellOf(t.x0 + S[i] / 100, t.z0 + S[i + 1] / 100));
  for (let i = 0; i < S.length; i += 3) {
    const [x, z, yaw] = [t.x0 + S[i] / 100, t.z0 + S[i + 1] / 100, S[i + 2] / 5000];
    for (const d of [-1.25, 1.25]) lot.mark(x, z, yaw, 0.12, 5, WHITE, d);
    if (!low && P.nearMain(x, z) < 80) stall(x, z, yaw, lot, spots);
    if (i % 90 === 0) yield;
  }
  const C = t.get('car');
  for (let i = 0; i < C.length; i += 4) {
    const [x, z, yaw, r] = [t.x0 + C[i] / 100, t.z0 + C[i + 1] / 100, C[i + 2] / 5000, C[i + 3]];
    if (!free(x, z, 0.9)) continue;
    const index = [0, 0, 1, 1, 1, 2, 3, 4, 4, 6][r % 10];
    const spec = CARS[index];
    // 枠の中央に、車体の中央を合わせる
    const off = -spec.wheelbase / 2 - spec.frontOverhang + spec.length / 2;
    const [ax, az] = [x - Math.sin(yaw) * off, z - Math.cos(yaw) * off];
    out.cars.push({ index, color: CAR_COLORS[(r * 7) % CAR_COLORS.length], M: new Matrix4().compose(new Vector3(ax, lift(ax, az) + 0.02, az), new Quaternion().setFromAxisAngle(Y, yaw), new Vector3(1, 1, 1)) });
    colliders.push(box(x, z, spec.width / 2, spec.length / 2, yaw, '停車中の車'));
  }
  const Q = t.get('solar');
  for (let i = 0; i < Q.length; i += 2) {
    const [x, z] = [t.x0 + Q[i] / 100, t.z0 + Q[i + 1] / 100];
    const y = t.under(x + 4, z + 1);
    b.poly(m.glass, [[x, y + 0.7, z + 2.6], [x + 7.6, y + 0.7, z + 2.6], [x + 7.6, y + 1.8, z], [x, y + 1.8, z]], { color: 0x223044, cast: true });
    b.poly(m.metal, [[x + 7.6, y + 0.68, z + 2.6], [x, y + 0.68, z + 2.6], [x, y + 1.78, z], [x + 7.6, y + 1.78, z]], { color: 0x8a8f90 });
    if (!low) for (const u of [0.5, 7.1]) for (const [v, h] of [[2.2, 0.8], [0.3, 1.6]]) b.pole(m.metal, x + u, y - 0.1, z + v, 0.04, h, 0x9ba0a0, 0.04, 5);
    if (i % 60 === 0) yield;
  }

  // ---- 木 ----
  const T = t.get('tree');
  for (let i = 0; i < T.length; i += 5) {
    const [x, z, r, g] = [t.x0 + T[i] / 100, t.z0 + T[i + 1] / 100, T[i + 2] / 20, T[i + 3]];
    const turn = (T[i] * 0.37 + T[i + 1] * 0.11) % 6.28;
    out.trees.push({ x, y: lift(x, z), z, size: r / 1.5, kind: (T[i] + T[i + 1]) % 3, turn, tint: Math.min(1, Math.max(0, (g - 60) / 70)) });
    colliders.push(circle(x, z, Math.min(0.28, r * 0.09), '木'));
  }
  // 歩道の街路樹。標識や信号機の前と、柱のそばには植えない
  const posted = colliders.filter((c) => c.r > 0 && c.r < 0.5);
  let count = 0;
  for (const [x, z, size] of P.names.trees[`${t.i},${t.j}`] ?? []) {
    if (count++ % 8 === 7) yield;
    if (t.walk(x, z) < 0.35 || P.covered(x, z) || !free(x, z, 1.3)) continue;
    if (posts.some(([a, b, d]) => Math.hypot(a - x, b - z) < d) || posted.some((c) => Math.hypot(c.x - x, c.z - z) < 1.8)) continue;
    const turn = Math.abs(x * 1.7 + z * 0.9) % 6.28;
    out.trees.push({ x, y: height(x, z), z, size, kind: Math.abs(Math.round(x + z)) % 3, turn, tint: 0.35 + (turn % 1) * 0.4 });
    b.box(m.solid, x, height(x, z) - 0.02, z, 0.9, 0.035, 0.9, { rot: 0, color: 0x4b4032 });
    colliders.push(circle(x, z, 0.14, '木'));
  }
  yield;
  const plates = yield* board.finish(m, root, t.x0, t.z0);
  if (plates) out.own.push(plates);

  // ---- 走れる範囲の端 ----
  const h = t.size / 2;
  for (const [i, j, x, z, hx, hz] of [[-1, 0, t.x0 + 0.5, mz, 0.5, h], [1, 0, t.x0 + t.size - 0.5, mz, 0.5, h], [0, -1, mx, t.z0 + 0.5, h, 0.5], [0, 1, mx, t.z0 + t.size - 0.5, h, 0.5]] as const) {
    if (!P.has(t.i + i, t.j + j)) colliders.push(box(x, z, hx, hz, 0, '街の端'));
  }
  yield* b.steps(root);
}

function water(t: TileData, mat: Material, root: Group) {
  const V = t.get('watV');
  const L = t.get('watL');
  if (!V.length) return;
  const n = V.length / 2;
  const pos = new Float32Array(n * 3);
  const nor = new Float32Array(n * 3);
  let at = 0;
  for (let q = 0; q < L.length; q += 2) for (let i = 0; i < L[q]; i++, at++) {
    pos.set([V[at * 2] / 100, L[q + 1] / 100, V[at * 2 + 1] / 100], at * 3);
    nor[at * 3 + 1] = 1;
  }
  const g = new BufferGeometry();
  g.setAttribute('position', new BufferAttribute(pos, 3));
  g.setAttribute('normal', new BufferAttribute(nor, 3));
  root.add(place(new Mesh(g, mat), t));
}

/** 縁石と、車道ぎわのコンクリートの溝 */
function curbs(t: TileData, b: Builder, m: Materials) {
  const C = t.get('curb');
  for (let i = 0; i < C.length; i += 4) {
    const [ax, az, bx, bz] = [t.x0 + C[i] / 100, t.z0 + C[i + 1] / 100, t.x0 + C[i + 2] / 100, t.z0 + C[i + 3] / 100];
    const l = Math.hypot(bx - ax, bz - az);
    if (l < 0.03) continue;
    // n は車道の側
    const [nx, nz] = [-(bz - az) / l, (bx - ax) / l];
    const [cx, cz] = [(ax + bx) / 2 - nx * 0.4, (az + bz) / 2 - nz * 0.4];
    const [ya, yb] = [t.base(ax, az), t.base(bx, bz)];
    const walk = t.walk(cx, cz) > 0.1;
    const [ha, hb] = walk ? [ya + CURB, yb + CURB] : [Math.max(ya, t.under(ax, az) + t.lift(ax, az)), Math.max(yb, t.under(bx, bz) + t.lift(bx, bz))];
    const color = walk ? 0xc9c7c0 : 0xa9a69d;
    b.poly(m.concrete, [[ax, ya - 0.06, az], [bx, yb - 0.06, bz], [bx, hb, bz], [ax, ha, az]], { color, normal: [nx, 0, nz], uvs: [[0, 0], [l, 0], [l, 0.2], [0, 0.2]] });
    const band = (o0: number, o1: number, up: number, c: number, lift: number) => b.poly(m.gutter, [
      [ax + nx * o1, ya + up, az + nz * o1], [bx + nx * o1, yb + up, bz + nz * o1], [bx + nx * o0, yb + up + lift, bz + nz * o0], [ax + nx * o0, ya + up + lift, az + nz * o0],
    ], { color: c, normal: [0, 1, 0] });
    if (walk) band(-0.17, 0, CURB + 0.004, 0xcfcdc6, 0);
    if (l > 0.4) band(0, 0.4, 0.005, 0xa3a19a, 0.004);
  }
}

const cellOf = (x: number, z: number) => `${Math.round(x / 2)},${Math.round(z / 2)}`;

/** 駐車の枠の、車止めと油のしみ。通路の向かいに枠があれば、その反対側が奥 */
function stall(x: number, z: number, yaw: number, lot: Kit, spots: Set<string>) {
  const [c, s] = [Math.cos(yaw), Math.sin(yaw)];
  const across = [-1, 0, 1].some((a) => [-1, 0, 1].some((b) => spots.has(cellOf(x - s * 11 + a * 1.5, z - c * 11 + b * 1.5))));
  const e = across ? 1.75 : -1.75;
  for (const d of [-0.62, 0.62]) {
    const [px, pz] = [x + d * c + e * s, z - d * s + e * c];
    lot.b.box(lot.m.concrete, px, lot.h(px, pz) - 0.03, pz, 0.6, 0.15, 0.16, { rot: yaw, color: 0xc9c6bd });
  }
  const v = Math.abs(Math.sin(x * 3.1 + z * 7.7));
  if (v < 0.55) stain(lot, v < 0.3 ? 'oil' : v < 0.42 ? 'crack1' : 'gum', x - s * e * 0.5, z - c * e * 0.5, v * 30, 1.5, 1.7, 0.012, lot.h);
}

/** 舗装の傷み：継ぎはぎ・ひび・油のしみ・マンホール・排水口 */
function wear(e: RouteEdge, p: Kit, t: TileData, inside: (x: number, z: number) => boolean) {
  const r = rng(Math.abs(Math.round(e.x[0] * 5 + e.z[0] * 3)) + 9);
  const low = getQuality() === 'low';
  const y = (x: number, z: number) => t.base(x, z);
  for (let s = 5 + r() * 6; s < e.len - 4; s += 5 + r() * 7) {
    // となりの区画と同じ並びになるよう、乱数は先に引いておく
    const [v, o, a, b, g] = [r(), r(), r(), r(), r()];
    const q = along(e, s);
    const lane = (o - 0.5) * (q.car - 2.4);
    const [x, z] = shiftAt(q, lane);
    if (!inside(x, z) || t.kindAt(x, z) !== 1 || t.walk(x, z) > -1.2) continue;
    const grey = (q: number) => Math.round(255 * q) * 0x10101;
    if (v < 0.16) stain(p, 'manhole', x, z, a * 6, 0.72, 0.72, 0.012, y);
    else if (v < 0.38) stain(p, 'patch', x, z, q.yaw, 0.9 + a * 1.5, 1.6 + b * 5, 0.009, y, grey(0.5 + g * 0.5));
    else if (v < 0.62) stain(p, a < 0.4 ? 'crack0' : a < 0.7 ? 'crack1' : 'crack2', x, z, q.yaw + (b < 0.5 ? 0 : Math.PI / 2), 2 + g * 1.4, 2 + g * 1.4, 0.01, y);
    else if (v < 0.78) stain(p, 'oil', x, z, a * 6, 0.6 + b * 0.7, 0.8 + b * 0.9, 0.01, y);
    else if (v < 0.86 && !low) stain(p, 'tyre', x, z, q.yaw, 1.8, 5 + b * 4, 0.01, y);
    else if (v < 0.94) {
      const d = (o < 0.5 ? -1 : 1) * (q.car / 2 - 0.3);
      const [u, w] = shiftAt(q, d);
      if (t.kindAt(u, w) === 1 && t.walk(u, w) < 0) stain(p, 'drain', u, w, q.yaw, 0.42, 0.62, 0.014, y);
    }
  }
}

const shiftAt = (q: At, o: number): XZ => [q.x + q.lx * o, q.z + q.lz * o];

/** 自転車の青い帯と「自転車専用」の文字、または矢羽根 */
function cycleLane(e: RouteEdge, P: Plan, p: Kit, t: TileData, inside: (x: number, z: number) => boolean, cyc: Cycle[]) {
  const [N0, N1] = [P.ix.nodes[e.a], P.ix.nodes[e.b]];
  const [a, b] = [N0.end ? 0 : Math.max(e.stop[0], e.flare[0] + 1), e.len - (N1.end ? 0 : Math.max(e.stop[1], e.flare[1] + 1))];
  const road = (x: number, z: number) => !inside(x, z) || (t.kindAt(x, z) === 1 && t.walk(x, z) < 0.05);
  for (const c of cyc) {
    const [s0, s1] = [Math.max(a, c.from), Math.min(b, c.to)];
    const back = c.side < 0 ? Math.PI : 0;
    for (let s = s0, n = 0; s < s1 - 1; s += 4, n++) {
      if (c.lane) {
        const [q, r] = [along(e, s), along(e, Math.min(s1, s + 4))];
        const [u, v] = [shiftAt(q, c.side * (q.car / 2 - 0.05 - CYCLE / 2)), shiftAt(r, c.side * (r.car / 2 - 0.05 - CYCLE / 2))];
        if (inside((u[0] + v[0]) / 2, (u[1] + v[1]) / 2) && road(...u) && road(...v)) p.line([u, v], CYCLE, BLUE);
        if (n % 20 === 6 && inside(...u) && road(...u)) p.text('自転車専用', u[0], u[1], q.yaw + back, 0.8, 4.6);
      } else if (n % 2 === 0) {
        const q = along(e, s + 2);
        const [x, z] = shiftAt(q, c.side * (q.car / 2 - Math.max(e.sh * 0.5, 0.25) - 0.5));
        if (!inside(x, z) || !road(x, z)) continue;
        for (const m of [-1, 1]) p.shape(x, z, q.yaw + back, [[m * 0.38, 0.35], [m * 0.38, 0.95], [0, 0.35], [0, -0.45]], 0x3f78c4);
      }
    }
  }
}

/** 中央線・車道の外側の線 */
function paintEdge(e: RouteEdge, P: Plan, p: Kit, t: TileData, inside: (x: number, z: number) => boolean, cyc: Cycle[]) {
  const gaps = P.mouths.get(e) ?? [];
  const [N0, N1] = [P.ix.nodes[e.a], P.ix.nodes[e.b]];
  const from = N0.end ? 0 : e.flare[0] + 3;
  const to = e.len - (N1.end ? 0 : e.flare[1] + 3);
  const stop0 = N0.end ? 0 : N0.signal ? e.stop[0] : from;
  const stop1 = e.len - (N1.end ? 0 : N1.signal ? e.stop[1] : e.flare[1] + 3);
  const piece = (a: number, b: number, off: (s: number, q: At) => number, w: number, color: number) => {
    const [q, r] = [along(e, a), along(e, b)];
    if (!inside((q.x + r.x) / 2, (q.z + r.z) / 2)) return;
    const [u, v] = [shiftAt(q, off(a, q)), shiftAt(r, off(b, r))];
    // 車道からはみ出すところには引かない
    if ([u, v].every(([x, z]) => !inside(x, z) || (t.kindAt(x, z) === 1 && t.walk(x, z) < 0.05))) p.line([u, v], w, color);
  };
  const run = (a: number, b: number, off: (s: number, q: At) => number, w: number, color: number, dash?: [number, number], skip?: (s: number) => boolean) => {
    const step = dash ? dash[0] + dash[1] : 4;
    for (let s = a; s < b - 0.2; s += step) {
      const end = Math.min(b, dash ? s + dash[0] : s + step);
      if (skip?.((s + end) / 2)) continue;
      if (dash && dash[0] > 5) { piece(s, (s + end) / 2, off, w, color); piece((s + end) / 2, end, off, w, color); } else piece(s, end, off, w, color);
    }
  };
  // 外側の線
  if (e.sh > 0.25) for (const side of [1, -1] as const) {
    const wide = (s: number) => cyc.some((c) => c.lane && c.side === side && s >= c.from && s <= c.to);
    run(from, to, (s, q) => side * (q.car / 2 - (wide(s) ? Math.max(e.sh, CYCLE + 0.08) : e.sh)), 0.15, WHITE, undefined, (s) => gaps.some((g) => g.side === side && Math.abs(g.s - s) < g.half + 1.6));
  }
  if (!e.big && e.lw < 2.7) return;
  // 中央線：右折レーンのところでは、対向車線の側へずれる
  const pocketA = P.approaches.find((a) => a.edge === e && a.end === 0);
  const pocketB = P.approaches.find((a) => a.edge === e && a.end === 1);
  const center = (s: number, q: At) => {
    const w = profile(e, s, q.car);
    return (widen(e, 1, s) >= widen(e, 0, s) ? -1 : 1) * (w.half - w.lane * e.n);
  };
  const solid = (s: number) => (!N0.end && s < stop0 + 32) || (!N1.end && s > stop1 - 32) || widen(e, 0, s) > 0 || widen(e, 1, s) > 0;
  const color = e.limit >= 50 || e.n > 1 ? YELLOW : WHITE;
  // 同じ向きの車線の間
  for (const way of e.ow ? [1] : [1, -1]) for (let i = 1; i < e.n; i++) {
    const off = (s: number, q: At) => { const w = profile(e, s, q.car); return way * (w.half - w.lane * i); };
    const tight = (s: number) => (way > 0 ? !N1.end && s > stop1 - 30 : !N0.end && s < stop0 + 30);
    run(stop0, stop1, off, 0.12, WHITE, undefined, (s) => !tight(s));
    run(stop0, stop1, off, 0.12, WHITE, [5, 5], tight);
  }
  if (e.ow) {
    // 分かれた道の、交差点から出ていく側の横断歩道
    const s = e.stop[0] - 3.7;
    const q = along(e, s);
    if (N0.signal && !e.inner && s > 3 && e.len > 40 && inside(q.x, q.z)) p.crosswalk(q.x, q.z, q.yaw, q.car - 0.6, 3.2);
  } else if (e.limit >= 50 || e.n > 1) run(stop0, stop1, center, 0.15, color);
  else {
    run(stop0, stop1, center, 0.15, color, undefined, (s) => !solid(s));
    run(stop0, stop1, center, 0.15, color, [5, 5], solid);
  }
  // 直進の車線と右折レーンの間
  for (const [side, ap] of [[0, pocketA], [1, pocketB]] as const) {
    if (!e.pk[side] || !ap) continue;
    const at = (d: number) => (side ? e.len - d : d);
    const off = (s: number, q: At) => {
      const w = profile(e, s, q.car);
      return (side ? 1 : -1) * (w.half - w.lane * e.n);
    };
    const [near, far] = [e.stop[side], e.stop[side] + e.pk[side]];
    // 車線の間の線。右折レーンが広がりはじめるところまで、ゼブラのふちとして延ばす
    let last = far;
    if (!ap.pocket) while (last < e.len - 4 && widen(e, side, at(last + 2)) > 0.12) last += 2;
    run(Math.min(at(near), at(last)), Math.max(at(near), at(last)), off, 0.12, WHITE);
    if (ap.pocket) continue;
    // 右へ曲がる道がないところは、ゼブラで埋める
    const o = side ? 1 : -1;
    for (let d = near + 1; d + 1.6 < last; d += 3) {
      const [u, v] = [[d, 1], [d + 1.6, -1]].map(([q, k]) => {
        const r = along(e, at(q));
        const w = profile(e, at(q), r.car);
        return shiftAt(r, o * (w.half - w.lane * (e.n + (k > 0 ? 0 : 1))));
      });
      if (inside(u[0], u[1])) p.line([u, v], 0.4, WHITE);
    }
  }
}

/** 停止線・横断歩道・矢印 */
function approach(a: Approach, P: Plan, p: Kit, k: Kit, t: TileData, colliders: Collider[], inside: (x: number, z: number) => boolean, free: (x: number, z: number, r: number) => boolean) {
  const e = a.edge;
  const q = along(e, a.s);
  if (!inside(q.x, q.z)) return;
  const side = a.end ? 1 : -1;
  const w = profile(e, a.s, q.car);
  const left = w.half;
  const right = w.half - (e.n + (a.pocket || (e.pk[a.end] && w.f > 0.5) ? 1 : 0)) * w.lane;
  if (P.ix.nodes[a.node].signal && storage(P.ix, e) >= SHORT) {
    const [cx, cz] = shiftAt(q, (side * (left + right)) / 2);
    p.mark(cx, cz, a.yaw, left - right - 0.15, 0.42);
    // 横断歩道
    const room = a.end ? e.len - a.s : a.s;
    if (room > 9) p.crosswalk(q.x + a.dx * 3.7, q.z + a.dz * 3.7, a.yaw, q.car - 0.6, 3.2);
    const kinds = a.turns.map((v) => (v.has(0) ? 's' : '') + (v.has(-1) ? 'l' : '') + (v.has(1) ? 'r' : ''));
    if (a.turns.length > 1) for (const back of [8, 27]) kinds.forEach((kind, i) => {
      const s = a.s - side * back;
      const r = along(e, s);
      const v = profile(e, s, r.car);
      const [x, z] = shiftAt(r, side * (v.half - v.lane * (i + 0.5) + (kind.includes('r') ? 0.4 : kind.includes('l') ? -0.4 : 0)));
      if (['s', 'l', 'r', 'sl', 'sr'].includes(kind) && inside(x, z)) p.arrow(x, z, a.yaw, kind as 's');
    });
  }
  // 制限速度の標識
  if (e.big && e.len > 200) {
    const s = a.s - side * 74;
    const r = along(e, s);
    const o = side > 0 ? r.L : r.R;
    for (const d of [o - 0.35, o + 0.4]) {
      const [x, z] = shiftAt(r, side * d);
      if (!inside(x, z) || (t.kindAt(x, z) === 1 && t.walk(x, z) < 0.15) || !free(x, z, 0.4)) continue;
      k.sign(`limit${e.limit >= 50 ? 50 : e.limit >= 40 ? 40 : 30}`, x, z, a.yaw, { h: 2.3 });
      colliders.push(circle(x, z, 0.05, '標識'));
      break;
    }
  }
}

/** 交差点の名前、案内標識、路線番号の標識。木で隠さないように、立てた場所を返す */
function* roadSigns(P: Plan, k: Kit, t: TileData, board: TileSigns, colliders: Collider[], inside: (x: number, z: number) => boolean, free: (x: number, z: number, r: number) => boolean): Generator<void, [number, number, number][]> {
  const { names, ix } = P;
  const POLE = 0xc9ccca;
  /** 標識と、そこから木を離す距離 */
  const posts: [number, number, number][] = [];
  // 信号機に付ける、交差点の名前
  for (const [ei, end, x, z] of ix.signals) {
    if (Math.abs(x - t.x0 - t.size / 2) < t.size && Math.abs(z - t.z0 - t.size / 2) < t.size) posts.push([x, z, 13]);
    if (!inside(x, z)) continue;
    const a = P.approaches.find((q) => q.edge === ix.edges[ei] && q.end === end);
    const name = a && ix.nodes[a.node].name;
    if (!a || a.group < 0 || !name) continue;
    const { h, arm } = signalSpot(P, a, x, z);
    const w = Math.max(1.8, name.length * 0.52 + 0.2);
    const o = Math.max(w / 2 + 0.15, arm * 0.42);
    board.face(`x:${name}`, x + o * Math.cos(a.yaw) + Math.sin(a.yaw) * 0.08, h + 5.5, z - o * Math.sin(a.yaw) + Math.cos(a.yaw) * 0.08, a.yaw, w, 0.6, 72, crossFace(name));
  }
  /** 道の左側の、柱を立てられるところ。side は a から b へ向かうなら 1 */
  const spot = (e: RouteEdge, s: number, side: number): { x: number; z: number; r: At } | null => {
    const r = along(e, s);
    const edge = side > 0 ? r.L : r.R;
    for (const d of edge - r.car / 2 > 1.5 ? [r.car / 2 + 0.45, edge - 0.3, edge + 0.4] : [edge + 0.35, edge - 0.3]) {
      const [x, z] = shiftAt(r, side * d);
      if (!inside(x, z)) continue;
      if ((t.kindAt(x, z) === 1 && t.walk(x, z) < 0.15) || !free(x, z, 0.4) || P.covered(x, z)) continue;
      if (colliders.some((c) => c.r > 0 && Math.hypot(c.x - x, c.z - z) < c.r + 0.7)) continue;
      return { x, z, r };
    }
    return null;
  };
  yield;
  const near = (e: RouteEdge) => e.x.some((x, i) => inside(x, e.z[i]));
  for (const [ei, end, list] of names.guide) {
    const e = ix.edges[ei];
    if (!near(e)) continue;
    yield;
    const a = P.approaches.find((q) => q.edge === e && q.end === end);
    if (!a) continue;
    const side = end ? 1 : -1;
    const room = end ? a.s : e.len - a.s;
    for (const back of [Math.min(98, room * 0.6), Math.min(84, room * 0.5), Math.min(110, room * 0.7)]) {
      const q = spot(e, a.s - side * back, side);
      if (!q || !clearAbove(P, q.x, q.z)) continue;
      const wide = e.n > 1;
      const [w, h] = wide ? [3.5, 2.4] : [2.9, 2];
      const [c, n] = [Math.cos(a.yaw), Math.sin(a.yaw)];
      const y = Math.max(k.h(q.x, q.z), q.r.h);
      const lat = Math.abs((q.x - q.r.x) * q.r.lx + (q.z - q.r.z) * q.r.lz);
      // 柱から、車線の上まで腕を伸ばす
      const reach = Math.max(w / 2 + 0.35, lat - q.r.car / 2 + w / 2 + 0.2);
      const at = (o: number, v: number, f = 0): P3 => [q.x + o * c + f * n, y + v, q.z - o * n + f * c];
      k.b.pole(k.m.metal, q.x, y, q.z, 0.2, 0.3, POLE, 0.18, 10);
      k.b.limb(k.m.metal, at(0, 0.2), at(0, 5 + h), 0.13, 0.1, POLE, 10);
      for (const v of [0.28, 0.76]) k.b.limb(k.m.metal, at(0, 5 + h * v), at(reach + w * 0.3, 5 + h * v), 0.06, 0.05, POLE, 7);
      const [bx, by, bz] = at(reach, 5, 0.075);
      board.face(`g:${ei}:${end}`, bx, by, bz, a.yaw, w, h, wide ? 300 : 256, guideFace(list, ix.nodes[a.node].name ?? '', P.townAt(ei, a.s)[0]));
      colliders.push(circle(q.x, q.z, 0.16, '標識'));
      const sx = q.x - a.dx * 6;
      const sz = q.z - a.dz * 6;
      posts.push([sx, sz, 11]);
      break;
    }
  }
  // 路線番号と、通りの名前
  for (const [ei, e] of ix.edges.entries()) {
    if (!e.big || e.len < 130 || !(names.ref[ei] || (e.name && !/市道/.test(e.name))) || !near(e)) continue;
    yield;
    for (const side of e.ow ? [1] : [1, -1]) for (let d = 62; d < e.len - 45; d += 420) {
      const s = side > 0 ? d : e.len - d;
      const [city, town] = P.townAt(ei, s);
      const ref = names.ref[ei];
      const q = [0, 6, 12, 18].map((o) => spot(e, s + side * o, side)).find(Boolean);
      if (!q || !town) continue;
      const yaw = q.r.yaw + (side > 0 ? 0 : Math.PI);
      const [w, h] = ref ? [0.72, 1.2] : [0.72, 0.62];
      const y = k.h(q.x, q.z);
      k.b.pole(k.m.metal, q.x, y, q.z, 0.038, 2.35 + h, POLE);
      const name = ref[0] === 'n' && e.name.startsWith('国道') ? '' : e.name.replace(/（.*/, '');
      board.face(`r:${ref}:${name}:${city}${town}`, q.x + Math.sin(yaw) * 0.06, y + 2.3, q.z + Math.cos(yaw) * 0.06, yaw, w, h, ref ? 190 : 100, routeFace(ref, name, city, town));
      colliders.push(circle(q.x, q.z, 0.05, '標識'));
      posts.push([q.x, q.z, 4]);
    }
  }
  return posts;
}

/** 高架や歩道橋の真下と、すぐそばを避ける */
const clearAbove = (P: Plan, x: number, z: number) => ![[0, 0], [5, 0], [-5, 0], [0, 5], [0, -5]].some(([a, b]) => P.covered(x + a, z + b));

/** 脇道から幹線へ出るところの、一時停止 */
function sideMouth(x: number, z: number, ux: number, uz: number, half: number, P: Plan, p: Kit, k: Kit, t: TileData, colliders: Collider[], free: (x: number, z: number, r: number) => boolean) {
  if (P.nearMain(x, z) > 25 || half < 1.8) return;
  // 信号のある交差点の中の道には、いらない
  if (P.approaches.some((a) => Math.hypot(P.ix.nodes[a.node].x - x, P.ix.nodes[a.node].z - z) < 24)) return;
  const yaw = Math.atan2(-ux, -uz);
  const [lx, lz] = [uz, -ux];
  const r = rng(Math.abs(Math.round(x * 3 + z * 7)));
  const back = 1.2;
  const wide = half > 2.6;
  const w = wide ? half - 0.35 : half * 2 - 0.7;
  const o = wide ? half / 2 : 0;
  const [cx, cz] = [x - ux * back + lx * o, z - uz * back + lz * o];
  if (t.kindAt(cx, cz) !== 1 || r() < 0.18) return;
  p.mark(cx, cz, yaw, w, 0.42);
  p.text('止まれ', cx - ux * 4, cz - uz * 4, yaw, Math.min(1.8, w * 0.8), 4.6);
  for (const d of [half + 0.45, half + 0.9]) {
    const [sx, sz] = [x - ux * back + lx * d, z - uz * back + lz * d];
    if (t.kindAt(sx, sz) === 1 || !free(sx, sz, 0.35)) continue;
    k.sign('stop', sx, sz, yaw, { h: 1.9, size: 0.7 });
    colliders.push(circle(sx, sz, 0.05, '標識'));
    return;
  }
}

/** 大通りの n 本目の電柱の位置。となりの区画からも同じ答えになるように、道だけから決める */
export function mainPole(P: Plan, e: RouteEdge, n: number): XZ | null {
  const s = 24 + n * 31;
  if (n < 0 || s > e.len - 22 || e.bridge.some(([a, b]) => s > a - 6 && s < b + 6)) return null;
  const main = Math.abs(Math.round(e.x[0] * 3 + e.z[0])) % 2 ? 1 : -1;
  const gaps = P.mouths.get(e) ?? [];
  let q = s;
  for (let i = 0; i < 6 && gaps.some((g) => g.side === main && Math.abs(g.s - q) < g.half + 1.2); i++) q += 2.5;
  const r = along(e, q);
  const edge = main > 0 ? r.L : r.R;
  return shiftAt(r, main * (edge - r.car / 2 > 1.6 ? edge - 0.3 : edge + 0.35));
}

/** 電柱・電線・街灯・歩道の柵 */
function furnish(e: RouteEdge, P: Plan, k: Kit, t: TileData, out: TileParts, inside: (x: number, z: number) => boolean, free: (x: number, z: number, r: number) => boolean, poles: Pole[]) {
  const gaps = P.mouths.get(e) ?? [];
  const mouth = (s: number, side: number, pad: number) => gaps.some((g) => g.side === side && Math.abs(g.s - s) < g.half + pad);
  const seed = Math.abs(Math.round(e.x[0] * 3 + e.z[0]));
  const main = e.ow ? -1 : seed % 2 ? 1 : -1;
  const pole = (n: number) => mainPole(P, e, n);
  const stands = (a: XZ) => !(t.kindAt(a[0], a[1]) === 1 && t.walk(a[0], a[1]) < 0.1) && !P.covered(a[0], a[1]) && free(a[0], a[1], 0.3);
  if (!e.ow) {
    const all: (XZ | null)[] = [];
    for (let n = 0; 24 + n * 31 < e.len; n++) all.push(pole(n));
    // 立ったかどうかを覚えておく。となりの区画は、先に作ったほうの結果を見て線をつなぐ
    const known = P.poles.get(e) ?? [];
    P.poles.set(e, known);
    all.forEach((a, n) => {
      if (!a) known[n] = false;
      else if (inside(a[0], a[1])) known[n] = stands(a);
    });
    const link = (i: number, j: number) => {
      const [a, b] = [all[i]!, all[j]!];
      if ([0.25, 0.5, 0.75].every((f) => !P.covered(a[0] + (b[0] - a[0]) * f, a[1] + (b[1] - a[1]) * f))) k.wires(a, b, along(e, 24 + i * 31).yaw);
    };
    all.forEach((a, n) => {
      if (!a || !known[n] || !inside(a[0], a[1])) return;
      const { yaw } = along(e, 24 + n * 31);
      k.utilityPole(a[0], a[1], yaw);
      out.colliders.push(circle(a[0], a[1], 0.17, '電柱'));
      poles.push([a[0], a[1], yaw]);
      // 立てられない所は、1本とばして次へ渡す
      const next = known[n + 1] === false ? n + 2 : n + 1;
      if (known[next]) link(n, next);
      const back = known[n - 1] === false ? n - 2 : n - 1;
      if (known[back] && !inside(...all[back]!)) link(back, n);
    });
  }
  if (e.big) for (let s = 30; s < e.len - 20; s += 42) {
    if (mouth(s, -main, 1.4)) continue;
    const r = along(e, s);
    const edge = main > 0 ? r.R : r.L;
    const [x, z] = shiftAt(r, -main * (edge - r.car / 2 > 1.6 ? r.car / 2 + 0.55 : edge + 0.4));
    if (!inside(x, z) || (t.kindAt(x, z) === 1 && t.walk(x, z) < 0.1) || !free(x, z, 0.4) || P.covered(x, z)) continue;
    k.streetLight(x, z, r.yaw + (main < 0 ? 0 : Math.PI), out.lamps, 8, 2);
    out.colliders.push(circle(x, z, 0.12, '街灯'));
  }
  // 歩道の柵
  if (!e.big) return;
  for (const side of [1, -1] as const) for (let s = 26, n = 0; s < e.len - 26; s += 2, n++) {
    if (((seed + Math.floor(n / 12) * 7 + (side > 0 ? 3 : 0)) % 5) > 1 || n % 12 > 10 || mouth(s + 1, side, 2.2)) continue;
    const [a, b] = [along(e, s), along(e, s + 2)];
    const o = (q: At) => side * (q.car / 2 + 0.32);
    const [u, v] = [shiftAt(a, o(a)), shiftAt(b, o(b))];
    if (!inside((u[0] + v[0]) / 2, (u[1] + v[1]) / 2) || t.walk(...u) < 0.12 || t.walk(...v) < 0.12 || atGate(...u)) continue;
    k.guardPipe(u, v);
    out.colliders.push(box((u[0] + v[0]) / 2, (u[1] + v[1]) / 2, 0.05, 1, a.yaw, '歩道の柵'));
  }
}

/** 橋の、わきの壁と手すり */
function bridge(P: Plan, e: RouteEdge, t: TileData, k: Kit, colliders: Collider[], inside: (x: number, z: number) => boolean) {
  for (const [s0, s1] of e.bridge) for (let s = Math.max(0, s0); s < Math.min(e.len, s1) - 0.5; s += 4) {
    const [q, r] = [along(e, s), along(e, Math.min(e.len, s1, s + 4))];
    if (!inside((q.x + r.x) / 2, (q.z + r.z) / 2)) continue;
    rail(P, k, t, colliders, shiftAt(q, q.L + 0.15), shiftAt(r, r.L + 0.15), shiftAt(q, -q.R - 0.15), shiftAt(r, -r.R - 0.15), q.yaw);
    // 橋脚
    if (Math.floor(s / 24) !== Math.floor((s + 4) / 24)) {
      const g = t.under(q.x, q.z);
      const d = t.base(q.x, q.z) - 0.9;
      if (d - g > 1.2) k.b.box(k.m.concrete, q.x, g - 1, q.z, (q.L + q.R) * 0.8, d - g + 1, 1.5, { rot: q.yaw, color: 0xaaa79e });
    }
  }
}

function rail(P: Plan, k: Kit, t: TileData, colliders: Collider[], a0: XZ, a1: XZ, b0: XZ, b1: XZ, yaw: number) {
  const D = 0.95;
  const y = (q: XZ) => t.base(q[0], q[1]);
  for (const [u, v] of [[a0, a1], [b0, b1]] as const) {
    if (P.nearLane((u[0] + v[0]) / 2, (u[1] + v[1]) / 2, 1.5)) continue;
    if (t.under(...u) > y(u) - 0.35 && t.under(...v) > y(v) - 0.35) continue;
    const l = Math.hypot(v[0] - u[0], v[1] - u[1]);
    const h = (y(u) + y(v)) / 2;
    k.b.box(k.m.concrete, (u[0] + v[0]) / 2, h - D, (u[1] + v[1]) / 2, 0.32, D + 0.3, l + 0.04, { rot: Math.atan2(u[0] - v[0], u[1] - v[1]), color: 0xb9b6ad, bottom: true });
    const p = new Kit(k.b, k.m, (x, z) => t.base(x, z) + 0.3);
    p.guardPipe([...u], [...v], 0xd9dcda);
    colliders.push(box((u[0] + v[0]) / 2, (u[1] + v[1]) / 2, 0.18, l / 2, yaw, '橋の手すり'));
  }
  const at = (q: XZ): P3 => [q[0], y(q) - D * 0.95, q[1]];
  k.b.poly(k.m.concrete, [at(a0), at(b0), at(b1), at(a1)].reverse(), { color: 0x8f8d86, cast: true });
}

function smallBridge(P: Plan, pts: XZ[], w: number, t: TileData, k: Kit, colliders: Collider[], inside: (x: number, z: number) => boolean) {
  for (let i = 1; i < pts.length; i++) {
    const [p, q] = [pts[i - 1], pts[i]];
    const l = Math.hypot(q[0] - p[0], q[1] - p[1]);
    const n = Math.max(1, Math.round(l / 4));
    const [nx, nz] = [(q[1] - p[1]) / l, -(q[0] - p[0]) / l];
    const at = (f: number, o: number): XZ => [p[0] + (q[0] - p[0]) * f + nx * o, p[1] + (q[1] - p[1]) * f + nz * o];
    for (let j = 0; j < n; j++) {
      const c = at((j + 0.5) / n, 0);
      if (!inside(c[0], c[1])) continue;
      const o = w / 2 + 0.4;
      rail(P, k, t, colliders, at(j / n, o), at((j + 1) / n, o), at(j / n, -o), at((j + 1) / n, -o), Math.atan2(nz, -nx));
    }
  }
}

function busStop(x: number, z: number, name: string, k: Kit, t: TileData, board: TileSigns, colliders: Collider[], free: (x: number, z: number, r: number) => boolean) {
  // 地図の点は車道の上にもあるので、近くの歩道か敷地へ寄せる
  for (let r = 0; r < 7; r += 0.5) for (let a = 0; a < 12; a++) {
    const [px, pz] = [x + Math.cos(a * 0.524) * r, z + Math.sin(a * 0.524) * r];
    if ((t.kindAt(px, pz) === 1 && t.walk(px, pz) < 0.4) || !free(px, pz, 0.4)) continue;
    const y = k.h(px, pz);
    k.b.pole(k.m.metal, px, y, pz, 0.2, 0.12, 0x8d9191, 0.2, 10);
    k.b.pole(k.m.metal, px, y, pz, 0.035, 2.4, 0xc9ccce);
    const yaw = Math.atan2(x - px || 1, z - pz) + Math.PI / 2;
    for (const e of [0, Math.PI]) {
      k.plate('バス', '#1d62b0', '#fff', px, y + 1.95, pz, yaw + e, 0.5, 0.5);
      board.face(`s:${name}`, px, y + 1.5, pz, yaw + e, 0.62, 0.34, 48, paintFace(name || 'のりば', '#f6f6f2', '#222'));
    }
    colliders.push(circle(px, pz, 0.2, 'バス停'));
    return;
  }
}

/** 線路：砂利・まくらぎ・レール・架線柱 */
function* railway(P: Plan, t: TileData, k: Kit, inside: (x: number, z: number) => boolean) {
  for (const pts of P.ix.rail) {
    let run = 0;
    for (let i = 1; i < pts.length; i++) {
      const [p, q] = [pts[i - 1], pts[i]];
      const l = Math.hypot(q[0] - p[0], q[1] - p[1]);
      const n = Math.max(1, Math.round(l / 4));
      const [nx, nz] = [(q[1] - p[1]) / l, -(q[0] - p[0]) / l];
      const yaw = Math.atan2(nz, -nx);
      const at = (f: number, o: number): XZ => [p[0] + (q[0] - p[0]) * f + nx * o, p[1] + (q[1] - p[1]) * f + nz * o];
      for (let j = 0; j < n; j++, run++) {
        const c = at((j + 0.5) / n, 0);
        if (!inside(c[0], c[1])) continue;
        const [f0, f1] = [j / n, (j + 1) / n];
        const cross = t.kindAt(c[0], c[1]) === 1;
        const up = cross ? 0.01 : 0.32;
        const y = (g: XZ) => t.base(g[0], g[1]) + up;
        const v = (g: XZ, e = 0): P3 => [g[0], y(g) + e, g[1]];
        if (!cross) {
          k.b.poly(k.m.concrete, [v(at(f0, 1.5)), v(at(f0, -1.5)), v(at(f1, -1.5)), v(at(f1, 1.5))], { color: 0x7d7265, normal: [0, 1, 0] });
          for (const s of [1, -1]) {
            const w = [v(at(f0, 2.2 * s), -0.45), v(at(f1, 2.2 * s), -0.45), v(at(f1, 1.5 * s)), v(at(f0, 1.5 * s))];
            k.b.poly(k.m.concrete, s > 0 ? w : w.reverse(), { color: 0x74695d });
          }
          if (getQuality() !== 'low' && P.nearMain(c[0], c[1]) < 160) for (let e = 0; e < 6; e++) {
            const [sx, sz] = at(f0 + ((f1 - f0) * (e + 0.5)) / 6, 0);
            k.b.box(k.m.concrete, sx, t.base(sx, sz) + up - 0.02, sz, 2.1, 0.07, 0.22, { rot: yaw, color: 0x9c958a, cast: false });
          }
          if (run % 12 === 0) {
            const [px, pz] = at(f0, 2.9);
            const g = t.base(px, pz);
            k.b.pole(k.m.metal, px, g, pz, 0.15, 7.6, 0x9aa09f, 0.12, 8);
            const [ex, ez] = at(f0, -0.3);
            k.b.beam(k.m.metal, [px, g + 6.6, pz], [ex, g + 6.1, ez], 0.07, 0x8d9392);
          }
        }
        for (const s of [-0.534, 0.534]) k.b.beam(k.m.metal, v(at(f0, s), 0.09), v(at(f1, s), 0.09), 0.07, 0x7a6a5e, false);
        if (P.nearMain(c[0], c[1]) < 200) k.b.beam(k.m.solid, v(at(f0, 0), 5.4), v(at(f1, 0), 5.4), 0.025, 0x3a3c3d, false);
      }
      yield;
    }
  }
}

/** 塀・生け垣・柵 */
function* fences(t: TileData, k: Kit, colliders: Collider[], shop: (x: number, z: number) => boolean) {
  const F = t.get('fence');
  const { b, m } = k;
  for (let i = 0; i < F.length; i += 5) {
    const [ax, az, bx, bz, kind] = [t.x0 + F[i] / 100, t.z0 + F[i + 1] / 100, t.x0 + F[i + 2] / 100, t.z0 + F[i + 3] / 100, F[i + 4]];
    const l = Math.hypot(bx - ax, bz - az);
    const [cx, cz] = [(ax + bx) / 2, (az + bz) / 2];
    // 店先はふさがない
    if (shop(cx, cz)) continue;
    const yaw = Math.atan2(ax - bx, az - bz);
    const y = k.h(cx, cz);
    const tone = Math.abs(Math.round(cx * 0.05) * 7 + Math.round(cz * 0.05) * 3) % 4;
    if (kind === 1) {
      b.box(m.concrete, cx, y - 0.3, cz, 0.13, 1.35 + (tone % 2) * 0.2, l + 0.02, { rot: yaw, color: [0xb4b2aa, 0xa8a59c, 0xc6bba6, 0x9f9f9b][tone] });
      b.box(m.concrete, cx, y + 1.05 + (tone % 2) * 0.2, cz, 0.18, 0.06, l + 0.02, { rot: yaw, color: 0x9b9992 });
    } else if (kind === 2) k.hedge(cx, cz, yaw, l, 0.55, 1.05 + tone * 0.1);
    else if (kind === 3) {
      b.box(m.concrete, cx, y - 0.3, cz, 0.12, 0.72, l + 0.02, { rot: yaw, color: 0xb7b4ab });
      for (const h of [0.52, 0.72, 0.92, 1.12]) b.box(m.metal, cx, y + h, cz, 0.03, 0.11, l, { rot: yaw, color: [0x6a5a4c, 0x4c4f52, 0xc9ccca, 0x6a5a4c][tone] });
      b.pole(m.metal, ax, y + 0.3, az, 0.035, 0.95, 0x55585a, 0.035, 5);
    } else {
      b.pole(m.metal, ax, k.h(ax, az), az, 0.04, 1.15, 0xdfe2df, 0.04, 5);
      for (const h of [0.4, 0.75, 1.1]) b.beam(m.metal, [ax, k.h(ax, az) + h, az], [bx, k.h(bx, bz) + h, bz], 0.045, 0xdfe2df, h > 1);
    }
    colliders.push(box(cx, cz, 0.1, l / 2, yaw, kind === 2 ? '生け垣' : kind === 1 ? '塀' : '柵'));
    if (i % 100 === 0) yield;
  }
}

/** 信号機の足もとの高さと、腕の長さ。腕は、進入してくる車線の上まで伸ばす */
function signalSpot(P: Plan, a: Approach, x: number, z: number) {
  const q = along(a.edge, a.s);
  const lat = ((x - q.x) * q.lx + (z - q.z) * q.lz) * (a.end ? 1 : -1);
  const lane = profile(a.edge, a.s, q.car);
  return { h: P.ix.nodes[a.node].h + CURB - 0.05, arm: Math.max(2.4, Math.min(6.5, lat - lane.half + lane.lane * 0.9)) };
}

/** 歩行者用の信号を立てる所：横断歩道の両はしの、停止線の側。yaw は、向かい側から渡ってくる人の向き */
export function walkSignals(P: Plan, a: Approach) {
  const e = a.edge;
  if (storage(P.ix, e) < SHORT || (a.end ? e.len - a.s : a.s) <= 9) return [];
  const q = along(e, a.s + (a.end ? 1.35 : -1.35));
  return ([1, -1] as const).flatMap((side) => {
    const room = (side > 0 ? q.L : q.R) - q.car / 2;
    if (room < 1.2) return [];
    const [x, z] = shiftAt(q, side * (q.car / 2 + 0.42));
    if (P.nearLane(x, z, 1.6)) return [];
    return [{ x, z, yaw: Math.atan2(-q.lx * side, -q.lz * side) }];
  });
}

/** 歩行者用の信号。上が赤、下が青 */
function walkSignal(k: Kit, signals: SignalSystem, x: number, z: number, yaw: number, group: number, pole: boolean) {
  const [c, s] = [Math.cos(yaw), Math.sin(yaw)];
  const y = k.h(x, z);
  if (pole) k.b.pole(k.m.metal, x, y, z, 0.06, 3.3, 0x9da2a2, 0.055, 8);
  const at = (o: number, f: number): [number, number] => [x + o * c + f * s, z - o * s + f * c];
  const [bx, bz] = at(0, 0.2);
  k.b.box(k.m.metal, bx, y + 2.55, bz, 0.32, 0.66, 0.16, { rot: yaw, color: 0x4d5353, bottom: true });
  k.b.beam(k.m.metal, [x, y + 2.88, z], [bx, y + 2.88, bz], 0.05, 0x8d9292, false);
  for (const [lamp, v] of [['r', 3.045], ['g', 2.725]] as const) {
    const [lx, lz] = at(0, 0.288);
    signals.addWalker(group, lamp, lx, y + v, lz, yaw);
    const [hx, hz] = at(0, 0.34);
    k.b.box(k.m.metal, hx, y + v + 0.13, hz, 0.28, 0.02, 0.14, { rot: yaw, color: 0x3a3f3f, bottom: true, cast: false });
  }
}

/** 信号機の柱をまとめる升目の大きさ [m] */
export const SIGNAL_CELL = 192;

/** 信号機は、遠くからも見えるので、はじめに全部作っておく。升目ごとに1つにまとめ、遠い升目は描かずに済むようにする */
export function routeSignals(P: Plan, signals: SignalSystem, root: Group, poles: [number, number, number, number, number][]) {
  const out: Collider[] = [];
  const cells = new Map<string, { b: Builder; x: number; z: number; root: Group }>();
  for (const [ei, end, x, z] of poles) {
    const e = P.ix.edges[ei];
    const a = P.approaches.find((q) => q.edge === e && q.end === end);
    if (!a || a.group < 0) continue;
    const [i, j] = [Math.floor(x / SIGNAL_CELL), Math.floor(z / SIGNAL_CELL)];
    const key = `${i},${j}`;
    let c = cells.get(key);
    if (!c) {
      const [cx, cz] = [(i + 0.5) * SIGNAL_CELL, (j + 0.5) * SIGNAL_CELL];
      cells.set(key, (c = { b: new Builder(1e6, [cx, cz]), x: cx, z: cz, root: new Group() }));
    }
    const { h, arm } = signalSpot(P, a, x, z);
    const k = new Kit(c.b, P.m, () => h);
    signalPole(k, signals, x, z, a.yaw, arm, a.group, 0, false);
    out.push(circle(x, z, 0.14, '信号機の柱'));
    for (const v of walkSignals(P, a)) {
      const near = Math.hypot(v.x - x, v.z - z) < 2.2;
      walkSignal(k, signals, near ? x : v.x, near ? z : v.z, v.yaw, a.group, !near);
      if (!near) out.push(circle(v.x, v.z, 0.07, '信号機の柱'));
    }
  }
  for (const c of cells.values()) {
    c.b.finish(c.root);
    still(c.root);
    root.add(c.root);
  }
  return { poles: out, cells: [...cells.values()].map(({ x, z, root }) => ({ x, z, root })) };
}

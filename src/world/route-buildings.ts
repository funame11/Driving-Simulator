import { box, type Collider } from '../physics/ground';
import type { P3 } from './builder';
import { dim, faces, FRONT, house, mansion, OPEN, openings, pick, roofTop, shopfronts, siding, tiles } from './buildings';
import type { Kit } from './kit';
import { getQuality, rng } from './materials';
import type { TileData, XZ } from './route-data';
import { crown, frontage, placeTower, relief, sideColor, towerSpot, type Tower } from './route-front';
import { blade, type TileSigns, type Tenant } from './route-signs';
import { nearKit } from './route-walls';

const [HOUSE, SHED, CANOPY, FLAT, SHOP, WORKS, SCHOOL, STATION, BLOCK, STORE] = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9];

/** 大通りのいちばん近い点と、そこから道路の縁までの距離 */
export type ToMain = (x: number, z: number) => { d: number; x: number; z: number; edge: number };

interface Part { x: number; z: number; w: number; d: number; y: number }

const COLORS: Record<string, [string, string]> = {
  コンビニ: ['#1f7a4a', '#fff'], スーパー: ['#c0392b', '#fff'], 薬局: ['#1d62b0', '#fff'], 衣料品: ['#b03a5b', '#fff'], ガソリン: ['#d8412f', '#fff'], レストラン: ['#8a2f1f', '#ffe9c0'], お弁当: ['#e0851f', '#fff'],
  歯科: ['#ffffff', '#1f7f8a'], 医院: ['#ffffff', '#1f6fae'], 家電: ['#f2c230', '#1b2d5a'], 喫茶: ['#4a2f20', '#f0dfc2'], ショッピング: ['#b8432f', '#fff'],
};
const PLAIN: [string, string, string][] = [['', '#e9e9e4', '#444']];

/** 区画の建物。形と向きと屋根の色は地図と航空写真から、壁や窓は推定 */
export function* tileBuildings(all: Kit, t: TileData, colliders: Collider[], toMain: ToMain, ground: Map<number, number>, sheet: TileSigns, places: (string | number)[][], skip: Set<number>, fronts: XZ[]) {
  // 名前の分かっている施設と、それが向いている面
  const live = new Map(places.map(([n, f, ...v]) => [n as number, { face: f as number, list: Array.from({ length: v.length / 2 }, (_, i): Tenant => ({ name: v[i * 2] as string, kind: v[i * 2 + 1] as number })) }]));
  const towers: Tower[] = [];
  // 写真のある建物は、壁の色も写真に合わせる
  const near = t.walls && nearKit(all);
  const [own, C] = [t.walls?.get('own'), t.walls?.get('paint')];
  const paints = new Map(Array.from(own ?? [], (b, i): [number, number] => [b, (C![i * 3] << 16) | (C![i * 3 + 1] << 8) | C![i * 3 + 2]]));
  const A = t.get('bldg');
  const RC = t.get('rect');
  let at = 0;
  for (let n = 0; n * 9 < A.length; n++) {
    const a = n * 9;
    const x = t.x0 + A[a] / 100;
    const z = t.z0 + A[a + 1] / 100;
    const rot = A[a + 2] / 5000;
    let kind = A[a + 3] & 15;
    let floors = Math.max(1, A[a + 3] >> 4);
    const count = A[a + 4] >> 3;
    const paint = paints.get(n);
    const k = paint !== undefined && near && !skip.has(n) ? near : all;
    const roof = (A[a + 5] << 16) | (A[a + 6] << 8) | A[a + 7];
    /** 実際の高さ [m]。わからなければ 0 */
    const tall = A[a + 8] / 10;
    const seed = Math.abs(Math.round(x * 7 + z * 13)) + n;
    const r = rng(seed);
    const c = Math.cos(rot);
    const s = Math.sin(rot);
    const main = toMain(x, z);
    const far = main.d;
    const homes = live.get(n);
    const list = homes?.list ?? [];
    // 地図で「倉庫」とされた、通りぎわの背の高い小さな建物は、ふつうの小さなビルにする
    const [mw, md] = [RC[at * 4 + 2] / 50, RC[at * 4 + 3] / 50];
    if ((kind === WORKS || kind === SHED) && tall > 5.5 && mw > 3 && md > 3 && mw * md < 150 && far < 60) [kind, floors] = [BLOCK, Math.max(2, Math.round(tall / 3.1))];
    const open = kind === SHOP || kind === STORE || kind === BLOCK;
    const front = homes && (open || kind === HOUSE || kind === WORKS) ? homes.face : A[a + 4] & 7;
    const face = rot + (front * Math.PI) / 2;
    const parts: Part[] = [];
    for (let i = 0; i < count; i++, at++) {
      const q = at * 4;
      const [cx, cz, w, d] = [RC[q] / 50, RC[q + 1] / 50, RC[q + 2] / 50, RC[q + 3] / 50];
      const px = x + cx * c + cz * s;
      const pz = z - cx * s + cz * c;
      if (kind !== CANOPY) colliders.push(box(px, pz, w / 2, d / 2, rot, '建物'));
      parts.push(front % 2 ? { x: px, z: pz, w: d, d: w, y: 0 } : { x: px, z: pz, w, d, y: 0 });
    }
    if (!parts.length) continue;
    parts.sort((p, q) => q.w * q.d - p.w * p.d);
    const m = parts[0];
    const y = k.h(m.x, m.z);
    for (const p of parts) p.y = y;
    ground.set(n, y);
    const plain = far > 75 || getQuality() === 'low';
    const name = t.names[n] ?? '';
    // 大通りに向いた面。すぐ前が歩道なら、1階を通りの顔にする
    const [ux, uz] = [main.x - m.x, main.z - m.z];
    const turn = ((Math.round((Math.atan2(ux, uz) - face) / (Math.PI / 2)) % 4) + 4) % 4;
    const gap = Math.abs(ux * Math.sin(face + (turn * Math.PI) / 2) + uz * Math.cos(face + (turn * Math.PI) / 2)) - (turn % 2 ? m.w : m.d) / 2 - main.edge;
    const street = far < 60 && gap < 11 ? turn : -1;
    if (street >= 0 || list.length) fronts.push([m.x, m.z]);
    const dress: Dress = { sheet, list, street };
    const spot = towerSpot(list, m.x, m.z, main);
    if (spot) towers.push(spot);
    if (kind === HOUSE && floors === 1) parts.forEach((p, i) => wing(k, p, face, i || !tall ? 2.8 : Math.max(2.5, Math.min(3.4, tall - 1.1)), tone(roof), r));
    else if (kind === HOUSE && m.w > 4.2 && m.d > 4.2) {
      house(k, m.x, m.z, m.w, m.d, face, r, { plain, roof: tone(roof) });
      for (const p of parts.slice(1)) wing(k, p, face, 2.9 + (r() < 0.45 ? 2.7 : 0), tone(roof), r);
      // 1階が店の家は、通りの側に店先を張り出す
      if (list.length) {
        const f = sideOf(faces(k, m.x, m.y, m.z, m.w, m.d, face), 0);
        f.box(k.m.wall, 0, 0, m.w - 0.3, 3.5, 0.35, 0xe2ddd0, 0);
        frontage(k, sheet, sideOf(faces(k, m.x, m.y, m.z, m.w, m.d + 0.7, face), 0), m.w - 0.4, 3.45, 5.6, list, r);
      }
    } else if (kind === FLAT && Math.max(m.w, m.d) > 5 && Math.min(m.w, m.d) > 4.2) {
      const long = m.w >= m.d ? { ...m, rot: face } : { ...m, w: m.d, d: m.w, rot: face + Math.PI / 2 };
      // 大通りに向いた1階は、店か事務所にする。面の番号は、ベランダの面を 0 として数え直す
      const at = street >= 0 ? street : homes ? homes.face - front : NaN;
      const side = (at - (long.rot === face ? 0 : 1) + 8) % 4;
      const shops = !Number.isNaN(side);
      const tint = paint ?? sideColor(r);
      mansion(k, long.x, long.z, long.w, long.d, floors, long.rot, r, {
        plain, home: !(shops && side === 0), wall: paint, relief: far < 90, street: side,
        floor: (f, w, h) => frontage(k, sheet, f, w, h, floors * 3, list, r, list.length ? 1.05 : 0, false),
      });
      if (shops) {
        const f = faces(k, long.x, m.y, long.z, long.w, long.d, long.rot);
        if (side) frontage(k, sheet, sideOf(f, side), side % 2 ? long.d - 1.25 : long.w, 3.1, floors * 3, list, r);
        else if (list.length) frontBlade(k, sheet, f.front, long.w, floors * 3, list);
      }
      for (const p of parts.slice(1)) {
        const f = hall(k, p, face, floors * 3 + 0.2, tint, r);
        [f.front, f.right, f.back, f.left].forEach((q, i) => relief(k, q, i % 2 ? p.d : p.w, floors * 3 + 0.2, floors, tint, r, true));
      }
    } else if (kind === SHOP) shop(k, parts, face, r, name, far < 90 && !list.length ? pick(r, PLAIN) : null, tall, dress);
    else if (kind === WORKS) {
      const H = works(k, parts, face, r, tone(roof), tall);
      if (list.length) crown(sheet, faces(k, m.x, m.y, m.z, m.w, m.d, face).front, m.w, H, list[0]);
    }
    else if (kind === BLOCK || kind === STORE || kind === FLAT) yield* block(k, parts, face, floors, tall, kind === STORE, name, r, paint, dress);
    else if (kind === SCHOOL) {
      school(k, parts, face, floors, r);
      if (list.length) crown(sheet, sideOf(faces(k, m.x, m.y, m.z, m.w, m.d, face), Math.max(0, turn)), turn % 2 ? m.d : m.w, floors * 3.5 + 0.7, list[0]);
    }
    else if (kind === STATION) station(k, parts, face, list.find((q) => q.kind === 50)?.name ?? '駅');
    else if (kind === CANOPY) canopy(k, m, face, tone(roof));
    else for (const p of parts) wing(k, p, face, kind === SHED ? 2.3 + r() * 0.4 : 3 * floors, tone(roof), r, kind === SHED);
    yield;
  }
  const used: XZ[] = [];
  for (const o of towers) {
    placeTower(all, sheet, o, t, colliders, used);
    yield;
  }
}

interface Dress { sheet: TileSigns; list: Tenant[]; street: number }
type Faces = ReturnType<typeof faces>;
/** 0 正面 1 右 2 裏 3 左 */
const sideOf = (f: Faces, i: number) => [f.front, f.right, f.back, f.left][((i % 4) + 4) % 4];

/** ベランダのある面では、縦の看板だけをベランダの外へ出す */
function frontBlade(k: Kit, sheet: TileSigns, f: Faces['front'], w: number, top: number, list: Tenant[]) {
  blade(k, sheet, f, list.slice(0, 2), w / 2 - 0.3, 3.4, Math.min(top, 14));
}

/** 写真の屋根の色は、日なたと日かげで大きく変わるので、明るさをおさえてそろえる */
function tone(c: number) {
  const v = [c >> 16, (c >> 8) & 255, c & 255];
  const l = (v[0] + v[1] + v[2]) / 3;
  const k = (70 + l * 0.42) / Math.max(30, l);
  return v.reduce((a, q) => (a << 8) | Math.min(225, Math.round((q + (q - l) * 0.35) * k)), 0);
}

const WALLS = [0xe6e2d8, 0xd8d3c8, 0xcfc6b2, 0xbfc3c2, 0xe0dccf];

/** 片流れの屋根の、小さな棟や物置 */
function wing(k: Kit, p: Part, rot: number, H: number, roof: number, r: () => number, small = false) {
  const f = faces(k, p.x, p.y, p.z, p.w, p.d, rot);
  const wall = small ? k.m.wall : siding(k);
  const color = pick(r, WALLS);
  const rise = Math.min(1.3, p.d * 0.16);
  for (const [q, len] of [[f.front, p.w], [f.back, p.w], [f.left, p.d], [f.right, p.d]] as const) q.quad(wall, 0, 0, len, H + (q === f.front ? 0 : 0.02), 0, [0, 0, len / 3, H / 3], color, true);
  const [w, d] = [p.w / 2 + 0.3, 0.3];
  const at = (u: number, v: number, out: number, b: boolean): P3 => (b ? f.back.at(-u, v, out) : f.front.at(u, v, out));
  k.b.poly(k.m.roof, [at(-w, H - 0.02, d, false), at(w, H - 0.02, d, false), at(w, H + rise, d, true), at(-w, H + rise, d, true)], { color: roof, cast: true, uvs: [[0, 0], [p.w / 3.4, 0], [p.w / 3.4, p.d / 3.4], [0, p.d / 3.4]] });
  const under = dim(color, 0.92);
  k.b.poly(wall, [at(-p.w / 2, H, 0, true), at(-p.w / 2, H + rise, 0, true), at(p.w / 2, H + rise, 0, true), at(p.w / 2, H, 0, true)].reverse(), { color: under, uvs: [[0, 0], [3, 0], [3, 0.4], [0, 0.4]] });
  for (const e of [-1, 1]) {
    const tri = [at((e * p.w) / 2, H, 0, false), at((e * p.w) / 2, H, 0, true), at((e * p.w) / 2, H + rise, 0, true)];
    k.b.poly(wall, e > 0 ? tri : tri.reverse(), { color: under, uvs: [[0, 0], [2, 0], [2, 0.4]] });
  }
  const open = openings(k);
  if (small) {
    if (p.w > 2.2) f.front.quad(open, 0, 0.05, Math.min(p.w * 0.7, 2.4), 2, 0.03, OPEN(3));
    return;
  }
  for (let v = 1; v < H - 1; v += 2.8) for (const [q, len] of [[f.front, p.w], [f.left, p.d], [f.right, p.d]] as const) if (len > 2.6) q.quad(open, 0, v, 1.5, 1.05, 0.035, OPEN(r() < 0.5 ? 0 : 1));
}

/** 平らな屋根の四角い棟 */
function hall(k: Kit, p: Part, rot: number, H: number, color: number, r: () => number, wall = k.m.wall) {
  const f = faces(k, p.x, p.y, p.z, p.w, p.d, rot);
  const per = wall === k.m.wall ? 4 : 3;
  for (const [q, len] of [[f.front, p.w], [f.back, p.w], [f.left, p.d], [f.right, p.d]] as const) q.quad(wall, 0, 0, len, H, 0, [0, 0, len / per, H / per], color, true);
  roofTop(k, p.x, p.y + H, p.z, p.w, p.d, rot, dim(color, 0.96), false, r, false);
  return f;
}

/** 国道沿いの店 */
function shop(k: Kit, parts: Part[], rot: number, r: () => number, name: string, board: [string, string, string] | null, tall: number, { sheet, list }: Dress) {
  const m = parts[0];
  const H = tall ? Math.max(3.8, Math.min(16, tall)) : m.w * m.d > 500 ? 6.4 + r() * 1.6 : 4.3 + r() * 0.9;
  const base = pick(r, [0xefece4, 0xe3ddd0, 0xd5d8d8, 0xf2f0ea, 0xc9bda8]);
  const [bg, fg] = COLORS[name] ?? [pick(r, ['#b9482f', '#2c5c8a', '#3f7a52', '#6a5747', '#c98a2b']), '#fff'];
  const accent = parseInt(bg.slice(1), 16);
  parts.forEach((p, i) => {
    const f = hall(k, p, rot, i ? Math.min(H, 4.2) : H, base, r, siding(k));
    if (i) return;
    if (list.length) {
      frontage(k, sheet, f.front, m.w, Math.min(H - 0.15, 3.9), H, list, r, 0.1);
      return;
    }
    // 正面：ガラスと入口、ひさし、看板
    const front = shopfronts(k);
    const n = Math.max(1, Math.round((m.w * 0.82) / 8));
    const w = (m.w * 0.82) / n;
    const open = name === 'レストラン' || name === '喫茶' ? 1 : 0;
    for (let j = 0; j < n; j++) {
      const u = (j - (n - 1) / 2) * w;
      f.front.quad(front, u, j === n >> 1 ? 0.06 : 0.35, w - 0.35, 2.65, 0.05, FRONT(open, w - 0.35, r));
    }
    f.front.box(k.m.metal, 0, 3.05, m.w * 0.9, 0.16, 1.5, dim(base, 0.9));
    const bh = Math.min(1.5, H - 3.5);
    f.front.box(k.m.metal, 0, H - bh - 0.1, m.w + 0.06, bh, 0.12, accent);
    if (name && bh > 0.7) {
      const [px, py, pz] = f.front.at(0, H - bh - 0.1 + bh * 0.1, 0.09);
      k.plate(name, bg, fg, px, py, pz, rot, Math.min(m.w * 0.8, name.length * bh * 0.95), bh * 0.8);
    }
  });
  // 道路ぎわの、背の高い看板
  if (!name || !board) return;
  const f = faces(k, m.x, m.y, m.z, m.w, m.d, rot);
  const [px, , pz] = f.front.at(m.w * 0.42, 0, 3.2);
  const y = k.h(px, pz);
  k.b.pole(k.m.metal, px, y, pz, 0.13, 6, 0xd5d7d6, 0.13, 10);
  k.b.box(k.m.metal, px, y + 5.4, pz, 2.5, 1.5, 0.3, { rot: rot + Math.PI / 2, color: accent, bottom: true });
  for (const e of [-1, 1]) {
    const q = rot + (e * Math.PI) / 2;
    k.plate(name, bg, fg, px + Math.sin(q) * 0.12, y + 5.5, pz + Math.cos(q) * 0.12, q, 2.3, 1.3);
  }
}

/** 倉庫や工場：波板の壁に、ゆるい切妻の屋根 */
function works(k: Kit, parts: Part[], rot: number, r: () => number, roof: number, tall = 0) {
  let top = 0;
  const color = pick(r, [0xd9dcda, 0xc3cbd0, 0xb9c4b8, 0xd8d0bd, 0xa9b4bd]);
  parts.forEach((p, i) => {
    const H = tall ? Math.max(2.6, tall - Math.min(1.6, p.d * 0.06)) * (i && p.w * p.d < 90 ? 0.7 : 1) : Math.min(9, 4.2 + Math.sqrt(p.w * p.d) * 0.09 + r());
    if (!i) top = H;
    const turn = p.w < p.d;
    const [w, d, a] = turn ? [p.d, p.w, rot + Math.PI / 2] : [p.w, p.d, rot];
    const f = faces(k, p.x, p.y, p.z, w, d, a);
    const wall = siding(k);
    for (const [q, len] of [[f.front, w], [f.back, w], [f.left, d], [f.right, d]] as const) {
      q.quad(wall, 0, 0, len, H, 0, [0, 0, len / 3, H / 3], color, true);
      q.box(k.m.concrete, 0, 0, len + 0.04, 0.6, 0.04, 0x9b9a94, 0, false);
    }
    const rise = Math.min(2.4, d * 0.09);
    const e = 0.35;
    const R = (u: number, v: number, back: boolean, out: number): P3 => (back ? f.back.at(-u, v, out) : f.front.at(u, v, out));
    const mid = -d / 2;
    const uv: [number, number][] = [[0, 0], [w / 3.4, 0], [w / 3.4, d / 6.8], [0, d / 6.8]];
    k.b.poly(k.m.metal, [R(-w / 2 - e, H, false, e), R(w / 2 + e, H, false, e), R(w / 2 + e, H + rise, false, mid), R(-w / 2 - e, H + rise, false, mid)], { color: roof, cast: true, uvs: uv });
    k.b.poly(k.m.metal, [R(w / 2 + e, H, true, e), R(-w / 2 - e, H, true, e), R(-w / 2 - e, H + rise, true, mid), R(w / 2 + e, H + rise, true, mid)], { color: roof, cast: true, uvs: uv });
    for (const q of [f.left, f.right]) k.b.poly(wall, [q.at(-d / 2, H, 0), q.at(d / 2, H, 0), q.at(0, H + rise, 0)], { color, cast: true, uvs: [[0, 0], [d / 3, 0], [d / 6, rise / 3]] });
    const open = openings(k);
    const F = turn ? (i ? f.left : f.left) : f.front;
    const len = turn ? d : w;
    const n = Math.max(1, Math.floor(len / 9));
    for (let j = 0; j < n; j++) F.quad(open, ((j + 0.5) / n - 0.5) * len, 0.05, Math.min(4.4, len * 0.6), Math.min(4, H - 0.8), 0.04, OPEN(3));
    for (const q of [f.front, f.back]) for (let u = -w / 2 + 4; u < w / 2 - 2; u += 6.5) if (q !== F) q.quad(open, u, H - 1.9, 2.2, 1, 0.035, OPEN(0));
  });
  return top;
}

/** 事務所や3階建ての家など、平らな屋根の箱型の建物。store なら1階が店 */
function* block(k: Kit, parts: Part[], rot: number, floors: number, tall: number, store: boolean, name: string, r: () => number, paint: number | undefined, { sheet, list, street }: Dress): Generator<void> {
  const len0 = (p: Part, j: number) => (j % 2 ? p.d : p.w);
  const color = paint ?? sideColor(r);
  const wall = pick(r, [k.m.wall, siding(k), tiles(k), tiles(k)]);
  const open = openings(k);
  // 横に長い窓の並ぶ事務所と、窓が1つずつの建物
  const strip = Math.max(floors, tall / 4) > 2 && r() < 0.4;
  for (const [i, p] of parts.entries()) {
    const H = tall ? Math.max(3, tall - 0.4) * (i && p.w * p.d < 40 ? 0.75 : 1) : floors * 3.1 + 0.5;
    // 階数の記録が高さと合わない建物は、高さから数える
    const n = H / floors > 4.6 ? Math.round(H / 3.5) : Math.max(1, Math.min(floors, Math.round(H / 2.7)));
    const fh = H / n;
    const f = hall(k, p, rot, H, color, r, wall);
    // 店の入る面。名前のある施設の向き、なければ大通りの向き
    const face = i ? -1 : list.length ? 0 : street >= 0 ? street : store ? 0 : -1;
    for (const [j, q] of [f.front, f.right, f.back, f.left].entries()) {
      // 大きな建物は、1面ずつ作る
      if (len0(p, j) * H > 250) yield;
      const len = len0(p, j);
      const row = j === face;
      const show = row || j === street;
      if (strip && show && n > 1) {
        for (let v = row ? 1 : 0; v < n; v++) {
          const c = Math.max(1, Math.round((len - 0.8) / 1.9));
          for (let u = 0; u < c; u++) q.quad(open, ((u + 0.5) / c - 0.5) * (len - 0.8), v * fh + 0.85, (len - 0.8) / c - 0.04, 1.5, 0.035, OPEN(r() < 0.6 ? 0 : 1));
          q.box(k.m.wall, 0, v * fh - 0.1, len + 0.08, 0.3, 0.1, dim(color, 0.86), 0, false);
        }
      } else relief(k, q, len, H, n, color, r, true, row ? 1 : 0, show);
      if (!row) continue;
      if (list.length || !name || j) {
        frontage(k, sheet, q, len, Math.min(fh, 3.5), H, list, r);
        continue;
      }
      const w = p.w * 0.86;
      const m = Math.max(1, Math.round(w / 6));
      for (let u = 0; u < m; u++) q.quad(shopfronts(k), ((u + 0.5) / m - 0.5) * w, 0.06, w / m - 0.25, Math.min(2.5, fh - 0.6), 0.05, FRONT(0, w / m - 0.25, r));
      const [bg, fg] = COLORS[name] ?? [pick(r, ['#b9482f', '#2c5c8a', '#3f7a52', '#6a5747', '#ece8dc']), '#fff'];
      q.box(k.m.metal, 0, fh - 0.5, w, 0.6, 0.35, parseInt(bg.slice(1), 16));
      const [px, py, pz] = q.at(0, fh - 0.47, 0.37);
      k.plate(name, bg, fg, px, py, pz, rot, Math.min(w * 0.7, name.length * 0.6), 0.52);
    }
  }
}

function school(k: Kit, parts: Part[], rot: number, floors: number, r: () => number) {
  for (const p of parts) {
    const H = floors * 3.5 + 0.7;
    const f = hall(k, p, rot, H, 0xe6e0d0, r);
    const open = openings(k);
    for (const [q, len] of [[f.front, p.w], [f.back, p.w], [f.left, p.d], [f.right, p.d]] as const) {
      if (len < 12) continue;
      const n = Math.floor(len / 3.4);
      for (let i = 0; i < floors; i++) {
        for (let u = 0; u < n; u++) q.quad(open, ((u + 0.5) / n - 0.5) * len, i * 3.5 + 1, 2.7, 1.9, 0.04, OPEN(r() < 0.6 ? 0 : 1));
        q.box(k.m.wall, 0, i * 3.5 + 3.2, len + 0.1, 0.3, 0.12, 0xcfc8b6);
      }
    }
  }
}

function station(k: Kit, parts: Part[], rot: number, name: string) {
  const r = rng(77);
  parts.forEach((p, i) => {
    const f = hall(k, p, rot, 6.2, 0xe4e4df, r, siding(k));
    if (i) return;
    for (const q of [f.front, f.back]) {
      q.quad(shopfronts(k), 0, 0.1, Math.min(9, p.w * 0.7), 2.8, 0.05, FRONT(3, 9, () => 0));
      q.box(k.m.metal, 0, 3.1, Math.min(p.w, 12), 0.2, 2.4, 0xdfe2e2);
      const [px, py, pz] = q.at(0, 4, 0.06);
      k.plate(name, '#f4f5f3', '#1d4f91', px, py, pz, q.rot, Math.min(p.w * 0.8, 6), 1.2);
    }
  });
}

/** 柱と屋根だけの車庫や駐輪場 */
function canopy(k: Kit, p: Part, rot: number, roof: number) {
  const f = faces(k, p.x, p.y, p.z, p.w, p.d, rot);
  const H = p.w * p.d > 150 ? 4.6 : 2.4;
  for (const q of [f.front, f.back]) for (const e of [-1, 1]) {
    const [x, y, z] = q.at(e * (p.w / 2 - 0.2), 0, -0.2);
    k.b.pole(k.m.metal, x, y, z, 0.06, H, 0x9aa0a0, 0.06, 6);
  }
  k.b.box(k.m.metal, p.x, p.y + H, p.z, p.w, 0.14, p.d, { rot, color: dim(roof, 1.1), bottom: true });
}

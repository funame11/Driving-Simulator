import { box, type Collider } from '../physics/ground';
import type { P3 } from './builder';
import { dim, faces, FRONT, house, OPEN, openings, pick, roofTop, shopfronts, siding } from './buildings';
import type { Kit } from './kit';
import { getQuality, rng } from './materials';
import type { TileData, XZ } from './route-data';
import { pitched, readTop, riseOf, turnTop, type Pitch, type Top } from './roof-shape';
import { crown, placeTower, sideColor, towerSpot, type Tower } from './route-front';
import { blade, type TileSigns, type Tenant } from './route-signs';
import { nearKit } from './route-walls';
import { apartment, facade, flank, grime, listOf, lookOf, roofGear, skinQuad, stain, type Look, type Skin } from './street-build';
import { storefront } from './street-front';
import { SKIN, STEP } from './street-skin';
import { coatOf, roofSkin, type Coat } from './coat';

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
export function* tileBuildings(all: Kit, t: TileData, colliders: Collider[], toMain: ToMain, ground: Map<number, number>, sheet: TileSigns, places: (string | number)[][], skip: Set<number>, fronts: XZ[], tops: Map<Collider, number>, roofs: ArrayLike<number>) {
  // 名前の分かっている施設と、それが向いている面
  const live = new Map(places.map(([n, f, ...v]) => [n as number, { face: f as number, list: Array.from({ length: v.length / 2 }, (_, i): Tenant => ({ name: v[i * 2] as string, kind: v[i * 2 + 1] as number })) }]));
  const towers: Tower[] = [];
  // 写真のある建物は、壁の色も写真に合わせる
  const near = t.walls && nearKit(all);
  const [own, C] = [t.walls?.get('own'), t.walls?.get('paint')];
  const paints = new Map(Array.from(own ?? [], (b, i): [number, number] => [b, (C![i * 3] << 16) | (C![i * 3 + 1] << 8) | C![i * 3 + 2]]));
  const A = t.get('bldg');
  const RC = t.get('rect');
  const vacant = neighbours(t, A, RC);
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
    const top = turnTop(readTop(roofs, n), front);
    const parts: Part[] = [];
    for (let i = 0; i < count; i++, at++) {
      const q = at * 4;
      const [cx, cz, w, d] = [RC[q] / 50, RC[q + 1] / 50, RC[q + 2] / 50, RC[q + 3] / 50];
      const px = x + cx * c + cz * s;
      const pz = z - cx * s + cz * c;
      if (kind !== CANOPY) {
        const c = box(px, pz, w / 2, d / 2, rot, '建物');
        colliders.push(c);
        if (kind !== SHED && kind !== STATION) tops.set(c, i ? 3.4 : kind === HOUSE ? floors * 2.9 + 0.8 : tall || floors * 3);
      }
      parts.push(front % 2 ? { x: px, z: pz, w: d, d: w, y: 0 } : { x: px, z: pz, w, d, y: 0 });
    }
    if (!parts.length) continue;
    parts.sort((p, q) => q.w * q.d - p.w * p.d);
    const m = parts[0];
    const y = k.h(m.x, m.z);
    for (const p of parts) p.y = y;
    ground.set(n, y);
    const low = getQuality() === 'low';
    const plain = far > (low ? 45 : 75);
    const name = t.names[n] ?? '';
    // 大通りに向いた面。すぐ前が歩道なら、1階を通りの顔にする
    const [ux, uz] = [main.x - m.x, main.z - m.z];
    const turn = ((Math.round((Math.atan2(ux, uz) - face) / (Math.PI / 2)) % 4) + 4) % 4;
    const gap = Math.abs(ux * Math.sin(face + (turn * Math.PI) / 2) + uz * Math.cos(face + (turn * Math.PI) / 2)) - (turn % 2 ? m.w : m.d) / 2 - main.edge;
    const street = far < 60 && gap < 11 ? turn : -1;
    if (street >= 0 || list.length) fronts.push([m.x, m.z]);
    const dress: Dress = {
      sheet, list, street, plain, room: Math.max(0, gap),
      clear: (f) => (u) => [-1.7, 0, 1.7].every((e) => [0.5, 1.5].every((o) => { const [a, , b] = f.at(u + e, 0, o); return t.kindAt(a, b) !== 1 && vacant(a, b); })),
    };
    const spot = towerSpot(list, m.x, m.z, main);
    if (spot) towers.push(spot);
    const coat = coatOf(rng(seed + 11), floors === 1 && kind === HOUSE ? rng(seed + 12)() < 0.72 : undefined);
    if (kind === HOUSE && floors === 1) parts.forEach((p, i) => wing(k, p, face, i || !tall ? 2.8 : Math.max(2.5, Math.min(3.4, tall - 1.1)), tone(roof), r, coat, false, i ? undefined : top));
    else if (kind === HOUSE && m.w > 4.2 && m.d > 4.2) {
      house(k, m.x, m.z, m.w, m.d, face, r, { plain: plain || low, roof: tone(roof), top, coat });
      for (const p of parts.slice(1)) wing(k, p, face, 2.9 + (r() < 0.45 ? 2.7 : 0), tone(roof), r, coat, false, top.kind === 'flat' ? top : { ...top, rise: 0, ridge: 0, kind: top.kind === 'shed' ? 'shed' : p.w > p.d ? 'gable' : 'across' }, true);
      if (!list.length && !plain) yard(k, t, sideOf(faces(k, m.x, m.y, m.z, m.w, m.d, face), 0), m.w, rng(seed + 13), coat.old, vacant);
      // 1階が店の家は、通りの側に店先を張り出す
      if (list.length) {
        const f = sideOf(faces(k, m.x, m.y, m.z, m.w, m.d, face), 0);
        f.box(k.m.wall, 0, 0, m.w - 0.3, 3.5, 0.35, 0xe2ddd0, 0);
        const q = sideOf(faces(k, m.x, m.y, m.z, m.w, m.d + 0.7, face), 0);
        apron(k, t, q, m.w - 0.4, street === 0 ? gap : 2);
        storefront(k, sheet, q, m.w - 0.4, 3.45, 5.6, list, r, { fin: SKIN.plaster, color: 0xe2ddd0, dig: 0, plain, room: street === 0 ? gap : 0.7 });
      }
    } else if (kind === FLAT && Math.max(m.w, m.d) > 5 && Math.min(m.w, m.d) > 4.2) {
      const long = m.w >= m.d ? { ...m, rot: face } : { ...m, w: m.d, d: m.w, rot: face + Math.PI / 2 };
      // 大通りに向いた1階は、店か事務所にする。面の番号は、ベランダの面を 0 として数え直す
      const at = street >= 0 ? street : homes ? homes.face - front : NaN;
      const side = (at - (long.rot === face ? 0 : 1) + 8) % 4;
      const shops = !Number.isNaN(side);
      const tint = paint ?? sideColor(r);
      const f = faces(k, long.x, m.y, long.z, long.w, long.d, long.rot);
      const look = lookOf(rng(seed + 5), tint, floors);
      apartment(k, long.x, long.z, long.w, long.d, long.rot, r, {
        floors, plain, color: paint, open: shops ? side : -1, street: side, clear: (i) => dress.clear(sideOf(f, i)),
        shop: (q, w, h) => {
          // ベランダの下の店は、看板をベランダの先まで出す
          apron(k, t, q, w, street >= 0 ? gap : 2);
          storefront(k, sheet, q, w, h, floors * 3, list, r, { ...look, dig: side ? 1.2 : 0.35, lead: !side && list.length ? 1.05 : 0, blades: !!side, plain, room: street >= 0 ? gap + (side ? 0 : 1.2) : 0.7 });
        },
      }, (x, y, z, w, d, c) => {
        const seen = turnTop(top, long.rot === face ? 0 : 1);
        if (seen.kind !== 'flat' && floors < 4) {
          pitched(k, x, y, z, w, d, long.rot, { ...slopeOf(k, seen, w, d, look, floors * 3 + 0.6, tone(roof)), eave: 0.55 });
          return;
        }
        roofTop(k, x, y, z, w, d, long.rot, dim(c, 0.9), floors >= 4, r, !plain, tone(roof));
        if (!plain) roofGear(k, faces(k, x, m.y, z, w, d, long.rot), w, d, y - m.y, r);
      });
      if (shops && !side && list.length) frontBlade(k, sheet, f.front, long.w, floors * 3, list);
      for (const p of parts.slice(1)) {
        const H = floors * 3 + 0.2;
        const g = shell(k, p, face, H, look, r, {}, true, undefined, -1, tone(roof));
        for (const [q, len] of listOf(g, p.w, p.d)) flank(k, q, len, H, floors, look, r, plain, () => false);
      }
    } else if (kind === SHOP) shop(k, t, parts, face, r, name, far < 90 && !list.length ? pick(r, PLAIN) : null, tall, dress, top, tone(roof));
    else if (kind === WORKS) {
      const H = works(k, parts, face, r, tone(roof), tall);
      if (list.length) crown(sheet, faces(k, m.x, m.y, m.z, m.w, m.d, face).front, m.w, H, list[0]);
    }
    else if (kind === BLOCK || kind === STORE || kind === FLAT) yield* block(k, t, parts, face, floors, tall, kind === STORE, name, r, paint, dress, top, tone(roof));
    else if (kind === SCHOOL) {
      school(k, parts, face, floors, r);
      if (list.length) crown(sheet, sideOf(faces(k, m.x, m.y, m.z, m.w, m.d, face), Math.max(0, turn)), turn % 2 ? m.d : m.w, floors * 3.5 + 0.7, list[0]);
    }
    else if (kind === STATION) station(k, parts, face, list.find((q) => q.kind === 50)?.name ?? '駅');
    else if (kind === CANOPY) canopy(k, m, face, tone(roof));
    else for (const p of parts) wing(k, p, face, kind === SHED ? 2.3 + r() * 0.4 : 3 * floors, tone(roof), r, coat, kind === SHED);
    yield;
  }
  const used: XZ[] = [];
  for (const o of towers) {
    placeTower(all, sheet, o, t, colliders, used);
    yield;
  }
}

interface Dress {
  sheet: TileSigns;
  list: Tenant[];
  street: number;
  plain: boolean;
  /** 通りまでの空き [m] */
  room: number;
  /** その面の前に、外階段を置ける空きがあるか */
  clear: (f: Faces['front']) => (u: number) => boolean;
}
type Faces = ReturnType<typeof faces>;
/** 0 正面 1 右 2 裏 3 左 */
const sideOf = (f: Faces, i: number) => [f.front, f.right, f.back, f.left][((i % 4) + 4) % 4];

/** その点に、ほかの建物がないか */
function neighbours(t: TileData, A: ArrayLike<number>, RC: ArrayLike<number>) {
  const C = 16;
  const cells = new Map<number, number[]>();
  const list: number[][] = [];
  let at = 0;
  for (let a = 0; a < A.length; a += 9) {
    const [x, z, rot] = [t.x0 + A[a] / 100, t.z0 + A[a + 1] / 100, A[a + 2] / 5000];
    const [c, s] = [Math.cos(rot), Math.sin(rot)];
    for (let i = A[a + 4] >> 3; i > 0; i--, at += 4) {
      const [cx, cz, hw, hd] = [RC[at] / 50, RC[at + 1] / 50, RC[at + 2] / 100, RC[at + 3] / 100];
      const [px, pz, R] = [x + cx * c + cz * s, z - cx * s + cz * c, Math.hypot(hw, hd)];
      list.push([px, pz, c, s, hw, hd]);
      for (let u = Math.floor((px - R) / C); u <= (px + R) / C; u++) for (let v = Math.floor((pz - R) / C); v <= (pz + R) / C; v++) {
        const key = u * 65536 + v;
        const l = cells.get(key);
        if (l) l.push(list.length - 1);
        else cells.set(key, [list.length - 1]);
      }
    }
  }
  return (x: number, z: number) => !cells.get(Math.floor(x / C) * 65536 + Math.floor(z / C))?.some((i) => {
    const [px, pz, c, s, hw, hd] = list[i];
    const [dx, dz] = [x - px, z - pz];
    return Math.abs(dx * c - dz * s) < hw + 0.15 && Math.abs(dx * s + dz * c) < hd + 0.15;
  });
}

/** 店の前の、道までのコンクリートの敷地。from は、壁からの始まり */
function apron(k: Kit, t: TileData, f: Faces['front'], w: number, room: number) {
  const D = Math.min(7, room + 0.25);
  if (D < 0.4 || getQuality() === 'low') return;
  const [n, m] = [Math.max(1, Math.round(w / 2.4)), Math.max(1, Math.round(D / 2.4))];
  const P = (u: number, o: number): P3 => { const [x, , z] = f.at(u, 0, o); return [x, k.h(x, z) + 0.022, z]; };
  for (let i = 0; i < n; i++) for (let j = 0; j < m; j++) {
    const [u0, u1] = [(i / n - 0.5) * w, ((i + 1) / n - 0.5) * w - 0.015];
    const [o0, o1] = [(D * j) / m, (D * (j + 1)) / m - 0.015];
    const pts = [P(u0, o1), P(u1, o1), P(u1, o0), P(u0, o0)];
    if (pts.some(([x, , z]) => t.kindAt(x, z) === 1)) continue;
    const v = Math.abs(Math.sin(pts[0][0] * 12.9 + pts[0][2] * 78.2));
    k.b.poly(k.m.gutter, pts, { color: dim(0x9a978f, 0.9 + v * 0.16), normal: [0, 1, 0] });
    const [cx, , cz] = f.at((u0 + u1) / 2, 0, (o0 + o1) / 2);
    if (v < 0.62) stain(k, v < 0.2 ? 'gum' : v < 0.34 ? 'stain0' : v < 0.46 ? 'crack1' : v < 0.54 ? 'oil' : 'gum', cx, cz, v * 20, 2.1, 2.1, 0.03, k.h);
  }
  t.paved.push([...P(0, D / 2), w / 2 + 1, D / 2 + 1, f.rot]);
}

/** 家の前の地面。道に出るまでの所に、コンクリートや砂利やれんがを敷く */
function yard(k: Kit, t: TileData, f: Faces['front'], w: number, r: () => number, old: boolean, vacant: (x: number, z: number) => boolean) {
  if (getQuality() === 'low') return;
  // 区画の外は、道があるかどうかがわからない
  const inside = (x: number, z: number) => x > t.x0 && z > t.z0 && x < t.x0 + t.size && z < t.z0 + t.size;
  /** 壁から道や隣の家までの奥行き [m]。敷けなければ 0 */
  const reach = (u: number) => {
    let D = 0;
    for (; D < 5.2; D += 0.2) {
      const [x, , z] = f.at(u, 0, D + 0.3);
      if (!inside(x, z)) return 0;
      if (t.kindAt(x, z) !== 0 || !vacant(x, z)) break;
    }
    return D;
  };
  const kind = r();
  const [fin, color] = old
    ? kind < 0.4 ? [SKIN.gravel, pick(r, [0xa9a49a, 0x9a958c, 0xb8b0a0])] : kind < 0.75 ? [SKIN.slab, pick(r, [0xb0ada5, 0xa39f96])] : [-1, 0]
    : kind < 0.5 ? [SKIN.slab, pick(r, [0xc9c6be, 0xb8b5ad, 0xbdb9ae])] : kind < 0.68 ? [SKIN.paver, pick(r, [0xb07f66, 0xa99a86, 0x9a8f86, 0xc2ae92])] : kind < 0.86 ? [SKIN.gravel, pick(r, [0xb8b4ab, 0xcdc8bc, 0x9a958c])] : [-1, 0];
  const side = r() < 0.5 ? -1 : 1;
  // 半分だけ敷いて、残りは土のままの家もある
  const wide = r() < 0.55 ? w : Math.max(2.6, w * 0.5);
  if (fin < 0) return;
  const mid = (side * (w - wide)) / 2;
  const n = Math.max(1, Math.round(wide / 1.6));
  const step = wide / n;
  const a = fin * STEP + 40;
  const P = (u: number, o: number): P3 => { const [x, , z] = f.at(u, 0, o); return [x, k.h(x, z) + 0.026, z]; };
  const at = Array.from({ length: n + 1 }, (_, i) => reach(mid - wide / 2 + Math.min(wide - 0.05, Math.max(0.05, i * step))));
  // 道の縁は 1 m の升目なので、両どなりに合わせて、ぎざぎざをならす
  const deep = at.map((d, i) => (d ? Math.min(d, (at[i - 1] ?? d) + 0.5, (at[i + 1] ?? d) + 0.5) : 0));
  const far = Math.max(...deep);
  for (let i = 0; i < n; i++) {
    const [u0, u1, d0, d1] = [mid - wide / 2 + i * step, mid - wide / 2 + (i + 1) * step, deep[i], deep[i + 1]];
    if (Math.min(d0, d1) < 0.8) continue;
    const m = Math.ceil(Math.max(d0, d1) / 2.6);
    for (let j = 0; j < m; j++) {
      const [p, q] = [j / m, (j + 1) / m];
      k.b.poly(k.m.street().wall, [P(u0, d0 * q), P(u1, d1 * q), P(u1, d1 * p), P(u0, d0 * p)], { color, normal: [0, 1, 0], uvs: [[a + u0, d0 * q], [a + u1, d1 * q], [a + u1, d1 * p], [a + u0, d0 * p]] });
    }
  }
  if (far >= 0.8) t.paved.push([...P(mid, far / 2), wide / 2, far / 2, f.rot]);
}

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
function wing(k: Kit, p: Part, rot: number, H: number, roof: number, r: () => number, coat: Coat, small = false, top?: Top, joined = false) {
  const f = faces(k, p.x, p.y, p.z, p.w, p.d, rot);
  const wall = k.m.street().wall;
  const { fin, color } = small && !coat.old ? { fin: SKIN.rib, color: pick(r, WALLS) } : coat.up;
  const a = fin * STEP + 30;
  const rise = Math.min(1.3, p.d * 0.16);
  const slope = !top ? rise / p.d : riseOf(top, p.w, p.d, 0.4) / (top.kind === 'gable' ? p.d / 2 : top.kind === 'across' ? p.w / 2 : top.kind === 'hip' ? Math.min(p.w, p.d) / 2 : p.d);
  const tile = small ? SKIN.seam : roofSkin(r, coat.old, roof, slope);
  for (const [q, len] of [[f.front, p.w], [f.back, p.w], [f.left, p.d], [f.right, p.d]] as const) skinQuad(k, q, 0, 0, len, H + (q === f.front ? 0 : 0.02), 0, fin, color, true);
  if (top) {
    if (top.kind === 'flat') roofTop(k, p.x, p.y + H, p.z, p.w, p.d, rot, dim(color, 0.96), false, r, false, roof);
    else pitched(k, p.x, p.y + H, p.z, p.w, p.d, rot, {
      kind: top.kind, ridge: top.ridge, high: top.high, rise: riseOf(top, p.w, p.d, 0.4), eave: Math.min(0.45, p.w * 0.1), color: roof, mat: k.m.roof, fin: tile,
      wall, wallColor: color, wallUv: (u, v) => [a + 30 + u, H + v], trim: dim(color, 0.7),
      // 母屋につながった棟は、ふち板が母屋の屋根に食い込むので付けない
      low: joined || getQuality() === 'low',
    });
    boxWindows(k, f, p, H, r);
    return;
  }
  const [w, d] = [p.w / 2 + 0.3, 0.3];
  const at = (u: number, v: number, out: number, b: boolean): P3 => (b ? f.back.at(-u, v, out) : f.front.at(u, v, out));
  const t = tile * STEP + 20;
  k.b.poly(wall, [at(-w, H - 0.02, d, false), at(w, H - 0.02, d, false), at(w, H + rise, d, true), at(-w, H + rise, d, true)], { color: roof, cast: true, uvs: [[t, 0], [t + w * 2, 0], [t + w * 2, p.d + 0.6], [t, p.d + 0.6]] });
  const under = dim(color, 0.92);
  k.b.poly(wall, [at(-p.w / 2, H, 0, true), at(-p.w / 2, H + rise, 0, true), at(p.w / 2, H + rise, 0, true), at(p.w / 2, H, 0, true)].reverse(), { color: under, uvs: [[a, H], [a, H + rise], [a + p.w, H + rise], [a + p.w, H]].reverse() as [number, number][] });
  for (const e of [-1, 1]) {
    const tri = [at((e * p.w) / 2, H, 0, false), at((e * p.w) / 2, H, 0, true), at((e * p.w) / 2, H + rise, 0, true)];
    k.b.poly(wall, e > 0 ? tri : tri.reverse(), { color: under, uvs: [[a, H], [a + p.d, H], [a + p.d, H + rise]] });
  }
  const open = openings(k);
  if (small) {
    if (p.w > 2.2) f.front.quad(open, 0, 0.05, Math.min(p.w * 0.7, 2.4), 2, 0.03, OPEN(3));
    return;
  }
  boxWindows(k, f, p, H, r);
}

/** 小さな棟の窓 */
function boxWindows(k: Kit, f: Faces, p: Part, H: number, r: () => number) {
  for (let v = 1; v < H - 1; v += 2.8) for (const [q, len] of [[f.front, p.w], [f.left, p.d], [f.right, p.d]] as const) {
    const n = Math.max(1, Math.min(3, Math.floor(len / 3.2)));
    if (len > 2.6) for (let i = 0; i < n; i++) q.quad(openings(k), ((i + 0.5) / n - 0.5) * len, v, 1.5, 1.05, 0.035, OPEN(r() < 0.5 ? 0 : 1));
  }
}

/** 細かい仕上げの壁の建物に載せる、傾いた屋根。妻も、壁と同じ仕上げにする */
function slopeOf(k: Kit, o: Top, w: number, d: number, look: { fin: Skin; color: number }, H: number, color: number): Pitch {
  return {
    kind: o.kind === 'flat' ? 'gable' : o.kind, ridge: o.ridge, high: o.high, rise: riseOf(o, w, d, 0.32), eave: 0.35, color, mat: k.m.roof,
    // 大きな建物の傾いた屋根は、金属かスレート
    fin: w * d > 260 ? SKIN.seam : roofSkin(rng(Math.round(w * 131 + d * 57 + H * 11)), false, color, 0.3),
    wall: k.m.street().wall, wallColor: look.color, wallUv: (u, v) => [look.fin * 256 + 60 + u, H + v], trim: dim(look.color, 0.62), low: getQuality() === 'low',
  };
}

/** 平らな屋根の四角い棟 */
function hall(k: Kit, p: Part, rot: number, H: number, color: number, r: () => number, wall = k.m.wall) {
  const f = faces(k, p.x, p.y, p.z, p.w, p.d, rot);
  const per = wall === k.m.wall ? 4 : 3;
  for (const [q, len] of [[f.front, p.w], [f.back, p.w], [f.left, p.d], [f.right, p.d]] as const) q.quad(wall, 0, 0, len, H, 0, [0, 0, len / per, H / per], color, true);
  roofTop(k, p.x, p.y + H, p.z, p.w, p.d, rot, dim(color, 0.96), false, r, false);
  return f;
}

/** 平らな屋根の棟を、細かい仕上げの壁で作る。holes は、面ごとに、下から何 m までをあけておくか */
function shell(k: Kit, p: Part, rot: number, H: number, o: Look | { fin: Skin; color: number }, r: () => number, holes: Record<number, number> = {}, plain = true, over?: Pitch, skip = -1, cover?: number) {
  const f = faces(k, p.x, p.y, p.z, p.w, p.d, rot);
  listOf(f, p.w, p.d).forEach(([q, len], i) => {
    if (i === skip) return;
    const v = holes[i] ?? 0;
    if (H - v > 0.05) skinQuad(k, q, 0, v, len, H - v, 0, o.fin, o.color, true);
  });
  if (over) {
    pitched(k, p.x, p.y + H, p.z, p.w, p.d, rot, over);
    return f;
  }
  roofTop(k, p.x, p.y + H, p.z, p.w, p.d, rot, dim(o.color, 0.96), false, r, false, cover);
  if (!plain) roofGear(k, f, p.w, p.d, H, r);
  return f;
}

/** 国道沿いの店 */
function shop(k: Kit, t: TileData, parts: Part[], rot: number, r: () => number, name: string, board: [string, string, string] | null, tall: number, { sheet, list, street, plain, room }: Dress, top: Top, roof: number) {
  const m = parts[0];
  const H = tall ? Math.max(3.8, Math.min(16, tall)) : m.w * m.d > 500 ? 6.4 + r() * 1.6 : 4.3 + r() * 0.9;
  const base = pick(r, [0xefece4, 0xe3ddd0, 0xd5d8d8, 0xf2f0ea, 0xc9bda8]);
  const fin = pick(r, [SKIN.siding, SKIN.rib, SKIN.alc, SKIN.panel, SKIN.plaster, SKIN.spray, SKIN.comb]);
  // 小さめの店は、傾いた屋根のこともある
  const slope = top.kind !== 'flat' && m.w * m.d < 320 && H < 9;
  const [bg, fg] = COLORS[name] ?? [pick(r, ['#b9482f', '#2c5c8a', '#3f7a52', '#6a5747', '#c98a2b']), '#fff'];
  const accent = parseInt(bg.slice(1), 16);
  const look: Look = { ...lookOf(r, base, 2), fin, color: base };
  parts.forEach((p, i) => {
    const h = Math.min(H - 0.15, 3.9);
    const f = shell(k, p, rot, i ? Math.min(H, 4.2) : H, { fin, color: base }, r, !i && list.length ? { 0: h } : {}, plain, !i && slope ? slopeOf(k, top, p.w, p.d, { fin, color: base }, H, roof) : undefined, -1, roof);
    // 背の高い店は、上の階に窓を付ける
    const rows = Math.round(H / 3.4);
    if (!i && H > 6.4 && m.w * m.d < 450) listOf(f, p.w, p.d).forEach(([q, len], j) => (j === street || !j ? facade(k, q, len, H, rows, look, r, 1, plain) : flank(k, q, len, H, rows, look, r, plain, () => false)));
    else if (!plain) for (const [q, len] of listOf(f, p.w, p.d)) for (let u = -len / 2 + 2; u < len / 2 - 1; u += 4) if (r() < 0.7) grime(k, q, 'drip1', u, (i ? Math.min(H, 4.2) : H) - 2.4, 4, 2.3);
    if (i) return;
    if (list.length) {
      apron(k, t, f.front, m.w, street === 0 ? room : 2.5);
      storefront(k, sheet, f.front, m.w, h, H, list, r, { fin, color: base, dig: 1.2, plain, room: street === 0 ? room : 1 });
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
  // 波板、縦の溝の板、軽いコンクリート板
  const skin = pick(r, [SKIN.tin, SKIN.tin, SKIN.rib, SKIN.rib, SKIN.alc]);
  parts.forEach((p, i) => {
    const H = tall ? Math.max(2.6, tall - Math.min(1.6, p.d * 0.06)) * (i && p.w * p.d < 90 ? 0.7 : 1) : Math.min(9, 4.2 + Math.sqrt(p.w * p.d) * 0.09 + r());
    if (!i) top = H;
    const turn = p.w < p.d;
    const [w, d, a] = turn ? [p.d, p.w, rot + Math.PI / 2] : [p.w, p.d, rot];
    const f = faces(k, p.x, p.y, p.z, w, d, a);
    const wall = k.m.street().wall;
    const o = skin * STEP + 30;
    for (const [q, len] of [[f.front, w], [f.back, w], [f.left, d], [f.right, d]] as const) {
      skinQuad(k, q, 0, 0, len, H, 0, skin, color, true);
      q.box(k.m.concrete, 0, 0, len + 0.04, 0.6, 0.04, 0x9b9a94, 0, false);
    }
    const rise = Math.min(2.4, d * 0.09);
    const e = 0.35;
    const R = (u: number, v: number, back: boolean, out: number): P3 => (back ? f.back.at(-u, v, out) : f.front.at(u, v, out));
    const mid = -d / 2;
    const D = SKIN.deck * STEP + 20;
    const uv: [number, number][] = [[D, 0], [D + w + e * 2, 0], [D + w + e * 2, d / 2 + e], [D, d / 2 + e]];
    k.b.poly(wall, [R(-w / 2 - e, H, false, e), R(w / 2 + e, H, false, e), R(w / 2 + e, H + rise, false, mid), R(-w / 2 - e, H + rise, false, mid)], { color: roof, cast: true, uvs: uv });
    k.b.poly(wall, [R(w / 2 + e, H, true, e), R(-w / 2 - e, H, true, e), R(-w / 2 - e, H + rise, true, mid), R(w / 2 + e, H + rise, true, mid)], { color: roof, cast: true, uvs: uv });
    for (const q of [f.left, f.right]) k.b.poly(wall, [q.at(-d / 2, H, 0), q.at(d / 2, H, 0), q.at(0, H + rise, 0)], { color, cast: true, uvs: [[o, H], [o + d, H], [o + d / 2, H + rise]] });
    const open = openings(k);
    const F = turn ? (i ? f.left : f.left) : f.front;
    const len = turn ? d : w;
    const n = Math.max(1, Math.floor(len / 9));
    for (let j = 0; j < n; j++) F.quad(open, ((j + 0.5) / n - 0.5) * len, 0.05, Math.min(4.4, len * 0.6), Math.min(4, H - 0.8), 0.04, OPEN(3));
    for (const q of [f.front, f.back]) for (let u = -w / 2 + 4; u < w / 2 - 2; u += 6.5) if (q !== F) q.quad(open, u, H - 1.9, 2.2, 1, 0.035, OPEN(0));
  });
  return top;
}

/** ビルの1つの塊 */
interface Mass {
  p: Part;
  H: number;
  n: number;
  /** 店の入る面 */
  face: number;
  /** この面は、高さ over [m]、floor 階から上だけを見せる */
  behind: number;
  over: number;
  floor: number;
  /** ほかの塊に隠れて見えない面 */
  hidden: number;
  roof?: Pitch;
}

/** 事務所や3階建ての家など。store なら1階が店 */
function* block(k: Kit, t: TileData, parts: Part[], rot: number, floors: number, tall: number, store: boolean, name: string, r: () => number, paint: number | undefined, { sheet, list, street, plain, room, clear }: Dress, top: Top, roof: number): Generator<void> {
  const look = lookOf(r, paint ?? sideColor(r), Math.max(floors, tall / 4));
  const masses: Mass[] = [];
  for (const [i, p] of parts.entries()) {
    // 傾いた屋根は、木造や低い建物だけに載せる
    const slope = !i && top.kind !== 'flat' && (top.real || (floors < 4 && top.frame !== 2)) && Math.min(p.w, p.d) > 3;
    const rise = slope ? riseOf(top, p.w, p.d, 0.32) : 0;
    const H = slope && top.eave > 2.6 ? top.eave : tall ? Math.max(3, tall - 0.4 - rise * 0.55) * (i && p.w * p.d < 40 ? 0.75 : 1) : floors * 3.1 + 0.5;
    // 階数の記録が高さと合わない建物は、高さから数える
    const n = H / floors > 4.6 ? Math.round(H / 3.5) : Math.max(1, Math.min(floors, Math.round(H / 2.7)));
    // 店の入る面。名前のある施設の向き、なければ大通りの向き
    const face = i ? -1 : list.length ? 0 : street >= 0 ? street : store ? 0 : -1;
    const whole: Mass = { p, H, n, face, behind: -1, over: 0, floor: 0, hidden: -1, roof: slope ? slopeOf(k, top, p.w, p.d, look, H, roof) : undefined };
    const cut = i || slope ? null : steps(top, p, H, n, street, r);
    if (!cut) {
      masses.push(whole);
      continue;
    }
    // 一段低い側を切り分けて、2つの塊にする
    const { side, depth, low, slant } = cut;
    const [w, d] = side % 2 ? [p.w - depth, p.d] : [p.w, p.d - depth];
    const a = rot + (side * Math.PI) / 2;
    const [nx, nz] = [Math.sin(a), Math.cos(a)];
    const o = ((side % 2 ? p.w : p.d) - depth) / 2;
    const Hl = (low * H) / n;
    masses.push({ ...whole, p: { ...p, x: p.x - (nx * depth) / 2, z: p.z - (nz * depth) / 2, w, d }, face: side === face ? -1 : face, behind: side, over: slant ? H : Hl, floor: low });
    masses.push({
      p: { ...p, x: p.x + nx * o, z: p.z + nz * o, w: side % 2 ? depth : p.w, d: side % 2 ? p.d : depth }, H: Hl, n: low, face: side === face ? face : -1, behind: -1, over: 0, floor: 0, hidden: (side + 2) % 4,
      roof: slant ? { ...slopeOf(k, top, 1, 1, look, Hl, dim(look.color, 0.97)), kind: 'shed', high: (side + 2) % 4, rise: H - Hl, eave: 0, mat: k.m.concrete, fin: SKIN.concrete, low: true } : undefined,
    });
  }
  for (const { p, H, n, face, behind, over, floor, hidden, roof: slope } of masses) {
    const fh = H / n;
    const cut = Math.min(fh, 3.6);
    const f = shell(k, p, rot, H, look, r, { [face]: cut, [behind]: over }, plain, slope, hidden, roof);
    for (const [j, [q, len]] of listOf(f, p.w, p.d).entries()) {
      // 大きな建物は、1面ずつ作る
      if (len * H > 200) yield;
      if (j === hidden) continue;
      if (j === behind) {
        if (over < H - 1) facade(k, q, len, H, n, look, r, floor, plain);
        continue;
      }
      if (j !== face) {
        if (j === street) facade(k, q, len, H, n, look, r, 0, plain);
        else flank(k, q, len, H, n, look, r, plain, clear(q));
        continue;
      }
      if (n > 1) facade(k, q, len, H, n, look, r, 1, plain);
      yield;
      const free = j === street ? room : 1;
      apron(k, t, q, len, j === street ? room : 2);
      storefront(k, sheet, q, len, cut, H, list, r, { fin: look.fin, color: look.color, plain, room: free });
      if (list.length || !name) continue;
      const [bg, fg] = COLORS[name] ?? [pick(r, ['#b9482f', '#2c5c8a', '#3f7a52', '#6a5747', '#ece8dc']), '#fff'];
      const w = len * 0.86;
      q.box(k.m.metal, 0, cut - 0.6, w, 0.6, 0.2, parseInt(bg.slice(1), 16));
      const [px, py, pz] = q.at(0, cut - 0.57, 0.22);
      k.plate(name, bg, fg, px, py, pz, q.rot, Math.min(w * 0.7, name.length * 0.6), 0.52);
    }
  }
}

/** 上の階が下がった建物か。測ってあればそのとおりに、なければ、通りに面した中くらいのビルの一部をそうする */
function steps(top: Top, p: Part, H: number, n: number, street: number, r: () => number): { side: number; depth: number; low: number; slant: boolean } | null {
  const luck = [r(), r(), r()];
  if (n < 2) return null;
  const across = (side: number) => (side % 2 ? p.w : p.d);
  if (top.step) {
    const { side, part, drop } = top.step;
    const depth = across(side) * part;
    if (depth < 1.2 || across(side) - depth < 2.5) return null;
    return { side, depth, low: Math.max(1, Math.min(n - 1, Math.round(((H - drop) / H) * n))), slant: false };
  }
  if (top.real || street < 0 || n < 4 || n > 12 || across(street) < 8.5 || luck[0] > 0.34) return null;
  return { side: street, depth: Math.min(across(street) * 0.35, 1.5 + luck[1] * 1.8), low: n - (n > 5 && luck[1] > 0.5 ? 2 : 1), slant: luck[2] < 0.45 };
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

import { box, type Collider } from '../physics/ground';
import type { P3 } from './builder';
import { dim, faces, FRONT, house, mansion, OPEN, openings, pick, roofTop, shopfronts, siding } from './buildings';
import type { Kit } from './kit';
import { getQuality, rng } from './materials';
import type { TileData } from './route-data';
import { nearKit } from './route-walls';

const [HOUSE, SHED, CANOPY, FLAT, SHOP, WORKS, SCHOOL, STATION, BLOCK, STORE] = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9];

interface Part { x: number; z: number; w: number; d: number; y: number }

const COLORS: Record<string, [string, string]> = {
  コンビニ: ['#1f7a4a', '#fff'], スーパー: ['#c0392b', '#fff'], 薬局: ['#1d62b0', '#fff'], 衣料品: ['#b03a5b', '#fff'], ガソリン: ['#d8412f', '#fff'], レストラン: ['#8a2f1f', '#ffe9c0'], お弁当: ['#e0851f', '#fff'],
  歯科: ['#ffffff', '#1f7f8a'], 医院: ['#ffffff', '#1f6fae'], 家電: ['#f2c230', '#1b2d5a'], 喫茶: ['#4a2f20', '#f0dfc2'], ショッピング: ['#b8432f', '#fff'],
};
const PLAIN: [string, string, string][] = [['', '#e9e9e4', '#444']];

/** 区画の建物。形と向きと屋根の色は地図と航空写真から、壁や窓は推定 */
export function* tileBuildings(all: Kit, t: TileData, colliders: Collider[], nearMain: (x: number, z: number) => number, ground: Map<number, number>) {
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
    const kind = A[a + 3] & 15;
    const floors = Math.max(1, A[a + 3] >> 4);
    const front = A[a + 4] & 7;
    const count = A[a + 4] >> 3;
    const paint = paints.get(n);
    const k = paint !== undefined && near ? near : all;
    const roof = (A[a + 5] << 16) | (A[a + 6] << 8) | A[a + 7];
    /** 実際の高さ [m]。わからなければ 0 */
    const tall = A[a + 8] / 10;
    const seed = Math.abs(Math.round(x * 7 + z * 13)) + n;
    const r = rng(seed);
    const c = Math.cos(rot);
    const s = Math.sin(rot);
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
    const far = nearMain(x, z);
    const plain = far > 75 || getQuality() === 'low';
    const name = t.names[n] ?? '';
    if (kind === HOUSE && floors === 1) parts.forEach((p, i) => wing(k, p, face, i || !tall ? 2.8 : Math.max(2.5, Math.min(3.4, tall - 1.1)), tone(roof), r));
    else if (kind === HOUSE && m.w > 4.2 && m.d > 4.2) {
      house(k, m.x, m.z, m.w, m.d, face, r, { plain, roof: tone(roof) });
      for (const p of parts.slice(1)) wing(k, p, face, 2.9 + (r() < 0.45 ? 2.7 : 0), tone(roof), r);
    } else if (kind === FLAT && m.w > 5 && m.d > 4.5) {
      const long = m.w >= m.d ? { ...m, rot: face } : { ...m, w: m.d, d: m.w, rot: face + Math.PI / 2 };
      mansion(k, long.x, long.z, long.w, long.d, floors, long.rot, r, { plain, home: true, wall: paint });
      for (const p of parts.slice(1)) hall(k, p, face, floors * 3 + 0.2, paint ?? 0xc9c3b6, r);
    } else if (kind === SHOP) shop(k, parts, face, r, name, far < 90 ? pick(r, PLAIN) : null, tall);
    else if (kind === WORKS) works(k, parts, face, r, tone(roof), tall);
    else if (kind === BLOCK || kind === STORE) block(k, parts, face, floors, tall, kind === STORE, name, r, paint);
    else if (kind === SCHOOL) school(k, parts, face, floors, r);
    else if (kind === STATION) station(k, parts, face, name);
    else if (kind === CANOPY) canopy(k, m, face, tone(roof));
    else for (const p of parts) wing(k, p, face, kind === SHED ? 2.3 + r() * 0.4 : 3 * floors, tone(roof), r, kind === SHED);
    yield;
  }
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
function shop(k: Kit, parts: Part[], rot: number, r: () => number, name: string, board: [string, string, string] | null, tall = 0) {
  const m = parts[0];
  const H = tall ? Math.max(3.8, Math.min(16, tall)) : m.w * m.d > 500 ? 6.4 + r() * 1.6 : 4.3 + r() * 0.9;
  const base = pick(r, [0xefece4, 0xe3ddd0, 0xd5d8d8, 0xf2f0ea, 0xc9bda8]);
  const [bg, fg] = COLORS[name] ?? [pick(r, ['#b9482f', '#2c5c8a', '#3f7a52', '#6a5747', '#c98a2b']), '#fff'];
  const accent = parseInt(bg.slice(1), 16);
  parts.forEach((p, i) => {
    const f = hall(k, p, rot, i ? Math.min(H, 4.2) : H, base, r, siding(k));
    if (i) return;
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
  const color = pick(r, [0xd9dcda, 0xc3cbd0, 0xb9c4b8, 0xd8d0bd, 0xa9b4bd]);
  parts.forEach((p, i) => {
    const H = tall ? Math.max(2.6, tall - Math.min(1.6, p.d * 0.06)) * (i && p.w * p.d < 90 ? 0.7 : 1) : Math.min(9, 4.2 + Math.sqrt(p.w * p.d) * 0.09 + r());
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
}

/** 事務所や3階建ての家など、平らな屋根の箱型の建物。store なら1階が店 */
function block(k: Kit, parts: Part[], rot: number, floors: number, tall: number, store: boolean, name: string, r: () => number, paint?: number) {
  const base = pick(r, [0xe3dfd4, 0xcfcdc6, 0xb7aa98, 0xd9d2c2, 0xa9acac, 0xc7b8a2, 0x9c8a7a, 0xe9e7e1]);
  const color = paint ?? base;
  const wall = r() < 0.5 ? k.m.wall : siding(k);
  const open = openings(k);
  parts.forEach((p, i) => {
    const H = tall ? Math.max(3, tall - 0.4) * (i && p.w * p.d < 40 ? 0.75 : 1) : floors * 3.1 + 0.5;
    const n = Math.max(1, Math.min(floors, Math.round(H / 2.7)));
    const fh = H / n;
    const f = hall(k, p, rot, H, color, r, wall);
    for (const [q, len] of [[f.front, p.w], [f.back, p.w], [f.left, p.d], [f.right, p.d]] as const) {
      const c = Math.floor((len - 0.6) / 2.6);
      const row = store && !i && q === f.front;
      for (let v = row ? 1 : 0; v < n; v++) for (let u = 0; u < c; u++) if (q === f.front || (u + v) % 3) q.quad(open, ((u + 0.5) / c - 0.5) * len, v * fh + 1, Math.min(1.7, (len / c) * 0.62), 1.15, 0.035, OPEN(r() < 0.55 ? 0 : 1));
      if (!row) continue;
      const w = p.w * 0.86;
      const m = Math.max(1, Math.round(w / 6));
      for (let u = 0; u < m; u++) q.quad(shopfronts(k), ((u + 0.5) / m - 0.5) * w, 0.06, w / m - 0.25, Math.min(2.5, fh - 0.6), 0.05, FRONT(0, w / m - 0.25, r));
      const [bg, fg] = COLORS[name] ?? [pick(r, ['#b9482f', '#2c5c8a', '#3f7a52', '#6a5747', '#ece8dc']), '#fff'];
      q.box(k.m.metal, 0, fh - 0.5, w, 0.6, 0.35, parseInt(bg.slice(1), 16));
      if (name) {
        const [px, py, pz] = q.at(0, fh - 0.47, 0.37);
        k.plate(name, bg, fg, px, py, pz, rot, Math.min(w * 0.7, name.length * 0.6), 0.52);
      }
    }
  });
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

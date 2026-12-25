import { circle, type Collider } from '../physics/ground';
import { acUnit, dim, FRONT, OPEN, openings, pick, shopfronts, type Face } from './buildings';
import type { Kit } from './kit';
import { getQuality } from './materials';
import type { TileData, XZ } from './route-data';
import { blade, fascia, hex, paintFace, tint, tower, type SignSheet, type Tenant } from './route-signs';

/** 看板を1階に出す店。ほかの施設は、入口と、壁の上の名前にする */
const DINE = new Set([4, 6, 7]);
/** 品物を並べない店 */
const GLASS = new Set([8, 9, 10, 11, 15, 16, 19, 23, 24, 27, 28]);
const HALL = new Set([20, 21, 22, 25, 30]);
/** 駐車場の入口に、背の高い看板を立てる店 */
const TOWER = new Set([1, 2, 3, 4, 5, 12, 13, 14, 19]);

/** 大通りに向いた1階。店が入っていれば店先と看板を、なければシャッターや事務所の入口を作る */
export function frontage(k: Kit, sheet: SignSheet, f: Face, w: number, h: number, top: number, list: Tenant[], r: () => number, out = 0, blades = true) {
  const W = w - 0.5;
  if (W < 2.2) return;
  const n = Math.max(1, Math.round(W / 4.6));
  const cell = W / n;
  const fh = Math.min(2.7, h - 0.75);
  const face = shopfronts(k);
  const own = list.filter((q) => !HALL.has(q.kind));
  const kinds: number[] = [];
  for (let i = 0; i < n; i++) {
    const q = own[Math.floor((i * Math.max(1, own.length)) / n)];
    const v = r();
    kinds.push(q && i < Math.max(own.length, n * 0.75) ? (DINE.has(q.kind) ? 1 : GLASS.has(q.kind) ? 3 : 0) : list.length ? 3 : v < 0.42 ? 2 : v < 0.8 ? 3 : 0);
    const u = ((i + 0.5) / n - 0.5) * W;
    f.quad(face, u, 0.1, cell - 0.34, fh, 0.05, FRONT(kinds[i], cell - 0.34, r));
    f.box(k.m.metal, u - cell / 2, 0, 0.2, h - 0.1, 0.09, 0xb4b5b1, 0, false);
  }
  f.box(k.m.metal, W / 2, 0, 0.2, h - 0.1, 0.09, 0xb4b5b1, 0, false);
  f.box(k.m.concrete, 0, 0, W + 0.2, 0.12, 0.16, 0x94928c, 0, false);
  const band = Math.min(0.95, h - fh - 0.02);
  if (own.length) {
    const shown = fascia(k, sheet, f, own, W, h - band, band, 0.28 + out);
    // 日よけ
    own.slice(0, shown).forEach((q, i) => {
      if (![4, 7, 17, 26, 40].includes(q.kind) || r() < 0.45) return;
      const c = W / shown;
      const u = ((i + 0.5) / shown - 0.5) * W;
      const [a, b, y0, y1] = [u - c / 2 + 0.15, u + c / 2 - 0.15, h - band - 0.42, h - band];
      k.b.poly(k.m.solid, [f.at(a, y0, 1.15), f.at(b, y0, 1.15), f.at(b, y1, 0.1), f.at(a, y1, 0.1)], { color: hex(tint(q)[2] === '#fff' ? tint(q)[0] : tint(q)[2]), cast: true });
      k.b.poly(k.m.solid, [f.at(b, y0 - 0.02, 1.15), f.at(a, y0 - 0.02, 1.15), f.at(a, y1 - 0.02, 0.1), f.at(b, y1 - 0.02, 0.1)], { color: 0x6b6862 });
    });
    if (blades && top > h + 1.6) {
      const e = r() < 0.5 ? -1 : 1;
      const rest = own.slice(shown);
      blade(k, sheet, f, rest.length ? [...rest, own[0]] : [own[0]], e * (w / 2 - 0.35), h + 0.15, Math.min(top - 0.3, h + 11));
    }
  } else f.box(k.m.metal, 0, h - band, W, Math.min(0.24, band), 0.9 * (kinds.includes(3) ? 1 : 0.4), 0x9a9d9b, out);
  const hall = list.find((q) => HALL.has(q.kind));
  if (hall) crown(sheet, f, w, top, hall);
}

/** 壁の上のほうに出す、建物の名前 */
export function crown(sheet: SignSheet, f: Face, w: number, H: number, q: Tenant) {
  const h = Math.max(0.55, Math.min(1.5, H * 0.11));
  const len = Math.min(w * 0.86, [...q.name].length * h * 1.05 + h * 0.5);
  const [bg, fg] = tint(q);
  sheet.wall(`c:${q.name}`, f, 0, Math.max(2.9, H - h - 0.55), 0.09, len, h, 88, paintFace(q.name, bg, fg));
}

/** 壁の、のっぺりを消す：階の境目の筋、雨どい、室外機、小窓 */
export function relief(k: Kit, f: Face, w: number, H: number, floors: number, color: number, r: () => number, windows: boolean, from = 0, street = false) {
  const low = getQuality() === 'low';
  const fh = H / Math.max(1, floors);
  const open = openings(k);
  const line = dim(color, 0.74);
  for (let i = Math.max(1, from); i < floors; i++) f.quad(k.m.solid, 0, i * fh - 0.04, w, 0.07, 0.012, [0, 0, 1, 1], line);
  if (windows && w > 2.4) {
    const n = Math.max(1, Math.floor((w - 0.5) / (street ? 2.5 : 3.1)));
    const kind = Array.from({ length: n }, () => r());
    for (let i = from; i < floors; i++) for (let j = 0; j < n; j++) {
      if (!street && kind[j] < 0.14 && n > 1) continue;
      const u = ((j + 0.5) / n - 0.5) * (w - 0.4);
      const small = kind[j] < (street ? 0.12 : 0.42);
      const [a, b] = small ? [0.7, 0.75] : [1.65, 1.15];
      f.quad(open, u, i * fh + (small ? 1.35 : 0.95), a, b, 0.032, OPEN(small ? 2 : r() < 0.55 ? 0 : 1));
      if (!small && !low) f.box(k.m.metal, u, i * fh + 0.88, a + 0.1, 0.06, 0.12, 0xc7cac9, 0, false);
      if (!low && !small && r() < 0.16 && i) acUnit(k, f, u + 1.2 < w / 2 ? u + 1.25 : u, i * fh + 0.2, 0.12);
    }
  }
  if (!low) for (const e of [-1, 1]) if (r() < 0.7) f.box(k.m.metal, e * (w / 2 - 0.22), from * fh, 0.09, H - from * fh - 0.2, 0.09, dim(color, 0.86), 0, false);
}

export interface Tower { q: Tenant; x: number; z: number; rot: number }

/** 道路ぎわの、背の高い看板を立てる場所。road は、大通りのいちばん近い点 */
export function towerSpot(list: Tenant[], x: number, z: number, road: { x: number; z: number; edge: number }): Tower | null {
  const q = list.find((v) => TOWER.has(v.kind));
  const d = Math.hypot(x - road.x, z - road.z);
  if (!q || d < road.edge + 6) return null;
  const [ux, uz] = [(x - road.x) / d, (z - road.z) / d];
  return { q, x: road.x + ux * (road.edge + 1.3) + uz * 4, z: road.z + uz * (road.edge + 1.3) - ux * 4, rot: Math.atan2(-ux, -uz) };
}

export function placeTower(k: Kit, sheet: SignSheet, o: Tower, t: TileData, colliders: Collider[], used: XZ[]) {
  const [x, z] = [o.x, o.z];
  if (x < t.x0 || z < t.z0 || x >= t.x0 + t.size || z >= t.z0 + t.size || t.kindAt(x, z) === 1 || t.walk(x, z) > -0.4) return;
  if (used.some(([a, b]) => Math.hypot(a - x, b - z) < 14)) return;
  for (const c of colliders) {
    const [dx, dz] = [x - c.x, z - c.z];
    const [cs, sn] = [Math.cos(c.rot), Math.sin(c.rot)];
    if (Math.abs(dx * cs - dz * sn) < c.hx + 1.5 && Math.abs(dx * sn + dz * cs) < c.hz + 1.5) return;
  }
  used.push([x, z]);
  const y = k.h(x, z);
  const n = [...o.q.name].length;
  const h = 1.5;
  const w = Math.max(2.2, Math.min(4.2, n * h * 0.62));
  const H = 6.4;
  const accent = hex(tint(o.q)[0]);
  k.b.pole(k.m.metal, x, y, z, 0.16, H + h, 0xd5d7d6, 0.15, 10);
  k.b.box(k.m.metal, x, y + H, z, w + 0.1, h + 0.1, 0.32, { rot: o.rot + Math.PI / 2, color: accent, bottom: true });
  tower(sheet, o.q, x, y + H + 0.05, z, o.rot, w, h);
  colliders.push(circle(x, z, 0.18, '看板'));
}

export const byKind = (l: Tenant[], ...kinds: number[]) => l.some((q) => kinds.includes(q.kind));
export const sideColor = (r: () => number) => pick(r, [0xe3dfd4, 0xd9d2c2, 0xcfcdc6, 0xd6c5ae, 0xb9a48e, 0xc4c8c8, 0xe9e4d8, 0xa98a74, 0xb7b9b4, 0xcbb9a2, 0x8f9496, 0xe5d9c3]);

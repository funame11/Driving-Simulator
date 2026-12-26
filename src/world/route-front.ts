import { circle, type Collider } from '../physics/ground';
import { atStation } from './ayase-site';
import { pick, type Face } from './buildings';
import type { Kit } from './kit';
import type { TileData, XZ } from './route-data';
import { hex, paintFace, tint, tower, type TileSigns, type Tenant } from './route-signs';

/** 駐車場の入口に、背の高い看板を立てる店 */
const TOWER = new Set([1, 2, 3, 4, 5, 12, 13, 14, 19]);

/** 壁の上のほうに出す、建物の名前 */
export function crown(sheet: TileSigns, f: Face, w: number, H: number, q: Tenant) {
  const h = Math.max(0.55, Math.min(1.5, H * 0.11));
  const len = Math.min(w * 0.86, [...q.name].length * h * 1.05 + h * 0.5);
  const [bg, fg] = tint(q);
  sheet.wall(`c:${q.name}`, f, 0, Math.max(2.9, H - h - 0.55), 0.09, len, h, 88, paintFace(q.name, bg, fg));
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

export function placeTower(k: Kit, sheet: TileSigns, o: Tower, t: TileData, colliders: Collider[], used: XZ[]) {
  const [x, z] = [o.x, o.z];
  if (x < t.x0 || z < t.z0 || x >= t.x0 + t.size || z >= t.z0 + t.size || t.kindAt(x, z) === 1 || t.walk(x, z) > -0.4) return;
  if (atStation(x, z)) return;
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
export const sideColor = (r: () => number) => pick(r, [0xefeae0, 0xe6dcc6, 0xdcd9d2, 0xe0c9a8, 0xc29a78, 0xc9d0d2, 0xf3efe6, 0xa9745a, 0xb4bab6, 0xd3b795, 0x80878b, 0xeadcc0, 0x8c5f4b, 0xd8cdb4, 0xe8d3b8, 0x9fa9a4]);

import { box, circle, type Collider } from '../physics/ground';
import type { P3 } from './builder';
import type { Kit } from './kit';
import type { Over, TileData } from './route-data';

/** 桁の厚み、わきの壁の高さ、色 */
const LOOK = {
  m: { deep: 1.7, wall: 1.05, color: 0xa9aba6, belly: 0x8d908c },
  r: { deep: 1.35, wall: 1.15, color: 0xb1afa7, belly: 0x94928b },
  f: { deep: 0.45, wall: 1.15, color: 0x8fa3a0, belly: 0x7c8d8a },
  s: { deep: 0.3, wall: 1.05, color: 0x8fa3a0, belly: 0x7c8d8a },
} as const;

/** 各点での左向き。つなぎ目がそろうように、道全体から決める */
export function overSides(o: Over) {
  return o.x.map((_, i): [number, number] => {
    const [a, b] = [Math.max(0, i - 1), Math.min(o.x.length - 1, i + 1)];
    const l = Math.hypot(o.x[b] - o.x[a], o.z[b] - o.z[a]) || 1;
    return [(o.z[b] - o.z[a]) / l, -(o.x[b] - o.x[a]) / l];
  });
}

/** 頭の上を通る高速道路・線路・歩道橋のうち、この区画の分 */
export function* buildOver(list: { o: Over; n: [number, number][] }[], t: TileData, k: Kit, colliders: Collider[], inside: (x: number, z: number) => boolean) {
  const { b, m } = k;
  const pad = 30;
  for (const { o, n } of list) {
    if (!o.x.some((x, i) => x > t.x0 - pad && x < t.x0 + t.size + pad && o.z[i] > t.z0 - pad && o.z[i] < t.z0 + t.size + pad)) continue;
    const c = LOOK[o.k];
    const half = o.w / 2;
    const at = (i: number, side: number, y: number): P3 => [o.x[i] + n[i][0] * side, o.h[i] + y, o.z[i] + n[i][1] * side];
    for (let i = 0; i + 1 < o.x.length; i++) {
      const j = i + 1;
      if (!inside((o.x[i] + o.x[j]) / 2, (o.z[i] + o.z[j]) / 2)) continue;
      const foot = o.k === 'f' || o.k === 's';
      const belly = foot ? half : half * 0.62;
      const web = foot ? 0 : -0.45;
      b.poly(o.k === 'm' ? m.asphalt : m.concrete, [at(i, half, 0), at(i, -half, 0), at(j, -half, 0), at(j, half, 0)], { color: o.k === 'm' ? 0xffffff : o.k === 'r' ? 0x7d7265 : 0xa7aaa4, cast: true });
      b.poly(m.concrete, [at(i, -belly, -c.deep), at(i, belly, -c.deep), at(j, belly, -c.deep), at(j, -belly, -c.deep)], { color: c.belly });
      for (const s of [1, -1]) {
        const face = (p: P3[], color: number) => b.poly(m.concrete, s > 0 ? p : p.reverse(), { color });
        if (!foot) face([at(i, s * half, web), at(j, s * half, web), at(j, s * belly, -c.deep), at(i, s * belly, -c.deep)], c.belly);
        else face([at(i, s * half, 0), at(j, s * half, 0), at(j, s * half, -c.deep), at(i, s * half, -c.deep)], c.color);
        if (!(o.f[i] & (s > 0 ? 1 : 2))) continue;
        // わきの壁。外と内の両面と、上の面
        const [q, r] = [s * half, s * (half - (foot ? 0.05 : 0.25))];
        const top = c.wall;
        face([at(i, q, top), at(j, q, top), at(j, q, web), at(i, q, web)], c.color);
        face([at(j, r, top), at(i, r, top), at(i, r, 0), at(j, r, 0)], c.color);
        face([at(i, r, top), at(j, r, top), at(j, q, top), at(i, q, top)], c.color);
        // 高速道路の、すきとおった防音の板
        if (o.k === 'm' && i % 8 < 7) {
          face([at(i, q, top + 1.5), at(j, q, top + 1.5), at(j, q, top), at(i, q, top)], 0xb9c3c4);
          face([at(j, q - s * 0.06, top + 1.5), at(i, q - s * 0.06, top + 1.5), at(i, q - s * 0.06, top), at(j, q - s * 0.06, top)], 0xb9c3c4);
        }
        // 線路の架線柱
        if (o.k === 'r' && i % 5 === 0) {
          const [x, y, z] = at(i, q - s * 0.3, 0);
          b.pole(m.metal, x, y, z, 0.14, 6.4, 0x9aa09f, 0.11, 6);
          const e = at(i, 0, 5.8);
          b.beam(m.metal, [x, y + 6, z], e, 0.08, 0x8d9392);
        }
      }
    }
    // 柱
    for (const [x, z, g, y, yaw] of o.p) {
      if (!inside(x, z)) continue;
      const top = y - c.deep;
      if (o.k === 'f') {
        b.pole(m.metal, x, g - 0.3, z, 0.24, top - g + 0.3, 0x8fa3a0, 0.24, 10);
        colliders.push(circle(x, z, 0.26, '歩道橋の柱'));
        continue;
      }
      const w = o.k === 'm' ? 2.3 : 1.7;
      b.box(m.concrete, x, g - 0.5, z, w, top - g + 0.5, w * 0.85, { rot: yaw, color: 0xaaaba6 });
      b.box(m.concrete, x, top - 1.25, z, o.w * 0.72, 1.25, w * 0.85, { rot: yaw, color: 0xaaaba6, bottom: true });
      colliders.push(box(x, z, w / 2, w * 0.425, yaw, '高架の柱'));
    }
    yield;
  }
}

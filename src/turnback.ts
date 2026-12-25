import type { Collider } from './physics/ground';
import type { CarSpec } from './physics/specs';
import type { World } from './world/types';

export interface Pose { x: number; z: number; yaw: number }

/** 車体の中央が、車の原点からどれだけ前にあるか [m] */
const ahead = (c: CarSpec) => c.wheelbase / 2 + c.frontOverhang - c.length / 2;

/** 車体が道の上に収まり、何にも触れないか */
function clear(p: Pose, spec: CarSpec, w: Pick<World, 'ground'>, near: (x: number, z: number, r: number) => Collider[]) {
  const [dx, dz] = [-Math.sin(p.yaw), -Math.cos(p.yaw)];
  const mid = ahead(spec);
  const [cx, cz] = [p.x + dx * mid, p.z + dz * mid];
  const list = near(cx, cz, spec.length / 2 + 1);
  for (let a = -spec.length / 2; a <= spec.length / 2 + 0.01; a += spec.length / 8) for (const b of [-0.5, 0, 0.5]) {
    const [x, z] = [cx + dx * a - dz * b * spec.width, cz + dz * a + dx * b * spec.width];
    if (w.ground.surface(x, z).kind !== 'road') return false;
    for (const c of list) {
      const [ux, uz] = [x - c.x, z - c.z];
      const [cs, sn] = [Math.cos(c.rot), Math.sin(c.rot)];
      const [u, v] = [Math.abs(ux * cs - uz * sn) - c.hx, Math.abs(ux * sn + uz * cs) - c.hz];
      if (Math.hypot(Math.max(u, 0), Math.max(v, 0)) - c.r < 0.3) return false;
    }
  }
  return true;
}

/**
 * 街の端に着いた車を、来たほうへ向け直して置く場所。
 * 対向車線があればその上、なければ道の反対側、どちらもだめなら、その場で向きだけを変える。
 */
export function turnBack(at: Pose, spec: CarSpec, w: Pick<World, 'ground' | 'lanes'>, near: (x: number, z: number, r: number) => Collider[]): Pose {
  const yaw = at.yaw + Math.PI;
  const [dx, dz] = [-Math.sin(yaw), -Math.cos(yaw)];
  const back: { d: number; p: Pose }[] = [];
  let same = Infinity;
  for (const l of w.lanes?.lanes ?? []) {
    if (l.junction >= 0) continue;
    for (let i = 0; i < l.x.length - 1; i++) {
      const d = Math.hypot(l.x[i] - at.x, l.z[i] - at.z);
      if (d > 45) continue;
      const [ux, uz] = [l.x[i + 1] - l.x[i], l.z[i + 1] - l.z[i]];
      const dot = (ux * dx + uz * dz) / (Math.hypot(ux, uz) || 1);
      if (dot < -0.7) same = Math.min(same, d);
      else if (dot > 0.7 && l.len - l.s[i] > 12) back.push({ d, p: { x: l.x[i], z: l.z[i], yaw: Math.atan2(-ux, -uz) } });
    }
  }
  back.sort((a, b) => a.d - b.d);
  // 車線は街の端より手前で終わるので、いた車線と同じくらいの遠さまで見る。一方通行の道では、となりに並ぶ反対向きの道まで探す
  const beside = same < 30 ? same + 7 : 9;
  const reach = same < 30 && !back.some((b) => b.d < beside) ? 45 : beside;
  for (const b of back) if (b.d < reach && clear(b.p, spec, w, near)) return b.p;
  // 車体のある場所が変わらないように、原点をずらす
  const m = ahead(spec) * 2;
  const here = { x: at.x - dx * m, z: at.z - dz * m, yaw };
  for (let o = 3.4; o > 0.3; o -= 0.4) {
    // 向きを変えたあとの左
    const p = { x: here.x + dz * o, z: here.z - dx * o, yaw };
    if (clear(p, spec, w, near)) return p;
  }
  return here;
}

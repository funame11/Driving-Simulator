import type { CarSpec } from '../physics/specs';
import type { Stall } from './types';

export interface StallResult {
  /** 枠の向きに対する傾き [度] */
  tilt: number;
  /** 左右のすき間 [m]（枠線の中心まで。マイナスははみ出し） */
  left: number;
  right: number;
  inside: boolean;
}

const DEG = 180 / Math.PI;

/** 駐車枠に入っていれば、枠に対する位置を測る。x, z は車軸の中間、mid はそこから車体中央までの後ろ方向の距離 */
export function measureStall(stalls: Stall[], spec: CarSpec, x: number, z: number, yaw: number, mid: number): StallResult | null {
  const cx = x + Math.sin(yaw) * mid;
  const cz = z + Math.cos(yaw) * mid;
  let best: Stall | null = null;
  let bd = 2;
  for (const s of stalls) {
    const d = Math.hypot(s.x - cx, s.z - cz);
    if (d < bd) [best, bd] = [s, d];
  }
  if (!best) return null;
  let a = yaw - best.yaw;
  a = Math.atan2(Math.sin(a * 2), Math.cos(a * 2)) / 2; // 前向き・後ろ向きのどちらでもよい
  if (Math.abs(a) > 0.6) return null;
  // 運転者から見た右方向へのずれを、枠の幅方向で測る
  const flip = Math.cos(yaw - best.yaw) >= 0 ? 1 : -1;
  const sx = Math.cos(best.yaw) * flip;
  const sz = -Math.sin(best.yaw) * flip;
  const off = (cx - best.x) * sx + (cz - best.z) * sz;
  const along = Math.abs((cx - best.x) * sz - (cz - best.z) * sx);
  const half = (spec.width / 2) * Math.cos(a) + (spec.length / 2) * Math.abs(Math.sin(a));
  const left = best.width / 2 + off - half;
  const right = best.width / 2 - off - half;
  return { tilt: a * DEG, left, right, inside: left > 0 && right > 0 && along + spec.length / 2 < best.length / 2 + 0.35 };
}

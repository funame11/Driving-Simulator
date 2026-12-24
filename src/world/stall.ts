import type { CarSpec } from '../physics/specs';
import type { Stall } from './types';

export interface StallResult {
  /** 枠の向きに対する傾き [度]。左が + */
  tilt: number;
  /** 左右のすき間 [m]（枠線の中心まで。マイナスははみ出し） */
  left: number;
  right: number;
  inside: boolean;
}

/** 枠から見た車の位置。左右と前後は、枠にまっすぐ入れたときの運転者から見た向き */
export interface StallPose extends StallResult {
  stall: Stall;
  /** 右へのずれ [m] */
  off: number;
  /** 前へのずれ（枠の中央から車体の中央まで）[m] */
  along: number;
  /** 車の後端から、枠の奥まで [m] */
  remain: number;
  /** 枠の向きと反対向きなら -1 */
  flip: 1 | -1;
}

const DEG = 180 / Math.PI;

/** x, z は車軸の中間、mid はそこから車体中央までの後ろ方向の距離 */
export function poseIn(stall: Stall, spec: CarSpec, x: number, z: number, yaw: number, mid: number): StallPose {
  const cx = x + Math.sin(yaw) * mid;
  const cz = z + Math.cos(yaw) * mid;
  const flip = Math.cos(yaw - stall.yaw) >= 0 ? 1 : -1;
  const d = yaw - stall.yaw + (flip < 0 ? Math.PI : 0);
  const a = Math.atan2(Math.sin(d), Math.cos(d));
  const rx = Math.cos(stall.yaw) * flip;
  const rz = -Math.sin(stall.yaw) * flip;
  const dx = cx - stall.x;
  const dz = cz - stall.z;
  const off = dx * rx + dz * rz;
  const along = dx * rz - dz * rx;
  const half = (spec.width / 2) * Math.cos(a) + (spec.length / 2) * Math.abs(Math.sin(a));
  const left = stall.width / 2 + off - half;
  const right = stall.width / 2 - off - half;
  return {
    stall, flip, off, along, left, right, tilt: a * DEG,
    remain: along + stall.length / 2 - (spec.length / 2) * Math.cos(a) - (spec.width / 2) * Math.abs(Math.sin(a)),
    inside: left > 0 && right > 0 && Math.abs(along) + spec.length / 2 < stall.length / 2 + 0.35,
  };
}

/** 駐車枠に入っていれば、枠に対する位置を測る。前向き・うしろ向きのどちらでもよい */
export function measureStall(stalls: Stall[], spec: CarSpec, x: number, z: number, yaw: number, mid: number): StallPose | null {
  const cx = x + Math.sin(yaw) * mid;
  const cz = z + Math.cos(yaw) * mid;
  let best: Stall | null = null;
  let bd = 2;
  for (const s of stalls) {
    const d = Math.hypot(s.x - cx, s.z - cz);
    if (d < bd) [best, bd] = [s, d];
  }
  if (!best) return null;
  const p = poseIn(best, spec, x, z, yaw, mid);
  return Math.abs(p.tilt) > 0.6 * DEG ? null : p;
}

/** バックで入れようとしている枠を探す。prev: 前に選んだ枠（となりと行き来しないよう、少し優先する） */
export function findTarget(stalls: Stall[], spec: CarSpec, x: number, z: number, yaw: number, mid: number, prev: Stall | null = null): StallPose | null {
  let best: StallPose | null = null;
  let bs = 1.9;
  for (const s of stalls) {
    if (s.kind === 'stop' || Math.hypot(s.x - x, s.z - z) > 12) continue;
    // 縦列の枠はどちら向きでもよい。それ以外は、枠の口のほうから入る場合だけ
    if (s.kind !== 'parallel' && Math.cos(yaw - s.yaw) < 0) continue;
    const p = poseIn(s, spec, x, z, yaw, mid);
    const a = p.tilt / DEG;
    if (Math.abs(a) > 1.05 || p.along < -0.8 || p.along > 7.5) continue;
    // そのまま半分ほど向きを直しながら下がったときに着く位置で、近い枠を選ぶ
    let score = s.kind === 'parallel' ? Math.max(0, Math.abs(p.off) - 1.8) + Math.abs(p.along) * 0.1 : Math.abs(p.off + Math.tan(a) * Math.max(0, p.along) * 0.6);
    if (s === prev) score -= 0.7;
    if (score < bs) [best, bs] = [p, score];
  }
  return best;
}

export interface Advice {
  /** どちらへ回すか。1 が左、0 は中央 */
  turn: -1 | 0 | 1;
  /** true ならいっぱいまで、false なら半回転 */
  full: boolean;
  /** retry: 前に出てやり直す / done: 入り終えた */
  state: 'go' | 'retry' | 'done';
}

/** 試すハンドル操作。いっぱい・半回転・中央 */
const MOVES: Pick<Advice, 'turn' | 'full'>[] = [
  { turn: 0, full: false }, { turn: 1, full: false }, { turn: -1, full: false }, { turn: 1, full: true }, { turn: -1, full: true },
];
const HOLD_1 = [0.35, 0.8, 1.5, 2.4];
const HOLD_2 = [0.4, 1, 1.8];
/** 計算の1歩 [m] と、1m下がるあいだに回せるハンドルの量 [rad] */
const STEP = 0.2;
const SPIN = 11;
/** ここまで下がったら止まる（枠の奥までの距離）[m] */
const STOP = 0.55;

/**
 * まっすぐ枠に入れるために、いまハンドルをどうすればよいか（うしろ向きに下がるとき）。
 * 「1つ目の操作 → 2つ目の操作 → 中央に戻して下がる」を何通りも試し、いちばん良い所に着くものの1つ目を返す。
 * wheel: いまのハンドルの角度 [rad]、ratio: ハンドルと前輪の比、prev: 前の助言（細かく変わらないようにする）
 */
export function reverseAdvice(p: StallPose, spec: CarSpec, wheel: number, ratio: number, max: number, prev: Advice | null = null): Advice {
  if (p.inside && p.remain < 0.75) return { turn: 0, full: false, state: 'done' };
  const W = p.stall.width / 2;
  const mouth = p.stall.length / 2;
  // 後ろの車軸から車体の中央まで
  const c = spec.wheelbase + spec.frontOverhang - spec.length / 2;
  const a0 = p.tilt / DEG;
  const x0 = p.off + Math.sin(a0) * c;
  const y0 = p.along - Math.cos(a0) * c;
  const angle = (m: Pick<Advice, 'turn' | 'full'>) => m.turn * (m.full ? max : Math.PI);
  let best = Infinity;
  let pick = MOVES[0];
  let end = { off: 9, tilt: 9 };
  for (const m of MOVES) for (const h1 of HOLD_1) for (const n of MOVES) for (const h2 of n === MOVES[0] ? [0] : HOLD_2) {
    let x = x0;
    let y = y0;
    let a = a0;
    let w = wheel;
    let cost = 0;
    for (let s = 0; s < 9; s += STEP) {
      const cy = y + Math.cos(a) * c;
      const depth = (spec.length / 2) * Math.cos(a) + (spec.width / 2) * Math.abs(Math.sin(a));
      if (cy + mouth - depth <= STOP) break;
      // 枠の口より奥に入った車体のうしろ側が、となりへはみ出す量
      const back = spec.wheelbase + spec.frontOverhang - spec.length;
      if (y + back * Math.cos(a) < mouth) cost += Math.max(0, Math.abs(x - Math.sin(a) * back) + (spec.width / 2) * Math.cos(a) - W - 0.12) * 12;
      const to = s < h1 ? angle(m) : s < h1 + h2 ? angle(n) : 0;
      w += Math.max(-SPIN * STEP, Math.min(SPIN * STEP, to - w));
      x += Math.sin(a) * STEP;
      y -= Math.cos(a) * STEP;
      a -= (Math.tan(w / ratio) / spec.wheelbase) * STEP;
    }
    const off = x - Math.sin(a) * c;
    cost += (off / 0.12) ** 2 + ((a * DEG) / 2.5) ** 2 + (m.full ? 0.3 : m.turn ? 0.15 : 0) + (n.turn ? 0.1 : 0);
    if (prev && prev.state === 'go' && prev.turn === m.turn && prev.full === m.full) cost *= 0.8;
    if (cost < best) [best, pick, end] = [cost, m, { off, tilt: a }];
  }
  const half = (spec.width / 2) * Math.cos(end.tilt) + (spec.length / 2) * Math.abs(Math.sin(end.tilt));
  // どう動かしても枠からはみ出すなら、一度前に出たほうが早い
  if (half + Math.abs(end.off) > W + 0.05) return { turn: 0, full: false, state: 'retry' };
  return { ...pick, state: 'go' };
}

/** 助言を見直す間隔と、出した助言を続ける最短の時間 [s]。左右を言い直すときは、長めに待つ */
const EVERY = 0.1;
const KEEP = 0.5;
const KEEP_TURN = 1.5;

/** 助言を見直しながら出す。読んでいる途中で変わらないように、少しのあいだは同じ助言を続ける */
export class Adviser {
  now: Advice | null = null;
  private wait = 0;
  private held = 0;

  clear() {
    this.now = null;
    this.wait = this.held = 0;
  }

  update(dt: number, p: StallPose, spec: CarSpec, wheel: number, ratio: number, max: number): Advice {
    this.wait -= dt;
    this.held += dt;
    if (this.now && this.wait > 0) return this.now;
    this.wait = EVERY;
    const a = reverseAdvice(p, spec, wheel, ratio, max, this.now);
    const { now } = this;
    // 止まる合図だけは、すぐに出す
    if (!now || a.state === 'done' || (this.held >= (now.turn && a.turn === -now.turn ? KEEP_TURN : KEEP) && (a.turn !== now.turn || a.full !== now.full || a.state !== now.state))) {
      this.now = a;
      this.held = 0;
    }
    return this.now!;
  }
}

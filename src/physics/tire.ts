// タイヤの力。前後と左右のすべりを合成し、接地面のたわみ（緩和長）を状態として持つ。
// 止まっているときは「ばね」として働くので、坂道でもブレーキを踏めば自然に静止する。

export interface TireState {
  /** 前後・左右のたわみ [m] */
  ux: number;
  uy: number;
}

export interface TireResult {
  fx: number;
  fy: number;
  /** 摩擦限界に対するすべりの大きさ（約2.7で最大グリップ） */
  slip: number;
  /** 前後すべり率 */
  kappa: number;
  /** セルフアライニングトルク [Nm]。+ は左へ回す向き */
  mz: number;
}

const SIGMA_X = 0.2;
const SIGMA_Y = 0.42;
const SHAPE = 1.45;
const PEAK_LOAD = 1.6;
const LOAD_NORM = Math.sin(2 * Math.atan(1 / PEAK_LOAD));

/** 正規化したすべりに対する力の曲線。傾き1で立ち上がり、最大1、滑りきると約0.76 */
export const gripCurve = (s: number) => Math.sin(SHAPE * Math.atan(s / SHAPE));

export function stepTire(
  st: TireState,
  out: TireResult,
  dt: number,
  /** 接地点の速度（タイヤの向き基準、前と右） */
  vx: number,
  vy: number,
  /** タイヤ外周の速度 = 回転速度 × 半径 */
  vRoll: number,
  fz: number,
  fz0: number,
  mu: number,
): void {
  if (fz < 1) {
    st.ux = st.uy = 0;
    out.fx = out.fy = out.slip = out.kappa = out.mz = 0;
    return;
  }
  const vsx = vRoll - vx;
  const vsy = -vy;
  const roll = Math.abs(vx);
  st.ux = (st.ux + dt * vsx) / (1 + (dt * roll) / SIGMA_X);
  st.uy = (st.uy + dt * vsy) / (1 + (dt * roll) / SIGMA_Y);

  const load = fz / fz0;
  const muEff = mu * Math.max(0.6, 1 - 0.08 * (load - 1));
  const loadGain = Math.sin(2 * Math.atan(load / PEAK_LOAD)) / LOAD_NORM;
  const cx = 24 * fz0 * loadGain;
  const cy = 17.5 * fz0 * loadGain;
  const cap = muEff * fz;

  let sx = (st.ux / SIGMA_X) * (cx / cap);
  let sy = (st.uy / SIGMA_Y) * (cy / cap);
  let s = Math.hypot(sx, sy);

  // 低速では、滑りきったたわみを溜め込まない（止まる瞬間の揺り戻しを防ぐ）
  const limit = 2.2 + 4 * Math.hypot(vx, vy);
  if (s > limit) {
    const k = limit / s;
    st.ux *= k;
    st.uy *= k;
    sx *= k;
    sy *= k;
    s = limit;
  }

  const f = s > 1e-9 ? (cap * gripCurve(s)) / s : 0;
  out.kappa = st.ux / SIGMA_X;
  out.slip = s;
  let fx = sx * f;
  let fy = sy * f;

  // 停止付近の揺れを収める減衰
  const low = Math.max(0, 1 - roll / 2.5);
  if (low > 0) {
    const d = low * 0.55 * Math.sqrt((cx / SIGMA_X) * (fz / 9.81));
    const m = Math.hypot(fx + d * vsx, fy + d * vsy);
    const k = m > cap ? cap / m : 1;
    fx = (fx + d * vsx) * k;
    fy = (fy + d * vsy) * k;
  }
  out.fx = fx;
  out.fy = fy;
  // 接地面の後ろ寄りに力がかかる分（後退時は逆になる）と、キャスター角による分
  const pneumatic = 0.036 * Math.max(0, 1 - s / 3.4) * Math.max(-1, Math.min(1, vx));
  out.mz = fy * (pneumatic + 0.018);
}

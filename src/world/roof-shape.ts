import type { Material } from 'three';
import type { P3 } from './builder';
import { dim } from './buildings';
import type { Skin } from './coat';
import type { Kit } from './kit';
import { SKIN, STEP } from './street-skin';

/** 屋根の形。gable 切妻（棟が正面と平行） across 切妻（棟が正面と直角） hip 寄棟 shed 片流れ（奥が高い） */
export type RoofKind = 'flat' | 'gable' | 'across' | 'hip' | 'shed';

export interface Pitch {
  kind: Exclude<RoofKind, 'flat'>;
  /** 壁の上から棟までの高さ [m] */
  rise: number;
  /** 棟の、中央からのずれ −1…1 */
  ridge: number;
  /** 片流れの、高い側。0 正面 1 右 2 裏 3 左 */
  high?: number;
  /** 軒の出 [m] */
  eave: number;
  color: number;
  /** 屋根の材質 */
  mat: Material;
  /** 仕上げ。あれば mat の代わりに、街並みの細かい材質で描く */
  fin?: Skin;
  /** 妻の壁 */
  wall: Material;
  wallColor: number;
  /** 妻の壁の模様。[面に沿った長さ, 高さ] から */
  wallUv: (u: number, v: number) => [number, number];
  trim: number;
  /** 雨どいと破風を省く */
  low: boolean;
}

/** 四角い棟（中心 x, z、壁の上の高さ y）に、傾いた屋根を載せる */
export function pitched(k: Kit, x: number, y: number, z: number, w: number, d: number, rot: number, o: Pitch): void {
  if (o.kind === 'across' || (o.kind === 'hip' && d > w)) return pitched(k, x, y, z, d, w, rot + Math.PI / 2, { ...o, kind: o.kind === 'across' ? 'gable' : 'hip' });
  if (o.kind === 'shed' && (o.high ?? 2) !== 2) {
    const q = (o.high ?? 2) - 2;
    return pitched(k, x, y, z, q % 2 ? d : w, q % 2 ? w : d, rot + (q * Math.PI) / 2, { ...o, high: 2 });
  }
  const [c, s] = [Math.cos(rot), Math.sin(rot)];
  /** 建物の向きにそろえた点。v は壁の上からの高さ、t は正面が正 */
  const at = (u: number, v: number, t: number): P3 => [x + u * c + t * s, y + v, z - u * s + t * c];
  const { eave: e, rise } = o;
  // 1枚の絵の大きさ [m] と、仕上げの番号
  const skin = o.fin === undefined ? null : o.fin * STEP + 20 + ((Math.abs(x * 3.7 + z * 1.9)) % 60);
  const cover = skin === null ? o.mat : k.m.street().wall;
  const thick = o.fin === undefined || o.fin === SKIN.kawara ? 1 : 0.55;
  const [hw, hd] = [w / 2 + e, d / 2 + e];
  type Q = [number, number, number];
  const face = (p: Q[]) => {
    const [a, b] = p;
    const [ux, uz] = [b[0] - a[0], b[2] - a[2]];
    const l = Math.hypot(ux, uz) || 1;
    k.b.poly(cover, p.map((q) => at(...q)), {
      color: o.color, cast: true,
      uvs: p.map((q) => {
        const run = Math.abs(((q[0] - a[0]) * uz - (q[2] - a[2]) * ux) / l);
        const [across, up] = [((q[0] - a[0]) * ux + (q[2] - a[2]) * uz) / l, Math.hypot(run, q[1] - a[1])];
        return skin === null ? [across / 3.4, up / 3.4] : [skin + across, up];
      }),
    });
  };
  const wall = (p: Q[], along: 0 | 2) => k.b.poly(o.wall, p.map((q) => at(...q)), { color: o.wallColor, cast: true, uvs: p.map((q) => o.wallUv(q[along], q[1])) });
  const beam = (a: Q, b: Q, t: number, color: number, m: Material = k.m.solid) => k.b.beam(m, at(...a), at(...b), t, color, false);
  if (o.kind === 'shed') {
    // 軒先は、壁の上より少し下がる
    const g = rise / d;
    const Y = (t: number) => (d / 2 - t) * g;
    face([[-hw, Y(hd), hd], [hw, Y(hd), hd], [hw, Y(-hd), -hd], [-hw, Y(-hd), -hd]]);
    wall([[w / 2, 0, d / 2], [w / 2, 0, -d / 2], [w / 2, rise, -d / 2]], 2);
    wall([[-w / 2, 0, -d / 2], [-w / 2, 0, d / 2], [-w / 2, rise, -d / 2]], 2);
    wall([[w / 2, 0, -d / 2], [-w / 2, 0, -d / 2], [-w / 2, rise, -d / 2], [w / 2, rise, -d / 2]], 0);
    if (e > 0.05) k.b.poly(k.m.solid, [at(-hw, Y(-hd) - 0.05, -hd), at(hw, Y(-hd) - 0.05, -hd), at(hw, Y(hd) - 0.05, hd), at(-hw, Y(hd) - 0.05, hd)], { color: 0xcfcbc0 });
    if (o.low) return;
    beam([-hw, Y(-hd) - 0.02, -hd], [hw, Y(-hd) - 0.02, -hd], 0.16, o.trim);
    for (const q of [-1, 1]) beam([q * hw, Y(hd) - 0.03, hd], [q * hw, Y(-hd) - 0.03, -hd], 0.15, o.trim);
    beam([-hw, Y(hd) - 0.03, hd + 0.04], [hw, Y(hd) - 0.03, hd + 0.04], 0.11, dim(o.trim, 0.9), k.m.metal);
    return;
  }
  const m = o.kind === 'gable' ? Math.max(-0.6, Math.min(0.6, o.ridge)) * (d / 2) : 0;
  // 壁の真上で、屋根が壁の上の高さにそろう
  const [front, back] = [rise / (d / 2 - m), rise / (d / 2 + m)];
  const [yf, yb] = [-e * front, -e * back];
  const r = o.kind === 'hip' ? Math.max(0.15, hw - hd) : hw;
  face([[-hw, yf, hd], [hw, yf, hd], [r, rise, m], [-r, rise, m]]);
  face([[hw, yb, -hd], [-hw, yb, -hd], [-r, rise, m], [r, rise, m]]);
  if (o.kind === 'hip') {
    face([[hw, yf, hd], [hw, yf, -hd], [r, rise, 0]]);
    face([[-hw, yf, -hd], [-hw, yf, hd], [-r, rise, 0]]);
  } else {
    wall([[w / 2, 0, d / 2], [w / 2, 0, -d / 2], [w / 2, rise, m]], 2);
    wall([[-w / 2, 0, -d / 2], [-w / 2, 0, d / 2], [-w / 2, rise, m]], 2);
  }
  // 軒の裏
  if (e > 0.05) {
    if (o.kind === 'hip') k.b.poly(k.m.solid, [at(-hw, yf - 0.03, -hd), at(hw, yf - 0.03, -hd), at(hw, yf - 0.03, hd), at(-hw, yf - 0.03, hd)], { color: 0xd2cec3 });
    else {
      k.b.poly(k.m.solid, [at(-hw, rise - 0.05, m), at(hw, rise - 0.05, m), at(hw, yf - 0.05, hd), at(-hw, yf - 0.05, hd)], { color: 0xc9c5ba });
      k.b.poly(k.m.solid, [at(-hw, yb - 0.05, -hd), at(hw, yb - 0.05, -hd), at(hw, rise - 0.05, m), at(-hw, rise - 0.05, m)], { color: 0xc9c5ba });
    }
  }
  if (r > 0.3) beam([-r, rise + 0.03, m], [r, rise + 0.03, m], 0.2 * thick, dim(o.color, 0.8));
  if (o.low) return;
  if (o.kind === 'hip') for (const q of [-1, 1]) for (const t of [-1, 1]) beam([q * hw, yf + 0.02, t * hd], [q * r, rise + 0.02, 0], 0.13 * thick, dim(o.color, 0.84));
  else for (const q of [-1, 1]) {
    beam([q * hw, yf - 0.04, hd], [q * hw, rise - 0.04, m], 0.16, o.trim);
    beam([q * hw, yb - 0.04, -hd], [q * hw, rise - 0.04, m], 0.16, o.trim);
  }
  const gutter = dim(o.trim, 0.85);
  beam([-hw, yf - 0.03, hd + 0.04], [hw, yf - 0.03, hd + 0.04], 0.11, gutter, k.m.metal);
  beam([-hw, yb - 0.03, -hd - 0.04], [hw, yb - 0.03, -hd - 0.04], 0.11, gutter, k.m.metal);
  if (o.kind === 'hip') for (const q of [-1, 1]) beam([q * (hw + 0.04), yf - 0.03, -hd], [q * (hw + 0.04), yf - 0.03, hd], 0.11, gutter, k.m.metal);
}

/** 建物1つの屋根。向きは、地図の長方形の横の軸をもとにする */
export interface Top {
  kind: RoofKind;
  /** 測った高さ [m]。わからなければ 0 */
  rise: number;
  eave: number;
  ridge: number;
  high: number;
  /** 本物の形を測ったものか */
  real: boolean;
  /** 1 木造 2 鉄筋など 0 わからない */
  frame: number;
  /** 一段低い側と、その割合と、段の高さ */
  step: { side: number; part: number; drop: number } | null;
}

/** 0 +u 1 −u 2 +v 3 −v を、面の番号（正面から右回り）にする */
const SIDE = [1, 3, 0, 2];

/** roof.bin の、n 番目の建物の4バイトを読む */
export function readTop(list: ArrayLike<number>, n: number): Top {
  const [a = 0, b = 0, c = 0, d = 128] = [list[n * 4], list[n * 4 + 1], list[n * 4 + 2], list[n * 4 + 3]];
  const code = a & 7;
  const real = !!(a & 8);
  const step = code === 0 && real && b > 0 ? { side: SIDE[d >> 6], part: (d & 63) / 63, drop: b * 0.2 } : null;
  return { kind: (['flat', 'gable', 'across', 'hip', 'shed'] as const)[code] ?? 'flat', rise: step ? 0 : b * 0.05, eave: c * 0.2, ridge: code === 1 || code === 2 ? (d - 128) / 100 : 0, high: code === 4 ? SIDE[d & 3] : 2, real, frame: (a >> 4) & 3, step };
}

/** 正面を q × 90 度回したときの見え方にする */
export function turnTop(o: Top, q: number): Top {
  q = ((q % 4) + 4) % 4;
  const kind = q % 2 && (o.kind === 'gable' || o.kind === 'across') ? (o.kind === 'gable' ? 'across' : 'gable') : o.kind;
  const flip = o.kind === 'gable' ? q === 1 || q === 2 : q >= 2;
  return { ...o, kind, ridge: flip ? -o.ridge : o.ridge, high: (o.high - q + 4) % 4, step: o.step && { ...o.step, side: (o.step.side - q + 4) % 4 } };
}

/** その形で、幅 w・奥行き d の棟に載せるときの、軒から棟までの高さ */
export function riseOf(o: Top, w: number, d: number, slope: number) {
  const run = o.kind === 'gable' ? d / 2 : o.kind === 'across' ? w / 2 : o.kind === 'hip' ? Math.min(w, d) / 2 : o.high % 2 ? w : d;
  const [least, most] = o.kind === 'shed' ? [0.05, 0.45] : [0.15, 0.95];
  return Math.max(run * least, Math.min(run * most, 4.5, o.rise || run * (o.kind === 'shed' ? slope * 0.45 : slope)));
}

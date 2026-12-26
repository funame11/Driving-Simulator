import { SKIN } from './street-skin';

type R = () => number;
export type Skin = (typeof SKIN)[keyof typeof SKIN];
export interface Paint { fin: Skin; color: number }

/** 家1軒の着せ方。1階と2階で変えることもある */
export interface Coat {
  /** 昔ながらの家か */
  old: boolean;
  low: Paint;
  up: Paint;
  /** 張り出しやベランダ */
  accent: Paint;
}

/** 重みつきで選ぶ */
function draw<T>(r: R, list: readonly (readonly [number, T])[]): T {
  let k = r() * list.reduce((a, [w]) => a + w, 0);
  for (const [w, v] of list) if ((k -= w) < 0) return v;
  return list[list.length - 1][1];
}
const of = <T>(r: R, a: readonly T[]) => a[(r() * a.length) | 0];

const PALE = [0xf1efe9, 0xe9e5da, 0xe2dccd, 0xdedfdc, 0xd9d2c3];
const EARTH = [0xd8c9a9, 0xcdbd9f, 0xc2ad8c, 0xd9cdb6, 0xc9c3b2, 0xc4c9b4, 0xd8bfae];
const DARK = [0x3b3f45, 0x4a4541, 0x2f3b4c, 0x55504a, 0x5c6268];
const WOODS = [0x8d6446, 0x6f4c36, 0xa67c56, 0x5b4335];
const STONES = [0xc7b9a2, 0xa99b88, 0xb9b4ab, 0x8f8b86, 0xd6cdbd];
const BRICKS = [0xb06a4c, 0x9b5a45, 0xc48f6c, 0x8c6b58, 0xd3b48f];
const TINS = [0x8a7a68, 0x7f9296, 0x8fa394, 0x6f5a4c, 0xa8aaa6, 0x59707e];

const paint = (r: R, fin: Skin, a: readonly number[]): Paint => ({ fin, color: of(r, a) });

/** 家の壁を選ぶ */
export function coatOf(r: R, old = r() < 0.4): Coat {
  if (old) {
    const up = draw(r, [
      [46, () => paint(r, SKIN.spray, [...EARTH, 0xe6dfcf])],
      [12, () => paint(r, SKIN.plaster, [0xece6d8, 0xd9cfb8, 0xcfc6b2])],
      [15, () => paint(r, SKIN.tin, TINS)],
      [10, () => paint(r, SKIN.wood, [0x4d3a2e, 0x6a5140, 0x7d6a58])],
      [17, () => paint(r, SKIN.siding, [0xe0dccf, 0xc4b59a, 0xb8b4a6])],
    ] as const)();
    // 1階だけ、板や波板のままの家
    const low = up.fin !== SKIN.tin && r() < 0.22 ? draw(r, [[2, () => paint(r, SKIN.wood, [0x4d3a2e, 0x6a5140])], [1, () => paint(r, SKIN.tin, TINS)], [1, () => paint(r, SKIN.mosaic, [0xb9a48a, 0x9c8a78])]] as const)() : up;
    return { old, up, low, accent: up };
  }
  const plain = () => draw(r, [
    [26, () => paint(r, SKIN.siding, [...PALE, 0xc9c4b8, 0xb9b4aa])],
    [22, () => paint(r, SKIN.comb, [...PALE, 0xcfc5b2])],
    [14, () => paint(r, SKIN.plaster, PALE)],
    [10, () => paint(r, SKIN.stone, STONES)],
    [9, () => paint(r, SKIN.panel, [0xe6e3dc, 0xcfc9bd, 0xb3aea5])],
    [12, () => paint(r, SKIN.rib, [...DARK, 0xd4d6d6, 0xf0efeb])],
    [7, () => paint(r, SKIN.oldBrick, BRICKS)],
  ] as const)();
  const spice = () => draw(r, [
    [30, () => paint(r, SKIN.plank, WOODS)],
    [22, () => paint(r, SKIN.stone, STONES)],
    [18, () => paint(r, SKIN.oldBrick, BRICKS)],
    [20, () => paint(r, SKIN.rib, DARK)],
    [10, () => paint(r, SKIN.comb, DARK)],
  ] as const)();
  const up = plain();
  const two = r() < 0.34;
  return { old, up, low: two ? spice() : up, accent: r() < 0.62 ? spice() : { fin: up.fin, color: of(r, [...DARK, ...PALE]) } };
}

/**
 * 屋根の材質を選ぶ。color は空から見た色、slope は傾き（高さ ÷ 水平の長さ）。
 * 瓦は雨水が入らないよう、ある程度急な屋根にしか使えない
 */
export function roofSkin(r: R, old: boolean, color: number, slope: number): Skin {
  const [a, b, c] = [color >> 16, (color >> 8) & 255, color & 255];
  // 青や緑や赤のあざやかな屋根は、塗った金属の板が多い
  const vivid = (Math.max(a, b, c) - Math.min(a, b, c)) / Math.max(1, Math.max(a, b, c)) > 0.3;
  const steep = slope > 0.27;
  if (slope < 0.18) return draw(r, [[8, SKIN.seam], [2, SKIN.slate]] as const);
  if (vivid) return draw(r, [[5, SKIN.seam], [2, SKIN.slate], [steep ? 3 : 0, SKIN.kawara]] as const);
  if (old) return draw(r, [[steep ? 11 : 0, SKIN.kawara], [4, SKIN.seam], [4, SKIN.slate], [steep ? 1 : 0, SKIN.flatTile]] as const);
  return draw(r, [[10, SKIN.slate], [5, SKIN.seam], [steep ? 3 : 0, SKIN.flatTile], [steep ? 2 : 0, SKIN.kawara]] as const);
}

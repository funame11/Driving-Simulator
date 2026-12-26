import type { P3 } from './builder';
import { acUnit, dim, faces, OPEN, openings, pick, type Face } from './buildings';
import type { Kit } from './kit';
import { getQuality } from './materials';
import { GRIME, PROP, type PropName } from './street-art';
import { SKIN, STEP } from './street-skin';

type R = () => number;
export type Skin = (typeof SKIN)[keyof typeof SKIN];
/** 建物の前後左右の面 */
export type Sides = ReturnType<typeof faces>;
export const listOf = (f: Sides, w: number, d: number): [Face, number][] => [[f.front, w], [f.right, d], [f.back, w], [f.left, d]];

/** 壁を1枚。len は面の幅で、模様は面の左端から数える。base は、地面からの高さに足す値 */
export function skinQuad(k: Kit, f: Face, u: number, v: number, w: number, h: number, out: number, fin: Skin, color: number, cast = false, base = 0) {
  const a = fin * STEP + 20 + ((u - w / 2) % 100);
  f.quad(k.m.street().wall, u, v, w, h, out, [a, v + base, a + w, v + h + base], color, cast);
}

/** 壁と同じ仕上げの、出っぱった柱や帯。前と左右（と、上下）だけを描く */
export function skinBox(k: Kit, f: Face, u: number, v: number, w: number, h: number, depth: number, out: number, fin: Skin, color: number, ends = true) {
  const m = k.m.street().wall;
  const a = fin * STEP + 20 + (u % 100);
  skinQuad(k, f, u, v, w, h, out + depth, fin, color, true);
  const [l, q, i, o] = [u - w / 2, u + w / 2, out, out + depth];
  k.b.poly(m, [f.at(q, v, o), f.at(q, v, i), f.at(q, v + h, i), f.at(q, v + h, o)], { color, uvs: [[a, v], [a + depth, v], [a + depth, v + h], [a, v + h]] });
  k.b.poly(m, [f.at(l, v, i), f.at(l, v, o), f.at(l, v + h, o), f.at(l, v + h, i)], { color, uvs: [[a, v], [a + depth, v], [a + depth, v + h], [a, v + h]] });
  if (!ends) return;
  const uv: [number, number][] = [[4, v + 3], [4 + w, v + 3], [4 + w, v + 3 + depth], [4, v + 3 + depth]];
  k.b.poly(m, [f.at(l, v + h, o), f.at(q, v + h, o), f.at(q, v + h, i), f.at(l, v + h, i)], { color: dim(color, 1.03), uvs: uv });
  if (v > 0.05) k.b.poly(m, [f.at(l, v, i), f.at(q, v, i), f.at(q, v, o), f.at(l, v, o)], { color: dim(color, 0.8), uvs: uv });
}

/** 小物の絵の、uv の四隅 */
export function propUv(n: PropName, flip = false): [number, number, number, number] {
  const [x, y, w, h] = PROP[n];
  const [a, b] = [(x + 1) / 1024, (x + w - 1) / 1024];
  return [flip ? b : a, 1 - (y + h - 1) / 1024, flip ? a : b, 1 - (y + 1) / 1024];
}
export const prop = (k: Kit, f: Face, n: PropName, u: number, v: number, w: number, h: number, out: number, color = 0xffffff, cast = false) => f.quad(k.m.street().props, u, v, w, h, out, propUv(n), color, cast);

/** 面と直角に立つ、両面の絵。out は中央までの出っぱり */
export function wing(k: Kit, f: Face, n: PropName, u: number, v: number, w: number, h: number, out: number, cast = false) {
  const [a, b, c, d] = propUv(n);
  for (const e of [-1, 1]) {
    const o = e * 0.01;
    const [p, q] = [out - (e * w) / 2, out + (e * w) / 2];
    k.b.poly(k.m.street().props, [f.at(u + o, v, q), f.at(u + o, v, p), f.at(u + o, v + h, p), f.at(u + o, v + h, q)], { cast: cast && e > 0, uvs: [[a, b], [c, b], [c, d], [a, d]] });
  }
}

const grimeUv = (n: keyof typeof GRIME): [number, number, number, number] => {
  const i = GRIME[n];
  const [x, y, e] = [(i % 4) / 4, (i >> 2) / 4, 0.003];
  return [x + e, 0.75 - y + e, x + 0.25 - e, 1 - y - e];
};
/** 壁の汚れ */
export const grime = (k: Kit, f: Face, n: keyof typeof GRIME, u: number, v: number, w: number, h: number, out = 0.016, color = 0xffffff) => f.quad(k.m.street().grime, u, v, w, h, out, grimeUv(n), color);
/** 地面の汚れ。y は地面の高さを返す */
export function stain(k: Kit, n: keyof typeof GRIME, x: number, z: number, yaw: number, w: number, l: number, up: number, y: (x: number, z: number) => number, color = 0xffffff) {
  const [c, s] = [Math.cos(yaw), Math.sin(yaw)];
  const [a, b, q, d] = grimeUv(n);
  const at = (u: number, v: number): P3 => { const [px, pz] = [x + u * c + v * s, z - u * s + v * c]; return [px, y(px, pz) + up, pz]; };
  k.b.poly(k.m.street().grime, [at(-w / 2, l / 2), at(w / 2, l / 2), at(w / 2, -l / 2), at(-w / 2, -l / 2)], { color, normal: [0, 1, 0], uvs: [[a, b], [q, b], [q, d], [a, d]] });
}

/** 窓の種類。0 住まい 1 事務所 2 すりガラス 3 縦長。枠は 0 銀 1 茶 2 黒 3 白 */
export const windowOf = (k: Kit, f: Face, u: number, v: number, w: number, h: number, kind: number, metal: number, r: R, out = 0.02) => f.pane(k.m.street().window, u, v, w, h, out, kind + metal * 4 + Math.min(0.98, r()));

/** 壁の上のふちと、足もとの汚れ */
function weather(k: Kit, f: Face, w: number, H: number, r: R, from: number) {
  const n = Math.max(1, Math.round(w / 4.2));
  for (let i = 0; i < n; i++) {
    const u = ((i + 0.5) / n - 0.5) * w;
    const l = 1.1 + r() * 1.6;
    if (r() < 0.45) grime(k, f, pick(r, ['drip0', 'drip1', 'drip1'] as const), u, H - l, w / n, l);
    if (!from && r() < 0.5) grime(k, f, 'moss', u, 0, w / n, 0.7 + r() * 0.5);
    if (r() < 0.12) grime(k, f, pick(r, ['crack0', 'crack2', 'crack1'] as const), u, from ? 4 : 0.6 + r() * 3, 1.8, 1.8);
  }
}

export interface Look { fin: Skin; color: number; style: number; metal: number; stair: number; accent: number }
/** 建物ごとの顔つき。壁の仕上げ、窓の並べ方、階段の側 */
export function lookOf(r: R, color: number, floors: number): Look {
  const fin = floors > 5 ? pick(r, [SKIN.mosaic, SKIN.mosaic, SKIN.panel, SKIN.brick, SKIN.alc]) : pick(r, [SKIN.plaster, SKIN.plaster, SKIN.mosaic, SKIN.brick, SKIN.alc, SKIN.alc, SKIN.concrete, SKIN.siding, SKIN.rib, SKIN.spray, SKIN.spray, SKIN.comb, SKIN.oldBrick]);
  const style = floors < 3 ? pick(r, [0, 0, 2, 4]) : pick(r, [0, 1, 1, 2, 2, 3, 4, 4]);
  return { fin, color: fin === SKIN.concrete ? 0xb4b2ac : color, style, metal: pick(r, [0, 0, 1, 2, 3]), stair: r(), accent: pick(r, [dim(color, 0.62), dim(color, 0.8), dim(color, 1.12), 0x5a5550, 0xd8d5cc]) };
}

/** 通りに向いた面の、2階から上 */
export function facade(k: Kit, f: Face, w: number, H: number, n: number, o: Look, r: R, from: number, plain: boolean) {
  const fh = H / n;
  const low = getQuality() === 'low';
  const fine = !plain && !low;
  // 端の1列を、階段室の窓にする
  const core = w > 7 && n > 2 && o.stair < 0.4 ? 1.9 : 0;
  const side = o.stair < 0.2 ? -1 : 1;
  const span = w - 0.7 - core;
  const mid = (-side * core) / 2;
  if (core) {
    const u = side * (w / 2 - 0.35 - core / 2 + 0.1);
    for (let i = Math.max(1, from); i < n; i++) windowOf(k, f, u, i * fh - 0.55, 0.85, 1.35, 2, o.metal, r);
    if (fine) for (const e of [-1, 1]) f.quad(k.m.solid, u + e * 0.95, from * fh, 0.05, H - from * fh, 0.012, [0, 0, 1, 1], dim(o.color, 0.66));
  }
  const cell = [2.6, 2.4, 3.1, 1.55, 3.2][o.style];
  const cols = Math.max(1, Math.round(span / cell));
  const cw = span / cols;
  const at = (j: number) => mid + ((j + 0.5) / cols - 0.5) * span;
  if (o.style === 2 && n > 1) for (let j = 0; j <= cols; j++) skinBox(k, f, mid + (j / cols - 0.5) * span, from * fh, 0.42, H - from * fh - 0.25, 0.22, 0, o.fin, o.color, false);
  for (let i = from; i < n; i++) {
    const v = i * fh;
    // 階の境目
    if (i && o.style !== 4) {
      if (o.style === 1) skinBox(k, f, 0, v - 0.12, w + 0.04, 0.3, 0.1, 0, SKIN.plaster, o.accent);
      else f.quad(k.m.solid, 0, v - 0.03, w, 0.06, 0.012, [0, 0, 1, 1], dim(o.color, 0.7));
    }
    const deck = o.style === 4 && i > 0;
    for (let j = 0; j < cols; j++) {
      const u = at(j);
      if (o.style === 0) {
        const small = r() < 0.12;
        const [a, b] = small ? [0.7, 0.8] : [Math.min(1.7, cw - 0.5), 1.2];
        windowOf(k, f, u, v + (small ? 1.25 : 0.95), a, b, small ? 2 : 0, o.metal, r);
        if (fine) {
          f.box(k.m.metal, u, v + (small ? 1.19 : 0.88), a + 0.1, 0.06, 0.13, 0xc7cac9, 0, false);
          if (r() < 0.24) grime(k, f, pick(r, ['drip0', 'drip2'] as const), u, v - 0.35, a + 0.2, 1.25);
          if (!small && r() < 0.13 && i) { acUnit(k, f, u, v + 0.18, 0.12); if (r() < 0.5) grime(k, f, 'rust', u, v - 0.9, 0.7, 1.1); }
        }
      } else if (o.style === 1) windowOf(k, f, u, v + 0.85, cw - 0.07, Math.min(1.65, fh - 1.2), 1, o.metal, r);
      else if (o.style === 2) {
        windowOf(k, f, u, v + 0.7, cw - 0.75, Math.min(1.95, fh - 1.05), 1, o.metal, r);
        if (fine) f.box(k.m.metal, u, v + 0.63, cw - 0.5, 0.07, 0.16, 0xc3c6c5, 0, false);
      } else if (o.style === 3) {
        windowOf(k, f, u, v + 0.6, 0.62, Math.min(1.9, fh - 0.9), 3, o.metal, r);
        if (fine && r() < 0.2) grime(k, f, 'drip1', u, v - 0.6, 0.9, 1.2);
      } else windowOf(k, f, u, v + (deck ? 0.14 : 0.9), Math.min(1.8, cw - 0.6), deck ? 2.05 : 1.2, 0, o.metal, r);
    }
    if (!deck) continue;
    // 奥行きの浅いベランダ。室外機と、縦の棒の手すり
    f.box(k.m.solid, mid, v - 0.06, span, 0.16, 0.85, dim(o.color, 0.9));
    rail(k, f, mid, v + 0.1, span, 1.0, 0.84, o.stair > 0.7 ? 'glass' : 'bars', low);
    for (let j = 0; j <= cols; j++) if (j % 2 === 0 || j === cols) f.box(k.m.solid, mid + (j / cols - 0.5) * (span - 0.08), v + 0.1, 0.08, fh - 0.2, 0.8, dim(o.color, 0.95), 0, false);
    if (fine) for (let j = 0; j < cols; j++) if (r() < 0.55) acUnit(k, f, at(j) + cw * 0.3, v + 0.12, 0.12);
  }
  if (o.style === 4) f.box(k.m.solid, mid, H - 0.42, span, 0.14, 0.9, dim(o.color, 0.88));
  if (fine) {
    weather(k, f, w, H, r, from);
    for (const e of [-1, 1]) if (r() < 0.7) f.box(k.m.metal, e * (w / 2 - 0.16), from * fh, 0.1, H - from * fh - 0.2, 0.1, dim(o.color, 0.82), 0, false);
  }
}

/** 通りから見えにくい横と裏の面。窓は少なく、配管やメーターが並ぶ */
export function flank(k: Kit, f: Face, w: number, H: number, n: number, o: Look, r: R, plain: boolean, clear: (u: number) => boolean) {
  const fh = H / n;
  const low = getQuality() === 'low';
  const fine = !plain && !low;
  const cols = Math.max(1, Math.round((w - 0.6) / 2.9));
  const kind = Array.from({ length: cols }, () => r());
  // 外階段。となりとの間に入るところだけ
  const stairs = !plain && n > 1 && n < 8 && w > 5.5 && o.stair > 0.35 && clear(-w / 2 + 2);
  for (let i = 0; i < n; i++) {
    const v = i * fh;
    if (i) f.quad(k.m.solid, 0, v - 0.03, w, 0.06, 0.012, [0, 0, 1, 1], dim(o.color, 0.72));
    for (let j = 0; j < cols; j++) {
      const u = ((j + 0.5) / cols - 0.5) * (w - 0.6);
      // 幅の狭い壁に付けると、窓や換気口が角からはみ出す
      if (w < 2.6 || kind[j] < 0.14 || (stairs && u < -w / 2 + 3.6)) continue;
      const small = kind[j] < 0.45;
      if (small) windowOf(k, f, u, v + 1.3, 0.62, 0.78, 2, o.metal, r);
      else windowOf(k, f, u, v + 0.95, 1.55, 1.1, 0, o.metal, r);
      if (!fine) continue;
      if (!small) f.box(k.m.metal, u, v + 0.88, 1.65, 0.06, 0.12, 0xc7cac9, 0, false);
      if (r() < 0.2) grime(k, f, pick(r, ['drip0', 'drip2'] as const), u, v - 0.1, small ? 0.8 : 1.6, 1.3);
      if (i && !small && r() < 0.18) acUnit(k, f, u, v + 0.16, 0.12);
      else if (r() < 0.2) prop(k, f, 'vent', u + 1.1, v + 1.7, 0.3, 0.3, 0.02);
    }
  }
  if (stairs) stair(k, f, -w / 2 + 2, n, fh, r);
  if (!fine) return;
  weather(k, f, w, H, r, 0);
  const pipes = 1 + ((r() * 3) | 0);
  // 雨どいや配管は、窓と窓の間を通す
  const gap = (u: number) => (Math.round((u / (w - 0.6) + 0.5) * cols) / cols - 0.5) * (w - 0.6) + (r() - 0.5) * 0.36;
  for (let i = 0; i < pipes; i++) f.box(k.m.metal, gap((r() - 0.3) * w * 0.7), 0.1, 0.09 + r() * 0.05, H - 0.4 - r() * 2, 0.1, dim(o.color, 0.78 + r() * 0.2), 0, false);
  // メーターは、窓の下
  if (w > 2.6 && r() < 0.7) prop(k, f, 'meters', ((Math.floor(cols * 0.6) + 0.5) / cols - 0.5) * (w - 0.6), 0.12, 0.98, 0.7, 0.05);
}

/** 縦の棒か、曇りガラスの手すり */
export function rail(k: Kit, f: Face, u: number, v: number, w: number, h: number, out: number, kind: 'bars' | 'glass', low = false) {
  const n = Math.max(1, Math.round(w / (low ? 2.4 : 1.25)));
  for (let i = 0; i < n; i++) prop(k, f, kind, u + ((i + 0.5) / n - 0.5) * w, v, w / n, h, out, 0xffffff, true);
  f.box(k.m.metal, u, v + h, w, 0.05, 0.07, 0xc9ccca, out - 0.035, false);
}

/** 鉄の外階段。踊り場ごとに折り返す */
export function stair(k: Kit, f: Face, u: number, n: number, fh: number, r: R) {
  const c = pick(r, [0x7d8488, 0x8a5a44, 0xb9bcb8, 0x4f6a5a, 0x5d6266]);
  const [L, D] = [3.0, 1.15];
  const m = k.m.metal;
  for (const e of [-1, 1]) for (const o of [0.12, D]) {
    const [x, y, z] = f.at(u + e * (L / 2 + 0.05), 0, o);
    k.b.pole(m, x, y - 0.1, z, 0.05, (n - 1) * fh + 1, c, 0.05, 5);
  }
  for (let i = 1; i < n; i++) {
    const v = i * fh;
    f.box(m, u, v - 0.09, L + 0.2, 0.09, 0.5, c, 0.05);
    for (const e of [-1, 1]) f.box(m, u + e * (L / 2 - 0.35), v - fh / 2 * (e > 0 ? 1 : 0) - 0.09, 0.8, 0.09, D, c, 0.05);
    // 折り返す2本の段
    for (const [a, b, y0, y1, o0] of [[-1, 1, v - fh, v - fh / 2, 0.62], [1, -1, v - fh / 2, v, 0.1]] as const) {
      const [p, q] = [u + a * (L / 2 - 0.7), u + b * (L / 2 - 0.7)];
      const face = (o1: number, o2: number, up: number): P3[] => [f.at(p, y0 + up, o2), f.at(q, y1 + up, o2), f.at(q, y1 + up, o1), f.at(p, y0 + up, o1)];
      const top = face(o0, o0 + 0.5, 0);
      k.b.poly(m, b > a ? top : [...top].reverse(), { color: c, cast: true });
      const low = face(o0, o0 + 0.5, -0.16);
      k.b.poly(m, b > a ? low.reverse() : low, { color: dim(c, 0.7) });
      for (const o of [o0, o0 + 0.5]) {
        const strip: P3[] = [f.at(p, y0 - 0.16, o), f.at(q, y1 - 0.16, o), f.at(q, y1 + 0.04, o), f.at(p, y0 + 0.04, o)];
        k.b.poly(k.m.solid, strip, { color: c });
        k.b.poly(k.m.solid, [...strip].reverse(), { color: c });
      }
      const [s, t, w, h] = propUv('bars');
      k.b.poly(k.m.street().props, [f.at(p, y0, o0 + 0.5), f.at(q, y1, o0 + 0.5), f.at(q, y1 + 0.95, o0 + 0.5), f.at(p, y0 + 0.95, o0 + 0.5)], { color: c, uvs: [[s, t], [w, t], [w, h], [s, h]] });
    }
    prop(k, f, 'bars', u + L / 2 - 0.35, v, 0.8, 1, D + 0.04, c);
    f.quad(openings(k), u - L / 2 + 0.4, v + 0.02, 0.85, 2, 0.03, OPEN(6));
  }
}

/** 屋上の設備。tileBuildings の roofTop に足す */
export function roofGear(k: Kit, f: Sides, w: number, d: number, H: number, r: R) {
  if (Math.min(w, d) < 5) return;
  const F = f.front;
  const v = H - 0.35;
  const u0 = (r() - 0.5) * (w - 4);
  const pickOne = r();
  if (pickOne < 0.4) for (let i = 0; i < 4; i++) {
    // 並んだ室外機
    const u = Math.max(-w / 2 + 1, Math.min(w / 2 - 1, u0 + (i - 1.5) * 1.1));
    F.box(k.m.metal, u, v, 0.95, 1.5, 0.75, 0xc9ccc8, -2.2, i % 2 === 0);
    prop(k, F, 'fan', u, v + 0.55, 0.8, 0.8, -1.44);
  } else if (pickOne < 0.65) {
    // 受電の箱
    F.box(k.m.metal, u0, v, 2.4, 2.1, 1.4, 0xd6d4c4, -3);
    for (const e of [-0.6, 0.6]) prop(k, F, 'vent', u0 + e, v + 1.2, 0.8, 0.6, -1.58);
  }
  if (r() < 0.25) for (const [q, len] of listOf(f, w, d)) {
    // 転落防止の柵
    const n = Math.max(1, Math.round(len / 2.2));
    for (let i = 0; i < n; i++) prop(k, q, 'bars', ((i + 0.5) / n - 0.5) * (len - 0.3), H + 0.12, (len - 0.3) / n, 0.95, -0.14, 0x9ea3a3);
  }
  if (r() < 0.3) {
    // 携帯電話の基地局
    const [x, y, z] = F.at(-u0 * 0.8, v, -1.2);
    k.b.pole(k.m.metal, x, y, z, 0.07, 4.2, 0xd2d5d4, 0.06, 6);
    for (let i = 0; i < 3; i++) k.b.box(k.m.metal, x + Math.cos(i * 2.1) * 0.35, y + 2.4, z + Math.sin(i * 2.1) * 0.35, 0.2, 1.7, 0.1, { rot: -i * 2.1 + Math.PI / 2, color: 0xe9ebea });
  }
  if (r() < 0.5) {
    const [x, y, z] = F.at(u0 * 0.5, v, -d * 0.6);
    k.b.pole(k.m.metal, x, y, z, 0.12, 1.4, 0xb5b8b6, 0.12, 6);
  }
}

export interface Flat {
  floors: number;
  color?: number;
  plain: boolean;
  /** 1階を店にする面（0 正面 … 3 左、なければ −1）と、その作り方 */
  open: number;
  shop: (f: Face, w: number, h: number) => void;
  /** 大通りに向いた面 */
  street: number;
  clear: (side: number, len: number) => (u: number) => boolean;
}

/** ベランダの並ぶ集合住宅。手すりと外壁を、棟ごとに変える */
export function apartment(k: Kit, x: number, z: number, w: number, d: number, rot: number, r: R, o: Flat, roof: (x: number, y: number, z: number, w: number, d: number, color: number) => void) {
  const y = k.h(x, z);
  const { floors } = o;
  const low = getQuality() === 'low';
  const fine = !low && !o.plain;
  const FH = 3;
  const H = floors * FH + 0.6;
  const color = o.color ?? pick(r, [0xd8cfbf, 0xb98f74, 0xe4e0d6, 0x9b7a66, 0xcfd0cb, 0xc9b79c, 0x8d8b86, 0xe9e6de]);
  const sub = pick(r, [0xe9e6de, 0xd9d5cb, 0x8a8078, dim(color, 0.72), dim(color, 1.1)]);
  const fin = pick(r, [SKIN.mosaic, SKIN.mosaic, SKIN.brick, SKIN.panel, SKIN.plaster]);
  const look: Look = { fin, color, style: 0, metal: pick(r, [0, 0, 1, 2]), stair: r(), accent: sub };
  const depth = 1.25;
  const [cx, cz] = [x - Math.sin(rot) * (depth / 2), z - Math.cos(rot) * (depth / 2)];
  const f = faces(k, cx, y, cz, w, d - depth, rot);
  const sides = listOf(f, w, d - depth);
  const h1 = FH;
  sides.forEach(([q, len], i) => {
    const v = i === o.open ? h1 : 0;
    skinQuad(k, q, 0, v, len, H - v, 0, fin, i ? color : sub, true);
    if (i === o.open) o.shop(q, len, h1);
  });
  roof(cx, y + H, cz, w, d - depth, color);
  const F = f.front;
  const units = Math.max(1, Math.round(w / 5.8));
  const uw = w / units;
  // 手すり：0 壁 1 曇りガラス 2 縦の棒 3 壁とガラスの組み合わせ。外に柱の見える棟もある
  const style = (r() * 4) | 0;
  const frame = r() < 0.4;
  const from = o.open === 0 ? 1 : 0;
  const out = depth - 0.09;
  for (let i = from; i < floors; i++) {
    const v = i * FH + (i ? 0.12 : 0.05);
    if (i) {
      F.box(k.m.solid, 0, i * FH - 0.08, w, 0.2, depth, dim(sub, 0.95));
      if (fine && r() < 0.6) grime(k, F, 'drip1', (r() - 0.5) * (w - 4), i * FH - 0.5, 4, 0.62, depth + 0.008);
    }
    for (let u = 0; u < units; u++) {
      const c = (u + 0.5) * uw - w / 2;
      const ww = Math.min(2.1, uw * 0.38);
      for (const e of [-1, 1]) windowOf(k, F, c + e * uw * 0.22, v, ww, 2.05, 0, look.metal, r);
      const gw = uw - (frame ? 0.5 : 0.04);
      if (style === 0 || o.plain) skinBox(k, F, c, v + 0.02, gw, 1.05, 0.09, out - 0.02, fin, color);
      else if (style === 3) {
        skinBox(k, F, c - gw / 4, v + 0.02, gw / 2, 1.05, 0.09, out - 0.02, fin, color);
        rail(k, F, c + gw / 4, v + 0.04, gw / 2, 1.0, out + 0.02, 'glass', low);
      } else rail(k, F, c, v + 0.04, gw, 1.0, out + 0.02, style === 1 ? 'glass' : 'bars', low);
      if (fine) {
        if (r() < 0.75) acUnit(k, F, c, v + 0.02, 0.1);
        if (r() < 0.34) prop(k, F, r() < 0.5 ? 'wash0' : 'wash1', c + (r() - 0.5) * uw * 0.4, v + 0.92, Math.min(2.4, uw * 0.45), 1.05, 0.75);
      }
    }
    for (let u = 1; u < units; u++) prop3(k, F, u * uw - w / 2, v, FH - 0.25, out - 0.05);
    for (const e of [-1, 1]) skinBox(k, F, e * (w / 2 - 0.07), v - 0.04, 0.14, FH - 0.12, depth - 0.1, 0, fin, color, false);
  }
  if (frame && floors > from + 1) for (let u = 0; u <= units; u++) skinBox(k, F, Math.max(-w / 2 + 0.22, Math.min(w / 2 - 0.22, u * uw - w / 2)), from * FH, 0.44, H - from * FH, 0.4, depth - 0.34, fin, color, false);
  F.box(k.m.solid, 0, H - 0.55, w, 0.2, depth, dim(sub, 0.95));
  // 裏は共用廊下
  for (let i = o.open === 2 ? 1 : 0; i < floors; i++) {
    const v = i * FH + 0.12;
    for (let u = 0; u < units; u++) f.back.quad(openings(k), (u + 0.5) * uw - w / 2, v, 2.2, 2.15, 0.03, OPEN(6));
    if (!i) continue;
    f.back.box(k.m.solid, 0, i * FH - 0.08, w, 0.18, 1.1, dim(sub, 0.95));
    skinBox(k, f.back, 0, v, w, 1.05, 0.08, 1.02, fin, color);
  }
  // 横の壁
  for (const i of [1, 3]) {
    const [q, len] = sides[i];
    if (i === o.street) facade(k, q, len, H, floors, { ...look, style: 0, stair: 1 }, r, i === o.open ? 1 : 0, o.plain);
    else if (i !== o.open) flank(k, q, len, H, floors, { ...look, stair: 0 }, r, o.plain, o.clear(i, len));
  }
}

/** ベランダの仕切り板 */
function prop3(k: Kit, F: Face, u: number, v: number, h: number, depth: number) {
  const [a, b, c, d] = propUv('split');
  for (const e of [-1, 1]) {
    const [p, q] = e > 0 ? [depth, 0.02] : [0.02, depth];
    k.b.poly(k.m.street().props, [F.at(u + e * 0.012, v, p), F.at(u + e * 0.012, v, q), F.at(u + e * 0.012, v + h, q), F.at(u + e * 0.012, v + h, p)], { uvs: [[a, b], [c, b], [c, d], [a, d]] });
  }
}

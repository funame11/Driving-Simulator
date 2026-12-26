import { BufferAttribute, BufferGeometry, Color, MeshDepthMaterial, RGBADepthPacking, type Material } from 'three';
import { mat } from '../world/materials';

/** 色の決め方。0 そのままの色、1 上着、2 ズボンやスカート、3 髪、4 傘 */
type Tint = 0 | 1 | 2 | 3 | 4;
/** 動く部分。0 胴、1 左足、2 右足、3 左腕、4 右腕、5 傘と、傘を持つ腕、6 傘のないときの腕 */
type Limb = 0 | 1 | 2 | 3 | 4 | 5 | 6;
/** 輪切り [x, y, z, 横の半径, 前後の半径] */
type Ring = [number, number, number, number, number];

const SKIN = 0xd9ab8b;
const SHOE = 0x2a2725;
const DARK = 0x23262a;

const HIP = 0.88;
const KNEE = 0.47;
const FOOT = 0.09;

/** 人の形を組み立てる。前は -z */
class Figure {
  private p: number[] = [];
  private n: number[] = [];
  private c: number[] = [];
  private g: number[] = [];
  private i: number[] = [];
  private col = new Color();
  constructor(private seg: number) {}

  private put(p: number[], n: number[], hex: number, tint: Tint, limb: Limb) {
    this.p.push(...p);
    const l = Math.hypot(n[0], n[1], n[2]) || 1;
    this.n.push(n[0] / l, n[1] / l, n[2] / l);
    this.col.set(hex);
    this.c.push(this.col.r, this.col.g, this.col.b);
    this.g.push(tint, limb);
    return this.p.length / 3 - 1;
  }

  /** 輪切りをつないだ、丸みのある筒。両端はふさぐ */
  loft(rings: Ring[], hex: number, tint: Tint, limb: Limb, seg = this.seg, shade?: (y: number, a: number) => number) {
    const rows = rings.map(([x, y, z, a, b], k) => {
      const [u, v] = [rings[Math.max(0, k - 1)], rings[Math.min(rings.length - 1, k + 1)]];
      const dy = v[1] - u[1] || 1e-3;
      const slope = -(v[3] - u[3]) / Math.abs(dy) * Math.sign(dy);
      return Array.from({ length: seg + 1 }, (_, q) => {
        const t = (q / seg) * Math.PI * 2;
        const [s, c] = [Math.sin(t), Math.cos(t)];
        return this.put([x + s * a, y, z + c * b], [s / a, (slope * 0.8) / Math.max(a, b), c / b], shade ? shade(y, t) : hex, tint, limb);
      });
    });
    const up = rings[rings.length - 1][1] > rings[0][1];
    for (let k = 1; k < rows.length; k++) for (let q = 0; q < seg; q++) {
      const [a, b, c, d] = [rows[k - 1][q], rows[k - 1][q + 1], rows[k][q + 1], rows[k][q]];
      if (up) this.i.push(a, b, c, a, c, d);
      else this.i.push(a, c, b, a, d, c);
    }
    for (const [k, s] of [[0, up ? -1 : 1], [rows.length - 1, up ? 1 : -1]] as const) {
      const [x, y, z, r] = rings[k];
      if (r < 0.012) continue;
      const m = this.put([x, y, z], [0, s, 0], shade ? shade(y, 0) : hex, tint, limb);
      for (let q = 0; q < seg; q++) if (s > 0) this.i.push(m, rows[k][q], rows[k][q + 1]);
      else this.i.push(m, rows[k][q + 1], rows[k][q]);
    }
  }

  /** 2点の間の棒 */
  rod(a: number[], b: number[], r: number, hex: number, tint: Tint, limb: Limb, seg = 5) {
    const d = [b[0] - a[0], b[1] - a[1], b[2] - a[2]];
    const l = Math.hypot(...d);
    const w = d.map((v) => v / l);
    const s = Math.abs(w[1]) > 0.9 ? [1, 0, 0] : [0, 1, 0];
    const u = norm(cross(s, w));
    const v = cross(w, u);
    const rows = [a, b].map((o) => Array.from({ length: seg + 1 }, (_, q) => {
      const t = (q / seg) * Math.PI * 2;
      const m = [0, 1, 2].map((k) => u[k] * Math.cos(t) + v[k] * Math.sin(t));
      return this.put([0, 1, 2].map((k) => o[k] + m[k] * r), m, hex, tint, limb);
    }));
    for (let q = 0; q < seg; q++) this.i.push(rows[0][q], rows[0][q + 1], rows[1][q + 1], rows[0][q], rows[1][q + 1], rows[1][q]);
  }

  /** 横向きの輪（自転車の車輪） */
  hoop(y: number, z: number, r: number, w: number, hex: number, seg: number) {
    const rows = [0, 1, 2, 3].map((k) => Array.from({ length: seg + 1 }, (_, q) => {
      const t = (q / seg) * Math.PI * 2;
      const a = (k * Math.PI) / 2;
      const m = [Math.sin(a), Math.cos(a) * Math.cos(t), Math.cos(a) * Math.sin(t)];
      return this.put([m[0] * w, y + Math.cos(t) * (r + Math.cos(a) * w), z + Math.sin(t) * (r + Math.cos(a) * w)], m, hex, 0, 0);
    }));
    for (let k = 0; k < 4; k++) for (let q = 0; q < seg; q++) {
      const [a, b, c, d] = [rows[k][q], rows[k][q + 1], rows[(k + 1) % 4][q + 1], rows[(k + 1) % 4][q]];
      this.i.push(a, b, c, a, c, d);
    }
  }

  build() {
    const g = new BufferGeometry();
    g.setAttribute('position', new BufferAttribute(new Float32Array(this.p), 3));
    g.setAttribute('normal', new BufferAttribute(new Float32Array(this.n), 3));
    g.setAttribute('tone', new BufferAttribute(new Float32Array(this.c), 3));
    g.setAttribute('part', new BufferAttribute(new Float32Array(this.g), 2));
    g.setIndex(this.i);
    return g;
  }
}

const cross = (a: number[], b: number[]) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const norm = (a: number[]) => { const l = Math.hypot(...a); return a.map((v) => v / l); };

export type Build = 'man' | 'woman' | 'bike';

/** 頭と髪 */
function head(f: Figure, long: boolean, far: boolean, y = 0, z = 0) {
  f.loft([[0, 1.36 + y, 0.012 + z, 0.052, 0.054], [0, 1.47 + y, 0.004 + z, 0.05, 0.052]], SKIN, 0, 0);
  const face: Ring[] = [[0, 1.425, -0.022, 0.03, 0.035], [0, 1.45, -0.015, 0.054, 0.066], [0, 1.5, -0.006, 0.069, 0.084], [0, 1.555, -0.002, 0.074, 0.09], [0, 1.6, 0.002, 0.068, 0.084]];
  f.loft(face.map(([a, b, c, d, e]) => [a, b + y, c + z, d, e]), SKIN, 0, 0);
  // 髪は、顔の前だけを開けてかぶせる
  const cap: Ring[] = long
    ? [[0, 1.3, 0.055, 0.07, 0.035], [0, 1.4, 0.05, 0.085, 0.052], [0, 1.5, 0.028, 0.088, 0.077], [0, 1.57, 0.014, 0.087, 0.092], [0, 1.63, 0.004, 0.072, 0.086], [0, 1.668, 0.004, 0.03, 0.04]]
    : [[0, 1.46, 0.05, 0.055, 0.04], [0, 1.5, 0.036, 0.077, 0.062], [0, 1.565, 0.018, 0.081, 0.084], [0, 1.615, 0.005, 0.075, 0.09], [0, 1.655, 0.004, 0.034, 0.045]];
  f.loft(cap.map(([a, b, c, d, e]) => [a, b + y, c + z, d, e]), 0xffffff, 3, 0);
  if (far) return;
  // 前髪と目もと
  f.loft([[0, 1.578 + y, -0.052 + z, 0.066, 0.043], [0, 1.625 + y, -0.03 + z, 0.066, 0.06]], 0xffffff, 3, 0);
  for (const s of [-1, 1]) f.loft([[s * 0.029, 1.533 + y, -0.083 + z, 0.011, 0.006], [s * 0.029, 1.543 + y, -0.083 + z, 0.011, 0.006]], 0x2a201c, 0, 0, 5);
}

/** 歩く人の足。ももとすねを、ひざの高さで分けて曲げる */
function legs(f: Figure, tint: Tint, bare: boolean, slim: number) {
  for (const s of [-1, 1] as const) {
    const l = (s < 0 ? 1 : 2) as Limb;
    const x = s * 0.082;
    f.loft([[x, HIP + 0.03, 0.005, 0.083 * slim, 0.098 * slim], [x, 0.72, 0, 0.076 * slim, 0.086 * slim], [x, KNEE + 0.04, -0.006, 0.057 * slim, 0.063 * slim], [x, KNEE - 0.04, 0, 0.054 * slim, 0.06 * slim], [x, 0.3, 0.012, 0.05 * slim, 0.058 * slim], [x, 0.075, 0.012, bare ? 0.034 : 0.052 * slim, bare ? 0.04 : 0.062 * slim]], bare ? 0x3a3436 : 0xffffff, bare ? 0 : tint, l);
    f.loft([[x, 0.002, -0.045, 0.043, 0.118], [x, 0.045, -0.04, 0.042, 0.112], [x, 0.085, 0.004, 0.034, 0.056]], SHOE, 0, l);
  }
}

function arm(f: Figure, s: 1 | -1, limb: Limb, w: number, hold: boolean) {
  const x = s * w;
  if (hold) {
    // ひじを曲げて、胸の前で持つ
    f.rod([x, 1.345, 0.01], [x + s * 0.02, 1.1, -0.03], 0.043, 0xffffff, 1, limb, 6);
    f.rod([x + s * 0.02, 1.12, -0.02], [x - s * 0.07, 1.17, -0.24], 0.035, 0xffffff, 1, limb, 6);
    f.loft([[x - s * 0.075, 1.13, -0.265, 0.02, 0.028], [x - s * 0.075, 1.17, -0.265, 0.034, 0.038], [x - s * 0.075, 1.21, -0.265, 0.02, 0.028]], SKIN, 0, limb, 6);
    return;
  }
  f.loft([[x, 1.395, 0.012, 0.03, 0.04], [x, 1.36, 0.012, 0.05, 0.056], [x + s * 0.018, 1.22, 0.014, 0.044, 0.05], [x + s * 0.026, 1.09, 0.012, 0.039, 0.044], [x + s * 0.026, 0.97, -0.02, 0.034, 0.038], [x + s * 0.02, 0.86, -0.055, 0.029, 0.032]], 0xffffff, 1, limb);
  f.loft([[x + s * 0.018, 0.87, -0.055, 0.022, 0.028], [x + s * 0.016, 0.82, -0.068, 0.026, 0.038], [x + s * 0.014, 0.765, -0.075, 0.014, 0.022]], SKIN, 0, limb);
}

function umbrella(f: Figure, x: number, far: boolean) {
  f.rod([x, 1.1, -0.26], [x * 0.7, 2.02, -0.12], 0.009, 0x9a9da0, 0, 5, 4);
  const [cx, cz] = [x * 0.7, -0.12];
  const n = far ? 8 : 8;
  f.loft([[cx, 1.74, cz, 0.52, 0.52], [cx, 1.86, cz, 0.42, 0.42], [cx, 1.95, cz, 0.24, 0.24], [cx, 1.99, cz, 0.01, 0.01]], 0xffffff, 4, 5, n);
}

/** 人（自転車に乗る人は、自転車ごと）の形 */
export function personShape(kind: Build, far = false): BufferGeometry {
  const f = new Figure(far ? 6 : 10);
  if (kind === 'bike') return bike(f, far);
  const lady = kind === 'woman';
  const w = lady ? 0.158 : 0.182;
  if (lady) {
    legs(f, 2, true, 0.86);
    // 上着と、ひざ下までのスカート
    f.loft([[0, 0.44, 0.005, 0.2, 0.17], [0, 0.62, 0.005, 0.18, 0.15], [0, 0.82, 0.008, 0.16, 0.125], [0, 0.99, 0.005, 0.132, 0.1]], 0xffffff, 2, 0);
    f.loft([[0, 0.86, 0.006, 0.166, 0.13], [0, 0.98, 0.005, 0.145, 0.112], [0, 1.08, 0.004, 0.137, 0.104], [0, 1.22, -0.002, 0.153, 0.12], [0, 1.33, 0.004, 0.162, 0.1], [0, 1.385, 0.008, 0.12, 0.078], [0, 1.42, 0.01, 0.06, 0.058]], 0xffffff, 1, 0);
  } else {
    legs(f, 2, false, 1);
    f.loft([[0, 0.8, 0.004, 0.176, 0.13], [0, 0.95, 0.004, 0.172, 0.126], [0, 1.08, 0.002, 0.165, 0.12], [0, 1.24, -0.002, 0.182, 0.13], [0, 1.35, 0.006, 0.188, 0.105], [0, 1.4, 0.01, 0.135, 0.08], [0, 1.435, 0.01, 0.062, 0.06]], 0xffffff, 1, 0);
    // えりもとのシャツ
    if (!far) f.loft([[0, 1.24, -0.118, 0.012, 0.014], [0, 1.39, -0.072, 0.036, 0.016]], 0xe8e8e4, 0, 0, 6);
  }
  head(f, lady, far);
  arm(f, -1, 3, w, false);
  arm(f, 1, 6, w, false);
  arm(f, 1, 5, w, true);
  umbrella(f, w - 0.06, far);
  if (lady) {
    // 肩にかけたかばん
    f.loft([[-0.235, 0.78, 0.03, 0.045, 0.15], [-0.235, 0.98, 0.03, 0.04, 0.135]], 0x4d3f35, 0, 0, 6);
    if (!far) for (const z of [-0.06, 0.1]) f.rod([-0.225, 0.97, z], [-0.17, 1.375, 0.01], 0.009, 0x4d3f35, 0, 0, 4);
  } else f.loft([[0, 0.98, 0.17, 0.125, 0.06], [0, 1.1, 0.18, 0.145, 0.075], [0, 1.3, 0.165, 0.135, 0.062], [0, 1.37, 0.14, 0.08, 0.035]], DARK, 0, 0);
  return f.build();
}

/** 自転車の寸法。車輪の半径、前後の車輪の位置、ペダルの軸、サドル */
const WHEEL = 0.33;
export const CRANK = [0.29, 0.02] as const;
export const SEAT = [0.9, 0.2] as const;

function bike(f: Figure, far: boolean) {
  const [zf, zr] = [-0.58, 0.52];
  const FRAME = 0x8d9296;
  for (const z of [zf, zr]) {
    f.hoop(WHEEL, z, WHEEL - 0.02, 0.02, 0x202224, far ? 10 : 20);
    if (!far) for (let q = 0; q < 6; q++) {
      const t = (q / 6) * Math.PI;
      const [a, b] = [Math.cos(t) * 0.3, Math.sin(t) * 0.3];
      f.rod([0, WHEEL + a, z + b], [0, WHEEL - a, z - b], 0.003, 0xb8bcbe, 0, 0, 3);
    }
  }
  const bar = (a: number[], b: number[], r = 0.016, c = FRAME) => f.rod(a, b, r, c, 0, 0, far ? 3 : 6);
  // 前かごのついた、またぎやすい形
  bar([0, 0.82, -0.4], [0, CRANK[0], CRANK[1]], 0.02);
  bar([0, CRANK[0], CRANK[1]], [0, SEAT[0] - 0.05, SEAT[1]]);
  bar([0, CRANK[0], CRANK[1]], [0, WHEEL, zr], 0.012);
  bar([0, 0.62, 0.12], [0, WHEEL, zr], 0.012);
  bar([0, 1.02, -0.35], [0, 0.66, -0.46], 0.017);
  for (const s of [-1, 1]) bar([s * 0.045, 0.66, -0.46], [s * 0.045, WHEEL, zf], 0.01);
  bar([-0.25, 1.05, -0.24], [0.25, 1.05, -0.24], 0.012);
  for (const s of [-1, 1]) bar([s * 0.25, 1.05, -0.24], [s * 0.04, 1.03, -0.36], 0.012);
  f.loft([[0, SEAT[0] - 0.05, SEAT[1], 0.07, 0.11], [0, SEAT[0], SEAT[1], 0.085, 0.13]], DARK, 0, 0, 7);
  f.loft([[0, 0.72, -0.62, 0.13, 0.1], [0, 0.94, -0.64, 0.17, 0.135]], 0x9ea3a4, 0, 0, 4);
  // 泥よけと荷台
  bar([0, 0.71, 0.42], [0, 0.7, 0.74], 0.03);
  bar([0, 0.03, 0.42], [0.1, 0.3, 0.44], 0.008);
  // 乗る人。足は、ペダルに合わせて動かす
  for (const s of [-1, 1] as const) {
    const l = (s < 0 ? 1 : 2) as Limb;
    const x = s * 0.085;
    f.loft([[x, HIP + 0.02, 0, 0.082, 0.09], [x, 0.7, 0, 0.072, 0.08], [x, KNEE + 0.03, 0, 0.056, 0.062], [x, KNEE - 0.03, 0, 0.053, 0.06], [x, 0.28, 0.008, 0.049, 0.056], [x, 0.08, 0.01, 0.043, 0.05]], 0xffffff, 2, l);
    f.loft([[x, 0.005, -0.04, 0.042, 0.11], [x, 0.05, -0.035, 0.04, 0.1], [x, 0.09, 0.004, 0.034, 0.055]], SHOE, 0, l);
  }
  const [dy, dz] = [0.04, 0.03];
  f.loft([[0, 0.86, SEAT[1], 0.165, 0.13], [0, 1.0, SEAT[1] - 0.015, 0.16, 0.125], [0, 1.2, 0.13, 0.172, 0.125], [0, 1.36, 0.085, 0.182, 0.105], [0, 1.43, 0.065, 0.12, 0.08], [0, 1.47, 0.055, 0.06, 0.058]], 0xffffff, 1, 0);
  head(f, false, far, dy, dz);
  for (const s of [-1, 1]) {
    f.rod([s * 0.19, 1.38, 0.08], [s * 0.25, 1.17, -0.04], 0.043, 0xffffff, 1, 0, 6);
    f.rod([s * 0.25, 1.18, -0.03], [s * 0.235, 1.08, -0.23], 0.034, 0xffffff, 1, 0, 6);
    f.loft([[s * 0.235, 1.03, -0.24, 0.024, 0.03], [s * 0.235, 1.08, -0.245, 0.032, 0.036]], SKIN, 0, 0, 6);
  }
  return f.build();
}

/** 雨の日は 1。傘をさす */
export const RAIN = { value: 0 };

const HEAD = `
attribute vec3 tone;
attribute vec2 part;
attribute vec3 gait;
uniform float rain;
vec2 turn(vec2 v, float a) { float s = sin(a), c = cos(a); return vec2(v.x * c - v.y * s, v.x * s + v.y * c); }
`;
/** 手足の曲げ。q は (y, z)、m は法線の (y, z) */
const MOVE = (bike: boolean) => `
  vec2 mq = position.yz; vec2 mn = NORMAL.yz; float limb = part.y;
  if (limb > 0.5 && limb < 2.5) {
    float ph = gait.x + (limb > 1.5 ? 3.14159 : 0.0);
    float thigh, knee;
    vec2 hip = vec2(${HIP.toFixed(3)}, 0.0), joint = vec2(${KNEE.toFixed(3)}, 0.0);
    ${bike ? `
    vec2 seat = vec2(${(SEAT[0] + 0.02).toFixed(3)}, ${SEAT[1].toFixed(3)});
    vec2 foot = vec2(${(CRANK[0] + FOOT).toFixed(3)}, ${CRANK[1].toFixed(3)}) + 0.165 * vec2(cos(ph), -sin(ph)) - seat;
    float a = ${(HIP - KNEE).toFixed(3)}, b = ${(KNEE - FOOT).toFixed(3)}, l = min(length(foot), a + b - 0.002);
    float aim = atan(-foot.y, -foot.x);
    thigh = aim + acos(clamp((a * a + l * l - b * b) / (2.0 * a * l), -1.0, 1.0));
    knee = -(3.14159 - acos(clamp((a * a + b * b - l * l) / (2.0 * a * b), -1.0, 1.0)));` : `
    vec2 seat = hip;
    thigh = gait.y * (0.42 * sin(ph) + 0.05);
    knee = -gait.y * (0.1 + 0.8 * max(0.0, cos(ph + 0.45)));`}
    // ひざより下は、ひざで曲げてから、もものつけ根で回す
    if (position.y < joint.x) { mq = joint + turn(mq - joint, knee); mn = turn(mn, knee); }
    mq = seat + turn(mq - hip, thigh); mn = turn(mn, thigh);
  } else if (limb > 2.5 && limb < 4.5 || limb > 5.5) {
    float swing = -gait.y * 0.42 * sin(gait.x + (limb > 3.5 ? 3.14159 : 0.0));
    vec2 sh = vec2(1.36, 0.01);
    mq = sh + turn(mq - sh, swing); mn = turn(mn, swing);
  }
  float bob = ${bike ? '0.0' : 'gait.y * 0.018 * abs(cos(gait.x)) - gait.y * 0.018'};
  bool hide = limb > 5.5 ? rain > 0.5 : limb > 4.5 && rain < 0.5;`;

/** 1人ずつ色と動きを変えられる材質 */
export function personMaterial(bike: boolean): Material {
  const m = mat({ color: 0xffffff, rough: 0.86, env: 0.8 });
  m.onBeforeCompile = (sh) => {
    sh.uniforms.rain = RAIN;
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', `#include <common>\n${HEAD}\nattribute vec3 top;\nattribute vec3 low;\nattribute vec3 hair;\nvarying vec3 vTone;`)
      .replace('#include <beginnormal_vertex>', `${MOVE(bike).replace('NORMAL', 'normal')}
        vec3 objectNormal = vec3(normal.x, mn);
        float tint = part.x;
        vTone = tint < 0.5 ? tone : tint < 1.5 ? top : tint < 2.5 ? low : tint < 3.5 ? hair : gait.z < 0.5 ? vec3(0.72, 0.76, 0.78) : low * 0.6 + top * 0.25;`)
      .replace('#include <begin_vertex>', 'vec3 transformed = hide ? vec3(0.0) : vec3(position.x, mq.x + bob, mq.y);');
    sh.fragmentShader = sh.fragmentShader.replace('#include <common>', '#include <common>\nvarying vec3 vTone;').replace('#include <color_fragment>', '#include <color_fragment>\ndiffuseColor.rgb *= vTone;');
  };
  m.customProgramCacheKey = () => `person${bike}`;
  return m;
}

/** 影の形も、手足に合わせて動かす */
export function personDepth(bike: boolean): Material {
  const m = new MeshDepthMaterial({ depthPacking: RGBADepthPacking });
  m.onBeforeCompile = (sh) => {
    sh.uniforms.rain = RAIN;
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', `#include <common>\n${HEAD}`)
      .replace('#include <begin_vertex>', `${MOVE(bike).replace('NORMAL', 'vec3(0.0, 1.0, 0.0)')}\nvec3 transformed = hide ? vec3(0.0) : vec3(position.x, mq.x + bob, mq.y);`);
  };
  m.customProgramCacheKey = () => `personDepth${bike}`;
  return m;
}

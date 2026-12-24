import { BufferGeometry, CylinderGeometry, ExtrudeGeometry, Matrix4, MeshBasicMaterial, Shape, TorusGeometry, Vector2, Vector3 } from 'three';
import { mergeGeometries, toCreasedNormals } from 'three/addons/utils/BufferGeometryUtils.js';
import type { CarSpec } from '../physics/specs';
import { Builder, type P3 } from '../world/builder';

// 形を作るときだけ使う目印の材質
const PAINT = new MeshBasicMaterial();
const GLASS = new MeshBasicMaterial();
const TRIM = new MeshBasicMaterial();
const HEAD = new MeshBasicMaterial();
const TAIL = new MeshBasicMaterial();
const LEFT = new MeshBasicMaterial();
const RIGHT = new MeshBasicMaterial();
const BACK = new MeshBasicMaterial();

export interface CarShape {
  paint: BufferGeometry;
  glass: BufferGeometry;
  trim: BufferGeometry;
  head: BufferGeometry;
  tail: BufferGeometry;
  blinkL: BufferGeometry;
  blinkR: BufferGeometry;
  reverse: BufferGeometry;
  wheel: BufferGeometry;
}

/** 車体の寸法を、車の座標系（前が -z）で扱うための道具 */
export class BodyFrame {
  readonly z0: number;
  readonly hw: number;
  readonly L: number;
  constructor(readonly spec: CarSpec) {
    this.z0 = -spec.frontOverhang - spec.wheelbase / 2;
    this.hw = spec.width / 2;
    this.L = spec.length;
  }
  /** 前端からの距離 → z */
  z(s: number) {
    return this.z0 + s;
  }
  /** 上から見た丸み（前後の端で細くなる） */
  plan(s: number) {
    const cab = this.spec.body.style === 'truck';
    const f = Math.max(0, (0.6 - s) / 0.6);
    const r = Math.max(0, (s - this.L + 0.5) / 0.5);
    return 1 - (cab ? 0.05 : 0.13) * f * f - (cab ? 0 : 0.08) * r * r;
  }
  /** 窓より上の半幅。高さ y での値 */
  cabinHalf(y: number) {
    const b = this.spec.body;
    const t = (y - Math.min(b.cowlH, b.rearBaseH)) / (this.spec.height - Math.min(b.cowlH, b.rearBaseH));
    return this.hw - 0.045 - b.tumble * Math.max(0, Math.min(1, t)) ** 1.25;
  }
  /** 屋根の高さ（中央が少し高い） */
  get roof() {
    return this.spec.height - 0.015;
  }
}

/** 横から見た車体下半分の輪郭。to を渡すと、前端からその位置までで切る */
function lowerProfile(f: BodyFrame, to?: number): Shape {
  const { spec, L } = f;
  const b = spec.body;
  const c = spec.clearance + 0.03;
  const R = spec.tireRadius;
  const arch = R + 0.065;
  const s = new Shape();
  const fa = spec.frontOverhang;
  const ra = fa + spec.wheelbase;
  const end = to ?? (b.style === 'truck' ? b.rearBaseS + 0.04 : L);
  s.moveTo(0.1, c + 0.02);
  s.quadraticCurveTo(0.0, c + 0.05, 0.0, 0.42);
  s.lineTo(0.03, b.noseH - 0.16);
  s.quadraticCurveTo(0.06, b.noseH - 0.02, 0.24, b.noseH + 0.01);
  if (b.style === 'truck') s.lineTo(Math.min(b.cowlS, 0.1), b.cowlH);
  else s.quadraticCurveTo(b.cowlS * 0.62, b.noseH + (b.cowlH - b.noseH) * 0.85, b.cowlS, b.cowlH);
  if (to === undefined || to > b.cowlS + 0.01) {
    s.lineTo(Math.min(end, b.rearBaseS), b.rearBaseH);
    if (b.style === 'truck') s.lineTo(end, b.rearBaseH);
    else {
      s.quadraticCurveTo((b.rearBaseS + L) / 2 + 0.05, b.rearBaseH - 0.005, L - 0.06, b.tailH - 0.02);
      s.quadraticCurveTo(L - 0.01, b.tailH - 0.1, L - 0.03, 0.62);
      s.lineTo(L, 0.5);
      s.quadraticCurveTo(L, c + 0.08, L - 0.12, c + 0.06);
    }
  }
  s.lineTo(end - (to === undefined && b.style !== 'truck' ? 0.12 : 0), c);
  const cut = (axle: number) => {
    const dx = Math.sqrt(Math.max(0, arch * arch - (R - c) ** 2));
    if (axle + dx > end) return;
    s.lineTo(axle + dx, c);
    const a0 = Math.atan2(c - R, dx);
    s.absarc(axle, R, arch, a0, Math.PI - a0, false);
    s.lineTo(axle - dx, c);
  };
  if (b.style !== 'truck') cut(ra);
  cut(fa);
  s.closePath();
  return s;
}

const toCar = new Matrix4();
/** 輪郭（s, 高さ）を車幅方向に押し出し、車の座標へ移す */
function extrude(shape: Shape, f: BodyFrame, width: number, bevel: number, seg = 3): BufferGeometry {
  const g = new ExtrudeGeometry(shape, { depth: width - bevel * 2, bevelEnabled: true, bevelThickness: bevel, bevelSize: bevel * 0.8, bevelOffset: -bevel * 0.8, bevelSegments: seg, curveSegments: 9 });
  g.translate(0, 0, -(width - bevel * 2) / 2);
  // (X, Y, Z) → (-Z, Y, X)
  toCar.set(0, 0, -1, 0, 0, 1, 0, 0, 1, 0, 0, f.z0, 0, 0, 0, 1);
  g.applyMatrix4(toCar);
  g.deleteAttribute('uv');
  return g;
}

function warp(g: BufferGeometry, fn: (p: Vector3) => void, crease = 0.6) {
  const a = g.getAttribute('position');
  const p = new Vector3();
  for (let i = 0; i < a.count; i++) {
    p.fromBufferAttribute(a, i);
    fn(p);
    a.setXYZ(i, p.x, p.y, p.z);
  }
  return toCreasedNormals(g, crease);
}

/** ボンネットやフェンダーなど、車体下半分 */
export function lowerBody(f: BodyFrame, to?: number) {
  const { spec } = f;
  return warp(extrude(lowerProfile(f, to), f, spec.width, 0.085), (p) => {
    const s = p.z - f.z0;
    const tuck = p.y < 0.4 ? 1 - (0.4 - p.y) * 0.12 : 1;
    // 窓の下からボンネットへ向けて、上の面を少しだけ中高にする
    p.x *= f.plan(s) * tuck;
  });
}

const I = new Matrix4();

export function buildCarShape(spec: CarSpec): CarShape {
  const f = new BodyFrame(spec);
  const b = spec.body;
  const B = new Builder(1e6);
  const { hw, L } = f;
  const truck = b.style === 'truck';
  B.geo(PAINT, lowerBody(f), I);

  // ---- 窓まわり ----
  const roofY = f.roof;
  const cab = new Shape();
  cab.moveTo(b.cowlS, b.cowlH - 0.05);
  cab.lineTo(b.rearBaseS, b.rearBaseH - 0.05);
  cab.lineTo(b.roofRearS, roofY - 0.05);
  cab.lineTo(b.roofFrontS, roofY - 0.05);
  const taper = (p: Vector3) => {
    p.x *= f.cabinHalf(p.y) / f.hw;
  };
  B.geo(GLASS, warp(extrude(cab, f, spec.width, 0.05, 2), taper), I);
  const top = new Shape();
  const e = 0.09;
  top.moveTo(b.roofFrontS - 0.05, roofY - 0.075);
  top.lineTo(b.roofRearS + (truck ? 0.02 : 0.07), roofY - 0.075);
  top.quadraticCurveTo(b.roofRearS, roofY - 0.012, b.roofRearS - e * 2.4, roofY);
  top.quadraticCurveTo((b.roofFrontS + b.roofRearS) / 2, roofY + 0.03, b.roofFrontS + e * 2.4, roofY - 0.004);
  top.quadraticCurveTo(b.roofFrontS, roofY - 0.02, b.roofFrontS - 0.05, roofY - 0.075);
  B.geo(PAINT, warp(extrude(top, f, spec.width + 0.03, 0.05, 2), taper), I);

  const side = (s: number, y: number, d: number, out = 0.008): P3 => [d * (f.cabinHalf(y) + out), y, f.z(s)];
  const quad = (m: MeshBasicMaterial, d: number, p: [number, number][], color?: number, out?: number) => {
    const v = p.map(([s, y]) => side(s, y, d, out));
    B.poly(m, d > 0 ? v : v.reverse(), { color });
  };
  const beltAt = (s: number) => b.cowlH + ((b.rearBaseH - b.cowlH) * (s - b.cowlS)) / (b.rearBaseS - b.cowlS);
  const slopeF = (y: number) => b.cowlS + ((b.roofFrontS - b.cowlS) * (y - b.cowlH)) / (roofY - b.cowlH);
  const slopeR = (y: number) => b.rearBaseS + ((b.roofRearS - b.rearBaseS) * (y - b.rearBaseH)) / (roofY - b.rearBaseH);
  const yT = roofY - 0.05;
  const cabin = b.rearBaseS - b.cowlS;
  const doors = b.style === 'coupe' || truck ? 1 : 2;
  const pillarB = b.eyeS + (truck ? 0.45 : doors === 1 ? 0.42 : 0.2);
  const pillarC = Math.min(b.rearBaseS - 0.4, pillarB + (b.style === 'van' || b.style === 'box' ? 1.05 : 0.85));
  for (const d of [-1, 1]) {
    // A・B・C ピラー（s は後ろへ向かって増える）
    const strip = (s0: number, s1: number, t0: number, t1: number) => quad(PAINT, d, [[s1, beltAt(s1) - 0.02], [s0, beltAt(s0) - 0.02], [t0, yT], [t1, yT]]);
    strip(slopeF(b.cowlH) - 0.01, slopeF(b.cowlH) + 0.1, slopeF(yT) - 0.01, slopeF(yT) + 0.07);
    const w = b.style === 'sedan' || b.style === 'coupe' ? 0.34 : 0.17;
    if (!truck) strip(slopeR(b.rearBaseH) - w, slopeR(b.rearBaseH) + 0.01, slopeR(yT) - w * 0.7, slopeR(yT) + 0.01);
    else strip(b.rearBaseS - 0.2, b.rearBaseS + 0.01, b.roofRearS - 0.18, b.roofRearS + 0.01);
    // 窓枠
    const dark = (s0: number, s1: number) => quad(TRIM, d, [[s1, beltAt(s1)], [s0, beltAt(s0)], [s0, yT], [s1, yT]], 0x17191b, 0.007);
    if (doors === 2) {
      dark(pillarB - 0.05, pillarB + 0.05);
      if (cabin > 2.4) dark(pillarC - 0.04, pillarC + 0.04);
    }
    // 前後の窓の縁
    const edge = (sl: (y: number) => number, y0: number, back: number) => {
      const p = (y: number, inset: number): P3 => [d * (f.cabinHalf(y) - inset), y, f.z(sl(y)) + back];
      const v = [p(y0, 0.07), p(y0, -0.012), p(yT, -0.012), p(yT, 0.06)];
      B.poly(PAINT, (d > 0) === (back < 0) ? v.reverse() : v);
    };
    edge(slopeF, b.cowlH - 0.02, -0.012);
    edge(slopeR, b.rearBaseH - 0.02, 0.012);

    // ドアの合わせ目と取っ手
    const x = d * (hw + 0.002);
    const line = (s: number, y0: number, y1: number, w2 = 0.012) => {
      const v: P3[] = [[x * f.plan(s), y0, f.z(s + w2)], [x * f.plan(s), y0, f.z(s)], [x * f.plan(s), y1, f.z(s)], [x * f.plan(s), y1, f.z(s + w2)]];
      B.poly(TRIM, d > 0 ? v : v.reverse(), { color: 0x1b1d1f });
    };
    const sill = spec.clearance + 0.12;
    const hinge = Math.max(b.cowlS + 0.12, spec.frontOverhang + spec.tireRadius + 0.13);
    line(hinge, sill, b.cowlH - 0.05);
    line(pillarB, sill, beltAt(pillarB) - 0.05);
    if (doors === 2) line(Math.min(pillarC + 0.1, spec.frontOverhang + spec.wheelbase - spec.tireRadius + 0.05), 0.62, beltAt(pillarC) - 0.05);
    for (const s of doors === 2 ? [pillarB - 0.24, pillarC - 0.12] : [pillarB - 0.24]) B.box(TRIM, x, beltAt(s) - 0.16, f.z(s), 0.025, 0.025, 0.16, { color: 0x3a3d40 });

    // ドアミラー
    const ms = truck ? 0.2 : b.cowlS + (b.style === 'box' || b.style === 'van' ? 0.26 : 0.42);
    const my = truck ? 1.38 : b.cowlH + 0.02;
    const mo = truck ? 0.2 : 0.11;
    B.box(TRIM, d * (hw + mo * 0.4), my + 0.02, f.z(ms), mo, 0.03, 0.05, { color: 0x202326, bottom: true });
    B.box(truck ? TRIM : PAINT, d * (hw + mo), my, f.z(ms), truck ? 0.17 : 0.2, truck ? 0.34 : 0.14, 0.09, { color: truck ? 0x202326 : undefined, bottom: true });

    // ---- 灯火 ----
    const tall = b.style === 'box' || b.style === 'van' || b.style === 'suv';
    const hx = hw * f.plan(0.1) - 0.22;
    const hy = truck ? 0.72 : b.noseH - 0.21;
    B.box(TRIM, d * hx, hy - 0.02, f.z(0.13), 0.42, 0.18, 0.26, { color: 0x1c1f22, bottom: true });
    B.box(HEAD, d * (hx - 0.03), hy, f.z(0.123), 0.3, 0.13, 0.26, { bottom: true });
    const blink = d < 0 ? LEFT : RIGHT;
    B.box(blink, d * (hx + 0.155), hy, f.z(0.125), 0.07, 0.12, 0.26, { bottom: true });
    if (truck) {
      B.box(TAIL, d * 0.62, 0.52, f.z(L - 0.02), 0.2, 0.12, 0.05, { bottom: true });
      B.box(blink, d * 0.78, 0.52, f.z(L - 0.02), 0.1, 0.12, 0.05, { bottom: true });
      B.box(BACK, d * 0.46, 0.52, f.z(L - 0.02), 0.09, 0.12, 0.05, { bottom: true });
    } else {
      const tx = hw * f.plan(L - 0.05) - (tall ? 0.1 : 0.2);
      const ty = b.tailH - (tall ? 0.42 : 0.27);
      B.box(TAIL, d * tx, ty, f.z(L - 0.12), tall ? 0.16 : 0.34, tall ? 0.3 : 0.14, 0.22, { bottom: true });
      B.box(blink, d * (tall ? tx : tx - 0.02), ty - (tall ? 0.1 : 0.055), f.z(L - 0.115), tall ? 0.16 : 0.28, tall ? 0.09 : 0.05, 0.22, { bottom: true });
      B.box(BACK, d * (tx - (tall ? 0.13 : 0.23)), ty, f.z(L - 0.125), 0.1, 0.09, 0.22, { bottom: true });
    }
    // サイドの方向指示灯
    B.box(blink, d * (hw + (truck ? 0 : 0.21)), my + 0.05, f.z(ms - 0.02), 0.02, 0.03, 0.08);
  }

  // ---- 前後の部品 ----
  const gy = truck ? 0.5 : 0.36;
  B.box(TRIM, 0, gy, f.z(0.13), hw * 1.15, truck ? 0.14 : 0.16, 0.262, { color: 0x15181a });
  B.box(TRIM, 0, spec.clearance + 0.03, f.z(0.16), hw * 1.7, 0.08, 0.28, { color: 0x26292c });
  B.box(TRIM, 0, truck ? 0.36 : 0.41, f.z(0.13), 0.33, 0.165, 0.275, { color: 0xe8e8e2 });
  B.box(TRIM, 0, truck ? 0.4 : b.style === 'sedan' || b.style === 'coupe' ? 0.62 : 0.68, f.z(L - 0.13), 0.33, 0.165, 0.262, { color: 0xe8e8e2 });
  if (!truck) B.box(TRIM, 0, spec.clearance + 0.05, f.z(L - 0.17), hw * 1.6, 0.1, 0.3, { color: 0x26292c });
  // 床下
  B.box(TRIM, 0, spec.clearance + 0.02, f.z(L / 2), spec.width * 0.72, 0.16, L - 0.7, { color: 0x101214, bottom: true });
  if (truck) {
    const s0 = b.rearBaseS + 0.1;
    const len = L - s0 - 0.02;
    B.box(TRIM, 0, 0.72, f.z(s0 + len / 2), spec.width - 0.04, 0.08, len, { color: 0x6f5a45, bottom: true });
    for (const d of [-1, 1]) B.box(PAINT, d * (hw - 0.03), 0.72, f.z(s0 + len / 2), 0.05, 0.46, len, { bottom: true });
    B.box(PAINT, 0, 0.72, f.z(L - 0.045), spec.width - 0.04, 0.46, 0.05, { bottom: true });
    B.box(TRIM, 0, 0.72, f.z(s0 + 0.03), spec.width - 0.1, 0.95, 0.05, { color: 0x3b4146 });
    for (const d of [-1, 1]) B.box(TRIM, d * 0.38, 0.5, f.z(s0 + len / 2), 0.09, 0.22, len, { color: 0x1a1c1e, bottom: true });
    for (const d of [-1, 1]) B.box(TRIM, d * (hw - 0.12), 0.45, f.z(2.5), 0.2, 0.22, 0.8, { color: 0x33373a, bottom: true });
  }

  return {
    paint: B.take(PAINT), glass: B.take(GLASS), trim: B.take(TRIM), head: B.take(HEAD), tail: B.take(TAIL),
    blinkL: B.take(LEFT), blinkR: B.take(RIGHT), reverse: B.take(BACK), wheel: wheelShape(spec),
  };
}

/** 車輪（中心が原点、回転軸は x）。+x 側が外 */
export function wheelShape(spec: CarSpec, lite = false): BufferGeometry {
  const B = new Builder(1e6);
  const R = spec.tireRadius;
  const w = spec.tireWidth;
  const r = R - (spec.id === 'sports' ? 0.085 : 0.1);
  const M = new Matrix4();
  const rot = new Matrix4().makeRotationZ(Math.PI / 2);
  if (lite) {
    B.geo(TRIM, new CylinderGeometry(R, R, w, 14).applyMatrix4(rot), I, 0x191b1d);
    B.geo(TRIM, new CylinderGeometry(r, r, w * 1.04, 10).applyMatrix4(rot), I, 0x8b8f92);
    return B.take(TRIM);
  }
  const tire = new TorusGeometry(R - w * 0.32, w * 0.32, 7, 26).rotateY(Math.PI / 2).scale(1.45, 1, 1);
  B.geo(TRIM, tire, I, 0x191b1d);
  B.geo(TRIM, new CylinderGeometry(R - 0.012, R - 0.012, w * 0.72, 26, 1, true).applyMatrix4(rot), I, 0x191b1d);
  B.geo(TRIM, new CylinderGeometry(r, r, w * 0.78, 20).applyMatrix4(rot), I, 0x2a2d30);
  const steel = spec.body.style === 'truck';
  if (steel) B.geo(TRIM, new CylinderGeometry(r * 0.8, r * 0.95, w * 0.84, 18).applyMatrix4(rot), I, 0xb9bcbc);
  else for (let i = 0; i < 5; i++) {
    M.makeRotationX((i / 5) * Math.PI * 2);
    const spoke = new Shape([new Vector2(-0.045, 0), new Vector2(0.045, 0), new Vector2(0.03, r * 0.98), new Vector2(-0.03, r * 0.98)]);
    const g = new ExtrudeGeometry(spoke, { depth: 0.02, bevelEnabled: false }).rotateY(Math.PI / 2).translate(w * 0.39, 0, 0);
    B.geo(TRIM, g, M, 0xb4b8bb);
  }
  B.geo(TRIM, new CylinderGeometry(0.05, 0.05, w * 0.86, 10).applyMatrix4(rot), I, 0x9a9ea1);
  // リムの縁
  B.geo(TRIM, new TorusGeometry(r, 0.012, 5, 22).rotateY(Math.PI / 2).translate(w * 0.4, 0, 0), I, 0xa9adb0);
  return B.take(TRIM);
}

const shapes = new Map<string, CarShape>();
export function carShape(spec: CarSpec): CarShape {
  let s = shapes.get(spec.id);
  if (!s) shapes.set(spec.id, (s = buildCarShape(spec)));
  return s;
}

/** 動かない車・他の車に使う、車輪と灯火まで含めた「塗装以外」の形 */
const statics = new Map<string, BufferGeometry>();
export function staticTrim(spec: CarSpec): BufferGeometry {
  let g = statics.get(spec.id);
  if (g) return g;
  const s = carShape(spec);
  const tint = (src: BufferGeometry, c: [number, number, number]) => {
    const o = src.clone();
    const a = o.getAttribute('color');
    for (let i = 0; i < a.count; i++) a.setXYZ(i, ...c);
    return o;
  };
  const parts = [s.trim.clone(), tint(s.glass, [0.018, 0.026, 0.032]), tint(s.head, [0.8, 0.82, 0.85]), tint(s.tail, [0.28, 0.01, 0.01]), tint(s.blinkL, [0.45, 0.16, 0.02]), tint(s.blinkR, [0.45, 0.16, 0.02]), tint(s.reverse, [0.55, 0.56, 0.58])];
  const wheel = wheelShape(spec, true);
  for (const [x, z, front] of [[-1, -1, 1], [1, -1, 1], [-1, 1, 0], [1, 1, 0]]) {
    const t = (front ? spec.trackF : spec.trackR) / 2;
    const w = wheel.clone();
    if (x < 0) w.rotateY(Math.PI);
    parts.push(w.translate(x * t, spec.tireRadius, (z * spec.wheelbase) / 2));
  }
  g = mergeGeometries(parts)!;
  statics.set(spec.id, g);
  return g;
}


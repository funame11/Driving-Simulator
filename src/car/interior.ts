import {
  BoxGeometry, BufferGeometry, CanvasTexture, CylinderGeometry, DoubleSide, Euler, ExtrudeGeometry, Float32BufferAttribute, Group, Matrix4, Mesh, MeshBasicMaterial, PlaneGeometry, Quaternion, Shape,
  SRGBColorSpace, TorusGeometry, Vector3, type Material, type MeshStandardMaterial, type Object3D, type Texture,
} from 'three';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import { mergeGeometries, toCreasedNormals } from 'three/addons/utils/BufferGeometryUtils.js';
import type { CarSpec } from '../physics/specs';
import { Builder, type P3 } from '../world/builder';
import { photo } from '../assets';
import { canvasTexture, getQuality, HAND, mat, rng } from '../world/materials';
import { ATLAS, SWATCH } from './skin';
import { Cluster } from './cluster';
import { LAYER } from './layers';
import { BodyFrame, bonnet } from './shape';

const I = new Matrix4();
const DARK = 0x24272a;
const LIGHT = 0xb3afa6;
const SEAT = 0x6d7074;
const DOOR = 0x3c4043;
const SILVER = 0xb4b9bc;
const BLACK = 0x0d0e0f;

export interface MirrorSlot {
  /** ミラーの位置（車の座標） */
  pos: Vector3;
  mesh: Mesh;
}

/** 運転席まわり。車の座標系で組み立てる */
export class Interior {
  readonly group = new Group();
  readonly eye: Vector3;
  readonly cluster: Cluster;
  readonly mirrors: Record<'left' | 'right' | 'room', MirrorSlot>;
  private wheel = new Group();
  private stalk = new Group();
  private lever = new Mesh();
  private wipers: Group[] = [];
  private screen: Mesh<PlaneGeometry, MeshBasicMaterial>;
  private idleScreen: CanvasTexture;
  private idleCtx: CanvasRenderingContext2D;
  /** 画面の地図を、次に描き直すまでの時間 */
  private mapT = 0;
  private idleKey = '';
  private wiperPhase = 0;
  private drops: { tex: CanvasTexture; g: CanvasRenderingContext2D; mesh: Mesh; acc: number } | null = null;
  private owned: Material[] = [];
  private glassPlane: { origin: Vector3; x: Vector3; y: Vector3; w: number; h: number };

  constructor(spec: CarSpec, paint: Material) {
    const f = new BodyFrame(spec);
    const b = spec.body;
    const truck = b.style === 'truck';
    const B = new Builder(1e6);
    const solid = this.own(grain(mat({ vertexColors: true, rough: 0.78, side: DoubleSide, env: 0.8 })));
    const shiny = this.own(mat({ vertexColors: true, rough: 0.28, metal: 0.65 }));
    const fine = getQuality() === 'high';
    const cloth = this.own(mat({ map: weave(), vertexColors: true, rough: 0.95, normal: getQuality() === 'low' ? null : tiled(photo('fabric-n', true), 7), bump: 0.8, env: 0.5 }));
    /** 角の丸い箱。中心を指定する */
    const rb = (m: Material, x: number, y: number, z: number, w: number, h: number, d: number, r: number, color: number, rx = 0, ry = 0) =>
      B.geo(m, new RoundedBoxGeometry(w, h, d, fine ? 3 : 2, Math.min(r, w / 2.05, h / 2.05, d / 2.05)), new Matrix4().makeRotationFromEuler(new Euler(rx, ry, 0, 'YXZ')).setPosition(x, y, z), color, false);
    /** 吹き出し口。銀の縁の中に、細い羽根が並ぶ */
    const vent = (x: number, y: number, z: number, w: number, h: number, rx: number, ry: number) => {
      const M = new Matrix4().makeRotationFromEuler(new Euler(rx, ry, 0, 'YXZ')).setPosition(x, y, z);
      const part = (m: Material, px: number, py: number, pz: number, a: number, c: number, e: number, r: number, color: number) => B.geo(m, new RoundedBoxGeometry(a, c, e, fine ? 2 : 1, r), M.clone().multiply(new Matrix4().makeTranslation(px, py, pz)), color, false);
      part(shiny, 0, 0, 0, w, h, 0.02, 0.009, SILVER);
      part(solid, 0, 0, 0.0035, w - 0.008, h - 0.008, 0.02, 0.007, BLACK);
      const n = Math.max(3, Math.round(h / 0.014));
      for (let i = 0; i < n; i++) part(solid, 0, ((i + 0.5) / n - 0.5) * (h - 0.012), 0.013, w - 0.014, 0.0035, 0.008, 0.0015, 0x2b2e31);
      part(shiny, 0, 0, 0.017, 0.012, h * 0.34, 0.006, 0.002, SILVER);
    };
    const eye = (this.eye = new Vector3(b.eyeX, b.eyeH, f.z(b.eyeS)));
    const roofY = f.roof - 0.07;

    // ---- ボンネット（窓の外に見える） ----
    if (!truck) this.add(new Mesh(bonnet(spec), paint)).receiveShadow = true;

    // ---- 窓枠・天井・ドア ----
    const half = (y: number) => f.cabinHalf(y) - 0.03;
    const beltAt = (s: number) => b.cowlH + ((b.rearBaseH - b.cowlH) * (s - b.cowlS)) / (b.rearBaseS - b.cowlS);
    const P = (d: number, s: number, y: number, inset = 0): P3 => [d * (half(y) - inset), y, f.z(s)];
    const pillarB = b.eyeS + (truck ? 0.45 : b.style === 'coupe' ? 0.42 : 0.2);
    for (const d of [-1, 1]) {
      this.pillar(B, solid, P(d, b.cowlS + 0.02, b.cowlH - 0.05), P(d, b.roofFrontS + 0.03, roofY), 0.075, 0.1, LIGHT);
      this.pillar(B, solid, P(d, pillarB, beltAt(pillarB) - 0.1), P(d, pillarB + 0.03, roofY), 0.06, 0.13, LIGHT);
      this.pillar(B, solid, P(d, b.rearBaseS - 0.08, b.rearBaseH - 0.05), P(d, b.roofRearS - 0.05, roofY), 0.09, b.style === 'sedan' || b.style === 'coupe' ? 0.34 : 0.2, LIGHT);
      this.pillar(B, solid, P(d, b.roofFrontS, roofY + 0.01), P(d, b.roofRearS, roofY + 0.01), 0.1, 0.09, LIGHT);
      // ドアの内張り
      const seg = [b.cowlS - 0.05, pillarB, b.rearBaseS];
      for (let i = 0; i < 2; i++) {
        const s0 = seg[i];
        const s1 = seg[i + 1];
        const X = d * (half(b.cowlH) - 0.02);
        const Y0 = beltAt(s0);
        const Y1 = beltAt(s1);
        const inner = X - d * 0.09;
        const q = (a: P3[], color: number) => B.poly(solid, d > 0 ? a : [...a].reverse(), { color });
        q([[X, Y0, f.z(s0)], [X, Y1, f.z(s1)], [inner, Y1 + 0.004, f.z(s1)], [inner, Y0 + 0.004, f.z(s0)]], DARK);
        q([[inner, Y0 + 0.004, f.z(s0)], [inner, Y1 + 0.004, f.z(s1)], [inner - d * 0.02, 0.3, f.z(s1)], [inner - d * 0.02, 0.3, f.z(s0)]], DOOR);
        const zc = f.z((s0 + s1) / 2 + 0.05);
        const L = s1 - s0;
        const yb = Math.min(Y0, Y1);
        // 窓の下の縁、布張りの部分、ひじ掛け、スイッチ、取っ手
        rb(solid, inner - d * 0.004, (Y0 + Y1) / 2 - 0.012, f.z((s0 + s1) / 2), 0.05, 0.05, L, 0.022, DARK);
        rb(cloth, inner - d * 0.012, yb - 0.16, zc, 0.02, 0.15, L * 0.72, 0.009, SEAT);
        rb(solid, inner - d * 0.035, yb - 0.26, zc, 0.085, 0.06, L * 0.66, 0.024, DARK);
        rb(shiny, inner - d * 0.018, yb - 0.075, zc - L * 0.2, 0.014, 0.024, 0.1, 0.006, SILVER);
        if (i === 0) {
          rb(shiny, inner - d * 0.037, yb - 0.231, zc - L * 0.16, 0.055, 0.008, 0.17, 0.003, 0x16181a);
          for (let q2 = 0; q2 < (d > 0 ? 4 : 1); q2++) rb(solid, inner - d * (0.026 + (q2 % 2) * 0.022), yb - 0.224, zc - L * 0.16 + (q2 < 2 ? -0.025 : 0.025), 0.017, 0.009, 0.032, 0.003, 0x33373a);
          B.geo(solid, new CylinderGeometry(0.075, 0.075, 0.012, 24).rotateZ(Math.PI / 2), new Matrix4().makeTranslation(inner - d * 0.018, 0.44, f.z(s0 + 0.32)), 0x1c1e20, false);
        }
      }
    }
    B.poly(solid, [P(-1, b.roofFrontS - 0.02, roofY + 0.03), P(1, b.roofFrontS - 0.02, roofY + 0.03), P(1, b.roofRearS, roofY + 0.03), P(-1, b.roofRearS, roofY + 0.03)], { color: 0xa8a59d });
    this.pillar(B, solid, P(-1, b.roofFrontS + 0.03, roofY + 0.01), P(1, b.roofFrontS + 0.03, roofY + 0.01), 0.07, 0.1, 0xa8a59d);
    this.pillar(B, solid, P(-1, b.roofRearS - 0.03, roofY + 0.01), P(1, b.roofRearS - 0.03, roofY + 0.01), 0.07, 0.1, 0xa8a59d);
    this.pillar(B, solid, P(-1, b.rearBaseS - 0.06, b.rearBaseH - 0.05), P(1, b.rearBaseS - 0.06, b.rearBaseH - 0.05), 0.08, 0.16, DARK);
    B.poly(solid, [P(-1, b.rearBaseS - 0.04, b.rearBaseH - 0.03), P(1, b.rearBaseS - 0.04, b.rearBaseH - 0.03), [half(1) - 0.1, 0.3, f.z(b.rearBaseS - 0.02)], [-half(1) + 0.1, 0.3, f.z(b.rearBaseS - 0.02)]], { color: DARK });
    if (b.style === 'sedan' || b.style === 'coupe') {
      const s0 = b.roofRearS - 0.05;
      B.poly(solid, [P(-1, b.rearBaseS - 0.05, b.rearBaseH - 0.02), P(1, b.rearBaseS - 0.05, b.rearBaseH - 0.02), P(1, s0, b.rearBaseH - 0.03), P(-1, s0, b.rearBaseH - 0.03)], { color: DARK });
    }
    // 日よけと、つり手
    for (const d of [-1, 1]) {
      const vs = b.roofFrontS + 0.13;
      rb(cloth, d * Math.abs(eye.x), roofY + 0.012, f.z(vs), 0.34, 0.018, 0.15, 0.008, 0xc2beb4, 0.12);
      for (const e of [-1, 1]) rb(solid, d * (half(roofY) - 0.05), roofY - 0.025, f.z(b.eyeS - 0.05) + e * 0.075, 0.02, 0.04, 0.022, 0.008, 0xb7b3a9);
      rb(solid, d * (half(roofY) - 0.05), roofY - 0.045, f.z(b.eyeS - 0.05), 0.018, 0.016, 0.17, 0.007, 0xb7b3a9);
    }
    // 床
    B.poly(solid, [[-half(1), 0.3, f.z(b.rearBaseS)], [half(1), 0.3, f.z(b.rearBaseS)], [half(1), 0.3, f.z(b.cowlS)], [-half(1), 0.3, f.z(b.cowlS)]], { color: 0x1d1f21 });

    // ---- ダッシュボード ----
    const ds = b.eyeS - 0.64; // 手前の端
    const top = Math.min(b.cowlH - 0.035, eye.y - 0.16);
    const dash = new Shape();
    dash.moveTo(b.cowlS - 0.04, top - 0.02);
    dash.lineTo(b.cowlS - 0.04, 0.42);
    dash.lineTo(ds - 0.12, 0.42);
    dash.lineTo(ds - 0.05, top - 0.34);
    dash.quadraticCurveTo(ds + 0.07, top - 0.14, ds + 0.02, top - 0.035);
    dash.quadraticCurveTo(ds - 0.01, top + 0.008, ds - 0.1, top + 0.01);
    dash.closePath();
    const dg = new ExtrudeGeometry(dash, { depth: half(b.cowlH) * 2 - 0.1, bevelEnabled: false, curveSegments: 8 });
    dg.translate(0, 0, -(half(b.cowlH) - 0.05)).applyMatrix4(new Matrix4().set(0, 0, -1, 0, 0, 1, 0, 0, 1, 0, 0, f.z0, 0, 0, 0, 1));
    B.geo(solid, dg, I, DARK, false);
    const hwD = half(b.cowlH) - 0.05;
    // 窓の下の黒い部分。ボンネットとの隙間をふさぐ
    if (!truck) for (let i = 0; i < 10; i++) {
      const y = (x: number) => b.cowlH - (b.style === 'coupe' ? 0.03 : 0.05) * (x / f.hw) ** 2 - 0.003;
      const [x0, x1] = [(i / 5 - 1) * (hwD + 0.03), ((i + 1) / 5 - 1) * (hwD + 0.03)];
      const z = f.z(b.cowlS + 0.052);
      B.poly(solid, [[x0, top - 0.06, z], [x1, top - 0.06, z], [x1, y(x1), z], [x0, y(x0), z]], { color: BLACK });
    }
    // 上の面の縫い目と、横に通る銀の飾り、助手席の前のくぼみ
    rb(cloth, 0, top + 0.004, f.z(ds - 0.075), hwD * 2 - 0.02, 0.006, 0.005, 0.0025, 0x8d8573);
    const sx = eye.x - 0.37;
    const pl = -hwD + 0.03;
    const pr = sx - 0.16;
    rb(shiny, (pl + pr) / 2, top - 0.15, f.z(ds + 0.045), pr - pl, 0.011, 0.012, 0.005, SILVER, 0.2);
    rb(solid, (pl + pr) / 2, top - 0.115, f.z(ds + 0.036), pr - pl, 0.058, 0.03, 0.014, 0x4d4238, 0.1);
    rb(solid, (pl + pr) / 2 + 0.03, top - 0.29, f.z(ds + 0.01), pr - pl - 0.1, 0.19, 0.04, 0.02, 0x2b2e31, 0.35);
    rb(shiny, (pl + pr) / 2 + 0.03, top - 0.215, f.z(ds + 0.052), 0.09, 0.016, 0.012, 0.005, 0x4a4f52);
    vent(-hwD + 0.085, top - 0.072, f.z(ds + 0.044), 0.13, 0.062, 0.06, 0.1);
    vent(hwD - 0.085, top - 0.085, f.z(ds + 0.046), 0.12, 0.062, 0.06, -0.1);

    // ---- メーター ----
    this.cluster = new Cluster(spec);
    const cz = eye.z - 0.585;
    const cy = eye.y - 0.225;
    const cm = this.own(new MeshBasicMaterial({ map: this.cluster.texture, toneMapped: false }));
    const cl = this.add(new Mesh(new PlaneGeometry(0.315, 0.118), cm));
    cl.position.set(eye.x, cy, cz);
    cl.rotation.x = -0.24;
    // ひさし：なめらかに回り込む覆い
    const arch = (g: Shape, w: number, h: number, r: number, low: number) => {
      g.moveTo(-w / 2, low);
      g.lineTo(-w / 2, h - r);
      g.quadraticCurveTo(-w / 2, h, -w / 2 + r * 1.35, h);
      g.quadraticCurveTo(0, h + 0.008, w / 2 - r * 1.35, h);
      g.quadraticCurveTo(w / 2, h, w / 2, h - r);
      g.lineTo(w / 2, low);
    };
    const outer = new Shape();
    arch(outer, 0.37, 0.079, 0.06, -0.09);
    outer.lineTo(0.166, -0.09);
    const hole: [number, number][] = [];
    for (let i = 0; i <= 20; i++) { const t = (i / 20) * 2 - 1; hole.push([-t * -0.162, 0.066 - 0.03 * Math.abs(t) ** 6]); }
    outer.lineTo(0.162, 0.03);
    for (const [hx, hy] of hole.reverse()) outer.lineTo(hx, hy);
    outer.lineTo(-0.166, -0.09);
    outer.closePath();
    const hg = new ExtrudeGeometry(outer, { depth: 0.17, bevelEnabled: true, bevelThickness: 0.006, bevelSize: 0.005, bevelSegments: 3, curveSegments: 14 }).translate(0, 0, -0.115);
    const hm = new Matrix4().makeRotationX(-0.05).setPosition(eye.x, cy, cz);
    B.geo(solid, toCreasedNormals(hg, 0.7), hm, DARK, false);
    // メーターの奥の黒い板と、下のふくらみ
    rb(solid, eye.x, cy - 0.012, cz - 0.014, 0.335, 0.15, 0.016, 0.006, BLACK, -0.24);
    rb(solid, eye.x, cy - 0.2, cz - 0.06, 0.4, 0.26, 0.14, 0.05, DARK, 0.25);

    // ---- 中央の画面（後退時はバックモニター） ----
    const ck = eye.z - 0.62;
    const c = document.createElement('canvas');
    c.width = 384;
    c.height = 224;
    this.idleCtx = c.getContext('2d', { willReadFrequently: HAND })!;
    this.idleScreen = new CanvasTexture(c);
    this.idleScreen.colorSpace = SRGBColorSpace;
    this.screen = this.add(new Mesh(new PlaneGeometry(0.235, 0.137), this.own(new MeshBasicMaterial({ map: this.idleScreen, toneMapped: false }))));
    this.screen.position.set(sx, eye.y - 0.245, ck + 0.05);
    this.screen.rotation.set(-0.2, 0.18, 0, 'YXZ');
    const frame = this.add(new Mesh(new RoundedBoxGeometry(0.262, 0.166, 0.016, 3, 0.007), this.own(mat({ color: 0x08090a, rough: 0.12 }))));
    frame.position.copy(this.screen.position);
    frame.rotation.copy(this.screen.rotation);
    frame.translateZ(-0.0095);
    // 空調の操作部：つまみ3つと小さな表示
    rb(solid, sx, eye.y - 0.47, ck - 0.005, 0.27, 0.36, 0.1, 0.03, DARK, -0.18);
    vent(sx - 0.066, eye.y - 0.36, ck + 0.045, 0.115, 0.048, -0.18, 0.05);
    vent(sx + 0.066, eye.y - 0.36, ck + 0.045, 0.115, 0.048, -0.18, 0.05);
    rb(shiny, sx, eye.y - 0.45, ck + 0.058, 0.25, 0.08, 0.02, 0.012, 0x17191b, -0.18);
    for (const o of [-0.083, 0, 0.083]) {
      const M = new Matrix4().makeRotationX(Math.PI / 2 - 0.18).setPosition(sx + o, eye.y - 0.448, ck + 0.075);
      B.geo(shiny, new CylinderGeometry(0.0225, 0.0235, 0.014, 28), M, SILVER, false);
      B.geo(solid, new CylinderGeometry(0.018, 0.0195, 0.028, 28), M, 0x1b1d1f, false);
      rb(solid, sx + o, eye.y - 0.434, ck + 0.091, 0.0025, 0.009, 0.002, 0.0008, 0xe8e4da, -0.18);
    }

    // ---- 始動ボタンとシフト ----
    const btn = this.add(new Mesh(new CylinderGeometry(0.018, 0.018, 0.014, 18).rotateX(Math.PI / 2), this.own(mat({ color: 0x7f8890, metal: 0.7, rough: 0.3 }))));
    btn.position.set(eye.x - 0.21, eye.y - 0.33, ck + 0.06);
    const gateY = 0.42 + Math.max(0.14, eye.y - 0.98);
    const cs = f.z(b.eyeS - 0.22);
    rb(solid, sx + 0.01, 0.38 + (gateY - 0.42) / 2, cs, 0.25, gateY - 0.34, 0.72, 0.035, DARK);
    rb(shiny, sx + 0.01, gateY - 0.001, f.z(b.eyeS - 0.33), 0.15, 0.012, 0.23, 0.005, 0x15171a);
    rb(shiny, sx - 0.045, gateY + 0.006, f.z(b.eyeS - 0.33), 0.004, 0.006, 0.2, 0.002, SILVER);
    for (const o of [0, 0.095]) B.geo(shiny, new TorusGeometry(0.038, 0.004, 8, 28).rotateX(Math.PI / 2), new Matrix4().makeTranslation(sx + 0.01, gateY + 0.006, f.z(b.eyeS - 0.12) + o), SILVER, false);
    for (const o of [0, 0.095]) B.geo(solid, new CylinderGeometry(0.037, 0.037, 0.004, 24), new Matrix4().makeTranslation(sx + 0.01, gateY + 0.003, f.z(b.eyeS - 0.12) + o), BLACK, false);
    if (!truck) rb(cloth, sx + 0.01, gateY + 0.03, f.z(b.eyeS + 0.18), 0.19, 0.1, 0.24, 0.035, 0x3a3d40);
    this.lever = this.add(new Mesh(new CylinderGeometry(0.012, 0.03, 0.17, 16), this.own(mat({ color: 0x17191b, rough: 0.6 }))));
    this.lever.position.set(sx + 0.01, gateY + 0.08, f.z(b.eyeS - 0.33));
    const knob = new Mesh(new RoundedBoxGeometry(0.046, 0.07, 0.05, 4, 0.021), this.own(mat({ color: 0x1c1e20, rough: 0.35 })));
    knob.position.y = 0.09;
    const ring = new Mesh(new RoundedBoxGeometry(0.048, 0.012, 0.052, 3, 0.005), this.own(mat({ color: SILVER, rough: 0.25, metal: 0.8 })));
    ring.position.y = 0.058;
    this.lever.add(knob, ring);

    // ---- ハンドル ----
    const R = truck ? 0.205 : 0.185;
    const rimM = this.own(mat({ color: 0x1b1d1f, rough: 0.7 }));
    const spokeM = this.own(mat({ color: 0x24272a, rough: 0.6 }));
    const chrome = this.own(mat({ color: 0xc3c8cb, rough: 0.22, metal: 0.85 }));
    const put = (g: BufferGeometry, m: Material, px = 0, py = 0, pz = 0, rz = 0) => {
      const o = new Mesh(g, m);
      o.position.set(px, py, pz);
      o.rotation.z = rz;
      this.wheel.add(o);
      return o;
    };
    // 握り：断面は少し縦長で、10時と2時のところが太い
    const rimG = new TorusGeometry(R, 0.0155, 14, 96);
    const rp = rimG.getAttribute('position');
    for (let i = 0; i < rp.count; i++) {
      const X = rp.getX(i);
      const Y = rp.getY(i);
      const l = Math.hypot(X, Y);
      const a = Math.atan2(Y, X);
      const grip = Math.exp(-(((Math.abs(Math.PI / 2 - a) - 1.02) / 0.2) ** 2)) + Math.exp(-(((Math.abs(Math.PI / 2 - (a + Math.PI * 2)) - 1.02) / 0.2) ** 2));
      const t = R + (l - R) * (1 + grip * (l < R ? 0.34 : 0.05));
      rp.setXYZ(i, (X / l) * t, (Y / l) * t, rp.getZ(i) * (1.1 + grip * 0.12));
    }
    rimG.computeVertexNormals();
    put(rimG, rimM);
    // 縫い目
    put(new TorusGeometry(R - 0.0152, 0.0011, 5, 96), this.own(mat({ color: 0x6f6a60, rough: 0.9 })), 0, 0, 0.0055);
    // 中央の覆い（エアバッグ）：上が広い、角の丸い台形
    const padS = new Shape();
    padS.moveTo(-0.07, 0.04);
    padS.quadraticCurveTo(-0.068, 0.056, -0.05, 0.058);
    padS.quadraticCurveTo(0, 0.064, 0.05, 0.058);
    padS.quadraticCurveTo(0.068, 0.056, 0.07, 0.04);
    padS.quadraticCurveTo(0.072, -0.02, 0.046, -0.052);
    padS.quadraticCurveTo(0, -0.068, -0.046, -0.052);
    padS.quadraticCurveTo(-0.072, -0.02, -0.07, 0.04);
    put(toCreasedNormals(new ExtrudeGeometry(padS, { depth: 0.014, bevelEnabled: true, bevelThickness: 0.014, bevelSize: 0.012, bevelSegments: 6, curveSegments: 12 }), 0.9), spokeM, 0, 0, -0.012);
    put(new TorusGeometry(0.017, 0.0024, 8, 32).scale(1.35, 0.9, 1), chrome, 0, 0.006, 0.0165);
    put(new BoxGeometry(0.03, 0.0035, 0.003), chrome, 0, 0.006, 0.0165);
    // 左右の腕：上下2本の間に、ボタンの付いた台
    const plate = this.own(mat({ color: 0x101113, rough: 0.25 }));
    const icon = this.own(mat({ color: 0xc9cdd0, rough: 0.6 }));
    for (const d of [-1, 1]) {
      const arm = new Shape();
      arm.moveTo(d * 0.06, 0.036);
      arm.quadraticCurveTo(d * 0.12, 0.03, d * (R - 0.006), 0.034);
      arm.lineTo(d * (R - 0.006), -0.014);
      arm.quadraticCurveTo(d * 0.12, -0.022, d * 0.055, -0.042);
      arm.closePath();
      put(toCreasedNormals(new ExtrudeGeometry(arm, { depth: 0.012, bevelEnabled: true, bevelThickness: 0.004, bevelSize: 0.004, bevelSegments: 3, curveSegments: 10 }), 0.6), spokeM, 0, 0, -0.016);
      put(new RoundedBoxGeometry(0.062, 0.004, 0.008, 2, 0.0018), chrome, d * 0.128, -0.0215, -0.001, d * 0.1);
      put(new RoundedBoxGeometry(0.052, 0.034, 0.008, 3, 0.0038), plate, d * 0.121, 0.006, 0.001);
      put(new CylinderGeometry(0.0115, 0.0115, 0.006, 22).rotateX(Math.PI / 2), rimM, d * 0.121, 0.006, 0.005);
      for (const [ix, iy] of [[-0.018, 0], [0.018, 0], [0, 0.012], [0, -0.012]]) put(new BoxGeometry(iy ? 0.005 : 0.0018, iy ? 0.0014 : 0.005, 0.001), icon, d * 0.121 + ix, 0.006 + iy, 0.0056);
    }
    // 下の腕
    for (const d of [-1, 1]) put(new RoundedBoxGeometry(0.02, R - 0.05, 0.014, 2, 0.006), spokeM, d * 0.027, -(R / 2 + 0.026), -0.008, d * 0.06);
    put(new RoundedBoxGeometry(0.03, 0.07, 0.006, 2, 0.0025), chrome, 0, -(R / 2 + 0.024), -0.008);
    // 真上の目印（ハンドルが今どの向きか分かるように）
    put(new TorusGeometry(R, 0.0164, 14, 8, 0.075), this.own(mat({ color: 0xb23a2b, rough: 0.7 })), 0, 0, 0, Math.PI / 2 - 0.0375).scale.z = 1.1;
    // ハンドルの中の部品は互いに動かないので、材質ごとに1つにまとめて、描く回数を減らす
    const byMat = new Map<Material, BufferGeometry[]>();
    for (const o of [...this.wheel.children] as Mesh<BufferGeometry, Material>[]) {
      o.updateMatrix();
      const g = o.geometry.index ? o.geometry.toNonIndexed() : o.geometry;
      byMat.set(o.material, [...(byMat.get(o.material) ?? []), g.applyMatrix4(o.matrix)]);
    }
    this.wheel.clear();
    for (const [m, list] of byMat) this.wheel.add(new Mesh(mergeGeometries(list)!, m));
    const column = new Group();
    column.position.set(eye.x, eye.y - 0.288, eye.z - 0.44);
    column.rotation.x = truck ? -0.85 : -0.42;
    column.add(this.wheel);
    // 右がウインカー、左がワイパーのレバー
    const st = (g: Group, d: number) => {
      const m = new Mesh(new CylinderGeometry(0.0065, 0.009, 0.13, 12).rotateZ((d * Math.PI) / 2), rimM);
      m.position.x = d * 0.12;
      const tip = new Mesh(new RoundedBoxGeometry(0.052, 0.021, 0.017, 3, 0.008), spokeM);
      tip.position.x = d * 0.19;
      const mark = new Mesh(new BoxGeometry(0.012, 0.0016, 0.001), chrome);
      mark.position.set(d * 0.19, 0, 0.0088);
      g.add(m, tip, mark);
      g.position.set(0, 0, -0.06);
      column.add(g);
    };
    st(this.stalk, 1);
    st(new Group(), -1);
    const shroud = new Mesh(new RoundedBoxGeometry(0.13, 0.11, 0.2, 5, 0.045), spokeM);
    shroud.position.set(0, -0.012, -0.135);
    column.add(shroud);
    this.add(column);

    // ---- 座席 ----
    const seat = (x: number, s: number, w: number) => {
      const z = f.z(s);
      const y = eye.y - 0.68;
      const m = new Matrix4();
      const back = (px: number, py: number, pz: number, ww: number, hh: number, dd: number, r: number, tilt: number, color = SEAT) => {
        m.compose(new Vector3(px, py, pz), new Quaternion().setFromAxisAngle(new Vector3(1, 0, 0), tilt), new Vector3(1, 1, 1));
        B.geo(cloth, new RoundedBoxGeometry(ww, hh, dd, fine ? 4 : 2, r), m, color, false);
      };
      back(x, (y + 0.34) / 2, z - 0.2, w * 0.72, y - 0.3, 0.52, 0.05, 0);
      back(x, y + 0.29, z + 0.13, w * 0.74, 0.58, 0.12, 0.05, 0.22);
      // 体を支える左右のふくらみ
      for (const d of [-1, 1]) {
        back(x + d * w * 0.42, (y + 0.36) / 2, z - 0.2, w * 0.17, y - 0.28, 0.5, 0.045, 0, 0x4f5255);
        back(x + d * w * 0.42, y + 0.26, z + 0.1, w * 0.17, 0.48, 0.15, 0.05, 0.22, 0x4f5255);
      }
      back(x, y + 0.67, z + 0.215, 0.27, 0.17, 0.1, 0.045, 0.14);
      for (const d of [-1, 1]) B.geo(shiny, new CylinderGeometry(0.006, 0.006, 0.12, 8), new Matrix4().makeTranslation(x + d * 0.06, y + 0.56, z + 0.2), SILVER, false);
    };
    seat(-eye.x, b.eyeS + 0.12, 0.5);
    if (!truck) {
      const rs = Math.min(b.eyeS + (b.style === 'coupe' ? 0.72 : 0.95), b.rearBaseS - 0.62);
      for (const x of [-0.34, 0.34]) seat(x, rs, 0.6);
    }

    // ---- 窓ガラスの面（ワイパーと雨） ----
    const g0 = new Vector3(0, b.cowlH + 0.0, f.z(b.cowlS) + 0.02);
    const g1 = new Vector3(0, f.roof - 0.03, f.z(b.roofFrontS) + 0.02);
    const gy = g1.clone().sub(g0);
    const gh = gy.length();
    gy.normalize();
    this.glassPlane = { origin: g0, x: new Vector3(1, 0, 0), y: gy, w: (f.cabinHalf(b.cowlH) - 0.02) * 2, h: gh };
    const q = new Quaternion().setFromRotationMatrix(new Matrix4().makeBasis(this.glassPlane.x, gy, new Vector3(1, 0, 0).cross(gy)));
    for (const px of [eye.x + 0.18, eye.x - 0.52]) {
      const w = new Group();
      const len = Math.min(0.56, gh * 0.82);
      const arm = new Mesh(new BoxGeometry(0.014, len, 0.012), rimM);
      arm.position.y = len / 2;
      w.add(arm);
      w.position.copy(g0).addScaledVector(gy, 0.01).add(new Vector3(px, 0, 0));
      w.quaternion.copy(q);
      w.userData = { q: q.clone(), len };
      this.wipers.push(w);
      this.add(w);
    }

    // ---- ミラー ----
    const ms = truck ? 0.2 : b.cowlS + (b.style === 'box' || b.style === 'van' ? 0.26 : 0.42);
    const my = truck ? 1.38 : b.cowlH + 0.02;
    const mo = truck ? 0.2 : 0.11;
    const mw = truck ? 0.155 : 0.185;
    const mh = truck ? 0.31 : 0.125;
    const door = (d: number): MirrorSlot => {
      const x = d * (f.hw + mo);
      const shell = this.add(new Mesh(plainPaint(new RoundedBoxGeometry(mw + 0.03, mh + 0.03, 0.08, 5, 0.034)), truck ? rimM : paint));
      const turn = d > 0 ? -0.36 : 0.5;
      shell.position.set(x, my + mh / 2 + 0.01, f.z(ms));
      shell.rotation.y = turn;
      rb(solid, d * (f.hw - 0.02 + mo * 0.3), my - 0.012, f.z(ms) - 0.02, mo * 0.8 + 0.05, 0.028, 0.055, 0.013, 0x17191b);
      const m = this.add(new Mesh(flipped(mw, mh), this.own(new MeshBasicMaterial({ color: 0xffffff }))));
      m.position.copy(shell.position);
      m.rotation.y = turn;
      m.translateZ(0.0425);
      const bezel = this.add(new Mesh(new RoundedBoxGeometry(mw + 0.016, mh + 0.016, 0.02, 3, 0.008), rimM));
      bezel.position.copy(shell.position);
      bezel.rotation.y = turn;
      bezel.translateZ(0.0318);
      return { pos: new Vector3(x + d * 0.02, my + mh / 2 + 0.01, f.z(ms) + 0.1), mesh: m };
    };
    const rm = new Group();
    // 画面の中で見やすいように、実際より少し運転席寄りに付ける
    rm.position.set(eye.x - 0.2, Math.min(roofY - 0.06, eye.y + (truck ? 0.13 : 0.138)), eye.z - 0.45);
    const shell = new Mesh(new RoundedBoxGeometry(0.214, 0.066, 0.03, 5, 0.0145), rimM);
    const glass = new Mesh(flipped(0.2, 0.052), this.own(new MeshBasicMaterial({ color: 0xffffff })));
    glass.position.z = 0.0154;
    rm.add(shell, glass);
    rm.rotation.y = 0.38;
    rm.rotation.x = 0.08;
    this.add(rm);
    this.beamTo(B, solid, [rm.position.x, rm.position.y + 0.02, rm.position.z - 0.012], [rm.position.x * 0.6, roofY + 0.03, f.z(b.roofFrontS) + 0.03], 0.018);
    this.mirrors = { left: door(-1), right: door(1), room: { pos: new Vector3(0, rm.position.y, rm.position.z), mesh: glass } };

    for (const m of [solid, shiny, cloth]) this.add(new Mesh(B.take(m), m)).receiveShadow = true;
    this.group.traverse((o) => o.layers.set(LAYER.interior));
  }

  private own<T extends Material>(m: T): T {
    this.owned.push(m);
    return m;
  }

  private add<T extends Object3D>(o: T): T {
    this.group.add(o);
    return o;
  }

  /** 2点を結ぶ、断面が長方形の柱。depth は前後方向の厚み */
  private pillar(B: Builder, m: Material, a: P3, b: P3, width: number, depth: number, color: number) {
    const A = new Vector3(...a);
    const C = new Vector3(...b);
    const y = C.clone().sub(A);
    const len = y.length();
    y.normalize();
    const ref = Math.abs(y.x) > 0.9 ? new Vector3(0, 0, 1) : new Vector3(1, 0, 0);
    const z = ref.clone().cross(y).normalize();
    const x = y.clone().cross(z);
    const M = new Matrix4().makeBasis(x, y, z).setPosition(A.add(C).multiplyScalar(0.5));
    // 角を大きく丸めた断面
    const [w, d] = Math.abs(y.x) > 0.9 ? [depth, width] : [width, depth];
    const g = new CylinderGeometry(1, 1, len, 20, 1, true);
    const p = g.getAttribute('position');
    const n = g.getAttribute('normal');
    for (let i = 0; i < p.count; i++) {
      const c = p.getX(i);
      const s = p.getZ(i);
      const k = (Math.abs(c) ** 3.2 + Math.abs(s) ** 3.2) ** (-1 / 3.2);
      p.setXYZ(i, (c * k * w) / 2, p.getY(i), (s * k * d) / 2);
      const N = new Vector3(Math.sign(c) * Math.abs(c * k) ** 2.2 / w, 0, Math.sign(s) * Math.abs(s * k) ** 2.2 / d).normalize();
      n.setXYZ(i, N.x, 0, N.z);
    }
    B.geo(m, g, M, color, false);
  }

  private beamTo(B: Builder, m: Material, a: P3, b: P3, t: number) {
    B.beam(m, a, b, t, DARK, false);
  }

  setMirrorTexture(k: 'left' | 'right' | 'room', t: Texture) {
    const m = this.mirrors[k].mesh.material as MeshBasicMaterial;
    m.map = t;
    m.needsUpdate = true;
  }

  update(dt: number, s: { steer: number; blinker: number; gear: string; wiper: number; rain: boolean; speed: number; power: boolean; camera: Texture | null; place: string; clock: string; map: ((g: CanvasRenderingContext2D, w: number, h: number) => void) | null }) {
    this.wheel.rotation.z = s.steer;
    this.stalk.rotation.z += (s.blinker * 0.16 - this.stalk.rotation.z) * Math.min(1, dt * 18);
    const step = { P: -0.3, R: -0.1, N: 0.08, D: 0.26 }[s.gear] ?? 0;
    this.lever.rotation.x += (step - this.lever.rotation.x) * Math.min(1, dt * 14);

    // ワイパー（0: 停止, 1: 間欠, 2: 低速, 3: 高速）
    const rate = [0, 0.42, 0.85, 1.35][s.wiper];
    const before = this.wiperPhase;
    if (rate > 0 || this.wiperPhase > 0) {
      this.wiperPhase += dt * Math.max(rate, 0.85);
      if (this.wiperPhase >= (s.wiper === 1 ? 3 : 1)) this.wiperPhase = 0;
    }
    const sweep = (p: number) => (p <= 0 || p >= 1 ? 0 : (1 - Math.cos(p * Math.PI * 2)) / 2);
    const ang = sweep(this.wiperPhase);
    for (const w of this.wipers) {
      w.quaternion.copy(w.userData.q).multiply(new Quaternion().setFromAxisAngle(new Vector3(0, 0, 1), 1.52 - ang * 1.75));
    }
    this.updateDrops(dt, s.rain, s.speed, before, ang);

    // 中央の画面
    const m = this.screen.material;
    const want = s.power && s.gear === 'R' && s.camera ? s.camera : this.idleScreen;
    if (m.map !== want) {
      m.map = want;
      m.toneMapped = want !== this.idleScreen;
      m.needsUpdate = true;
    }
    if (want === this.idleScreen && s.power && s.map) {
      this.mapT -= dt;
      if (this.mapT <= 0) {
        this.mapT = 0.2;
        this.idleKey = '';
        s.map(this.idleCtx, 384, 224);
        this.idleScreen.needsUpdate = true;
      }
    } else if (want === this.idleScreen) {
      const key = `${s.power}${s.clock}${s.place}`;
      if (key !== this.idleKey) {
        this.idleKey = key;
        const g = this.idleCtx;
        g.fillStyle = s.power ? '#101a22' : '#060708';
        g.fillRect(0, 0, 384, 224);
        if (s.power) {
          g.fillStyle = '#dfe8ec';
          g.textAlign = 'center';
          g.textBaseline = 'middle';
          g.font = '600 84px Arial';
          g.fillText(s.clock, 192, 92);
          g.fillStyle = '#7f98a6';
          g.font = '600 30px "Hiragino Sans","Noto Sans CJK JP","Noto Sans JP",sans-serif';
          g.fillText(s.place, 192, 168);
        }
        this.idleScreen.needsUpdate = true;
      }
    }
  }

  /** フロントガラスの雨粒。ワイパーが通ったところは消える */
  private updateDrops(dt: number, rain: boolean, speed: number, before: number, ang: number) {
    if (!rain) {
      if (this.drops) {
        this.drops.mesh.visible = false;
        this.drops.g.clearRect(0, 0, 640, 320);
      }
      return;
    }
    if (!this.drops) {
      const c = document.createElement('canvas');
      c.width = 640;
      c.height = 320;
      const tex = new CanvasTexture(c);
      tex.colorSpace = SRGBColorSpace;
      const { origin, x, y, w, h } = this.glassPlane;
      const g = new BufferGeometry();
      const o = origin;
      const t = 0.84; // 上のほうが少し狭い
      const p = [-w / 2, 0, w / 2, 0, (w / 2) * t, h, (-w / 2) * t, h];
      const v: number[] = [];
      for (let i = 0; i < 4; i++) v.push(o.x + x.x * p[i * 2] + y.x * p[i * 2 + 1], o.y + y.y * p[i * 2 + 1], o.z + y.z * p[i * 2 + 1]);
      g.setAttribute('position', new Float32BufferAttribute(v, 3));
      g.setAttribute('uv', new Float32BufferAttribute([0, 0, 1, 0, 1, 1, 0, 1], 2));
      g.setIndex([0, 1, 2, 0, 2, 3]);
      const mesh = this.add(new Mesh(g, this.own(new MeshBasicMaterial({ map: tex, transparent: true, depthWrite: false, side: DoubleSide, opacity: 0.75 }))));
      mesh.layers.set(LAYER.interior);
      mesh.renderOrder = 5;
      this.drops = { tex, g: c.getContext('2d')!, mesh, acc: 0 };
    }
    const D = this.drops;
    D.mesh.visible = true;
    D.acc += dt;
    if (D.acc < 0.04) return;
    const n = Math.round((26 + Math.min(40, Math.abs(speed) * 1.6)) * (D.acc / 0.04) * 0.5);
    D.acc = 0;
    const g = D.g;
    for (let i = 0; i < n; i++) {
      const x = Math.random() * 640;
      const y = Math.random() * 320;
      const r = 1.2 + Math.random() * 2.8;
      g.fillStyle = 'rgba(200,214,224,.42)';
      g.beginPath();
      g.ellipse(x, y, r, r * (1 + Math.min(1.6, Math.abs(speed) * 0.05)), 0, 0, 7);
      g.fill();
      g.fillStyle = 'rgba(30,40,48,.3)';
      g.beginPath();
      g.arc(x + r * 0.25, y + r * 0.35, r * 0.5, 0, 7);
      g.fill();
    }
    // 古い粒が少しずつ流れて消える
    g.globalCompositeOperation = 'destination-out';
    g.fillStyle = 'rgba(0,0,0,.012)';
    g.fillRect(0, 0, 640, 320);
    if (this.wiperPhase > 0 || before > 0) {
      const { w, h } = this.glassPlane;
      for (const wp of this.wipers) {
        const px = ((wp.position.x + w / 2) / w) * 640;
        const len = (wp.userData.len / h) * 320;
        const a = Math.PI / 2 + (1.52 - ang * 1.75);
        g.strokeStyle = '#000';
        g.lineWidth = 46;
        g.beginPath();
        g.moveTo(px, 318);
        g.lineTo(px + Math.cos(a) * len * ((640 / w) / (320 / h)), 318 - Math.sin(a) * len);
        g.stroke();
      }
    }
    g.globalCompositeOperation = 'source-over';
    D.tex.needsUpdate = true;
  }

  dispose() {
    this.group.traverse((o) => (o as Mesh).geometry?.dispose());
    for (const m of this.owned) {
      const t = m as MeshStandardMaterial;
      if (t.vertexColors) for (const x of [t.map, t.normalMap]) x?.dispose();
      m.dispose();
    }
    this.cluster.dispose();
    this.idleScreen.dispose();
    this.drops?.tex.dispose();
  }
}

/** 左右を反転して貼る、鏡用の板 */
function flipped(w: number, h: number) {
  const g = new PlaneGeometry(w, h);
  const uv = g.getAttribute('uv');
  for (let i = 0; i < uv.count; i++) uv.setX(i, 1 - uv.getX(i));
  return g;
}

/** 車体の絵を貼った材質で、塗装の色だけを使う形にする */
function plainPaint(g: BufferGeometry) {
  const [u, v] = ATLAS.swatch(SWATCH.paint);
  const a = g.getAttribute('uv');
  for (let i = 0; i < a.count; i++) a.setXY(i, u, v);
  return g;
}

function tiled(t: Texture | null, n: number) {
  t?.repeat.set(n, n);
  return t;
}

/** 座席の布の織り目 */
function weave() {
  const t = canvasTexture(64, 64, (g) => {
    const r = rng(12);
    for (let y = 0; y < 16; y++) for (let x = 0; x < 16; x++) {
      const v = 205 + r() * 50 - ((x + y) % 2) * 22;
      g.fillStyle = `rgb(${v},${v},${v})`;
      g.fillRect(x * 4, y * 4, 4, 4);
    }
  }, true);
  t.repeat.set(9, 9);
  return t;
}

/** 樹脂の細かなしぼ模様。車の座標を使うので、車が動いてもずれない */
function grain<T extends ReturnType<typeof mat>>(m: T): T {
  m.onBeforeCompile = (sh) => {
    sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>\nvarying vec3 vLp;').replace('#include <begin_vertex>', '#include <begin_vertex>\nvLp = position;');
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', `#include <common>
        varying vec3 vLp;
        float g3(vec3 p) { p = fract(p * vec3(0.3183, 0.3678, 0.4142)); p += dot(p, p.yzx + 19.19); return fract((p.x + p.y) * p.z); }
        float gn(vec3 p) { vec3 i = floor(p); vec3 f = fract(p); f = f * f * (3.0 - 2.0 * f);
          return mix(mix(mix(g3(i), g3(i + vec3(1,0,0)), f.x), mix(g3(i + vec3(0,1,0)), g3(i + vec3(1,1,0)), f.x), f.y),
                     mix(mix(g3(i + vec3(0,0,1)), g3(i + vec3(1,0,1)), f.x), mix(g3(i + vec3(0,1,1)), g3(i + vec3(1,1,1)), f.x), f.y), f.z); }`)
      .replace('#include <color_fragment>', `#include <color_fragment>
        float gz = gn(vLp * 620.0);
        float fade = clamp(1.0 - length(fwidth(vLp)) * 420.0, 0.0, 1.0);
        diffuseColor.rgb *= 1.0 + (gz - 0.5) * 0.34 * fade;`);
  };
  m.customProgramCacheKey = () => 'grain';
  return m;
}

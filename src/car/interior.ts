import {
  BoxGeometry, BufferGeometry, CanvasTexture, CylinderGeometry, DoubleSide, ExtrudeGeometry, Float32BufferAttribute, Group, Matrix4, Mesh, MeshBasicMaterial, PlaneGeometry, Quaternion, Shape,
  SRGBColorSpace, TorusGeometry, Vector3, type Material, type Object3D, type Texture,
} from 'three';
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';
import type { CarSpec } from '../physics/specs';
import { Builder, type P3 } from '../world/builder';
import { mat } from '../world/materials';
import { Cluster } from './cluster';
import { LAYER } from './layers';
import { BodyFrame, lowerBody } from './shape';

const I = new Matrix4();
const DARK = 0x24272a;
const LIGHT = 0x8d8a83;
const SEAT = 0x74777b;
const DOOR = 0x4a4e51;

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
    const solid = this.own(mat({ vertexColors: true, rough: 0.85, side: DoubleSide }));
    const eye = (this.eye = new Vector3(b.eyeX, b.eyeH, f.z(b.eyeS)));
    const roofY = f.roof - 0.07;

    // ---- ボンネット（窓の外に見える） ----
    if (!truck) this.add(new Mesh(lowerBody(f, b.cowlS), paint)).receiveShadow = true;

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
        B.box(solid, inner - d * 0.035, Math.min(Y0, Y1) - 0.24, f.z((s0 + s1) / 2 + 0.05), 0.08, 0.05, (s1 - s0) * 0.6, { color: DARK, bottom: true });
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
    // 助手席側の飾り、吹き出し口
    B.box(solid, -eye.x - 0.05, top - 0.13, f.z(ds + 0.052), 0.52, 0.035, 0.03, { color: 0x6d7276 });
    for (const x of [-half(1) + 0.17, half(1) - 0.15]) B.box(solid, x, top - 0.085, f.z(ds + 0.045), 0.13, 0.06, 0.03, { color: 0x131516 });

    // ---- メーター ----
    this.cluster = new Cluster(spec);
    const cz = eye.z - 0.62;
    const cy = eye.y - 0.225;
    const cm = this.own(new MeshBasicMaterial({ map: this.cluster.texture, toneMapped: false }));
    const cl = this.add(new Mesh(new PlaneGeometry(0.315, 0.118), cm));
    cl.position.set(eye.x, cy, cz);
    cl.rotation.x = -0.24;
    const hood = (w: number, x: number, y: number) => {
      B.box(solid, x, y + 0.062, cz - 0.03, w, 0.016, 0.15, { color: DARK, bottom: true });
      for (const d of [-1, 1]) B.box(solid, x + d * (w / 2 - 0.008), y - 0.08, cz - 0.045, 0.016, 0.145, 0.11, { color: DARK });
      B.box(solid, x, y - 0.25, cz - 0.07, w, 0.31, 0.06, { color: DARK });
    };
    hood(0.36, eye.x, cy);

    // ---- 中央の画面（後退時はバックモニター） ----
    const c = document.createElement('canvas');
    c.width = 384;
    c.height = 224;
    this.idleCtx = c.getContext('2d')!;
    this.idleScreen = new CanvasTexture(c);
    this.idleScreen.colorSpace = SRGBColorSpace;
    this.screen = this.add(new Mesh(new PlaneGeometry(0.235, 0.137), this.own(new MeshBasicMaterial({ map: this.idleScreen, toneMapped: false }))));
    const sx = eye.x - 0.37;
    this.screen.position.set(sx, eye.y - 0.245, cz - 0.005);
    this.screen.rotation.set(-0.2, 0.18, 0, 'YXZ');
    const frame = this.add(new Mesh(new BoxGeometry(0.255, 0.157, 0.02), this.own(mat({ color: 0x0d0e10, rough: 0.4 }))));
    frame.position.copy(this.screen.position);
    frame.rotation.copy(this.screen.rotation);
    frame.translateZ(-0.012);
    B.box(solid, sx, eye.y - 0.55, cz - 0.05, 0.2, 0.26, 0.05, { color: DARK });

    // ---- 始動ボタンとシフト ----
    const btn = this.add(new Mesh(new CylinderGeometry(0.018, 0.018, 0.014, 18).rotateX(Math.PI / 2), this.own(mat({ color: 0x7f8890, metal: 0.7, rough: 0.3 }))));
    btn.position.set(eye.x - 0.21, eye.y - 0.33, cz + 0.03);
    B.box(solid, sx + 0.01, 0.42, f.z(b.eyeS - 0.22), 0.24, Math.max(0.14, eye.y - 0.98), 0.62, { color: DARK });
    const gateY = 0.42 + Math.max(0.14, eye.y - 0.98);
    this.lever = this.add(new Mesh(new CylinderGeometry(0.022, 0.014, 0.17, 12), this.own(mat({ color: 0x17191b, rough: 0.5 }))));
    this.lever.position.set(sx + 0.01, gateY + 0.08, f.z(b.eyeS - 0.3));

    // ---- ハンドル ----
    const R = truck ? 0.205 : 0.185;
    const rimM = this.own(mat({ color: 0x1b1d1f, rough: 0.7 }));
    const spokeM = this.own(mat({ color: 0x3f4448, rough: 0.5, metal: 0.3 }));
    const rim = new Mesh(new TorusGeometry(R, 0.0155, 12, 72), rimM);
    const pad = new Mesh(new CylinderGeometry(0.062, 0.07, 0.045, 24).rotateX(Math.PI / 2), rimM);
    this.wheel.add(rim, pad);
    for (const a of [0, Math.PI, -Math.PI / 2]) {
      const s = new Mesh(new BoxGeometry(R - 0.05, a < 0 ? 0.03 : 0.038, 0.014), spokeM);
      s.position.set(Math.cos(a) * (R / 2 + 0.028), Math.sin(a) * (R / 2 + 0.028), -0.004);
      s.rotation.z = a;
      this.wheel.add(s);
    }
    // 真上の目印（ハンドルが今どの向きか分かるように）
    const mark = new Mesh(new TorusGeometry(R, 0.0168, 12, 8, 0.16), this.own(mat({ color: 0xc8402f, rough: 0.7 })));
    mark.rotation.z = Math.PI / 2 - 0.08;
    this.wheel.add(mark);
    const column = new Group();
    column.position.set(eye.x, eye.y - 0.288, eye.z - 0.44);
    column.rotation.x = truck ? -0.85 : -0.42;
    column.add(this.wheel);
    // 右がウインカー、左がワイパーのレバー
    const st = (g: Group, d: number) => {
      const m = new Mesh(new CylinderGeometry(0.008, 0.011, 0.13, 8).rotateZ(Math.PI / 2), rimM);
      m.position.x = d * 0.13;
      g.add(m);
      g.position.set(0, 0, -0.06);
      column.add(g);
    };
    st(this.stalk, 1);
    st(new Group(), -1);
    this.add(column);

    // ---- 座席 ----
    const seat = (x: number, s: number, w: number) => {
      const z = f.z(s);
      const y = eye.y - 0.68;
      const m = new Matrix4();
      m.makeTranslation(x, (y + 0.34) / 2, z - 0.2);
      B.geo(solid, new RoundedBoxGeometry(w, y - 0.3, 0.52, 3, 0.05), m, SEAT, false);
      m.compose(new Vector3(x, y + 0.28, z + 0.12), new Quaternion().setFromAxisAngle(new Vector3(1, 0, 0), 0.22), new Vector3(1, 1, 1));
      B.geo(solid, new RoundedBoxGeometry(w, 0.58, 0.13, 3, 0.055), m, SEAT, false);
      m.compose(new Vector3(x, y + 0.66, z + 0.21), new Quaternion().setFromAxisAngle(new Vector3(1, 0, 0), 0.14), new Vector3(1, 1, 1));
      B.geo(solid, new RoundedBoxGeometry(0.25, 0.16, 0.09, 3, 0.04), m, SEAT, false);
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
      const shell = this.add(new Mesh(new RoundedBoxGeometry(mw + 0.034, mh + 0.034, 0.08, 3, 0.022), truck ? rimM : paint));
      const turn = d > 0 ? -0.36 : 0.5;
      shell.position.set(x, my + mh / 2 + 0.01, f.z(ms));
      shell.rotation.y = turn;
      this.beamTo(B, solid, [d * (f.hw - 0.05), my + 0.03, f.z(ms) + 0.02], [x, my + 0.03, f.z(ms)], 0.045);
      const m = this.add(new Mesh(flipped(mw, mh), this.own(new MeshBasicMaterial({ color: 0xffffff }))));
      m.position.copy(shell.position);
      m.rotation.y = turn;
      m.translateZ(0.0415);
      return { pos: new Vector3(x + d * 0.02, my + mh / 2 + 0.01, f.z(ms) + 0.1), mesh: m };
    };
    const rm = new Group();
    // 画面の中で見やすいように、実際より少し運転席寄りに付ける
    rm.position.set(eye.x - 0.2, Math.min(roofY - 0.06, eye.y + (truck ? 0.13 : 0.138)), eye.z - 0.45);
    const shell = new Mesh(new RoundedBoxGeometry(0.212, 0.064, 0.026, 3, 0.012), rimM);
    const glass = new Mesh(flipped(0.2, 0.052), this.own(new MeshBasicMaterial({ color: 0xffffff })));
    glass.position.z = 0.0142;
    rm.add(shell, glass);
    rm.rotation.y = 0.38;
    rm.rotation.x = 0.08;
    this.add(rm);
    this.beamTo(B, solid, [rm.position.x, rm.position.y + 0.02, rm.position.z - 0.012], [rm.position.x * 0.6, roofY + 0.03, f.z(b.roofFrontS) + 0.03], 0.018);
    this.mirrors = { left: door(-1), right: door(1), room: { pos: new Vector3(0, rm.position.y, rm.position.z), mesh: glass } };

    const body = this.add(new Mesh(B.take(solid), solid));
    body.receiveShadow = true;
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
    B.geo(m, new BoxGeometry(Math.abs(y.x) > 0.9 ? depth : width, len, Math.abs(y.x) > 0.9 ? width : depth), M, color, false);
  }

  private beamTo(B: Builder, m: Material, a: P3, b: P3, t: number) {
    B.beam(m, a, b, t, DARK, false);
  }

  setMirrorTexture(k: 'left' | 'right' | 'room', t: Texture) {
    const m = this.mirrors[k].mesh.material as MeshBasicMaterial;
    m.map = t;
    m.needsUpdate = true;
  }

  update(dt: number, s: { steer: number; blinker: number; gear: string; wiper: number; rain: boolean; speed: number; power: boolean; camera: Texture | null; place: string; clock: string }) {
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
    if (want === this.idleScreen) {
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
    for (const m of this.owned) m.dispose();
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

import { CanvasTexture, CircleGeometry, Color, Group, InstancedMesh, Matrix4, MeshBasicMaterial, PlaneGeometry, Quaternion, Vector3 } from 'three';
import { canvasTexture } from '../world/materials';

export type Light = 'g' | 'y' | 'r';

const GREEN = 17;
const YELLOW = 3;
const ALL_RED = 2.5;
const HALF = GREEN + YELLOW + ALL_RED;

/** 交差点ごとの信号。1交差点につき2方向（group = 交差点番号 * 2 + 方向） */
export class SignalSystem {
  time = 0;
  private offsets: number[] = [];
  private heads: { group: number; lamp: Light; m: Matrix4 }[] = [];
  private mesh: InstancedMesh | null = null;
  /** 描いている灯火。広い街では、まわりの分だけにする */
  private lit: { group: number; lamp: Light; m: Matrix4 }[] = [];
  private shown = new Uint8Array(0);
  /** 歩行者用の灯火。赤（止まっている人）と青（歩いている人）で、絵を分ける */
  private walkers: Record<'g' | 'r', { group: number; m: Matrix4 }[]> = { g: [], r: [] };
  private figures: { lamp: 'g' | 'r'; mesh: InstancedMesh; lit: { group: number; m: Matrix4 }[] }[] = [];

  addJunction(offset = 0) {
    this.offsets.push(offset);
    return this.offsets.length - 1;
  }

  state(group: number): Light {
    const t = (this.time + this.offsets[group >> 1] + (group & 1 ? HALF : 0)) % (HALF * 2);
    return t < GREEN ? 'g' : t < GREEN + YELLOW ? 'y' : 'r';
  }

  /** 青が終わってから、交差点の中の車が抜けきるまでの間か（青のあいだも含む） */
  clearing(group: number) {
    return (this.time + this.offsets[group >> 1] + (group & 1 ? HALF : 0)) % (HALF * 2) < HALF + 1;
  }

  /** 今の色が変わるまでの秒数 */
  remaining(group: number) {
    const t = (this.time + this.offsets[group >> 1] + (group & 1 ? HALF : 0)) % (HALF * 2);
    return t < GREEN ? GREEN - t : t < GREEN + YELLOW ? GREEN + YELLOW - t : HALF * 2 - t;
  }

  /** 灯火の位置を登録する。yaw は見る車の進行方向 */
  addLamp(group: number, lamp: Light, x: number, y: number, z: number, yaw: number) {
    const m = new Matrix4().compose(new Vector3(x, y, z), new Quaternion().setFromAxisAngle(new Vector3(0, 1, 0), yaw), new Vector3(1, 1, 1));
    this.heads.push({ group, lamp, m });
  }

  /** 歩行者が渡ってよいか。group は、その横断歩道のある道の車の信号 */
  walk(group: number) {
    return this.state(group ^ 1) === 'g';
  }

  /** 歩行者用の灯火。yaw は見る人の向き */
  addWalker(group: number, lamp: 'g' | 'r', x: number, y: number, z: number, yaw: number) {
    this.walkers[lamp].push({ group, m: new Matrix4().makeRotationY(yaw).setPosition(x, y, z) });
  }

  /** 歩行者用の灯火の網目。なければ空 */
  buildWalkers() {
    const root = new Group();
    for (const lamp of ['g', 'r'] as const) {
      const list = this.walkers[lamp];
      if (!list.length) continue;
      const mesh = new InstancedMesh(new PlaneGeometry(0.22, 0.22), new MeshBasicMaterial({ map: figure(lamp), toneMapped: false }), list.length);
      mesh.setColorAt(0, OFF.g);
      mesh.frustumCulled = false;
      this.figures.push({ lamp, mesh, lit: list });
      root.add(mesh);
    }
    this.focusWalkers(0, 0, Infinity);
    return root;
  }

  private focusWalkers(x: number, z: number, r: number) {
    for (const f of this.figures) {
      f.lit = this.walkers[f.lamp].filter(({ m: { elements: e } }) => (e[12] - x) ** 2 + (e[14] - z) ** 2 < r * r);
      f.lit.forEach((h, i) => f.mesh.setMatrixAt(i, h.m));
      f.mesh.count = f.lit.length;
      f.mesh.instanceMatrix.needsUpdate = true;
    }
  }

  buildMesh() {
    this.mesh = new InstancedMesh(new CircleGeometry(0.15, 14), new MeshBasicMaterial({ toneMapped: false }), Math.max(1, this.heads.length));
    this.mesh.setColorAt(0, OFF.g);
    this.mesh.frustumCulled = false;
    this.show(this.heads);
    return this.mesh;
  }

  /** (x, z) から r [m] までの灯火だけを描く */
  focus(x: number, z: number, r: number) {
    // 小さいので、遠くの歩行者用は描かない
    this.focusWalkers(x, z, Math.min(r, 170));
    this.show(this.heads.filter(({ m: { elements: e } }) => (e[12] - x) ** 2 + (e[14] - z) ** 2 < r * r));
  }

  private show(list: typeof this.heads) {
    const { mesh } = this;
    if (!mesh) return;
    this.lit = list;
    list.forEach((h, i) => mesh.setMatrixAt(i, h.m));
    mesh.count = list.length;
    mesh.instanceMatrix.needsUpdate = true;
    this.paint(true);
  }

  update(dt: number) {
    this.time += dt;
    this.paint();
  }

  private paint(force = false) {
    if (!this.mesh) return;
    const n = this.offsets.length * 2;
    if (this.shown.length !== n) this.shown = new Uint8Array(n);
    let changed = force;
    for (let g = 0; g < n; g++) {
      const c = CODE[this.state(g)];
      if (this.shown[g] === c) continue;
      this.shown[g] = c;
      changed = true;
    }
    if (!changed) return;
    this.lit.forEach((h, i) => this.mesh!.setColorAt(i, (this.state(h.group) === h.lamp ? ON : OFF)[h.lamp]));
    this.mesh.instanceColor!.needsUpdate = true;
    for (const f of this.figures) {
      f.lit.forEach((h, i) => f.mesh.setColorAt(i, (this.walk(h.group) === (f.lamp === 'g') ? WALK_ON : WALK_OFF)[f.lamp]));
      f.mesh.instanceColor!.needsUpdate = true;
    }
  }
}

/** 歩行者用の灯火の絵。黒い地に、人の形を白く抜く */
function figure(lamp: 'g' | 'r'): CanvasTexture {
  return canvasTexture(64, 64, (g) => {
    g.fillStyle = '#1c1c1c';
    g.fillRect(0, 0, 64, 64);
    g.fillStyle = g.strokeStyle = '#fff';
    g.lineCap = g.lineJoin = 'round';
    g.beginPath(); g.arc(lamp === 'g' ? 34 : 32, 12, 6, 0, 7); g.fill();
    g.lineWidth = 9;
    g.beginPath();
    if (lamp === 'r') {
      g.moveTo(32, 25); g.lineTo(32, 38);
      g.lineWidth = 12; g.stroke();
      g.lineWidth = 6; g.beginPath();
      g.moveTo(28.5, 38); g.lineTo(28.5, 58); g.moveTo(35.5, 38); g.lineTo(35.5, 58);
      g.moveTo(23, 24); g.lineTo(22, 40); g.moveTo(41, 24); g.lineTo(42, 40);
    } else {
      g.moveTo(33, 24); g.lineTo(31, 38); g.stroke();
      g.lineWidth = 6; g.beginPath();
      g.moveTo(31, 38); g.lineTo(21, 57); g.moveTo(31, 38); g.lineTo(40, 47); g.lineTo(43, 58);
      g.moveTo(33, 23); g.lineTo(22, 30); g.lineTo(18, 38); g.moveTo(33, 23); g.lineTo(43, 32); g.lineTo(49, 36);
    }
    g.stroke();
  });
}
const WALK_ON = { g: new Color(0x2df0b0), r: new Color(0xff4030) };
const WALK_OFF = { g: new Color(0x1a2f2a), r: new Color(0x331a18) };

const CODE = { g: 1, y: 2, r: 3 };
const ON = { g: new Color(0x18e0a0), y: new Color(0xffb400), r: new Color(0xff2a1c) };
const OFF = { g: new Color(0x12302b), y: new Color(0x3a2c10), r: new Color(0x3a1310) };

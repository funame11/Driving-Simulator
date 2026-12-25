import { CircleGeometry, Color, InstancedMesh, Matrix4, MeshBasicMaterial, Quaternion, Vector3 } from 'three';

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

  buildMesh() {
    this.mesh = new InstancedMesh(new CircleGeometry(0.15, 14), new MeshBasicMaterial({ toneMapped: false }), Math.max(1, this.heads.length));
    this.mesh.setColorAt(0, OFF.g);
    this.mesh.frustumCulled = false;
    this.show(this.heads);
    return this.mesh;
  }

  /** (x, z) から r [m] までの灯火だけを描く */
  focus(x: number, z: number, r: number) {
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
  }
}

const CODE = { g: 1, y: 2, r: 3 };
const ON = { g: new Color(0x18e0a0), y: new Color(0xffb400), r: new Color(0xff2a1c) };
const OFF = { g: new Color(0x12302b), y: new Color(0x3a2c10), r: new Color(0x3a1310) };

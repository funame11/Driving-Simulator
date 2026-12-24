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
  private shown = '';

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
    this.heads.forEach((h, i) => {
      this.mesh!.setMatrixAt(i, h.m);
      this.mesh!.setColorAt(i, OFF.g);
    });
    this.mesh.count = this.heads.length;
    this.mesh.frustumCulled = false;
    this.paint();
    return this.mesh;
  }

  update(dt: number) {
    this.time += dt;
    this.paint();
  }

  private paint() {
    if (!this.mesh) return;
    const key = this.offsets.map((_, i) => this.state(i * 2) + this.state(i * 2 + 1)).join('');
    if (key === this.shown) return;
    this.shown = key;
    this.heads.forEach((h, i) => this.mesh!.setColorAt(i, (this.state(h.group) === h.lamp ? ON : OFF)[h.lamp]));
    this.mesh.instanceColor!.needsUpdate = true;
  }
}

const ON = { g: new Color(0x18e0a0), y: new Color(0xffb400), r: new Color(0xff2a1c) };
const OFF = { g: new Color(0x12302b), y: new Color(0x3a2c10), r: new Color(0x3a1310) };

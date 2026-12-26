import {
  BufferAttribute, BufferGeometry, DoubleSide, Group, HalfFloatType, Mesh, MeshBasicMaterial, PerspectiveCamera, RepeatWrapping, WebGLRenderTarget, type Object3D, type Scene, type WebGLRenderer,
} from 'three';
import type { Vehicle } from '../physics/vehicle';
import { HAND, type Quality } from '../world/materials';
import { LAYER } from './layers';
import type { PlayerCar } from './player';

export type ViewKey = 'left' | 'right' | 'room' | 'back';

/** ミラー3枚とバックモニター。実際に後ろの景色を描く */
export class Mirrors {
  readonly target: Record<ViewKey, WebGLRenderTarget>;
  private cam: Record<ViewKey, PerspectiveCamera>;
  private guide: Guide;
  private turn = 0;
  private fresh: Record<ViewKey, boolean> = { left: false, right: false, room: false, back: false };
  /** 1回の描画で更新する枚数 */
  private perFrame: number;
  /** 画質ごとの、いちばん細かい大きさ */
  private full: Record<ViewKey, [number, number]>;

  constructor(car: PlayerCar, quality: Quality, far: number) {
    const k = quality === 'high' ? 2 : quality === 'mid' ? 1.4 : 1;
    this.perFrame = quality === 'low' ? 1 : 2;
    const truck = car.vehicle.spec.body.style === 'truck';
    const rt = (w: number, h: number) => new WebGLRenderTarget(Math.round(w * k), Math.round(h * k), { type: HalfFloatType, samples: quality === 'low' ? 0 : quality === 'mid' || HAND ? 2 : 4 });
    this.target = { left: rt(...((truck ? [130, 256] : [256, 172]) as [number, number])), right: rt(...((truck ? [130, 256] : [256, 172]) as [number, number])), room: rt(384, 100), back: rt(320, 187) };
    this.full = Object.fromEntries(Object.entries(this.target).map(([k, t]) => [k, [t.width, t.height]])) as Record<ViewKey, [number, number]>;
    const reach = Math.min(far, quality === 'low' ? 170 : HAND ? 240 : 320);
    const make = (key: ViewKey, fov: number, near: number) => {
      const t = this.target[key];
      const c = new PerspectiveCamera(fov, t.width / t.height, near, reach);
      c.rotation.order = 'YXZ';
      c.layers.set(LAYER.world);
      car.root.add(c);
      return c;
    };
    const m = car.interior.mirrors;
    const f = car.frame;
    const spec = car.vehicle.spec;
    this.cam = { left: make('left', truck ? 46 : 24, 0.05), right: make('right', truck ? 46 : 22, 0.05), room: make('room', 10.5, 0.35), back: make('back', 78, 0.05) };
    this.cam.left.position.copy(m.left.pos);
    this.cam.left.rotation.set(-0.045, Math.PI - 0.2, 0);
    this.cam.right.position.copy(m.right.pos);
    this.cam.right.rotation.set(-0.045, Math.PI + 0.17, 0);
    for (const s of ['left', 'right'] as const) this.cam[s].layers.enable(LAYER.exterior);
    this.cam.room.position.copy(m.room.pos);
    this.cam.room.rotation.set(-0.03, Math.PI, 0);
    this.cam.room.layers.enable(LAYER.interior);
    this.cam.back.position.set(0, spec.body.style === 'truck' ? 0.72 : Math.min(1, spec.body.tailH - 0.02), f.z(f.L) + 0.04);
    this.cam.back.rotation.set(-0.62, Math.PI, 0);
    this.cam.back.layers.enable(LAYER.guide);
    const bt = this.target.back.texture;
    bt.wrapS = RepeatWrapping;
    bt.repeat.x = -1;
    bt.offset.x = 1;
    this.guide = new Guide(car.vehicle, f.z(f.L));
    car.root.add(this.guide.group);
    for (const s of ['left', 'right', 'room'] as const) car.interior.setMirrorTexture(s, this.target[s].texture);
  }

  /** 画面に映る幅 [画面の画素] に合わせて、描く細かさを決める。見える大きさより少し細かく描けば、違いは分からない */
  fit(shown: Record<ViewKey, number>) {
    for (const k of ['left', 'right', 'room', 'back'] as const) {
      const [w, h] = this.full[k];
      // 少しの違いで作り直さないように、8段階にする
      const s = Math.min(1, Math.ceil(((shown[k] * 1.2) / w) * 8) / 8);
      const t = this.target[k];
      if (t.width === Math.round(w * s)) continue;
      t.setSize(Math.round(w * s), Math.round(h * s));
      this.fresh[k] = false;
    }
  }

  /** 使っている視点だけを、順番に少しずつ更新する */
  render(r: WebGLRenderer, scene: Scene, use: Record<ViewKey, boolean>, hide: Object3D[], eased = false, before: (cam: PerspectiveCamera) => void = () => {}) {
    const keys = (['left', 'right', 'room', 'back'] as const).filter((k) => use[k]);
    if (!keys.length) return;
    if (use.back) this.guide.update();
    const auto = r.shadowMap.autoUpdate;
    r.shadowMap.autoUpdate = false;
    for (const h of hide) h.visible = false;
    const first = keys.some((k) => !this.fresh[k]);
    const n = first ? keys.length : Math.min(eased ? 1 : this.perFrame, keys.length);
    for (let i = 0; i < n; i++) {
      const k = keys[this.turn++ % keys.length];
      r.setRenderTarget(this.target[k]);
      before(this.cam[k]);
      r.render(scene, this.cam[k]);
      this.fresh[k] = true;
    }
    for (const h of hide) h.visible = true;
    r.setRenderTarget(null);
    r.shadowMap.autoUpdate = auto;
  }

  /** ドアミラーの向きを変える */
  adjust(k: 'left' | 'right' | 'room', yaw: number, pitch: number) {
    const base = k === 'left' ? Math.PI - 0.2 : k === 'right' ? Math.PI + 0.17 : Math.PI;
    this.cam[k].rotation.set((k === 'room' ? -0.03 : -0.045) + pitch, base + yaw, 0);
  }

  dispose() {
    for (const t of Object.values(this.target)) t.dispose();
    this.guide.dispose();
  }
}

/** バックモニターのガイド線。車幅の延長線と、ハンドルの角度から予想した進路 */
class Guide {
  readonly group = new Group();
  private path: Mesh<BufferGeometry, MeshBasicMaterial>;
  private fixed: Mesh<BufferGeometry, MeshBasicMaterial>;
  private N = 18;

  constructor(private v: Vehicle, private zr: number) {
    const mk = (n: number) => {
      const g = new BufferGeometry();
      g.setAttribute('position', new BufferAttribute(new Float32Array(n * 4 * 3), 3));
      g.setAttribute('color', new BufferAttribute(new Float32Array(n * 4 * 3), 3));
      const idx: number[] = [];
      for (let i = 0; i < n; i++) idx.push(i * 4, i * 4 + 1, i * 4 + 2, i * 4, i * 4 + 2, i * 4 + 3);
      g.setIndex(idx);
      const m = new Mesh(g, new MeshBasicMaterial({ vertexColors: true, side: DoubleSide, depthTest: false, depthWrite: false, transparent: true, fog: false }));
      m.frustumCulled = false;
      m.renderOrder = 20;
      m.layers.set(LAYER.guide);
      this.group.add(m);
      return m;
    };
    this.fixed = mk(8);
    this.path = mk(this.N * 2);
    // 車幅の延長線（緑）と、距離の目安（赤 0.5m・黄 1m・緑 2.5m）
    const w = v.spec.width / 2 + 0.1;
    const seg: [number, number, number, number, number[]][] = [
      [-w, 0.3, -w, 3.2, GREEN], [w, 0.3, w, 3.2, GREEN],
      [-w, 0.5, w, 0.5, RED], [-w, 1, w, 1, AMBER], [-w, 2.5, -w + 0.45, 2.5, GREEN], [w - 0.45, 2.5, w, 2.5, GREEN],
      [0, 0, 0, 0, RED], [0, 0, 0, 0, RED],
    ];
    seg.forEach(([x0, z0, x1, z1, c], i) => this.quad(this.fixed.geometry, i, x0, zr + z0, x1, zr + z1, 0.05 + Math.min(z0, z1) * 0.012, c));
  }

  private quad(g: BufferGeometry, i: number, x0: number, z0: number, x1: number, z1: number, w: number, c: number[]) {
    const p = g.getAttribute('position') as BufferAttribute;
    const col = g.getAttribute('color') as BufferAttribute;
    const l = Math.hypot(x1 - x0, z1 - z0) || 1;
    const nx = ((z1 - z0) / l) * (w / 2);
    const nz = (-(x1 - x0) / l) * (w / 2);
    const y = 0.02;
    p.setXYZ(i * 4, x0 + nx, y, z0 + nz);
    p.setXYZ(i * 4 + 1, x1 + nx, y, z1 + nz);
    p.setXYZ(i * 4 + 2, x1 - nx, y, z1 - nz);
    p.setXYZ(i * 4 + 3, x0 - nx, y, z0 - nz);
    for (let k = 0; k < 4; k++) col.setXYZ(i * 4 + k, c[0], c[1], c[2]);
    p.needsUpdate = col.needsUpdate = true;
  }

  update() {
    const { v } = this;
    const L = v.spec.wheelbase;
    const d = v.steerAngle / v.limits.ratio;
    const k = Math.tan(d) / L; // 曲率（左が +）
    const w = v.spec.width / 2 + 0.05;
    const az = L / 2;
    // 後輪軸の中心が後ろへ s 進んだときの、車体後端の左右の角の位置
    const at = (x: number, s: number): [number, number] => {
      const a = k * s;
      const cx = Math.abs(k) < 1e-5 ? 0 : -(1 - Math.cos(a)) / k;
      const cz = Math.abs(k) < 1e-5 ? s : Math.sin(a) / k;
      const back = this.zr - az;
      return [cx + x * Math.cos(a) - back * Math.sin(a), az + cz + x * Math.sin(a) + back * Math.cos(a)];
    };
    for (const [j, x] of [-w, w].entries()) for (let i = 0; i < this.N; i++) {
      const a = at(x, 0.15 + (i / this.N) * 3.6);
      const b = at(x, 0.15 + ((i + 1) / this.N) * 3.6);
      this.quad(this.path.geometry, j * this.N + i, a[0], a[1], b[0], b[1], 0.06, YELLOW);
    }
  }

  dispose() {
    for (const m of [this.path, this.fixed]) {
      m.geometry.dispose();
      m.material.dispose();
    }
  }
}
const GREEN = [0.1, 0.85, 0.35];
const RED = [1, 0.12, 0.08];
const AMBER = [1, 0.6, 0.05];
const YELLOW = [1, 0.85, 0.1];

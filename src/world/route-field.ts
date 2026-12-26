import { Color, DynamicDrawUsage, Group, InstancedMesh, Matrix4, Quaternion, Vector3, type BufferGeometry, type Material } from 'three';
import { Fleet, underMaterial } from '../car/fleet';
import { CARS } from '../physics/specs';
import { Builder, still } from './builder';
import { Kit } from './kit';
import { getQuality, HAND, rng, type Materials } from './materials';

export interface Tree { x: number; y: number; z: number; size: number; kind: number; turn: number; tint: number }
export interface Parked { index: number; M: Matrix4; color: number }

const Y = new Vector3(0, 1, 0);
const KINDS = 6;
const AROUND = [[0, 0], [0.8, 0], [-0.8, 0], [0, 0.8], [0, -0.8]];

/** 同じ形をまとめて描く入れ物。数が足りなくなったら作り直す */
class Batch {
  private parts: { g: BufferGeometry; m: Material; cast: boolean; o: InstancedMesh }[] = [];
  private n = 0;
  private room = 0;
  constructor(private root: Group, private shapes: { g: BufferGeometry; m: Material; cast: boolean }[]) {}
  begin(need: number) {
    this.n = 0;
    if (need <= this.room && this.parts.length) return;
    this.free();
    this.room = Math.ceil(need * 1.4) + 32;
    this.parts = this.shapes.map((s) => {
      const o = new InstancedMesh(s.g, s.m, this.room);
      o.instanceMatrix.setUsage(DynamicDrawUsage);
      o.frustumCulled = false;
      o.castShadow = s.cast;
      o.receiveShadow = true;
      o.setColorAt(0, new Color(1, 1, 1));
      this.root.add(o);
      return { ...s, o };
    });
  }
  add(M: Matrix4, c: Color) {
    for (const { o } of this.parts) {
      o.setMatrixAt(this.n, M);
      o.setColorAt(this.n, c);
    }
    this.n++;
  }
  end() {
    for (const { o } of this.parts) {
      o.count = this.n;
      o.visible = this.n > 0;
      o.instanceMatrix.needsUpdate = true;
      o.instanceColor!.needsUpdate = true;
    }
  }
  private free() {
    for (const { o } of this.parts) {
      this.root.remove(o);
      o.dispose();
    }
    this.parts = [];
  }
  dispose() {
    this.free();
    for (const s of this.shapes) s.g.dispose();
  }
}

/** 木・草むら・停めた車。目の近くは細かく、遠くは粗い形で、全部をまとめて描く */
export class Field {
  readonly root = still(new Group());
  private near: Batch[] = [];
  private mid: Batch[] = [];
  private far: Batch[] = [];
  private tuft: Batch;
  private fleets: Fleet[];
  /** 木・草・車を、前に並べた場所 */
  private at = new Vector3(1e9, 0, 0);
  private grassAt = new Vector3(1e9, 0, 0);
  private carsAt = new Vector3(1e9, 0, 0);
  /** 升目ごとの、草むらの高さ（生えない所は null）。地面を調べ直さなくてすむ */
  private lawn = new Map<number, number | null>();
  private M = new Matrix4();
  private q = new Quaternion();
  private p = new Vector3();
  private s = new Vector3();
  private c = new Color();
  private dirty = true;

  constructor(m: Materials, private kindAt: (x: number, z: number) => number, private height: (x: number, z: number) => number) {
    const high = getQuality() === 'high';
    const shape = (i: number, lite: boolean, big: boolean) => {
      const b = new Builder();
      // 置く場所で枝ぶりが変わるので、離して作ってから原点に戻す
      const x = 40 * (i + 1);
      new Kit(b, m).tree(x, 0, 1, rng(i + 3), 'round', lite, big ? (lite ? [20, 0.62] : high ? [120, 0.42] : [74, 0.5]) : undefined);
      const take = (mt: Material) => b.take(mt).translate(-x, 0, 0);
      return { bark: take(m.bark), core: take(m.foliage), leaves: take(m.leaves) };
    };
    // 0〜2 は低い木、3〜5 は高い木。高い木は、葉が大きくなりすぎないように枚数を増やす
    for (let k = 0; k < KINDS; k++) {
      const a = shape(k % 3, false, k > 2);
      const b = shape(k % 3, true, k > 2);
      this.near.push(new Batch(this.root, [{ g: a.bark, m: m.bark, cast: true }, { g: a.core, m: m.foliage, cast: true }, { g: a.leaves, m: m.leaves, cast: high }]));
      this.mid.push(new Batch(this.root, [{ g: b.bark, m: m.bark, cast: false }, { g: b.core, m: m.foliage, cast: false }, { g: b.leaves, m: m.leaves, cast: false }]));
      this.far.push(new Batch(this.root, [{ g: b.leaves.clone(), m: m.leaves, cast: false }]));
    }
    const g = new Builder();
    new Kit(g, m).grass(0, 0, 0.42, rng(5));
    this.tuft = new Batch(this.root, [{ g: g.take(m.tuft), m: m.tuft, cast: false }]);
    const under = m.own(underMaterial());
    this.fleets = CARS.map((spec) => {
      const f = new Fleet(spec, 90, (x) => m.own(x), under, true);
      this.root.add(f.group);
      return f;
    });
  }

  /** 新しい区画ができた。near は、草むらの見える近さか */
  changed(near: boolean) {
    this.dirty = true;
    if (!near) return;
    this.lawn.clear();
    this.grassAt.x = 1e9;
  }

  private put(t: Tree) {
    this.q.setFromAxisAngle(Y, t.turn);
    this.M.compose(this.p.set(t.x, t.y, t.z), this.q, this.s.set(t.size, t.size * (0.9 + ((t.turn * 7) % 1) * 0.25), t.size));
    this.c.setRGB(0.75 + t.tint * 0.3, 0.8 + t.tint * 0.3, 0.7 + t.tint * 0.25);
  }

  update(eye: Vector3, trees: () => Iterable<Tree[]>, cars: () => Iterable<Parked[]>) {
    // 一度に並べ直すと引っかかるので、1コマに1種類ずつにする。遠くへ移ったときは、まとめて行う
    const far = this.at.distanceToSquared(eye) > 2500;
    if (this.dirty) {
      this.dirty = false;
      this.at.x = this.carsAt.x = 1e9;
    }
    const q = getQuality();
    let busy = false;
    if (this.at.distanceToSquared(eye) > 64) {
      busy = !far;
      this.at.copy(eye);
      const [n2, m2, f2] = q === 'high' ? (HAND ? [45, 130, 500] : [60, 170, 640]).map((r) => r ** 2) : q === 'mid' ? [42 ** 2, 120 ** 2, 560 ** 2] : [24 ** 2, 70 ** 2, 400 ** 2];
      const sets: Tree[][] = Array.from({ length: KINDS * 3 }, () => []);
      for (const list of trees()) for (const t of list) {
        const d = (t.x - eye.x) ** 2 + (t.z - eye.z) ** 2;
        if (d > f2 || (t.size < 0.85 && d > f2 * 0.3)) continue;
        sets[(d < n2 ? 0 : d < m2 ? KINDS : KINDS * 2) + t.kind + (t.size > 1.15 ? 3 : 0)].push(t);
      }
      [...this.near, ...this.mid, ...this.far].forEach((b, i) => {
        b.begin(sets[i].length);
        for (const t of sets[i]) {
          this.put(t);
          b.add(this.M, this.c);
        }
        b.end();
      });
    }
    if (!busy && this.grassAt.distanceToSquared(eye) > 36) {
      busy = !far;
      this.grassAt.copy(eye);
      this.grass(eye, q === 'low' ? 0 : q === 'mid' ? 26 : 38);
    }
    if (!busy && this.carsAt.distanceToSquared(eye) > 9) {
      this.carsAt.copy(eye);
      const near: [number, Parked][] = [];
      for (const list of cars()) for (const c of list) {
        const d = (c.M.elements[12] - eye.x) ** 2 + (c.M.elements[14] - eye.z) ** 2;
        if (d < 330 ** 2) near.push([d, c]);
      }
      near.sort((a, b) => a[0] - b[0]);
      const n = this.fleets.map(() => 0);
      for (const f of this.fleets) f.begin();
      for (const [d, c] of near) if (n[c.index]++ < 90) this.fleets[c.index].add(c.M, c.color, d);
      for (const f of this.fleets) f.end();
    }
  }

  /** 足もとの草むら */
  private grass(eye: Vector3, reach: number) {
    if (this.lawn.size > 20000) this.lawn.clear();
    const g = 1.25;
    this.tuft.begin(Math.ceil((reach * 2) / g) ** 2);
    for (let i = Math.ceil((eye.x - reach) / g); i * g < eye.x + reach; i++) for (let j = Math.ceil((eye.z - reach) / g); j * g < eye.z + reach; j++) {
      const h = Math.sin(i * 127.1 + j * 311.7) * 43758.5453;
      const r = h - Math.floor(h);
      const x = (i + r - 0.5) * g;
      const z = (j + ((r * 17) % 1) - 0.5) * g;
      if (r < 0.25 || (x - eye.x) ** 2 + (z - eye.z) ** 2 > reach * reach) continue;
      const key = i * 1048576 + j;
      let y = this.lawn.get(key);
      if (y === undefined) {
        y = AROUND.some(([a, b]) => this.kindAt(x + a, z + b) !== 0) ? null : this.height(x, z);
        this.lawn.set(key, y);
      }
      if (y === null) continue;
      // 遠いほど低くして、急に消えて見えないようにする
      const s = (0.4 + ((r * 31) % 1) * 0.6) * Math.min(1, 1.6 * (1 - Math.hypot(x - eye.x, z - eye.z) / reach));
      this.q.setFromAxisAngle(Y, r * 20);
      this.M.compose(this.p.set(x, y, z), this.q, this.s.set(s, s * 0.8, s));
      this.c.setRGB(0.8, 0.85, 0.65);
      this.tuft.add(this.M, this.c);
    }
    this.tuft.end();
  }

  dispose() {
    for (const b of [...this.near, ...this.mid, ...this.far, this.tuft]) b.dispose();
    for (const f of this.fleets) f.dispose();
  }
}

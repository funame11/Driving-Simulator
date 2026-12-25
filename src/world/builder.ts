import { BufferAttribute, BufferGeometry, Color, Group, Matrix4, Mesh, Sphere, Vector3, type Material, type Object3D } from 'three';
import { getQuality, orderOf } from './materials';
import { slotOf } from './sign-sheet';

interface Bucket {
  mat: Material;
  /** 材質の番号と、升目 */
  id: number;
  i: number;
  j: number;
  pos: number[];
  nor: number[];
  uv: number[];
  col: number[];
  idx: number[];
  cast: boolean;
  receive: boolean;
}

const c0 = new Color();
const colorCache = new Map<number, [number, number, number]>();
export function linear(hex: number): [number, number, number] {
  let c = colorCache.get(hex);
  if (!c) {
    c0.set(hex);
    c = [c0.r, c0.g, c0.b];
    colorCache.set(hex, c);
  }
  return c;
}

const p = new Vector3();
const q = new Vector3();

export type P3 = [number, number, number];

/** 動かない入れ物。毎コマ位置を計算し直さないようにして、中身の計算も省く */
export function still<T extends Object3D>(o: T): T {
  o.updateMatrix();
  o.matrixAutoUpdate = false;
  return o;
}

/** 細かい部品を材質と区画ごとに1つの網目へまとめ、描画回数を減らす */
export class Builder {
  private buckets = new Map<string, Bucket>();
  private ids = new Map<Material, number>();
  /** 直前に使ったまとまり。同じ所へ続けて足すことが多い */
  private last: Bucket | null = null;
  readonly extras = still(new Group());

  /** origin を渡すと、そこを原点とした小さな座標で持つ（遠い場所でも形が崩れない）。small は、升目をまたいでまとめる大きさ（頂点の番号の数） */
  constructor(private cell = 160, private origin: [number, number] = [0, 0], private small = 600) {}

  private bucket(mat: Material, x: number, z: number, cast: boolean, receive: boolean): Bucket {
    const i = Math.floor(x / this.cell);
    const j = Math.floor(z / this.cell);
    const l = this.last;
    if (l && l.mat === mat && l.i === i && l.j === j && l.cast === cast) return l;
    const id = this.idOf(mat);
    const key = `${id}|${i}|${j}|${cast ? 1 : 0}`;
    let b = this.buckets.get(key);
    if (!b) this.buckets.set(key, (b = { mat, id, i, j, pos: [], nor: [], uv: [], col: [], idx: [], cast, receive }));
    return (this.last = b);
  }

  private idOf(mat: Material) {
    let id = this.ids.get(mat);
    if (id === undefined) this.ids.set(mat, (id = this.ids.size));
    return id;
  }

  /** 平らな多角形（頂点は表から見て反時計回り）。扇形に分割する */
  poly(mat: Material, pts: P3[], o: { color?: number; uv?: (x: number, y: number, z: number) => [number, number]; uvs?: [number, number][]; cast?: boolean; receive?: boolean; normal?: P3 } = {}) {
    const [a, b2, c2] = pts;
    const b = this.bucket(mat, a[0], a[2], o.cast ?? false, o.receive ?? true);
    const base = b.pos.length / 3;
    let nx: number, ny: number, nz: number;
    if (o.normal) [nx, ny, nz] = o.normal;
    else {
      p.set(b2[0] - a[0], b2[1] - a[1], b2[2] - a[2]);
      q.set(c2[0] - a[0], c2[1] - a[1], c2[2] - a[2]);
      p.cross(q).normalize();
      nx = p.x; ny = p.y; nz = p.z;
    }
    const col = linear(o.color ?? 0xffffff);
    pts.forEach((v, i) => {
      b.pos.push(v[0], v[1], v[2]);
      b.nor.push(nx, ny, nz);
      const t = o.uvs ? o.uvs[i] : o.uv ? o.uv(v[0], v[1], v[2]) : [v[0] / 3, v[2] / 3];
      b.uv.push(t[0], t[1]);
      b.col.push(col[0], col[1], col[2]);
    });
    for (let i = 1; i < pts.length - 1; i++) b.idx.push(base, base + i, base + i + 1);
  }

  /** 頂点ごとに法線を指定した四角形（起伏のある地面用） */
  mesh(mat: Material, pts: P3[], nor: P3[], colors: P3[]) {
    const b = this.bucket(mat, pts[0][0], pts[0][2], false, true);
    const base = b.pos.length / 3;
    for (let i = 0; i < 4; i++) {
      b.pos.push(...pts[i]);
      b.nor.push(...nor[i]);
      b.uv.push(pts[i][0] / 3, pts[i][2] / 3);
      b.col.push(...colors[i]);
    }
    b.idx.push(base, base + 1, base + 2, base, base + 2, base + 3);
  }

  /** 頂点ごとに向きと色を持つ四角形（葉など） */
  card(mat: Material, pts: P3[], nor: P3[], colors: P3[], uvs: [number, number][], cast = false) {
    const b = this.bucket(mat, pts[0][0], pts[0][2], cast, true);
    const base = b.pos.length / 3;
    for (let i = 0; i < 4; i++) {
      b.pos.push(...pts[i]);
      b.nor.push(...nor[i]);
      b.uv.push(...uvs[i]);
      b.col.push(...colors[i]);
    }
    b.idx.push(base, base + 1, base + 2, base, base + 2, base + 3);
  }

  /** 先の細くなる枝や管。a と c を結ぶ */
  limb(mat: Material, a: P3, c: P3, r1: number, r2: number, color: number, seg = 6, uvLen = 1, cast = true) {
    const b = this.bucket(mat, a[0], a[2], cast, true);
    const base = b.pos.length / 3;
    const col = linear(color);
    const y = new Vector3(c[0] - a[0], c[1] - a[1], c[2] - a[2]);
    const len = y.length();
    y.divideScalar(len || 1);
    const x = new Vector3(Math.abs(y.x) > 0.8 ? 0 : 1, 0, Math.abs(y.x) > 0.8 ? 1 : 0).cross(y).normalize();
    const z = x.clone().cross(y);
    for (let i = 0; i <= seg; i++) {
      const t = (i / seg) * Math.PI * 2;
      const cs = Math.cos(t);
      const sn = Math.sin(t);
      const nx = x.x * cs + z.x * sn;
      const ny = x.y * cs + z.y * sn;
      const nz = x.z * cs + z.z * sn;
      b.pos.push(a[0] + nx * r1, a[1] + ny * r1, a[2] + nz * r1, c[0] + nx * r2, c[1] + ny * r2, c[2] + nz * r2);
      b.nor.push(nx, ny, nz, nx, ny, nz);
      b.uv.push((i / seg) * 2, 0, (i / seg) * 2, len * uvLen);
      b.col.push(...col, ...col);
      if (i < seg) {
        const k = base + i * 2;
        b.idx.push(k, k + 2, k + 1, k + 1, k + 2, k + 3);
      }
    }
  }

  /** 既存の形を変換して追加する */
  geo(mat: Material, g: BufferGeometry, m: Matrix4, color = 0xffffff, cast = true, receive = true) {
    const pos = g.getAttribute('position');
    const nor = g.getAttribute('normal');
    const uv = g.getAttribute('uv');
    const vc = g.getAttribute('color');
    const b = this.bucket(mat, m.elements[12], m.elements[14], cast, receive);
    const base = b.pos.length / 3;
    const col = linear(color);
    for (let i = 0; i < pos.count; i++) {
      p.fromBufferAttribute(pos, i).applyMatrix4(m);
      q.fromBufferAttribute(nor, i).transformDirection(m);
      b.pos.push(p.x, p.y, p.z);
      b.nor.push(q.x, q.y, q.z);
      b.uv.push(uv ? uv.getX(i) : 0, uv ? uv.getY(i) : 0);
      if (vc) b.col.push(vc.getX(i) * col[0], vc.getY(i) * col[1], vc.getZ(i) * col[2]);
      else b.col.push(col[0], col[1], col[2]);
    }
    if (g.index) for (let i = 0; i < g.index.count; i++) b.idx.push(base + g.index.getX(i));
    else for (let i = 0; i < pos.count; i++) b.idx.push(base + i);
  }

  /** 直方体。(x, z) は中心、y は底面。uvScale を渡すと壁の模様を実寸で繰り返す */
  box(mat: Material, x: number, y: number, z: number, w: number, h: number, d: number, o: { rot?: number; color?: number; cast?: boolean; wallUv?: number; top?: boolean; bottom?: boolean } = {}) {
    const cs = Math.cos(o.rot ?? 0);
    const sn = Math.sin(o.rot ?? 0);
    const at = (lx: number, ly: number, lz: number): P3 => [x + lx * cs + lz * sn, y + ly, z - lx * sn + lz * cs];
    const hw = w / 2;
    const hd = d / 2;
    const u = o.wallUv ?? 0;
    const cast = o.cast ?? true;
    const side = (a: [number, number], b: [number, number], len: number) => {
      const uw = u ? Math.max(1, Math.round(len / u)) / 4 : 1;
      const uh = u ? Math.max(1, Math.round(h / 3)) / 4 : 1;
      this.poly(mat, [at(a[0], 0, a[1]), at(b[0], 0, b[1]), at(b[0], h, b[1]), at(a[0], h, a[1])], {
        color: o.color, cast, uvs: [[0, 0], [uw, 0], [uw, uh], [0, uh]],
      });
    };
    side([-hw, hd], [hw, hd], w);
    side([hw, -hd], [-hw, -hd], w);
    side([hw, hd], [hw, -hd], d);
    side([-hw, -hd], [-hw, hd], d);
    if (o.top !== false) this.poly(mat, [at(-hw, h, hd), at(hw, h, hd), at(hw, h, -hd), at(-hw, h, -hd)], { color: o.color, cast, uvs: [[0, 0], [0.01, 0], [0.01, 0.01], [0, 0.01]] });
    if (o.bottom) this.poly(mat, [at(-hw, 0, -hd), at(hw, 0, -hd), at(hw, 0, hd), at(-hw, 0, hd)], { color: o.color, cast, uvs: [[0, 0], [0.01, 0], [0.01, 0.01], [0, 0.01]] });
  }

  /** 柱。(x, y, z) は底面の中心 */
  pole(mat: Material, x: number, y: number, z: number, r: number, h: number, color: number, r2 = r, seg = 7) {
    const b = this.bucket(mat, x, z, true, true);
    const base = b.pos.length / 3;
    const col = linear(color);
    for (let i = 0; i <= seg; i++) {
      const a = (i / seg) * Math.PI * 2;
      const c = Math.cos(a);
      const s = Math.sin(a);
      b.pos.push(x + c * r, y, z + s * r, x + c * r2, y + h, z + s * r2);
      b.nor.push(c, 0, s, c, 0, s);
      b.uv.push(i / seg, 0, i / seg, 1);
      b.col.push(...col, ...col);
      if (i < seg) {
        const k = base + i * 2;
        b.idx.push(k, k + 1, k + 2, k + 1, k + 3, k + 2);
      }
    }
  }

  /** 2点を結ぶ角材（標識の腕木、電線など） */
  beam(mat: Material, a: P3, b: P3, t: number, color: number, cast = true) {
    const dx = b[0] - a[0];
    const dy = b[1] - a[1];
    const dz = b[2] - a[2];
    const len = Math.hypot(dx, dy, dz);
    const z = new Vector3(dx, dy, dz).divideScalar(len);
    const x = new Vector3(0, 1, 0).cross(z);
    if (x.lengthSq() < 1e-6) x.set(1, 0, 0);
    x.normalize();
    const y = z.clone().cross(x);
    const h = t / 2;
    const at = (o: P3, sx: number, sy: number): P3 => [o[0] + x.x * sx + y.x * sy, o[1] + x.y * sx + y.y * sy, o[2] + x.z * sx + y.z * sy];
    const ring: [number, number][] = [[-h, -h], [h, -h], [h, h], [-h, h]];
    for (let i = 0; i < 4; i++) {
      const [s1, t1] = ring[i];
      const [s2, t2] = ring[(i + 1) % 4];
      this.poly(mat, [at(a, s1, t1), at(a, s2, t2), at(b, s2, t2), at(b, s1, t1)], { color, cast });
    }
  }

  /** 1つの材質ぶんの形だけを取り出す（車の部品用） */
  take(mat: Material): BufferGeometry {
    const g = new BufferGeometry();
    const all = [...this.buckets.values()].filter((b) => b.mat === mat);
    const pos: number[] = [];
    const nor: number[] = [];
    const uv: number[] = [];
    const col: number[] = [];
    const idx: number[] = [];
    for (const b of all) {
      const base = pos.length / 3;
      for (const v of b.pos) pos.push(v);
      for (const v of b.nor) nor.push(v);
      for (const v of b.uv) uv.push(v);
      for (const v of b.col) col.push(v);
      for (const v of b.idx) idx.push(v + base);
    }
    g.setAttribute('position', new BufferAttribute(new Float32Array(pos), 3));
    g.setAttribute('normal', new BufferAttribute(new Float32Array(nor), 3));
    g.setAttribute('uv', new BufferAttribute(new Float32Array(uv), 2));
    g.setAttribute('color', new BufferAttribute(new Float32Array(col), 3));
    g.setIndex(idx);
    return g;
  }

  /** 小さなまとまりを、区画をまたいで1つにする。影のない画質では、影の有無も区別しない */
  private *pack() {
    const out: Bucket[] = [];
    const open = new Map<string, Bucket>();
    const flat = getQuality() === 'low';
    for (const b of this.buckets.values()) {
      if (!b.idx.length) continue;
      const slot = slotOf(b.mat);
      if (slot) {
        // 看板は、大きな絵にまとめた材質に替える
        for (let i = 0; i < b.uv.length; i += 2) {
          b.uv[i] = slot.u + b.uv[i] * slot.w;
          b.uv[i + 1] = slot.v + b.uv[i + 1] * slot.h;
        }
        b.mat = slot.mat;
        b.id = this.idOf(slot.mat);
      }
      const small = b.idx.length < this.small;
      const k = `${b.id}|${small ? '' : `${b.i}|${b.j}`}|${flat || b.cast ? 1 : 0}`;
      const to = open.get(k);
      if (!to || to.idx.length > 60000) {
        open.set(k, b);
        out.push(b);
        continue;
      }
      yield;
      const base = to.pos.length / 3;
      for (const f of ['pos', 'nor', 'uv', 'col'] as const) for (const v of b[f]) to[f].push(v);
      for (const v of b.idx) to.idx.push(v + base);
    }
    return out;
  }

  finish(root: Group) {
    for (const _ of this.steps(root)) { /* 一度に作る */ }
  }

  /** 1つずつ作る。長い道では、少しずつ何コマかに分けて進める */
  *steps(root: Group) {
    const [ox, oz] = this.origin;
    for (const b of yield* this.pack()) {
      if (ox || oz) for (let i = 0; i < b.pos.length; i += 3) {
        b.pos[i] -= ox;
        b.pos[i + 2] -= oz;
      }
      const g = new BufferGeometry();
      g.setAttribute('position', new BufferAttribute(new Float32Array(b.pos), 3));
      g.setAttribute('normal', new BufferAttribute(new Float32Array(b.nor), 3));
      g.setAttribute('uv', new BufferAttribute(new Float32Array(b.uv), 2));
      if ((b.mat as { vertexColors?: boolean }).vertexColors) g.setAttribute('color', new BufferAttribute(new Float32Array(b.col), 3));
      g.setIndex(b.idx);
      g.computeBoundingSphere();
      g.boundingSphere ??= new Sphere();
      const m = new Mesh(g, b.mat);
      m.renderOrder = orderOf(b.mat);
      m.castShadow = b.cast;
      m.receiveShadow = b.receive;
      m.position.set(ox, 0, oz);
      m.updateMatrix();
      m.matrixAutoUpdate = false;
      root.add(m);
      yield;
    }
    root.add(this.extras);
    this.buckets.clear();
    this.last = null;
  }
}

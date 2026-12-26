import { BufferAttribute, BufferGeometry, Color, Float32BufferAttribute, Group, InterleavedBuffer, InterleavedBufferAttribute, Matrix4, Mesh, Sphere, Vector3, type Material, type Object3D } from 'three';
import { getQuality, HAND, orderOf } from './materials';
import { slotOf } from './sign-sheet';

type Nums = Float32Array | Uint32Array | Int16Array;

/** 足りなくなったら広げる、数の並び。ふつうの配列より小さく、まとめて手放せる */
class Row<T extends Nums> {
  n = 0;
  constructor(public a: T) {}
  room(more: number) {
    if (this.n + more <= this.a.length) return;
    const to = new (this.a.constructor as new (n: number) => T)(Math.max(this.n + more, this.a.length * 2));
    to.set(this.a.subarray(0, this.n) as never);
    this.a = to;
  }
  add(o: Row<T>) {
    this.room(o.n);
    this.a.set(o.a.subarray(0, o.n) as never, this.n);
    this.n += o.n;
  }
}

/** 材質と升目ごとの、頂点のまとまり */
class Bucket {
  pos = new Row(new Float32Array(72));
  /** 1.0 = 32767 */
  nor = new Row(new Int16Array(72));
  uv = new Row(new Float32Array(48));
  col = new Row(new Float32Array(72));
  idx = new Row(new Uint32Array(36));
  constructor(public mat: Material, public id: number, readonly i: number, readonly j: number, readonly cast: boolean, readonly receive: boolean, private ox: number, private oz: number) {}

  /** いまの頂点の数 */
  get size() {
    return this.pos.n / 3;
  }
  vert(x: number, y: number, z: number, nx: number, ny: number, nz: number, u: number, v: number, r: number, g: number, b: number) {
    const { pos, nor, uv, col } = this;
    pos.room(3);
    pos.a[pos.n++] = x - this.ox;
    pos.a[pos.n++] = y;
    pos.a[pos.n++] = z - this.oz;
    nor.room(3);
    nor.a[nor.n++] = Math.round(nx * 32767);
    nor.a[nor.n++] = Math.round(ny * 32767);
    nor.a[nor.n++] = Math.round(nz * 32767);
    uv.room(2);
    uv.a[uv.n++] = u;
    uv.a[uv.n++] = v;
    col.room(3);
    col.a[col.n++] = r;
    col.a[col.n++] = g;
    col.a[col.n++] = b;
  }
  tri(a: number, b: number, c: number) {
    const { idx } = this;
    idx.room(3);
    idx.a[idx.n++] = a;
    idx.a[idx.n++] = b;
    idx.a[idx.n++] = c;
  }
  join(o: Bucket) {
    const base = this.size;
    this.pos.add(o.pos);
    this.nor.add(o.nor);
    this.uv.add(o.uv);
    this.col.add(o.col);
    const at = this.idx.n;
    this.idx.add(o.idx);
    for (let i = at; i < this.idx.n; i++) this.idx.a[i] += base;
  }
}

/** GPU へ送ったら、手元の控えを手放す形にする。描画の仕組みが作り直されたときは、場所ごと作り直す */
export function lend<T extends BufferGeometry>(g: T): T {
  const drop = function (this: { array: unknown }) { this.array = new Uint8Array(0); };
  for (const a of [g.index, ...Object.values(g.attributes)]) {
    if (!a) continue;
    if (a instanceof InterleavedBufferAttribute) a.data.onUpload(drop as () => void);
    else (a as BufferAttribute).onUpload(drop as () => void);
  }
  return g;
}

/** 色。明るさの段が見えない細かさのまま、小さい形にする。GPU が読みやすいよう、4つずつ並べる */
function shades(col: Row<Float32Array>) {
  const n = col.n / 3;
  const a = new Uint16Array(n * 4);
  for (let i = 0; i < n; i++) for (let k = 0; k < 3; k++) {
    const v = col.a[i * 3 + k];
    // 1 を超える明るい色は、小さい形では表せない
    if (!(v >= 0 && v <= 1)) return new BufferAttribute(col.a.slice(0, col.n), 3);
    a[i * 4 + k] = Math.round(v * 65535);
  }
  return new InterleavedBufferAttribute(new InterleavedBuffer(a, 4), 3, 0, true);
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
  constructor(private cell = 160, private origin: [number, number] = [0, 0], private small = HAND ? 2400 : 600) {
    // スマホは、三角形の数よりも、描く回数のほうが重い
    if (HAND && cell >= 150 && cell < 1000) this.cell = cell * 1.5;
  }

  private bucket(mat: Material, x: number, z: number, cast: boolean, receive: boolean): Bucket {
    const i = Math.floor(x / this.cell);
    const j = Math.floor(z / this.cell);
    const l = this.last;
    if (l && l.mat === mat && l.i === i && l.j === j && l.cast === cast) return l;
    const id = this.idOf(mat);
    const key = `${id}|${i}|${j}|${cast ? 1 : 0}`;
    let b = this.buckets.get(key);
    if (!b) this.buckets.set(key, (b = new Bucket(mat, id, i, j, cast, receive, ...this.origin)));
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
    const base = b.size;
    let nx: number, ny: number, nz: number;
    if (o.normal) [nx, ny, nz] = o.normal;
    else {
      p.set(b2[0] - a[0], b2[1] - a[1], b2[2] - a[2]);
      q.set(c2[0] - a[0], c2[1] - a[1], c2[2] - a[2]);
      p.cross(q).normalize();
      nx = p.x; ny = p.y; nz = p.z;
    }
    const col = linear(o.color ?? 0xffffff);
    for (let i = 0; i < pts.length; i++) {
      const v = pts[i];
      const t = o.uvs ? o.uvs[i] : o.uv?.(v[0], v[1], v[2]);
      b.vert(v[0], v[1], v[2], nx, ny, nz, t ? t[0] : v[0] / 3, t ? t[1] : v[2] / 3, col[0], col[1], col[2]);
    }
    for (let i = 1; i < pts.length - 1; i++) b.tri(base, base + i, base + i + 1);
  }

  /** 頂点ごとに法線を指定した四角形（起伏のある地面用） */
  mesh(mat: Material, pts: P3[], nor: P3[], colors: P3[]) {
    const b = this.bucket(mat, pts[0][0], pts[0][2], false, true);
    const base = b.size;
    for (let i = 0; i < 4; i++) {
      b.vert(...pts[i], ...nor[i], pts[i][0] / 3, pts[i][2] / 3, ...colors[i]);
    }
    b.tri(base, base + 1, base + 2);
    b.tri(base, base + 2, base + 3);
  }

  /** 頂点ごとに向きと色を持つ四角形（葉など） */
  card(mat: Material, pts: P3[], nor: P3[], colors: P3[], uvs: [number, number][], cast = false) {
    const b = this.bucket(mat, pts[0][0], pts[0][2], cast, true);
    const base = b.size;
    for (let i = 0; i < 4; i++) {
      b.vert(...pts[i], ...nor[i], ...uvs[i], ...colors[i]);
    }
    b.tri(base, base + 1, base + 2);
    b.tri(base, base + 2, base + 3);
  }

  /** 先の細くなる枝や管。a と c を結ぶ */
  limb(mat: Material, a: P3, c: P3, r1: number, r2: number, color: number, seg = 6, uvLen = 1, cast = true) {
    const b = this.bucket(mat, a[0], a[2], cast, true);
    const base = b.size;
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
      b.vert(a[0] + nx * r1, a[1] + ny * r1, a[2] + nz * r1, nx, ny, nz, (i / seg) * 2, 0, ...col);
      b.vert(c[0] + nx * r2, c[1] + ny * r2, c[2] + nz * r2, nx, ny, nz, (i / seg) * 2, len * uvLen, ...col);
      if (i < seg) {
        const k = base + i * 2;
        b.tri(k, k + 2, k + 1);
        b.tri(k + 1, k + 2, k + 3);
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
    const base = b.size;
    const col = linear(color);
    for (let i = 0; i < pos.count; i++) {
      p.fromBufferAttribute(pos, i).applyMatrix4(m);
      q.fromBufferAttribute(nor, i).transformDirection(m);
      b.vert(p.x, p.y, p.z, q.x, q.y, q.z, uv ? uv.getX(i) : 0, uv ? uv.getY(i) : 0, vc ? vc.getX(i) * col[0] : col[0], vc ? vc.getY(i) * col[1] : col[1], vc ? vc.getZ(i) * col[2] : col[2]);
    }
    const ix = g.index;
    const n = ix ? ix.count : pos.count;
    for (let i = 0; i < n; i += 3) b.tri(base + (ix ? ix.getX(i) : i), base + (ix ? ix.getX(i + 1) : i + 1), base + (ix ? ix.getX(i + 2) : i + 2));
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
    const base = b.size;
    const col = linear(color);
    for (let i = 0; i <= seg; i++) {
      const a = (i / seg) * Math.PI * 2;
      const c = Math.cos(a);
      const s = Math.sin(a);
      b.vert(x + c * r, y, z + s * r, c, 0, s, i / seg, 0, ...col);
      b.vert(x + c * r2, y + h, z + s * r2, c, 0, s, i / seg, 1, ...col);
      if (i < seg) {
        const k = base + i * 2;
        b.tri(k, k + 1, k + 2);
        b.tri(k + 1, k + 3, k + 2);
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
    const all = new Bucket(mat, 0, 0, 0, false, false, 0, 0);
    for (const b of this.buckets.values()) if (b.mat === mat) all.join(b);
    const { pos, nor, uv, col, idx } = all;
    const g = new BufferGeometry();
    g.setAttribute('position', new BufferAttribute(pos.a.slice(0, pos.n), 3));
    g.setAttribute('normal', new Float32BufferAttribute(Float32Array.from(nor.a.subarray(0, nor.n), (v) => v / 32767), 3));
    g.setAttribute('uv', new BufferAttribute(uv.a.slice(0, uv.n), 2));
    g.setAttribute('color', new BufferAttribute(col.a.slice(0, col.n), 3));
    g.setIndex([...idx.a.subarray(0, idx.n)]);
    return g;
  }

  /** 小さなまとまりを、区画をまたいで1つにする。影のない画質では、影の有無も区別しない */
  private *pack() {
    const out: Bucket[] = [];
    const open = new Map<string, Bucket>();
    const flat = getQuality() === 'low';
    for (const b of this.buckets.values()) {
      if (!b.idx.n) continue;
      const slot = slotOf(b.mat);
      if (slot) {
        // 看板は、大きな絵にまとめた材質に替える
        const { a, n } = b.uv;
        for (let i = 0; i < n; i += 2) {
          a[i] = slot.u + a[i] * slot.w;
          a[i + 1] = slot.v + a[i + 1] * slot.h;
        }
        b.mat = slot.mat;
        b.id = this.idOf(slot.mat);
      }
      const small = b.idx.n < this.small;
      const k = `${b.id}|${small ? '' : `${b.i}|${b.j}`}|${flat || b.cast ? 1 : 0}`;
      const to = open.get(k);
      if (!to || to.idx.n > 60000) {
        open.set(k, b);
        out.push(b);
        continue;
      }
      yield;
      to.join(b);
    }
    return out;
  }

  finish(root: Group) {
    for (const _ of this.steps(root)) { /* 一度に作る */ }
  }

  /** 1つずつ作る。長い道では、少しずつ何コマかに分けて進める */
  *steps(root: Group) {
    const [ox, oz] = this.origin;
    const list = yield* this.pack();
    this.buckets.clear();
    this.last = null;
    // できた分から手放して、材料と完成品を同時に持たないようにする
    list.reverse();
    for (let b = list.pop(); b; b = list.pop()) {
      const { vertexColors, userData } = b.mat as Material & { vertexColors?: boolean };
      const { pos, nor, uv, col, idx, size } = b;
      const g = new BufferGeometry();
      g.setAttribute('position', new BufferAttribute(pos.a.slice(0, pos.n), 3));
      const N = new Int16Array(size * 4);
      for (let i = 0; i < size; i++) {
        N[i * 4] = nor.a[i * 3];
        N[i * 4 + 1] = nor.a[i * 3 + 1];
        N[i * 4 + 2] = nor.a[i * 3 + 2];
      }
      g.setAttribute('normal', new BufferAttribute(N, 4, true));
      if (!userData.flat) g.setAttribute('uv', new BufferAttribute(uv.a.slice(0, uv.n), 2));
      if (vertexColors) g.setAttribute('color', userData.exact ? new BufferAttribute(col.a.slice(0, col.n), 3) : shades(col));
      const I = idx.a.subarray(0, idx.n);
      g.setIndex(new BufferAttribute(size > 65535 ? I.slice() : Uint16Array.from(I), 1));
      g.computeBoundingSphere();
      g.boundingSphere ??= new Sphere();
      const m = new Mesh(lend(g), b.mat);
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
  }
}

import { atStation } from './ayase-site';
import { SRGBColorSpace, Texture } from 'three';
import { GRASS, ROAD, WALK, type Surface } from '../physics/ground';
import { gunzip, unpack } from './ginza-data';

// tools/route で作った、長い道のデータ。256 m 四方の区画ごとのファイルを、走りながら読み込む。

export type XZ = [number, number];

/** c は、同じ信号でまとめて動く交差点の番号 */
export interface RouteNode { x: number; z: number; h: number; signal: boolean; end: boolean; c: number; name?: string }

/** 交差点から交差点までの道。点の並びは車道の中心 */
export interface RouteEdge {
  a: number;
  b: number;
  name: string;
  x: number[];
  z: number[];
  h: number[];
  s: number[];
  len: number;
  /** 左を向く単位ベクトル */
  nx: number[];
  nz: number[];
  /** 車道の幅 */
  car: number[];
  /** 中心から、歩道も含めた道路の左右の縁まで */
  L: number[];
  R: number[];
  /** 車線の幅と、路肩の幅 */
  lw: number;
  sh: number;
  /** 右折レーンの長さ（a 側・b 側）と、広がりはじめの長さ */
  pk: [number, number];
  taper: number;
  stop: [number, number];
  flare: [number, number];
  bridge: [number, number][];
  limit: number;
  big: boolean;
  /** 車線の数。二方向の道では片側の、一方通行（a から b）では全部の数 */
  n: number;
  ow: number;
  /** 中央分離帯をはさんで並ぶ交差点の、間をつなぐ短い道 */
  inner: number;
}

/** 道の上を通る物。m 高速道路、r 線路、f 歩道橋、s 階段。h は上の面の高さ、f はわきの壁（1 左、2 右） */
export interface Over { k: 'm' | 'r' | 'f' | 's'; w: number; x: number[]; z: number[]; h: number[]; f: number[]; p: [number, number, number, number, number][] }

export interface RouteIndex {
  nodes: RouteNode[];
  edges: RouteEdge[];
  tiles: [number, number][];
  tile: number;
  /** 脇道の口：道路の縁の位置、幹線へ出る向き、道幅の半分 */
  side: [number, number, number, number, number][];
  rail: XZ[][];
  bridges: [XZ[], number][];
  stops: [number, number, string, string][];
  /** 信号機の柱 [道の番号, 端, x, z, 横の距離] */
  signals: [number, number, number, number, number][];
  over: Over[];
  /** 自転車の通るところ [道の番号, 左 0 / 右 1, 青い帯 1 / 矢羽根 2, はじめ, 終わり] */
  cyc?: [number, 0 | 1, 1 | 2, number, number][];
  /** 出発する場所 [名前, 道の番号, 位置, b へ向かうなら 1] */
  spawns: [string, number, number, number][];
  v: string;
  /** 建物の写真がある区画 */
  walls?: XZ[];
}

export async function parseIndex(gz: Uint8Array): Promise<RouteIndex> {
  const o = JSON.parse(new TextDecoder().decode(await gunzip(gz)));
  const sum = (a: number[], k: number) => { let t = 0; return a.map((v) => (t += v) * k); };
  for (const e of o.edges) {
    for (const k of ['x', 'z', 'h']) e[k] = sum(e[k], 0.01);
    for (const k of ['car', 'L', 'R']) e[k] = e[k].map((v: number) => v / 20);
    const n = e.x.length;
    e.s = [0];
    for (let i = 1; i < n; i++) e.s.push(e.s[i - 1] + Math.hypot(e.x[i] - e.x[i - 1], e.z[i] - e.z[i - 1]));
    e.len = e.s[n - 1];
    e.nx = [];
    e.nz = [];
    for (let i = 0; i < n; i++) {
      const [a, b] = [Math.max(0, i - 1), Math.min(n - 1, i + 1)];
      const l = Math.hypot(e.x[b] - e.x[a], e.z[b] - e.z[a]);
      e.nx.push((e.z[b] - e.z[a]) / l);
      e.nz.push(-(e.x[b] - e.x[a]) / l);
    }
  }
  return o;
}

export interface At { x: number; z: number; h: number; lx: number; lz: number; yaw: number; car: number; L: number; R: number }

/** 道に沿って s [m] 進んだところ。lx, lz は左向き */
export function along(e: RouteEdge, s: number): At {
  s = Math.max(0, Math.min(e.len, s));
  let i = Math.min(e.s.length - 2, Math.floor((s / e.len) * (e.s.length - 1)));
  while (i > 0 && e.s[i] > s) i--;
  while (i < e.s.length - 2 && e.s[i + 1] < s) i++;
  const t = (s - e.s[i]) / (e.s[i + 1] - e.s[i]);
  const f = (a: number[]) => a[i] + (a[i + 1] - a[i]) * t;
  const [nx, nz] = [f(e.nx), f(e.nz)];
  const l = Math.hypot(nx, nz);
  return { x: f(e.x), z: f(e.z), h: f(e.h), lx: nx / l, lz: nz / l, yaw: Math.atan2(nz, -nx), car: f(e.car), L: f(e.L), R: f(e.R) };
}

const N = 65;
const SIDE = 257;

export interface Walls { get: (name: string) => ArrayLike<number>; photo: Texture }

/** 読み込んだ1区画 */
export class TileData {
  readonly x0: number;
  readonly z0: number;
  private H: Int16Array;
  private G: Int16Array;
  private fine: Uint8Array;
  /** 1 m ごとの升目で段差を表すところの番号。ないところは -1 */
  private sharp = new Int16Array(1024).fill(-1);
  private sharpH: Int16Array;
  private sharpG: Int16Array;
  private kind: Uint8Array;
  private curb: Int8Array;
  readonly names: Record<string, string>;
  /** いちばん高い水面 [cm] */
  private wet = -Infinity;
  /** 遠くで見せる、建物の写真 */
  walls: Walls | null = null;

  constructor(readonly i: number, readonly j: number, readonly size: number, readonly get: (name: string) => ArrayLike<number>, head: { names?: Record<string, string> }, public photo: Texture | null) {
    this.x0 = i * size;
    this.z0 = j * size;
    this.H = get('H') as Int16Array;
    this.G = get('G') as Int16Array;
    const bits = get('fine') as Uint8Array;
    this.fine = Uint8Array.from({ length: 1024 }, (_, k) => (bits[k >> 3] >> (7 - (k & 7))) & 1);
    (get('sharp') as Uint16Array).forEach((c, k) => { this.sharp[c] = k; });
    this.sharpH = get('sharpH') as Int16Array;
    this.sharpG = get('sharpG') as Int16Array;
    this.kind = get('kind') as Uint8Array;
    this.curb = get('curbD') as Int8Array;
    this.names = head.names ?? {};
    const L = get('watL');
    for (let k = 1; k < L.length; k += 2) this.wet = Math.max(this.wet, L[k]);
  }

  /** 描いている面と同じ高さ。升目は、段差のあるところは 1 m、道のあるところは 4 m、ほかは 8 m */
  private lerp(H: Int16Array, S: Int16Array, x: number, z: number) {
    const u = (x - this.x0) / 4;
    const v = (z - this.z0) / 4;
    const ci = Math.max(0, Math.min(31, Math.floor(u / 2)));
    const cj = Math.max(0, Math.min(31, Math.floor(v / 2)));
    const k = this.sharp[cj * 32 + ci];
    if (k >= 0) {
      const [a, b] = [x - this.x0 - ci * 8, z - this.z0 - cj * 8];
      const [i, j] = [Math.max(0, Math.min(7, Math.floor(a))), Math.max(0, Math.min(7, Math.floor(b)))];
      const [s, t] = [a - i, b - j];
      const o = k * 81 + j * 9 + i;
      return ((S[o] * (1 - s) + S[o + 1] * s) * (1 - t) + (S[o + 9] * (1 - s) + S[o + 10] * s) * t) * 0.01;
    }
    const q = this.fine[cj * 32 + ci] ? 1 : 2;
    const i = q === 2 ? ci * 2 : Math.max(0, Math.min(63, Math.floor(u)));
    const j = q === 2 ? cj * 2 : Math.max(0, Math.min(63, Math.floor(v)));
    const s = (u - i) / q;
    const t = (v - j) / q;
    const o = j * N + i;
    return ((H[o] * (1 - s) + H[o + q] * s) * (1 - t) + (H[o + q * N] * (1 - s) + H[o + q * N + q] * s) * t) * 0.01;
  }

  /** 道路の高さ（橋の上を含む）。段差は入らない */
  base = (x: number, z: number) => this.lerp(this.H, this.sharpH, x, z);
  /** 橋の下の地面の高さ */
  under = (x: number, z: number) => this.lerp(this.G, this.sharpG, x, z);

  /** 歩道の縁からの距離 [m]。歩道の上が正 */
  walk(x: number, z: number) {
    const u = Math.max(0, Math.min(SIDE - 1.001, x - this.x0));
    const v = Math.max(0, Math.min(SIDE - 1.001, z - this.z0));
    const i = Math.floor(u);
    const j = Math.floor(v);
    const [s, t] = [u - i, v - j];
    const o = j * SIDE + i;
    const c = this.curb;
    return ((c[o] * (1 - s) + c[o + 1] * s) * (1 - t) + (c[o + SIDE] * (1 - s) + c[o + SIDE + 1] * s) * t) / 32;
  }

  /** 0 草 1 車道 2 歩道 3 舗装や土 */
  kindAt(x: number, z: number) {
    const i = Math.max(0, Math.min(SIDE - 1, Math.round(x - this.x0)));
    const j = Math.max(0, Math.min(SIDE - 1, Math.round(z - this.z0)));
    return this.kind[j * SIDE + i];
  }

  /** 店の前の舗装 [x, y, z, 幅の半分, 奥行きの半分, 向き] */
  readonly paved: number[][] = [];

  /** 草の生える、土の見えている所か。橋の脇と水面と、舗装した所を除く */
  bare(x: number, z: number) {
    if (this.kindAt(x, z) !== 0 || atStation(x, z)) return false;
    for (const [px, , pz, hw, hd, rot] of this.paved) {
      const [dx, dz, c, s] = [x - px, z - pz, Math.cos(rot), Math.sin(rot)];
      if (Math.abs(dx * c - dz * s) < hw && Math.abs(dx * s + dz * c) < hd) return false;
    }
    const y = this.under(x, z);
    return Math.abs(this.base(x, z) - y) < 0.3 && y * 100 > this.wet;
  }

  /** 敷地は、となりの歩道と同じ高さから、4 m かけて地面の高さへ下がる */
  lift = (x: number, z: number) => CURB * Math.max(0, Math.min(1, 1 + this.walk(x, z) / 3.5));

  height(x: number, z: number) {
    const w = this.walk(x, z);
    const k = this.kindAt(x, z);
    if (w > -0.6 && k > 0 && (k < 3 || w > 0)) {
      const t = Math.max(0, Math.min(1, (w + 0.04) / 0.2));
      return this.base(x, z) + CURB * t * t * (3 - 2 * t);
    }
    return this.base(x, z) + (k === 1 ? 0 : this.lift(x, z));
  }

  surface(x: number, z: number): Surface {
    if (this.walk(x, z) > 0.1) return WALK;
    return this.kindAt(x, z) === 0 ? GRASS : ROAD;
  }
}

export const CURB = 0.15;

/** 区画のファイルの取り寄せ方。テストではディスクから読む */
export interface RouteSource {
  /** 一覧の版。区画のファイルを、同じ版どうしで組み合わせるために使う */
  version?: string;
  index(): Promise<Uint8Array>;
  /** 店や町や路線の名前と、街路樹 */
  names(): Promise<Uint8Array>;
  /** 建物ごとの屋根の形 */
  roofs(): Promise<Uint8Array>;
  /** 地図画面の下絵 */
  map(): Promise<Uint8Array>;
  bin(i: number, j: number): Promise<Uint8Array>;
  photo(i: number, j: number): Promise<Texture | null>;
  walls(i: number, j: number): Promise<Uint8Array>;
  /** small なら、縦横を半分にして読む */
  wallPhoto(i: number, j: number, small: boolean): Promise<Texture | null>;
}

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** 公開しているサイトから取り寄せる。HTML を直接開いたときも、同じサイトのデータを使う */
export function webSource(): RouteSource {
  const home = location.protocol === 'file:' ? 'https://funame11.github.io/Driving-Simulator/' : document.baseURI;
  const pull = async (name: string) => {
    for (let n = 0; ; n++) {
      try {
        const r = await fetch(new URL(`route/${name}`, home), { signal: AbortSignal.timeout(20000) });
        if (!r.ok) throw new Error(`${r.status} ${name}`);
        return r;
      } catch (e) {
        if (n >= 3) throw e;
        await wait(500 * 2 ** n);
      }
    }
  };
  const bytes = async (name: string) => new Uint8Array(await (await pull(name)).arrayBuffer());
  const image = async (name: string, small: boolean) => {
    const blob = await (await pull(name)).blob();
    let im = await createImageBitmap(blob);
    if (small) {
      const big = im;
      im = await createImageBitmap(big, { resizeWidth: big.width / 2, resizeHeight: big.height / 2, resizeQuality: 'medium' });
      big.close();
    }
    const t = new Texture<ImageBitmap>(im);
    t.colorSpace = SRGBColorSpace;
    t.flipY = false;
    t.anisotropy = 4;
    t.needsUpdate = true;
    t.onUpdate = () => im.close();
    return t;
  };
  const src: RouteSource = {
    index: () => bytes('index.bin'),
    names: () => bytes(`names.bin?v=${src.version}`),
    roofs: () => bytes(`roof.bin?v=${src.version}`),
    map: () => bytes(`map.bin?v=${src.version}`),
    bin: (i, j) => bytes(`${i}_${j}.bin?v=${src.version}`),
    photo: (i, j) => image(`${i}_${j}.webp?v=${src.version}`, false),
    walls: (i, j) => bytes(`${i}_${j}.wall.bin?v=${src.version}`),
    wallPhoto: (i, j, small) => image(`${i}_${j}.wall.webp?v=${src.version}`, small),
  };
  return src;
}

/** 建物ごとの屋根。区画の番号から [形, 高さ, 軒, ずれ] の並びを引く（tools/route/roof.py） */
export type Roofs = Map<string, ArrayLike<number>>;
export async function parseRoofs(gz: Uint8Array): Promise<Roofs> {
  const { get } = await unpack(gz);
  const [at, all] = [get('at'), get('roof') as Uint8Array];
  const out: Roofs = new Map();
  for (let i = 0, n = 0; i < at.length; i += 3) out.set(`${at[i]},${at[i + 1]}`, all.subarray(n, (n += at[i + 2] * 4)));
  return out;
}

export async function loadTile(src: RouteSource, i: number, j: number, size: number, walls = false, small = false) {
  // 建物の写真は飾りなので、取り寄せられなくても街は作る
  const extra = walls ? Promise.all([src.walls(i, j).then((b) => unpack(b)), src.wallPhoto(i, j, small)]).catch(() => null) : null;
  const [bin, photo] = await Promise.all([src.bin(i, j), src.photo(i, j)]);
  const { head, get } = await unpack<{ names?: Record<string, string> }>(bin);
  const t = new TileData(i, j, size, get, head, photo);
  const w = await extra;
  if (w?.[1]) t.walls = { get: w[0].get, photo: w[1] };
  return t;
}

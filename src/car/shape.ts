import {
  BufferGeometry, CircleGeometry, ClampToEdgeWrapping, CylinderGeometry, DoubleSide, Float32BufferAttribute, LatheGeometry, Matrix4, TorusGeometry, Vector2, Vector3,
  type MeshLambertMaterial, type MeshStandardMaterial,
} from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import type { CarSpec } from '../physics/specs';
import { canvasTexture, getQuality, HAND, mat } from '../world/materials';
import { ATLAS, paintSkin, SWATCH, type Swatch } from './skin';

type Lit = MeshStandardMaterial | MeshLambertMaterial;

/** なめらかな最大・最小。k は角の丸みの大きさ */
const smax = (a: number, b: number, k: number) => {
  const h = Math.max(k - Math.abs(a - b), 0) / k;
  return Math.max(a, b) + h * h * k * 0.25;
};
const smin = (a: number, b: number, k: number) => -smax(-a, -b, k);
const clamp = (v: number, a: number, b: number) => Math.max(a, Math.min(b, v));

/** 点を通る、波打たない曲線 */
function curve(pts: [number, number][]) {
  const n = pts.length;
  const d = pts.slice(1).map((p, i) => (p[1] - pts[i][1]) / (p[0] - pts[i][0]));
  const m = pts.map((_, i) => (i === 0 ? d[0] : i === n - 1 ? d[n - 2] : d[i - 1] * d[i] <= 0 ? 0 : (2 * d[i - 1] * d[i]) / (d[i - 1] + d[i])));
  return (x: number) => {
    if (x <= pts[0][0]) return pts[0][1] + m[0] * (x - pts[0][0]);
    if (x >= pts[n - 1][0]) return pts[n - 1][1] + m[n - 1] * (x - pts[n - 1][0]);
    let i = 0;
    while (x > pts[i + 1][0]) i++;
    const h = pts[i + 1][0] - pts[i][0];
    const t = (x - pts[i][0]) / h;
    const u = 1 - t;
    return u * u * (1 + 2 * t) * pts[i][1] + t * u * u * h * m[i] + t * t * (3 - 2 * t) * pts[i + 1][1] - t * t * u * h * m[i + 1];
  };
}

/** 車体の寸法を、車の座標系（前が -z）で扱うための道具。s は前端からの距離 */
export class BodyFrame {
  readonly z0: number;
  readonly hw: number;
  readonly L: number;
  readonly truck: boolean;
  /** 車体（トラックは運転台）の後端 */
  readonly end: number;
  readonly arch: number;
  private top: (s: number) => number;
  private nose: (y: number) => number;
  private tail: (y: number) => number;
  private section: (y: number) => number;

  constructor(readonly spec: CarSpec) {
    const b = spec.body;
    this.z0 = -spec.frontOverhang - spec.wheelbase / 2;
    this.hw = spec.width / 2;
    this.L = spec.length;
    this.truck = b.style === 'truck';
    this.end = this.truck ? b.rearBaseS + 0.04 : this.L;
    this.arch = spec.tireRadius + (b.style === 'suv' ? 0.06 : 0.045);
    const c = spec.clearance;
    const n = b.noseH;
    const belt = (b.cowlH + b.rearBaseH) / 2;
    this.top = this.truck
      ? curve([[0, b.cowlH - 0.02], [1, b.cowlH], [2, b.cowlH]])
      : curve([
          [0, n - 0.1], [0.22, n + 0.005], [b.cowlS * 0.55, n + (b.cowlH - n) * 0.68], [b.cowlS, b.cowlH],
          [(b.cowlS + b.rearBaseS) / 2, belt], [b.rearBaseS, b.rearBaseH],
          ...(this.L - b.rearBaseS > 0.3 ? [[this.L - 0.12, b.tailH + 0.012], [this.L, b.tailH - 0.02]] : [[this.L + 0.05, b.tailH]]) as [number, number][],
        ]);
    this.nose = this.truck
      ? curve([[c, 0.06], [0.4, 0], [0.8, 0.01], [b.cowlH, 0.05]])
      : curve([[c, 0.13], [c + 0.1, 0.035], [b.style === 'coupe' ? 0.36 : 0.46, 0], [n - (b.style === 'coupe' ? 0.12 : 0.18), b.style === 'coupe' ? 0.045 : 0.022], [n, b.style === 'box' || b.style === 'van' ? 0.07 : 0.13], [n + 0.1, 0.2]]);
    this.tail = this.truck ? () => 0 : curve([[c, 0.16], [c + 0.14, 0.03], [0.5, 0], [0.66, 0.012], [b.tailH - 0.12, 0.05], [b.tailH, 0.035], [b.tailH + 0.1, 0.07]]);
    this.section = curve([[c, 0.055], [c + 0.12, 0.022], [0.5, 0.002], [belt - 0.27, 0.012], [belt - 0.17, 0.004], [belt - 0.05, 0.03], [belt + 0.05, 0.055]]);
  }
  z(s: number) {
    return this.z0 + s;
  }
  /** 上から見た丸み（前後の端で細くなる） */
  plan(s: number) {
    const f = Math.max(0, (0.75 - s) / 0.75);
    const r = Math.max(0, (s - this.L + 0.7) / 0.7);
    return this.truck ? 1 - 0.035 * f * f : 1 - 0.105 * f ** 2.2 - 0.07 * r ** 2.2;
  }
  /** 前後の面を上から見た丸み。端ほど内側へ引っ込む量 [m] */
  bow(s: number, x: number) {
    const st = this.spec.body.style;
    const e = (x / this.hw) ** 2;
    const f = Math.max(0, 1 - s / 0.9);
    const r = Math.max(0, 1 - (this.L - s) / 0.6);
    const kf = st === 'truck' ? 0.05 : st === 'box' ? 0.1 : st === 'van' ? 0.15 : 0.2;
    return e * (kf * f ** 1.3 - (st === 'truck' ? 0 : st === 'box' || st === 'van' ? 0.05 : 0.11) * r);
  }
  /** 窓より上の半幅。高さ y での値 */
  cabinHalf(y: number) {
    const b = this.spec.body;
    const base = Math.min(b.cowlH, b.rearBaseH);
    const t = (y - base) / (this.spec.height - base);
    return this.hw - 0.045 - b.tumble * clamp(t, 0, 1) ** 1.25;
  }
  /** 屋根の高さ（中央が少し高い） */
  get roof() {
    return this.spec.height - 0.015;
  }
  /** フロントガラスと後ろの窓の、側面から見た位置 */
  screenF(y: number) {
    const b = this.spec.body;
    return b.cowlS + ((b.roofFrontS - b.cowlS) * (y - b.cowlH)) / (this.roof - b.cowlH);
  }
  screenR(y: number) {
    const b = this.spec.body;
    return b.rearBaseS + ((b.roofRearS - b.rearBaseS) * (y - b.rearBaseH)) / (this.roof - b.rearBaseH);
  }
  belt(s: number) {
    const b = this.spec.body;
    return b.cowlH + ((b.rearBaseH - b.cowlH) * (s - b.cowlS)) / (b.rearBaseS - b.cowlS);
  }
  roofAt(s: number) {
    const b = this.spec.body;
    const m = b.roofFrontS + (b.roofRearS - b.roofFrontS) * 0.42;
    const half = s < m ? m - b.roofFrontS : b.roofRearS - m;
    return this.spec.height - 0.05 * ((s - m) / half) ** 2 * (b.style === 'box' || b.style === 'van' || this.truck ? 0.5 : 1);
  }

  /** 前後位置 s だけ、高さ y だけで決まる値。網を作るときは同じ値を何度も使うので、覚えておく */
  private bs = { s: NaN, plan: 0, top: 0, bump: 0, roof: 0, f: 0 };
  private bh = { y: NaN, section: 0, nose: 0, tail: 0, cabin: 0, front: 0, rear: 0 };
  private bf = { y: NaN, s: NaN, flare: 0 };
  private atS(s: number) {
    const c = this.bs;
    if (c.s === s) return c;
    const b = this.spec.body;
    c.s = s;
    c.plan = this.hw * this.plan(s);
    c.top = this.top(s);
    c.bump = s < b.cowlS ? clamp(s / 0.5, 0, 1) : 0;
    c.roof = this.roofAt(s);
    c.f = 0.02 * clamp(1 - (s - b.cowlS) / 0.8, 0, 1);
    return c;
  }
  private atY(y: number) {
    const c = this.bh;
    if (c.y === y) return c;
    c.y = y;
    c.section = this.section(y);
    c.nose = this.nose(y);
    c.tail = this.tail(y);
    c.cabin = this.cabinHalf(y);
    c.front = this.screenF(y);
    c.rear = this.screenR(y);
    return c;
  }
  /** タイヤのまわりのふくらみ */
  private flare(y: number, s: number) {
    const c = this.bf;
    if (c.y === y && c.s === s) return c.flare;
    let flare = 0;
    if (!this.truck) for (const a of [this.spec.frontOverhang, this.spec.frontOverhang + this.spec.wheelbase]) {
      const r = Math.hypot(s - a, y - this.spec.tireRadius) - this.arch;
      if (r < 0.16) flare = Math.max(flare, 1 - clamp(r / 0.16, 0, 1) ** 2 * (3 - 2 * clamp(r / 0.16, 0, 1)));
    }
    [c.y, c.s] = [y, s];
    return (c.flare = flare);
  }

  /** 車体下半分の表面までの距離（内側が負） */
  lower(x: number, y: number, s: number) {
    const b = this.spec.body;
    const X = Math.abs(x);
    const e = (X / this.hw) ** 2;
    const S = this.atS(s);
    const Y = this.atY(y);
    const flare = this.flare(y, s);
    const side = X - (S.plan - Y.section * (1 - flare * 0.8) - 0.006 + flare * 0.004);
    const crown = b.style === 'coupe' ? 0.03 : 0.05;
    const over = y - (S.top - crown * e + (S.bump ? 0.022 * Math.exp(-(((X / this.hw - 0.62) / 0.16) ** 2)) * S.bump : 0));
    const kf = this.truck ? 0.05 : b.style === 'box' ? 0.09 : b.style === 'van' ? 0.13 : 0.17;
    const front = Y.nose + kf * e - s;
    const rear = s - (this.end - Y.tail - (this.truck ? 0 : 0.08 * e));
    let d = smax(side, over, this.truck ? 0.05 : 0.11);
    d = smax(d, front, this.truck ? 0.13 : 0.2);
    d = smax(d, rear, this.truck ? 0.04 : 0.17);
    return smax(d, this.spec.clearance - y, 0.05);
  }
  /** フロントガラスと後ろの窓の、傾きによる距離の縮み */
  private slope: [number, number] | null = null;
  /** 窓まわりと屋根 */
  cabin(x: number, y: number, s: number) {
    const b = this.spec.body;
    const X = Math.abs(x);
    const e = (X / this.hw) ** 2;
    const [cf, cr] = (this.slope ??= [
      (this.roof - b.cowlH) / Math.hypot(this.roof - b.cowlH, b.roofFrontS - b.cowlS),
      (this.roof - b.rearBaseH) / Math.hypot(this.roof - b.rearBaseH, b.roofRearS - b.rearBaseS),
    ]);
    const S = this.atS(s);
    const Y = this.atY(y);
    const side = (X - Y.cabin + S.f) * 0.98;
    const roof = y - (S.roof - 0.045 * e);
    const front = (Y.front + (this.truck ? 0.04 : 0.09) * e - s) * cf;
    const rear = (s - Y.rear + (this.truck ? 0 : 0.05) * e) * cr;
    let d = smax(side, roof, 0.13);
    d = smax(d, front, 0.11);
    d = smax(d, rear, 0.13);
    return smax(d, Math.min(b.cowlH, b.rearBaseH) - 0.22 - y, 0.05);
  }
  field = (x: number, y: number, s: number) => smin(this.lower(x, y, s), this.cabin(x, y, s), 0.045);
}

type Field = (x: number, y: number, s: number) => number;
const grad = (f: Field, x: number, y: number, s: number, h = 0.006): [number, number, number] => {
  // 高さと前後の位置ごとの値を使い回せる順に求める
  const c = f(x, y, s + h) - f(x, y, s - h);
  const a = f(x + h, y, s) - f(x - h, y, s);
  const b = f(x, y + h, s) - f(x, y - h, s);
  const l = Math.hypot(a, b, c) || 1;
  return [a / l, b / l, c / l];
};

interface Net { pos: number[]; nor: number[]; quads: [number, number, number, number][] }

/** 距離の式から、表面の網を作る */
function net(f: Field, lo: [number, number, number], hi: [number, number, number], cell: [number, number, number]): Net {
  const n = [0, 1, 2].map((i) => Math.max(2, Math.round((hi[i] - lo[i]) / cell[i])));
  if (n[0] % 2) n[0]++;
  const at = (i: number, k: number) => lo[k] + ((hi[k] - lo[k]) * i) / n[k];
  const [nx, ny, ns] = n;
  const id = (i: number, j: number, k: number) => (k * (ny + 1) + j) * (nx + 1) + i;
  const v = new Float32Array((nx + 1) * (ny + 1) * (ns + 1));
  const put = (i: number, j: number, k: number, d: number) => { v[id(i, j, k)] = v[id(nx - i, j, k)] = d; };
  // 表面から遠いかたまりは、内か外かだけ分かればよいので、1点だけ調べる。左右は対称
  const B = 4;
  const far = Math.hypot(cell[0], cell[1], cell[2]) * B * 0.75 + 0.06;
  const done = new Uint8Array(v.length);
  for (let k = 0; k < ns; k += B) for (let j = 0; j < ny; j += B) for (let i = 0; i < nx / 2; i += B) {
    const [i1, j1, k1] = [Math.min(nx / 2, i + B), Math.min(ny, j + B), Math.min(ns, k + B)];
    const mid = f((at(i, 0) + at(i1, 0)) / 2, (at(j, 1) + at(j1, 1)) / 2, (at(k, 2) + at(k1, 2)) / 2);
    const skip = Math.abs(mid) > far;
    for (let c = k; c <= k1; c++) for (let b = j; b <= j1; b++) for (let a = i; a <= i1; a++) {
      const n = id(a, b, c);
      if (done[n]) continue;
      if (skip) put(a, b, c, mid);
      else {
        done[n] = 1;
        put(a, b, c, f(at(a, 0), at(b, 1), at(c, 2)));
      }
    }
  }
  const cellId = new Int32Array(v.length).fill(-1);
  const out: Net = { pos: [], nor: [], quads: [] };
  const E = [[0, 1], [2, 3], [4, 5], [6, 7], [0, 2], [1, 3], [4, 6], [5, 7], [0, 4], [1, 5], [2, 6], [3, 7]];
  const h = cell.reduce((a, c) => Math.max(a, c), 0);
  const c = new Float64Array(8);
  for (let k = 0; k < ns; k++) for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) {
    let mask = 0;
    for (let q = 0; q < 8; q++) {
      const d = v[id(i + (q & 1), j + ((q >> 1) & 1), k + (q >> 2))];
      c[q] = d;
      if (d < 0) mask |= 1 << q;
    }
    if (mask === 0 || mask === 255) continue;
    const twin = i >= nx / 2 ? cellId[id(nx - 1 - i, j, k)] * 3 : -1;
    if (twin >= 0) {
      cellId[id(i, j, k)] = out.pos.length / 3;
      out.pos.push(-out.pos[twin], out.pos[twin + 1], out.pos[twin + 2]);
      out.nor.push(-out.nor[twin], out.nor[twin + 1], out.nor[twin + 2]);
      continue;
    }
    const p = [0, 0, 0];
    let m = 0;
    for (const [a, b] of E) {
      if ((c[a] < 0) === (c[b] < 0)) continue;
      const t = c[a] / (c[a] - c[b]);
      p[0] += (a & 1) + ((b & 1) - (a & 1)) * t;
      p[1] += ((a >> 1) & 1) + (((b >> 1) & 1) - ((a >> 1) & 1)) * t;
      p[2] += (a >> 2) + ((b >> 2) - (a >> 2)) * t;
      m++;
    }
    let [x, y, s] = [at(i + p[0] / m, 0), at(j + p[1] / m, 1), at(k + p[2] / m, 2)];
    let g = grad(f, x, y, s);
    for (let q = 0; q < 4; q++) {
      const d = clamp(f(x, y, s), -h * 0.4, h * 0.4) * 0.9;
      x -= g[0] * d;
      y -= g[1] * d;
      s -= g[2] * d;
      g = grad(f, x, y, s);
    }
    cellId[id(i, j, k)] = out.pos.length / 3;
    out.pos.push(x, y, s);
    out.nor.push(...g);
  }
  const face = (a: number, b: number, c: number, d: number, flip: boolean) => {
    if (a < 0 || b < 0 || c < 0 || d < 0) return;
    out.quads.push(flip ? [a, d, c, b] : [a, b, c, d]);
  };
  for (let k = 1; k < ns; k++) for (let j = 1; j < ny; j++) for (let i = 1; i < nx; i++) {
    const d0 = v[id(i, j, k)] < 0;
    if (d0 !== v[id(i + 1, j, k)] < 0) face(cellId[id(i, j - 1, k - 1)], cellId[id(i, j, k - 1)], cellId[id(i, j, k)], cellId[id(i, j - 1, k)], !d0);
    if (d0 !== v[id(i, j + 1, k)] < 0) face(cellId[id(i - 1, j, k - 1)], cellId[id(i - 1, j, k)], cellId[id(i, j, k)], cellId[id(i, j, k - 1)], !d0);
    if (d0 !== v[id(i, j, k + 1)] < 0) face(cellId[id(i - 1, j - 1, k)], cellId[id(i, j - 1, k)], cellId[id(i, j, k)], cellId[id(i - 1, j, k)], !d0);
  }
  return out;
}

/** 網を、絵の座標（側面・上・前・後ろの4枚）を持つ形にする */
function toGeometry(f: BodyFrame, n: Net, keep?: (x: number, y: number, s: number) => boolean) {
  const pos: number[] = [];
  const nor: number[] = [];
  const uv: number[] = [];
  const idx: number[] = [];
  const made = new Map<number, number>();
  const N = n.pos.length / 3;
  for (const q of n.quads) {
    let a = 0;
    let b = 0;
    let c = 0;
    let sm = 0;
    let ym = 0;
    for (const i of q) {
      a += Math.abs(n.nor[i * 3]);
      b += n.nor[i * 3 + 1];
      c += n.nor[i * 3 + 2];
      ym += n.pos[i * 3 + 1] / 4;
      sm += n.pos[i * 3 + 2] / 4;
    }
    if (keep && !q.every((i) => keep(n.pos[i * 3], n.pos[i * 3 + 1], n.pos[i * 3 + 2]))) continue;
    // 前後の端では、ランプがきれいに入るように前後の絵を優先する
    const end = sm < 0.45 || sm > f.end - 0.3 ? 1.35 : 1;
    // ランプのある高さでは、上からの絵を使わない
    const face = (sm < 0.34 && ym < f.spec.body.noseH - 0.01) || (sm > f.end - 0.22 && ym < f.spec.body.tailH - 0.01);
    const chart = !face && b > Math.max(a, Math.abs(c) * end) ? 1 : a > Math.abs(c) * end || b < -2.6 ? 0 : c < 0 ? 2 : 3;
    const ids = q.map((i) => {
      const key = i + chart * N;
      let o = made.get(key);
      if (o === undefined) {
        o = pos.length / 3;
        made.set(key, o);
        const [x, y, s] = [n.pos[i * 3], n.pos[i * 3 + 1], n.pos[i * 3 + 2]];
        pos.push(x, y, f.z(s));
        nor.push(n.nor[i * 3], n.nor[i * 3 + 1], n.nor[i * 3 + 2]);
        uv.push(...ATLAS.uv(chart, x, y, s));
      }
      return o;
    });
    // 短いほうの対角線で分けると、しわになりにくい
    const dist = (u: number, w: number) => Math.hypot(pos[ids[u] * 3] - pos[ids[w] * 3], pos[ids[u] * 3 + 1] - pos[ids[w] * 3 + 1], pos[ids[u] * 3 + 2] - pos[ids[w] * 3 + 2]);
    if (dist(0, 2) <= dist(1, 3)) idx.push(ids[0], ids[1], ids[2], ids[0], ids[2], ids[3]);
    else idx.push(ids[0], ids[1], ids[3], ids[1], ids[2], ids[3]);
  }
  return geometry(pos, nor, uv, idx);
}

function geometry(pos: number[], nor: number[], uv: number[], idx: number[]) {
  const g = new BufferGeometry();
  g.setAttribute('position', new Float32BufferAttribute(pos, 3));
  g.setAttribute('normal', new Float32BufferAttribute(nor, 3));
  g.setAttribute('uv', new Float32BufferAttribute(uv, 2));
  g.setIndex(idx);
  return g;
}

/** 部品を集める。色は、絵の中の色見本で指定する */
class Parts {
  list: BufferGeometry[] = [];
  constructor(readonly f: BodyFrame) {}
  add(g: BufferGeometry, sw: Swatch | null, m?: Matrix4) {
    if (m) g.applyMatrix4(m);
    if (sw) {
      const [u, v] = ATLAS.swatch(SWATCH[sw]);
      const a = g.getAttribute('uv');
      for (let i = 0; i < a.count; i++) a.setXY(i, u, v);
    }
    for (const k of Object.keys(g.attributes)) if (!['position', 'normal', 'uv'].includes(k)) g.deleteAttribute(k);
    if (!g.index) g.setIndex([...Array(g.getAttribute('position').count).keys()]);
    g.clearGroups();
    this.list.push(g);
  }
  /** (x, 下端 y, s) を中心に置く箱。r は角の丸み */
  box(sw: Swatch, x: number, y: number, s: number, w: number, h: number, d: number, r = 0.01, turn = 0) {
    const g = new RoundedBoxGeometry(w, h, d, r > 0.012 ? 2 : 1, Math.min(r, w * 0.45, h * 0.45, d * 0.45));
    this.add(g, sw, new Matrix4().makeRotationY(turn).setPosition(x, y + h / 2, this.f.z(s)));
  }
  merge() {
    return mergeGeometries(this.list)!;
  }
}

/** 表面のうち、前または後ろから見た範囲を切り出した薄い板（光るところ） */
function patch(f: BodyFrame, rear: boolean, xs: [number, number], ys: [number, number], shape?: (tx: number) => [number, number]) {
  const nx = 7;
  const ny = 3;
  const pos: number[] = [];
  const nor: number[] = [];
  const uv: number[] = [];
  const idx: number[] = [];
  for (let i = 0; i <= nx; i++) for (let j = 0; j <= ny; j++) {
    const x = xs[0] + ((xs[1] - xs[0]) * i) / nx;
    const [a, b] = shape ? shape(i / nx) : [0, 0];
    const y = ys[0] + a + ((ys[1] + b - ys[0] - a) * j) / ny;
    let s = rear ? f.end + 0.1 : -0.1;
    const step = rear ? -1 : 1;
    for (let q = 0; q < 40; q++) {
      const d = f.field(x, y, s);
      if (d < 0.0005) break;
      s += step * Math.min(0.12, d * 0.8 + 0.0005);
      if (Math.abs(s - (rear ? f.end : 0)) > 0.75) break;
    }
    const g = grad(f.field, x, y, s);
    pos.push(x + g[0] * 0.005, y + g[1] * 0.005, f.z(s + g[2] * 0.005));
    nor.push(...g);
    uv.push(i / nx, j / ny);
    if (i && j) {
      const k = i * (ny + 1) + j;
      const t = [k, k - 1, k - ny - 2, k, k - ny - 2, k - ny - 1];
      idx.push(...((xs[1] > xs[0]) === rear ? [t[0], t[2], t[1], t[3], t[5], t[4]] : t));
    }
  }
  return geometry(pos, nor, uv, idx);
}

/** 灯火の位置。絵（skin.ts）と、光る板（ここ）の両方で使う */
export interface LampPlan {
  /** 前照灯の外形 [|x|, y] を外回りに */
  head: [number, number][];
  beam: { x: number; y: number; r: number }[];
  drl: [number, number][];
  blinkF: [number, number, number, number];
  tail: [number, number, number, number];
  blinkR: [number, number, number, number];
  back: [number, number, number, number];
}
export function lampPlan(f: BodyFrame): LampPlan {
  const { spec, hw } = f;
  const b = spec.body;
  const n = b.noseH;
  const W = hw * 0.985;
  switch (b.style) {
    case 'truck':
      return { head: [[0.5, 0.62], [W, 0.62], [W, 0.82], [0.5, 0.8]], beam: [{ x: 0.6, y: 0.715, r: 0.062 }], drl: [[0.52, 0.64], [0.7, 0.64]], blinkF: [0.7, 0.645, 0.8, 0.79], tail: [0.55, 0.5, 0.72, 0.6], blinkR: [0.73, 0.5, 0.82, 0.6], back: [0.44, 0.5, 0.53, 0.6] };
    case 'box':
      return { head: [[hw - 0.33, n - 0.25], [W, n - 0.24], [W, n - 0.04], [hw - 0.31, n - 0.06]], beam: [{ x: hw - 0.225, y: n - 0.145, r: 0.05 }], drl: [[hw - 0.315, n - 0.225], [hw - 0.05, n - 0.22], [hw - 0.04, n - 0.07]], blinkF: [hw - 0.15, n - 0.2, hw - 0.055, n - 0.09], tail: [hw - 0.2, b.tailH - 0.3, hw - 0.04, b.tailH - 0.06], blinkR: [hw - 0.2, b.tailH - 0.39, hw - 0.04, b.tailH - 0.31], back: [hw - 0.2, b.tailH - 0.47, hw - 0.04, b.tailH - 0.4] };
    case 'van':
      return { head: [[hw - 0.42, n - 0.22], [W, n - 0.17], [W, n - 0.03], [hw - 0.4, n - 0.11]], beam: [{ x: hw - 0.31, y: n - 0.155, r: 0.036 }, { x: hw - 0.2, y: n - 0.137, r: 0.036 }], drl: [[hw - 0.41, n - 0.205], [hw - 0.03, n - 0.16]], blinkF: [hw - 0.4, n - 0.127, hw - 0.1, n - 0.1], tail: [hw - 0.17, b.tailH - 0.34, hw - 0.03, b.tailH + 0.02], blinkR: [hw - 0.17, b.tailH - 0.42, hw - 0.03, b.tailH - 0.35], back: [hw - 0.17, b.tailH - 0.49, hw - 0.03, b.tailH - 0.43] };
    case 'suv':
      return { head: [[hw - 0.45, n - 0.19], [W, n - 0.2], [W, n - 0.05], [hw - 0.43, n - 0.09]], beam: [{ x: hw - 0.33, y: n - 0.14, r: 0.034 }, { x: hw - 0.22, y: n - 0.135, r: 0.034 }], drl: [[hw - 0.435, n - 0.175], [hw - 0.12, n - 0.185], [hw - 0.1, n - 0.075]], blinkF: [hw - 0.42, n - 0.1, hw - 0.13, n - 0.082], tail: [hw - 0.4, b.tailH - 0.17, hw - 0.04, b.tailH - 0.09], blinkR: [hw - 0.23, b.tailH - 0.235, hw - 0.04, b.tailH - 0.18], back: [hw - 0.4, b.tailH - 0.235, hw - 0.25, b.tailH - 0.18] };
    case 'coupe':
      return { head: [[hw - 0.44, n - 0.19], [W, n - 0.13], [W, n + 0.005], [hw - 0.42, n - 0.1]], beam: [{ x: hw - 0.3, y: n - 0.115, r: 0.037 }], drl: [[hw - 0.42, n - 0.175], [hw - 0.18, n - 0.15], [hw - 0.06, n - 0.03]], blinkF: [hw - 0.2, n - 0.125, hw - 0.09, n - 0.075], tail: [hw - 0.42, b.tailH - 0.2, hw - 0.05, b.tailH - 0.1], blinkR: [hw - 0.4, b.tailH - 0.245, hw - 0.18, b.tailH - 0.21], back: [hw - 0.16, b.tailH - 0.245, hw - 0.06, b.tailH - 0.21] };
    case 'sedan':
      return { head: [[hw - 0.45, n - 0.2], [W, n - 0.15], [W, n - 0.01], [hw - 0.42, n - 0.09]], beam: [{ x: hw - 0.33, y: n - 0.14, r: 0.036 }, { x: hw - 0.21, y: n - 0.12, r: 0.034 }], drl: [[hw - 0.43, n - 0.185], [hw - 0.1, n - 0.155], [hw - 0.05, n - 0.05]], blinkF: [hw - 0.4, n - 0.098, hw - 0.14, n - 0.07], tail: [hw - 0.38, b.tailH - 0.19, hw - 0.04, b.tailH - 0.09], blinkR: [hw - 0.24, b.tailH - 0.25, hw - 0.04, b.tailH - 0.2], back: [hw - 0.38, b.tailH - 0.25, hw - 0.26, b.tailH - 0.2] };
    default: {
      const ev = spec.id === 'ev';
      const o = ev ? 0.04 : 0;
      return { head: [[hw - 0.4, n - 0.21 + o], [W, n - 0.16 + o], [W, n + 0.0], [hw - 0.36, n - 0.09]], beam: [{ x: hw - 0.26, y: n - 0.125 + o * 0.4, r: ev ? 0.03 : 0.045 }], drl: [[hw - 0.38, n - 0.195 + o], [hw - 0.12, n - 0.165 + o], [hw - 0.05, n - 0.04]], blinkF: [hw - 0.19, n - 0.13 + o * 0.5, hw - 0.09, n - 0.075], tail: [hw - 0.28, b.tailH - 0.16, hw - 0.04, b.tailH - 0.05], blinkR: [hw - 0.28, b.tailH - 0.22, hw - 0.04, b.tailH - 0.17], back: [hw - 0.28, b.tailH - 0.28, hw - 0.12, b.tailH - 0.23] };
    }
  }
}

export interface CarShape {
  /** 車体と小物（車輪は含まない） */
  body: BufferGeometry;
  head: BufferGeometry;
  tail: BufferGeometry;
  blinkL: BufferGeometry;
  blinkR: BufferGeometry;
  reverse: BufferGeometry;
}

function buildBody(f: BodyFrame, level: 0 | 1 | 2) {
  const { spec } = f;
  const c: [number, number, number] = ([[0.06, 0.05, 0.055], [0.13, 0.095, 0.125], [0.21, 0.17, 0.21]] as [number, number, number][])[level];
  const n = net(f.field, [-f.hw - c[0] * 1.3, spec.clearance - c[1] * 1.3, -c[2] * 1.3], [f.hw + c[0] * 1.3, spec.height + c[1] * 1.4, f.end + c[2] * 1.3], c);
  return toGeometry(f, n);
}

/** 表面の位置 [x, z] を、横から探す */
function sideX(f: BodyFrame, y: number, s: number) {
  let x = f.hw + 0.1;
  for (let i = 0; i < 24; i++) x -= f.field(x, y, s) * 0.9;
  return x;
}
function endS(f: BodyFrame, x: number, y: number, rear: boolean) {
  let s = rear ? f.end + 0.1 : -0.1;
  for (let i = 0; i < 24; i++) s += f.field(x, y, s) * (rear ? -0.9 : 0.9);
  return s;
}

function addParts(p: Parts, fine: boolean) {
  const { f } = p;
  const { spec, hw } = f;
  const b = spec.body;
  const truck = f.truck;
  const seg = fine ? 26 : 12;
  // タイヤの入るくぼみ
  for (const a of truck ? [spec.frontOverhang] : [spec.frontOverhang, spec.frontOverhang + spec.wheelbase]) for (const d of [-1, 1]) {
    const depth = 0.34;
    const t0 = Math.asin((spec.clearance + 0.035 - spec.tireRadius) / (f.arch + 0.012));
    const g = new CylinderGeometry(f.arch + 0.012, f.arch + 0.012, depth, seg, 1, true, t0, Math.PI - 2 * t0).rotateZ(Math.PI / 2);
    const i = g.getIndex()!;
    for (let t = 0; t < i.count; t += 3) {
      const q = i.getX(t);
      i.setX(t, i.getX(t + 1));
      i.setX(t + 1, q);
    }
    const m = new Matrix4().makeTranslation(d * (hw - 0.02 - depth / 2), spec.tireRadius, f.z(a));
    p.add(g, 'black', m);
    p.add(new CircleGeometry(f.arch + 0.012, seg, t0, Math.PI - 2 * t0).rotateY((d * Math.PI) / 2), 'black', new Matrix4().makeTranslation(d * (hw - 0.02 - depth), spec.tireRadius, f.z(a)));
  }
  for (const d of [-1, 1]) {
    // ドアミラー
    const ms = truck ? 0.2 : b.cowlS + (b.style === 'box' || b.style === 'van' ? 0.26 : 0.42);
    const my = truck ? 1.38 : b.cowlH + 0.02;
    const mo = truck ? 0.2 : 0.11;
    if (truck) {
      p.box('plastic', d * (hw + mo), my, ms, 0.18, 0.34, 0.09, 0.03);
      p.box('metal', d * (hw + 0.08), my + 0.02, ms + 0.02, 0.22, 0.025, 0.025, 0.008);
      p.box('metal', d * (hw + 0.08), my + 0.28, ms + 0.02, 0.22, 0.025, 0.025, 0.008);
      p.box('mirror', d * (hw + mo), my + 0.02, ms + 0.043, 0.15, 0.3, 0.008, 0.002);
    } else {
      p.box('plastic', d * (hw + 0.005), my + 0.005, ms - 0.01, 0.13, 0.03, 0.06, 0.012);
      p.box('paint', d * (hw + mo), my + 0.02, ms - 0.01, 0.205, 0.125, 0.115, 0.045, d * 0.12);
      p.box('plastic', d * (hw + mo), my + 0.003, ms + 0.005, 0.18, 0.06, 0.09, 0.02, d * 0.12);
      p.box('mirror', d * (hw + mo - 0.002), my + 0.03, ms + 0.048, 0.165, 0.1, 0.008, 0.002, d * 0.12);
      p.box('amber', d * (hw + mo + 0.04), my + 0.075, ms - 0.066, 0.1, 0.012, 0.012, 0.004, d * 0.3);
    }
    if (truck) continue;
    // ドアの取っ手
    for (const s of handles(f)) {
      const y = f.belt(s) - 0.15;
      p.box(b.style === 'suv' || b.style === 'van' ? 'chrome' : 'paint', d * (sideX(f, y + 0.012, s) + 0.012), y, s, 0.022, 0.026, 0.19, 0.01);
    }
  }
  // ナンバープレート
  const plate = (y: number, rear: boolean) => {
    const s = truck && rear ? spec.length + 0.004 : endS(f, 0, y, rear) + (rear ? 0.012 : -0.012);
    const g = new RoundedBoxGeometry(0.34, 0.172, 0.014, 1, 0.004);
    p.add(g, 'plastic', new Matrix4().makeTranslation(0, y, f.z(s)));
    const [u0, v0, u1, v1] = ATLAS.plate;
    const o = rear ? 0.0085 : -0.0085;
    const w = 0.165;
    const sx = rear ? 1 : -1;
    p.add(geometry(
      [-w * sx, y - 0.0825, f.z(s) + o, w * sx, y - 0.0825, f.z(s) + o, w * sx, y + 0.0825, f.z(s) + o, -w * sx, y + 0.0825, f.z(s) + o],
      Array(4).fill([0, 0, sx]).flat(), [u0, v0, u1, v0, u1, v1, u0, v1], [0, 1, 2, 0, 2, 3]), null);
  };
  plate(truck ? 0.44 : b.style === 'suv' || b.style === 'van' ? 0.46 : 0.4, false);
  plate(truck ? 0.44 : plateRear(f), true);
  // ワイパー
  if (fine && !truck) for (const [x0, x1] of [[-0.02, -0.56], [0.52, 0.02]]) {
    const at = (x: number, y: number) => new Vector3(x, y, 0).setZ(f.z(f.screenF(y) + 0.09 * (x / hw) ** 2) - 0.012);
    const a = at(x0, b.cowlH + 0.05);
    const c = at(x1, b.cowlH + 0.1);
    const m = new Matrix4().lookAt(a, c, new Vector3(0, 1, 0)).setPosition(a.clone().add(c).multiplyScalar(0.5));
    p.add(new RoundedBoxGeometry(0.014, 0.016, a.distanceTo(c), 1, 0.004), 'plastic', m);
  }
  if (!truck && b.style !== 'coupe') {
    // 屋根のアンテナと、後ろの小さなひさし
    p.box('paint', 0, f.roofAt(b.roofRearS - 0.32) - 0.015, b.roofRearS - 0.32, 0.045, 0.045, 0.13, 0.02);
    if (b.style !== 'sedan') p.box('paint', 0, f.roof - 0.075, b.roofRearS + 0.05, f.cabinHalf(f.roof) * 2 - 0.12, 0.03, 0.16, 0.014);
  }
  if (b.style === 'suv' || b.style === 'van') for (const d of [-1, 1]) if (b.style === 'suv') p.box('metal', d * (f.cabinHalf(f.roof) - 0.09), f.roof - 0.035, (b.roofFrontS + b.roofRearS) / 2 + 0.05, 0.03, 0.045, b.roofRearS - b.roofFrontS - 0.35, 0.012);
  if (b.style === 'coupe') {
    p.box('paint', 0, b.tailH + 0.012, spec.length - 0.13, hw * 1.55, 0.022, 0.14, 0.01);
    for (const d of [-1, 1]) p.add(new CylinderGeometry(0.045, 0.045, 0.12, 14).rotateX(Math.PI / 2), 'chrome', new Matrix4().makeTranslation(d * 0.52, 0.24, f.z(spec.length - 0.05)));
  }
  if (truck) {
    // 荷台と車台
    const s0 = b.rearBaseS + 0.12;
    const L = spec.length;
    const len = L - s0 - 0.02;
    const m = s0 + len / 2;
    p.box('wood', 0, 0.74, m, spec.width - 0.06, 0.06, len, 0.005);
    for (const d of [-1, 1]) {
      for (const [i, q] of [[0, 0.25], [1, 0.75]] as const) p.box('paint', d * (hw - 0.03), 0.74, s0 + len * q, 0.04, 0.4, len / 2 - 0.03, 0.01), void i;
      for (const q of [0.01, 0.5, 0.99]) p.box('metal', d * (hw - 0.03), 0.68, s0 + len * q, 0.055, 0.48, 0.05, 0.01);
      p.box('black', d * 0.38, 0.5, m - 0.1, 0.08, 0.2, len + 0.6, 0.01);
      p.box('metal', d * (hw - 0.16), 0.44, 2.45, 0.24, 0.24, 0.7, 0.05);
      p.box('metal', d * (hw - 0.05), 0.38, 2.55, 0.03, 0.03, 0.95, 0.01);
      p.box('metal', d * (hw - 0.05), 0.52, 2.55, 0.03, 0.03, 0.95, 0.01);
    }
    p.box('paint', 0, 0.74, L - 0.045, spec.width - 0.14, 0.4, 0.04, 0.01);
    p.box('metal', 0, 0.8, s0, spec.width - 0.12, 0.05, 0.05, 0.01);
    p.box('metal', 0, 1.7, s0, spec.width - 0.12, 0.05, 0.05, 0.01);
    for (let i = 0; i < 6; i++) p.box('metal', (i / 5 - 0.5) * (spec.width - 0.17), 0.8, s0, 0.04, 0.92, 0.04, 0.008);
    p.box('black', 0, 0.44, L - 0.06, spec.width - 0.1, 0.14, 0.05, 0.01);
    const lp = lampPlan(f);
    for (const d of [-1, 1]) for (const [r, sw] of [[lp.tail, 'redLens'], [lp.blinkR, 'amber'], [lp.back, 'white']] as const) p.box(sw, (d * (r[0] + r[2])) / 2, r[1], L - 0.035, r[2] - r[0], r[3] - r[1], 0.03, 0.006);
  }
}

/** ドアの合わせ目と取っ手の位置 */
export function doors(f: BodyFrame) {
  const { spec } = f;
  const b = spec.body;
  const two = b.style === 'coupe' || f.truck;
  const B = b.eyeS + (f.truck ? 0.45 : two ? 0.42 : 0.2);
  const C = Math.min(b.rearBaseS - 0.4, B + (b.style === 'van' || b.style === 'box' ? 1.0 : 0.85));
  const hinge = f.truck ? 0.34 : Math.max(b.cowlS + 0.12, spec.frontOverhang + spec.tireRadius + 0.13);
  return { two, B, C, hinge };
}
function handles(f: BodyFrame) {
  const d = doors(f);
  if (d.two) return [d.B - 0.17];
  const slide = f.spec.body.style === 'van' || f.spec.body.style === 'box';
  return [d.B - 0.15, slide ? d.B + 0.2 : d.C - 0.1];
}
export const plateRear = (f: BodyFrame) => (f.spec.body.style === 'sedan' || f.spec.body.style === 'coupe' ? 0.5 : f.spec.body.style === 'box' ? 0.56 : 0.72);

function lamps(f: BodyFrame) {
  const p = lampPlan(f);
  const both = (fn: (d: number) => BufferGeometry[]) => mergeGeometries([...fn(-1), ...fn(1)])!;
  const rect = (d: number, r: number[], rear: boolean) => {
    if (f.truck && rear) {
      const z = f.z(f.L) - 0.012;
      const x = [d * r[0], d * r[2]].sort((a, b) => a - b);
      return geometry([x[0], r[1], z, x[1], r[1], z, x[1], r[3], z, x[0], r[3], z], [0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1], [0, 0, 1, 0, 1, 1, 0, 1], [0, 1, 2, 0, 2, 3]);
    }
    return patch(f, rear, [d * r[0], d * r[2]], [r[1], r[3]]);
  };
  const strip = (d: number) => p.drl.slice(1).map((q, i) => {
    const a = p.drl[i];
    const steep = Math.abs(q[1] - a[1]) > Math.abs(q[0] - a[0]);
    if (steep) return patch(f, false, [d * (Math.min(a[0], q[0]) - 0.006), d * (Math.max(a[0], q[0]) + 0.006)], [Math.min(a[1], q[1]), Math.max(a[1], q[1])]);
    return patch(f, false, [d * a[0], d * q[0]], [a[1] - 0.006, a[1] + 0.006], (t) => [(q[1] - a[1]) * t, (q[1] - a[1]) * t]);
  });
  return {
    head: both((d) => [...p.beam.map((e) => patch(f, false, [d * (e.x - e.r * 0.85), d * (e.x + e.r * 0.85)], [e.y - e.r * 0.8, e.y + e.r * 0.8])), ...strip(d)]),
    tail: both((d) => [rect(d, p.tail, true)]),
    reverse: both((d) => [rect(d, p.back, true)]),
    blinkL: mergeGeometries([rect(-1, p.blinkF, false), rect(-1, p.blinkR, true)])!,
    blinkR: mergeGeometries([rect(1, p.blinkF, false), rect(1, p.blinkR, true)])!,
  };
}

const cache = new Map<string, unknown>();
function once<T>(key: string, make: () => T): T {
  if (!cache.has(key)) cache.set(key, make());
  return cache.get(key) as T;
}

/** 自分の車の形（細かい） */
export function carShape(spec: CarSpec): CarShape {
  return once(`shape:${spec.id}`, () => {
    const f = new BodyFrame(spec);
    const p = new Parts(f);
    p.add(buildBody(f, 0), null);
    addParts(p, true);
    return { body: p.merge(), ...lamps(f) };
  });
}

/** 他の車・停めてある車の形（車輪まで1つにまとめた、軽いもの） */
export function carModel(spec: CarSpec, far = false): BufferGeometry {
  return once(`model:${spec.id}:${far}`, () => {
    const f = new BodyFrame(spec);
    const p = new Parts(f);
    p.add(buildBody(f, far ? 2 : 1), null);
    if (!far || f.truck) addParts(p, false);
    const seg = far ? 9 : 16;
    const R = spec.tireRadius;
    const w = spec.tireWidth;
    for (const [d, z, t] of [[-1, -1, spec.trackF], [1, -1, spec.trackF], [-1, 1, spec.trackR], [1, 1, spec.trackR]]) {
      const M = new Matrix4().makeTranslation((d * t) / 2, R, (z * spec.wheelbase) / 2);
      p.add(new LatheGeometry([[R * 0.93, -w * 0.5], [R, -w * 0.36], [R, w * 0.36], [R * 0.93, w * 0.5], [R * 0.7, w * 0.44]].map(([a, h]) => new Vector2(a, h)), seg).rotateZ(-Math.PI / 2).scale(d, 1, 1), 'rubber', M);
      if (d < 0) flip(p.list[p.list.length - 1]);
      const g = new CircleGeometry(R * 0.74, seg).rotateY((d * Math.PI) / 2).translate(d * w * 0.4, 0, 0);
      const uv = g.getAttribute('uv');
      const [u0, v0, u1, v1] = ATLAS.wheel;
      for (let i = 0; i < uv.count; i++) uv.setXY(i, u0 + (u1 - u0) * uv.getX(i), v0 + (v1 - v0) * uv.getY(i));
      p.add(g, null, M);
    }
    return p.merge();
  });
}
function flip(g: BufferGeometry) {
  const i = g.getIndex()!;
  for (let t = 0; t < i.count; t += 3) {
    const a = i.getX(t);
    i.setX(t, i.getX(t + 1));
    i.setX(t + 1, a);
  }
}

export function carLamps(spec: CarSpec) {
  return once(`lamps:${spec.id}`, () => lamps(new BodyFrame(spec)));
}

/** 運転席から見えるボンネット */
export function bonnet(spec: CarSpec): BufferGeometry {
  return once(`bonnet:${spec.id}`, () => {
    const f = new BodyFrame(spec);
    const n = net((x, y, s) => f.lower(x, y, s), [-f.hw - 0.12, spec.clearance - 0.1, -0.12], [f.hw + 0.12, spec.body.cowlH + 0.15, spec.body.cowlS + 0.45], [0.06, 0.05, 0.05]);
    return toGeometry(f, n, (x, y, s) => s < spec.body.cowlS + 0.06 || (s < spec.body.cowlS + 0.35 && Math.abs(x) > f.hw - 0.09 && y < f.belt(s) - 0.02));
  });
}

/** 車輪（中心が原点、回転軸は x）。+x 側が外 */
export function wheelShape(spec: CarSpec): BufferGeometry {
  return once(`wheel:${spec.id}`, () => {
    const p = new Parts(new BodyFrame(spec));
    const R = spec.tireRadius;
    const w = spec.tireWidth;
    const r = R - (spec.id === 'sports' ? 0.085 : 0.1);
    const lathe = (pts: [number, number][], sw: Swatch) => p.add(new LatheGeometry(pts.map(([a, h]) => new Vector2(a, h)), 40).rotateZ(-Math.PI / 2), sw);
    // タイヤ：肩が丸く、溝がある
    lathe(([[r - 0.004, w * 0.42], [r + 0.02, w * 0.49], [R - 0.035, w * 0.51], [R - 0.012, w * 0.45], [R - 0.001, w * 0.36], [R, w * 0.2], [R - 0.008, w * 0.18], [R - 0.008, w * 0.14], [R, w * 0.12], [R, -w * 0.12], [R - 0.008, -w * 0.14], [R - 0.008, -w * 0.18], [R, -w * 0.2], [R - 0.001, -w * 0.36], [R - 0.012, -w * 0.45], [R - 0.035, -w * 0.51], [r, -w * 0.45]] as [number, number][]).reverse(), 'rubber');
    // リム
    lathe(([[r - 0.02, -w * 0.4], [r - 0.028, w * 0.1], [r - 0.024, w * 0.34], [r - 0.012, w * 0.38], [r - 0.004, w * 0.45], [r + 0.006, w * 0.44], [r + 0.004, w * 0.41]] as [number, number][]).reverse(), 'alloy');
    p.add(new CylinderGeometry(r * 0.72, r * 0.72, 0.022, 28).rotateZ(Math.PI / 2), 'disc', new Matrix4().makeTranslation(-w * 0.02, 0, 0));
    p.add(new CylinderGeometry(r * 0.99, r * 0.99, 0.01, 20).rotateZ(Math.PI / 2), 'black', new Matrix4().makeTranslation(-w * 0.2, 0, 0));
    const steel = spec.body.style === 'truck';
    if (steel) {
      lathe([[r - 0.02, w * 0.3], [r * 0.72, w * 0.08], [r * 0.6, w * 0.1], [r * 0.45, w * 0.36], [0.05, w * 0.4], [0, w * 0.4]], 'steel');
      for (let i = 0; i < 6; i++) p.add(new CylinderGeometry(0.014, 0.014, 0.03, 6).rotateZ(Math.PI / 2), 'metal', new Matrix4().makeTranslation(w * 0.36, Math.sin(i * 1.047) * r * 0.36, Math.cos(i * 1.047) * r * 0.36));
      for (let i = 0; i < 8; i++) p.add(new CircleGeometry(0.026, 10).rotateY(Math.PI / 2), 'black', new Matrix4().makeTranslation(w * 0.215, Math.sin(i * 0.785) * r * 0.84, Math.cos(i * 0.785) * r * 0.84));
    } else {
      const twin = spec.body.style !== 'box';
      const n = twin ? 5 : 8;
      for (let i = 0; i < n; i++) for (const e of twin ? [-1, 1] : [0]) {
        const g = new RoundedBoxGeometry(0.028, r - 0.05, twin ? 0.026 : 0.034, 1, 0.007);
        // 外へ向かって少しくぼむスポーク
        const a = g.getAttribute('position');
        for (let q = 0; q < a.count; q++) {
          const t = (a.getY(q) + (r - 0.05) / 2) / (r - 0.05);
          a.setX(q, a.getX(q) - 0.022 * Math.sin(t * Math.PI) + (1 - t) * 0.012);
          a.setZ(q, a.getZ(q) * (1.5 - t * 0.6) + e * (0.012 + t * 0.032));
          a.setY(q, a.getY(q) + (r - 0.05) / 2 + 0.03);
        }
        p.add(g, 'alloy', new Matrix4().makeRotationX((i / n) * Math.PI * 2).setPosition(w * 0.36, 0, 0));
      }
      p.add(new CylinderGeometry(0.056, 0.066, 0.05, 20).rotateZ(-Math.PI / 2), 'alloy', new Matrix4().makeTranslation(w * 0.36, 0, 0));
      p.add(new CylinderGeometry(0.028, 0.028, 0.012, 16).rotateZ(Math.PI / 2), 'chrome', new Matrix4().makeTranslation(w * 0.36 + 0.026, 0, 0));
      for (let i = 0; i < 5; i++) p.add(new CylinderGeometry(0.009, 0.009, 0.02, 6).rotateZ(Math.PI / 2), 'plastic', new Matrix4().makeTranslation(w * 0.36 + 0.02, Math.sin(i * 1.2566 + 0.6) * 0.045, Math.cos(i * 1.2566 + 0.6) * 0.045));
    }
    p.add(new TorusGeometry(r - 0.001, 0.007, 6, 36).rotateY(Math.PI / 2), 'alloy', new Matrix4().makeTranslation(w * 0.445, 0, 0));
    return p.merge();
  });
}

const skinKey = (spec: CarSpec, detail: number) => `skin:${spec.id}:${detail}:${getQuality() === 'low'}`;
type Skin = ReturnType<typeof paintSkin>;
/** スマホでは、GPU へ送ったら描いた紙を手放し、GPU からも消えたら、次に使うときに描き直す */
function lendSkin(key: string, s: Skin): Skin {
  if (HAND) for (const t of [s.map, s.surface]) {
    if (!t) continue;
    t.onUpdate = () => { const c = t.image as HTMLCanvasElement; c.width = c.height = 0; };
    t.addEventListener('dispose', () => cache.delete(key));
  }
  return s;
}
/** 描画の仕組みが作り直されて、GPU に置いた絵が消えたとき */
export function forgetSkins() {
  for (const [key, s] of [...cache]) {
    if (!key.startsWith('skin:')) continue;
    (s as Skin).map.dispose();
    (s as Skin).surface?.dispose();
    cache.delete(key);
  }
}
/** 大きな絵は、その車を使い終わったら捨てる */
export function dropSkin(spec: CarSpec, detail: number) {
  for (const low of [true, false]) {
    const key = `skin:${spec.id}:${detail}:${low}`;
    const s = cache.get(key) as ReturnType<typeof paintSkin> | undefined;
    s?.map.dispose();
    s?.surface?.dispose();
    cache.delete(key);
  }
}

/** 車の下の、地面に落ちるやわらかい影 */
export function contactShadow() {
  return once('contact', () => canvasTexture(64, 128, (g) => {
    g.filter = 'blur(6px)';
    g.fillStyle = 'rgba(0,0,0,.7)';
    g.fillRect(12, 9, 40, 110);
  }));
}

/** 車の絵の細かさ */
export type Detail = 0.5 | 1 | 2;

/** 車の絵を貼る材質。色は color か、車ごとの色（instanceColor）で決まる */
export function carMaterial(spec: CarSpec, color: number, detail: Detail = HAND ? 0.5 : 1): Lit {
  const f = new BodyFrame(spec);
  const { map, surface } = once(skinKey(spec, detail), () => lendSkin(skinKey(spec, detail), paintSkin(f, 1024 * detail, getQuality() !== 'low')));
  for (const t of [map, surface]) if (t) t.wrapS = t.wrapT = ClampToEdgeWrapping;
  const m = mat({ color, map, surface, rough: 1, metal: 1, env: 1.15 });
  const axle = (s: number) => ATLAS.uv(0, 0, spec.tireRadius, s);
  const holes = { value: [axle(spec.frontOverhang), axle(spec.frontOverhang + (f.truck ? 0 : spec.wheelbase))].map(([u, v]) => new Vector2(u, v)) };
  const radius = { value: new Vector2(ATLAS.perMeter[0], ATLAS.perMeter[1]).multiplyScalar(f.arch) };
  m.onBeforeCompile = (sh) => {
    sh.uniforms.holes = holes;
    sh.uniforms.holeR = radius;
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', `#include <common>\nuniform vec2 holes[2];\nuniform vec2 holeR;`)
      // タイヤの穴は、絵の解像度に関係なくきれいな円で抜く
      .replace('#include <map_fragment>', `
        if (vMapUv.y > ${ATLAS.sideV.toFixed(4)}) { if (length((vMapUv - holes[0]) / holeR) < 1.0 || length((vMapUv - holes[1]) / holeR) < 1.0) discard; }`)
      .replace('#include <color_fragment>', `#include <color_fragment>
        vec4 skin = texture2D(map, vMapUv);
        diffuseColor.rgb = mix(diffuseColor.rgb, skin.rgb, skin.a);`);
  };
  m.shadowSide = DoubleSide;
  m.customProgramCacheKey = () => 'car';
  return m;
}

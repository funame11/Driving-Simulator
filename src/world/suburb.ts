import { Group, Vector3 } from 'three';
import { box, circle, GRASS, ROAD, type Collider } from '../physics/ground';
import { LaneNet } from '../traffic/lanes';
import { Builder, still, type P3 } from './builder';
import { homestead } from './buildings';
import { building, Kit, WHITE, YELLOW } from './kit';
import { getQuality, rng, type Materials } from './materials';
import { leftOf, smooth, type World } from './types';

type Pt = [number, number];

interface Node { x: number; z: number; h: number; dx: number; dz: number; bank: number; s: number; hl: number; hr: number }
interface Hit { road: Road; d: number; e: number; h: number; s: number }

/** 中心線・高さ・傾きを持つ道路 */
class Road {
  nodes: Node[] = [];
  len = 0;
  constructor(readonly name: string, readonly closed: boolean, readonly blend: number) {}

  static from(name: string, pts: Pt[], closed: boolean, hl: number, hr: number, blend: number, step = 5) {
    const r = new Road(name, closed, blend);
    const dense: Pt[] = resample(pts, step, closed);
    let s = 0;
    dense.forEach(([x, z], i) => {
      const a = dense[i ? i - 1 : closed ? dense.length - 1 : 0];
      const c = dense[i < dense.length - 1 ? i + 1 : closed ? 0 : i];
      const l = Math.hypot(c[0] - a[0], c[1] - a[1]);
      if (i) s += Math.hypot(x - dense[i - 1][0], z - dense[i - 1][1]);
      r.nodes.push({ x, z, h: 0, dx: (c[0] - a[0]) / l, dz: (c[1] - a[1]) / l, bank: 0, s, hl, hr });
    });
    r.len = s + (closed ? Math.hypot(dense[0][0] - dense[dense.length - 1][0], dense[0][1] - dense[dense.length - 1][1]) : 0);
    return r;
  }

  next(i: number) {
    return this.nodes[(i + 1) % this.nodes.length];
  }

  /** 高さを道のりに沿ってなめらかにする */
  smoothHeights(radius: number, passes = 2) {
    const n = this.nodes.length;
    const w = Math.max(1, Math.round(radius / (this.len / n)));
    for (let p = 0; p < passes; p++) {
      const src = this.nodes.map((q) => q.h);
      this.nodes.forEach((q, i) => {
        let a = 0;
        let c = 0;
        for (let k = -w; k <= w; k++) {
          let j = i + k;
          if (this.closed) j = (j + n) % n;
          else if (j < 0 || j >= n) continue;
          a += src[j];
          c++;
        }
        q.h = a / c;
      });
    }
  }

  /** 中心から左へ off だけずらした線 */
  offset(off: number, from = 0, to = this.len): Pt[] {
    const out: Pt[] = [];
    const n = this.nodes.length;
    for (let i = 0; i < n; i++) {
      const q = this.nodes[i];
      if (q.s < from - 0.01 || q.s > to + 0.01) continue;
      const [lx, lz] = leftOf(q.dx, q.dz);
      out.push([q.x + lx * off, q.z + lz * off]);
    }
    if (this.closed && from === 0 && to === this.len) out.push(out[0]);
    return out;
  }

  at(s: number) {
    const n = this.nodes.length;
    const i = Math.min(n - 1, Math.max(0, Math.round((s / this.len) * n))) % n;
    return this.nodes[i];
  }
}

function resample(pts: Pt[], step: number, closed: boolean): Pt[] {
  const P = closed ? [...pts, pts[0]] : pts;
  let len = 0;
  for (let i = 1; i < P.length; i++) len += Math.hypot(P[i][0] - P[i - 1][0], P[i][1] - P[i - 1][1]);
  const n = Math.round(len / step);
  const out: Pt[] = [];
  let seg = 1;
  let acc = 0;
  for (let k = 0; k <= (closed ? n - 1 : n); k++) {
    const t = (len * k) / n;
    for (;;) {
      const d = Math.hypot(P[seg][0] - P[seg - 1][0], P[seg][1] - P[seg - 1][1]);
      if (acc + d >= t || seg === P.length - 1) {
        const u = d ? Math.min(1, (t - acc) / d) : 0;
        out.push([P[seg - 1][0] + (P[seg][0] - P[seg - 1][0]) * u, P[seg - 1][1] + (P[seg][1] - P[seg - 1][1]) * u]);
        break;
      }
      acc += d;
      seg++;
    }
  }
  return out;
}

/** 制御点を通るなめらかな曲線 */
function spline(c: Pt[], closed: boolean): Pt[] {
  const n = c.length;
  const g = (i: number) => (closed ? c[(i + n) % n] : c[Math.max(0, Math.min(n - 1, i))]);
  const out: Pt[] = [];
  for (let i = 0; i < (closed ? n : n - 1); i++) {
    const [p0, p1, p2, p3] = [g(i - 1), g(i), g(i + 1), g(i + 2)];
    // 点の間隔に応じた（向心的な）補間。急な折れを防ぐ
    const t01 = Math.sqrt(Math.hypot(p1[0] - p0[0], p1[1] - p0[1])) || 1e-3;
    const t12 = Math.sqrt(Math.hypot(p2[0] - p1[0], p2[1] - p1[1])) || 1e-3;
    const t23 = Math.sqrt(Math.hypot(p3[0] - p2[0], p3[1] - p2[1])) || 1e-3;
    const m = (k: 0 | 1): [number, number] => {
      const m1 = p2[k] - p1[k] + t12 * ((p1[k] - p0[k]) / t01 - (p2[k] - p0[k]) / (t01 + t12));
      const m2 = p2[k] - p1[k] + t12 * ((p3[k] - p2[k]) / t23 - (p3[k] - p1[k]) / (t12 + t23));
      return [m1, m2];
    };
    const mx = m(0);
    const mz = m(1);
    for (let j = 0; j < 24; j++) {
      const t = j / 24;
      const a = 2 * t ** 3 - 3 * t ** 2 + 1;
      const b = t ** 3 - 2 * t ** 2 + t;
      const d = -2 * t ** 3 + 3 * t ** 2;
      const e = t ** 3 - t ** 2;
      out.push([a * p1[0] + b * mx[0] + d * p2[0] + e * mx[1], a * p1[1] + b * mz[0] + d * p2[1] + e * mz[1]]);
    }
  }
  if (!closed) out.push(c[n - 1]);
  return out;
}

const CELL = 16;
const REACH = 27;

/** 道路の集まり。地点ごとの高さと、近くの道路を調べる */
class RoadMap {
  roads: Road[] = [];
  private grid = new Map<number, [Road, number][]>();
  constructor(readonly terrain: (x: number, z: number) => number) {}

  add(r: Road) {
    this.roads.push(r);
    const n = r.nodes.length;
    for (let i = 0; i < (r.closed ? n : n - 1); i++) {
      const a = r.nodes[i];
      const b = r.next(i);
      const w = Math.max(a.hl, a.hr) + REACH;
      for (let u = Math.floor((Math.min(a.x, b.x) - w) / CELL); u <= Math.floor((Math.max(a.x, b.x) + w) / CELL); u++)
        for (let v = Math.floor((Math.min(a.z, b.z) - w) / CELL); v <= Math.floor((Math.max(a.z, b.z) + w) / CELL); v++) {
          const k = u * 100003 + v;
          const l = this.grid.get(k);
          if (l) l.push([r, i]);
          else this.grid.set(k, [[r, i]]);
        }
    }
  }

  private pool: Hit[] = [];
  /** 近くの道路ごとに、最も近い場所を返す（返す配列は使い回す） */
  hits(x: number, z: number): Hit[] {
    const out = this.pool;
    out.length = 0;
    const list = this.grid.get(Math.floor(x / CELL) * 100003 + Math.floor(z / CELL));
    if (!list) return out;
    let cur: Road | null = null;
    let best = 1e18;
    let bi = 0;
    let bt = 0;
    const done = () => {
      if (!cur || best > 1e17) return;
      const a = cur.nodes[bi];
      const b = cur.next(bi);
      const ux = b.x - a.x;
      const uz = b.z - a.z;
      const l = Math.hypot(ux, uz);
      const d = ((x - a.x) * uz - (z - a.z) * ux) / l; // 左が +
      const dist = Math.sqrt(best);
      const hl = a.hl + (b.hl - a.hl) * bt;
      const hr = a.hr + (b.hr - a.hr) * bt;
      const e = Math.abs(d) < dist - 0.5 ? dist : d > 0 ? d - hl : -d - hr;
      const bank = a.bank + (b.bank - a.bank) * bt;
      const dc = Math.max(-hr - 1.5, Math.min(hl + 1.5, d));
      out.push({ road: cur, d, e, h: a.h + (b.h - a.h) * bt - bank * dc, s: a.s + l * bt });
    };
    for (const [r, i] of list) {
      if (r !== cur) {
        done();
        cur = r;
        best = 1e18;
      }
      const a = r.nodes[i];
      const b = r.next(i);
      const ux = b.x - a.x;
      const uz = b.z - a.z;
      const t = Math.max(0, Math.min(1, ((x - a.x) * ux + (z - a.z) * uz) / (ux * ux + uz * uz)));
      const dx = x - a.x - ux * t;
      const dz = z - a.z - uz * t;
      const q = dx * dx + dz * dz;
      if (q < best) {
        best = q;
        bi = i;
        bt = t;
      }
    }
    done();
    return out;
  }

  height = (x: number, z: number) => {
    const hs = this.hits(x, z);
    if (!hs.length) return this.terrain(x, z);
    let top = 0;
    let sw = 0;
    let sh = 0;
    for (const h of hs) {
      const w = 1 - smooth(0.6, h.road.blend, h.e);
      if (w <= 0) continue;
      const q = w ** 6;
      sw += q;
      sh += q * h.h;
      if (w > top) top = w;
    }
    if (top <= 0) return this.terrain(x, z);
    const H = sh / sw;
    return top >= 1 ? H : this.terrain(x, z) * (1 - top) + H * top;
  };

  /** 最も近い道路の端までの距離（負なら道路の上） */
  edge(x: number, z: number, skip?: Road) {
    let e = 1e9;
    for (const h of this.hits(x, z)) if (h.road !== skip && h.e < e) e = h.e;
    return e;
  }
}

const SX = 260; // 高速道路の直線の半分
const SR = 400; // カーブの半径

/** 郊外と高速道路：環状の高速道路、入口・出口ランプ、丘を越える峠道 */
export function buildSuburb(m: Materials): World {
  const root = still(new Group());
  const b = new Builder(200);
  const colliders: Collider[] = [];
  const lamps: [number, number, number][] = [];
  const r = rng(909);

  const terrain = (x: number, z: number) => {
    const hill = 46 * Math.exp(-((x - 50) ** 2 + (z + 150) ** 2) / (2 * 185 ** 2));
    const roll = 3.2 * Math.sin(x / 95 + 1) * Math.cos(z / 120) + 1.6 * Math.sin(x / 41 + z / 57);
    const flat = 1 - 0.85 * smooth(120, 260, z) * (1 - smooth(180, 420, Math.abs(x)));
    // 高速道路の外側は山
    const o = Math.hypot(Math.max(0, Math.abs(x) - SX), z) - SR;
    const mount = smooth(45, 330, o) * (75 + 38 * Math.sin(x / 130) * Math.cos(z / 110) + 22 * Math.sin((x + z) / 74));
    return hill + roll * flat + mount + 6;
  };
  const map = new RoadMap(terrain);

  // ---- 高速道路（上から見て反時計回りが内側の車線） ----
  const loop: Pt[] = [];
  for (let x = -SX; x < SX; x += 10) loop.push([x, SR]);
  for (let a = 90; a > -90; a -= 1.5) loop.push([SX + Math.cos((a * Math.PI) / 180) * SR, Math.sin((a * Math.PI) / 180) * SR]);
  for (let x = SX; x > -SX; x -= 10) loop.push([x, -SR]);
  for (let a = 270; a > 90; a -= 1.5) loop.push([-SX + Math.cos((a * Math.PI) / 180) * SR, Math.sin((a * Math.PI) / 180) * SR]);
  const hwHalf = 11.75;
  const hwy = Road.from('highway', loop, true, hwHalf, hwHalf, 26);
  for (const q of hwy.nodes) q.h = terrain(q.x, q.z) + 4 * (1 - smooth(200, 330, Math.abs(q.x)) * 0.6);
  hwy.smoothHeights(170, 3);
  for (const q of hwy.nodes) {
    const k = smooth(SX - 30, SX + 90, Math.abs(q.x));
    q.bank = 0.045 * k; // 内側（左）が低い
  }

  // ---- 一般道 ----
  const ctrl: Pt[] = [
    [-160, 280], [-60, 280], [60, 280], [160, 280], [250, 262], [300, 200], [282, 122], [340, 55], [338, -45], [268, -92], [282, -180], [205, -262], [105, -240], [62, -150],
    [-18, -112], [-88, -172], [-108, -262], [-205, -288], [-295, -232], [-282, -135], [-350, -62], [-340, 48], [-262, 98], [-272, 185], [-232, 255],
  ];
  const local = Road.from('local', spline(ctrl, true), true, 3.9, 3.9, 17);
  for (const q of local.nodes) q.h = terrain(q.x, q.z);
  local.smoothHeights(58, 3);
  map.add(hwy);
  map.add(local);

  // ---- ランプ ----
  const wide = (road: Road, atStart: boolean) => {
    const n = road.nodes.length;
    road.nodes.forEach((q, i) => {
      const d = (atStart ? i : n - 1 - i) * (road.len / (n - 1));
      const w = 6.5 * Math.max(0, 1 - Math.max(0, d - 3) / 8) ** 1.8;
      q.hl += w;
      q.hr += w;
    });
  };
  const lane3 = SR - 11; // 加速・減速車線の中心
  const ramp = (name: string, pts: Pt[], fromLocal: boolean) => {
    const road = Road.from(name, spline(pts, false), false, 2.75, 2.75, 13, 3);
    const raw = road.nodes.map((q) => {
      const hs = map.hits(q.x, q.z);
      const H = hs.find((h) => h.road === hwy);
      const L = hs.find((h) => h.road === local);
      return { H: H ? 1 - smooth(0.5, 13, H.e) : 0, hh: H?.h ?? 0, L: L ? 1 - smooth(0.5, 11, L.e) : 0, lh: L?.h ?? 0 };
    });
    const hNear = raw.filter((q) => q.H > 0.95);
    const topH = (fromLocal ? hNear[0] : hNear[hNear.length - 1]).hh;
    const lNear = raw.filter((q) => q.L > 0.95);
    const lowH = lNear.length ? (fromLocal ? lNear[lNear.length - 1] : lNear[0]).lh : 6;
    const free = road.nodes.map((_, i) => i).filter((i) => raw[i].H < 0.05 && raw[i].L < 0.05);
    const i0 = free[0];
    const i1 = free[free.length - 1];
    road.nodes.forEach((q, i) => {
      const t = Math.max(0, Math.min(1, (i - i0) / (i1 - i0)));
      const k = t * t * (3 - 2 * t);
      const base = fromLocal ? lowH + (topH - lowH) * k : topH + (lowH - topH) * k;
      const { H, hh, L, lh } = raw[i];
      q.h = base * (1 - H) * (1 - L) + hh * H + lh * L * (1 - H);
    });
    const keep = road.nodes.map((q) => q.h);
    road.smoothHeights(12, 1);
    road.nodes.forEach((q, i) => { if (raw[i].H > 0.95 || raw[i].L > 0.95) q.h = keep[i]; });
    wide(road, fromLocal);
    return road;
  };
  const exit = ramp('exit', [[-262, SR - 8.6], [-228, lane3 + 0.6], [-196, lane3], [-150, lane3 - 1.5], [-104, SR - 26], [-72, SR - 54], [-60, SR - 88], [-60, 282]], false);
  const entry = ramp('entry', [[60, 282], [60, SR - 88], [72, SR - 54], [104, SR - 26], [150, lane3 - 1.5], [196, lane3], [330, lane3 + 0.4]], true);
  // 加速車線の終わりは、本線のカーブに沿わせてから狭める
  map.add(exit);
  map.add(entry);

  const height = map.height;
  const k = new Kit(b, m, height);

  // ---- 地形 ----
  const STEP = getQuality() === 'low' ? 14 : 10;
  const LX = 1040;
  const LZ = 760;
  const nx = Math.ceil((LX * 2) / STEP) + 1;
  const nz = Math.ceil((LZ * 2) / STEP) + 1;
  const H = new Float32Array(nx * nz);
  for (let j = 0; j < nz; j++) for (let i = 0; i < nx; i++) {
    const x = -LX + i * STEP;
    const z = -LZ + j * STEP;
    let e = 1e9;
    for (const h of map.hits(x, z)) e = Math.min(e, h.e);
    H[j * nx + i] = height(x, z) - (e < 11 ? 0.9 * (1 - smooth(7, 11, e)) : 0);
  }
  const tone = (i: number, j: number): P3 => {
    const x = i * STEP;
    const z = j * STEP;
    const n = 0.5 + 0.25 * Math.sin(x / 63 + Math.sin(z / 47) * 1.7) + 0.25 * Math.sin(z / 81 + Math.cos(x / 39) * 1.3);
    return [0.62 + 0.24 * n, 0.66 + 0.14 * n, 0.5 + 0.18 * n];
  };
  const at = (i: number, j: number): P3 => [-LX + i * STEP, H[j * nx + i], -LZ + j * STEP];
  const nrm = (i: number, j: number): [number, number, number] => {
    const a = H[j * nx + Math.max(0, i - 1)] - H[j * nx + Math.min(nx - 1, i + 1)];
    const c = H[Math.max(0, j - 1) * nx + i] - H[Math.min(nz - 1, j + 1) * nx + i];
    const v = new Vector3(a, 2 * STEP, c).normalize();
    return [v.x, v.y, v.z];
  };
  for (let j = 0; j < nz - 1; j++) for (let i = 0; i < nx - 1; i++) {
    b.mesh(m.terrain, [at(i, j + 1), at(i + 1, j + 1), at(i + 1, j), at(i, j)], [nrm(i, j + 1), nrm(i + 1, j + 1), nrm(i + 1, j), nrm(i, j)], [tone(i, j + 1), tone(i + 1, j + 1), tone(i + 1, j), tone(i, j)]);
  }
  // 道から離れた山は、木々のこんもりした面で覆う
  const wood = (x: number, z: number) => {
    const flat = Math.min(smooth(225, 262, Math.abs(x)) + smooth(-95, -58, -z) + smooth(SR + 62, SR + 95, z), 1);
    return flat <= 0 ? 0 : smooth(17, 33, map.edge(x, z)) * flat;
  };
  const crown = new Float32Array(nx * nz);
  const cr = rng(91);
  for (let j = 0; j < nz; j++) for (let i = 0; i < nx; i++) {
    const w = wood(-LX + i * STEP, -LZ + j * STEP);
    crown[j * nx + i] = w > 0.02 ? H[j * nx + i] - 1.5 + w * (6 + cr() * 5.5) : -99;
  }
  const top = (i: number, j: number): P3 => [-LX + i * STEP, crown[j * nx + i] < -90 ? H[j * nx + i] - 1.5 : crown[j * nx + i], -LZ + j * STEP];
  const topN = (i: number, j: number): [number, number, number] => {
    const e = (a: number, c: number) => top(Math.max(0, Math.min(nx - 1, a)), Math.max(0, Math.min(nz - 1, c)))[1];
    const v = new Vector3(e(i - 1, j) - e(i + 1, j), 2 * STEP, e(i, j - 1) - e(i, j + 1)).normalize();
    return [v.x, v.y, v.z];
  };
  const leaf: P3 = [1, 1, 1];
  for (let j = 0; j < nz - 1; j++) for (let i = 0; i < nx - 1; i++) {
    const q = [[i, j + 1], [i + 1, j + 1], [i + 1, j], [i, j]] as const;
    if (q.every(([a, c]) => crown[c * nx + a] < -90)) continue;
    b.mesh(m.forest, q.map(([a, c]) => top(a, c)), q.map(([a, c]) => topN(a, c)), [leaf, leaf, leaf, leaf]);
  }

  // ---- 路面と路肩の斜面 ----
  const strip = (road: Road, lift: number) => {
    const n = road.nodes.length;
    let prev: { p: P3[]; v: number } | null = null;
    for (let i = 0; i <= (road.closed ? n : n - 1); i++) {
      const q = road.nodes[i % n];
      const [lx, lz] = leftOf(q.dx, q.dz);
      const pt = (o: number, drop = 0): P3 => {
        const x = q.x + lx * o;
        const z = q.z + lz * o;
        return [x, height(x, z) + lift - drop, z];
      };
      const p = [pt(q.hl + 10, 1.4), pt(q.hl + 5.5, 0.02), pt(q.hl + 2, 0.02), pt(q.hl, 0), pt(q.hl / 2), pt(0), pt(-q.hr / 2), pt(-q.hr), pt(-q.hr - 2, 0.02), pt(-q.hr - 5.5, 0.02), pt(-q.hr - 10, 1.4)];
      const v = q.s + (i === n ? road.len : 0);
      if (prev) for (let j = 0; j < 10; j++) {
        const pave = j >= 3 && j <= 6;
        // 斜面は、他の道路の上には描かない
        if (!pave && [p[j], p[j + 1], prev.p[j], prev.p[j + 1]].some((c) => map.edge(c[0], c[2], road) < 0.4)) continue;
        b.poly(pave ? m.asphalt : m.grass, [prev.p[j + 1], p[j + 1], p[j], prev.p[j]], { uv: (x, _y, z) => [x / 4, z / 4] });
      }
      prev = { p, v };
    }
  };
  strip(hwy, 0);
  strip(local, 0.004);
  strip(exit, 0.012);
  strip(entry, 0.012);

  // ---- 区画線 ----
  // 自分の道路の中心から off の線を、他の道路の上を避けて引く
  const lineOn = (road: Road, off: number, w: number, color: number, dash?: [number, number], avoid = true, dashed?: [number, number]) => {
    const pts = road.offset(off);
    let run: Pt[] = [];
    let over: Pt[] = [];
    const flush = () => {
      if (run.length > 1) k.line(run, w, color, dash);
      run = [];
    };
    const flush2 = () => {
      if (dashed && over.length > 1) k.line(over, w * 2, color, dashed);
      over = [];
    };
    for (const p of pts) {
      if (avoid && map.edge(p[0], p[1], road) < -0.3) {
        flush();
        over.push(p);
      } else {
        flush2();
        run.push(p);
      }
    }
    flush();
    flush2();
  };
  for (const s of [-1, 1]) {
    lineOn(hwy, s * 2.1, 0.2, WHITE);
    lineOn(hwy, s * 5.75, 0.15, WHITE, [8, 12]);
    lineOn(hwy, s * 9.35, 0.2, WHITE, undefined, true, [3, 3]);
    lineOn(local, s * 3.2, 0.13, WHITE, undefined, true);
    lineOn(exit, s * 1.9, 0.15, WHITE);
    lineOn(entry, s * 1.9, 0.15, WHITE);
  }
  lineOn(local, 0, 0.14, YELLOW, undefined, false);

  // ---- 防護柵 ----
  const rail = (road: Road, off: number, y = 0.7, skip: (q: Node) => boolean = () => false, label = 'ガードレール') => {
    const n = road.nodes.length;
    const [step] = [road.closed && road === hwy ? 2 : 1];
    for (let i = 0; i < (road.closed ? n : n - 1); i += step) {
      const q = road.nodes[i];
      const p = road.nodes[(i + step) % n];
      const f = (c: Node): P3 => {
        const [lx, lz] = leftOf(c.dx, c.dz);
        const x = c.x + lx * off;
        const z = c.z + lz * off;
        return [x, height(x, z), z];
      };
      const A = f(q);
      const B2 = f(p);
      if (skip(q) || skip(p) || map.edge(A[0], A[2], road) < 0.8 || map.edge(B2[0], B2[2], road) < 0.8) continue;
      k.wBeam(A, B2, y, label === '中央分離帯');
      b.pole(m.metal, A[0], A[1] - 0.2, A[2], 0.065, y + 0.28, 0xc3c8c8, 0.065, 7);
      const len = Math.hypot(B2[0] - A[0], B2[2] - A[2]);
      colliders.push(box((A[0] + B2[0]) / 2, (A[2] + B2[2]) / 2, 0.13, len / 2 + 0.1, Math.atan2(B2[0] - A[0], B2[2] - A[2]), label));
    }
  };
  rail(hwy, 0.0, 0.85, undefined, '中央分離帯');
  rail(hwy, hwHalf + 0.45);
  rail(hwy, -hwHalf - 0.45);
  const curvy = (sign: number) => (q: Node) => {
    const i = local.nodes.indexOf(q);
    const n = local.nodes.length;
    const a = local.nodes[(i + n - 5) % n];
    const c = local.nodes[(i + 5) % n];
    const turn = a.dx * c.dz - a.dz * c.dx; // + 右カーブ
    return !(turn * sign > 0.22);
  };
  rail(local, 4.7, 0.7, curvy(1));
  rail(local, -4.7, 0.7, curvy(-1));

  // ---- 高速道路の標識・施設 ----
  const beside = (road: Road, s: number, off: number) => {
    const q = road.at(s);
    const [lx, lz] = leftOf(q.dx, q.dz);
    return { x: q.x + lx * off, z: q.z + lz * off, yaw: Math.atan2(-q.dx, -q.dz) };
  };
  const post = (x: number, z: number, rad: number, label: string) => colliders.push(circle(x, z, rad, label));
  const gantry = (s: number, text: string, w = 5.2, h = 2.4) => {
    const p = beside(hwy, s, hwHalf + 1.6);
    const y = height(p.x, p.z);
    b.pole(m.metal, p.x, y, p.z, 0.2, 7.4, 0xb9bebd, 0.17, 12);
    const c = Math.cos(p.yaw);
    const n = Math.sin(p.yaw);
    for (const o of [5.4, 7]) b.beam(m.metal, [p.x, y + o, p.z], [p.x + 6.4 * c, y + o, p.z - 6.4 * n], 0.14, 0xb9bebd);
    k.plate(text, '#0a7a4b', '#fff', p.x + 4.2 * c, y + 5, p.z - 4.2 * n, p.yaw, w, h);
    post(p.x, p.z, 0.22, '標識の柱');
  };
  // 出口は南側の直線の手前。s = 0 は南西の直線の始まり
  const L = hwy.len;
  gantry(L - 560, '丘の上IC 出口\n500m');
  gantry(L - 120, '丘の上IC\n出口 ↖');
  const lp = (s: number, kind: 'limit100' | 'limit80' | 'merge') => {
    const p = beside(hwy, s, hwHalf + 1.3);
    k.sign(kind, p.x, p.z, p.yaw, { h: 2.6, size: 1.1 });
    post(p.x, p.z, 0.06, '標識');
  };
  for (const s of [640, 1500, 2300, 3000]) lp(s, 'limit100');
  for (let s = 100; s < L; s += 500) {
    const p = beside(hwy, s, hwHalf + 1);
    k.plate(String(Math.round(s / 100) / 10), '#0a7a4b', '#fff', p.x, height(p.x, p.z) + 1.2, p.z, p.yaw, 0.7, 0.42);
    b.pole(m.solid, p.x, height(p.x, p.z), p.z, 0.03, 1.4, 0xb9bfc0);
  }
  // 料金所
  for (const [road, frac] of [[exit, 0.76], [entry, 0.24]] as const) {
    const q = road.at(road.len * frac);
    const yaw = Math.atan2(-q.dx, -q.dz);
    const [lx, lz] = leftOf(q.dx, q.dz);
    const y = height(q.x, q.z);
    for (const s of [-1, 1]) {
      const x = q.x + lx * s * 3.6;
      const z = q.z + lz * s * 3.6;
      b.box(m.solid, x, y, z, 1.3, 0.25, 9, { rot: yaw, color: 0xc9c7be });
      b.box(m.solid, x, y + 0.25, z, 1.1, 2.3, 2.4, { rot: yaw, color: 0xe6e7e4 });
      b.pole(m.solid, x + q.dx * 3, y, z + q.dz * 3, 0.14, 5.2, 0xb4babb);
      b.pole(m.solid, x - q.dx * 3, y, z - q.dz * 3, 0.14, 5.2, 0xb4babb);
      colliders.push(box(x, z, 0.65, 4.5, yaw, '料金所'));
    }
    b.box(m.solid, q.x, y + 5.2, q.z, 12, 0.5, 9, { rot: yaw, color: 0x2f6f5a, bottom: true });
    k.plate('ETC 専用  20km/h', '#5b3a8c', '#fff', q.x - q.dx * 4.6, y + 4.1, q.z - q.dz * 4.6, yaw, 6, 1);
    lamps.push([q.x, y + 5, q.z]);
  }
  // 高速道路をまたぐ橋（見た目だけ）
  for (const [x, s] of [[60, -1], [-300, -1]] as const) {
    const z = s * SR;
    const y = height(x, z);
    b.box(m.solid, x, y + 6.6, z, 9, 1.2, 62, { color: 0xb8b7b0, bottom: true });
    for (const e of [-1, 1]) {
      b.box(m.solid, x + e * 4.4, y + 7.8, z, 0.2, 1, 62, { color: 0xc6c5be });
      b.box(m.solid, x, y - 1, z + e * 16, 7, 7.8, 1.6, { color: 0xaeada6 });
      colliders.push(box(x, z + e * 16, 3.5, 0.8, 0, '橋脚'));
    }
  }

  // ---- 一般道の標識 ----
  const near = (road: Road, x: number, z: number) => road.nodes.reduce((a, q) => (Math.hypot(q.x - x, q.z - z) < Math.hypot(a.x - x, a.z - z) ? q : a)).s;
  const ls = (s: number, dir: 1 | -1, kind: Parameters<Kit['sign']>[0], size = 0.75, h = 2) => {
    const p = beside(local, (s + local.len) % local.len, dir * 4.9);
    k.sign(kind, p.x, p.z, dir > 0 ? p.yaw : p.yaw + Math.PI, { h, size });
    post(p.x, p.z, 0.05, '標識');
  };
  const sIn = near(local, 60, 280);
  const sOut = near(local, -60, 280);
  ls(sIn - 45, 1, 'ic', 0.8, 2.2);
  ls(sIn + 45, -1, 'ic', 0.8, 2.2);
  for (const f of [0.17, 0.42, 0.66, 0.9]) {
    ls(local.len * f, 1, 'limit40');
    ls(local.len * f + 30, -1, 'limit40');
  }
  for (const f of [0.24, 0.36, 0.5, 0.57, 0.74, 0.84]) {
    ls(local.len * f, 1, 'curve', 0.8, 1.8);
    ls(local.len * f + 60, -1, 'curve', 0.8, 1.8);
  }
  // ランプの出口の一時停止と、入口の案内
  {
    const z = 280 + 5.2;
    k.mark(-60 + 1.5, z + 1.4, 0, 4.6, 0.42);
    k.text('止まれ', -60, z + 6.4, 0, 1.9, 5);
    k.sign('stop', -64.6, z + 5, 0, { h: 1.9, size: 0.75 });
    post(-64.6, z + 5, 0.05, '標識');
    k.plate('環状自動車道 入口', '#0a7a4b', '#fff', 66.5, height(66.5, 288) + 2.2, 288, Math.PI, 3.6, 0.8);
    b.pole(m.solid, 66.5, height(66.5, 288), 288.05, 0.06, 3, 0xb4babb);
    post(66.5, 288, 0.07, '標識');
  }

  // ---- 民家・畑・電柱 ----
  const clear = (x: number, z: number, d: number) => map.edge(x, z) > d;
  let seed = 700;
  for (const [x0, x1, z0, z1, n] of [[-230, 230, 215, 268, 16], [-330, -290, 100, 200, 4], [300, 350, 90, 190, 4], [-160, 160, 296, 340, 6]] as const)
    for (let i = 0, t = 0; i < n && t < 200; t++) {
      const x = x0 + r() * (x1 - x0);
      const z = z0 + r() * (z1 - z0);
      if (!clear(x, z, 12.5) || !colliders.every((c) => c.label !== '民家' || Math.hypot(c.x - x, c.z - z) > 18)) continue;
      const [w, d] = [9 + r() * 4, 7 + r() * 3];
      const turn = r() < 0.5 ? 0 : Math.PI / 2;
      building(k, x, z, w, d, 2, seed, turn);
      for (const [wx, wz, half, yaw] of homestead(k, x, z, turn, seed)) colliders.push(box(wx, wz, 0.12, half, yaw, '塀'));
      seed++;
      colliders.push(box(x, z, w / 2, d / 2, turn, '民家'));
      i++;
    }
  for (let i = 0; i < 26; i++) {
    const x = -210 + (i % 9) * 48 + r() * 6;
    const z = 120 + Math.floor(i / 9) * 32;
    const w = 40;
    const d = 26;
    if (![[-1, -1], [1, -1], [1, 1], [-1, 1], [0, 0]].every(([a, c]) => clear(x + (a * w) / 2, z + (c * d) / 2, 5))) continue;
    const y = Math.max(...[[-1, -1], [1, -1], [1, 1], [-1, 1]].map(([a, c]) => height(x + (a * w) / 2, z + (c * d) / 2))) + 0.1;
    // 田んぼ：あぜに囲まれた一段低い面に、稲の列を並べる
    const tint = ([[0.95, 1.25, 0.6], [1.75, 1.45, 0.6], [0.8, 1.1, 0.6], [1.5, 1.35, 0.55]] as P3[])[(r() * 4) | 0];
    const [hw2, hd2] = [w / 2, d / 2];
    const soil = [0x6b6a3f, 0x8d7c48, 0x5d6638, 0x857646][(tint[0] * 3) & 3];
    const ring = (o: number, up: number): P3[] => [[-1, 1], [1, 1], [1, -1], [-1, -1]].map(([e, f]) => [x + e * (hw2 + o), y + up, z + f * (hd2 + o)]);
    const [inner, lip, foot] = [ring(-0.7, 0), ring(-0.1, 0.26), ring(2.2, -1.5)];
    b.poly(m.concrete, inner, { color: soil, normal: [0, 1, 0] });
    const g: P3 = [0.74, 0.76, 0.56];
    for (let e = 0; e < 4; e++) for (const [A, B2] of [[inner, lip], [lip, foot]]) {
      const n: P3 = A === inner ? [0, 1, 0] : [[0, 0.8, 0.6], [0.6, 0.8, 0], [0, 0.8, -0.6], [-0.6, 0.8, 0]][e] as P3;
      const f2 = (e + 1) % 4;
      const pts = [B2[e], B2[f2], A[f2], A[e]];
      b.mesh(m.terrain, A === inner ? [A[e], A[f2], B2[f2], B2[e]].reverse() : pts, [n, n, n, n], [g, g, g, g]);
    }
    const step = getQuality() === 'low' ? 2.4 : 1.05;
    for (let q = -hd2 + 1.3; q < hd2 - 1; q += step) k.cropRow([x - hw2 + 1, y, z + q], [x + hw2 - 1, y, z + q], 0.62, tint);
    if (step < 2) for (let q = -hw2 + 2; q < hw2 - 1; q += 4) k.cropRow([x + q, y, z - hd2 + 1.2], [x + q, y, z + hd2 - 1.2], 0.6, tint);
  }
  const posts: Pt[] = [];
  for (let s = 0; s < local.len; s += 38) {
    const p = beside(local, s, -6.6);
    if (!clear(p.x, p.z, 2)) { posts.length = 0; continue; }
    k.utilityPole(p.x, p.z, p.yaw);
    post(p.x, p.z, 0.18, '電柱');
    if (posts.length) k.wires(posts[posts.length - 1], [p.x, p.z], p.yaw);
    posts.push([p.x, p.z]);
  }
  for (let s = 0; s < L; s += 60) {
    const p = beside(hwy, s, -0.9);
    const y = height(p.x, p.z);
    if (s % 180 === 0) {
      b.pole(m.metal, p.x, y, p.z, 0.1, 9.5, 0xa7adae, 0.07);
      const c = Math.cos(p.yaw);
      const n = Math.sin(p.yaw);
      b.beam(m.metal, [p.x - 2.6 * c, y + 9.6, p.z + 2.6 * n], [p.x + 2.6 * c, y + 9.6, p.z - 2.6 * n], 0.1, 0xa7adae);
      lamps.push([p.x - 3.6 * c, y + 9.4, p.z + 3.6 * n]);
    }
  }

  // ---- 森 ----
  const trees = STEP > 10 ? 1300 : 3000;
  for (let i = 0; i < trees; i++) {
    const x = (r() * 2 - 1) * 860;
    const z = (r() * 2 - 1) * 590;
    if (!clear(x, z, 5 + r() * 3)) continue;
    const flatZone = Math.abs(x) < 240 && z > 95 && z < SR;
    if (flatZone && r() < 0.88) continue;
    const s = 1.2 + r() * 1.1;
    const cedar = r() < 0.55;
    if (wood(x, z) > 0.75) { if (cedar) r(); continue; }
    k.tree(x, z, s * 1.25, r, cedar ? 'cedar' : 'round', map.edge(x, z) > 24);
    if (map.edge(x, z) < 26) post(x, z, 0.2 * s, '木');
  }
  for (const s of [-1, 1]) {
    colliders.push(box(0, s * (LZ - 12), LX, 1, 0, '山の端'), box(s * (LX - 12), 0, 1, LZ, 0, '山の端'));
  }

  // ---- 他の車の車線 ----
  const net = new LaneNet();
  const loopLane = (road: Road, off: number, limit: number, rev = false) => {
    const pts = road.offset(off);
    if (rev) pts.reverse();
    const lane = net.add(pts, limit / 3.6);
    net.link(lane, lane);
  };
  loopLane(hwy, 3.95, 100);
  loopLane(hwy, 7.55, 85);
  loopLane(hwy, -3.95, 100, true);
  loopLane(hwy, -7.55, 85, true);
  loopLane(local, 1.65, 42);
  loopLane(local, -1.65, 42, true);
  net.finalize();

  b.finish(root);
  const spawnOn = (name: string, road: Road, s: number, off: number, rev = false) => {
    const p = beside(road, s, off);
    return { name, x: p.x, z: p.z, yaw: rev ? p.yaw + Math.PI : p.yaw };
  };
  return {
    id: 'suburb', name: '郊外・高速道路', root, colliders, stalls: [], lanes: net, signals: null, traffic: 34, far: 1500, lamps,
    ground: { height, surface: (x, z) => (map.edge(x, z) > 0.35 ? GRASS : ROAD) },
    spawns: [
      spawnOn('高速道路の入口の手前', local, sIn - 70, 1.65),
      spawnOn('入口ランプ（合流の練習）', entry, entry.len * 0.34, 0),
      spawnOn('高速道路の路肩', hwy, 900, 10.4),
      spawnOn('峠道', local, near(local, 338, 0), 1.65),
      spawnOn('田舎道', local, sOut - 60, 1.65),
    ],
    limitAt: (x, z) => {
      let best: Hit | null = null;
      for (const h of map.hits(x, z)) if (h.e < 0.5 && (!best || h.e < best.e)) best = { ...h };
      return best ? ({ highway: 100, local: 40, exit: 40, entry: 40 } as Record<string, number>)[best.road.name] : null;
    },
  };
}

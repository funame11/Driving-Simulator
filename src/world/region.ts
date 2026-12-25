import { smooth } from './types';

type Pt = [number, number];

/** Math.hypot は遅いので、何十万回も使うところではこちらを使う */
const length = (x: number, z: number) => Math.sqrt(x * x + z * z);

/** 折れ線を円弧つきで描くための、向きと距離による道筋 */
export function turtle(x: number, z: number, headingDeg: number) {
  const pts: Pt[] = [[x, z]];
  let h = (headingDeg * Math.PI) / 180; // 0 = -z、左回りが +
  const api = {
    go(d: number) {
      x -= Math.sin(h) * d;
      z -= Math.cos(h) * d;
      pts.push([x, z]);
      return api;
    },
    /** 半径 r で deg 度曲がる（+ が左） */
    arc(r: number, deg: number) {
      const n = Math.max(2, Math.ceil(Math.abs(deg) / 7));
      const a = (deg * Math.PI) / 180 / n;
      const step = 2 * r * Math.sin(Math.abs(a) / 2);
      for (let i = 0; i < n; i++) {
        h += a / 2;
        x -= Math.sin(h) * step;
        z -= Math.cos(h) * step;
        h += a / 2;
        pts.push([x, z]);
      }
      return api;
    },
    pts,
    end: () => ({ x, z, h }),
  };
  return api;
}

/** 角の丸い長方形（時計回り: 上から見て北→東→南→西） */
export function roundRect(hx: number, hz: number, r: number, cx = 0, cz = 0): Pt[] {
  const pts: Pt[] = [];
  const corners: [number, number, number][] = [[hx - r, -hz + r, -90], [hx - r, hz - r, 0], [-hx + r, hz - r, 90], [-hx + r, -hz + r, 180]];
  for (const [x, z, a0] of corners) for (let i = 0; i <= 12; i++) {
    const a = ((a0 + (i / 12) * 90) * Math.PI) / 180;
    pts.push([cx + x + Math.cos(a) * r, cz + z + Math.sin(a) * r]);
  }
  pts.push(pts[0]);
  return pts;
}

/** 道路の形を「道路の端からの距離」で表す。負なら道路の中、正なら外側（島や歩道） */
export class Region {
  /** seg は線分ごとの [始点 x, z, 向き x, z, 長さの2乗の逆数] */
  private strokes: { seg: Float64Array; hw: number; box: [number, number, number, number] }[] = [];
  private boxes: [number, number, number, number][] = [];
  private islands: [number, number, number, number, number][] = [];
  private fillets: { x: number; z: number; hx: number; hz: number; r: number; q: number[] }[] = [];
  private data!: Float32Array;
  private nx!: number;
  private nz!: number;

  constructor(readonly x0: number, readonly z0: number, readonly x1: number, readonly z1: number, readonly cell = 0.25) {}

  stroke(pts: Pt[], halfWidth: number) {
    const xs = pts.map((p) => p[0]);
    const zs = pts.map((p) => p[1]);
    const seg = new Float64Array(Math.max(0, pts.length - 1) * 5);
    for (let i = 1; i < pts.length; i++) {
      const [ax, az] = pts[i - 1];
      const [vx, vz] = [pts[i][0] - ax, pts[i][1] - az];
      seg.set([ax, az, vx, vz, 1 / (vx * vx + vz * vz || 1)], (i - 1) * 5);
    }
    this.strokes.push({ seg, hw: halfWidth, box: [Math.min(...xs), Math.min(...zs), Math.max(...xs), Math.max(...zs)] });
    return this;
  }

  box(x0: number, z0: number, x1: number, z1: number) {
    this.boxes.push([Math.min(x0, x1), Math.min(z0, z1), Math.max(x0, x1), Math.max(z0, z1)]);
    return this;
  }

  /** 道路の中に作る、角の丸い島 */
  island(x0: number, z0: number, x1: number, z1: number, r = 0.6) {
    this.islands.push([x0, z0, x1, z1, r]);
    return this;
  }

  /** 直交する道の角を丸くする。q は対象の角（1: +x+z, 2: -x+z, 3: -x-z, 4: +x-z） */
  fillet(x: number, z: number, hx: number, hz: number, r: number, q = [1, 2, 3, 4]) {
    this.fillets.push({ x, z, hx, hz, r, q });
    return this;
  }

  private exact(x: number, z: number) {
    let d = 1e9;
    for (const o of this.boxes) {
      const qx = Math.abs(x - (o[0] + o[2]) / 2) - (o[2] - o[0]) / 2;
      const qz = Math.abs(z - (o[1] + o[3]) / 2) - (o[3] - o[1]) / 2;
      const q = qx > qz ? qx : qz;
      // 片方の向きだけで今より遠ければ、斜めの距離は調べなくてよい
      if (q >= d) continue;
      d = Math.min(d, q <= 0 ? q : length(qx > 0 ? qx : 0, qz > 0 ? qz : 0));
    }
    for (const s of this.strokes) {
      const o = s.box;
      const bx = Math.max(o[0] - x, 0, x - o[2]);
      const bz = Math.max(o[1] - z, 0, z - o[3]);
      const reach = d + s.hw;
      if (reach < 0 || bx * bx + bz * bz > reach * reach) continue;
      let m = 1e18;
      const g = s.seg;
      for (let i = 0; i < g.length; i += 5) {
        const px = x - g[i];
        const pz = z - g[i + 1];
        const vx = g[i + 2];
        const vz = g[i + 3];
        let t = (px * vx + pz * vz) * g[i + 4];
        t = t < 0 ? 0 : t > 1 ? 1 : t;
        const dx = px - vx * t;
        const dz = pz - vz * t;
        const q = dx * dx + dz * dz;
        if (q < m) m = q;
      }
      d = Math.min(d, Math.sqrt(m) - s.hw);
    }
    if (d > -0.5)
      for (const f of this.fillets) {
        const lx = x - f.x;
        const lz = z - f.z;
        const q = lx >= 0 ? (lz >= 0 ? 1 : 4) : lz >= 0 ? 2 : 3;
        if (!f.q.includes(q)) continue;
        const u = Math.abs(lx) - f.hx;
        const v = Math.abs(lz) - f.hz;
        if (u >= 0 && v >= 0 && u <= f.r && v <= f.r) d = Math.min(d, f.r - length(f.r - u, f.r - v));
      }
    for (const [a, b, c, e, r] of this.islands) {
      const qx = Math.abs(x - (a + c) / 2) - (c - a) / 2 + r;
      const qz = Math.abs(z - (b + e) / 2) - (e - b) / 2 + r;
      d = Math.max(d, r - length(Math.max(qx, 0), Math.max(qz, 0)) - Math.min(Math.max(qx, qz), 0));
    }
    return d;
  }

  bake() {
    this.nx = Math.round((this.x1 - this.x0) / this.cell) + 1;
    this.nz = Math.round((this.z1 - this.z0) / this.cell) + 1;
    this.data = new Float32Array(this.nx * this.nz);
    for (let j = 0; j < this.nz; j++) for (let i = 0; i < this.nx; i++) this.data[j * this.nx + i] = this.exact(this.x0 + i * this.cell, this.z0 + j * this.cell);
    return this;
  }

  dist(x: number, z: number) {
    const u = (x - this.x0) / this.cell;
    const v = (z - this.z0) / this.cell;
    const i = Math.floor(u);
    const j = Math.floor(v);
    if (i < 0 || j < 0 || i >= this.nx - 1 || j >= this.nz - 1) return 5;
    const k = j * this.nx + i;
    const a = u - i;
    const b = v - j;
    const D = this.data;
    return (D[k] * (1 - a) + D[k + 1] * a) * (1 - b) + (D[k + this.nx] * (1 - a) + D[k + this.nx + 1] * a) * b;
  }

  /** 縁石の高さ */
  curb(x: number, z: number, h: number) {
    return h * smooth(0, 0.14, this.dist(x, z));
  }

  /**
   * dist > level の範囲を三角形や四角形に分ける。平らな場所は横長の四角形にまとめる。
   * edge には境界の線分を渡す
   */
  trace(level: number, face: (pts: Pt[]) => void, edge?: (a: Pt, b: Pt) => void, fine?: (x: number, z: number) => boolean) {
    const { nx, nz, cell, data } = this;
    for (let j = 0; j < nz - 1; j++) {
      let run = -1;
      const z = this.z0 + j * cell;
      const flush = (i: number) => {
        if (run < 0) return;
        const a = this.x0 + run * cell;
        const b = this.x0 + i * cell;
        face([[a, z + cell], [b, z + cell], [b, z], [a, z]]);
        run = -1;
      };
      for (let i = 0; i < nx - 1; i++) {
        const k = j * nx + i;
        const v0 = data[k + nx] - level;
        const v1 = data[k + nx + 1] - level;
        const v2 = data[k + 1] - level;
        const v3 = data[k] - level;
        const x = this.x0 + i * cell;
        if (v0 > 0 && v1 > 0 && v2 > 0 && v3 > 0) {
          if (fine?.(x, z)) {
            flush(i);
            face([[x, z + cell], [x + cell, z + cell], [x + cell, z], [x, z]]);
          } else if (run < 0) run = i;
          else if (i - run >= 64) { flush(i); run = i; }
          continue;
        }
        flush(i);
        if (v0 <= 0 && v1 <= 0 && v2 <= 0 && v3 <= 0) continue;
        const v = [v0, v1, v2, v3];
        const c: Pt[] = [[x, z + cell], [x + cell, z + cell], [x + cell, z], [x, z]];
        const out: Pt[] = [];
        const cut: Pt[] = [];
        for (let e = 0; e < 4; e++) {
          const f = (e + 1) % 4;
          if (v[e] > 0) out.push(c[e]);
          if (v[e] > 0 !== v[f] > 0) {
            const t = v[e] / (v[e] - v[f]);
            const p: Pt = [c[e][0] + (c[f][0] - c[e][0]) * t, c[e][1] + (c[f][1] - c[e][1]) * t];
            out.push(p);
            cut.push(p);
            // 出る点から入る点へ向かう辺が境界
            if (edge && cut.length === 2) edge(v[e] > 0 ? cut[1] : cut[0], v[e] > 0 ? cut[0] : cut[1]);
          }
        }
        if (out.length >= 3) face(out);
      }
      flush(nx - 1);
    }
  }
}

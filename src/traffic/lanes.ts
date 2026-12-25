import { leftOf } from '../world/types';

export interface Conflict {
  lane: number;
  /** 自分の経路上での交差位置 */
  s: number;
  /** 相手の経路上での交差位置（通り抜けたと言えるところ） */
  so: number;
  /** 相手の経路上で、近づきはじめるところ */
  si: number;
}

export interface Lane {
  id: number;
  x: number[];
  z: number[];
  s: number[];
  len: number;
  /** 制限速度 [m/s] */
  limit: number;
  /** 各点でのカーブに応じた速度の上限 */
  cap: number[];
  next: number[];
  prev: number[];
  /** 交差点の中の経路なら、その交差点の番号 */
  junction: number;
  /** -1 左折, 0 直進, 1 右折 */
  turn: -1 | 0 | 1;
  /** 終わりにある信号（なければ -1） */
  signal: number;
  /** 終わりで一時停止するか */
  stop: boolean;
  /** 広い交差点の中ほどの短い道。信号が変わったあとも、少しのあいだは通り抜けてよい */
  clear: boolean;
  conflicts: Conflict[];
  /** 優先度。数字が大きいほうが先に進める */
  rank: number;
}

export interface Hit {
  lane: Lane;
  s: number;
  /** 車線中央からのずれ（左が +） */
  off: number;
}

export class LaneNet {
  readonly lanes: Lane[] = [];
  private grid = new Map<number, [number, number][]>();

  add(pts: [number, number][], limit: number, o: Partial<Pick<Lane, 'signal' | 'stop' | 'junction' | 'turn' | 'rank' | 'clear'>> = {}): Lane {
    // 細かく等間隔に取り直す
    const x: number[] = [];
    const z: number[] = [];
    const s: number[] = [];
    let len = 0;
    const put = (a: number, b: number) => {
      if (x.length) len += Math.hypot(a - x[x.length - 1], b - z[z.length - 1]);
      x.push(a);
      z.push(b);
      s.push(len);
    };
    for (let i = 0; i < pts.length; i++) {
      if (i) {
        const [ax, az] = pts[i - 1];
        const [bx, bz] = pts[i];
        const d = Math.hypot(bx - ax, bz - az);
        if (d < 1e-3) continue;
        const n = Math.max(1, Math.ceil(d / 4));
        for (let k = 1; k <= n; k++) put(ax + ((bx - ax) * k) / n, az + ((bz - az) * k) / n);
      } else put(pts[0][0], pts[0][1]);
    }
    const cap = x.map((_, i) => {
      const a = Math.max(0, i - 2);
      const b = Math.min(x.length - 1, i + 2);
      if (b - a < 2) return limit;
      const h1 = Math.atan2(z[a + 1] - z[a], x[a + 1] - x[a]);
      const h2 = Math.atan2(z[b] - z[b - 1], x[b] - x[b - 1]);
      let d = Math.abs(h2 - h1);
      if (d > Math.PI) d = Math.PI * 2 - d;
      const r = d > 1e-3 ? (s[b] - s[a]) / d : 1e5;
      return Math.min(limit, Math.max(2.5, Math.sqrt(2 * r)));
    });
    const lane: Lane = {
      id: this.lanes.length, x, z, s, len, limit, cap, next: [], prev: [], conflicts: [],
      junction: o.junction ?? -1, turn: o.turn ?? 0, signal: o.signal ?? -1, stop: o.stop ?? false, clear: o.clear ?? false, rank: o.rank ?? 3,
    };
    this.lanes.push(lane);
    return lane;
  }

  link(a: Lane, b: Lane) {
    a.next.push(b.id);
    b.prev.push(a.id);
  }

  /** 交差点の中の経路を作り、前後の車線とつなぐ。as を渡すと、向きの差によらず、その曲がり方として扱う */
  connect(a: Lane, b: Lane, junction: number, limit: number, rank: number, as?: -1 | 0 | 1) {
    const n = a.x.length - 1;
    const p0: [number, number] = [a.x[n], a.z[n]];
    const p3: [number, number] = [b.x[0], b.z[0]];
    const d0 = norm(a.x[n] - a.x[n - 1], a.z[n] - a.z[n - 1]);
    const d1 = norm(b.x[1] - b.x[0], b.z[1] - b.z[0]);
    const cross = d0[0] * d1[1] - d0[1] * d1[0];
    const turn = as ?? (Math.abs(cross) < 0.3 ? 0 : cross > 0 ? 1 : -1);
    const pts: [number, number][] = [p0];
    if (as === 0) {
      // 道なりに少し曲がる交差点もあるので、前後の向きになめらかにつなぐ
      const k = Math.hypot(p3[0] - p0[0], p3[1] - p0[1]) / 3;
      for (let i = 1; i <= 10; i++) {
        const t = i / 10;
        const u = 1 - t;
        const f = (j: 0 | 1) => u * u * u * p0[j] + 3 * u * u * t * (p0[j] + d0[j] * k) + 3 * u * t * t * (p3[j] - d1[j] * k) + t * t * t * p3[j];
        pts.push([f(0), f(1)]);
      }
    } else if (turn === 0) {
      for (let i = 1; i <= 8; i++) {
        const t = i / 8;
        const k = t * t * (3 - 2 * t);
        const along = (p3[0] - p0[0]) * d0[0] + (p3[1] - p0[1]) * d0[1];
        const lat: [number, number] = [p3[0] - p0[0] - along * d0[0], p3[1] - p0[1] - along * d0[1]];
        pts.push([p0[0] + d0[0] * along * t + lat[0] * k, p0[1] + d0[1] * along * t + lat[1] * k]);
      }
    } else {
      // 2本の直線の交点を角とし、できるだけ大きな円弧で曲がる
      const wx = p3[0] - p0[0];
      const wz = p3[1] - p0[1];
      const ta = (wx * d1[1] - wz * d1[0]) / cross;
      const tb = -(wx * d0[1] - wz * d0[0]) / cross;
      const c: [number, number] = [p0[0] + d0[0] * ta, p0[1] + d0[1] * ta];
      const r = Math.max(1, Math.min(ta, Math.abs(tb), turn > 0 ? 11 : 7.5));
      const s: [number, number] = [c[0] - d0[0] * r, c[1] - d0[1] * r];
      const e: [number, number] = [c[0] + d1[0] * r, c[1] + d1[1] * r];
      pts.push(s);
      for (let i = 1; i <= 12; i++) {
        const a2 = (i / 12) * (Math.PI / 2);
        const u = 1 - Math.sin(a2);
        const v = 1 - Math.cos(a2);
        pts.push([c[0] + (s[0] - c[0]) * u + (e[0] - c[0]) * v, c[1] + (s[1] - c[1]) * u + (e[1] - c[1]) * v]);
      }
      pts.push(p3);
    }
    const lane = this.add(pts, turn ? Math.min(limit, turn > 0 ? 6 : 4.6) : limit, { junction, turn, rank: rank * 2 - (turn > 0 ? 1 : 0) });
    this.link(a, lane);
    this.link(lane, b);
    return lane;
  }

  /** 交差点の中でぶつかり得る経路の組を調べ、検索用の升目を作る */
  finalize() {
    const by = new Map<number, Lane[]>();
    for (const l of this.lanes) if (l.junction >= 0) by.set(l.junction, [...(by.get(l.junction) ?? []), l]);
    const R = 2.3;
    for (const list of by.values()) {
      const paths = list.map((l) => {
        const p = dense(l);
        const { x, z } = p;
        return { l, p, x0: Math.min(...x), x1: Math.max(...x), z0: Math.min(...z), z1: Math.max(...z) };
      });
      for (const A of paths) for (const B of paths) {
        const [a, b] = [A.l, B.l];
        if (a === b || a.prev[0] === b.prev[0]) continue;
        if (A.x0 - B.x1 > R || B.x0 - A.x1 > R || A.z0 - B.z1 > R || B.z0 - A.z1 > R) continue;
        let hit: Conflict | null = null;
        const [P, Q] = [A.p, B.p];
        const n = Q.s.length;
        for (let u = 0; u < P.s.length; u++) for (let k = 0; k < n;) {
          const as = P.s[u];
          const bs = Q.s[k];
          const dx = P.x[u] - Q.x[k];
          const dz = P.z[u] - Q.z[k];
          // Math.hypot は遅いので使わない
          const d = Math.sqrt(dx * dx + dz * dz);
          if (d < R) {
            // 自分の側は最初に近づく点、相手の側は近づきはじめと、通り抜けたと言える点（最後に近づく点）
            hit ??= { lane: b.id, s: as, so: bs, si: bs };
            hit.so = Math.max(hit.so, bs);
            hit.si = Math.min(hit.si, bs);
          }
          // 離れているあいだは、届くはずのない点を飛ばす
          for (k++; k < n && Q.s[k] - bs < d - R - 0.01; k++);
        }
        if (hit) a.conflicts.push(hit);
      }
    }
    for (const l of this.lanes) for (let i = 0; i < l.x.length; i++) {
      const k = key(l.x[i], l.z[i]);
      const c = this.grid.get(k);
      if (c) c.push([l.id, i]);
      else this.grid.set(k, [[l.id, i]]);
    }
  }

  /** どれかの車線から r [m]（7 まで）より近いか */
  close(x: number, z: number, r: number) {
    const [i0, j0] = [Math.floor(x / 8), Math.floor(z / 8)];
    for (let i = i0 - 1; i <= i0 + 1; i++) for (let j = j0 - 1; j <= j0 + 1; j++) for (const [id, n] of this.grid.get(i * 100003 + j) ?? []) {
      const l = this.lanes[id];
      const a = Math.min(n, l.x.length - 2);
      const [ux, uz] = [l.x[a + 1] - l.x[a], l.z[a + 1] - l.z[a]];
      const t = Math.max(0, Math.min(1, ((x - l.x[a]) * ux + (z - l.z[a]) * uz) / (ux * ux + uz * uz)));
      if (Math.hypot(l.x[a] + ux * t - x, l.z[a] + uz * t - z) < r) return true;
    }
    return false;
  }

  /** 位置と向きに合う、最も近い車線 */
  nearest(x: number, z: number, dx: number, dz: number, maxOff = 2.6, junctions = false): Hit | null {
    let best: Hit | null = null;
    const i0 = Math.floor(x / 8);
    const j0 = Math.floor(z / 8);
    for (let i = i0 - 1; i <= i0 + 1; i++) for (let j = j0 - 1; j <= j0 + 1; j++) {
      for (const [id, n] of this.grid.get(i * 100003 + j) ?? []) {
        const l = this.lanes[id];
        if (!junctions && l.junction >= 0) continue;
        const a = Math.min(n, l.x.length - 2);
        const ux = l.x[a + 1] - l.x[a];
        const uz = l.z[a + 1] - l.z[a];
        const len = Math.hypot(ux, uz);
        if ((ux * dx + uz * dz) / len < 0.75) continue;
        const t = ((x - l.x[a]) * ux + (z - l.z[a]) * uz) / len;
        if (t < -4.5 || t > len + 4.5) continue;
        const [lx, lz] = leftOf(ux / len, uz / len);
        const off = (x - l.x[a]) * lx + (z - l.z[a]) * lz;
        if (Math.abs(off) < maxOff && (!best || Math.abs(off) < Math.abs(best.off) - 0.01)) best = { lane: l, s: l.s[a] + t, off };
      }
    }
    return best;
  }
}

const key = (x: number, z: number) => Math.floor(x / 8) * 100003 + Math.floor(z / 8);
const norm = (x: number, z: number): [number, number] => {
  const l = Math.hypot(x, z) || 1;
  return [x / l, z / l];
};
/** 経路の上の、細かく等間隔な点 */
function dense(l: Lane) {
  const n = Math.floor(l.len / 0.8) + 2;
  const out = { x: new Float64Array(n), z: new Float64Array(n), s: new Float64Array(n) };
  let i = 0;
  const p = { x: 0, z: 0 };
  for (let s = 0; s <= l.len; s += 0.8) {
    pointAt(l, s, p);
    [out.x[i], out.z[i], out.s[i++]] = [p.x, p.z, s];
  }
  return { x: out.x.subarray(0, i), z: out.z.subarray(0, i), s: out.s.subarray(0, i) };
}

export function pointAt(l: Lane, s: number, out: { x: number; z: number }) {
  const S = l.s;
  const n = S.length;
  if (s <= 0 || s >= l.len) {
    const a = s <= 0 ? 0 : n - 2;
    const d = S[a + 1] - S[a];
    const t = (s - S[a]) / d;
    out.x = l.x[a] + (l.x[a + 1] - l.x[a]) * t;
    out.z = l.z[a] + (l.z[a + 1] - l.z[a]) * t;
    return out;
  }
  let lo = 0;
  let hi = n - 1;
  while (hi - lo > 1) {
    const m = (lo + hi) >> 1;
    if (S[m] <= s) lo = m;
    else hi = m;
  }
  const t = (s - S[lo]) / (S[hi] - S[lo]);
  out.x = l.x[lo] + (l.x[hi] - l.x[lo]) * t;
  out.z = l.z[lo] + (l.z[hi] - l.z[lo]) * t;
  return out;
}

export function capAt(l: Lane, s: number) {
  let i = 0;
  while (i < l.s.length - 1 && l.s[i + 1] < s) i++;
  return l.cap[i];
}

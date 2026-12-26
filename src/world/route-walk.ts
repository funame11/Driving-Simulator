import type { Collider } from '../physics/ground';
import type { SignalSystem } from '../traffic/signals';
import { along, type RouteEdge, type RouteIndex, type XZ } from './route-data';
import { profile, SHORT, storage, type Approach } from './route-roads';

/** 横断歩道。(x, z) は道の左の縁、u は左から右へ渡る向き、w は渡る長さ。group が -1 なら信号はない */
export interface Zebra { x: number; z: number; ux: number; uz: number; w: number; s: number; group: number; signals: SignalSystem; id: number }

/** 歩道の片側。side は、道の a から b を向いて左が 1、右が -1 */
export interface Side { edge: RouteEdge; side: 1 | -1; from: number; to: number }

/** 縁石や建物から、体の中心までの余裕 [m] */
const PAD = 0.66;
/** 歩ける歩道の、いちばん狭い幅 [m] */
export const NARROW = 1.3;

/** 歩道のつながり。道のデータから、そのつど求める */
export class WalkMap {
  private arms: { edge: RouteEdge; end: 0 | 1; a: number }[][];
  private zebras = new Map<string, Zebra>();
  private plain = new Map<RouteEdge, Zebra[]>();
  private boxes: [number, number, number, number][];
  private number = new Map<RouteEdge, number>();
  private near: Collider[] = [];

  constructor(
    readonly ix: RouteIndex, approaches: Approach[], signals: SignalSystem,
    private grid: { near: (x: number, z: number, r: number, out: Collider[]) => Collider[] },
    /** 街を作り終えた所か */
    readonly ready: (x: number, z: number) => boolean,
    /** 車線の中心から r [m] より近いか */
    readonly nearLane: (x: number, z: number, r: number) => boolean,
    /** 駅の入口など、人が立って待つ所 [x, z, 向き] */
    readonly posts: [number, number, number][] = [],
    /** 人の多い所 [x, z] */
    readonly busy: XZ[] = [],
    /** 信号のない横断歩道の場所 [x, z] */
    free: XZ[] = [],
  ) {
    ix.edges.forEach((e, i) => this.number.set(e, i));
    this.boxes = ix.edges.map((e) => [Math.min(...e.x), Math.max(...e.x), Math.min(...e.z), Math.max(...e.z)]);
    this.arms = ix.nodes.map(() => []);
    for (const e of ix.edges) for (const end of [0, 1] as const) {
      const [p, q] = [along(e, end ? e.len : 0), along(e, end ? e.len - Math.min(20, e.len / 2) : Math.min(20, e.len / 2))];
      this.arms[end ? e.b : e.a].push({ edge: e, end, a: Math.atan2(q.z - p.z, q.x - p.x) });
    }
    for (const l of this.arms) l.sort((a, b) => a.a - b.a);
    for (const a of approaches) {
      const { edge: e, end } = a;
      // 路面に横断歩道を描く条件と同じ
      if (a.group < 0 || storage(ix, e) < SHORT || (end ? e.len - a.s : a.s) <= 9) continue;
      const z = this.make(e, a.s + (end ? 3.7 : -3.7), a.group, signals, this.zebras.size);
      if (z) this.zebras.set(this.key(e, end), z);
    }
    free.forEach(([x, z], i) => {
      let best: { d: number; e: RouteEdge; s: number } = { d: 15, e: ix.edges[0], s: 0 };
      for (const e of ix.edges) e.x.forEach((u, n) => {
        const d = Math.hypot(u - x, e.z[n] - z);
        if (d >= best.d) return;
        const q = along(e, e.s[n]);
        best = { d, e, s: e.s[n] + (x - q.x) * -q.lz + (z - q.z) * q.lx };
      });
      const c = best.d < 15 && this.make(best.e, best.s, -1, signals, 1e6 + i);
      if (c) this.plain.set(best.e, [...(this.plain.get(best.e) ?? []), c]);
    });
  }

  private make(e: RouteEdge, s: number, group: number, signals: SignalSystem, id: number): Zebra | null {
    const q = along(e, s);
    if (this.room(e, 1, s) < NARROW || this.room(e, -1, s) < NARROW) return null;
    return { x: q.x + (q.lx * q.car) / 2, z: q.z + (q.lz * q.car) / 2, ux: -q.lx, uz: -q.lz, w: q.car, s, group, signals, id };
  }

  /** 道の途中にある、信号のない横断歩道 */
  middle(e: RouteEdge): readonly Zebra[] {
    return this.plain.get(e) ?? [];
  }

  private key = (e: RouteEdge, end: 0 | 1) => `${this.number.get(e)}:${end}`;
  zebra(e: RouteEdge, end: 0 | 1) {
    return this.zebras.get(this.key(e, end)) ?? null;
  }

  /** 歩道の幅 */
  room(e: RouteEdge, side: 1 | -1, s: number) {
    const q = along(e, s);
    return (side > 0 ? q.L : q.R) - q.car / 2;
  }

  /** 歩道を歩く範囲の端。横断歩道があれば、そこまで */
  limit(e: RouteEdge, end: 0 | 1) {
    const z = this.zebra(e, end);
    if (z) return z.s;
    const node = this.ix.nodes[end ? e.b : e.a];
    const d = Math.min(e.len / 2 - 0.5, node.end ? 2 : e.flare[end] + 1);
    return end ? e.len - d : d;
  }

  /** (x, z) から r [m] までにある歩道 */
  sides(x: number, z: number, r: number): Side[] {
    const out: Side[] = [];
    this.ix.edges.forEach((edge, i) => {
      const [x0, x1, z0, z1] = this.boxes[i];
      if (x0 - r > x || x1 + r < x || z0 - r > z || z1 + r < z || edge.inner) return;
      const [a, b] = [this.limit(edge, 0), this.limit(edge, 1)];
      let [from, to] = [Infinity, -Infinity];
      for (let s = a; s <= b; s += 8) {
        const q = along(edge, s);
        if (Math.hypot(q.x - x, q.z - z) < r) { from = Math.min(from, s); to = Math.max(to, s); }
      }
      if (to - from < 12) return;
      for (const side of [1, -1] as const) if (this.room(edge, side, (from + to) / 2) >= NARROW) out.push({ edge, side, from, to });
    });
    return out;
  }

  /** 歩道の上の位置。f は車道側 0 から建物側 1 */
  lateral(e: RouteEdge, side: 1 | -1, s: number, f: number) {
    const q = along(e, s);
    const w = (side > 0 ? q.L : q.R) - q.car / 2;
    return q.car / 2 + (w < PAD * 2 ? w / 2 : PAD + (w - PAD * 2) * f);
  }

  /** 自転車が車道の青い帯を走るときの、道の中心からの距離。車と並ぶ余裕がなければ null */
  lane(e: RouteEdge, s: number) {
    const q = along(e, s);
    const w = profile(e, s, q.car);
    const o = q.car / 2 - 0.62;
    return o - (w.half - w.lane / 2) > 1.4 ? o : null;
  }

  /** 体の幅 r の分だけ、物のない所か */
  free(x: number, z: number, r: number) {
    for (const c of this.grid.near(x, z, r + 0.1, this.near)) {
      const [dx, dz] = [x - c.x, z - c.z];
      const u = Math.max(0, Math.abs(dx * Math.cos(c.rot) - dz * Math.sin(c.rot)) - c.hx);
      const v = Math.max(0, Math.abs(dx * Math.sin(c.rot) + dz * Math.cos(c.rot)) - c.hz);
      if (Math.hypot(u, v) - c.r < r) return false;
    }
    return true;
  }

  /** 物がなく、車の通り道からも離れた所か */
  safe(x: number, z: number, r: number, lane = 1.4) {
    return !this.nearLane(x, z, lane) && this.free(x, z, r);
  }

  /** 交差点の角を曲がって、となりの道の歩道へ出る道のり。通れなければ null */
  corner(e: RouteEdge, side: 1 | -1, end: 0 | 1, from: XZ, f: number): { edge: RouteEdge; side: 1 | -1; end: 0 | 1; pts: XZ[] } | null {
    const list = this.arms[end ? e.b : e.a];
    if (list.length < 2) return null;
    const i = list.findIndex((a) => a.edge === e && a.end === end);
    // 交差点から出ていく向きで見て、左側の歩道か
    const left = (side > 0) === !end;
    const o = list[(i + (left ? -1 : 1) + list.length) % list.length];
    if (o.edge === e || o.edge.inner) return null;
    const os = (left ? -1 : 1) * (o.end ? -1 : 1) as 1 | -1;
    const s = this.limit(o.edge, o.end);
    if (this.room(o.edge, os, s) < NARROW) return null;
    const at = (edge: RouteEdge, sd: number, q: number, k: number): XZ => {
      const p = along(edge, q);
      const l = this.lateral(edge, sd as 1, q, k) * sd;
      return [p.x + p.lx * l, p.z + p.lz * l];
    };
    const to = at(o.edge, os, s, f);
    // 両方の歩道を延ばした線の交わる所
    const [p, q] = [along(e, this.limit(e, end)), along(o.edge, s)];
    const [ax, az, bx, bz] = [-p.lz, p.lx, -q.lz, q.lx];
    const det = ax * bz - az * bx;
    const ways: XZ[][] = [[from, to]];
    if (Math.abs(det) > 0.3) {
      const t = ((to[0] - from[0]) * bz - (to[1] - from[1]) * bx) / det;
      const m: XZ = [from[0] + ax * t, from[1] + az * t];
      if (Math.abs(t) < 30) for (const k of [0.4, 0.7, 1]) {
        const c: XZ = [(from[0] + to[0]) / 2 * (1 - k) + m[0] * k, (from[1] + to[1]) / 2 * (1 - k) + m[1] * k];
        ways.push(Array.from({ length: 7 }, (_, n) => { const t2 = n / 6; const u = 1 - t2; return [u * u * from[0] + 2 * u * t2 * c[0] + t2 * t2 * to[0], u * u * from[1] + 2 * u * t2 * c[1] + t2 * t2 * to[1]] as XZ; }));
      }
    }
    for (const pts of ways) if (this.open(pts)) return { edge: o.edge, side: os, end: o.end, pts };
    return null;
  }

  /** 折れ線の上に、物も車線もないか */
  private open(pts: XZ[]) {
    for (let i = 1; i < pts.length; i++) {
      const [a, b] = [pts[i - 1], pts[i]];
      const d = Math.hypot(b[0] - a[0], b[1] - a[1]);
      if (d > 45) return false;
      for (let t = 0; t <= d; t += 0.6) {
        const [x, z] = [a[0] + ((b[0] - a[0]) * t) / d, a[1] + ((b[1] - a[1]) * t) / d];
        if (this.nearLane(x, z, 1.7) || !this.free(x, z, 0.28)) return false;
      }
    }
    return true;
  }
}

import { leftOf } from '../world/types';
import { LaneNet, type Lane } from './lanes';
import type { SignalSystem } from './signals';

type Pt = [number, number];

export interface NetNode {
  x: number;
  z: number;
  /** signal: 信号 / stop: 優先でない方向に一時停止 / free: 道なり */
  kind: 'signal' | 'stop' | 'free';
  /** 優先道路の向き（stop のとき） */
  main?: 'x' | 'z';
}

export interface NetEdge {
  a: number;
  b: number;
  pts: Pt[];
  /** 片側の車線数 */
  n: number;
  /** 車線幅 */
  w: number;
  limit: number;
  /** それぞれの端で、交差点の中心から停止線までの距離 */
  stopA: number;
  stopB: number;
  /** 交差点の中心から、出た先の車線が始まるまでの距離 */
  startA: number;
  startB: number;
}

export interface Approach {
  node: number;
  /** 停止線の中央（進む側の車線全体の中心） */
  x: number;
  z: number;
  /** 進行方向 */
  dx: number;
  dz: number;
  n: number;
  w: number;
  limit: number;
  kind: NetNode['kind'];
  /** この方向が一時停止か */
  stop: boolean;
  group: number;
  turns: Set<number>[];
}

export function offsetLine(pts: Pt[], off: number): Pt[] {
  return pts.map((p, i) => {
    const a = pts[Math.max(0, i - 1)];
    const c = pts[Math.min(pts.length - 1, i + 1)];
    let ux = p[0] - a[0];
    let uz = p[1] - a[1];
    let vx = c[0] - p[0];
    let vz = c[1] - p[1];
    const lu = Math.hypot(ux, uz);
    const lv = Math.hypot(vx, vz);
    if (lu < 1e-6) { ux = vx / lv; uz = vz / lv; } else { ux /= lu; uz /= lu; }
    if (lv < 1e-6) { vx = ux; vz = uz; } else { vx /= lv; vz /= lv; }
    const [l1x, l1z] = leftOf(ux, uz);
    const [l2x, l2z] = leftOf(vx, vz);
    const mx = l1x + l2x;
    const mz = l1z + l2z;
    const k = (2 * off) / (mx * mx + mz * mz);
    return [p[0] + mx * k, p[1] + mz * k];
  });
}

export function lineLength(pts: Pt[]) {
  let l = 0;
  for (let i = 1; i < pts.length; i++) l += Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]);
  return l;
}

export function trimLine(pts: Pt[], from: number, to: number): Pt[] {
  const out: Pt[] = [];
  let s = 0;
  const len = lineLength(pts);
  const end = len - to;
  for (let i = 1; i < pts.length; i++) {
    const [ax, az] = pts[i - 1];
    const [bx, bz] = pts[i];
    const d = Math.hypot(bx - ax, bz - az);
    const at = (q: number): Pt => [ax + ((bx - ax) * (q - s)) / d, az + ((bz - az) * (q - s)) / d];
    if (s + d >= from && s <= end) {
      if (!out.length) out.push(at(Math.max(from, s)));
      if (s + d <= end) out.push([bx, bz]);
      else out.push(at(end));
    }
    s += d;
  }
  return out.filter((p, i) => !i || Math.hypot(p[0] - out[i - 1][0], p[1] - out[i - 1][1]) > 1e-3);
}

/** 交差点と道路のつながりから車線網を作る。停止線の位置も返すので、標示や信号の配置に使う */
export function buildNetwork(net: LaneNet, signals: SignalSystem, nodes: NetNode[], edges: NetEdge[]): Approach[] {
  const approaches: Approach[] = [];
  const sig = nodes.map((n, i) => (n.kind === 'signal' ? signals.addJunction((i * 7.3) % 20) : -1));
  const inbound: { lane: Lane; idx: number; n: number; node: number; edge: number; ap: Approach }[] = [];
  const outbound: { lane: Lane; idx: number; n: number; node: number; edge: number }[] = [];
  const axisOf = (dx: number, dz: number) => (Math.abs(dx) > Math.abs(dz) ? 'x' : 'z');

  edges.forEach((e, ei) => {
    for (const rev of [false, true]) {
      const pts = rev ? [...e.pts].reverse() : e.pts;
      const from = rev ? e.b : e.a;
      const to = rev ? e.a : e.b;
      const start = rev ? e.startB : e.startA;
      const stop = rev ? e.stopA : e.stopB;
      const node = nodes[to];
      const q = pts[pts.length - 1];
      const o = pts[pts.length - 2];
      const l = Math.hypot(q[0] - o[0], q[1] - o[1]);
      const dx = (q[0] - o[0]) / l;
      const dz = (q[1] - o[1]) / l;
      const axis = axisOf(dx, dz);
      const group = sig[to] >= 0 ? sig[to] * 2 + (axis === 'x' ? 1 : 0) : -1;
      const isStop = node.kind === 'stop' && node.main !== axis;
      const [lx, lz] = leftOf(dx, dz);
      const mid = (e.n * e.w) / 2;
      const ap: Approach = {
        node: to, dx, dz, n: e.n, w: e.w, limit: e.limit, kind: node.kind, stop: isStop, group, turns: [],
        x: q[0] - dx * stop + lx * mid, z: q[1] - dz * stop + lz * mid,
      };
      approaches.push(ap);
      for (let i = 0; i < e.n; i++) {
        // i = 0 が最も左の車線
        const off = (e.n - 0.5 - i) * e.w;
        const line = trimLine(offsetLine(pts, off), start, stop);
        const lane = net.add(line, e.limit / 3.6, { signal: group, stop: isStop, rank: isStop ? 1 : 3 });
        inbound.push({ lane, idx: i, n: e.n, node: to, edge: ei, ap });
        outbound.push({ lane, idx: i, n: e.n, node: from, edge: ei });
      }
    }
  });

  for (const a of inbound) {
    const outs = outbound.filter((o) => o.node === a.node && o.edge !== a.edge);
    const turnTo = (o: (typeof outs)[0]) => {
      const c = a.ap.dx * (o.lane.z[1] - o.lane.z[0]) - a.ap.dz * (o.lane.x[1] - o.lane.x[0]);
      const l = Math.hypot(o.lane.x[1] - o.lane.x[0], o.lane.z[1] - o.lane.z[0]);
      return Math.abs(c / l) < 0.3 ? 0 : c > 0 ? 1 : -1;
    };
    const avail = new Set(outs.map(turnTo));
    let allow = new Set<number>(a.n === 1 ? [-1, 0, 1] : a.idx === 0 ? [-1, 0] : a.idx === a.n - 1 ? [0, 1] : [0]);
    allow = new Set([...allow].filter((t) => avail.has(t as -1 | 0 | 1)));
    if (!allow.size) allow = avail;
    a.ap.turns[a.idx] = allow;
    for (const t of allow) {
      const group = outs.filter((o) => turnTo(o) === t);
      const n = group[0].n;
      const want = t === 0 ? Math.min(a.idx, n - 1) : t < 0 ? 0 : n - 1;
      const o = group.find((g) => g.idx === want)!;
      net.connect(a.lane, o.lane, a.node, Math.min(a.lane.limit, 13.9), a.lane.rank);
    }
  }
  return approaches;
}

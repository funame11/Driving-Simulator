import type { Lane, LaneNet } from '../traffic/lanes';
import type { SignalSystem } from '../traffic/signals';
import { along, type RouteEdge, type RouteIndex, type XZ } from './route-data';

/** 右折レーンの分だけ広がっている割合（0〜1）。side 0 は a 側、1 は b 側 */
export function widen(e: RouteEdge, side: 0 | 1, s: number) {
  const p = e.pk[side];
  if (!p) return 0;
  const f = Math.max(0, Math.min(1, (p + 22 + e.taper - (side ? e.len - s : s)) / e.taper));
  return f * f * (3 - 2 * f);
}

/** 道の横断面：左右の路肩を除いた幅の半分と、車線の幅 */
export function profile(e: RouteEdge, s: number, car: number) {
  const f = Math.max(widen(e, 0, s), widen(e, 1, s));
  const half = car / 2 - e.sh;
  return { half, lane: half * (1 - f / 3), f };
}

/** 交差点への入り口 */
export interface Approach {
  edge: RouteEdge;
  node: number;
  /** b 側の端から入るなら 1 */
  end: 0 | 1;
  /** 交差点へ向かう向き */
  dx: number;
  dz: number;
  yaw: number;
  /** 停止線の、道に沿った位置 */
  s: number;
  group: number;
  /** 左の車線から曲がれる方向 */
  turns: Set<number>[];
  /** 右折レーンがあり、実際に右へ曲がる道もある */
  pocket: boolean;
}

/** 交差点と道のつながりから、車線と信号の割り当てを作る */
export function routeLanes(ix: RouteIndex, net: LaneNet, signals: SignalSystem): Approach[] {
  const at = (node: number) => ix.edges.filter((e) => e.a === node || e.b === node);
  // 本線につながっていない切れはしには、車を走らせない
  const main = new Set<number>();
  const groups: number[][] = [];
  const seen = new Set<number>();
  ix.nodes.forEach((_, i) => {
    if (seen.has(i)) return;
    const q = [i];
    seen.add(i);
    for (const n of q) for (const e of at(n)) for (const o of [e.a, e.b]) if (!seen.has(o)) { seen.add(o); q.push(o); }
    groups.push(q);
  });
  groups.sort((a, b) => b.length - a.length)[0].forEach((n) => main.add(n));

  /** 交差点から出ていく向き */
  const leave = (e: RouteEdge, end: 0 | 1): XZ => {
    const p = along(e, end ? e.len : 0);
    const q = along(e, end ? e.len - Math.min(24, e.len / 2) : Math.min(24, e.len / 2));
    const l = Math.hypot(q.x - p.x, q.z - p.z);
    return [(q.x - p.x) / l, (q.z - p.z) / l];
  };
  const out: Approach[] = [];
  const lanesIn = new Map<Approach, Lane[]>();
  const lanesOut = new Map<string, Lane>();
  const sig = new Map<number, number>();
  const phase = new Map<string, number>();
  const key = (e: RouteEdge, end: 0 | 1) => `${ix.edges.indexOf(e)}:${end}`;
  ix.nodes.forEach((n, i) => {
    if (!n.signal) return;
    sig.set(i, signals.addJunction((sig.size * 11.3) % 45));
    const arms = at(i).map((e) => ({ k: key(e, e.b === i ? 1 : 0), d: leave(e, e.b === i ? 1 : 0) }));
    // いちばんまっすぐ向かい合う組を1つの向きとし、残りをもう1つの向きにする
    let best: [number, number, number] = [2, 0, 0];
    arms.forEach((a, u) => arms.forEach((b, v) => {
      const dot = a.d[0] * b.d[0] + a.d[1] * b.d[1];
      if (u < v && dot < best[0]) best = [dot, u, v];
    }));
    arms.forEach((a, u) => phase.set(a.k, u === best[1] || u === best[2] ? 0 : 1));
  });

  const turnOf = (dx: number, dz: number, to: XZ) => {
    const a = Math.atan2(dx * to[1] - dz * to[0], dx * to[0] + dz * to[1]);
    return { a, t: (Math.abs(a) < 0.62 ? 0 : a > 0 ? 1 : -1) as -1 | 0 | 1 };
  };
  for (const e of ix.edges) for (const end of [0, 1] as const) {
    const node = end ? e.b : e.a;
    if (ix.nodes[node].end) continue;
    const s = end ? e.len - e.stop[1] : e.stop[0];
    const p = along(e, s);
    const k = end ? 1 : -1;
    const [dx, dz] = [-p.lz * k, p.lx * k];
    const [vx, vz] = leave(e, end);
    const arms = at(node).filter((o) => o !== e).map((o) => turnOf(-vx, -vz, leave(o, o.b === node ? 1 : 0)).t);
    const has = new Set<number>(arms);
    const pocket = !!e.pk[end] && has.has(1);
    const turns = pocket ? [new Set([...has].filter((t) => t < 1)), new Set([1])] : [has];
    if (pocket && !turns[0].size) turns[0] = has;
    const g = sig.has(node) ? sig.get(node)! * 2 + phase.get(key(e, end))! : -1;
    out.push({ edge: e, node, end, dx, dz, yaw: Math.atan2(-dx, -dz), s, group: g, turns, pocket });
  }

  /** end へ向かう車線の線。lane 0 は左の車線、1 は右折レーン */
  const track = (e: RouteEdge, end: 0 | 1, from: number, to: number, lane: 0 | 1): XZ[] => {
    const pts: XZ[] = [];
    const n = Math.max(2, Math.ceil(Math.abs(to - from) / 4));
    for (let i = 0; i <= n; i++) {
      const s = from + ((to - from) * i) / n;
      const p = along(e, s);
      const w = profile(e, s, p.car);
      const o = (w.half - w.lane * (lane ? 1.5 : 0.5)) * (end ? 1 : -1);
      pts.push([p.x + p.lx * o, p.z + p.lz * o]);
    }
    return pts;
  };
  for (const e of ix.edges) {
    if (!main.has(e.a)) continue;
    for (const end of [0, 1] as const) {
      const from = end ? 0 : e.len;
      const dir = end ? 1 : -1;
      const back = (end ? 0 : 1) as 0 | 1;
      const src = end ? e.a : e.b;
      const begin = ix.nodes[src].end ? from : from + dir * (e.flare[back] + 3);
      const ap = out.find((o) => o.edge === e && o.end === end);
      const limit = e.limit / 3.6;
      if (!ap) {
        lanesOut.set(key(e, back), net.add(track(e, end, begin, end ? e.len : 0, 0), limit));
        continue;
      }
      const o = { signal: ap.group, rank: 3 };
      if (!ap.pocket) {
        const l = net.add(track(e, end, begin, ap.s, 0), limit, o);
        lanesOut.set(key(e, back), l);
        lanesIn.set(ap, [l]);
        continue;
      }
      const split = ap.s - dir * (e.pk[end] + e.taper * 0.45 + 22 - e.stop[end]);
      const base = net.add(track(e, end, begin, split, 0), limit, { rank: 3 });
      const thru = net.add(track(e, end, split, ap.s, 0), limit, o);
      // 右折レーンへは、ゆるやかに移る
      const line = track(e, end, split, ap.s, 1);
      const left = track(e, end, split, ap.s, 0);
      const turn = net.add(line.map(([x, z], i): XZ => {
        const t = Math.min(1, (i * 4) / 20);
        const k = t * t * (3 - 2 * t);
        return [left[i][0] + (x - left[i][0]) * k, left[i][1] + (z - left[i][1]) * k];
      }), limit, { ...o, turn: 1 });
      net.link(base, thru);
      net.link(base, turn);
      lanesOut.set(key(e, back), base);
      lanesIn.set(ap, [thru, turn]);
    }
  }
  for (const [ap, lanes] of lanesIn) {
    const [vx, vz] = leave(ap.edge, ap.end);
    for (const o of at(ap.node)) {
      if (o === ap.edge) continue;
      const end = o.b === ap.node ? 1 : 0;
      const to = lanesOut.get(key(o, end));
      if (!to) continue;
      const { t } = turnOf(-vx, -vz, leave(o, end));
      lanes.forEach((from, i) => {
        if (!ap.turns[i].has(t)) return;
        const l = net.add(bend(from, to), t ? (t > 0 ? 6 : 4.6) : Math.min(from.limit, 12.5), { junction: ap.node, turn: t, rank: t > 0 ? 5 : 6 });
        net.link(from, l);
        net.link(l, to);
      });
    }
  }
  net.finalize();
  return out;
}

/** 前後の車線の向きになめらかにつながる曲線 */
function bend(a: Lane, b: Lane): XZ[] {
  const n = a.x.length - 1;
  const p0 = [a.x[n], a.z[n]];
  const p3 = [b.x[0], b.z[0]];
  const unit = (x: number, z: number) => { const l = Math.hypot(x, z); return [x / l, z / l]; };
  const d0 = unit(a.x[n] - a.x[n - 1], a.z[n] - a.z[n - 1]);
  const d1 = unit(b.x[1] - b.x[0], b.z[1] - b.z[0]);
  const l = Math.hypot(p3[0] - p0[0], p3[1] - p0[1]);
  const cos = d0[0] * d1[0] + d0[1] * d1[1];
  const k = l * (0.333 + 0.09 * (1 - Math.max(-0.2, cos)));
  return Array.from({ length: 15 }, (_, i): XZ => {
    const t = i / 14;
    const u = 1 - t;
    const f = (j: number) => u * u * u * p0[j] + 3 * u * u * t * (p0[j] + d0[j] * k) + 3 * u * t * t * (p3[j] - d1[j] * k) + t * t * t * p3[j];
    return [f(0), f(1)];
  });
}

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
  return { half, lane: (half * 2) / ((e.ow ? 1 : 2) * e.n + f), f };
}

/** これより大きく曲がる向き（来たほうへ戻る向き）へは進まない [rad] */
const BACK = 2.55;

/** 交差点の間で、車が待てる長さの下限 [m]。これより短いと、信号も停止線も置かない */
export const SHORT = 14;

/** 両端の停止線の間の長さ [m] */
export const storage = (ix: RouteIndex, e: RouteEdge) => e.len - (ix.nodes[e.a].end ? 0 : e.stop[0]) - (ix.nodes[e.b].end ? 0 : e.stop[1]);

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
  /** 左の車線から順に、曲がれる方向。右折レーンは最後 */
  turns: Set<number>[];
  /** 右折レーンがあり、実際に右へ曲がる道もある */
  pocket: boolean;
}

/** 交差点と道のつながりから、車線と信号の割り当てを作る */
export function routeLanes(ix: RouteIndex, net: LaneNet, signals: SignalSystem): Approach[] {
  const room = (e: RouteEdge) => storage(ix, e);
  // 街の外へ出てすぐ切れる道には、車を入れない
  const cut = (e: RouteEdge) => (ix.nodes[e.a].end || ix.nodes[e.b].end) && room(e) < 14;
  const by = ix.nodes.map((): RouteEdge[] => []);
  for (const e of ix.edges) if (!cut(e)) for (const n of new Set([e.a, e.b])) by[n].push(e);
  const at = (node: number) => by[node];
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
  const lanesOut = new Map<string, Lane[]>();
  const sig = new Map<number, number>();
  const phase = new Map<string, number>();
  const key = (e: RouteEdge, end: 0 | 1) => `${ix.edges.indexOf(e)}:${end}`;
  const groupsOf = new Map<number, number[]>();
  // すぐ隣の交差点とは、1つの信号でまとめて動かす
  const same = ix.nodes.map((n) => n.c);
  for (const e of ix.edges) if (room(e) < SHORT && ix.nodes[e.a].signal && ix.nodes[e.b].signal && same[e.a] !== same[e.b]) {
    const [u, v] = [same[e.a], same[e.b]];
    same.forEach((c, i) => { if (c === v) same[i] = u; });
  }
  ix.nodes.forEach((n, i) => { if (n.signal) groupsOf.set(same[i], [...(groupsOf.get(same[i]) ?? []), i]); });
  let count = 0;
  for (const list of groupsOf.values()) {
    const id = signals.addJunction((count++ * 11.3) % 45);
    for (const i of list) sig.set(i, id);
    const arms = list.flatMap((i) => at(i).map((e) => ({ k: key(e, e.b === i ? 1 : 0), d: leave(e, e.b === i ? 1 : 0) })));
    // いちばんまっすぐ向かい合う組を1つの向きとし、残りをもう1つの向きにする
    let best: [number, number, number] = [2, 0, 0];
    arms.forEach((a, u) => arms.forEach((b, v) => {
      const dot = a.d[0] * b.d[0] + a.d[1] * b.d[1];
      if (u < v && dot < best[0]) best = [dot, u, v];
    }));
    // 上下線が分かれた道や、間をつなぐ短い道も、同じ向きなら同じ組にする
    const [ax, az] = arms[best[1]].d;
    arms.forEach((a, u) => phase.set(a.k, u === best[1] || u === best[2] || Math.abs(a.d[0] * ax + a.d[1] * az) > 0.9 ? 0 : 1));
  }

  // 斜めに合流する道では、となりの道の車と並べるところまで、停止線を下げる
  const setback = new Map<string, number>();
  ix.nodes.forEach((n, i) => {
    const arms = n.end ? [] : at(i).filter((e) => !(e.ow && e.a === i));
    arms.forEach((e, u) => arms.forEach((o, v) => {
      if (v <= u) return;
      const [c, d] = [e.b === i ? 1 : 0, o.b === i ? 1 : 0] as (0 | 1)[];
      const [p, q] = [leave(e, c), leave(o, d)];
      if (p[0] * q[0] + p[1] * q[1] < 0.8) return;
      // 細いほうの道が下がる
      const [a, k, b, m] = e.big && (!o.big || e.n > o.n || e.len >= o.len) ? [o, d, e, c] : [e, c, o, d];
      const spot = along(b, m ? b.len - b.stop[1] : b.stop[0]);
      for (let s = 0; s < 40; s += 2) {
        const w = along(a, k ? a.len - a.stop[1] - s : a.stop[0] + s);
        const side = Math.abs((w.x - spot.x) * spot.lx + (w.z - spot.z) * spot.lz);
        if (side > (w.car + spot.car) / 2 || a.len - a.stop[0] - a.stop[1] - s < 20) break;
        setback.set(key(a, k), s + 2);
      }
    }));
  });
  /** end へ向かう車線の、始まりと終わり。両側の交差点が近すぎるときは、まん中に短く残す */
  const span = (e: RouteEdge, end: 0 | 1): [number, number] => {
    const back = (end ? 0 : 1) as 0 | 1;
    const [k, from, to] = end ? [1, 0, e.len] : [-1, e.len, 0];
    const s0 = ix.nodes[end ? e.a : e.b].end ? from : from + k * (e.flare[back] + 3);
    const s1 = ix.nodes[end ? e.b : e.a].end ? to : to - k * (e.stop[end] + (setback.get(key(e, end)) ?? 0));
    if ((s1 - s0) * k >= 5) return [s0, s1];
    const mid = Math.max(2.5, Math.min(e.len - 2.5, (s0 + s1) / 2));
    return [mid - k * 2.5, mid + k * 2.5];
  };
  const turnOf = (dx: number, dz: number, to: XZ) => {
    const a = Math.atan2(dx * to[1] - dz * to[0], dx * to[0] + dz * to[1]);
    return { a, t: (Math.abs(a) < 0.62 ? 0 : a > 0 ? 1 : -1) as -1 | 0 | 1 };
  };
  /** 交差点から、その道へ出ていけるか（一方通行の終わりへは入れない） */
  const exits = (from: RouteEdge, node: number) => at(node).filter((o) => o !== from && !(o.ow && o.b === node));
  for (const e of ix.edges) if (!cut(e)) for (const end of [0, 1] as const) {
    if (e.ow && !end) continue;
    const node = end ? e.b : e.a;
    if (ix.nodes[node].end) continue;
    const s = span(e, end)[1];
    const p = along(e, s);
    const k = end ? 1 : -1;
    const [dx, dz] = [-p.lz * k, p.lx * k];
    const [vx, vz] = leave(e, end);
    const arms = exits(e, node).map((o) => turnOf(-vx, -vz, leave(o, o.b === node ? 1 : 0))).filter((q) => Math.abs(q.a) < BACK);
    const has = new Set<number>(arms.map((q) => q.t));
    const pocket = !!e.pk[end] && has.has(1);
    const turns = Array.from({ length: e.n }, (_, i) => new Set([...has].filter((t) => t === 0 || (t < 0 ? i === 0 : !pocket && i === e.n - 1))));
    for (const t of turns) if (!t.size) for (const v of has) t.add(v);
    if (pocket) turns.push(new Set([1]));
    const g = sig.has(node) ? sig.get(node)! * 2 + phase.get(key(e, end))! : -1;
    out.push({ edge: e, node, end, dx, dz, yaw: Math.atan2(-dx, -dz), s, group: g, turns, pocket });
  }

  /** end へ向かう車線の線。lane は左から数えた番号で、最後が右折レーン */
  const track = (e: RouteEdge, end: 0 | 1, from: number, to: number, lane: number): XZ[] => {
    const pts: XZ[] = [];
    const n = Math.max(2, Math.ceil(Math.abs(to - from) / 4));
    for (let i = 0; i <= n; i++) {
      const s = from + ((to - from) * i) / n;
      const p = along(e, s);
      const w = profile(e, s, p.car);
      const o = (w.half - w.lane * (lane + 0.5)) * (end ? 1 : -1);
      pts.push([p.x + p.lx * o, p.z + p.lz * o]);
    }
    return pts;
  };
  for (const e of ix.edges) {
    if (!main.has(e.a) || cut(e)) continue;
    const lanes = Array.from({ length: e.n }, (_, i) => i);
    for (const end of [0, 1] as const) {
      if (e.ow && !end) continue;
      const dir = end ? 1 : -1;
      const back = (end ? 0 : 1) as 0 | 1;
      const [begin, stopAt] = span(e, end);
      const ap = out.find((o) => o.edge === e && o.end === end);
      const limit = e.limit / 3.6;
      if (!ap) {
        lanesOut.set(key(e, back), lanes.map((i) => net.add(track(e, end, begin, stopAt, i), limit)));
        continue;
      }
      // 車が1台も待てないほど短い道では止まらず、交わる車にゆずって通り抜ける
      const o = { signal: room(e) < SHORT ? -1 : ap.group, rank: 3, clear: !!e.inner };
      if (!ap.pocket) {
        const l = lanes.map((i) => net.add(track(e, end, begin, ap.s, i), limit, o));
        lanesOut.set(key(e, back), l);
        lanesIn.set(ap, l);
        continue;
      }
      const split = ap.s - dir * (e.pk[end] + e.taper * 0.45 + 22 - e.stop[end]);
      const last = e.n - 1;
      const base = net.add(track(e, end, begin, split, last), limit, { rank: 3 });
      const thru = net.add(track(e, end, split, ap.s, last), limit, o);
      const outer = lanes.slice(0, last).map((i) => net.add(track(e, end, begin, ap.s, i), limit, o));
      // 右折レーンへは、ゆるやかに移る
      const line = track(e, end, split, ap.s, e.n);
      const left = track(e, end, split, ap.s, last);
      const turn = net.add(line.map(([x, z], i): XZ => {
        const t = Math.min(1, (i * 4) / 20);
        const k = t * t * (3 - 2 * t);
        return [left[i][0] + (x - left[i][0]) * k, left[i][1] + (z - left[i][1]) * k];
      }), limit, { ...o, turn: 1 });
      net.link(base, thru);
      net.link(base, turn);
      lanesOut.set(key(e, back), [...outer, base]);
      lanesIn.set(ap, [...outer, thru, turn]);
    }
  }
  for (const [ap, lanes] of lanesIn) {
    const [vx, vz] = leave(ap.edge, ap.end);
    for (const o of exits(ap.edge, ap.node)) {
      const end = o.b === ap.node ? 1 : 0;
      const to = lanesOut.get(key(o, end));
      if (!to) continue;
      const { t, a } = turnOf(-vx, -vz, leave(o, end));
      if (Math.abs(a) >= BACK) continue;
      const n = ap.edge.n;
      lanes.forEach((from, i) => {
        if (!ap.turns[i].has(t)) return;
        // 直進は同じ番号の車線へ、左折は左端へ、右折は右端へ。車線が増えるところでは、右端の車線から両方へ
        const goal = t < 0 ? [0] : t > 0 ? [to.length - 1] : i === n - 1 ? to.map((_, q) => q).filter((q) => q >= Math.min(i, to.length - 1)) : [Math.min(i, to.length - 1)];
        for (const q of goal) {
          const weak = room(ap.edge) < SHORT ? 2 : 0;
          const l = net.add(bend(from, to[q]), t ? (t > 0 ? 6 : 4.6) : Math.min(from.limit, 12.5), { junction: ix.nodes[ap.node].c, turn: t, rank: (t > 0 ? 5 : 6) - weak });
          net.link(from, l);
          net.link(l, to[q]);
        }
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

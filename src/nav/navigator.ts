import type { LaneNet } from '../traffic/lanes';
import { Router, type Field, type Path } from './router';
import { crossing, onRoad, type Place, type TownMap } from './town';

export type Turn = 'left' | 'right' | 'slightLeft' | 'slightRight' | 'back' | 'goal';

/** 曲がるところ */
export interface Move {
  turn: Turn;
  /** 道順に沿った、交差点に入る位置と、出る位置 [m] */
  s0: number;
  s1: number;
  /** 交差点の名前 */
  at: string;
  /** 曲がった先の道の名前 */
  to: string;
}

/** 画面に出す案内 */
export interface Guidance {
  place: Place;
  move: Move;
  /** 次に曲がるところまで [m] */
  d: number;
  /** すぐ続けて曲がるなら、その向き */
  then: Turn | null;
  /** 移っておく車線 */
  lane: -1 | 0 | 1;
  /** 出しておくウインカー（まだ出していないとき） */
  blink: -1 | 0 | 1;
  /** 目的地まで [m]、[秒] */
  left: number;
  time: number;
  /** 道を外れていて、案内できない */
  lost: boolean;
}

/** その場で知らせること。voice は読み上げる言葉 */
export interface News {
  kind: 'say' | 'reroute' | 'arrive';
  voice: string;
}

const WORD: Record<Turn, string> = { left: '左折', right: '右折', slightLeft: '左方向', slightRight: '右方向', back: 'Uターン', goal: '目的地' };
export const turnWord = (t: Turn) => WORD[t];
/** その曲がり方で使うウインカー */
export const sideOf = (t: Turn): -1 | 0 | 1 => (t === 'left' || t === 'slightLeft' ? -1 : t === 'goal' ? 0 : 1);

/** 距離を、車のナビのように丸めて表す */
export function distance(m: number) {
  if (m >= 950) return `${(m / 1000).toFixed(1)} km`;
  return `${Math.max(0, Math.round(m / 10) * 10)} m`;
}

export const minutes = (sec: number) => `${Math.max(1, Math.round(sec / 60))}分`;

/** 道順の中の、曲がるところを拾い出す */
export function moves(net: LaneNet, map: TownMap, p: Path): Move[] {
  const n = p.x.length;
  const turnAt = (i: number) => {
    const [ax, az, bx, bz] = [p.x[i] - p.x[i - 1], p.z[i] - p.z[i - 1], p.x[i + 1] - p.x[i], p.z[i + 1] - p.z[i]];
    return Math.atan2(ax * bz - az * bx, ax * bx + az * bz);
  };
  const runs: { i0: number; i1: number; a: number; back?: boolean }[] = [];
  for (let i = 1; i < n; i++) {
    const l = net.lanes[p.lane[i]];
    if (p.back.includes(i)) runs.push({ i0: i - 1, i1: i, a: Math.PI, back: true });
    if (l.junction < 0 || p.lane[i] === p.lane[i - 1]) continue;
    let j = i;
    while (j + 1 < n && p.lane[j + 1] === p.lane[i]) j++;
    let a = 0;
    for (let k = Math.max(1, i); k <= Math.min(n - 2, j + 1); k++) a += turnAt(k);
    runs.push({ i0: i - 1, i1: Math.min(n - 1, j), a });
  }
  // 中央分離帯のある交差点のように、すぐ続く交差点は1つにまとめる
  const joined: typeof runs = [];
  for (const r of runs) {
    const q = joined[joined.length - 1];
    const mild = (a: number) => Math.abs(a) < 0.45;
    if (q && !q.back && !r.back && p.s[r.i0] - p.s[q.i1] < 26 && (Math.sign(q.a) === Math.sign(r.a) || mild(q.a) || mild(r.a))) {
      q.a += r.a;
      q.i1 = r.i1;
    } else joined.push({ ...r });
  }
  const out: Move[] = [];
  for (const r of joined) {
    const a = Math.abs(r.a);
    if (a < 0.5) continue;
    const right = r.a > 0;
    const turn: Turn = r.back || a > 2.6 ? 'back' : a < 0.95 ? (right ? 'slightRight' : 'slightLeft') : right ? 'right' : 'left';
    const m = (r.i0 + r.i1) >> 1;
    const e = Math.min(n - 1, r.i1 + 3);
    out.push({
      turn, s0: p.s[r.i0], s1: p.s[r.i1],
      at: r.back ? '' : crossing(map, p.x[m], p.z[m], 45)?.name ?? '',
      to: r.back ? '' : onRoad(map, p.x[e], p.z[e], 12)?.road.name ?? '',
    });
  }
  return out;
}

/** 目的地を決めて、曲がるところを順に案内する */
export class Navigator {
  place: Place | null = null;
  path: Path | null = null;
  moves: Move[] = [];
  /** 道順のどこまで進んだか */
  at = 0;
  s = 0;
  now: Guidance | null = null;
  private field: Field | null = null;
  private router: Router | null = null;
  private off = 0;
  private wait = 0;
  private said = new Set<string>();

  constructor(readonly net: LaneNet, readonly map: TownMap) {}

  private get roads() {
    return (this.router ??= new Router(this.net));
  }

  /** 案内を始める前に、道のりと時間を確かめる */
  preview(place: Place, x: number, z: number, yaw: number) {
    const field = this.roads.field(place);
    return { place, field, path: this.roads.path(field, x, z, yaw) };
  }

  begin(p: { place: Place; field: Field }) {
    this.place = p.place;
    this.field = p.field;
    this.reset();
  }

  /** 車を別の場所へ移したとき */
  reset() {
    this.path = null;
    this.now = null;
    this.moves = [];
    this.said.clear();
    this.off = this.wait = 0;
  }

  stop() {
    this.place = this.field = null;
    this.reset();
  }

  private follow(x: number, z: number, yaw: number) {
    const p = this.roads.path(this.field!, x, z, yaw);
    if (!p || p.x.length < 2) return false;
    this.path = p;
    this.moves = moves(this.net, this.map, p);
    this.at = 0;
    this.s = 0;
    this.off = 0;
    this.said.clear();
    return true;
  }

  update(dt: number, x: number, z: number, yaw: number, speed: number, blinker: -1 | 0 | 1): News[] {
    const { place } = this;
    if (!place) return [];
    const out: News[] = [];
    if (Math.hypot(x - place.x, z - place.z) < place.r + 4 || (this.path && !this.now?.lost && this.path.len - this.s < 6)) {
      this.stop();
      return [{ kind: 'arrive', voice: '目的地に着きました。運転、お疲れさまでした。' }];
    }
    this.wait -= dt;
    if (!this.path) {
      if (this.wait > 0) return [];
      this.wait = 0.5;
      if (this.follow(x, z, yaw)) out.push({ kind: 'say', voice: '案内を始めます。実際の交通規則に従って、走ってください。' });
      else {
        this.now = this.stray(place, x, z);
        return [];
      }
    } else if (!this.track(x, z, yaw)) {
      this.off += dt;
      if (this.off > 0.8 && this.wait <= 0) {
        this.wait = 0.5;
        const was = this.now?.lost;
        if (this.follow(x, z, yaw)) out.push({ kind: 'reroute', voice: was ? '' : '新しい道順で案内します。' });
        else this.now = this.stray(place, x, z);
      }
      if (this.off) return out;
    } else this.off = 0;
    this.guide(x, z, yaw, blinker);
    out.push(...this.speak(speed));
    return out;
  }

  private stray(place: Place, x: number, z: number): Guidance {
    const d = Math.hypot(place.x - x, place.z - z);
    return { place, move: { turn: 'goal', s0: d, s1: d, at: '', to: '' }, d, then: null, lane: 0, blink: 0, left: d, time: 0, lost: true };
  }

  /** 道順の上で、いまいる所を進める。外れていたら false */
  private track(x: number, z: number, yaw: number) {
    const p = this.path!;
    const n = p.x.length;
    let best = Infinity;
    let at = -1;
    let s = 0;
    for (let i = Math.max(1, this.at - 3); i < n && p.s[i - 1] < this.s + 60; i++) {
      const [ux, uz] = [p.x[i] - p.x[i - 1], p.z[i] - p.z[i - 1]];
      const l2 = ux * ux + uz * uz;
      if (l2 < 1e-6) continue;
      const t = Math.max(0, Math.min(1, ((x - p.x[i - 1]) * ux + (z - p.z[i - 1]) * uz) / l2));
      const l = Math.sqrt(l2);
      const head = (-Math.sin(yaw) * ux - Math.cos(yaw) * uz) / l;
      // 逆を向いているところには合わせない
      const d = Math.hypot(p.x[i - 1] + ux * t - x, p.z[i - 1] + uz * t - z) + (head < -0.3 ? 20 : 0);
      if (d < best - 0.05) [best, at, s] = [d, i, p.s[i - 1] + l * t];
    }
    if (best > 11) return false;
    this.at = at;
    this.s = s;
    return true;
  }

  private guide(x: number, z: number, yaw: number, blinker: -1 | 0 | 1) {
    const p = this.path!;
    const { s } = this;
    const goal: Move = { turn: 'goal', s0: p.len, s1: p.len, at: '', to: '' };
    const k = this.moves.findIndex((m) => m.s1 > s + 1);
    const move = k < 0 ? goal : this.moves[k];
    const after = k < 0 ? null : this.moves[k + 1] ?? null;
    const d = Math.max(0, move.s0 - s);
    const side = sideOf(move.turn);
    const i = Math.max(1, Math.min(p.t.length - 1, this.at));
    this.now = {
      place: this.place!, move, d,
      then: after && after.s0 - move.s1 < 90 ? after.turn : null,
      lane: d < 260 && d > 12 && move.turn !== 'back' ? this.lane(x, z, yaw, move) : 0,
      blink: side && d < 40 && s < move.s0 + 2 && blinker !== side ? side : 0,
      left: p.len - s, time: p.t[p.t.length - 1] - p.t[i], lost: false,
    };
  }

  /** いまの車線のままでは曲がれないとき、移る向き */
  private lane(x: number, z: number, yaw: number, move: Move): -1 | 0 | 1 {
    const side = sideOf(move.turn);
    const hit = this.net.nearest(x, z, -Math.sin(yaw), -Math.cos(yaw), 2.6, false);
    if (!side || !hit) return 0;
    const p = this.path!;
    // 交差点に入る前の、最後の車線
    let i = p.s.findIndex((v) => v >= move.s0 - 0.01);
    while (i > 0 && this.net.lanes[p.lane[i]].junction >= 0) i--;
    const [want, way] = [p.lane[i], this.net.lanes[p.lane[Math.min(i + 1, p.lane.length - 1)]]];
    const l = hit.lane;
    if (l.id === want || way.junction < 0 || !way.turn) return 0;
    // 手前に別の交差点があるうちは、まだ決めない
    const gap = Math.hypot(l.x[l.x.length - 1] - p.x[i], l.z[l.z.length - 1] - p.z[i]);
    if (gap > 24 && l.next.every((q) => this.net.lanes[q].junction >= 0)) return 0;
    const exits = (q: number): number[] => { const o = this.net.lanes[q]; return o.junction >= 0 ? [o.turn] : o.next.flatMap(exits); };
    return exits(l.id).includes(way.turn) ? 0 : side;
  }

  private speak(speed: number): News[] {
    const g = this.now!;
    const { move, d } = g;
    const id = `${Math.round(move.s0)}`;
    const word = turnWord(move.turn);
    const once = (k: string, voice: string): News[] => {
      if (this.said.has(id + k)) return [];
      for (const q of k === 'c' ? 'abc' : k === 'b' ? 'ab' : 'a') this.said.add(id + q);
      return [{ kind: 'say', voice }];
    };
    const tail = g.then ? `そのあと、すぐに${turnWord(g.then)}です。` : '';
    const lane = g.lane ? `${g.lane > 0 ? '右' : '左'}の車線に移ってください。` : '';
    if (move.turn === 'goal') return d < 130 && d > 40 ? once('b', 'まもなく、目的地です。') : [];
    if (move.turn === 'back') return d < 120 ? once('b', 'この先、安全な所で、向きを変えてください。') : [];
    if (d < Math.max(38, speed * 4)) return once('c', `まもなく、${word}です。${tail}`);
    if (d < 135 && d > 60) return once('b', `100メートル先、${word}です。${lane || tail}`);
    if (d < 320 && d > 230) return once('a', `300メートル先、${word}です。${lane}`);
    return [];
  }
}

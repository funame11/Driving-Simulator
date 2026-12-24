import { CARS } from '../physics/specs';
import { rng } from '../world/materials';
import { capAt, pointAt, type Lane, type LaneNet } from './lanes';
import type { SignalSystem } from './signals';

export interface PlayerInfo {
  x: number;
  z: number;
  dx: number;
  dz: number;
  speed: number;
  length: number;
  width: number;
  /** -1 左, 0 なし, 1 右 */
  blinker: -1 | 0 | 1;
}

export interface AiCar {
  id: number;
  type: number;
  length: number;
  wheelbase: number;
  lane: Lane;
  s: number;
  v: number;
  a: number;
  /** 次に進む車線 */
  next: Lane | null;
  prevLane: Lane | null;
  admitted: boolean;
  waited: number;
  stuck: number;
  temper: number;
  braking: boolean;
  blinker: -1 | 0 | 1;
  /** ぶつかった後に止まっている残り時間 */
  halted: number;
  x: number;
  z: number;
  yaw: number;
}

const pt = { x: 0, z: 0 };
const pf = { x: 0, z: 0 };
const pr = { x: 0, z: 0 };

/** 他の車の動き。前の車・信号・一時停止・プレイヤーを見ながら走る */
export class TrafficSim {
  readonly cars: AiCar[] = [];
  private byLane = new Map<number, AiCar[]>();
  private r = rng(20240);
  /** 街の外から入ってくる車線 */
  private entrances: Lane[];
  private playerLane: { lane: Lane; s: number } | null = null;

  constructor(readonly net: LaneNet, readonly signals: SignalSystem | null, count: number, avoid: { x: number; z: number }, types: number[] = CARS.map((_, i) => i)) {
    this.entrances = net.lanes.filter((l) => l.junction < 0 && !l.prev.length && l.next.length);
    const roads = net.lanes.filter((l) => l.junction < 0 && l.len > 14);
    const total = roads.reduce((a, l) => a + l.len, 0);
    for (let tries = 0; this.cars.length < count && tries < count * 40; tries++) {
      let t = this.r() * total;
      const lane = roads.find((l) => (t -= l.len) <= 0) ?? roads[0];
      const s = 6 + this.r() * (lane.len - 12);
      pointAt(lane, s, pt);
      if (Math.hypot(pt.x - avoid.x, pt.z - avoid.z) < 32) continue;
      if (this.cars.some((c) => c.lane === lane && Math.abs(c.s - s) < 16)) continue;
      const type = types[(this.r() * types.length) | 0];
      const car: AiCar = {
        id: this.cars.length, type, length: CARS[type].length, wheelbase: CARS[type].wheelbase, lane, s, v: lane.limit * 0.6, a: 0,
        next: null, prevLane: null, admitted: false, waited: 0, stuck: 0, temper: 0.86 + this.r() * 0.2, braking: false, blinker: 0, halted: 0, x: 0, z: 0, yaw: 0,
      };
      car.next = this.choose(lane);
      this.cars.push(car);
      this.pose(car);
    }
  }

  private choose(l: Lane): Lane | null {
    if (!l.next.length) return null;
    // 直進を少し多めにする
    const opts = l.next.flatMap((id) => (this.net.lanes[id].turn === 0 ? [id, id] : [id]));
    return this.net.lanes[opts[(this.r() * opts.length) | 0]];
  }

  update(dt: number, player: PlayerInfo | null) {
    dt = Math.min(dt, 0.1);
    this.byLane.clear();
    for (const c of this.cars) {
      const l = this.byLane.get(c.lane.id);
      if (l) l.push(c);
      else this.byLane.set(c.lane.id, [c]);
    }
    if (player) {
      const h = this.net.nearest(player.x, player.z, player.dx, player.dz);
      this.playerLane = h && { lane: h.lane, s: h.s };
    } else this.playerLane = null;
    for (const c of this.cars) this.drive(c, dt, player);
    for (const c of this.cars) this.move(c, dt, player);
  }

  private drive(c: AiCar, dt: number, player: PlayerInfo | null) {
    const v = c.v;
    const front = c.s + c.length / 2;
    const look = 14 + v * 4.2;
    // カーブの手前で速度を落とす
    let v0 = Math.min(c.lane.limit * c.temper, capAt(c.lane, c.s) * 1.05);
    for (let d = 4; d < Math.min(look, 60); d += 5) {
      const s = c.s + d;
      const l = s <= c.lane.len ? c.lane : c.next;
      if (!l) break;
      const cap = capAt(l, s <= c.lane.len ? s : s - c.lane.len);
      v0 = Math.min(v0, Math.sqrt(cap * cap + 2 * 1.4 * d));
    }

    let acc = 1.7 * (1 - (v / Math.max(0.5, v0)) ** 4);
    const follow = (gap: number, dv: number, s0: number) => {
      const star = s0 + Math.max(0, v * 1.25 + (v * dv) / (2 * Math.sqrt(1.7 * 2.4)));
      acc = Math.min(acc, 1.7 * (1 - (v / Math.max(0.5, v0)) ** 4 - (star / Math.max(0.15, gap)) ** 2));
    };

    // 前の車
    let base = 0;
    let lane: Lane | null = c.lane;
    let found = false;
    for (let hop = 0; hop < 4 && lane && base - c.s < look && !found; hop++) {
      let near: AiCar | null = null;
      for (const o of this.byLane.get(lane.id) ?? []) {
        if (o === c || (hop === 0 && o.s <= c.s) || (hop > 0 && lane === c.lane && o.s >= c.s)) continue;
        if (!near || o.s < near.s) near = o;
      }
      if (near) {
        follow(base + near.s - near.length / 2 - front, v - near.v, 2.2);
        found = true;
      }
      // 同じ車線から別の方向へ曲がり始めた車の、まだ残っている後ろ側
      if (hop === 0 && c.lane.next.length > 1)
        for (const id of c.lane.next) for (const o of this.byLane.get(id) ?? []) if (o.s - o.length / 2 < 5 && (c.next?.id !== id)) follow(c.lane.len + o.s - o.length / 2 - front, v - o.v, 2.2);
      base += lane.len;
      lane = hop === 0 ? c.next : lane.next.length ? this.net.lanes[lane.next[0]] : null;
    }

    // 交差点の手前
    const end = c.lane.len - front;
    if (c.lane.junction < 0 && c.next && c.next.junction >= 0 && !c.admitted && end < look) {
      if (c.lane.stop && end < 1.6 && v < 0.35) c.waited += dt;
      if (end < Math.max(6, v * 2.4) && this.mayEnter(c, c.next, end, player)) c.admitted = true;
      else follow(Math.max(0.05, end + 0.6), v, 0.9);
    }

    // プレイヤーの車
    if (player && Math.hypot(player.x - c.x, player.z - c.z) < look + 14) {
      const g = this.gapToPlayer(c, look, player);
      if (g) follow(g.gap, v - g.along, 2.6);
    }

    if (c.halted > 0) {
      c.halted -= dt;
      acc = -7;
    }
    acc = Math.max(-8.5, Math.min(1.7, acc));
    c.a += (acc - c.a) * Math.min(1, dt * (acc < c.a ? 12 : 4));
    c.braking = c.a < -0.7 || v < 0.15;

    const turn = c.lane.junction >= 0 ? c.lane.turn : c.next && end < 34 ? c.next.turn : 0;
    c.blinker = turn;
    c.stuck = v < 0.1 ? c.stuck + dt : 0;
  }

  private mayEnter(c: AiCar, conn: Lane, end: number, player: PlayerInfo | null): boolean {
    const from = c.lane;
    if (from.signal >= 0 && this.signals) {
      const st = this.signals.state(from.signal);
      if (st === 'r') return false;
      if (st === 'y' && end > (c.v * c.v) / 6) return false;
    }
    if (from.stop && c.waited < 1) return false;
    // 出た先に空きがあるか
    const exit = this.net.lanes[conn.next[0]];
    for (const o of this.byLane.get(exit.id) ?? []) if (o.s - o.length / 2 < c.length + 3 && o.v < 3) return false;

    for (const k of conn.conflicts) {
      const other = this.net.lanes[k.lane];
      for (const o of this.byLane.get(other.id) ?? []) if (o.s - o.length / 2 < k.so + 1) return false;
      const src = this.net.lanes[other.prev[0]];
      const tie = other.rank === conn.rank;
      if (other.rank < conn.rank) continue;
      if (src.signal >= 0 && this.signals?.state(src.signal) === 'r') continue;
      const clear = travelTime(Math.max(0, end) + k.s + c.length + 1, c.v);
      for (const o of this.byLane.get(src.id) ?? []) {
        if (o.next !== other || (src.stop && !o.admitted)) continue;
        if (tie && !o.admitted && o.id > c.id) continue;
        const d = src.len - o.s - o.length / 2 + other.len * 0.4;
        if (d / Math.max(o.v, 3.5) < clear + 1.4) return false;
      }
      if (player && this.playerLane?.lane === src && src.len - this.playerLane.s < 90) {
        const matches = player.blinker === other.turn || (player.blinker !== 0 && !src.next.some((id) => this.net.lanes[id].turn === player.blinker));
        if (matches && !(src.stop && player.speed < 0.6)) {
          const d = src.len - this.playerLane.s - player.length / 2 + other.len * 0.4;
          if (player.speed > 0.8 || d < 12) if (d / Math.max(player.speed, 3) < clear + 1.6) return false;
        }
      }
    }
    // 交差点の中にいるプレイヤーの、少し先の動きと重なるなら待つ
    if (player) {
      const mid = conn.x.length >> 1;
      if (Math.hypot(player.x - conn.x[mid], player.z - conn.z[mid]) < 24 && !(this.playerLane && this.playerLane.lane.junction < 0 && this.playerLane.s < this.playerLane.lane.len - 1))
        for (let t = 0; t <= 2.5; t += 0.5) {
          const x = player.x + player.dx * player.speed * t;
          const z = player.z + player.dz * player.speed * t;
          for (let i = 0; i < conn.x.length; i++) if (Math.hypot(conn.x[i] - x, conn.z[i] - z) < 3.2) return false;
        }
    }
    return true;
  }

  /** 自分の進路の上にプレイヤーの車があるか */
  private gapToPlayer(c: AiCar, look: number, p: PlayerInfo) {
    const hl = p.length / 2 + 0.3;
    const hw = p.width / 2 + 1.05;
    const front = c.length / 2;
    let lane: Lane | null = c.lane;
    let base = c.s;
    for (let d = front; d < look + front; d += 1.2) {
      let s = base + d;
      while (lane && s > lane.len) {
        s -= lane.len;
        base -= lane.len;
        lane = lane === c.lane ? c.next : lane.next.length ? this.net.lanes[lane.next[0]] : null;
      }
      if (!lane) return null;
      pointAt(lane, s, pt);
      const ox = pt.x - p.x;
      const oz = pt.z - p.z;
      const along = ox * p.dx + oz * p.dz;
      const side = ox * p.dz - oz * p.dx;
      if (Math.abs(along) < hl && Math.abs(side) < hw) {
        pointAt(lane, s + 1, pf);
        const v = (pf.x - pt.x) * p.dx * p.speed + (pf.z - pt.z) * p.dz * p.speed;
        return { gap: Math.max(0.1, d - front - 0.4), along: Math.max(0, v) };
      }
    }
    return null;
  }

  private move(c: AiCar, dt: number, player: PlayerInfo | null) {
    c.v = Math.max(0, c.v + c.a * dt);
    c.s += c.v * dt;
    while (c.s > c.lane.len) {
      if (!c.next) {
        if (this.reenter(c, player)) break;
        c.s = c.lane.len;
        c.v = 0;
        break;
      }
      c.s -= c.lane.len;
      c.prevLane = c.lane;
      c.lane = c.next;
      c.next = this.choose(c.lane);
      c.admitted = false;
      c.waited = 0;
    }
    this.pose(c);
  }

  /** 街の外へ出た車を、別の道の端から入ってくる車として使い直す */
  private reenter(c: AiCar, player: PlayerInfo | null) {
    const from = this.entrances[(this.r() * this.entrances.length) | 0];
    if (!from || this.cars.some((o) => o !== c && o.lane === from && o.s < 26)) return false;
    if (player && Math.hypot(player.x - from.x[0], player.z - from.z[0]) < 90) return false;
    c.lane = from;
    c.prevLane = null;
    c.next = this.choose(from);
    c.s = c.length / 2 + 0.5;
    c.v = from.limit * 0.7;
    c.admitted = false;
    c.waited = 0;
    return true;
  }

  /** 前後の車輪がそれぞれ経路に乗るように、位置と向きを決める */
  private pose(c: AiCar) {
    const h = c.wheelbase / 2;
    const sf = c.s + h;
    if (sf > c.lane.len && c.next) pointAt(c.next, sf - c.lane.len, pf);
    else pointAt(c.lane, sf, pf);
    const sr = c.s - h;
    if (sr < 0 && c.prevLane) pointAt(c.prevLane, c.prevLane.len + sr, pr);
    else pointAt(c.lane, sr, pr);
    c.x = (pf.x + pr.x) / 2;
    c.z = (pf.z + pr.z) / 2;
    c.yaw = Math.atan2(-(pf.x - pr.x), -(pf.z - pr.z));
  }
}

/** 距離 d を、速度 v から普通に加速して進むのにかかる時間 */
function travelTime(d: number, v: number) {
  const a = 1.6;
  const vm = Math.max(v, 6.5);
  const da = (vm * vm - v * v) / (2 * a);
  return d <= da ? (-v + Math.sqrt(v * v + 2 * a * d)) / a : (vm - v) / a + (d - da) / vm;
}

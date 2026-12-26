import { CARS } from '../physics/specs';
import { rng } from '../world/materials';
import { capAt, pointAt, type Lane, type LaneNet } from './lanes';
import type { Crossing } from './people';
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
  /** 次が短い車線のときに、先に決めておくその次 */
  after: Lane | null;
  /** 交差点の先がすぐ次の交差点のときに、そこでどう進むか（まだ決めていなければ undefined） */
  plan: Lane | null | undefined;
  prevLane: Lane | null;
  admitted: boolean;
  waited: number;
  /** 右折で、交差点の中まで進んで待つ位置（曲がる経路の上の距離）。0 なら待っていない */
  wait: number;
  stuck: number;
  /** 黄色を見て止まると決めた */
  hold: boolean;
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
  /** 人が渡っている横断歩道 */
  crossings: readonly Crossing[] = [];
  private byLane = new Map<number, AiCar[]>();
  private r = rng(20240);
  /** 街の外から入ってくる車線 */
  private entrances: Lane[];
  private roads: Lane[];
  private turnOf = 0;
  private playerLane: { lane: Lane; s: number } | null = null;

  /** プレイヤーのまわりの車線。長い道では、全部の車線から選ぶと、近くがなかなか当たらない */
  private close: Lane[] = [];
  private eye = { x: Infinity, z: 0 };
  private closeAt = { x: Infinity, z: 0 };

  private fork = new Map<number, number>();
  /** 分かれて離れたあと、また近づく経路：もう近づかなくなるまでの長さ */
  private again = new Map<number, number>();
  /** 右折の経路ごとの、対向車を待つ位置 */
  private spots = new Map<number, number>();

  constructor(readonly net: LaneNet, readonly signals: SignalSystem | null, count: number, avoid: { x: number; z: number }, private types: number[] = CARS.map((_, i) => i), private roam = 0) {
    this.entrances = net.lanes.filter((l) => l.junction < 0 && !l.prev.length && l.next.length && l.len > (roam ? 40 : 0));
    const roads = net.lanes.filter((l) => l.junction < 0 && l.len > (roam ? 40 : 14));
    this.roads = roads;
    // 途中や交差点の中で分かれる車線：となりの車線と十分に離れるまでの長さ
    for (const l of net.lanes) {
      if (l.prev.length !== 1) continue;
      const twins = net.lanes[l.prev[0]].next.filter((id) => id !== l.id);
      if (!twins.length) continue;
      const far = (id: number, s: number) => { pointAt(net.lanes[id], Math.min(s, net.lanes[id].len), pf); return (pt.x - pf.x) ** 2 + (pt.z - pf.z) ** 2 > 2.4 ** 2; };
      let s = 0;
      for (; s < l.len; s += 1) {
        pointAt(l, s, pt);
        if (twins.every((id) => far(id, s))) break;
      }
      // 斜めの広い交差点では、一度離れたあとで、また近づくことがある
      let again = 0;
      if (l.junction >= 0) for (let q = Math.floor(l.len); q > s; q--) {
        pointAt(l, q, pt);
        for (const id of twins) for (let d = -12; d <= 12; d += 2) if (q + d < net.lanes[id].len && !far(id, q + d)) again = Math.max(again, q + 1, q + d + 1);
      }
      if (again > s) this.again.set(l.id, again);
      this.fork.set(l.id, s);
    }
    this.eye = { x: avoid.x, z: avoid.z };
    const near = roam ? this.nearby(avoid) : roads;
    const total = near.reduce((a, l) => a + l.len, 0);
    for (let tries = 0; this.cars.length < count && tries < count * (roam ? 400 : 40); tries++) {
      let t = this.r() * total;
      const lane = near.find((l) => (t -= l.len) <= 0) ?? near[0];
      if (!lane) break;
      const s = 6 + this.r() * (lane.len - 12);
      pointAt(lane, s, pt);
      const away = Math.hypot(pt.x - avoid.x, pt.z - avoid.z);
      if (away < 32 || (roam && away > roam)) continue;
      if (this.cars.some((c) => (c.lane === lane && Math.abs(c.s - s) < 16) || (roam && Math.hypot(c.x - pt.x, c.z - pt.z) < 9))) continue;
      const type = this.types[(this.r() * this.types.length) | 0];
      const car: AiCar = {
        id: this.cars.length, type, length: CARS[type].length, wheelbase: CARS[type].wheelbase, lane, s, a: 0,
        // 車線の終わりの近くでは、止まれる速さから始める
        v: Math.min(lane.limit * 0.6, Math.sqrt(4 * Math.max(0, lane.len - s - CARS[type].length / 2 - 1))),
        next: null, after: null, prevLane: null, admitted: false, waited: 0, wait: 0, plan: undefined, stuck: 0, hold: false, temper: 0.86 + this.r() * 0.2, braking: false, blinker: 0, halted: 0, x: 0, z: 0, yaw: 0,
      };
      car.next = this.choose(lane);
      this.cars.push(car);
      this.pose(car);
    }
  }

  private choose(l: Lane): Lane | null {
    if (!l.next.length) return null;
    // 見えているうちは車が消えないので、すぐそばの行き止まりへは行かない
    const shut = (id: number, r: number) => this.dead(this.net.lanes[id], r) || this.net.lanes[id].next.some((n) => this.dead(this.net.lanes[n], r));
    let go = l.next;
    // どこも行き止まりなら、なるべく遠くで終わるほうへ行く
    for (const r of [80, 60, 40, 20]) {
      go = l.next.filter((id) => !shut(id, r));
      if (go.length) break;
    }
    // 直進を少し多めにする
    const opts = (go.length ? go : l.next).flatMap((id) => (this.net.lanes[id].turn === 0 ? [id, id] : [id]));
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
      this.eye = player;
      const h = this.net.nearest(player.x, player.z, player.dx, player.dz);
      this.playerLane = h && { lane: h.lane, s: h.s };
    } else this.playerLane = null;
    for (const c of this.cars) this.drive(c, dt, player);
    for (const c of this.cars) this.move(c, dt, player);
    if (player && this.roam) this.recycle(player);
  }

  /** 遠くへ離れた車を、プレイヤーの行く先のまわりで使い直す。1回に1台だけ調べる */
  private recycle(p: PlayerInfo) {
    const c = this.cars[this.turnOf++ % this.cars.length];
    if (c && Math.hypot(c.x - p.x, c.z - p.z) > this.roam * 1.12) this.relocate(c, p);
  }

  /** プレイヤーのそばで行き止まりになる車線か */
  private dead(l: Lane, r: number) {
    return this.roam > 0 && !l.next.length && Math.hypot(l.x[l.x.length - 1] - this.eye.x, l.z[l.z.length - 1] - this.eye.z) < r;
  }

  private nearby(p: { x: number; z: number }) {
    if (Math.hypot(p.x - this.closeAt.x, p.z - this.closeAt.z) < 60) return this.close;
    this.closeAt = { x: p.x, z: p.z };
    const r = this.roam + 60;
    return (this.close = this.roads.filter((l) => !this.dead(l, 140) && l.x.some((x, i) => i % 4 === 0 && Math.abs(x - p.x) < r && Math.abs(l.z[i] - p.z) < r)));
  }

  private relocate(c: AiCar, p: PlayerInfo) {
    const near = this.nearby(p);
    for (let i = 0; near.length && i < 24; i++) {
      const lane = near[(this.r() * near.length) | 0];
      const s = 6 + this.r() * (lane.len - 12);
      pointAt(lane, s, pt);
      const d = Math.hypot(pt.x - p.x, pt.z - p.z);
      if (d > this.roam || d < this.roam * 0.66 || this.cars.some((o) => o !== c && ((o.lane === lane && Math.abs(o.s - s) < 26) || Math.hypot(o.x - pt.x, o.z - pt.z) < 9))) continue;
      // 交差点のすぐ手前には出さない
      if (lane.signal >= 0 && lane.len - s < 45) continue;
      this.start(c, lane, s, lane.limit * 0.8);
      return true;
    }
    return false;
  }

  private start(c: AiCar, lane: Lane, s: number, v: number) {
    Object.assign(c, { lane, s, v, a: 0, prevLane: null, next: this.choose(lane), after: null, admitted: false, waited: 0, wait: 0, plan: undefined, stuck: 0, halted: 0 });
    this.pose(c);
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

    // 交差点の間の短い道で止まれるように、その手前から速度を落とす。青でまっすぐ抜けるときは、そのまま進む
    if (c.after && c.after.junction >= 0 && (c.after.turn || !c.next!.clear)) v0 = Math.min(v0, Math.sqrt(4 * Math.max(0.6, c.lane.len + c.next!.len - front)));

    let acc = 1.7 * (1 - (v / Math.max(0.5, v0)) ** 4);
    const follow = (gap: number, dv: number, s0: number) => {
      const star = s0 + Math.max(0, v * 1.25 + (v * dv) / (2 * Math.sqrt(1.7 * 2.4)));
      acc = Math.min(acc, 1.7 * (1 - (v / Math.max(0.5, v0)) ** 4 - (star / Math.max(0.15, gap)) ** 2));
    };

    // 次の短い道の先の信号が、もう青でなければ、止まれる距離のうちに止まる用意をする
    if (c.next && c.next.len < 40 && c.next.signal >= 0 && !c.next.clear && this.signals && this.signals.state(c.next.signal) !== 'g') {
      const d = c.lane.len + c.next.len - front;
      if (d > (v * v) / 7) follow(d + 0.6, v, 0.9);
    }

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
        for (const id of c.lane.next) for (const o of this.byLane.get(id) ?? []) if (o.s - o.length / 2 < Math.max(5, this.fork.get(id) ?? 0) && (c.next?.id !== id)) follow(c.lane.len + o.s - o.length / 2 - front, v - o.v, 2.2);
      base += lane.len;
      lane = hop === 0 ? c.next : lane.next.length ? this.net.lanes[lane.next[0]] : null;
    }

    // 交差点の中で、同じ道へ出ていく別の車が先にいれば、その後ろにつく
    if (c.lane.junction >= 0 && c.next) for (const id of c.next.prev) if (id !== c.lane.id) for (const o of this.byLane.get(id) ?? []) {
      const gap = c.lane.len - front - (this.net.lanes[id].len - o.s + o.length / 2);
      if (!o.wait && gap > 0 && gap < look) follow(gap, v - o.v, 2.2);
    }

    // 右折レーンへ分かれたばかりで、まだ横に並べないところにいる車
    const fork = this.fork.get(c.lane.id) ?? 0;
    if (fork && c.s < fork + 8) for (const id of this.net.lanes[c.lane.prev[0]].next) if (id !== c.lane.id)
      for (const o of this.byLane.get(id) ?? []) if (o.s > c.s && o.s - o.length / 2 < fork) follow(Math.max(0.1, o.s - o.length / 2 - front), v - o.v, 2.2);
    // となりの経路を先に進んで、自分の行く手へ戻ってくる車。道のりは比べられないので、実際の位置で見る
    if (c.s < (this.again.get(c.lane.id) ?? 0)) for (const id of this.net.lanes[c.lane.prev[0]].next) if (id !== c.lane.id) {
      const twin = this.net.lanes[id];
      const blocks = (o: AiCar, s: number) => {
        if (s <= c.s || Math.hypot(o.x - c.x, o.z - c.z) > 30) return;
        const [bx, bz] = [o.x + Math.sin(o.yaw) * o.length * 0.4, o.z + Math.cos(o.yaw) * o.length * 0.4];
        for (let q = front; q < Math.min(c.lane.len, front + 24); q += 1) {
          pointAt(c.lane, q, pt);
          if (Math.min(Math.hypot(pt.x - o.x, pt.z - o.z), Math.hypot(pt.x - bx, pt.z - bz)) < 2.4) { follow(Math.max(0.1, q - front), v - o.v, 2.2); return; }
        }
      };
      for (const o of this.byLane.get(id) ?? []) blocks(o, o.s);
      for (const n of twin.next) for (const o of this.byLane.get(n) ?? []) if (o.prevLane === twin && o.s < 12) blocks(o, twin.len + o.s);
    }

    // 交差点の手前
    const end = c.lane.len - front;
    // 入ると決めたあとで前がつかえ、信号が変わったら、止まれるうちは止まる
    if (c.admitted && c.lane.signal >= 0 && this.signals && c.next && !c.lane.clear) {
      const st = this.signals.state(c.lane.signal);
      if ((st === 'r' && end > (v * v) / 9 + 0.02) || (st === 'y' && (c.next.turn < 1 || c.wait) && end > (v * v) / 5 + 0.3)) {
        c.admitted = false;
        c.wait = 0;
      }
    }
    const shut = c.lane.junction < 0 && !c.wait && !!c.next && end < 12 && this.shut(c);
    if (shut && end > (v * v) / 9 + 0.1) c.admitted = false;
    if (c.lane.junction < 0 && c.next && c.next.junction >= 0 && !c.admitted && end < look) {
      if (c.lane.stop && end < 1.6 && v < 0.35) c.waited += dt;
      if (end < Math.max(6, v * 2.4)) {
        if (!shut && this.mayEnter(c, c.next, end, player)) c.admitted = true;
        else if (!shut && end < 3 && this.mayCreep(c, c.next)) {
          c.admitted = true;
          c.wait = this.spots.get(c.next.id)!;
        }
      }
      if (!c.admitted) follow(Math.max(0.05, end + 0.6), v, 0.9);
    }

    // 交差点の中で、対向車が切れるのを待つ
    if (c.wait) {
      const conn = c.lane.junction >= 0 ? c.lane : c.next!;
      const on = conn === c.lane ? front : -end;
      if (this.open(c, conn, this.net.lanes[conn.prev[0]], -on, player)) c.wait = 0;
      else follow(Math.max(0.05, c.wait - on + 0.6), v, 0.9);
    }

    // プレイヤーの車
    if (player && Math.hypot(player.x - c.x, player.z - c.z) < look + 14) {
      const g = this.gapToPlayer(c, look, player);
      if (g) follow(g.gap, v - g.along, 2.6);
    }

    // 横断歩道を渡る人
    for (const z of this.crossings) {
      const [mx, mz] = [z.x + (z.ux * z.w) / 2, z.z + (z.uz * z.w) / 2];
      if (Math.hypot(mx - c.x, mz - c.z) > look + z.w / 2 + 6) continue;
      const gap = this.gapToZebra(c, z, look);
      if (gap !== null) follow(Math.max(0.05, gap), v, 0.9);
    }

    if (c.halted > 0) {
      c.halted -= dt;
      acc = -7;
    }
    acc = Math.max(-8.5, Math.min(1.7, acc));
    c.a += (acc - c.a) * Math.min(1, dt * (acc < c.a ? 12 : 4));
    c.braking = c.a < -0.7 || v < 0.15;

    const turn = c.lane.junction >= 0 || c.lane.turn ? c.lane.turn : c.next && end < 34 ? c.next.turn : 0;
    c.blinker = turn;
    c.stuck = v < 0.1 ? c.stuck + dt : 0;
  }

  /** 同じ車線から先に出た右折車が交差点の中で待っていて、横を通れないか */
  private shut(c: AiCar): boolean {
    for (const o of this.byLane.get(c.lane.id) ?? []) if (o.wait && o.s > c.s) return true;
    return c.lane.next.some((id) => (this.byLane.get(id) ?? []).some((o) => o.wait && o.s - o.length / 2 < Math.max(5, this.fork.get(id) ?? 0)));
  }

  /** 青のうちに、対向車とぶつからないところまで進んで待てるか */
  private mayCreep(c: AiCar, conn: Lane): boolean {
    const from = c.lane;
    if (conn.turn < 1 || from.signal < 0 || this.signals?.state(from.signal) !== 'g') return false;
    let spot = this.spots.get(conn.id);
    if (spot === undefined) {
      const first = Math.min(...conn.conflicts.filter((k) => this.together(from, this.net.lanes[k.lane])).map((k) => k.s));
      this.spots.set(conn.id, (spot = Number.isFinite(first) && first > 3.5 ? first - 1 : 0));
    }
    if (!spot || (this.byLane.get(conn.id) ?? []).length) return false;
    // 横の道から来た車が、まだ交差点の中に残っている間は出ない
    return conn.conflicts.every((k) => this.together(from, this.net.lanes[k.lane]) || !(this.byLane.get(k.lane) ?? []).length);
  }

  /** 交差点の中の経路 conn が、車線 from と同じときに青になるか */
  private together(from: Lane, conn: Lane) {
    return this.net.lanes[conn.prev[0]].signal === from.signal;
  }

  private mayEnter(c: AiCar, conn: Lane, end: number, player: PlayerInfo | null): boolean {
    const from = c.lane;
    if (from.signal >= 0 && this.signals && !(from.clear && this.signals.clearing(from.signal))) {
      const st = this.signals.state(from.signal);
      if (st === 'g') c.hold = false;
      if (st === 'r') return false;
      // 先頭で待っていた右折車は、黄色のあいだに曲がり終える
      if (st === 'y' && !(conn.turn > 0 && c.v < 1 && end < 3 && this.signals.remaining(from.signal) > Math.sqrt(Math.max(0, end) * 2) + 0.3) && (c.hold || c.v < 2.5 || (c.v < 4.5 && end > (c.v * c.v) / 12) || end > (c.v * c.v) / 6)) {
        c.hold = true;
        return false;
      }
    }
    if (from.stop && c.waited < 1) return false;
    return this.open(c, conn, from, end, player);
  }

  /** 交差点の中の経路 conn を、ほかの車とぶつからずに通り抜けられるか。end は conn の入口までの距離 */
  private open(c: AiCar, conn: Lane, from: Lane, end: number, player: PlayerInfo | null): boolean {
    // 長く待っていると、少し短いすき間でも曲がる
    const margin = c.stuck > 80 ? -0.8 : c.stuck > 45 ? 0.4 : 1.4;
    // すぐ先の交差点で右折するとき、向こうからも同じように来る車がいると、互いに道をふさいでしまう
    const exit = this.net.lanes[conn.next[0]];
    if (c.lane !== conn && exit.len < 12) {
      if (c.plan === undefined) c.plan = this.choose(exit);
      if (c.plan && c.plan.turn > 0 && this.cars.some((o) => {
        const q = o === c ? null : o.lane.junction >= 0 ? o.after : o.admitted ? o.plan ?? (o.lane.len < 12 ? o.next : null) : o.lane.len < 12 ? o.next : null;
        return !!q && q.turn > 0 && q.junction === conn.junction && this.net.lanes[this.net.lanes[q.prev[0]].prev[0]]?.junction === c.plan!.junction;
      })) return false;
    }
    // 出た先に空きがあるか
    for (const o of this.byLane.get(exit.id) ?? []) if (o.s - o.length / 2 < c.length + 3 && o.v < 3) return false;

    for (const k of conn.conflicts) {
      const other = this.net.lanes[k.lane];
      // 曲がるときは遅いので、その速さで通り抜ける時間を見る
      const pace = conn.turn ? conn.limit * 0.88 : Math.max(c.v, 6.5);
      const clear = travelTime(Math.max(0, Math.max(-k.s, end) + k.s + c.length + 1), Math.min(c.v, pace), pace);
      // 交差点の中の車。自分が着くより前に通りすぎていく車なら、待たずに動き出す
      const reach = travelTime(Math.max(0, end + k.s - 3), c.v, Math.max(c.v, conn.limit * 1.06));
      for (const o of this.byLane.get(other.id) ?? []) {
        // 対向の右折車が手前で待っているだけなら、先に通る
        if (o.wait && this.together(from, other)) continue;
        const left = k.so + 1 - (o.s - o.length / 2);
        if (left > 0 && !(o.v > 4 && left / o.v < reach - 1)) return false;
      }
      const src = this.net.lanes[other.prev[0]];
      const tie = other.rank === conn.rank;
      if (other.rank < conn.rank) continue;
      let light = src.signal >= 0 && this.signals ? this.signals.state(src.signal) : 'g';
      // 信号が変わっても交差点の中に残っている右折車は、横の道の車より先に出る
      if (c.wait && src.signal >= 0 && !this.together(from, other)) light = 'r';
      if (src.len < 90 && light === 'g' && !src.stop && this.behind(src, src.len + other.len * 0.4, clear + margin, 0)) return false;
      for (const o of this.byLane.get(src.id) ?? []) {
        if (o.next !== other || (src.stop && !o.admitted)) continue;
        // もう入ると決めた車は、信号が変わっても、途中で遅くなっても、必ず先に通す
        if (o.wait && this.together(from, other)) continue;
        if (o.admitted) return false;
        if (light === 'r') continue;
        // 止まって待っている車の後ろにいる車は、すぐには来ない
        if (this.byLane.get(src.id)!.some((q) => q.s > o.s && q.v < 0.3 && !q.admitted)) continue;
        // 同じ優先度なら、先頭どうしで順番を決める
        if (tie && (o.id > c.id || this.byLane.get(src.id)!.some((q) => q !== o && q.s > o.s))) continue;
        // 黄色で止まる対向車は待たずに、右折を終える
        if (light === 'y' && !(o.next.turn > 0) && (o.hold || src.len - o.s - o.length / 2 > (o.v * o.v) / 6)) continue;
        const d = src.len - o.s - o.length / 2 + Math.min(other.len * 0.4, k.si);
        // 止まっている車も、これから速くなるものとして見る
        if (travelTime(Math.max(0, d), o.v, Math.max(o.v, src.limit * 0.9)) < clear + margin) return false;
      }
      if (light !== 'r' && player && this.playerLane?.lane === src && src.len - this.playerLane.s < 90) {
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

  /** 交差点の手前の車線が短いとき、そのうしろの車線から来る車が time 秒以内に着くか */
  private behind(l: Lane, dist: number, time: number, hop: number): boolean {
    for (const id of l.prev) {
      const p = this.net.lanes[id];
      for (const o of this.byLane.get(id) ?? []) {
        if (o.next !== l || o.v < 1) continue;
        if (p.junction < 0 && l.junction >= 0 && !o.admitted) continue;
        if ((dist + p.len - o.s - o.length / 2) / Math.max(o.v, 3.5) < time) return true;
      }
      // 信号のある交差点より先は、見なくてよい
      if (hop < 3 && dist + p.len < 90 && !(l.junction >= 0 && p.signal >= 0) && this.behind(p, dist + p.len, time, hop + 1)) return true;
    }
    return false;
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

  /** 渡る人の前を横切ることになる横断歩道の、手前までの距離。渡り終えた所や、まだ遠い人の前は通ってよい */
  private gapToZebra(c: AiCar, z: Crossing, look: number): number | null {
    const front = c.length / 2;
    let lane: Lane | null = c.lane;
    let base = c.s;
    let inside = true;
    for (let d = front - 0.3; d < look + front; d += 0.8) {
      let s = base + d;
      while (lane && s > lane.len) {
        s -= lane.len;
        base -= lane.len;
        lane = lane === c.lane ? c.next : lane.next.length ? this.net.lanes[lane.next[0]] : null;
      }
      if (!lane) return null;
      pointAt(lane, s, pt);
      const [a, b] = [pt.x - z.x, pt.z - z.z];
      const t = a * z.ux + b * z.uz;
      if (Math.abs(a * z.uz - b * z.ux) > 2.4 || t < -1 || t > z.w + 1) {
        inside = false;
        continue;
      }
      // もう横断歩道に入っている車は、目の前の人だけを待って、抜けていく
      const reach = inside ? 2.4 : 5.5;
      if (z.people.some((p) => { const k = (t - p.t) * p.dir; return !(inside && p.held) && k > (inside ? 0.6 : -1.7) && k < reach; })) return d - front - 0.5;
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
      c.next = c.after ?? this.choose(c.lane);
      c.after = c.next && c.lane.junction >= 0 && c.next.junction < 0 && c.next.len < 12 ? c.plan ?? this.choose(c.next) : null;
      c.plan = undefined;
      c.admitted = false;
      c.waited = 0;
      if (c.lane.junction < 0) c.wait = 0;
    }
    this.pose(c);
  }

  /** 街の外へ出た車を、別の道の端から入ってくる車として使い直す */
  private reenter(c: AiCar, player: PlayerInfo | null) {
    // プレイヤーの後ろ側なら、近くても入れ替える。前でも、道をふさいだままにはしない
    const back = !!player && (c.x - player.x) * player.dx + (c.z - player.z) * player.dz < -3;
    if (player && this.roam) return Math.hypot(player.x - c.x, player.z - c.z) > (c.stuck > 9 ? 0 : c.stuck > 6 ? (back ? 14 : 35) : 90) && (this.recycleNow(c, player) || this.relocate(c, player));
    const from = this.entrances[(this.r() * this.entrances.length) | 0];
    if (!from || this.cars.some((o) => o !== c && o.lane === from && o.s < 26)) return false;
    if (player && Math.hypot(player.x - from.x[0], player.z - from.z[0]) < 90) return false;
    c.lane = from;
    c.prevLane = null;
    c.next = this.choose(from);
    c.s = c.length / 2 + 0.5;
    c.v = from.limit * 0.7;
    c.admitted = false;
    c.waited = c.wait = 0;
    return true;
  }

  private recycleNow(c: AiCar, p: PlayerInfo) {
    const near = this.entrances.filter((l) => { const d = Math.hypot(p.x - l.x[0], p.z - l.z[0]); return d > 90 && d < this.roam; });
    const from = near[(this.r() * near.length) | 0];
    if (!from || this.cars.some((o) => o !== c && o.lane === from && o.s < 26)) return false;
    this.start(c, from, c.length / 2 + 0.5, from.limit * 0.7);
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

/** 距離 d を、速度 v から vm まで普通に加速して進むのにかかる時間 */
function travelTime(d: number, v: number, vm: number) {
  const a = 1.6;
  const da = (vm * vm - v * v) / (2 * a);
  return d <= da ? (-v + Math.sqrt(v * v + 2 * a * d)) / a : (vm - v) / a + (d - da) / vm;
}

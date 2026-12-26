import { rng } from '../world/materials';
import { along, type RouteEdge, type XZ } from '../world/route-data';
import { NARROW, type Side, type WalkMap, type Zebra } from '../world/route-walk';

/** 横断歩道を渡っている（渡ろうとしている）人。t は道の左の縁からの距離、dir は進む向き */
export interface Crossing extends Pick<Zebra, 'x' | 'z' | 'ux' | 'uz' | 'w'> { people: { t: number; dir: 1 | -1; held: boolean }[] }

export interface Person {
  id: number;
  bike: boolean;
  /** 見た目を決める種 */
  look: number;
  x: number;
  z: number;
  yaw: number;
  /** いまの速さと、ふだんの速さ [m/s] */
  v: number;
  pace: number;
  /** 足の動き */
  phase: number;
  /** 地図の上に出ているか */
  on: boolean;
  state: 'walk' | 'path' | 'wait' | 'cross' | 'post';
  edge: RouteEdge | null;
  side: 1 | -1;
  dir: 1 | -1;
  s: number;
  /** 歩道の中の寄り方と、道の中心からの実際の距離 */
  f: number;
  o: number;
  /** 端まで行ったら、どうするか */
  plan: 'cross' | 'corner';
  zebra: Zebra | null;
  /** 横断歩道の幅の中での、寄り方 [m] */
  spread: number;
  t: number;
  pts: XZ[];
  to: { edge: RouteEdge; side: 1 | -1; end: 0 | 1 } | null;
  /** 立ち止まっている残り時間 */
  halt: number;
  /** 前をふさがれている時間 */
  stuck: number;
  /** 次に前を確かめるまでの時間 */
  check: number;
  clear: boolean;
  /** 横断歩道の上で、止まっている車が動くのを待っているか */
  held: boolean;
  /** まだ動かしていない時間。遠くの人は、まとめて動かす */
  lag: number;
}

interface Mover { x: number; z: number; dx: number; dz: number; speed: number; length: number }

/** 歩行者の信号が青か。車の信号の、交わる向きと同じに変わる */
const walkable = (z: Zebra) => z.group < 0 || z.signals.state(z.group ^ 1) === 'g';

/** 歩行者と自転車の動き。歩道を歩き、信号に従って横断歩道を渡る */
export class PeopleSim {
  readonly people: Person[] = [];
  /** 他の車が見る、人のいる横断歩道 */
  readonly crossings: Crossing[] = [];
  private r = rng(9127);
  private list: { side: Side; w: number }[] = [];
  private total = 0;
  private at = { x: Infinity, z: 0 };
  private turn = 0;
  private lanes = new Map<RouteEdge, Person[]>();

  constructor(readonly map: WalkMap, walkers: number, bikes: number, readonly reach: number, eye: { x: number; z: number }) {
    const make = (bike: boolean): Person => {
      const p: Person = { id: this.people.length, bike, look: this.r(), x: 0, z: 0, yaw: 0, v: 0, pace: bike ? 2.7 + this.r() * 1.1 : 1.05 + this.r() * 0.5, phase: this.r() * 6.28, on: false, state: 'walk', edge: null, side: 1, dir: 1, s: 0, f: 0.5, o: 0, plan: 'corner', zebra: null, spread: 0, t: 0, pts: [], to: null, halt: 0, stuck: 0, check: 0, clear: true, held: false, lag: 0 };
      this.people.push(p);
      return p;
    };
    for (const [x, z, yaw] of map.posts) Object.assign(make(false), { x, z, yaw, state: 'post' });
    for (let i = 0; i < walkers + bikes; i++) make(i >= walkers);
    this.survey(eye);
    for (const p of this.people) if (p.state !== 'post') this.place(p, eye, 0);
  }

  private survey(eye: { x: number; z: number }) {
    if (Math.hypot(eye.x - this.at.x, eye.z - this.at.z) < 25) return;
    this.at = { x: eye.x, z: eye.z };
    this.total = 0;
    this.list = this.map.sides(eye.x, eye.z, this.reach).map((side) => {
      const q = along(side.edge, (side.from + side.to) / 2);
      const near = this.map.busy.some(([x, z]) => Math.hypot(q.x - x, q.z - z) < 160);
      const w = (side.to - side.from) * (near ? 4 : 1);
      this.total += w;
      return { side, w };
    });
  }

  /** 歩道のどこかに出す。min [m] より近くには出さない */
  private place(p: Person, eye: { x: number; z: number }, min: number, hidden?: (x: number, z: number) => boolean) {
    p.on = false;
    for (let n = 0; n < 6 && this.total; n++) {
      let k = this.r() * this.total;
      const { side: c } = this.list.find((q) => (k -= q.w) <= 0) ?? this.list[0];
      const s = c.from + this.r() * (c.to - c.from);
      if (this.map.room(c.edge, c.side, s) < (p.bike ? 2.2 : NARROW)) continue;
      const dir = this.r() < 0.5 ? 1 : -1;
      const f = this.keep(p, c.side, dir);
      const o = this.map.lateral(c.edge, c.side, s, f);
      const q = along(c.edge, s);
      const [x, z] = [q.x + q.lx * o * c.side, q.z + q.lz * o * c.side];
      const d = Math.hypot(x - eye.x, z - eye.z);
      if (d < (hidden?.(x, z) ? Math.min(20, min) : min) || d > this.reach || !this.map.ready(x, z) || !this.map.safe(x, z, 0.4)) continue;
      Object.assign(p, { on: true, state: 'walk', edge: c.edge, side: c.side, s, dir, f, o, x, z, v: p.pace, zebra: null, to: null, halt: 0, stuck: 0, check: 0, clear: true, yaw: Math.atan2(q.lz * dir, -q.lx * dir) });
      this.decide(p);
      return true;
    }
    return false;
  }

  /** 歩道の中で寄る側。歩く人は左寄り、自転車は車道寄り */
  private keep(p: Person, side: 1 | -1, dir: 1 | -1) {
    if (p.bike) return this.r() * 0.25;
    return side * dir > 0 ? 0.1 + this.r() * 0.5 : 0.4 + this.r() * 0.55;
  }

  /** 次の端で何をするか。crossed は、道の途中の横断歩道を渡ってきたばかりか */
  private decide(p: Person, crossed = false) {
    const mid = crossed ? [] : this.map.middle(p.edge!).filter((z) => (z.s - p.s) * p.dir > 3);
    if (mid.length && this.r() < 0.35) {
      p.zebra = mid[(this.r() * mid.length) | 0];
      if (this.fit(p)) {
        p.plan = 'cross';
        return;
      }
    }
    p.zebra = this.map.zebra(p.edge!, p.dir > 0 ? 1 : 0);
    if (p.zebra && !this.fit(p)) p.zebra = null;
    p.plan = p.zebra && p.zebra.w < 30 && this.r() < 0.5 ? 'cross' : 'corner';
  }

  /** 横断歩道の幅の中でばらける。待つ所と渡った先に、柵や柱がない位置を選ぶ */
  private fit(p: Person) {
    const z = p.zebra!;
    const first = ((p.look * 7.3) % 1 - 0.5) * 2.2;
    for (const k of [first, first / 2, 0, -first / 2, -first]) {
      const q = along(p.edge!, z.s + k);
      const [x, y] = [q.x + (q.lx * q.car) / 2, q.z + (q.lz * q.car) / 2];
      if ([-1.15, -0.8, -0.45, -0.1, z.w + 0.1, z.w + 0.6, z.w + 1.15].every((t) => this.map.free(x + z.ux * t, y + z.uz * t, 0.25))) {
        p.spread = k;
        return true;
      }
    }
    return false;
  }

  update(dt: number, eye: { x: number; z: number }, player: Mover | null, cars: { x: number; z: number; yaw: number; v: number; length: number }[]) {
    dt = Math.min(dt, 0.1);
    // 出発地点を変えるなど、遠くへ移ったときは、全員を配り直す
    const moved = Math.hypot(eye.x - this.at.x, eye.z - this.at.z) > this.reach;
    this.survey(eye);
    if (moved) for (const p of this.people) if (p.state !== 'post') this.place(p, eye, 0);
    this.lanes.clear();
    for (const p of this.people) if (p.on && p.state === 'walk') {
      const l = this.lanes.get(p.edge!);
      if (l) l.push(p);
      else this.lanes.set(p.edge!, [p]);
    }
    // 遠くの人を、少しずつ、近くで使い直す
    for (let i = 0; i < 3; i++) {
      const p = this.people[this.turn++ % Math.max(1, this.people.length)];
      if (!p) break;
      const far = Math.hypot(p.x - eye.x, p.z - eye.z);
      if (p.state === 'post') p.on = far < this.reach && this.map.ready(p.x, p.z);
      else if (!p.on || far > this.reach * 1.1 || !this.map.ready(p.x, p.z)) {
        // 見えていない後ろ側なら、近くに出してもよい
        const ok = (x: number, z: number) => !player || (x - eye.x) * player.dx + (z - eye.z) * player.dz < -4;
        this.place(p, eye, this.reach * 0.55, ok);
      }
    }
    for (const p of this.people) if (p.on) {
      p.lag += dt;
      if (p.lag < 0.045 && Math.hypot(p.x - eye.x, p.z - eye.z) > (p.bike ? 80 : 45)) continue;
      this.step(p, Math.min(p.lag, 0.1), player, cars);
      p.lag = 0;
    }
    this.report();
  }

  /** ぶつかられた人は、しばらく立ち止まる */
  startle(x: number, z: number) {
    const p = this.people.reduce<Person | null>((b, q) => (q.on && (!b || Math.hypot(q.x - x, q.z - z) < Math.hypot(b.x - x, b.z - z)) ? q : b), null);
    if (p) p.halt = 4;
  }

  private step(p: Person, dt: number, player: Mover | null, cars: { x: number; z: number; yaw: number; v: number; length: number }[]) {
    if (p.halt > 0 || p.state === 'post') {
      p.halt -= dt;
      p.v = 0;
      return;
    }
    let want = p.pace;
    if (p.state === 'walk') want = this.walk(p, dt);
    else if (p.state === 'wait') {
      want = 0;
      const z = p.zebra!;
      const left = !walkable(z) ? 0 : z.group < 0 ? 99 : z.signals.remaining(z.group ^ 1);
      if (left && left + 2.5 > z.w / Math.max(p.pace, 1.35) && !this.risky(z, player, cars)) p.state = 'cross';
    } else if (p.state === 'cross') {
      const z = p.zebra!;
      const rest = p.dir > 0 ? z.w + 0.6 - p.t : p.t + 0.6;
      const left = z.group < 0 ? 99 : z.signals.state(z.group) === 'r' ? z.signals.remaining(z.group) : 0;
      if (!walkable(z) || left < rest / p.pace + 1) want = Math.max(p.pace, p.bike ? 3 : 2.3);
      if (p.bike) want = Math.min(want, 2.8);
      if (player && this.ahead(p, player)) want = 0;
      p.held = cars.some((c) => this.blocks(p, c)) || (!!player && this.blocks(p, { ...player, yaw: Math.atan2(-player.dx, -player.dz) }));
      if (p.held) want = p.v = 0;
    }
    p.v += Math.max(-4 * dt, Math.min((p.bike ? 1.2 : 2.5) * dt, want - p.v));
    const d = p.v * dt;
    const [x, z] = [p.x, p.z];
    if (p.state === 'walk') this.along(p, d, dt);
    else if (p.state === 'path') this.follow(p, d);
    else if (p.state === 'cross') this.cross(p, d);
    const [dx, dz] = [p.x - x, p.z - z];
    if (Math.hypot(dx, dz) > 1e-4) {
      const to = Math.atan2(-dx, -dz);
      let e = to - p.yaw;
      e = Math.atan2(Math.sin(e), Math.cos(e));
      p.yaw += e * Math.min(1, dt * (p.bike ? 5 : 7));
    } else if (p.state === 'wait') {
      // 渡る先を向いて待つ
      const z2 = p.zebra!;
      const to = Math.atan2(-z2.ux * p.dir, -z2.uz * p.dir);
      const e = Math.atan2(Math.sin(to - p.yaw), Math.cos(to - p.yaw));
      p.yaw += e * Math.min(1, dt * 4);
    }
    p.phase = (p.phase + d * (p.bike ? 1.5 : Math.PI / 0.72)) % (Math.PI * 200);
  }

  /** 歩道を進む。戻り値は、出したい速さ */
  private walk(p: Person, dt: number) {
    const e = p.edge!;
    let want = p.pace;
    p.check -= dt;
    if (p.check <= 0) {
      p.check = 0.2 + this.r() * 0.1;
      p.clear = this.steer(p);
    }
    if (!p.clear) want = 0;
    // 前の人に追いついたら、寄るか、合わせる
    const gap = p.bike ? 3.2 : 1.1;
    for (const q of this.lanes.get(e) ?? []) {
      if (q === p || q.side !== p.side) continue;
      const d = (q.s - p.s) * p.dir;
      if (d <= 0 || d > gap || Math.abs(q.o - p.o) > 0.55) continue;
      const same = q.dir === p.dir;
      if (same && q.v >= p.pace) continue;
      p.f = Math.max(0, Math.min(1, p.f + (q.o > p.o || (q.o === p.o && p.id > q.id) ? -1 : 1) * dt * 1.2));
      if (same) want = Math.min(want, Math.max(q.v, 0.4));
      else if (p.bike) want = Math.min(want, 1.2);
    }
    p.stuck = p.v < 0.05 ? p.stuck + dt : 0;
    if (p.stuck > 1.2) this.back(p);
    return want;
  }

  /** 前に物があれば、よけられる寄り方を探す。どこも通れなければ false */
  private steer(p: Person) {
    const e = p.edge!;
    const r = p.bike ? 0.34 : 0.26;
    const k = p.side * p.dir;
    const test = (f: number, d: number) => {
      const s = p.s + p.dir * d;
      if (s < 0 || s > e.len) return true;
      const q = along(e, s);
      // 寄りきるまでの、途中の位置も見る
      const o = (p.o + Math.max(-0.4 * d, Math.min(0.4 * d, this.map.lateral(e, p.side, s, f) - p.o))) * p.side;
      return this.map.room(e, p.side, s) >= 0.9 && this.map.safe(q.x + q.lx * o, q.z + q.lz * o, r);
    };
    const all = (f: number) => (p.bike ? [1.2, 2.2, 3.4, 4.6] : [0.7, 1.3, 2]).every((d) => test(f, d));
    if (all(p.f)) return true;
    let best = -1;
    for (let n = 0; n <= 8; n++) {
      const f = n / 8;
      if ((best < 0 || Math.abs(f - p.f) < Math.abs(best - p.f) - (k > 0 ? 0 : 0.01)) && all(f)) best = f;
    }
    if (best < 0) return test(p.f, p.bike ? 1.2 : 0.7);
    p.f = best;
    return true;
  }

  private back(p: Person) {
    p.dir = -p.dir as 1 | -1;
    p.stuck = p.check = 0;
    p.f = this.keep(p, p.side, p.dir);
    this.decide(p);
  }

  private along(p: Person, d: number, dt: number) {
    const e = p.edge!;
    const end = p.dir > 0 ? 1 : 0;
    const spread = p.plan === 'cross' && p.zebra ? p.spread : 0;
    const goal = (p.plan === 'cross' && p.zebra ? p.zebra.s : this.map.limit(e, end)) + spread;
    const rest = (goal - p.s) * p.dir;
    let s = p.s + p.dir * Math.min(d, Math.max(0, rest));
    if (s !== p.s) {
      let n = along(e, s);
      const was = along(e, p.s);
      // 曲がった道の外側では、道の中心より長く進むことになるので、そのぶん縮める
      const far = Math.hypot(n.x + n.lx * p.o * p.side - was.x - was.lx * p.o * p.side, n.z + n.lz * p.o * p.side - was.z - was.lz * p.o * p.side);
      if (far > d * 1.05) n = along(e, (s = p.s + ((s - p.s) * d) / far));
      const spot = (k: { x: number; z: number; lx: number; lz: number }) => this.map.safe(k.x + k.lx * p.o * p.side, k.z + k.lz * p.o * p.side, 0.2, 1.34);
      // 物に当たる手前で止まる。もう重なっているなら、抜け出す
      if (spot(n) || !spot(was)) p.s = s;
      else p.v = p.check = 0;
    }
    let to = this.map.lateral(e, p.side, p.s, p.f);
    if (p.plan === 'cross' && p.zebra && rest < 6) to = along(e, p.s).car / 2 + 0.45 + ((p.look * 3.7) % 1) * 0.7;
    const q = along(e, p.s);
    const slide = Math.max(0.5 * dt, d * 0.45);
    const o = p.o + Math.max(-slide, Math.min(slide, to - p.o));
    // 物のあるほうや、車の通り道のほうへは寄らない
    if (o !== p.o && (o > p.o || !this.map.nearLane(q.x + q.lx * o * p.side, q.z + q.lz * o * p.side, 1.34)) && this.map.free(q.x + q.lx * o * p.side, q.z + q.lz * o * p.side, 0.22)) p.o = o;
    [p.x, p.z] = [q.x + q.lx * p.o * p.side, q.z + q.lz * p.o * p.side];
    if ((goal - p.s) * p.dir > 0.05) return;
    if (p.plan === 'cross' && p.zebra) {
      if (Math.abs(to - p.o) > 0.25) return;
      p.state = 'wait';
      p.dir = p.side;
      p.t = p.side > 0 ? -(p.o - q.car / 2) : p.zebra.w + (p.o - q.car / 2);
      return;
    }
    const c = this.map.corner(e, p.side, end, [p.x, p.z], this.r());
    if (!c || (p.bike && this.map.room(c.edge, c.side, this.map.limit(c.edge, c.end)) < 2.2)) {
      if (p.zebra && p.zebra.w < 30) p.plan = 'cross';
      else this.back(p);
      return;
    }
    p.state = 'path';
    p.pts = c.pts.slice(1);
    p.to = c;
  }

  /** 角の道のりをたどる */
  private follow(p: Person, d: number) {
    while (p.pts.length) {
      const [x, z] = p.pts[0];
      const l = Math.hypot(x - p.x, z - p.z);
      if (l > d) {
        p.x += ((x - p.x) * d) / l;
        p.z += ((z - p.z) * d) / l;
        return;
      }
      [p.x, p.z] = [x, z];
      d -= l;
      p.pts.shift();
    }
    const { edge, side, end } = p.to!;
    this.enter(p, edge, side, this.map.limit(edge, end), end ? -1 : 1);
  }

  private enter(p: Person, edge: RouteEdge, side: 1 | -1, s: number, dir: 1 | -1, crossed = false) {
    const q = along(edge, s);
    Object.assign(p, { state: 'walk', edge, side, s, dir, o: Math.abs((p.x - q.x) * q.lx + (p.z - q.z) * q.lz), f: this.keep(p, side, dir), check: 0, clear: true, stuck: 0, to: null });
    this.decide(p, crossed);
  }

  private cross(p: Person, d: number) {
    const z = p.zebra!;
    p.t += p.dir * d;
    p.x += z.ux * p.dir * d;
    p.z += z.uz * p.dir * d;
    if (p.dir > 0 ? p.t < z.w + 0.6 : p.t > -0.6) return;
    const e = p.edge!;
    const end = Math.abs(z.s - this.map.limit(e, 1)) < 0.01 ? 1 : 0;
    const side = -p.side as 1 | -1;
    const q = along(e, p.s);
    p.side = side;
    p.o = Math.abs((p.x - q.x) * q.lx + (p.z - q.z) * q.lz);
    if (z.group < 0) {
      this.enter(p, e, side, p.s, this.r() < 0.5 ? -1 : 1, true);
      return;
    }
    // 渡り終えたら、角を曲がるか、来た道と並んで戻っていく
    if (this.r() < 0.6) {
      p.dir = end ? 1 : -1;
      p.state = 'walk';
      p.plan = 'corner';
      p.f = this.keep(p, side, p.dir);
      const c = this.map.corner(e, side, end, [p.x, p.z], this.r());
      if (c && (!p.bike || this.map.room(c.edge, c.side, this.map.limit(c.edge, c.end)) >= 2.2)) {
        p.state = 'path';
        p.pts = c.pts.slice(1);
        p.to = c;
        return;
      }
    }
    this.enter(p, e, side, p.s, end ? -1 : 1);
  }

  /** すぐ横断歩道にかかる車がいるか。止まっている車は待たない */
  private risky(z: Zebra, player: Mover | null, cars: { x: number; z: number; yaw: number; v: number }[]) {
    const hit = (x: number, y: number, dx: number, dz: number, v: number) => {
      if (v < 0.6 || Math.hypot(x - z.x, y - z.z) > z.w + 30) return false;
      for (let t = 0; t < 2.2; t += 0.3) {
        const [a, b] = [x + dx * v * t - z.x, y + dz * v * t - z.z];
        const q = a * z.ux + b * z.uz;
        if (Math.abs(a * z.uz - b * z.ux) < 3.2 && q > -0.5 && q < z.w + 0.5) return true;
      }
      return false;
    };
    return (!!player && hit(player.x, player.z, player.dx, player.dz, player.speed)) || cars.some((c) => hit(c.x, c.z, -Math.sin(c.yaw), -Math.cos(c.yaw), c.v));
  }

  /** すぐ前に車の横腹があるか */
  private blocks(p: Person, c: { x: number; z: number; yaw: number; length: number }) {
    const z = p.zebra!;
    if (Math.hypot(c.x - p.x, c.z - p.z) > c.length / 2 + 2) return false;
    return [0.35, 0.7].some((d) => {
      const [x, y] = [p.x + z.ux * p.dir * d - c.x, p.z + z.uz * p.dir * d - c.z];
      return Math.abs(x * Math.cos(c.yaw) - y * Math.sin(c.yaw)) < 1.15 && Math.abs(x * Math.sin(c.yaw) + y * Math.cos(c.yaw)) < c.length / 2 + 0.3;
    });
  }

  /** 渡っている人の前を、プレイヤーの車が横切るところか */
  private ahead(p: Person, c: Mover) {
    const z = p.zebra!;
    for (let t = 0; t < 1.6; t += 0.2) {
      const [a, b] = [c.x + c.dx * (c.speed * t + (t ? c.length / 2 : 0)) - p.x, c.z + c.dz * (c.speed * t + (t ? c.length / 2 : 0)) - p.z];
      const f = (a * z.ux + b * z.uz) * p.dir;
      if (Math.abs(a * z.uz - b * z.ux) < c.length / 2 && f > 0.9 && f < 2.6) return c.speed > 0.3 || t < 0.1;
    }
    return false;
  }

  private report() {
    this.crossings.length = 0;
    const by = new Map<number, Crossing>();
    for (const p of this.people) {
      if (!p.on || !p.zebra || (p.state !== 'cross' && p.state !== 'wait')) continue;
      // 青になって、これから渡る人にも、車はゆずる
      if (p.state === 'wait' && !walkable(p.zebra)) continue;
      let c = by.get(p.zebra.id);
      if (!c) {
        by.set(p.zebra.id, (c = { ...p.zebra, people: [] }));
        this.crossings.push(c);
      }
      c.people.push({ t: p.t, dir: p.dir, held: p.state === 'cross' && p.held });
    }
  }
}

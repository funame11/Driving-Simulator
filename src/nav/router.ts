import type { LaneNet } from '../traffic/lanes';
import type { Place } from './town';

/** 車線を移るのに使う長さ [m] */
const SHIFT = 25;
/** 向きを変えるのは、ほかに道がないか、よほど遠回りになるときだけ [秒] */
const TURN_BACK = 240;

/** 目的地までの、どこからでも使える道順の表。cost は残りの秒数、next は次の点 */
export interface Field {
  place: Place;
  cost: Float32Array;
  next: Int32Array;
}

/** 1本の道順 */
export interface Path {
  x: number[];
  z: number[];
  /** 出発点からの距離 [m] */
  s: number[];
  /** 出発点からの見込みの時間 [秒] */
  t: number[];
  lane: number[];
  /** 向きを変えたあとの、最初の点の番号 */
  back: number[];
  len: number;
}

/**
 * 他の車が使う車線網の上で、道順を求める。一方通行や、車線ごとに曲がれる向きも守る。
 * 目的地のほうから逆にたどって表を作るので、道を外れても、その場で新しい道順が出せる
 */
export class Router {
  readonly n: number;
  private X: Float32Array;
  private Z: Float32Array;
  /** 車線の向き */
  private DX: Float32Array;
  private DZ: Float32Array;
  private lane: Int32Array;
  /** 車線ごとの、最初の点の番号 */
  private first: number[] = [];
  /** 次の点へ進む時間 [秒] */
  private step: Float32Array;
  private grid = new Map<number, number[]>();
  /** 点へ入ってくるつながり（目的地から逆にたどるため） */
  private head: Int32Array;
  private from: Int32Array;
  private cost: Float32Array;

  constructor(private net: LaneNet) {
    let n = 0;
    for (const l of net.lanes) {
      this.first.push(n);
      n += l.x.length;
    }
    this.n = n;
    this.X = new Float32Array(n);
    this.Z = new Float32Array(n);
    this.DX = new Float32Array(n);
    this.DZ = new Float32Array(n);
    this.lane = new Int32Array(n);
    this.step = new Float32Array(n);
    for (const l of net.lanes) l.x.forEach((x, i) => {
      const p = this.first[l.id] + i;
      const [a, b] = i < l.x.length - 1 ? [i, i + 1] : [i - 1, i];
      const d = Math.hypot(l.x[b] - l.x[a], l.z[b] - l.z[a]) || 1;
      this.X[p] = x;
      this.Z[p] = l.z[i];
      this.DX[p] = (l.x[b] - l.x[a]) / d;
      this.DZ[p] = (l.z[b] - l.z[a]) / d;
      this.lane[p] = l.id;
      // 流れに乗って走る速さは、制限速度より少し遅い
      if (i < l.x.length - 1) this.step[p] = (l.s[i + 1] - l.s[i]) / (Math.min(l.limit, l.cap[i]) * 0.85);
      const k = cell(x, l.z[i]);
      const c = this.grid.get(k);
      if (c) c.push(p);
      else this.grid.set(k, [p]);
    });

    const [A, B, C]: [number[], number[], number[]] = [[], [], []];
    const link = (a: number, b: number, c: number) => { A.push(a); B.push(b); C.push(c); };
    for (const l of net.lanes) {
      const o = this.first[l.id];
      const last = o + l.x.length - 1;
      for (let p = o; p < last; p++) link(p, p + 1, this.step[p]);
      for (const m of l.next) link(last, this.first[m], this.wait(l.id, m));
      if (l.junction >= 0) continue;
      for (let p = o; p <= last; p++) this.around(p, 6.5, (q, along, left) => {
        if (Math.abs(along) > 2.5 || this.net.lanes[this.lane[q]].junction >= 0) return;
        const dot = this.DX[p] * this.DX[q] + this.DZ[p] * this.DZ[q];
        const side = Math.abs(left);
        if (dot > 0.96 && side > 2.2 && side < 4.6) {
          const to = this.ahead(q, SHIFT);
          if (to >= 0) link(p, to, SHIFT / (l.limit * 0.85) + 3);
        } else if (dot < -0.96 && left < -2.2 && (p - o) % 4 === 0) link(p, q, TURN_BACK);
      });
    }
    this.head = new Int32Array(n + 1);
    for (const b of B) this.head[b + 1]++;
    for (let i = 0; i < n; i++) this.head[i + 1] += this.head[i];
    const at = this.head.slice();
    this.from = new Int32Array(A.length);
    this.cost = new Float32Array(A.length);
    for (let e = 0; e < A.length; e++) {
      const k = at[B[e]]++;
      this.from[k] = A[e];
      this.cost[k] = C[e];
    }
  }

  /** 交差点に入る前に待つ、平均の時間 [秒] */
  private wait(a: number, b: number) {
    const l = this.net.lanes[a];
    const turn = this.net.lanes[b].turn;
    return (l.signal >= 0 ? 10 : l.stop ? 5 : 0) + (turn > 0 ? 8 : turn < 0 ? 3 : 0);
  }

  /** 同じ車線を d [m] 進んだ点。車線が終わるなら -1 */
  private ahead(p: number, d: number) {
    const l = this.net.lanes[this.lane[p]];
    const o = this.first[l.id];
    let i = p - o;
    const goal = l.s[i] + d;
    if (goal > l.len) return -1;
    while (l.s[i] < goal) i++;
    return o + i;
  }

  /** まわりの点。along は前向き、left は左向きの距離 */
  private around(p: number, r: number, f: (q: number, along: number, left: number) => void) {
    this.near(this.X[p], this.Z[p], r, (q) => {
      if (this.lane[q] === this.lane[p]) return;
      const [x, z] = [this.X[q] - this.X[p], this.Z[q] - this.Z[p]];
      f(q, x * this.DX[p] + z * this.DZ[p], x * this.DZ[p] - z * this.DX[p]);
    });
  }

  private near(x: number, z: number, r: number, f: (q: number) => void) {
    for (let i = Math.floor((x - r) / G); i <= Math.floor((x + r) / G); i++) for (let j = Math.floor((z - r) / G); j <= Math.floor((z + r) / G); j++)
      for (const q of this.grid.get(i * 100003 + j) ?? []) if (Math.hypot(this.X[q] - x, this.Z[q] - z) <= r) f(q);
  }

  /** 目的地の円の中にある点。なければ、いちばん近い車線の点 */
  private goals(p: Place) {
    const out: number[] = [];
    // 行き止まりの車線は、通行止めの柵の手前までにする
    const ok = (q: number) => {
      const l = this.net.lanes[this.lane[q]];
      return l.junction < 0 && (l.next.length > 0 || l.len - l.s[q - this.first[l.id]] > 12);
    };
    this.near(p.x, p.z, p.r, (q) => { if (ok(q)) out.push(q); });
    for (let r = 40; !out.length && r < 700; r *= 2) {
      let best = Infinity;
      this.near(p.x, p.z, r, (q) => {
        const d = Math.hypot(this.X[q] - p.x, this.Z[q] - p.z);
        if (ok(q) && d < best) [best, out[0]] = [d, q];
      });
    }
    return out;
  }

  /** 目的地までの表を作る */
  field(place: Place): Field {
    const cost = new Float32Array(this.n).fill(Infinity);
    const next = new Int32Array(this.n).fill(-1);
    const heap = new Heap();
    for (const q of this.goals(place)) {
      cost[q] = 0;
      heap.push(q, 0);
    }
    for (let p = heap.pop(); p; p = heap.pop()) {
      const [b, c] = p;
      if (c > cost[b]) continue;
      for (let e = this.head[b]; e < this.head[b + 1]; e++) {
        const a = this.from[e];
        const d = Math.fround(c + this.cost[e]);
        if (d >= cost[a]) continue;
        cost[a] = d;
        next[a] = b;
        heap.push(a, d);
      }
    }
    return { place, cost, next };
  }

  /** いまの位置と向きから、道順をたどる。車線の上にいないか、行ける道がなければ null */
  path(f: Field, x: number, z: number, yaw: number): Path | null {
    const [dx, dz] = [-Math.sin(yaw), -Math.cos(yaw)];
    let at = -1;
    let best = Infinity;
    this.near(x, z, 9, (q) => {
      const [u, v] = [x - this.X[q], z - this.Z[q]];
      const side = Math.abs(u * this.DZ[q] - v * this.DX[q]);
      if (this.DX[q] * dx + this.DZ[q] * dz < 0.6 || Math.abs(u * this.DX[q] + v * this.DZ[q]) > 4.2 || side > 5.5) return;
      const c = f.cost[q] + Math.max(0, side - 0.8) * 30;
      if (c < best) [best, at] = [c, q];
    });
    if (at < 0) return null;
    const p: Path = { x: [], z: [], s: [], t: [], lane: [], back: [], len: 0 };
    let t = 0;
    let was = -1;
    for (let q = at; q >= 0; q = f.next[q]) {
      const n = p.x.length;
      if (n) {
        t += Math.min(30, f.cost[was] - f.cost[q]); // 向きを変えるときの重みは、時間に入れない
        const d = Math.hypot(this.X[q] - p.x[n - 1], this.Z[q] - p.z[n - 1]);
        if (this.lane[q] !== this.lane[was] && this.DX[q] * this.DX[was] + this.DZ[q] * this.DZ[was] < -0.9) p.back.push(n);
        was = q;
        if (d < 0.1) continue; // 車線のつなぎ目
        p.len += d;
      }
      p.x.push(this.X[q]);
      p.z.push(this.Z[q]);
      p.s.push(p.len);
      p.t.push(t);
      p.lane.push(this.lane[q]);
      was = q;
    }
    p.t[p.t.length - 1] = t;
    return p;
  }
}

const G = 8;
const cell = (x: number, z: number) => Math.floor(x / G) * 100003 + Math.floor(z / G);

/** 小さい順に取り出せる入れ物 */
class Heap {
  private id: number[] = [];
  private key: number[] = [];

  push(id: number, key: number) {
    let i = this.id.length;
    while (i) {
      const up = (i - 1) >> 1;
      if (this.key[up] <= key) break;
      this.id[i] = this.id[up];
      this.key[i] = this.key[up];
      i = up;
    }
    this.id[i] = id;
    this.key[i] = key;
  }

  pop(): [number, number] | null {
    if (!this.id.length) return null;
    const top: [number, number] = [this.id[0], this.key[0]];
    const id = this.id.pop()!;
    const key = this.key.pop()!;
    const n = this.id.length;
    if (!n) return top;
    let i = 0;
    for (;;) {
      let c = i * 2 + 1;
      if (c >= n) break;
      if (c + 1 < n && this.key[c + 1] < this.key[c]) c++;
      if (this.key[c] >= key) break;
      this.id[i] = this.id[c];
      this.key[i] = this.key[c];
      i = c;
    }
    this.id[i] = id;
    this.key[i] = key;
    return top;
  }
}

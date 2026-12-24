import type { Path } from '../nav/router';
import type { MapRoad, MapSheet, Place, TownMap } from '../nav/town';

/** 地図の色。夜は、まぶしくないように暗くする */
const LIGHT = {
  back: '#e4e7df', sheet: ['#dbe6cf', '#ffffff', '#c6cacb', '#a3cbe6', '#ebe9e2'], road: '#ffffff', edge: '#a7afb3', big: '#ffe2a6', bigEdge: '#c49b4c', house: '#c9cdce', wall: '#b9bfc1',
  rail: '#8b9297', text: '#1d2428', halo: '#ffffff', way: '#1769c4', wayEdge: '#ffffff', arrow: '#5d676c',
};
const DARK: typeof LIGHT = {
  back: '#1b2124', sheet: ['#1c2722', '#39444a', '#2b3439', '#173748', '#20282c'], road: '#4c5a62', edge: '#12171a', big: '#7d7458', bigEdge: '#14181a', house: '#2e383d', wall: '#3a454b',
  rail: '#77828a', text: '#e9eef0', halo: '#14191c', way: '#58a8ff', wayEdge: '#0d1a28', arrow: '#aab4b9',
};

export interface View {
  /** 画面の大きさ [px]。1 px の細かさは、呼ぶ側で合わせておく */
  w: number;
  h: number;
  /** 地図の中心と、画面の中でそれを置く所（割合） */
  x: number;
  z: number;
  ax: number;
  ay: number;
  /** 1 m を何 px で描くか */
  k: number;
  /** 上に向ける向き（yaw） */
  up: number;
  dark: boolean;
}

export interface Marks {
  me?: { x: number; z: number; yaw: number };
  path?: Path | null;
  /** 道順のうち、もう通ったところ */
  at?: number;
  goal?: Place | null;
  /** 名前つきで出す場所 */
  spots?: Place[];
  names?: boolean;
}

const FONT = '"BIZ UDPGothic", "Hiragino Sans", "Hiragino Kaku Gothic ProN", "Noto Sans JP", "Noto Sans CJK JP", "Yu Gothic UI", Meiryo, sans-serif';

type Box = [number, number, number, number];
interface Line { road: MapRoad; p: Path2D; box: Box }
/** 建物の壁を分けておく升目の大きさ [m] */
const CELL = 80;

/** 街の地図を、上から見た絵として描く。小さい地図・大きい地図・車内の画面で共用する */
export class Chart {
  private lines: Line[] | null = null;
  /** 車道の輪郭と建物の壁。画面に入るものだけを描けるよう、分けて持つ */
  private shape: { p: Path2D; box: Box }[] | null = null;
  private walls: { p: Path2D; box: Box }[] | null = null;
  private sheet: MapSheet | null = null;
  private asked = false;
  private tiles = new Map<string, HTMLCanvasElement>();
  /** 下絵が届いて、描き直しが必要になった */
  onReady: () => void = () => {};

  constructor(readonly map: TownMap) {}

  /** 画面の位置を、街の座標に直す */
  static at(v: View, px: number, py: number): [number, number] {
    const [a, b] = [(px - v.w * v.ax) / v.k, (py - v.h * v.ay) / v.k];
    const [c, s] = [Math.cos(v.up), Math.sin(v.up)];
    return [v.x + a * c + b * s, v.z - a * s + b * c];
  }

  static to(v: View, x: number, z: number): [number, number] {
    const [a, b] = [x - v.x, z - v.z];
    const [c, s] = [Math.cos(v.up), Math.sin(v.up)];
    return [v.w * v.ax + (a * c - b * s) * v.k, v.h * v.ay + (a * s + b * c) * v.k];
  }

  private load() {
    this.lines ??= this.map.roads.map((road) => {
      const p = new Path2D();
      const box: Box = [Infinity, Infinity, -Infinity, -Infinity];
      for (let i = 0; i < road.x.length; i++) {
        const [x, z] = [road.x[i], road.z[i]];
        if (i) p.lineTo(x, z);
        else p.moveTo(x, z);
        box[0] = Math.min(box[0], x); box[1] = Math.min(box[1], z); box[2] = Math.max(box[2], x); box[3] = Math.max(box[3], z);
      }
      return { road, p, box };
    });
    if (this.map.shape && !this.shape) {
      this.shape = this.map.shape.map((l) => {
        const p = new Path2D();
        l.forEach(([x, z], i) => (i ? p.lineTo(x, z) : p.moveTo(x, z)));
        p.closePath();
        const [X, Z] = [l.map((q) => q[0]), l.map((q) => q[1])];
        return { p, box: [Math.min(...X), Math.min(...Z), Math.max(...X), Math.max(...Z)] as Box };
      });
    }
    if (this.map.walls && !this.walls) {
      const cells = new Map<string, { p: Path2D; box: Box }>();
      const w = this.map.walls;
      for (let i = 0; i < w.length; i += 4) {
        const [a, b] = [Math.floor(w[i] / CELL), Math.floor(w[i + 1] / CELL)];
        let c = cells.get(`${a},${b}`);
        // 長い壁がはみ出すぶん、範囲を広めにとる
        if (!c) cells.set(`${a},${b}`, (c = { p: new Path2D(), box: [a * CELL - 60, b * CELL - 60, (a + 1) * CELL + 60, (b + 1) * CELL + 60] }));
        c.p.moveTo(w[i], w[i + 1]);
        c.p.lineTo(w[i + 2], w[i + 3]);
      }
      this.walls = [...cells.values()];
    }
    if (this.map.sheet && !this.asked) {
      this.asked = true;
      this.map.sheet().then((s) => { this.sheet = s; this.onReady(); }, () => setTimeout(() => (this.asked = false), 20000));
    }
    return this.lines;
  }

  /** 下絵の1区画。使うときに色を塗る */
  private tile(n: number, dark: boolean) {
    const id = `${n}${dark}`;
    let c = this.tiles.get(id);
    if (c) return c;
    const s = this.sheet!;
    c = document.createElement('canvas');
    c.width = c.height = s.n;
    const g = c.getContext('2d')!;
    const im = g.createImageData(s.n, s.n);
    const col = (dark ? DARK : LIGHT).sheet.map((v) => parseInt(v.slice(1), 16));
    const o = (n * s.n * s.n) / 2;
    for (let i = 0; i < s.n * s.n; i++) {
      const v = col[(s.data[o + (i >> 1)] >> (i & 1 ? 4 : 0)) & 15];
      im.data.set([v >> 16, (v >> 8) & 255, v & 255, 255], i * 4);
    }
    g.putImageData(im, 0, 0);
    this.tiles.set(id, c);
    return c;
  }

  draw(g: CanvasRenderingContext2D, v: View, m: Marks) {
    const T = v.dark ? DARK : LIGHT;
    const lines = this.load();
    const { k } = v;
    g.save();
    g.beginPath();
    g.rect(0, 0, v.w, v.h);
    g.clip();
    g.fillStyle = T.back;
    g.fillRect(0, 0, v.w, v.h);
    // 画面に入る範囲
    const c = [Chart.at(v, 0, 0), Chart.at(v, v.w, 0), Chart.at(v, 0, v.h), Chart.at(v, v.w, v.h)];
    const pad = 12;
    const box = [Math.min(...c.map((p) => p[0])) - pad, Math.min(...c.map((p) => p[1])) - pad, Math.max(...c.map((p) => p[0])) + pad, Math.max(...c.map((p) => p[1])) + pad];
    const seen = (x0: number, z0: number, x1: number, z1: number) => x1 > box[0] && x0 < box[2] && z1 > box[1] && z0 < box[3];

    g.save();
    g.translate(v.w * v.ax, v.h * v.ay);
    g.rotate(v.up);
    g.scale(k, k);
    g.translate(-v.x, -v.z);
    g.lineJoin = g.lineCap = 'round';
    if (this.sheet) {
      const s = this.sheet;
      const size = s.n * s.unit;
      const lap = 0.6 / k;
      s.tiles.forEach(([i, j], n) => {
        if (seen(i * size, j * size, (i + 1) * size, (j + 1) * size)) g.drawImage(this.tile(n, v.dark), i * size, j * size, size + lap, size + lap);
      });
    }
    if (this.map.houses && k > 0.25) {
      g.fillStyle = T.house;
      for (const o of this.map.houses) {
        if (!seen(o.x - 20, o.z - 20, o.x + 20, o.z + 20)) continue;
        g.save();
        g.translate(o.x, o.z);
        g.rotate(-o.rot);
        g.fillRect(-o.hx, -o.hz, o.hx * 2, o.hz * 2);
        g.restore();
      }
    }
    if (this.shape) {
      const all = new Path2D();
      for (const s of this.shape) if (seen(...s.box)) all.addPath(s.p);
      g.fillStyle = T.road;
      g.fill(all, 'evenodd');
      g.lineWidth = 1 / k;
      g.strokeStyle = T.edge;
      g.stroke(all);
    }
    if (this.walls && k > 0.5) {
      g.strokeStyle = T.wall;
      g.lineWidth = 1.4 / k;
      for (const s of this.walls) if (seen(...s.box)) g.stroke(s.p);
    }
    for (const r of this.map.rails ?? []) {
      g.beginPath();
      r.forEach(([x, z], i) => (i ? g.lineTo(x, z) : g.moveTo(x, z)));
      g.strokeStyle = T.rail;
      g.lineWidth = Math.max(3, 3 / k);
      g.stroke();
      g.strokeStyle = T.halo;
      g.lineWidth = Math.max(1.6, 1.6 / k);
      g.setLineDash([12 / Math.max(k, 0.4), 12 / Math.max(k, 0.4)]);
      g.stroke();
      g.setLineDash([]);
    }
    const shown = lines.filter((l) => seen(...l.box));
    const width = (r: MapRoad) => Math.max(r.w, (r.big ? 3.4 : 2.4) / k);
    if (!this.shape) for (const big of [false, true]) {
      g.strokeStyle = big ? T.bigEdge : T.edge;
      for (const { road, p } of shown) if (road.big === big) { g.lineWidth = width(road) + 1.8 / k; g.stroke(p); }
      g.strokeStyle = big ? T.big : T.road;
      for (const { road, p } of shown) if (road.big === big) { g.lineWidth = width(road); g.stroke(p); }
    }

    if (m.path) {
      const { x, z } = m.path;
      const from = Math.max(0, m.at ?? 0);
      g.beginPath();
      if (m.at !== undefined && m.me) g.moveTo(m.me.x, m.me.z);
      let on = m.at !== undefined && !!m.me;
      for (let i = from; i < x.length; i++) {
        const near = seen(x[i], z[i], x[i], z[i]) || (i + 1 < x.length && seen(x[i + 1], z[i + 1], x[i + 1], z[i + 1]));
        if (near || on) (on ? g.lineTo : g.moveTo).call(g, x[i], z[i]);
        on = near;
      }
      g.strokeStyle = T.wayEdge;
      g.lineWidth = 9.5 / k;
      g.stroke();
      g.strokeStyle = T.way;
      g.lineWidth = 6.5 / k;
      g.stroke();
    }
    g.restore();

    // ---- ここからは画面の座標で、いつも読める大きさに描く ----
    if (k > 0.42) this.oneWay(g, v, T, shown);
    if (k > 0.3) for (const s of this.map.signals) if (seen(s.x, s.z, s.x, s.z)) signal(g, ...Chart.to(v, s.x, s.z));
    const used: Box[] = [];
    const goal = m.goal && Chart.to(v, m.goal.x, m.goal.z);
    if (m.me) {
      const [x, y] = Chart.to(v, m.me.x, m.me.z);
      used.push([x - 14, y - 14, x + 14, y + 14]);
    }
    if (m.names) {
      if (goal) used.push([goal[0] - 14, goal[1] - 34, goal[0] + 14, goal[1]]);
      for (const p of m.spots ?? []) if (p !== m.goal && seen(p.x, p.z, p.x, p.z)) spot(g, v, T, p, used);
      if (k > 0.2) for (const s of this.map.signals) if (s.name && seen(s.x, s.z, s.x, s.z)) label(g, T, s.name, Chart.to(v, s.x, s.z), 12, used, 13);
      this.roadNames(g, v, T, shown, used);
    }
    if (goal) pin(g, ...goal);
    if (m.me) car(g, ...Chart.to(v, m.me.x, m.me.z), v.up - m.me.yaw);
    g.restore();
  }

  /** 一方通行の矢印 */
  private oneWay(g: CanvasRenderingContext2D, v: View, T: typeof LIGHT, shown: Line[]) {
    g.strokeStyle = T.arrow;
    g.lineWidth = 1.6;
    g.lineCap = g.lineJoin = 'round';
    for (const { road } of shown) {
      if (!road.ow || road.big) continue;
      let left = 35;
      for (let i = 1; i < road.x.length; i++) {
        const [ax, az] = [road.x[i - 1], road.z[i - 1]];
        const [ux, uz] = [road.x[i] - ax, road.z[i] - az];
        const l = Math.hypot(ux, uz);
        for (; left < l; left += 70) {
          const [x, y] = Chart.to(v, ax + (ux * left) / l, az + (uz * left) / l);
          const a = Math.atan2(uz, ux) + v.up;
          const [c, s] = [Math.cos(a) * 5, Math.sin(a) * 5];
          g.beginPath();
          g.moveTo(x - c, y - s);
          g.lineTo(x + c, y + s);
          g.moveTo(x + c - c * 0.8 + s * 0.6, y + s - s * 0.8 - c * 0.6);
          g.lineTo(x + c, y + s);
          g.lineTo(x + c - c * 0.8 - s * 0.6, y + s - s * 0.8 + c * 0.6);
          g.stroke();
        }
        left -= l;
      }
    }
  }

  /** 道の名前を、道の向きにそって書く */
  private roadNames(g: CanvasRenderingContext2D, v: View, T: typeof LIGHT, shown: Line[], used: Box[]) {
    if (v.k < 0.07) return;
    const done: [string, number, number][] = [];
    g.font = `700 12px ${FONT}`;
    for (const { road } of shown) {
      if (!road.name) continue;
      const w = g.measureText(road.name).width;
      const pts = Array.from(road.x, (x, i) => Chart.to(v, x, road.z[i]));
      // 画面の中で、名前が入るだけまっすぐなところを探す
      for (let i = 0, j = 0; i < pts.length; i++) {
        const [x0, y0] = pts[i];
        while (j < pts.length - 1 && Math.hypot(pts[j][0] - x0, pts[j][1] - y0) < w + 16) j++;
        const [x1, y1] = pts[j];
        const d = Math.hypot(x1 - x0, y1 - y0);
        if (d < w + 16) break;
        const [x, y] = [(x0 + x1) / 2, (y0 + y1) / 2];
        const mid = pts[(i + j) >> 1];
        if (x < w / 2 || y < 14 || x > v.w - w / 2 || y > v.h - 14 || (j - i > 1 && Math.hypot(mid[0] - x, mid[1] - y) > d * 0.35)) continue;
        if (done.some(([n, a, b]) => n === road.name && Math.hypot(a - x, b - y) < 330)) continue;
        let a = Math.atan2(y1 - y0, x1 - x0);
        if (Math.abs(a) > Math.PI / 2 + 0.02) a += Math.PI;
        const [hw, hh] = [(Math.abs(Math.cos(a)) * w) / 2 + 7, (Math.abs(Math.sin(a)) * w) / 2 + 7];
        const r: Box = [x - hw, y - hh, x + hw, y + hh];
        if (used.some((u) => hits(u, r))) continue;
        used.push(r);
        done.push([road.name, x, y]);
        g.save();
        g.translate(x, y);
        g.rotate(a);
        write(g, T, road.name, 0, 0);
        g.restore();
      }
    }
  }
}

const hits = (a: number[], b: number[]) => a[0] < b[2] && a[2] > b[0] && a[1] < b[3] && a[3] > b[1];

function write(g: CanvasRenderingContext2D, T: typeof LIGHT, s: string, x: number, y: number) {
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  g.lineJoin = 'round';
  g.lineWidth = 3.5;
  g.strokeStyle = T.halo;
  g.strokeText(s, x, y);
  g.fillStyle = T.text;
  g.fillText(s, x, y);
}

function label(g: CanvasRenderingContext2D, T: typeof LIGHT, s: string, [x, y]: [number, number], size: number, used: Box[], drop: number) {
  g.font = `700 ${size}px ${FONT}`;
  const w = g.measureText(s).width / 2;
  const r: Box = [x - w - 4, y + drop - size / 2 - 3, x + w + 4, y + drop + size / 2 + 3];
  if (used.some((u) => hits(u, r))) return false;
  used.push(r);
  write(g, T, s, x, y + drop);
  return true;
}

/** おもな場所の印と名前 */
function spot(g: CanvasRenderingContext2D, v: View, T: typeof LIGHT, p: Place, used: Box[]) {
  const [x, y] = Chart.to(v, p.x, p.z);
  if (!label(g, T, p.name, [x, y], 14, used, -17)) return;
  used.push([x - 7, y - 7, x + 7, y + 7]);
  g.beginPath();
  g.arc(x, y, 6, 0, 7);
  g.fillStyle = '#0b57a4';
  g.strokeStyle = '#fff';
  g.lineWidth = 2.5;
  g.fill();
  g.stroke();
}

function signal(g: CanvasRenderingContext2D, x: number, y: number) {
  g.fillStyle = '#23292d';
  g.strokeStyle = '#fff';
  g.lineWidth = 1;
  g.beginPath();
  g.roundRect(x - 8.5, y - 3.5, 17, 7, 3.5);
  g.fill();
  g.stroke();
  ['#3fd07f', '#ffc928', '#ff5a47'].forEach((c, i) => {
    g.fillStyle = c;
    g.beginPath();
    g.arc(x - 5 + i * 5, y, 1.9, 0, 7);
    g.fill();
  });
}

/** 目的地の旗 */
function pin(g: CanvasRenderingContext2D, x: number, y: number) {
  g.beginPath();
  g.moveTo(x, y);
  g.bezierCurveTo(x - 3, y - 9, x - 12, y - 13, x - 12, y - 22);
  g.arc(x, y - 22, 12, Math.PI, 0);
  g.bezierCurveTo(x + 12, y - 13, x + 3, y - 9, x, y);
  g.fillStyle = '#ffcc1a';
  g.strokeStyle = '#17140a';
  g.lineWidth = 2;
  g.lineJoin = 'round';
  g.fill();
  g.stroke();
  g.beginPath();
  g.arc(x, y - 22, 4.5, 0, 7);
  g.fillStyle = '#17140a';
  g.fill();
}

/** 自分の車。a は、上から右回りの向き */
function car(g: CanvasRenderingContext2D, x: number, y: number, a: number) {
  g.save();
  g.translate(x, y);
  g.rotate(a);
  g.beginPath();
  g.moveTo(0, -13);
  g.lineTo(9.5, 10);
  g.lineTo(0, 5);
  g.lineTo(-9.5, 10);
  g.closePath();
  g.fillStyle = '#d9372a';
  g.strokeStyle = '#fff';
  g.lineWidth = 2.5;
  g.lineJoin = 'round';
  g.stroke();
  g.fill();
  g.restore();
}

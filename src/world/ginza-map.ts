import { crossings, type MapRoad, type TownMap } from '../nav/town';
import type { GinzaData } from './ginza-data';
import { lateral, SIGNALS, WAYS, type Way } from './ginza-roads';
import type { XZ } from './route-data';

/** 通りの中心の線。向かい合う車線がある通りは、両方の車線から中心を出す */
function centre(w: Way): MapRoad {
  const ts = w.tracks;
  const mid = ts[0].map(([a, l]): XZ => [a, (l + lateral(ts[ts.length - 1], a)) / 2]);
  const pts = w.axis === 'x' ? mid : mid.map(([a, l]): XZ => [l, a]);
  return { name: w.name, x: pts.map((p) => p[0]), z: pts.map((p) => p[1]), w: w.two ? ts.length * 3.2 : 5, big: !!w.two, ow: !w.two };
}

/** 交差点の中心。縦横それぞれの道の、停止線と出口の間をとる */
function nodes() {
  const sum = new Map<string, { x: number[]; z: number[]; roads: Set<string> }>();
  for (const w of WAYS) for (const [n, a, b] of w.at) {
    const o = sum.get(n) ?? { x: [], z: [], roads: new Set() };
    sum.set(n, o);
    if (w.name) o.roads.add(w.name);
    if (a != null && b != null) o[w.axis].push((a + b) / 2);
  }
  const avg = (l: number[]) => l.reduce((a, v) => a + v, 0) / l.length;
  return [...sum].flatMap(([id, o]) => (o.x.length && o.z.length ? [{ id, x: avg(o.x), z: avg(o.z), roads: [...o.roads] }] : []));
}

const MAIN = ['銀座四丁目', '数寄屋橋', '三原橋'];

export function ginzaMap(data: GinzaData, loops: XZ[][]): TownMap {
  const b = data.get('baseP');
  const n = b.length / 4;
  const walls = Array.from({ length: n * 4 }, (_, i) => b[(i % 4) * n + (i >> 2)] * data.unit);
  const all = nodes();
  const lit = all.filter((o) => o.id in SIGNALS).map((o) => ({ x: o.x, z: o.z, name: SIGNALS[o.id] || o.roads.sort().reverse().join('と') + 'の角' }));
  return {
    // 街は、中央通りが縦になるように回してある
    north: 0.7087,
    roads: WAYS.map(centre),
    signals: lit,
    places: crossings(lit, 36).map((p) => ({ ...p, main: MAIN.includes(p.name) })),
    shape: loops,
    walls,
    credit: '地図：国土交通省 PLATEAU を加工、© OpenStreetMap contributors',
  };
}

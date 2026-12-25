import type { XZ } from '../world/route-data';

/** 地図に描く道。点の並びは道の中心 */
export interface MapRoad {
  name: string;
  x: ArrayLike<number>;
  z: ArrayLike<number>;
  /** 車道の幅 [m] */
  w: number;
  big: boolean;
  /** 点の並びの向きへの一方通行 */
  ow?: boolean;
}

/** 目的地に選べる所。r の中に入ったら着いたことにする */
export interface Place {
  name: string;
  x: number;
  z: number;
  r: number;
  /** 一覧の上のほうに出す、おもな場所 */
  main?: boolean;
}

/** 細かい道や建物の下絵。n × n マスの区画を並べたもの */
export interface MapSheet {
  /** 1マスの大きさ [m] */
  unit: number;
  n: number;
  tiles: XZ[];
  /** 0 草地 1 道 2 建物 3 水面 4 敷地。1バイトに2マス */
  data: ArrayLike<number>;
}

/** 地図とナビのための、街の情報 */
export interface TownMap {
  /** 北の向き。World の yaw と同じ測り方 */
  north: number;
  roads: MapRoad[];
  /** 信号のある交差点。名前がないものもある */
  signals: { x: number; z: number; name: string }[];
  places: Place[];
  rails?: XZ[][];
  /** 車道の輪郭。あれば、roads の代わりにこの形を塗る */
  shape?: XZ[][];
  /** 建物の壁の線分 [x0, z0, x1, z1, …] */
  walls?: number[];
  houses?: { x: number; z: number; hx: number; hz: number; rot: number }[];
  /** 下絵の取り寄せ。なくても地図は使える */
  sheet?: () => Promise<MapSheet>;
  credit: string;
}

/** 道ごとの、収まる四角 [x0, x1, z0, z1]。遠い道を調べずに済ませる */
const boxes = new WeakMap<MapRoad, [number, number, number, number]>();
function boxOf(road: MapRoad) {
  let b = boxes.get(road);
  if (!b) {
    b = [Infinity, -Infinity, Infinity, -Infinity];
    for (let i = 0; i < road.x.length; i++) {
      b[0] = Math.min(b[0], road.x[i]); b[1] = Math.max(b[1], road.x[i]);
      b[2] = Math.min(b[2], road.z[i]); b[3] = Math.max(b[3], road.z[i]);
    }
    boxes.set(road, b);
  }
  return b;
}

/** 道の上の、いちばん近い点と、その道 */
export function onRoad(map: TownMap, x: number, z: number, reach = Infinity, named = false) {
  let best = reach;
  let hit: { road: MapRoad; x: number; z: number; dx: number; dz: number; d: number } | null = null;
  for (const road of map.roads) {
    if (named && !road.name) continue;
    const [x0, x1, z0, z1] = boxOf(road);
    if (Math.max(x0 - x, x - x1, z0 - z, z - z1) >= best) continue;
    const { x: X, z: Z } = road;
    for (let i = 1; i < X.length; i++) {
      const [ux, uz] = [X[i] - X[i - 1], Z[i] - Z[i - 1]];
      const l2 = ux * ux + uz * uz;
      if (!l2) continue;
      const t = Math.max(0, Math.min(1, ((x - X[i - 1]) * ux + (z - Z[i - 1]) * uz) / l2));
      const [px, pz] = [X[i - 1] + ux * t, Z[i - 1] + uz * t];
      const d = Math.hypot(px - x, pz - z);
      if (d >= best) continue;
      best = d;
      const l = Math.sqrt(l2);
      hit = { road, x: px, z: pz, dx: ux / l, dz: uz / l, d };
    }
  }
  return hit;
}

/** いちばん近い、名前のある交差点 */
export function crossing(map: TownMap, x: number, z: number, reach: number) {
  let best: TownMap['signals'][0] | null = null;
  for (const s of map.signals) {
    const d = Math.hypot(s.x - x, s.z - z);
    if (s.name && d < reach) [best, reach] = [s, d];
  }
  return best;
}

/** 地図を押したところを、道の上の目的地にする */
export function pinAt(map: TownMap, x: number, z: number, reach: number): Place | null {
  const hit = onRoad(map, x, z, reach);
  if (!hit) return null;
  const c = crossing(map, hit.x, hit.z, 160);
  const name = c ? (Math.hypot(c.x - hit.x, c.z - hit.z) < 25 ? c.name : `${c.name}の近く`) : hit.road.name ? `${hit.road.name}の途中` : '地図で選んだ所';
  return { name, x: hit.x, z: hit.z, r: Math.max(12, hit.road.w * 0.75) };
}

/** 近くに固まった同じ名前の交差点を、1つの目的地にまとめる */
export function crossings(list: { x: number; z: number; name: string }[], r = 32): Place[] {
  const out: (Place & { all: XZ[] })[] = [];
  for (const s of list) {
    if (!s.name) continue;
    const p = out.find((o) => o.name === s.name && Math.hypot(o.x - s.x, o.z - s.z) < 120);
    if (!p) {
      out.push({ name: s.name, x: s.x, z: s.z, r, all: [[s.x, s.z]] });
      continue;
    }
    p.all.push([s.x, s.z]);
    p.x = p.all.reduce((a, q) => a + q[0], 0) / p.all.length;
    p.z = p.all.reduce((a, q) => a + q[1], 0) / p.all.length;
    p.r = r + Math.max(...p.all.map((q) => Math.hypot(q[0] - p.x, q[1] - p.z)));
  }
  return out.map(({ all: _, ...p }) => p);
}

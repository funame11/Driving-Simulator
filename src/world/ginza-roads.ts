import type { LaneNet, Lane } from '../traffic/lanes';
import type { SignalSystem } from '../traffic/signals';
import { leftOf } from './types';

type Pt = [number, number];
/** [道に沿った座標, 横の座標] の並び */
type Track = Pt[];

/**
 * 銀座の道。座標は中央通りが縦（z）、晴海通りが横（x）になるように回してあり、原点は銀座四丁目交差点。-z が京橋の方向、-x が日比谷の方向。
 * 一方通行の向きは OpenStreetMap、車線の位置は PLATEAU の道路標示に合わせた。
 */
export interface Way {
  name: string;
  axis: 'x' | 'z';
  /** 座標が増える向きに進むなら 1 */
  dir: 1 | -1;
  limit: number;
  /** 左の車線から順に */
  tracks: Track[];
  /** 通る交差点を、進む順に。stop: 停止線、start: 渡り終えたところ */
  at: [node: string, stop: number | null, start: number | null][];
  /** 対向車線がある */
  two?: boolean;
  /** 標示の実測データがなく、描き足す必要がある */
  paint?: boolean;
}

/** signal: 信号 / stop: 縦の道に一時停止 / left: 大通りとの、左折だけの出入り */
export type Kind = 'signal' | 'stop' | 'left';

const shift = (t: Track, ...offs: number[]): Track[] => offs.map((o) => t.map(([a, l]) => [a, l + o]));

export const WAYS: Way[] = [
  // ---- 縦の大通り ----
  {
    name: '中央通り', axis: 'z', dir: -1, limit: 50, two: true, paint: true,
    tracks: [[[400, -6.3], [62, -6.3], [34, -5.9], [30, -5.9], [-28, -7], [-60, -6.3], [-128, -5.9], [-240, -5.9], [-400, -6.1]], [[400, -3.1], [62, -3.1], [34, -2.2], [30, -2.2], [-28, -3.7], [-60, -3.1], [-400, -3.1]]],
    at: [['v6h5', 279, 252], ['v6h4', 149, 121], ['v6h3', 30, -28], ['v6h2', -104, -133], ['v6h1', -237, -266]],
  },
  {
    name: '中央通り', axis: 'z', dir: 1, limit: 50, two: true, paint: true,
    tracks: [[[-400, 3.3], [-60, 3.3], [-28, 3.8], [30, 4.1], [60, 3.3], [400, 3.3]], [[-400, 0.1], [-60, 0.1], [-28, 0.1], [30, 1.1], [60, 0.1], [400, 0.1]]],
    at: [['v6h1', -265, -237], ['v6h2', -133, -104], ['v6h3', -28.5, 30], ['v6h4', 121, 149], ['v6h5', 252, 279]],
  },
  {
    name: '外堀通り', axis: 'z', dir: -1, limit: 50, two: true,
    tracks: [
      [[372, -223.6], [282, -224.3], [250, -224.6], [180, -224.7], [150, -224.8], [28, -224.8], [-31, -225.3], [-62, -218.6], [-105, -209.5], [-133, -208.2], [-155, -211.6], [-200, -219.2], [-232, -225], [-264, -230], [-380, -251]],
      [[372, -220.4], [282, -221.3], [250, -221.4], [180, -221.6], [150, -221.9], [28, -221.9], [-31, -222.2], [-62, -215.5], [-105, -206.6], [-133, -205], [-155, -208.3], [-200, -215.7], [-232, -222], [-264, -226.8], [-380, -247.8]],
    ],
    at: [['v1h5', 283, 252], ['v1h4', 150.8, 122], ['v1h3', 27.8, -33], ['v1h2', -102.5, -134], ['v1h1', -230, -266]],
  },
  {
    name: '外堀通り', axis: 'z', dir: 1, limit: 50, two: true,
    tracks: [
      [[-380, -238], [-268, -214.3], [-236, -209.6], [-210, -204.6], [-200, -202.6], [-155, -195.6], [-133, -193.4], [-104, -193.5], [-62, -200.9], [-36, -208], [26, -212.7], [120, -212.7], [150, -212.6], [251, -212.5], [282, -213], [372, -212.8]],
      [[-380, -241.2], [-268, -217.3], [-236, -212.6], [-200, -205.4], [-155, -198.7], [-133, -196.5], [-104, -196.6], [-62, -204.2], [-36, -211.2], [26, -215.6], [120, -215.6], [150, -215.6], [251, -215.5], [282, -216], [372, -215.8]],
    ],
    at: [['v1h1', -270, -236], ['v1h2', -135, -105], ['v1h3', -36, 26], ['v1h4', 119.2, 149], ['v1h5', 249.8, 281]],
  },
  {
    name: '昭和通り', axis: 'z', dir: -1, limit: 50, two: true, paint: true,
    tracks: shift([[380, 217], [265, 226], [180, 232.1], [140, 235.1], [60, 241.2], [-30, 239.3], [-66, 235.8], [-102, 232.5], [-138, 230], [-250, 223.6], [-380, 217]], 0, 3.3),
    at: [['v11h5', 284, 254], ['v11h4', 164, 133], ['v11h3', 53, -14], ['v11h2', -103, -134], ['v11h1', -238, -268]],
  },
  {
    name: '昭和通り', axis: 'z', dir: 1, limit: 50, two: true, paint: true,
    tracks: shift([[-380, 242.4], [-250, 250], [-150, 256.6], [-120, 258], [-30, 266], [60, 268], [140, 263], [220, 257.3], [265, 254.2], [380, 245.4]], 0, -3.3),
    at: [['v11h1', -269, -239], ['v11h2', -135, -103], ['v11h3', -18, 51], ['v11h4', 131, 164], ['v11h5', 254, 284]],
  },
  // ---- 晴海通り ----
  {
    name: '晴海通り', axis: 'x', dir: 1, limit: 50, two: true,
    tracks: [
      [[-400, -5], [-330, -9], [-245, -12.7], [-200, -13.4], [-155, -13.3], [-126, -12.9], [-60, -10.5], [-26, -9.6], [20, -7.8], [60, -6.2], [90, -4.6], [115, -3.5], [150, -0.6], [174, 1.5], [190, 2.2], [219, 5], [283, 13.4], [400, 26]],
      [[-400, -1.5], [-330, -5.5], [-245, -9.2], [-200, -10], [-155, -9.9], [-126, -9.6], [-60, -7.4], [-26, -6.5], [20, -4.4], [60, -2.6], [90, -1.6], [115, 0], [150, 3.1], [174, 4.8], [190, 5.3], [219, 7.9], [283, 16.6], [400, 29.2]],
      [[-400, 2], [-330, -2], [-245, -5.8], [-200, -6.7], [-155, -6.5], [-126, -6.3], [-60, -4.4], [-26, -3.4], [20, -1.2], [60, 0.5], [90, 1.4], [115, 3.1], [150, 6.5], [174, 8], [190, 8.5], [219, 10.9], [283, 19.7], [400, 32.4]],
    ],
    at: [['v1h3', -245.5, -194], ['v3h3', -155.8, -126], ['v4h3', -101, -82], ['v5h3', -60, -42], ['v6h3', -26.2, 21], ['v8h3', 117, 138], ['v10h3', 186, 206], ['v11h3', 219, 283]],
  },
  {
    name: '晴海通り', axis: 'x', dir: -1, limit: 50, two: true,
    tracks: [
      [[400, 44.5], [286, 31.3], [222, 25.4], [190, 22.8], [150, 17], [115, 13.7], [60, 12.9], [24, 12], [-23, 10.2], [-60, 8.7], [-124, 7], [-190, 6.2], [-241, 7], [-330, 10], [-400, 17]],
      [[400, 41.3], [286, 28.1], [222, 22.2], [190, 19.6], [150, 13.9], [115, 10.7], [60, 9.8], [24, 9], [-23, 7], [-60, 5.6], [-124, 4], [-190, 3.2], [-241, 3.8], [-330, 6.5], [-400, 13.5]],
      [[400, 38.1], [286, 25], [222, 19], [190, 16.3], [150, 10.9], [115, 7.4], [60, 6.3], [24, 5.9], [-23, 3.9], [-60, 2.5], [-124, 0.9], [-190, 0.1], [-241, 0.6], [-330, 3], [-400, 10]],
    ],
    at: [['v11h3', 286, 222], ['v10h3', 204, 184], ['v8h3', 137, 116], ['v7h3', 76, 55], ['v6h3', 24.8, -22.5], ['v5h3', -43, -62], ['v4h3', -83, -102], ['v3h3', -123, -153], ['v1h3', -191, -242]],
  },
  // ---- 横の通り（すべて一方通行） ----
  {
    name: 'マロニエ通り', axis: 'x', dir: -1, limit: 30, paint: true, tracks: [[[400, -254.6], [235, -253.5], [180, -252.4], [0, -251.2], [-200, -251]]],
    at: [['v11h1', 268, 214], ['v10h1', 189, 171], ['v9h1', 144, 129], ['v8h1', 118.5, 104], ['v7h1', 66, 49], ['v6h1', 15, -18], ['v5h1', -42, -60], ['v4h1', -83, -101], ['v3h1', -130, -148], ['v1h1', -199, null]],
  },
  {
    name: '松屋通り', axis: 'x', dir: 1, limit: 30, paint: true, tracks: [[[-186, -119.6], [-110, -119], [0, -118.3], [100, -118], [200, -120], [270, -118], [400, -115]]],
    at: [['v1h2', null, -183], ['v3h2', -148, -129], ['v4h2', -101, -82], ['v5h2', -60, -42], ['v6h2', -18, 14.5], ['v7h2', 57, 75], ['v8h2', 118, 136], ['v9h2', 146, 164], ['v10h2', 182, 200], ['v11h2', 214, 274]],
  },
  {
    name: 'みゆき通り', axis: 'x', dir: 1, limit: 30, paint: true, tracks: [[[-340, 177.5], [-327, 169], [-314, 160], [-301, 151.5], [-288, 143.4], [-275, 136.6], [-240, 135.2], [-110, 135.6], [0, 135.5], [100, 136], [150, 138.5], [200, 143], [240, 147.5], [300, 154], [390, 165]]],
    at: [['v1h4', -238, -200], ['v2h4', -191, -172], ['v3h4', -148, -129], ['v4h4', -102, -82], ['v5h4', -61, -42], ['v6h4', -18, 14.5], ['v7h4', 50, 69], ['v8h4', 104, 122], ['v9h4', 134, 152], ['v10h4', 173, 191], ['v11h4', 217, 281]],
  },
  {
    name: '交詢社通り', axis: 'x', dir: -1, limit: 30, paint: true, tracks: [[[390, 285.5], [340, 281], [300, 277.5], [255, 273.4], [225, 270.8], [160, 267], [0, 265.6], [-230, 265.3], [-325, 265.5]]],
    at: [['v11h5', 271, 210], ['v10h5', 179, 161], ['v9h5', 138, 120.5], ['v8h5', 110, 92], ['v7h5', 62, 45], ['v6h5', 15, -18], ['v5h5', -43, -61], ['v4h5', -84, -102], ['v3h5', -130, -148], ['v2h5', -173, -191.5], ['v1h5', -199.5, -236]],
  },
  // ---- 縦の通り（すべて一方通行） ----
  { name: '数寄屋通り', axis: 'z', dir: 1, limit: 30, paint: true, tracks: [[[143, -182.3], [256, -182.6]]], at: [['v2h4', null, 145], ['v2h5', 256, null]] },
  { name: '並木通り', axis: 'z', dir: -1, limit: 30, paint: true, tracks: [[[266, -138.2], [0, -138.4], [-250, -139.2]]], at: [['v3h5', null, 256], ['v3h4', 145, 126], ['v3h3', 18, -23], ['v3h2', -110, -128], ['v3h1', -242, null]] },
  { name: '西五番街通り', axis: 'z', dir: 1, limit: 30, paint: true, tracks: [[[-250, -91.7], [0, -91.7]]], at: [['v4h1', null, -242], ['v4h2', -128, -109], ['v4h3', -23.5, null]] },
  { name: '西五番街通り', axis: 'z', dir: 1, limit: 30, paint: true, tracks: [[[0, -91.9], [266, -92.4]]], at: [['v4h3', null, 20], ['v4h4', 126, 145], ['v4h5', 256, null]] },
  { name: 'すずらん通り', axis: 'z', dir: -1, limit: 30, paint: true, tracks: [[[266, -51.9], [0, -51.8]]], at: [['v5h5', null, 256], ['v5h4', 145, 126], ['v5h3', 20, null]] },
  { name: 'ガス灯通り', axis: 'z', dir: -1, limit: 30, paint: true, tracks: [[[0, -51], [-250, -51.4]]], at: [['v5h3', null, -21], ['v5h2', -109, -128], ['v5h1', -242, null]] },
  { name: 'あづま通り', axis: 'z', dir: -1, limit: 30, paint: true, tracks: [[[258, 53], [200, 56], [135, 59.5], [60, 63.2], [24, 65.6]]], at: [['v7h5', null, 256], ['v7h4', 146, 126], ['v7h3', 25.5, null]] },
  { name: 'あづま通り', axis: 'z', dir: -1, limit: 30, paint: true, tracks: [[[-125, 65.8], [-245, 57.6]]], at: [['v7h2', null, -128], ['v7h1', -243, null]] },
  { name: '三原通り', axis: 'z', dir: 1, limit: 30, paint: true, tracks: [[[-245, 111.7], [-128, 126], [-30, 128.4], [-14, 127.5]]], at: [['v8h1', null, -243], ['v8h2', -128, -109], ['v8h3', -16, null]] },
  { name: '三原通り', axis: 'z', dir: 1, limit: 30, paint: true, tracks: [[[30, 126], [60, 122.6], [126, 113.8], [260, 101.5]]], at: [['v8h3', null, 34], ['v8h4', 126, 146], ['v8h5', 257, null]] },
  { name: '', axis: 'z', dir: -1, limit: 30, paint: true, tracks: [[[-126, 155], [-246, 136.4]]], at: [['v9h2', null, -129], ['v9h1', -243, null]] },
  { name: '', axis: 'z', dir: -1, limit: 30, paint: true, tracks: [[[260, 129.3], [146, 143.2]]], at: [['v9h5', null, 257], ['v9h4', 148.5, null]] },
  { name: '木挽町通り', axis: 'z', dir: 1, limit: 30, paint: true, tracks: [[[-245, 181.6], [-129, 192], [-100, 194.8], [-30, 196], [-8, 195.8]]], at: [['v10h1', null, -243], ['v10h2', -130, -110], ['v10h3', -9.5, null]] },
  { name: '木挽町通り', axis: 'z', dir: 1, limit: 30, paint: true, tracks: [[[38, 193.4], [60, 190.6], [135, 181.7], [194, 174.2], [260, 167.2]]], at: [['v10h3', null, 42], ['v10h4', 131, 153], ['v10h5', 258, null]] },
];

/** 信号のある交差点と、信号機に付いている名前（OpenStreetMap にあるもの） */
export const SIGNALS: Record<string, string> = {
  v1h1: '銀座西二丁目', v1h2: '銀座西三丁目', v1h3: '数寄屋橋', v1h4: '銀座西五丁目', v1h5: '銀座西六丁目', v3h3: '並木通り口', v6h1: '', v6h2: '', v6h3: '銀座四丁目', v6h4: '', v6h5: '',
  v8h4: '', v9h4: '木挽橋', v11h1: '銀座東二丁目', v11h2: '銀座東三丁目', v11h3: '三原橋', v11h4: '銀座東五丁目', v11h5: '',
};

export const kindOf = (node: string): Kind => (node in SIGNALS ? 'signal' : node.endsWith('h3') ? 'left' : 'stop');

export function lateral(t: Track, a: number) {
  const s = t[0][0] < t[t.length - 1][0] ? 1 : -1;
  let i = 1;
  while (i < t.length - 1 && (t[i][0] - a) * s < 0) i++;
  const [a0, l0] = t[i - 1];
  const [a1, l1] = t[i];
  return l0 + ((l1 - l0) * (a - a0)) / (a1 - a0);
}

/** 道に沿った座標から、地図の座標と進行方向を求める */
export function onWay(w: Way, track: Track, a: number) {
  const l = lateral(track, a);
  const k = (lateral(track, a + 1) - lateral(track, a - 1)) / 2;
  const n = Math.hypot(1, k) * w.dir;
  return w.axis === 'x' ? { x: a, z: l, dx: 1 / n, dz: k / n } : { x: l, z: a, dx: k / n, dz: 1 / n };
}

/** 交差点への進入路 */
export interface Entry {
  way: Way;
  node: string;
  stop: number;
  /** 信号の番号（なければ -1） */
  group: number;
  turns: Set<number>[];
  lanes: Lane[];
}

/** 道の定義から車線網を作る */
export function buildLanes(net: LaneNet, signals: SignalSystem): Entry[] {
  const ids = new Map<string, number>();
  const sig = new Map<string, number>();
  for (const w of WAYS) for (const [n] of w.at) if (!ids.has(n)) ids.set(n, ids.size);
  for (const n of ids.keys()) if (n in SIGNALS) sig.set(n, signals.addJunction((sig.size * 7.3) % 45));

  const entries: Entry[] = [];
  const exits: { way: Way; node: string; lanes: Lane[] }[] = [];
  for (const w of WAYS) {
    let from = w.tracks[0][0][0];
    let node: string | null = null;
    const cut = (to: number, o: Parameters<LaneNet['add']>[2]) => w.tracks.map((t) => {
      const mid = t.filter(([a]) => (a - from) * w.dir > 0.5 && (to - a) * w.dir > 0.5);
      const pts = [[from, lateral(t, from)], ...mid, [to, lateral(t, to)]] as Pt[];
      return net.add(w.axis === 'x' ? pts : pts.map(([a, l]): Pt => [l, a]), w.limit / 3.6, o);
    });
    for (const [n, stop, start] of w.at) {
      if (stop != null) {
        const kind = kindOf(n);
        const group = kind === 'signal' ? sig.get(n)! * 2 + (w.axis === 'x' ? 1 : 0) : -1;
        const give = (kind === 'stop' && w.axis === 'z') || (kind === 'left' && !w.two);
        const lanes = cut(stop, { signal: group, stop: give, rank: give ? 1 : 3 });
        if (node) exits.push({ way: w, node, lanes });
        entries.push({ way: w, node: n, stop, group, turns: [], lanes });
      }
      if (start != null) {
        from = start;
        node = n;
      }
    }
    const [n, , start] = w.at[w.at.length - 1];
    if (start != null) exits.push({ way: w, node: n, lanes: cut(w.tracks[0][w.tracks[0].length - 1][0], {}) });
  }

  const head = (w: Way): Pt => (w.axis === 'x' ? [w.dir, 0] : [0, w.dir]);
  for (const e of entries) {
    const [dx, dz] = head(e.way);
    const [lx, lz] = leftOf(dx, dz);
    const out = new Map<number, Lane[]>();
    for (const o of exits) {
      if (o.node !== e.node) continue;
      const [ox, oz] = head(o.way);
      const side = ox * lx + oz * lz;
      if (!side && ox * dx + oz * dz < 0) continue; // 来た道には戻らない
      out.set(-side, o.lanes);
    }
    const n = e.lanes.length;
    const kind = kindOf(e.node);
    e.lanes.forEach((lane, i) => {
      let allow = n === 1 ? [-1, 0, 1] : i === 0 ? [-1, 0] : i === n - 1 ? [0, 1] : [0];
      if (kind === 'left') allow = allow.filter((t) => (e.way.two ? t < 1 : t < 0));
      allow = allow.filter((t) => out.has(t));
      if (!allow.length) allow = [...out.keys()];
      e.turns[i] = new Set(allow);
      for (const t of allow) {
        const to = out.get(t)!;
        const j = t === 0 ? Math.min(i, to.length - 1) : t < 0 ? 0 : to.length - 1;
        net.connect(lane, to[j], ids.get(e.node)!, Math.min(lane.limit, 13.9), lane.rank, t as -1 | 0 | 1);
      }
    });
  }
  net.finalize();
  return entries;
}

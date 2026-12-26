import { box, circle, type Collider } from '../physics/ground';
import type { P3 } from './builder';
import { FRONT, shopfronts } from './buildings';
import { FONT, type Kit } from './kit';
import { getQuality } from './materials';
import type { Over, TileData, XZ } from './route-data';

/**
 * 綾瀬駅と、川の手通りをまたぐ橋。場所は航空写真と地図、形は現地の写真を手本にして、手で作ったもの。
 * この範囲には、地図から自動で作る道・建物・高架を置かない（tools/route/landmark.py と同じ場所にする）
 */
const X0 = -1516;
const X1 = -1127;
/** 5 本の線路。北から、緩行線の下り・折り返し・上り、快速線の下り・上り */
const XS = [-1530, -1500, -1470, -1440, -1410, -1380, -1350, -1320, -1290, -1260, -1230, -1200, -1170, -1140, -1110];
const TRACK = [
  [11985.2, 11977.3, 11969.5, 11964.4, 11960, 11956, 11952, 11948.2, 11944.4, 11940.5, 11937, 11933.7, 11929.8, 11926.1, 11922.4],
  [11989.1, 11983.8, 11978.6, 11974.3, 11970.1, 11965.9, 11961.6, 11957.3, 11953.1, 11948.9, 11944.9, 11941.6, 11938.4, 11935.2, 11932.2],
  [11993.3, 11990.1, 11987.6, 11984, 11980.1, 11976.1, 11972.1, 11968.2, 11964.4, 11960.5, 11956.6, 11952.8, 11948.9, 11944.6, 11940.6],
  [12000.5, 11996.7, 11992.7, 11988.8, 11985, 11981.2, 11977.4, 11973.7, 11969.9, 11965.8, 11961.7, 11957.5, 11953.6, 11949.7, 11945.7],
  [12004.5, 12000.5, 11996.6, 11993, 11989.1, 11984.9, 11981.2, 11977.5, 11973.9, 11969.6, 11965.2, 11961, 11957.3, 11953.5, 11949.8],
];
const lerp = (ys: number[], x: number) => {
  const u = Math.max(0, Math.min(XS.length - 1.001, (x - XS[0]) / 30));
  const i = Math.floor(u);
  return ys[i] + (ys[i + 1] - ys[i]) * (u - i);
};
const north = (x: number) => lerp(TRACK[0], x);
const south = (x: number) => lerp(TRACK[4], x);
/** 北のひさしの先。東口では、横断歩道のすぐ手前まで出る */
const eave = (x: number) => north(x) - 4 - 2 * Math.max(0, Math.min(1, (-1240 - x) / 110));

/** 駅の下をくぐる綾瀬川通りの、西と東のふち */
const underW = (z: number) => -1469 + ((z - 11950) / 55) * 7;
const underE = (z: number) => -1424.5 + ((z - 11950) / 55) * 7;

const CREAM = 0xfffaec;
const GREEN = 0x1f8a62;
const MINT = 0x9cc9bd;
const TILE = 0xf0d3c4;
const EAST = -1245;
const WEST = -1498;

type Inside = (x: number, z: number) => boolean;

/** 2点の間の、縦の面。x の小さい側が左に見える北向き（side = -1）か、南向き（side = 1） */
function wall(k: Kit, m: Parameters<Kit['b']['poly']>[0], a: XZ, c: XZ, lo: number, hi: number, side: 1 | -1, color: number, uvs?: [number, number][], cast = false) {
  const [p, q] = side > 0 ? [a, c] : [c, a];
  k.b.poly(m, [[p[0], lo, p[1]], [q[0], lo, q[1]], [q[0], hi, q[1]], [p[0], hi, p[1]]], { color, cast, uvs: uvs ?? [[0, 0], [Math.abs(q[0] - p[0]) / 4, 0], [Math.abs(q[0] - p[0]) / 4, (hi - lo) / 4], [0, (hi - lo) / 4]] });
}

/** 横の面。za が北、zb が南 */
function slab(k: Kit, m: Parameters<Kit['b']['poly']>[0], xa: number, xb: number, za: [number, number], zb: [number, number], y: [number, number], color: number, down = false, cast = false) {
  const p: P3[] = [[xa, y[1], zb[0]], [xb, y[1], zb[1]], [xb, y[0], za[1]], [xa, y[0], za[0]]];
  k.b.poly(m, down ? p.reverse() : p, { color, cast });
}

function pinkTile(k: Kit) {
  return k.m.painted('ayase-tile', 256, 256, (g, pass) => {
    if (pass === 'light') return;
    g.fillStyle = pass === 'surface' ? 'rgb(0,80,0)' : '#cbb9b2';
    g.fillRect(0, 0, 256, 256);
    if (pass === 'surface') return;
    for (let i = 0; i < 8; i++) for (let j = 0; j < 8; j++) {
      const v = 236 + ((i * 37 + j * 61) % 18);
      g.fillStyle = `rgb(${v},${v},${v})`;
      g.fillRect(i * 32 + 1, j * 32 + 1, 30, 30);
    }
  });
}

/** 電車の横の絵。1枚で1両 */
function trainSide(k: Kit) {
  return k.m.sign('ayase-train', 512, 80, (g, w, h) => {
    g.fillStyle = '#c3c8ca'; g.fillRect(0, 0, w, h);
    g.fillStyle = '#aab0b3'; g.fillRect(0, h - 14, w, 14);
    g.fillStyle = '#2f9a6b'; g.fillRect(0, 9, w, 5); g.fillRect(0, h - 33, w, 6);
    for (let i = 0; i < 4; i++) {
      const x = 62 + i * 129;
      g.fillStyle = '#1d2529';
      if (i < 3) g.fillRect(x + 28, 20, 74, 25);
      g.fillStyle = '#b4babc'; g.fillRect(x - 17, 14, 34, h - 22);
      g.fillStyle = '#20282c'; g.fillRect(x - 13, 19, 11, 27); g.fillRect(x + 2, 19, 11, 27);
      g.fillStyle = '#7d8487'; g.fillRect(x - 0.7, 14, 1.4, h - 22);
    }
    g.fillStyle = '#1d2529'; g.fillRect(8, 20, 30, 25); g.fillRect(w - 38, 20, 30, 25);
  });
}

/** 「綾瀬駅」の案内板。路線の印は使わず、色だけで表す */
function stationSign(k: Kit) {
  return k.m.sign('ayase-name', 1024, 160, (g, w, h) => {
    g.fillStyle = '#f4f5f2'; g.fillRect(0, 0, w, h);
    g.fillStyle = '#1b86b8'; g.fillRect(0, 0, 215, h);
    g.fillStyle = '#23905c'; g.fillRect(w - 215, 0, 215, h);
    g.textAlign = 'center'; g.textBaseline = 'middle';
    g.fillStyle = '#fff'; g.font = `700 46px ${FONT}`; g.fillText('地下鉄線', 107, h / 2); g.fillText('常磐線', w - 107, h / 2);
    g.strokeStyle = '#23905c'; g.lineWidth = 13; g.beginPath(); g.arc(300, h / 2, 50, 0, 7); g.stroke();
    g.fillStyle = '#222'; g.font = `800 42px ${FONT}`; g.fillText('C19', 300, h / 2 + 3);
    g.font = `800 78px ${FONT}`; g.fillText('綾瀬駅', w / 2 + 40, 58);
    g.font = `600 38px ${FONT}`; g.fillText('Ayase Sta.', w / 2 + 40, 126);
  });
}

function sign(k: Kit, m: ReturnType<typeof stationSign>, x: number, y: number, z: number, w: number, h: number) {
  // 北を向いた板
  k.b.box(k.m.metal, x, y - 0.06, z + 0.12, w + 0.12, h + 0.12, 0.2, { color: 0x585d5e, bottom: true });
  k.b.poly(m, [[x + w / 2, y, z], [x - w / 2, y, z], [x - w / 2, y + h, z], [x + w / 2, y + h, z]], { uvs: [[0, 0], [1, 0], [1, 1], [0, 1]] });
}

/** 高架の床の高さ。となりの線路の高架と、なめらかにつなぐ */
function deckHeight(over: { o: Over }[], ground: number) {
  const near = (x: number) => {
    const h: number[] = [];
    for (const { o } of over) if (o.k === 'r') o.x.forEach((v, i) => { if (Math.abs(v - x) < 14 && o.z[i] > north(x) - 9 && o.z[i] < south(x) + 9) h.push(o.h[i]); });
    return h.length ? h.reduce((a, b) => a + b) / h.length : ground + 9;
  };
  const [a, b] = [near(X0), near(X1)];
  return (x: number) => a + (b - a) * ((x - X0) / (X1 - X0));
}

export function* ayase(k: Kit, t: TileData, over: { o: Over }[], colliders: Collider[], inside: Inside, nearLane: (x: number, z: number, r: number) => boolean) {
  yield* riverRoad(k, t, over, colliders, inside, nearLane);
  if (t.x0 > X1 || t.x0 + t.size < X0 || t.z0 > 12010 || t.z0 + t.size < 11915) return;
  const { b, m } = k;
  const low = getQuality() === 'low';
  const G = (x: number, z: number) => k.h(x, z);
  const D = deckHeight(over, k.h(-1340, 11950));
  const S = 6;
  const tile = pinkTile(k);
  const shop = shopfronts(k);
  const NAMES: [string, string, string][] = [['ベーカリー', '#23356b', '#ffffff'], ['そば・うどん', '#6b2a20', '#f6ecd8'], ['書店', '#1f6a4a', '#ffffff'], ['お惣菜', '#c23c2c', '#ffffff'], ['くすり', '#f3f3ee', '#c22f2f'], ['喫茶', '#3a2c24', '#ecd9ae'], ['花', '#e9efe4', '#2f7a4a'], ['クリーニング', '#1f5fa8', '#ffffff'], ['お弁当', '#c9962e', '#3a1f14']];
  const east = (x: number) => Math.abs(x - EAST) < 12.6;
  const west = (x: number) => Math.abs(x - WEST) < 9.6;

  // ---- 高架の床と、わきの壁 ----
  for (let i = 0; X0 + i * S < X1; i++) {
    const [a, c] = [X0 + i * S, Math.min(X1, X0 + (i + 1) * S)];
    const mid = (a + c) / 2;
    if (!inside(mid, north(mid) + 12)) continue;
    const y: [number, number] = [D(a), D(c)];
    const dy = y[0];
    const [na, nc, sa, sc] = [north(a) - 2.6, north(c) - 2.6, south(a) + 3, south(c) + 3];
    const belly = dy - 1.5;
    slab(k, m.concrete, a, c, [na, nc], [sa, sc], [dy, dy], 0x7d7265, false, true);
    slab(k, m.concrete, a, c, [na, nc], [sa, sc], [belly, belly], 0x9c9a92, true);
    const beam = (north(mid) + south(mid)) / 2;
    if (i % 2 === 0) b.box(m.concrete, mid, belly - 0.8, beam, 0.9, 0.8, south(mid) - north(mid) + 4.6, { color: 0x94928b, bottom: true, cast: false });
    // クリーム色の壁と、上の緑の線
    for (const [side, za, zc] of [[-1, na, nc], [1, sa, sc]] as const) {
      const o = side * 0.03;
      const foot = side < 0 ? Math.min(belly, G(mid, na - 1) + 5.8) : belly;
      wall(k, m.wall, [a, za], [c, zc], foot, dy + 1.35, side, CREAM, undefined, true);
      wall(k, m.metal, [a, za + o], [c, zc + o], dy + 0.42, dy + 0.78, side, GREEN);
      wall(k, m.concrete, [a, za + o * 2], [c, zc + o * 2], dy + 1.2, dy + 1.38, side, 0xcfcabc);
      wall(k, m.wall, [a, za - side * 0.3], [c, zc - side * 0.3], dy, dy + 1.38, side > 0 ? -1 : 1, 0xb9b5a8);
      slab(k, m.concrete, a, c, side < 0 ? [za, zc] : [za - 0.3, zc - 0.3], side < 0 ? [za + 0.3, zc + 0.3] : [za, zc], [dy + 1.38, dy + 1.38], 0xcfcabc);
    }
    yield;
  }

  // ---- 1階：店と、裏の壁、歩道 ----
  let n = 0;
  const L = 8;
  for (let x = X0; x < X1 - 1; x += L, n++) {
    const c = Math.min(X1, x + L);
    const mid = (x + c) / 2;
    const zn = eave(mid) + 3.7;
    if (inside(mid, zn)) {
      const over_ = c > underW(zn) - 0.5 && x < underE(zn) + 0.5;
      const [ea, ec] = [eave(x), eave(c)];
      const g = Math.max(G(x + 0.5, eave(x) + 3), G(c - 0.5, eave(c) + 3));
      // 店の前の舗装
      if (!over_) slab(k, m.slabs, x, c, [ea + 0.25, ec + 0.25], [ea + 3.7, ec + 3.7], [g + 0.03, g + 0.03], 0xd6cdbb);
      // ひさし。白い帯の下に、うす緑のガラスが並ぶ
      if (x >= -1476 && c <= X1 && !east(mid)) {
        const e = G(mid, eave(mid) + 1) + 4.7;
        wall(k, m.metal, [x, ea], [c, ec], e + 0.55, e + 1.15, -1, 0xecebe4, undefined, true);
        wall(k, m.metal, [x, ea + 0.05], [c, ec + 0.05], e, e + 0.55, -1, MINT);
        slab(k, m.metal, x, c, [ea, ec], [north(x) - 2.6, north(c) - 2.6], [e + 1.15, e + 1.2], 0xd8d6cc, false, true);
        slab(k, m.concrete, x, c, [ea, ec], [ea + 3.8, ec + 3.8], [e, e], 0xd2cbb8, true);
        if (!low) for (let u = x + 1; u < c; u += 2) b.box(m.metal, u, e, eave(u) + 0.02, 0.05, 0.55, 0.04, { color: 0xe4e4dd, cast: false });
        if (n % 2 === 0 && !east(x) && !nearLane(x, ea + 0.7, 0.8) && t.kindAt(x, ea + 0.7) !== 1) {
          b.pole(m.metal, x, g - 0.1, ea + 0.7, 0.1, 4.9, n % 4 ? 0xd9b9ae : 0x6fb3a0, 0.1, 10);
          colliders.push(circle(x, ea + 0.7, 0.13, 'ひさしの柱'));
        }
      }
      if (!over_ && !east(mid) && !west(mid)) {
        const [za, zc] = [ea + 3.7, ec + 3.7];
        const top = x >= -1476 ? g + 4.7 : D(mid) - 1.4;
        wall(k, m.wall, [x, za], [c, zc], g - 0.4, top, -1, n % 3 ? 0xdcd3c2 : 0xc9b4a2);
        const at = (v: number) => za + ((zc - za) * (v - x)) / (c - x);
        const [p, q] = [x + 0.7, c - 0.7];
        const kind = [3, 1, 0, 2][n % 4];
        const uv = FRONT(kind, q - p, () => (n * 0.37) % 1);
        wall(k, shop, [p, at(p) - 0.05], [q, at(q) - 0.05], g + 0.1, g + 2.9, -1, 0xffffff, [[uv[0], uv[1]], [uv[2], uv[1]], [uv[2], uv[3]], [uv[0], uv[3]]]);
        const [name, bg, fg] = NAMES[n % NAMES.length];
        const yaw = Math.PI + Math.atan2(-(zc - za), c - x);
        b.box(m.metal, mid, g + 3.05, at(mid) - 0.14, q - p, 0.95, 0.24, { rot: yaw, color: parseInt(bg.slice(1), 16), bottom: true });
        k.plate(name, bg, fg, mid, g + 3.1, at(mid) - 0.29, yaw, Math.min(q - p - 0.6, 5.4), 0.85);
        for (const u of [x + 0.35, c - 0.35]) b.box(tile, u, g - 0.2, at(u) - 0.12, 0.62, top - g + 0.2, 0.3, { rot: yaw, color: TILE, wallUv: 0.62, cast: false });
        colliders.push(box(mid, (za + zc) / 2 + 1, (c - x) / 2, 1, yaw, '駅の建物'));
      }
    }
    const zs = south(mid) + 2.4;
    if (inside(mid, zs)) {
      const over_ = c > underW(zs) - 0.5 && x < underE(zs) + 0.5;
      if (!over_) {
        const [za, zc] = [south(x) + 2.4, south(c) + 2.4];
        const g = Math.max(G(x, za + 0.8), G(c, zc + 0.8));
        wall(k, m.wall, [x, za], [c, zc], g - 0.5, D(mid) - 1.4, 1, n % 2 ? 0xd6cfc0 : 0xc8c3b6);
        const at = (v: number) => za + ((zc - za) * (v - x)) / (c - x);
        const [p, q] = [x + 1, c - 1];
        const uv = FRONT(n % 3 === 0 ? 2 : 0, q - p, () => (n * 0.53) % 1);
        if (n % 3 === 2) wall(k, m.metal, [p, at(p) + 0.05], [q, at(q) + 0.05], g + 0.05, g + 2.7, 1, 0xa9b0ae);
        else wall(k, shop, [p, at(p) + 0.05], [q, at(q) + 0.05], g + 0.1, g + 2.8, 1, 0xffffff, [[uv[0], uv[1]], [uv[2], uv[1]], [uv[2], uv[3]], [uv[0], uv[3]]]);
        const yaw = Math.atan2(-(zc - za), c - x);
        b.box(m.concrete, x, g - 0.3, za + 0.1, 0.9, D(mid) - 1.4 - g + 0.3, 0.5, { rot: yaw, color: 0xb3afa4, cast: false });
        b.box(m.metal, mid, g + 3, (za + zc) / 2 + 0.55, q - p, 0.14, 1.1, { rot: yaw, color: [0x4c6f8f, 0x8a4338, 0x4f7a5c][n % 3], bottom: true });
        colliders.push(box(mid, (za + zc) / 2 - 1, (c - x) / 2, 1, yaw, '駅の建物'));
      }
    }
    if (n % 3 === 2) yield;
  }

  // ---- 綾瀬川通りのガード下：両わきの壁と、間の柱 ----
  for (const [f, side] of [[underW, 1], [underE, -1]] as const) for (let z = 11960; z < 11996; z += 6) {
    const [x, x2] = [f(z), f(z + 6)];
    const [lo, hi] = [north((x + x2) / 2) - 0.3, south((x + x2) / 2) + 2.4];
    const [z0, z1] = [Math.max(z, lo), Math.min(z + 6, hi)];
    if (z1 - z0 < 0.2 || !inside(x, (z0 + z1) / 2)) continue;
    const g = G(x + side, z);
    const q: P3[] = [[f(z1), g - 0.4, z1], [f(z0), g - 0.4, z0], [f(z0), D(x) - 1.5, z0], [f(z1), D(x) - 1.5, z1]];
    b.poly(m.concrete, side > 0 ? q : q.reverse(), { color: 0xc4beb0 });
    b.box(m.metal, (f(z0) + f(z1)) / 2 + side * 0.05, g + 3.1, (z0 + z1) / 2, 0.12, 0.5, z1 - z0, { color: 0x3f8f72, cast: false });
    colliders.push(box((x + x2) / 2 - side * 0.5, (z0 + z1) / 2, 0.5, (z1 - z0) / 2 + 0.3, 0, '駅の建物'));
  }
  for (const z of [11967, 11977, 11987]) for (let x = underW(z) + 6; x < underE(z) - 4; x += 1.5) {
    if (!inside(x, z) || t.kindAt(x, z) === 1 || nearLane(x, z, 2.4) || [-1.2, 1.2].some((d) => t.kindAt(x + d, z) === 1)) continue;
    const g = G(x, z);
    b.box(m.concrete, x, g - 0.4, z, 1.3, D(x) - 1.5 - g + 0.4, 1.3, { color: 0xb9b4a8 });
    b.box(tile, x, g - 0.1, z, 1.36, 2.4, 1.36, { color: TILE, wallUv: 0.62, cast: false });
    colliders.push(box(x, z, 0.68, 0.68, 0, '高架の柱'));
    x += 13;
  }
  yield;

  if (inside(EAST, north(EAST))) { yield* eastGate(k, t, D(EAST), stationSign(k), tile, colliders); }
  if (inside(WEST, north(WEST))) { westGate(k, t, D(WEST), stationSign(k), tile, colliders); yield; }
  yield* platforms(k, D, inside, low);
  yield* catenary(k, D, inside, low);
}

/** 口の中：床・天井・奥の壁・改札・売店 */
function hall(k: Kit, xc: number, half: number, zf: number, depth: number, y: number, top: number, tile: ReturnType<typeof pinkTile>) {
  const { b, m } = k;
  const [a, c, z1] = [xc - half, xc + half, zf + depth];
  slab(k, m.slabs, a, c, [zf, zf], [z1, z1], [y, y], 0xc9c2b4);
  // 昼でも明かりのついている口の中は、日かげより明るい
  slab(k, m.glow, a, c, [zf - 1, zf - 1], [z1, z1], [top, top], 0x7f7b70, true);
  wall(k, m.glow, [a, z1], [c, z1], y, top, -1, 0x6d6459);
  b.poly(m.wall, [[a, y, z1], [a, y, zf], [a, top, zf], [a, top, z1]], { color: 0xb8aa9c });
  b.poly(m.wall, [[c, y, zf], [c, y, z1], [c, top, z1], [c, top, zf]], { color: 0xb8aa9c });
  // 天井の明かり
  for (let z = zf + 1; z < z1; z += 2.6) for (const s of [-0.5, 0.5]) b.box(m.glow, xc + s * half, top - 0.1, z, half * 0.8, 0.06, 0.16, { color: 0xf4f6ee, bottom: true, cast: false });
  // 改札と、上の案内板、券売機
  for (let u = a + 2.4; u < c - 6; u += 1.05) b.box(m.metal, u, y, z1 - 5, 0.3, 1.05, 1.9, { color: 0xc3c9ca, cast: false });
  b.box(m.metal, xc - half * 0.2, top - 1.15, z1 - 5.6, half * 1.1, 0.6, 0.14, { color: 0x26313a, bottom: true, cast: false });
  b.box(m.glow, c - 3, y + 0.8, z1 - 0.2, 4.6, 1.3, 0.1, { color: 0x86a8b4, cast: false });
  b.box(m.glow, xc - half * 0.25, y + 1.3, z1 - 0.15, 5.5, 1.5, 0.08, { color: 0xc9c5a0, cast: false });
  void tile;
}

function* eastGate(k: Kit, t: TileData, deck: number, name: ReturnType<typeof stationSign>, tile: ReturnType<typeof pinkTile>, colliders: Collider[]) {
  const { b, m } = k;
  const half = 12.4;
  const z0 = eave(EAST);
  const zf = z0 + 4.4;
  const g = Math.max(k.h(EAST - 8, z0 + 1), k.h(EAST + 8, z0 + 1));
  const [floor, top] = [g + 1.2, g + 4.7];
  hall(k, EAST, half, zf, 17, floor, top, tile);
  // 8 段の石の階段。北へ下りる
  for (let i = 0; i < 8; i++) {
    const y = floor - 0.15 * (i + 1);
    const z = zf - 0.3 * i;
    wall(k, m.concrete, [EAST - half, z], [EAST + half, z], y, y + 0.15, -1, 0x8c867e);
    slab(k, m.concrete, EAST - half, EAST + half, [z - 0.3, z - 0.3], [z, z], [y, y], 0xaaa39a);
  }
  // 黄色い点字ブロック
  k.b.box(m.concrete, EAST, g + 0.03, z0 + 1.35, half * 2 + 6, 0.02, 0.4, { color: 0xe0a82a, cast: false });
  for (const u of [-8, 0, 8]) k.b.box(m.concrete, EAST + u, g + 0.03, z0 + 0.8, 0.4, 0.02, 0.8, { color: 0xe0a82a, cast: false });
  // うす桃色のタイルの柱と、手すり
  for (const u of [-half - 0.2, 3.4, half + 0.2]) {
    b.box(tile, EAST + u, g - 0.2, zf - 1.2, 1.5, top - g + 0.2, 1.5, { color: TILE, wallUv: 0.62 });
    colliders.push(box(EAST + u, zf - 1.2, 0.75, 0.75, 0, '駅の柱'));
  }
  for (const u of [-8, -1, 5, 11]) {
    b.beam(m.metal, [EAST + u, g + 0.9, zf - 2.5], [EAST + u, floor + 0.9, zf + 0.2], 0.05, 0xb9bdbd);
    b.beam(m.metal, [EAST + u, g, zf - 2.5], [EAST + u, g + 0.9, zf - 2.5], 0.05, 0xb9bdbd);
    b.beam(m.metal, [EAST + u, floor, zf + 0.2], [EAST + u, floor + 0.9, zf + 0.2], 0.05, 0xb9bdbd);
  }
  // 売店
  b.box(m.metal, EAST + 8.4, floor, zf + 2.4, 5, 2.5, 2.2, { color: 0x2c62a4, cast: false });
  const uv = FRONT(0, 4.4, () => 0.4);
  wall(k, shopfronts(k), [EAST + 6.2, zf + 1.27], [EAST + 10.6, zf + 1.27], floor + 0.2, floor + 2.1, -1, 0xffffff, [[uv[0], uv[1]], [uv[2], uv[1]], [uv[2], uv[3]], [uv[0], uv[3]]]);
  sign(k, name, EAST - 2.4, top - 1.1, zf - 2.2, 7, 1.09);
  k.plate('出入口', '#f4f5f2', '#23905c', EAST + 6.8, top - 1.3, zf - 1.4, Math.PI, 1.7, 0.7);
  colliders.push(box(EAST, zf - 0.6, half, 1.6, 0, '駅の階段'));
  yield;

  // ---- 入口の上の、大きな弓形の飾り ----
  const N = 20;
  const front = z0 - 0.35;
  const back = north(EAST) - 2.5;
  const lower = (u: number) => g + 4.75 + 2.05 * Math.sqrt(Math.max(0, 1 - (u / 9.4) ** 2));
  const upper = (u: number) => g + 5.95 + 2.75 * Math.sqrt(Math.max(0, 1 - (u / 11.6) ** 2));
  const text = k.m.sign('ayase-arch', 1024, 128, (c, w, h) => {
    c.fillStyle = '#dfe8ec'; c.fillRect(0, 0, w, h);
    c.fillStyle = '#7d2036'; c.textAlign = 'center'; c.textBaseline = 'middle';
    c.font = '900 118px Rockwell,"Roboto Slab","DejaVu Serif",Georgia,serif';
    c.fillText('SUN AYASE', w / 2, h / 2 + 8, w - 30);
  });
  for (let i = 0; i < N; i++) {
    const [u0, u1] = [-11.6 + (23.2 * i) / N, -11.6 + (23.2 * (i + 1)) / N];
    const [x0, x1] = [EAST + u0, EAST + u1];
    const L = [Math.max(g + 4.75, lower(u0)), Math.max(g + 4.75, lower(u1))];
    const U = [upper(u0), upper(u1)];
    const face = (z: number, lo: number[], hi: number[], color: number, mat = m.metal, uvs?: [number, number][]) => b.poly(mat, [[x1, lo[1], z], [x0, lo[0], z], [x0, hi[0], z], [x1, hi[1], z]], { color, uvs });
    face(front, L, U, 0xefece2);
    b.poly(m.metal, [[x0, U[0], back], [x0, U[0], front], [x1, U[1], front], [x1, U[1], back]].reverse() as P3[], { color: 0xe3dfd3, cast: true });
    b.poly(m.metal, [[x0, L[0], front], [x1, L[1], front], [x1, L[1], back], [x0, L[0], back]], { color: 0xd8cdb0 });
    // 弓形の中の帯。両わきは骨組みの見えるガラス、中ほどに文字
    const w = (q: number) => Math.min(0.42, (U[q] - L[q]) * 0.22);
    const lo = [L[0] + w(0), L[1] + w(1)];
    const hi = [U[0] - w(0) * 1.3, U[1] - w(1) * 1.3];
    if (Math.abs(u0 + u1) / 2 < 5.9) {
      const f = (u: number) => 0.5 - u / 11.6;
      face(front - 0.05, lo, hi, 0xffffff, text as typeof m.metal, [[f(u1), 0], [f(u0), 0], [f(u0), 1], [f(u1), 1]]);
    } else {
      face(front - 0.04, lo, hi, 0x8fb7b4);
      b.beam(m.metal, [x0, i % 2 ? lo[0] : hi[0], front - 0.07], [x1, i % 2 ? hi[1] : lo[1], front - 0.07], 0.05, 0xf2f1ea, false);
    }
    // 弓形の下から、奥の天井までをふさぐ
    face(back + 0.02, [g + 4.7, g + 4.7], L, 0xd2c7ab);
  }
  // 青い飾りと、だいだい色の日、時計
  const [cx, cy, cz] = [EAST, g + 5.55, front + 0.5];
  const disc = (r: (a: number) => number, z: number, color: number, n: number, sy = 1) => {
    const p: P3[] = [];
    for (let i = 0; i < n; i++) { const a = (-i / n) * Math.PI * 2; p.push([cx - Math.cos(a) * r(a), cy + Math.sin(a) * r(a) * sy, z]); }
    for (let i = 0; i < n; i++) b.poly(m.metal, [[cx, cy, z], p[(i + 1) % n], p[i]], { color, normal: [0, 0, -1] });
  };
  b.box(m.metal, cx, cy - 0.7, cz + 0.12, 3.2, 1.5, 0.2, { color: 0xe6e2d6, bottom: true });
  disc((a) => 1 + 0.32 * Math.abs(Math.cos(a)), cz - 0.02, 0x2c5fae, 20, 0.78);
  disc((a) => (Math.round((a / (Math.PI * 2)) * -24) % 2 ? 0.5 : 0.72), cz - 0.05, 0xd8502c, 24);
  disc(() => 0.44, cz - 0.08, 0xf5f5f0, 20);
  b.beam(m.solid, [cx, cy, cz - 0.1], [cx - 0.2, cy + 0.12, cz - 0.1], 0.04, 0x1c1c1c, false);
  b.beam(m.solid, [cx, cy, cz - 0.1], [cx + 0.05, cy + 0.36, cz - 0.1], 0.03, 0x1c1c1c, false);
  yield;

  // ---- 高架の上の駅舎。緑のひさしと、横に続く窓 ----
  for (const [a, c, h] of [[-1257, -1238, 4.2], [-1280, -1264, 7.4]] as const) {
    const x = (a + c) / 2;
    const [w, z] = [c - a, north(x) + 3.4];
    const rot = Math.atan2(-(north(c) - north(a)), w);
    b.box(m.wall, x, deck, z, w, h, 6.4, { rot, color: 0xe5e0d2 });
    b.box(m.metal, x, deck + h, z, w + 1.1, 0.42, 7.6, { rot, color: GREEN, bottom: true });
    for (let y = 1.9; y + 1.6 < h + 0.1; y += 3.3) {
      const [cs, sn] = [Math.cos(rot), Math.sin(rot)];
      for (let u = -w / 2 + 1.4; u < w / 2 - 0.6; u += 1.9) {
        const o = -3.24;
        b.box(m.glass, x + u * cs + o * sn, deck + y, z - u * sn + o * cs, 1.7, 1.45, 0.08, { rot, color: 0xffffff, cast: false });
      }
    }
  }
  void t;
  yield;
}

function westGate(k: Kit, t: TileData, deck: number, name: ReturnType<typeof stationSign>, tile: ReturnType<typeof pinkTile>, colliders: Collider[]) {
  const { b, m } = k;
  const half = 9.4;
  const [a, c] = [WEST - half, WEST + half];
  // 線路はななめに通るので、入口は北へ張り出した角ばった庇にする
  const z0 = Math.min(eave(a), eave(c)) + 2.2;
  const zf = z0 + 3;
  const g = Math.max(k.h(WEST - 6, z0), k.h(WEST + 6, z0));
  const [floor, top] = [g + 0.45, Math.min(g + 4.6, deck - 2.4)];
  hall(k, WEST, half, zf, 14, floor, top, tile);
  for (let i = 0; i < 3; i++) {
    const y = floor - 0.15 * (i + 1);
    const z = zf - 0.34 * i;
    wall(k, m.concrete, [a, z], [c, z], y, y + 0.15, -1, 0x8c867e);
    slab(k, m.concrete, a, c, [z - 0.34, z - 0.34], [z, z], [y, y], 0xaaa39a);
  }
  slab(k, m.slabs, a, c, [z0 - 1.5, z0 - 1.5], [zf - 0.6, zf - 0.6], [g + 0.02, g + 0.02], 0xb0a598);
  b.box(m.concrete, WEST, g + 0.03, z0 - 0.6, half * 2, 0.02, 0.4, { color: 0xe0a82a, cast: false });
  // 縦のひだの入った白い帯
  b.box(m.metal, WEST, top, z0 + 1.6, half * 2 + 0.6, 1.55, 3.2, { color: 0xe4e3dc, bottom: true });
  for (let u = a; u < c; u += 0.42) b.box(m.metal, u, top + 0.04, z0 - 0.03, 0.16, 1.47, 0.08, { color: 0xcfcec6, cast: false });
  sign(k, name, WEST - 1.5, top + 0.18, z0 - 0.32, 6.4, 1);
  for (const u of [-half, 0, half]) {
    b.box(tile, WEST + u, g - 0.2, z0 + 1.2, 1.4, top - g + 0.2, 1.4, { color: TILE, wallUv: 0.62 });
    colliders.push(box(WEST + u, z0 + 1.2, 0.7, 0.7, 0, '駅の柱'));
  }
  colliders.push(box(WEST, zf + 0.6, half, 1.4, 0, '駅の階段'));
  void t;
}

/** 2本のホームと屋根、止まっている電車 */
function* platforms(k: Kit, D: (x: number) => number, inside: Inside, low: boolean) {
  const { b, m } = k;
  const z = (i: number, x: number) => lerp(TRACK[i], x);
  for (const [i, xa, xb, thin] of [[0, -1471, -1255, 0], [1, -1470, -1234, -1155]] as const) {
    const end = thin || xb;
    for (let x = xa; x < end; x += 12) {
      const c = Math.min(end, x + 12);
      const mid = (x + c) / 2;
      if (!inside(mid, z(i, mid) + 5)) continue;
      const y = D(mid);
      const [n0, n1, s0, s1] = [z(i, x) + 1.6, z(i, c) + 1.6, z(i + 1, x) - 1.6, z(i + 1, c) - 1.6];
      slab(k, m.concrete, x, c, [n0, n1], [s0, s1], [y + 1.1, y + 1.1], 0xa7a49b);
      wall(k, m.concrete, [x, n0], [c, n1], y, y + 1.1, -1, 0x8f8c84);
      wall(k, m.concrete, [x, s0], [c, s1], y, y + 1.1, 1, 0x8f8c84);
      // 屋根。広いところは線路の上まで、東の細いところはホームの上だけ
      const wide = x < xb;
      const [ra, rb] = wide ? [-3, 1.2] : [0.6, -0.6];
      const [na, nc, sa, sc] = [n0 + ra, n1 + ra, s0 + rb, s1 + rb];
      const top = y + 4.7;
      slab(k, m.metal, x, c, [na, nc], [(na + sa) / 2, (nc + sc) / 2], [top + 0.35, top], 0xe4e2da, false, true);
      slab(k, m.metal, x, c, [(na + sa) / 2, (nc + sc) / 2], [sa, sc], [top, top + 0.35], 0xe4e2da, false, true);
      slab(k, m.metal, x, c, [na, nc], [sa, sc], [top - 0.12, top - 0.12], 0x7e8583, true);
      wall(k, m.metal, [x, na], [c, nc], top - 0.12, top + 0.4, -1, 0x59635f);
      wall(k, m.metal, [x, sa], [c, sc], top - 0.12, top + 0.4, 1, 0x59635f);
      const zc = (z(i, mid) + z(i + 1, mid)) / 2;
      b.box(m.metal, mid, y + 1.1, zc, 0.28, 3.5, 0.28, { color: 0x8b9693 });
      b.beam(m.metal, [mid, top - 0.45, na + 0.3], [mid, top - 0.45, sa - 0.3], 0.22, 0x6f7a77);
    }
    yield;
  }
  // 北のはしの線路に、10 両の電車
  const side = trainSide(k);
  for (let i = 0; i < 10; i++) {
    const [a, c] = [-1452 + i * 20, -1452 + i * 20 + 19.5];
    const mid = (a + c) / 2;
    if (!inside(mid, north(mid))) continue;
    const y = D(mid) + 0.95;
    const [za, zc] = [north(a), north(c)];
    for (const s of [-1, 1] as const) wall(k, side as typeof m.metal, [a, za + s * 1.4], [c, zc + s * 1.4], y, y + 2.75, s, 0xffffff, [[0, 0], [1, 0], [1, 1], [0, 1]]);
    slab(k, m.metal, a, c, [za - 1.4, zc - 1.4], [za + 1.4, zc + 1.4], [y + 2.75, y + 2.75], 0xa4aaab, false, true);
    for (const [x, zz, s] of [[a, za, -1], [c, zc, 1]] as const) {
      const q: P3[] = [[x, y, zz + 1.4], [x, y, zz - 1.4], [x, y + 2.75, zz - 1.4], [x, y + 2.75, zz + 1.4]];
      b.poly(m.metal, s > 0 ? q : q.reverse(), { color: (i === 0 && s < 0) || (i === 9 && s > 0) ? 0x3a4448 : 0x8f9698 });
    }
    b.box(m.metal, mid, y - 0.75, (za + zc) / 2, 16, 0.7, 2.2, { rot: Math.atan2(za - zc, c - a), color: 0x3b3e40, cast: false });
    if (!low) b.box(m.metal, mid, y + 2.75, (za + zc) / 2, 3.4, 0.35, 1.7, { rot: Math.atan2(za - zc, c - a), color: 0x8f9596 });
  }
  yield;
}

/** 鉄骨の架線柱と、電線 */
function* catenary(k: Kit, D: (x: number) => number, inside: Inside, low: boolean) {
  const { b, m } = k;
  const at = [-1498, -1462, -1420, -1376, -1331, -1287, -1231, -1190, -1148];
  const C = 0x7f8a86;
  for (let i = 0; i < at.length; i++) {
    const x = at[i];
    const [za, zb] = [north(x) - 2.2, south(x) + 2.6];
    if (inside(x, (za + zb) / 2)) {
      const y = D(x);
      const H = 8.6;
      for (const z of [za, zb]) {
        const w = 0.32;
        for (const s of [-w, w]) b.beam(m.metal, [x + s, y - 1.2, z], [x + s, y + H, z], 0.1, C);
        for (let v = 0; v < H; v += low ? 1.6 : 0.8) b.beam(m.metal, [x - w, y + v, z], [x + w, y + v + 0.8, z], 0.05, C, false);
      }
      for (const e of [H - 1.2, H - 0.3]) b.beam(m.metal, [x, y + e, za], [x, y + e, zb], 0.1, C);
      const n = low ? 14 : 28;
      for (let j = 0; j < n; j++) {
        const [p, q] = [za + ((zb - za) * j) / n, za + ((zb - za) * (j + 1)) / n];
        b.beam(m.metal, [x, y + H - (j % 2 ? 0.3 : 1.2), p], [x, y + H - (j % 2 ? 1.2 : 0.3), q], 0.055, C, false);
      }
      for (const tr of TRACK) b.beam(m.metal, [x, y + H - 1.2, lerp(tr, x)], [x, y + 6, lerp(tr, x)], 0.06, C, false);
    }
    if (i + 1 < at.length) {
      const x2 = at[i + 1];
      if (inside((x + x2) / 2, north((x + x2) / 2) + 12)) {
        for (const tr of TRACK) for (const h of low ? [6] : [5.9, 6.9]) b.beam(m.solid, [x, D(x) + h, lerp(tr, x)], [x2, D(x2) + h, lerp(tr, x2)], 0.035, 0x35393a, false);
        for (const [f, o] of [[north, -2.2], [south, 2.6]] as const) for (const h of [8.6, 9.2]) b.beam(m.solid, [x, D(x) + h, f(x) + o], [x2, D(x2) + h, f(x2) + o], 0.035, 0x35393a, false);
      }
    }
    yield;
  }
}

/** 川の手通りをまたぐ、水色の歩道橋と緑の鉄橋 */
function* riverRoad(k: Kit, t: TileData, over: { o: Over }[], colliders: Collider[], inside: Inside, nearLane: (x: number, z: number, r: number) => boolean) {
  if (t.x0 > -940 || t.x0 + t.size < -1040 || t.z0 > 11915 || t.z0 + t.size < 11840) return;
  const { b, m } = k;
  const BLUE = 0x8dbbd6;
  const RAIL = 0xa9cde0;
  const g = k.h(-981, 11886);
  const top = g + 6;
  /** 橋の1区間。両わきに桁と手すりが付く */
  const span = (p: P3, q: P3, w: number, steps = false) => {
    if (!inside((p[0] + q[0]) / 2, (p[2] + q[2]) / 2)) return;
    const l = Math.hypot(q[0] - p[0], q[2] - p[2]);
    const [nx, nz] = [(q[2] - p[2]) / l, -(q[0] - p[0]) / l];
    const at = (e: P3, s: number, y: number): P3 => [e[0] + nx * s, e[1] + y, e[2] + nz * s];
    const h = w / 2;
    const deep = steps ? 0.4 : 0.85;
    b.poly(m.concrete, [at(p, h, 0), at(p, -h, 0), at(q, -h, 0), at(q, h, 0)], { color: 0x8a9894, cast: true });
    b.poly(m.metal, [at(p, -h, -deep), at(p, h, -deep), at(q, h, -deep), at(q, -h, -deep)], { color: 0x6f95ab });
    if (steps) {
      const n = Math.max(2, Math.round(Math.abs(p[1] - q[1]) / 0.32));
      const [yaw, up] = [Math.atan2(-(q[2] - p[2]), q[0] - p[0]), Math.sign(p[1] - q[1])];
      for (let i = 0; i < n; i++) {
        const f = (i + 0.5) / n;
        b.box(m.concrete, p[0] + (q[0] - p[0]) * f, p[1] + (q[1] - p[1]) * f - 0.1, p[2] + (q[2] - p[2]) * f, l / n, 0.2, w - 0.1, { rot: yaw, color: i % 2 ? 0x8d9591 : 0x7b8480, cast: false });
      }
      void up;
    }
    for (const s of [1, -1]) {
      const quad = (o: number, lo: number, hi: number, c: number) => {
        const r: P3[] = [at(p, s * o, hi), at(q, s * o, hi), at(q, s * o, lo), at(p, s * o, lo)];
        b.poly(m.metal, s > 0 ? r : [...r].reverse(), { color: c, cast: hi > 0.5 });
        const i: P3[] = [at(q, s * (o - 0.05), hi), at(p, s * (o - 0.05), hi), at(p, s * (o - 0.05), Math.max(lo, 0)), at(q, s * (o - 0.05), Math.max(lo, 0))];
        b.poly(m.metal, s > 0 ? i : i.reverse(), { color: c });
      };
      quad(h, -deep, 0.12, BLUE);
      quad(h, 0.3, 0.98, RAIL);
      b.beam(m.metal, at(p, s * h, 1.2), at(q, s * h, 1.2), 0.09, BLUE);
      const n = Math.max(1, Math.round(l / 1.8));
      for (let i = 0; i <= n; i++) {
        const e: P3 = [p[0] + ((q[0] - p[0]) * i) / n, p[1] + ((q[1] - p[1]) * i) / n, p[2] + ((q[2] - p[2]) * i) / n];
        b.beam(m.metal, at(e, s * (h + 0.02), 0), at(e, s * (h + 0.02), 1.2), 0.07, BLUE, false);
      }
    }
  };
  const up = (x: number, z: number, y = top): P3 => [x, y, z];
  const [nw, se, ne, sw, mid] = [[-989, 11881], [-973, 11893], [-970, 11875], [-993, 11897], [-981.5, 11886.5]] as XZ[];
  for (const e of [nw, se, ne, sw]) {
    span(up(mid[0], mid[1]), up(e[0], e[1]), e === nw || e === se ? 2.4 : 3);
    // 角の柱。車の通り道と車道をよけて、歩道の上に立てる
    let best: XZ | null = null;
    for (let r = 0; r < 5 && !best; r += 0.5) for (let a = 0; a < 12; a++) {
      const [x, z] = [e[0] + Math.cos(a / 1.91) * r, e[1] + Math.sin(a / 1.91) * r];
      if (!nearLane(x, z, 1.6) && t.kindAt(x, z) !== 1) { best = [x, z]; break; }
    }
    if (!best || !inside(best[0], best[1])) continue;
    const y = k.h(best[0], best[1]);
    b.box(m.metal, best[0], y - 0.3, best[1], 0.62, top - y - 0.3, 0.62, { color: BLUE });
    b.beam(m.metal, [best[0], top - 0.9, best[1]], [e[0], top - 0.9, e[1]], 0.5, BLUE);
    colliders.push(box(best[0], best[1], 0.34, 0.34, 0, '歩道橋の柱'));
  }
  yield;
  // 四すみから、道に沿って下りる階段
  const foot = (x: number, z: number, tx: number, tz: number) => {
    const y = k.h(tx, tz);
    const [px, pz] = [x + (tx - x) * 0.48, z + (tz - z) * 0.48];
    const [qx, qz] = [x + (tx - x) * 0.58, z + (tz - z) * 0.58];
    const h = (top + y) / 2;
    span(up(x, z), [px, h, pz], 2.1, true);
    span([px, h, pz], [qx, h, qz], 2.1);
    span([qx, h, qz], [tx, y + 0.1, tz], 2.1, true);
    const l = Math.hypot(tx - x, tz - z);
    // 下りきる手前は低くて、車がぶつかる
    const [mx, mz] = [(qx + tx) / 2, (qz + tz) / 2];
    if (inside(mx, mz)) colliders.push(box(mx, mz, 1.1, l * 0.21, Math.atan2(tx - x, tz - z), '歩道橋の階段'));
  };
  foot(nw[0], nw[1], -989.6, 11864);
  foot(ne[0], ne[1], -973.4, 11858);
  foot(se[0], se[1], -972.6, 11910);
  foot(sw[0], sw[1], -988.6, 11913);
  yield;

  // ---- 緑の鉄橋。いちばん北の線路の、道をまたぐところ ----
  for (const { o } of over) {
    if (o.k !== 'r') continue;
    for (let i = 0; i + 1 < o.x.length; i++) {
      const [x, z] = [(o.x[i] + o.x[i + 1]) / 2, (o.z[i] + o.z[i + 1]) / 2];
      if (x < -996 || x > -964 || z < 11896 || z > 11910 || !inside(x, z)) continue;
      const l = Math.hypot(o.x[i + 1] - o.x[i], o.z[i + 1] - o.z[i]);
      const [nx, nz] = [(o.z[i + 1] - o.z[i]) / l, -(o.x[i + 1] - o.x[i]) / l];
      for (const s of [1, -1]) {
        const d = o.w / 2 + 0.12;
        const at = (j: number, e: number, y: number): P3 => [o.x[j] + nx * s * e, o.h[j] + y, o.z[j] + nz * s * e];
        const q: P3[] = [at(i, d, 1.5), at(i + 1, d, 1.5), at(i + 1, d, -1.5), at(i, d, -1.5)];
        b.poly(m.metal, s > 0 ? q : [...q].reverse(), { color: 0x2f7d5a, cast: true });
        const r: P3[] = [at(i, d - 0.3, 1.5), at(i + 1, d - 0.3, 1.5), at(i + 1, d + 0.12, 1.5), at(i, d + 0.12, 1.5)];
        b.poly(m.metal, s > 0 ? r : [...r].reverse(), { color: 0x3a8e68 });
        for (const y of [1.44, -1.5]) b.beam(m.metal, at(i, d + 0.08, y), at(i + 1, d + 0.08, y), 0.16, 0x3a8e68, false);
        for (let v = 0; v < 4; v++) {
          const f = (v + 0.5) / 4;
          const c: P3 = [o.x[i] + (o.x[i + 1] - o.x[i]) * f + nx * s * (d + 0.06), o.h[i], o.z[i] + (o.z[i + 1] - o.z[i]) * f + nz * s * (d + 0.06)];
          b.beam(m.metal, [c[0], c[1] - 1.45, c[2]], [c[0], c[1] + 1.45, c[2]], 0.09, 0x2a6f50, false);
        }
      }
    }
  }
  yield;
}

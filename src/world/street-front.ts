import type { P3 } from './builder';
import { dim, pick, type Face } from './buildings';
import type { Kit } from './kit';
import { crown } from './route-front';
import { blade, fascia, hex, tint, type TileSigns, type Tenant } from './route-signs';
import { ROOM, type PropName } from './street-art';
import { grime, prop, propUv, rail, skinBox, skinQuad, wing, type Skin } from './street-build';
import { SKIN } from './street-skin';

type R = () => number;
/** 建物の名前として、壁の上に出す施設 */
const HALL = new Set([20, 21, 22, 25, 30]);

/** 業種ごとの店先。glass 全面ガラス、low 腰までの壁とガラス、wa 和風の引き戸 */
interface Trade {
  room: number;
  /** 枠。0 銀 1 茶 2 黒 3 木 */
  metal: number;
  /** 1階を引っ込める深さ [m] */
  dig: number;
  type: 'glass' | 'low' | 'wa';
  awning: number;
  /** 店の前に置く物 */
  out: PropName[];
  flags?: PropName[];
  glass?: PropName[];
}
const POST: PropName[] = ['poster0', 'poster1', 'poster2', 'poster4'];
const TRADES: Record<number, Trade> = {
  1: { room: ROOM.conv, metal: 0, dig: 0.3, type: 'glass', awning: 0, out: ['bins', 'bins', 'ashtray'], glass: POST },
  2: { room: ROOM.super, metal: 0, dig: 0.6, type: 'glass', awning: 0.3, out: ['bike0', 'rack', 'bike1', 'crates'], glass: POST },
  3: { room: ROOM.drug, metal: 0, dig: 0.4, type: 'glass', awning: 0.2, out: ['rack', 'rack', 'bike0'], flags: ['flag1', 'flag5'], glass: POST },
  4: { room: ROOM.diner, metal: 1, dig: 0.9, type: 'low', awning: 0.4, out: ['menu0', 'menu2', 'plant1'], flags: ['flag2', 'flag0'], glass: ['menu1'] },
  5: { room: ROOM.fast, metal: 1, dig: 0.4, type: 'low', awning: 0.1, out: ['menu2'], flags: ['flag0', 'flag5'], glass: POST },
  6: { room: ROOM.cafe, metal: 3, dig: 0.8, type: 'low', awning: 0.65, out: ['menu3', 'plant0', 'plant1'] },
  7: { room: ROOM.izakaya, metal: 3, dig: 0.9, type: 'wa', awning: 0.1, out: ['crates', 'menu1', 'plant1'], flags: ['flag3'] },
  8: { room: ROOM.bank, metal: 0, dig: 0.6, type: 'glass', awning: 0, out: ['plant1'] },
  10: { room: ROOM.clinic, metal: 0, dig: 0.9, type: 'glass', awning: 0, out: ['plant0', 'ashtray'] },
  12: { room: ROOM.phone, metal: 0, dig: 0.2, type: 'glass', awning: 0, out: ['plant1'], flags: ['flag5', 'flag1'], glass: POST },
  14: { room: ROOM.retail, metal: 1, dig: 0.5, type: 'glass', awning: 0.4, out: ['rack', 'menu4', 'rack'], glass: ['poster1', 'poster4'] },
  16: { room: ROOM.salon, metal: 2, dig: 0.6, type: 'low', awning: 0.15, out: ['menu3', 'plant0', 'ashtray'] },
  17: { room: ROOM.bakery, metal: 3, dig: 0.5, type: 'low', awning: 0.85, out: ['menu3', 'plant0'] },
  19: { room: ROOM.phone, metal: 0, dig: 0.3, type: 'glass', awning: 0, out: ['menu4'], flags: ['flag4', 'flag5'], glass: POST },
  23: { room: ROOM.office, metal: 2, dig: 0.4, type: 'glass', awning: 0, out: ['bike0', 'ashtray'], flags: ['flag4'], glass: ['poster0', 'poster3'] },
  24: { room: ROOM.fast, metal: 2, dig: 0.5, type: 'glass', awning: 0, out: ['menu4', 'ashtray'], glass: POST },
  26: { room: ROOM.florist, metal: 1, dig: 0.7, type: 'glass', awning: 0.8, out: ['plant0', 'plant0', 'plant1', 'plant0'] },
  27: { room: ROOM.office, metal: 0, dig: 0.3, type: 'glass', awning: 0, out: ['menu4', 'ashtray'], flags: ['flag4'], glass: ['list0', 'list1'] },
  28: { room: ROOM.school, metal: 0, dig: 0.4, type: 'glass', awning: 0, out: ['bike0', 'bike1', 'bike0'], glass: ['poster2', 'poster5', 'poster0'] },
  40: { room: ROOM.retail, metal: 1, dig: 0.6, type: 'low', awning: 0.4, out: ['menu4', 'plant1', 'plant0'], glass: ['poster5'] },
};
const LIKE: Record<number, number> = { 9: 8, 11: 10, 13: 12, 15: 14, 18: 14 };
const tradeOf = (kind: number) => TRADES[LIKE[kind] ?? kind] ?? TRADES[40];

export interface FrontOptions {
  /** 壁の仕上げと色 */
  fin: Skin;
  color: number;
  /** 看板を前へ出す量 */
  lead?: number;
  blades?: boolean;
  /** 引っ込められる深さ。壁に穴をあけていない面は 0 */
  dig?: number;
  /** 店の前の空き [m] */
  room?: number;
  plain?: boolean;
}

/** 通りに向いた1階。店の業種に合わせて、奥まった入口・ガラスの中・日よけ・置き看板まで作る */
export function storefront(k: Kit, sheet: TileSigns, f: Face, w: number, h: number, top: number, list: Tenant[], r: R, o: FrontOptions) {
  if (w < 2.4) {
    if (o.dig !== 0) skinQuad(k, f, 0, 0, w, h, 0, o.fin, o.color, true);
    return;
  }
  const own = list.filter((q) => !HALL.has(q.kind));
  const shown = own.length ? Math.max(1, Math.min(own.length, Math.floor((w - 0.5) / 3))) : 0;
  const n = shown || Math.max(1, Math.round(w / 4.8));
  const cell = (w - 0.3) / n;
  const band = Math.min(0.95, Math.max(0.35, own.length ? h - 2.35 : 0.42));
  const y = h - band;
  const deep = o.dig ?? 1.2;
  const digs = Array.from({ length: n }, (_, i) => Math.min(deep, own.length ? tradeOf(own[i].kind).dig * (0.8 + r() * 0.5) : 0.2 + r() * 0.8));
  // 看板の裏の壁と、店の間の柱
  if (deep) skinQuad(k, f, 0, y, w, band, 0, o.fin, o.color, true, 0);
  const trim = r() < 0.5 ? dim(o.color, 0.86) : pick(r, [0x8f8c86, 0x5a5652, 0xb9b5ac]);
  for (let i = 0; i <= n; i++) {
    const d = Math.max(digs[i - 1] ?? 0, digs[i] ?? 0) + 0.02;
    skinBox(k, f, (i / n - 0.5) * (w - 0.3), 0, 0.3, y + 0.02, d + 0.05, -d, o.fin, i && i < n ? trim : o.color, false);
  }
  for (let i = 0; i < n; i++) {
    const u = ((i + 0.5) / n - 0.5) * (w - 0.3);
    bay(k, f, u, cell - 0.3, y, digs[i], own[i] ?? null, r, o, list.length > 0);
  }
  if (own.length) {
    fascia(k, sheet, f, own, w - 0.3, y, band, 0.26 + (o.lead ?? 0));
    if ((o.blades ?? true) && top > h + 1.6) {
      const e = r() < 0.5 ? -1 : 1;
      const rest = own.slice(shown);
      blade(k, sheet, f, rest.length ? [...rest, own[0]] : [own[0]], e * (w / 2 - 0.35), h + 0.15, Math.min(top - 0.3, h + 11));
    }
  } else if (r() < 0.6) f.box(k.m.metal, 0, y, w - 0.4, 0.14, 0.7, 0x9a9d9b, o.lead ?? 0);
  const hall = list.find((q) => HALL.has(q.kind));
  if (hall) crown(sheet, f, w, top, hall);
}

/** 店1軒ぶん。w は柱の内側の幅、y は看板の下の高さ、d は奥まりの深さ */
function bay(k: Kit, f: Face, u: number, w: number, y: number, d: number, q: Tenant | null, r: R, o: FrontOptions, busy: boolean) {
  const { shop } = k.m.street();
  const fine = !o.plain;
  const back = -d + 0.03;
  const [l, e] = [u - w / 2, u + w / 2];
  // 奥まったところの天井と床
  if (d > 0.08) {
    k.b.poly(k.m.solid, [f.at(l, y, -d), f.at(e, y, -d), f.at(e, y, 0), f.at(l, y, 0)], { color: 0xc9c6bd });
    k.b.poly(k.m.solid, [f.at(l, 0.1, 0.04), f.at(e, 0.1, 0.04), f.at(e, 0.1, -d), f.at(l, 0.1, -d)], { color: 0x9c9890 });
  }
  f.quad(k.m.solid, u, 0, w, 0.1, 0.045, [0, 0, 1, 1], 0x85827b);
  const seed = Math.min(0.98, r());
  const code = (room: number, metal: number) => room + metal * 16 + seed;
  if (!q) return vacant(k, f, u, w, y, d, r, o, busy, code);
  const t = tradeOf(q.kind);
  const [bg, , line] = tint(q);
  const accent = hex(bg === '#fff' || bg[1] === 'f' ? line : bg);
  const gh = Math.min(2.65, y - 0.12);
  // ガラスの上の壁
  if (y - gh - 0.1 > 0.03) f.quad(k.m.solid, u, gh + 0.1, w, y - gh - 0.1, back, [0, 0, 1, 1], t.metal === 2 ? 0x2c2b2a : t.metal === 3 ? 0x5a3d28 : 0xb9b8b2);
  const m = Math.max(1, Math.round(w / 3));
  const bw = w / m;
  const door = (r() * m) | 0;
  const base = t.type === 'wa' ? SKIN.wood : pick(r, [SKIN.brick, SKIN.wood, SKIN.mosaic, SKIN.panel]);
  const skirt = t.type === 'wa' ? 0x5a3a24 : base === SKIN.wood ? 0x7a5436 : base === SKIN.brick ? 0x9a5c44 : dim(accent, 0.8);
  for (let i = 0; i < m; i++) {
    const c = l + (i + 0.5) * bw;
    if (i) f.box(k.m.metal, l + i * bw, 0.1, 0.1, gh, 0.1, t.metal === 3 ? 0x4a2e1a : t.metal ? 0x2b2725 : 0xb9bcbc, back, false);
    if (i === door || t.type === 'glass') {
      if (t.type === 'wa') {
        // 引き戸と、その両わきの板壁
        const dw = Math.min(1.8, bw - 0.2);
        skinQuad(k, f, c, 0.1, bw, gh, back - 0.02, SKIN.wood, 0x5a3a24);
        prop(k, f, 'lattice', c, 0.1, dw, 2.05, back + 0.02);
      } else f.pane(shop, c, 0.1, bw - 0.1, gh, back, code(t.room, t.metal));
    } else {
      const v = t.type === 'wa' ? 1 : 0.62;
      skinBox(k, f, c, 0.1, bw - 0.1, v, 0.08, back, base, skirt);
      f.pane(shop, c, 0.1 + v, bw - 0.1, gh - v, back, code(t.room, t.metal));
      if (t.type === 'wa') prop(k, f, 'bars', c, 0.1 + v, bw - 0.1, gh - v, back + 0.07, 0x6a4326);
    }
    if (t.glass && fine) for (let j = 0; j < 2; j++) if (r() < 0.5) {
      const g = pick(r, t.glass);
      const big = g.startsWith('list');
      prop(k, f, g, c + (j - 0.5) * bw * 0.46 + (r() - 0.5) * 0.3, big ? 0.75 : 0.4 + r() * 0.4, big ? bw * 0.4 : 0.42, big ? 1.1 : 0.56, back + 0.015, 0xd9d9d4);
    }
  }
  const dc = l + (door + 0.5) * bw;
  // のれんと、ちょうちん
  if (t.type === 'wa' || (q.kind === 4 && r() < 0.6)) {
    prop(k, f, pick(r, ['noren0', 'noren1', 'noren2', 'noren3'] as const), dc, 1.62, Math.min(1.9, bw - 0.1), 0.62, back + 0.16);
    for (const s of w > 3 ? [-1, 1] : [1]) lantern(k, f, u + s * (w / 2 - 0.2), Math.min(1.75, y - 0.85), 0.32, q.kind === 7 && r() < 0.75 ? 'lamp0' : 'lamp1');
  }
  if (q.kind === 16 && r() < 0.6) for (const s of [1]) wing(k, f, 'pole', u + s * (w / 2 + 0.05), 1.1, 0.28, 0.8, 0.3);
  if (r() < t.awning) awning(k, f, u, w - 0.1, y - 0.03, 0.95 + r() * 0.35, r);
  if (!fine) return;
  // 店の前の物。通りをふさがないよう、壁ぎわに寄せる
  const room = o.room ?? 0.6;
  if (room < 0.5) return;
  const spots = Math.max(1, Math.floor(w / 2.1));
  const used = new Set<PropName>();
  for (let i = 0; i < spots; i++) {
    const c = l + ((i + 0.5) / spots) * w + (r() - 0.5) * 0.4;
    if (Math.abs(c - dc) < 0.95 && i !== spots - 1) continue;
    if (r() < 0.25) continue;
    const n = pick(r, t.out);
    // 看板は1軒に1つ
    if (used.has(n) && !n.startsWith('plant') && !n.startsWith('rack')) continue;
    used.add(n);
    place(k, f, n, c, r);
  }
  if (t.flags && room > 0.9) {
    const s = r() < 0.5 ? -1 : 1;
    for (let i = 0; i < 2; i++) if (r() < 0.62) flag(k, f, pick(r, t.flags), u + s * (w / 2 - 0.1 - i * 1.9), 0.72);
  }
}

/** 店の入っていない1階：シャッター・事務所・集合住宅の入口・車庫 */
function vacant(k: Kit, f: Face, u: number, w: number, y: number, d: number, r: R, o: FrontOptions, busy: boolean, code: (room: number, metal: number) => number) {
  const { shop } = k.m.street();
  const fine = !o.plain;
  const back = -d + 0.03;
  const v = busy ? 0.5 + r() * 0.5 : r();
  if (v < 0.42) {
    const c = pick(r, [0xb4b7b4, 0xa9aeb0, 0xc6c2b4, 0x8fa0a4, 0xb0a890]);
    skinQuad(k, f, u, 0.1, w, y - 0.36, back, SKIN.shutter, c);
    f.box(k.m.metal, u, y - 0.3, w, 0.3, 0.26, dim(c, 0.9), back, false);
    for (const e of [-1, 1]) f.box(k.m.metal, u + e * (w / 2 - 0.04), 0.1, 0.08, y - 0.4, 0.1, 0x8f9492, back, false);
    if (fine) {
      grime(k, f, 'drip1', u, 0.9, w * 0.9, 1.5, back + 0.012);
      if (r() < 0.5) prop(k, f, pick(r, ['poster2', 'poster5'] as const), u + (r() - 0.5) * w * 0.5, 1.2, 0.4, 0.54, back + 0.015);
      if (r() < 0.3) place(k, f, pick(r, ['bike0', 'bike1', 'crates'] as const), u, r);
    }
  } else if (v < 0.72) {
    const wide = Math.min(w, 2.4 + r() * 1.6);
    f.pane(shop, u, 0.1, wide, y - 0.12, back, code(r() < 0.6 ? ROOM.office : ROOM.clinic, pick(r, [0, 1, 2])));
    const e = (w - wide) / 2;
    if (e > 0.1) for (const s of [-1, 1]) skinQuad(k, f, u + (s * (wide + e)) / 2, 0.1, e, y - 0.1, back, SKIN.panel, 0xa8a49a);
    if (fine && r() < 0.6) place(k, f, 'plant1', u + (w / 2 - 0.7) * (r() < 0.5 ? -1 : 1), r);
  } else if (v < 0.9 || d < 0.4) {
    // 上の階への入口。郵便受けと、植木
    const s = r() < 0.5 ? -1 : 1;
    skinQuad(k, f, u, 0.1, w, y - 0.1, back, pick(r, [SKIN.panel, SKIN.mosaic, SKIN.brick]), pick(r, [0x8a6a56, 0xb7ad9c, 0x6f6a64, 0xc9c0ae]));
    f.pane(shop, u + s * (w * 0.22), 0.1, Math.min(1.7, w * 0.5), 2.2, back + 0.02, code(ROOM.office, 1));
    prop(k, f, 'post', u - s * w * 0.22, 0.95, Math.min(1.4, w * 0.4), 0.7, back + 0.03);
    if (fine) place(k, f, 'plant0', u - s * w * 0.22, r);
  } else {
    // 1階が車庫
    skinQuad(k, f, u, 0.1, w, y - 0.1, back, SKIN.concrete, 0x6f6d68);
    rail(k, f, u, 0.1, w, 1.9, back + 0.25, 'bars');
  }
}

/** 両側に絵のある、立てた旗 */
function flag(k: Kit, f: Face, n: PropName, u: number, out: number) {
  const [x, y, z] = f.at(u, 0, out - 0.31);
  k.b.pole(k.m.metal, x, y, z, 0.016, 2.55, 0xe6e6e2, 0.016, 4);
  k.b.box(k.m.solid, x, y, z, 0.34, 0.12, 0.34, { rot: f.rot, color: 0x3f6fae });
  wing(k, f, n, u, 0.62, 0.55, 1.85, out - 0.02, true);
}

function lantern(k: Kit, f: Face, u: number, v: number, out: number, n: PropName) {
  prop(k, f, n, u, v, 0.4, 0.56, out);
  wing(k, f, n, u, v, 0.4, 0.56, out);
}

/** 店の前に置く物 */
function place(k: Kit, f: Face, n: PropName, u: number, r: R) {
  const p = k.m.street().props;
  const lean = (w: number, h: number, o0: number, o1: number, flip: boolean) => {
    const [a, b, c, d] = propUv(n);
    const s = flip ? -1 : 1;
    k.b.poly(p, [f.at(u - (s * w) / 2, 0, o0), f.at(u + (s * w) / 2, 0, o0), f.at(u + (s * w) / 2, h, o1), f.at(u - (s * w) / 2, h, o1)], { cast: true, uvs: [[a, b], [c, b], [c, d], [a, d]] });
  };
  if (n.startsWith('menu')) {
    // 車から読めるよう、通りの向きに直角に立てる
    const [a, b, c, d] = propUv(n);
    for (const e of [-1, 1]) {
      const [q0, q1] = e > 0 ? [1.0, 0.45] : [0.45, 1.0];
      const pts: P3[] = [f.at(u + e * 0.2, 0.02, q0), f.at(u + e * 0.2, 0.02, q1), f.at(u + e * 0.02, 0.98, q1), f.at(u + e * 0.02, 0.98, q0)];
      k.b.poly(p, pts, { cast: true, uvs: [[a, b], [c, b], [c, d], [a, d]] });
    }
  } else if (n.startsWith('bike')) {
    lean(1.75, 0.98, 0.34, 0.28, r() < 0.5);
  } else if (n === 'bins') {
    f.box(k.m.metal, u, 0, 1.2, 1.1, 0.42, 0xc9ccca, 0.1);
    prop(k, f, n, u, 0.02, 1.16, 1.05, 0.53);
  } else if (n === 'crates') {
    f.box(k.m.solid, u, 0, 0.52, 1.1, 0.4, 0xb98a2c, 0.08);
    prop(k, f, n, u, 0, 0.52, 1.1, 0.49);
    wing(k, f, n, u - 0.265, 0, 0.4, 1.1, 0.28);
    wing(k, f, n, u + 0.265, 0, 0.4, 1.1, 0.28);
  } else if (n === 'rack') {
    lean(1.5, 1.15, 0.72, 0.3, false);
    f.box(k.m.metal, u, 0, 1.46, 0.3, 0.45, 0x8d9294, 0.12);
  } else if (n === 'ashtray') lean(0.55, 0.62, 0.3, 0.3, false);
  else for (const [o0, o1] of [[0.42, 0.42], [0.2, 0.2]]) lean(1.25, n === 'plant0' ? 0.72 : 0.85, o0, o1, o1 < 0.3);
}

/** 布の日よけ */
function awning(k: Kit, f: Face, u: number, w: number, y: number, out: number, r: R) {
  const m = k.m.street().props;
  const band = pick(r, ['band0', 'band1', 'band2', 'band3'] as const);
  const [a, b, c, d] = propUv(band);
  const span = Math.min(1, w / 5.5);
  const uv: [number, number][] = [[a, b], [a + (c - a) * span, b], [a + (c - a) * span, d], [a, d]];
  const [l, q] = [u - w / 2, u + w / 2];
  const drop = 0.5;
  k.b.poly(m, [f.at(l, y - drop, out), f.at(q, y - drop, out), f.at(q, y, 0.1), f.at(l, y, 0.1)], { cast: true, uvs: uv });
  k.b.poly(m, [f.at(l, y - drop - 0.2, out), f.at(q, y - drop - 0.2, out), f.at(q, y - drop, out), f.at(l, y - drop, out)], { uvs: uv });
  for (const e of [l, q]) k.b.poly(m, [f.at(e, y - drop, out), f.at(e, y - drop, 0.1), f.at(e, y, 0.1)], { uvs: [[a, b], [a + 0.02, b], [a + 0.02, d]] });
}

import { BufferAttribute, BufferGeometry, Mesh, type Group, type Material } from 'three';
import type { P3 } from './builder';
import type { Face } from './buildings';
import { FONT, type Kit } from './kit';
import { artScale, canvasTexture, getQuality, rng, type Materials } from './materials';
import { gunzip } from './ginza-data';

/** 場所が分かる手がかり。tools/route/signs.py で作る */
export interface RouteNames {
  /** 「市区町村|町名」の一覧と、道ごとの、200 m ごとの町名の番号 */
  towns: string[];
  et: number[][];
  /** 道ごとの路線番号。n4 は国道4号、p318 は都道か県道の318号。なければ空 */
  ref: string[];
  /** 案内標識 [道, 端, [[曲がる向き, 道の名前, 路線番号, 行き先]…]] */
  guide: [number, number, Guide[]][];
  /** 区画ごとの、建物にある施設 [建物, 正面, 名前, 種類, 名前, 種類…] */
  places: Record<string, (string | number)[][]>;
  /** 区画ごとの街路樹 [x, z, 大きさ] */
  trees: Record<string, [number, number, number][]>;
  /** 区画ごとの、写真がゆがんでいるので、いつも描いた壁で見せる建物 */
  plain: Record<string, number[]>;
}
export type Guide = [turn: number, name: string, ref: string, to: string];
export interface Tenant { name: string; kind: number }

export const NO_NAMES: RouteNames = { towns: [], et: [], ref: [], guide: [], places: {}, trees: {}, plain: {} };
export const parseNames = async (gz: Uint8Array): Promise<RouteNames> => JSON.parse(new TextDecoder().decode(await gunzip(gz)));

type Draw = (g: CanvasRenderingContext2D, w: number, h: number) => void;
interface Item { key: string; w: number; h: number; draw: Draw; x: number; y: number }

/** 看板や標識の絵を、区画ごとに1枚の絵へまとめる。名前は街じゅうで違うので、1つずつ持つとメモリーが足りなくなる */
export class TileSigns {
  private items = new Map<string, Item>();
  private quads: { item: Item; pts: P3[] }[] = [];
  /** 1 m あたりの細かさ */
  private fine = Math.min(artScale(), getQuality() === 'low' ? 0.5 : 1);

  /** 板を1枚置く。c は下の辺の中央、r は板の右向きの長さ1の向き。px は高さの細かさ */
  add(key: string, c: P3, r: [number, number], w: number, h: number, px: number, draw: Draw) {
    const ph = Math.max(16, Math.round(px * this.fine));
    const pw = Math.min(1024, Math.max(16, Math.round((ph * w) / h)));
    const id = `${key}|${pw}x${ph}`;
    let item = this.items.get(id);
    if (!item) this.items.set(id, (item = { key: id, w: pw, h: ph, draw, x: 0, y: 0 }));
    const [a, b] = [(r[0] * w) / 2, (r[1] * w) / 2];
    this.quads.push({ item, pts: [[c[0] - a, c[1], c[2] - b], [c[0] + a, c[1], c[2] + b], [c[0] + a, c[1] + h, c[2] + b], [c[0] - a, c[1] + h, c[2] - b]] });
  }

  /** 進行方向 yaw の車に、正面を向けた板 */
  face(key: string, x: number, y: number, z: number, yaw: number, w: number, h: number, px: number, draw: Draw) {
    this.add(key, [x, y, z], [Math.cos(yaw), -Math.sin(yaw)], w, h, px, draw);
  }

  /** 建物の面に付ける板 */
  wall(key: string, f: Face, u: number, v: number, out: number, w: number, h: number, px: number, draw: Draw) {
    this.add(key, f.at(u, v, out), [Math.cos(f.rot), -Math.sin(f.rot)], w, h, px, draw);
  }

  /** 1枚の絵と、1つの網目にする。絵は少しずつ描く */
  *finish(m: Materials, root: Group, x0: number, z0: number): Generator<void, Material | null> {
    if (!this.quads.length) return null;
    const list = [...this.items.values()].sort((a, b) => b.h - a.h || b.w - a.w);
    const area = list.reduce((s, q) => s + (q.w + 4) * (q.h + 4), 0);
    const W = area > 700000 ? 2048 : 1028;
    let [x, y, row] = [0, 0, 0];
    for (const q of list) {
      if (x + q.w + 4 > W) [x, y, row] = [0, y + row, 0];
      [q.x, q.y] = [x + 2, y + 2];
      x += q.w + 4;
      row = Math.max(row, q.h + 4);
    }
    const H = Math.min(4096, y + row);
    let g2!: CanvasRenderingContext2D;
    const map = canvasTexture(W, H, (g) => { g2 = g; });
    for (let i = 0; i < list.length; i++) {
      const q = list[i];
      g2.save();
      g2.translate(q.x, q.y);
      g2.beginPath();
      g2.rect(-1, -1, q.w + 2, q.h + 2);
      g2.clip();
      q.draw(g2, q.w, q.h);
      g2.restore();
      if (i % 4 === 3) yield;
    }
    const n = this.quads.length;
    const [pos, nor, uv] = [new Float32Array(n * 12), new Float32Array(n * 12), new Float32Array(n * 8)];
    const idx: number[] = [];
    this.quads.forEach(({ item: q, pts }, i) => {
      const [dx, dz] = [pts[1][0] - pts[0][0], pts[1][2] - pts[0][2]];
      const l = Math.hypot(dx, dz);
      pts.forEach((p, k) => {
        pos.set([p[0] - x0, p[1], p[2] - z0], (i * 4 + k) * 3);
        nor.set([-dz / l, 0, dx / l], (i * 4 + k) * 3);
        uv.set([(q.x + (k === 1 || k === 2 ? q.w : 0)) / W, 1 - (q.y + (k < 2 ? q.h : 0)) / H], (i * 4 + k) * 2);
      });
      idx.push(i * 4, i * 4 + 1, i * 4 + 2, i * 4, i * 4 + 2, i * 4 + 3);
    });
    const g = new BufferGeometry();
    g.setAttribute('position', new BufferAttribute(pos, 3));
    g.setAttribute('normal', new BufferAttribute(nor, 3));
    g.setAttribute('uv', new BufferAttribute(uv, 2));
    g.setIndex(idx);
    g.computeBoundingSphere();
    const mat = m.board(map);
    const mesh = new Mesh(g, mat);
    mesh.position.set(x0, 0, z0);
    mesh.updateMatrix();
    mesh.matrixAutoUpdate = false;
    root.add(mesh);
    return mat;
  }
}

/** 枠いっぱいの大きさで、1行の文字を書く */
export function write(g: CanvasRenderingContext2D, t: string, x: number, y: number, w: number, size: number, color: string, weight = 700, align: CanvasTextAlign = 'center') {
  g.fillStyle = color;
  g.textAlign = align;
  g.textBaseline = 'middle';
  g.font = `${weight} ${size}px ${FONT}`;
  const k = Math.min(1, w / Math.max(1, g.measureText(t).width || 1));
  g.save();
  g.translate(x, y);
  // 長い名前は、少しだけ細長くしてから、小さくする
  const thin = Math.max(k, 0.72);
  g.scale(k < 0.72 ? k / 0.72 * thin : k, k < 0.72 ? k / 0.72 : 1);
  g.fillText(t, 0, size * 0.04);
  g.restore();
}

const fill = (g: CanvasRenderingContext2D, c: string, w: number, h: number) => { g.fillStyle = c; g.fillRect(-1, -1, w + 2, h + 2); };

/** 種類ごとの看板の色 [地, 文字, 差し色]。何通りかから名前で選ぶ */
const TINT: Record<number, [string, string, string][]> = {
  1: [['#1f7a4a', '#fff', '#e9e9e4'], ['#1d62b0', '#fff', '#dfe9f4'], ['#d85a1f', '#fff', '#1f7a4a']],
  2: [['#c0392b', '#fff', '#f3d15a'], ['#1f7a4a', '#fff', '#f2c230'], ['#e0851f', '#fff', '#fff']],
  3: [['#f2c230', '#a3271f', '#a3271f'], ['#1d62b0', '#fff', '#f2c230'], ['#c0392b', '#fff', '#fff']],
  4: [['#8a2f1f', '#ffe9c0', '#e2b04a'], ['#2b2320', '#f3dfb4', '#a3271f'], ['#f4ecd8', '#5a2a1a', '#a3271f']],
  5: [['#c0271f', '#ffd23f', '#fff'], ['#e0651f', '#fff', '#fff'], ['#f2c230', '#8a1f1a', '#c0271f']],
  6: [['#4a2f20', '#f0dfc2', '#c79a62'], ['#1f4a3a', '#f3efe2', '#c79a62']],
  7: [['#a3271f', '#fff', '#2b2320'], ['#1d1b1a', '#f3d15a', '#a3271f'], ['#f4ecd8', '#1d1b1a', '#a3271f']],
  8: [['#1f5fae', '#fff', '#fff'], ['#1f7a4a', '#fff', '#fff'], ['#b8322a', '#fff', '#fff']],
  9: [['#d8322a', '#fff', '#fff']],
  10: [['#fff', '#1f6fae', '#1f6fae'], ['#eaf4fa', '#1d5fa5', '#3fa06a']],
  11: [['#fff', '#1f7f8a', '#1f7f8a'], ['#e8f5f4', '#1f7f8a', '#e08aa0']],
  12: [['#d8412f', '#fff', '#f2c230'], ['#1f62b0', '#fff', '#e9e9e4'], ['#f2c230', '#b8322a', '#b8322a']],
  13: [['#1d3f8a', '#fff', '#d8322a'], ['#d8322a', '#fff', '#1b1b1b'], ['#f2c230', '#1b1b1b', '#1b1b1b']],
  16: [['#26262a', '#e8dcc4', '#e8dcc4'], ['#f6f1ea', '#3a3230', '#c98a8a'], ['#fff', '#1f5fae', '#d8322a']],
  17: [['#f4e6cc', '#6a3a1f', '#b9703a'], ['#fff', '#b03a5b', '#b03a5b']],
  20: [['#f1efe8', '#2a3a34', '#2f7d4f']],
  21: [['#f4f5f3', '#1b2d5a', '#1b2d5a']],
  22: [['#f4f5f3', '#b8322a', '#b8322a']],
  24: [['#6a2a8a', '#ffe23f', '#e03a8a'], ['#d8322a', '#fff', '#f2c230']],
  25: [['#22304f', '#f0e6cf', '#c79a62'], ['#f4f2ec', '#22304f', '#22304f']],
  26: [['#2f7d4f', '#fff', '#f3dfe6']],
  27: [['#1f7a4a', '#fff', '#f2c230'], ['#d8322a', '#fff', '#fff'], ['#1f5fae', '#fff', '#fff']],
  28: [['#f2c230', '#1b2d5a', '#1b2d5a'], ['#1b3f8a', '#fff', '#f2c230']],
  30: [['#f1f1ee', '#2b3038', '#2c5c8a'], ['#22405f', '#fff', '#fff']],
  40: [['#f1efe8', '#3a342e', '#b9482f'], ['#2c5c8a', '#fff', '#fff'], ['#3f7a52', '#fff', '#fff'], ['#b9482f', '#fff', '#fff'], ['#efe0c0', '#4a2f20', '#8a5a2a']],
};
const same: Record<number, number> = { 14: 40, 15: 40, 18: 40, 19: 13, 23: 28 };
const sum = (t: string) => [...t].reduce((a, c) => (a * 31 + c.charCodeAt(0)) >>> 0, 7);
export function tint(q: Tenant): [string, string, string] {
  const list = TINT[same[q.kind] ?? q.kind] ?? TINT[40];
  return list[sum(q.name) % list.length];
}
export const hex = (c: string) => parseInt(c.length === 4 ? c.slice(1).replace(/./g, '$&$&') : c.slice(1), 16);

const board = (q: Tenant): Draw => (g, w, h) => {
  const [bg, fg, line] = tint(q);
  fill(g, bg, w, h);
  g.fillStyle = line;
  if (line !== bg) g.fillRect(0, h * 0.9, w, h * 0.1);
  write(g, q.name, w / 2, h * 0.46, w * 0.92, h * 0.62, fg, 900);
};

/** 縦長の板。長い名前は2列にする */
const tallBoard = (q: Tenant): Draw => (g, w, h) => {
  const [bg, fg] = tint(q);
  fill(g, bg, w, h);
  g.strokeStyle = 'rgba(0,0,0,.28)';
  g.lineWidth = 2;
  g.strokeRect(1, 1, w - 2, h - 2);
  const c = [...q.name.replace(/ /g, '')];
  if (/^[\x20-\x7e]+$/.test(q.name)) {
    // 英字は横に寝かせる
    g.translate(w / 2, h / 2);
    g.rotate(Math.PI / 2);
    write(g, q.name, 0, 0, h * 0.9, w * 0.6, fg, 900);
    return;
  }
  const cols = c.length > 7 ? 2 : 1;
  const n = Math.ceil(c.length / cols);
  const s = Math.min((w * 0.86) / cols, (h * 0.93) / n);
  g.fillStyle = fg;
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  g.font = `900 ${s * 0.92}px ${FONT}`;
  c.forEach((v, i) => {
    const [a, b] = [Math.floor(i / n), i % n];
    g.save();
    g.translate(w / 2 + ((cols - 1) / 2 - a) * s * 1.04, h / 2 + (b - (n - 1) / 2) * s);
    if ('ー-～〜'.includes(v)) g.rotate(Math.PI / 2);
    g.fillText(v, 0, s * 0.04);
    g.restore();
  });
};

/** 1階の上の横長の看板。店が並ぶときは、間口を分ける */
export function fascia(k: Kit, sheet: TileSigns, f: Face, list: Tenant[], w: number, v: number, h: number, out = 0.3) {
  const n = Math.max(1, Math.min(list.length, Math.floor(w / 3)));
  const cell = w / n;
  for (let i = 0; i < n; i++) {
    const q = list[i];
    const u = ((i + 0.5) / n - 0.5) * w;
    f.box(k.m.metal, u, v, cell - 0.08, h, out, hex(tint(q)[0]));
    const len = Math.min(cell - 0.2, h * Math.max(3, [...q.name].length * 0.95 + 0.6));
    sheet.wall(`b:${q.name}:${q.kind}`, f, u, v + 0.03, out + 0.015, len, h - 0.06, 72, board(q));
  }
  return n;
}

/** 道へ突き出した縦の看板。走っている車から、両方の向きで読める */
export function blade(k: Kit, sheet: TileSigns, f: Face, list: Tenant[], u: number, v: number, top: number) {
  let y = v;
  for (const q of list) {
    const n = Math.min(7, [...q.name].length);
    const h = Math.min(top - y, Math.max(1.3, 0.62 * n));
    if (h < 1.1) break;
    f.box(k.m.metal, u, y, 0.18, h, 0.92, 0xe4e4df, 0.18);
    const [cx, cy, cz] = f.at(u, y + 0.04, 0.64);
    for (const e of [-1, 1]) {
      const a = f.rot + (e * Math.PI) / 2;
      const [nx, nz] = [Math.sin(a) * 0.1, Math.cos(a) * 0.1];
      sheet.face(`t:${q.name}:${q.kind}`, cx + nx, cy, cz + nz, a, 0.88, h - 0.08, Math.round(h * 70), tallBoard(q));
    }
    y += h + 0.08;
  }
}

/** 広い駐車場のある店の、背の高い看板 */
export function tower(sheet: TileSigns, q: Tenant, x: number, y: number, z: number, rot: number, w: number, h: number) {
  for (const e of [-1, 1]) {
    const a = rot + (e * Math.PI) / 2;
    sheet.face(`b:${q.name}:${q.kind}`, x + Math.sin(a) * 0.17, y, z + Math.cos(a) * 0.17, a, w, h, 112, board(q));
  }
}

/** 路線番号の印。国道はおにぎり形、都道や県道は六角形 */
export function shield(g: CanvasRenderingContext2D, ref: string, x: number, y: number, s: number, city = '') {
  const no = ref.slice(1);
  g.save();
  g.translate(x, y);
  const path = (r: number) => {
    g.beginPath();
    if (ref[0] === 'n') {
      const p = [[-0.5, -0.36], [0.5, -0.36], [0, 0.52]].map(([a, b]) => [a * r, b * r]);
      const mid = (i: number, j: number, t: number) => [p[i][0] + (p[j][0] - p[i][0]) * t, p[i][1] + (p[j][1] - p[i][1]) * t];
      g.moveTo(...(mid(0, 1, 0.3) as [number, number]));
      for (let i = 0; i < 3; i++) {
        const j = (i + 1) % 3;
        g.lineTo(...(mid(i, j, 0.7) as [number, number]));
        g.quadraticCurveTo(p[j][0], p[j][1], ...(mid(j, (j + 1) % 3, 0.3) as [number, number]));
      }
    } else for (let i = 0; i < 6; i++) {
      const a = (i * Math.PI) / 3;
      g.lineTo(Math.cos(a) * r * 0.54, Math.sin(a) * r * 0.47);
    }
    g.closePath();
  };
  path(s);
  g.fillStyle = '#fff';
  g.fill();
  path(s * 0.92);
  g.fillStyle = '#17479c';
  g.fill();
  const [up, down] = ref[0] === 'n' ? ['国道', 'ROUTE'] : [city.endsWith('区') ? '都道' : '県道', city.endsWith('区') ? '東京' : city === '野田市' || city === '流山市' ? '千葉' : '埼玉'];
  write(g, up, 0, -s * 0.25, s * 0.5, s * 0.13, '#fff');
  write(g, no, 0, -s * 0.03, s * 0.7, s * (no.length > 2 ? 0.27 : 0.34), '#fff', 800);
  write(g, down, 0, s * 0.2, s * 0.4, s * (ref[0] === 'n' ? 0.09 : 0.12), '#fff');
  g.restore();
}

/** 交差点の手前の、青い案内標識 */
export const guideFace = (list: Guide[], cross: string, city: string): Draw => (g, w, h) => {
  fill(g, '#fff', w, h);
  g.fillStyle = '#1a5ab4';
  g.fillRect(w * 0.012, h * 0.016, w * 0.976, h * 0.968);
  const [cx, cy] = [w / 2, h * 0.56];
  const t = w * 0.05;
  const has = (d: number) => list.some((q) => q[0] === d);
  g.strokeStyle = g.fillStyle = '#fff';
  g.lineWidth = t;
  g.beginPath();
  g.moveTo(cx, h * 0.93);
  g.lineTo(cx, has(0) ? h * 0.4 : cy);
  for (const d of [-1, 1]) if (has(d)) { g.moveTo(cx, cy); g.lineTo(cx + d * w * 0.13, cy); }
  g.stroke();
  const tip = (x: number, y: number, a: number) => {
    g.save();
    g.translate(x, y);
    g.rotate(a);
    g.beginPath();
    g.moveTo(0, -t * 1.7); g.lineTo(t * 1.25, t * 0.2); g.lineTo(-t * 1.25, t * 0.2);
    g.fill();
    g.restore();
  };
  if (has(0)) tip(cx, h * 0.4, 0);
  for (const d of [-1, 1]) if (has(d)) tip(cx + d * w * 0.13, cy, (d * Math.PI) / 2);
  for (const [d, name, ref, to] of list) {
    const x = d ? cx + d * w * 0.335 : cx;
    const y = d ? cy : h * 0.15;
    const big = to || name;
    if (d) {
      write(g, big, x, y - h * 0.11, w * 0.27, h * 0.135, '#fff');
      if (ref) shield(g, ref, x, y + h * 0.13, h * 0.3, city);
      else if (to) write(g, name, x, y + h * 0.1, w * 0.29, h * 0.075, '#fff');
    } else {
      write(g, big, ref ? x - w * 0.02 : x, y, w * 0.4, h * 0.15, '#fff');
      if (ref) shield(g, ref, x + w * 0.27, y + h * 0.01, h * 0.28, city);
    }
  }
  if (cross) write(g, cross, w * 0.04, h * 0.93, w * 0.4, h * 0.068, '#fff', 700, 'left');
};

/** 路線番号と、道と町の名前の標識 */
export const routeFace = (ref: string, name: string, city: string, town: string): Draw => (g, w, h) => {
  fill(g, '#fff', w, h);
  g.fillStyle = '#1a5ab4';
  g.fillRect(w * 0.025, w * 0.025, w * 0.95, h - w * 0.05);
  if (ref) shield(g, ref, w / 2, h * 0.36, w * 0.74, city);
  write(g, name || town, w / 2, h * (ref ? 0.72 : 0.36), w * 0.88, w * 0.19, '#fff');
  if (name) write(g, town, w / 2, h * (ref ? 0.88 : 0.68), w * 0.88, w * 0.15, '#fff');
};

/** 信号機に付ける、交差点の名前 */
export const crossFace = (name: string): Draw => (g, w, h) => {
  fill(g, '#17479c', w, h);
  g.fillStyle = '#f8f8f5';
  g.fillRect(h * 0.05, h * 0.05, w - h * 0.1, h * 0.9);
  write(g, name, w / 2, h * 0.5, w * 0.92, h * 0.7, '#17479c');
};

/** 団地の棟の番号など、壁にじかに書く文字 */
export const paintFace = (t: string, bg: string, fg: string): Draw => (g, w, h) => {
  fill(g, bg, w, h);
  write(g, t, w / 2, h / 2, w * 0.9, h * 0.86, fg, 800);
};

/** 丸い標識：駐車禁止と、自転車も通れる歩道 */
export const roundFace = (kind: 'parking' | 'shared'): Draw => (g, w) => {
  const s = w / 256;
  g.scale(s, s);
  const disc = (r: number, c: string) => { g.fillStyle = c; g.beginPath(); g.arc(128, 128, r, 0, 7); g.fill(); };
  disc(127, '#fff');
  if (kind === 'parking') {
    disc(121, '#c8202b');
    disc(92, '#1e4fa0');
    g.strokeStyle = '#c8202b';
    g.lineWidth = 27;
    g.beginPath(); g.moveTo(60, 60); g.lineTo(196, 196); g.stroke();
    return;
  }
  disc(121, '#1a58ac');
  g.strokeStyle = g.fillStyle = '#fff';
  g.lineCap = g.lineJoin = 'round';
  // 大人と子ども
  for (const [x, y, k] of [[112, 46, 1], [152, 66, 0.74]]) {
    g.lineWidth = 11 * k;
    g.beginPath(); g.arc(x, y, 11 * k, 0, 7); g.fill();
    g.beginPath();
    g.moveTo(x, y + 18 * k); g.lineTo(x, y + 52 * k); g.lineTo(x - 13 * k, y + 88 * k);
    g.moveTo(x, y + 52 * k); g.lineTo(x + 13 * k, y + 88 * k);
    g.moveTo(x - 19 * k, y + 44 * k); g.lineTo(x, y + 20 * k); g.lineTo(x + 19 * k, y + 44 * k);
    g.stroke();
  }
  // 自転車
  g.lineWidth = 8;
  g.beginPath(); g.arc(88, 186, 24, 0, 7); g.moveTo(192, 186); g.arc(168, 186, 24, 0, 7); g.stroke();
  g.beginPath(); g.moveTo(88, 186); g.lineTo(108, 154); g.lineTo(152, 154); g.lineTo(126, 186); g.lineTo(88, 186); g.moveTo(126, 186); g.lineTo(104, 146); g.moveTo(168, 186); g.lineTo(148, 142); g.lineTo(162, 140); g.stroke();
};

/** 横断歩道の標識 */
export const crossingFace: Draw = (g, w) => {
  g.scale(w / 256, w / 256);
  const five = (k: number, c: string) => {
    g.fillStyle = c;
    g.beginPath(); g.moveTo(128, 3 + k); g.lineTo(253 - k, 98); g.lineTo(208 - k * 0.7, 253 - k); g.lineTo(48 + k * 0.7, 253 - k); g.lineTo(3 + k, 98); g.fill();
  };
  five(0, '#fff');
  five(6, '#1558a8');
  g.fillStyle = '#fff';
  g.beginPath(); g.moveTo(128, 44); g.lineTo(210, 222); g.lineTo(46, 222); g.fill();
  g.strokeStyle = g.fillStyle = '#1a1a1a';
  g.lineCap = 'round';
  g.lineWidth = 13;
  g.beginPath(); g.arc(130, 98, 12, 0, 7); g.fill();
  g.beginPath(); g.moveTo(130, 120); g.lineTo(127, 156); g.lineTo(106, 192); g.moveTo(127, 156); g.lineTo(150, 190); g.moveTo(107, 144); g.lineTo(130, 124); g.lineTo(152, 144); g.stroke();
  g.lineWidth = 8;
  for (const x of [76, 102, 128, 154, 180]) { g.beginPath(); g.moveTo(x, 206); g.lineTo(x + (x - 128) * 0.12, 215); g.stroke(); }
};

/** 自動販売機の正面。銘柄は架空で、見本の並びも作りもの */
export const vendingFace = (v: number): Draw => (g, w, h) => {
  g.scale(w / 240, h / 448);
  const r = rng(61 + v * 17);
  const pale = v === 1 || v === 3;
  const [body, band, word] = ([['#c0302a', '#fff', '#c0302a'], ['#e6e8e7', '#2a7a4a', '#fff'], ['#2a5fa8', '#fff', '#2a5fa8'], ['#e6e8e7', '#c8502a', '#fff'], ['#2c3033', '#d8b23c', '#22262a']] as const)[v];
  fill(g, body, 240, 448);
  g.fillStyle = band;
  g.fillRect(0, 6, 240, 30);
  write(g, ['のみもの', 'つめたい', 'DRINK', 'ひとやすみ', 'COFFEE'][v], 120, 21, 200, 24, word, 900);
  g.fillStyle = '#f6fafd';
  g.fillRect(10, 42, 220, 206);
  for (let j = 0; j < 3; j++) {
    const y = 48 + j * 66;
    for (let i = 0; i < 9; i++) {
      const c = ['#b8352b', '#2f6db5', '#e3b23c', '#3d8c5a', '#4e3428', '#e2e0d8', '#d9722c', '#26282b'][(r() * 8) | 0];
      const tall = r() < 0.5;
      const x = 16 + i * 23.4;
      g.fillStyle = c;
      if (tall) { g.fillRect(x + 4, y, 7, 8); g.fillRect(x, y + 7, 15, 39); } else g.fillRect(x, y + 14, 15, 32);
      g.fillStyle = 'rgba(255,255,255,.75)';
      g.fillRect(x, y + 24, 15, 10);
      g.fillStyle = 'rgba(255,255,255,.35)';
      g.fillRect(x + 2, y + 15, 3, 30);
      g.fillStyle = j === 2 && i > 4 ? '#c23a2e' : '#2b67b0';
      g.fillRect(x, y + 50, 15, 5);
      g.fillStyle = '#d9dee0';
      g.fillRect(x, y + 56, 15, 6);
    }
  }
  g.fillStyle = pale ? '#cfd3d2' : 'rgba(255,255,255,.14)';
  g.fillRect(10, 256, 220, 78);
  g.fillStyle = '#23272a';
  g.fillRect(178, 264, 40, 26);
  g.fillStyle = '#d2482f';
  g.font = `700 17px ${FONT}`;
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  g.fillText('130', 198, 278);
  g.fillStyle = '#8c9294';
  g.fillRect(186, 298, 24, 28);
  g.fillStyle = '#16181a';
  g.fillRect(193, 303, 10, 3);
  g.fillStyle = '#191c1e';
  g.fillRect(24, 352, 192, 62);
  g.fillStyle = 'rgba(190,205,212,.35)';
  g.fillRect(28, 356, 184, 22);
};

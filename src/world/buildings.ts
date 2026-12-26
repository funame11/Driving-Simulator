import type { Material } from 'three';
import type { P3 } from './builder';
import type { Kit } from './kit';
import { getQuality, rng } from './materials';
import { roofSkin, type Coat, type Paint } from './coat';
import { pitched, riseOf, type Top } from './roof-shape';
import { SKIN, STEP } from './street-skin';
import { skinBox, skinQuad } from './street-build';

export interface BuildingOptions {
  /** 1階を店にする [店名, 地の色, 文字の色] */
  shop?: [string, string, string];
  /** 遠くにあるので、細かい部品を省く */
  plain?: boolean;
  /** 屋根の色（空から見た写真の色） */
  roof?: number;
  /** 壁の色（写真から読み取った色） */
  wall?: number;
  /** 1階も住まいにする */
  home?: boolean;
  /** 1階の作りを、場所ごとに決める */
  floor?: (f: Face, w: number, h: number) => void;
  /** 屋根の形。あれば、家の正面の作りも変える */
  top?: Top;
  /** 壁と屋根の材質 */
  coat?: Coat;
  /** 横の壁に、階の境目の筋と小窓を足す */
  relief?: boolean;
  /** 大通りに向いた、横の壁（1 右、3 左） */
  street?: number;
}

/** 建物の1つの面。u は外から見て右向き、v は高さ、out は壁からの出っぱり */
export class Face {
  private nx: number;
  private nz: number;
  constructor(private k: Kit, private x: number, private y: number, private z: number, readonly rot: number, private base: number) {
    this.nx = Math.sin(rot);
    this.nz = Math.cos(rot);
  }
  at(u: number, v: number, out: number): P3 {
    const o = this.base + out;
    return [this.x + this.nz * u + this.nx * o, this.y + v, this.z - this.nx * u + this.nz * o];
  }
  /** u は中心、v は下端 */
  quad(m: Material, u: number, v: number, w: number, h: number, out: number, uv: [number, number, number, number], color = 0xffffff, cast = false) {
    const [a, b, c, d] = uv;
    this.k.b.poly(m, [this.at(u - w / 2, v, out), this.at(u + w / 2, v, out), this.at(u + w / 2, v + h, out), this.at(u - w / 2, v + h, out)], { color, cast, uvs: [[a, b], [c, b], [c, d], [a, d]] });
  }
  /** 窓や店のガラス。uv は左下からの長さ、色の代わりに [幅, 高さ, 種類] を渡す（street-skin.ts） */
  pane(m: Material, u: number, v: number, w: number, h: number, out: number, code: number) {
    const n: P3 = [this.nx, 0, this.nz];
    const c: P3 = [w, h, code];
    this.k.b.card(m, [this.at(u - w / 2, v, out), this.at(u + w / 2, v, out), this.at(u + w / 2, v + h, out), this.at(u - w / 2, v + h, out)], [n, n, n, n], [c, c, c, c], [[0, 0], [w, 0], [w, h], [0, h]]);
  }
  box(m: Material, u: number, v: number, w: number, h: number, depth: number, color: number, out = 0, cast = true) {
    const [x, y, z] = this.at(u, v, out + depth / 2);
    this.k.b.box(m, x, y, z, w, h, depth, { rot: this.rot, color, bottom: true, cast });
  }
}

export const pick = <T>(r: () => number, a: readonly T[]) => a[(r() * a.length) | 0];
export const dim = (c: number, k: number) => {
  const f = (s: number) => Math.min(255, Math.round(((c >> s) & 255) * k)) << s;
  return f(16) | f(8) | f(0);
};

/** 窓と扉の絵（横4 × 縦2）。0 引き違い窓 1 カーテンの開いた窓 2 型ガラスの小窓 3 シャッター / 4・5 掃き出し窓 6 玄関（共同住宅） 7 玄関（戸建て） */
export function openings(k: Kit) {
  return k.m.painted('openings', 1024, 512, (g, pass) => {
    const r = rng(5);
    const C = pass === 'color';
    const S = pass === 'surface';
    const frame = '#b9bdbf';
    const glass = (x: number, y: number, w: number, h: number) => {
      if (S) { g.fillStyle = 'rgb(0,12,150)'; g.fillRect(x, y, w, h); return; }
      if (!C) return;
      const gr = g.createLinearGradient(0, y, 0, y + h);
      gr.addColorStop(0, '#6b7d88');
      gr.addColorStop(0.5, '#3d4a52');
      gr.addColorStop(1, '#2a3238');
      g.fillStyle = gr;
      g.fillRect(x, y, w, h);
    };
    const curtain = (x: number, y: number, w: number, h: number, tone: string, warm: string, a = 1) => {
      if (S) { g.fillStyle = 'rgb(0,60,20)'; g.fillRect(x, y, w, h); return; }
      g.globalAlpha = a;
      g.fillStyle = C ? tone : warm;
      g.fillRect(x, y, w, h);
      for (let i = 0; i < w; i += 9) {
        g.fillStyle = `rgba(0,0,0,${(C ? 0.07 : 0.16) + r() * 0.12})`;
        g.fillRect(x + i, y, 4, h);
      }
      g.globalAlpha = 1;
    };
    const sash = (x: number, y: number, w: number, h: number, bars: number, col = frame) => {
      const t = 9;
      if (S) g.fillStyle = 'rgb(0,95,160)';
      else g.fillStyle = C ? col : '#000';
      g.fillRect(x, y, w, t); g.fillRect(x, y + h - t, w, t); g.fillRect(x, y, t, h); g.fillRect(x + w - t, y, t, h);
      for (let i = 1; i < bars; i++) g.fillRect(x + (w * i) / bars - 6, y, 12, h);
      if (C) {
        g.fillStyle = 'rgba(0,0,0,.38)';
        g.fillRect(x + t, y + t, w - t * 2, 6);
        g.fillRect(x + t, y + t, 4, h - t * 2);
        for (let i = 1; i < bars; i++) g.fillRect(x + (w * i) / bars + 6, y + t, 4, h - t * 2);
      }
    };
    const cell = (i: number, j: number, fn: (x: number, y: number) => void) => fn(i * 256, j * 256);
    cell(0, 0, (x, y) => { glass(x, y, 256, 256); curtain(x + 8, y + 10, 118, 240, '#b9bcb6', '#ffd9a0', C ? 0.72 : 1); curtain(x + 130, y + 10, 118, 240, '#aeb1ab', '#ffcf90', C ? 0.6 : 0.8); sash(x, y, 256, 256, 2); });
    cell(1, 0, (x, y) => { glass(x, y, 256, 256); curtain(x + 8, y + 10, 46, 240, '#a88f73', '#c08a50'); curtain(x + 204, y + 10, 44, 240, '#a88f73', '#c08a50'); sash(x, y, 256, 256, 2, '#4a4743'); });
    cell(2, 0, (x, y) => {
      if (S) { g.fillStyle = 'rgb(0,110,20)'; g.fillRect(x, y, 256, 256); }
      else { g.fillStyle = C ? '#a9b8b9' : '#6d6a55'; g.fillRect(x, y, 256, 256); if (C) for (let i = 0; i < 1500; i++) { g.fillStyle = r() < 0.5 ? 'rgba(255,255,255,.12)' : 'rgba(40,60,64,.12)'; g.fillRect(x + r() * 252, y + r() * 252, 4, 4); } }
      sash(x, y, 256, 256, 2);
    });
    cell(3, 0, (x, y) => {
      if (S) { g.fillStyle = 'rgb(0,120,60)'; g.fillRect(x, y, 256, 256); return; }
      if (!C) return;
      g.fillStyle = '#a7aaa8'; g.fillRect(x, y, 256, 256);
      for (let i = 0; i < 256; i += 11) { g.fillStyle = 'rgba(0,0,0,.24)'; g.fillRect(x, y + i, 256, 2.5); g.fillStyle = 'rgba(255,255,255,.3)'; g.fillRect(x, y + i + 3, 256, 2); }
      sash(x, y, 256, 256, 1);
    });
    cell(0, 1, (x, y) => { glass(x, y, 256, 256); curtain(x + 8, y + 10, 118, 240, '#c9cac4', '#ffe2b0', C ? 0.8 : 1); curtain(x + 130, y + 10, 118, 240, '#bfc0ba', '#ffd9a0', C ? 0.66 : 0.9); sash(x, y, 256, 256, 2); });
    cell(1, 1, (x, y) => { glass(x, y, 256, 256); curtain(x + 8, y + 10, 70, 240, '#8f9aa0', '#8a7a5a'); curtain(x + 190, y + 10, 58, 240, '#8f9aa0', '#8a7a5a'); sash(x, y, 256, 256, 2, '#50504e'); });
    cell(2, 1, (x, y) => {
      if (S) { g.fillStyle = 'rgb(0,110,60)'; g.fillRect(x, y, 256, 256); return; }
      if (!C) { g.fillStyle = '#ffe9c4'; g.fillRect(x + 150, y + 20, 8, 20); return; }
      g.fillStyle = '#d9d6cc'; g.fillRect(x, y, 256, 256);
      g.fillStyle = '#5f6b70'; g.fillRect(x + 12, y + 10, 104, 246);
      g.strokeStyle = 'rgba(0,0,0,.5)'; g.lineWidth = 3; g.strokeRect(x + 12, y + 10, 104, 250);
      g.fillStyle = '#c9cdce'; g.fillRect(x + 98, y + 120, 8, 34);
      g.fillStyle = '#56636a'; g.fillRect(x + 146, y + 70, 96, 84);
      g.fillStyle = '#c9ccca'; for (let i = 0; i < 12; i++) g.fillRect(x + 146 + i * 8, y + 66, 3, 92);
    });
    cell(3, 1, (x, y) => {
      if (S) { g.fillStyle = 'rgb(0,90,30)'; g.fillRect(x, y, 256, 256); return; }
      if (!C) { g.fillStyle = '#e8c890'; g.fillRect(x + 186, y + 20, 36, 200); return; }
      g.fillStyle = '#4c3626'; g.fillRect(x, y, 256, 256);
      for (let i = 0; i < 30; i++) { g.fillStyle = `rgba(${r() < 0.5 ? '20,10,4' : '150,110,76'},${0.1 + r() * 0.14})`; g.fillRect(x + r() * 170, y, 3 + r() * 7, 256); }
      g.fillStyle = '#7d8b8f'; g.fillRect(x + 186, y + 20, 36, 216);
      g.fillStyle = '#c4c8c9'; g.fillRect(x + 140, y + 84, 9, 84);
      sash(x, y, 256, 262, 1, '#2f2b28');
    });
  });
}
export const OPEN = (i: number): [number, number, number, number] => {
  const x = (i % 4) / 4;
  const y = i < 4 ? 0.5 : 0;
  const e = 0.002;
  return [x + e, y + e, x + 0.25 - e, y + 0.5 - e];
};

/** 店の正面（縦に4種）。0 明るい店 1 飲食店 2 シャッター 3 事務所の入口 */
export function shopfronts(k: Kit) {
  return k.m.painted('shopfront', 1024, 1024, (g, pass) => {
    const r = rng(23);
    const C = pass === 'color';
    const S = pass === 'surface';
    const goods = ['#c8443a', '#e0b23a', '#4a83b8', '#5e9c56', '#e6e2d6', '#8a5a3c', '#d98a3d'];
    const row = (j: number, fn: (y: number) => void) => { g.save(); g.beginPath(); g.rect(0, j * 256, 1024, 256); g.clip(); fn(j * 256); g.restore(); };
    const bars = (y: number, n: number, col: string) => {
      g.fillStyle = S ? 'rgb(0,90,170)' : C ? col : '#000';
      for (let i = 0; i <= n; i++) g.fillRect((1024 * i) / n - 5, y, 10, 256);
      g.fillRect(0, y, 1024, 8); g.fillRect(0, y + 244, 1024, 12);
    };
    row(0, (y) => {
      if (S) { g.fillStyle = 'rgb(0,14,60)'; g.fillRect(0, y, 1024, 256); bars(y, 8, ''); return; }
      g.fillStyle = C ? '#b4bab6' : '#e9f2f4'; g.fillRect(0, y, 1024, 256);
      g.fillStyle = C ? '#dfe5e4' : '#ffffff'; for (let i = 0; i < 9; i++) g.fillRect(20 + i * 116, y + 26, 82, 8);
      // 棚と品物。奥は暗く、品物の大きさはばらばらにする
      if (C) { const gd = g.createLinearGradient(0, y + 40, 0, y + 250); gd.addColorStop(0, 'rgba(70,74,74,.25)'); gd.addColorStop(1, 'rgba(40,42,44,.75)'); g.fillStyle = gd; g.fillRect(0, y + 40, 1024, 216); }
      for (let s = 0; s < 3; s++) for (let u = 0; u < 7; u++) {
        const [x0, base] = [30 + u * 146 + r() * 16, y + 128 + s * 44];
        g.globalAlpha = 1;
        g.fillStyle = C ? '#c9ccc8' : '#dfe6e6'; g.fillRect(x0 - 4, base, 112, 4);
        g.globalAlpha = C ? 0.78 : 0.7;
        for (let x = x0; x < x0 + 98;) { const [w, q] = [6 + r() * 16, 10 + r() * 22]; g.fillStyle = pick(r, goods); if (r() > 0.18) g.fillRect(x, base - q, w - 2, q); x += w; }
      }
      g.globalAlpha = 1;
      if (C) { const gr = g.createLinearGradient(0, y, 0, y + 256); gr.addColorStop(0, 'rgba(180,205,220,.5)'); gr.addColorStop(1, 'rgba(24,34,40,.5)'); g.fillStyle = gr; g.fillRect(0, y, 1024, 256); g.fillStyle = 'rgba(238,238,232,.9)'; for (const x of [150, 420, 800]) g.fillRect(x, y + 120, 54, 76); }
      bars(y, 8, '#8d9496');
    });
    row(1, (y) => {
      if (S) { g.fillStyle = 'rgb(0,120,0)'; g.fillRect(0, y, 1024, 256); g.fillStyle = 'rgb(0,18,60)'; g.fillRect(60, y + 40, 380, 150); g.fillRect(560, y + 20, 180, 236); return; }
      g.fillStyle = C ? '#4a3526' : '#000'; g.fillRect(0, y, 1024, 256);
      if (C) for (let i = 0; i < 90; i++) { g.fillStyle = 'rgba(20,10,4,.22)'; g.fillRect(i * 11.6, y, 2, 256); }
      for (const [x, a, w, h] of [[60, 40, 380, 150], [560, 20, 180, 236], [800, 60, 170, 110]]) {
        const gr = g.createLinearGradient(0, y + a, 0, y + a + h);
        gr.addColorStop(0, C ? '#8a6a45' : '#ffcf85'); gr.addColorStop(1, C ? '#2e241b' : '#a8662c');
        g.fillStyle = gr; g.fillRect(x, y + a, w, h);
        g.fillStyle = C ? '#2b1e15' : '#000'; for (let i = 0; i <= 4; i++) g.fillRect(x + (w * i) / 4 - 3, y + a, 6, h);
        g.fillRect(x, y + a + h * 0.5, w, 5);
      }
      if (C) { g.fillStyle = '#26406a'; for (let i = 0; i < 4; i++) g.fillRect(562 + i * 45, y + 18, 41, 62); }
    });
    row(2, (y) => {
      if (S) { g.fillStyle = 'rgb(0,120,80)'; g.fillRect(0, y, 1024, 256); return; }
      if (!C) return;
      g.fillStyle = '#a5a9a6'; g.fillRect(0, y, 1024, 256);
      for (let i = 0; i < 256; i += 9) { g.fillStyle = 'rgba(0,0,0,.22)'; g.fillRect(0, y + i, 1024, 2); g.fillStyle = 'rgba(255,255,255,.22)'; g.fillRect(0, y + i + 3, 1024, 2); }
      for (let i = 0; i < 40; i++) { g.fillStyle = `rgba(90,70,50,${r() * 0.12})`; g.fillRect(r() * 1024, y + r() * 200, 3 + r() * 26, 60); }
      g.fillStyle = '#6b6e6d'; for (const x of [0, 340, 684, 1012]) g.fillRect(x, y, 14, 256);
    });
    row(3, (y) => {
      if (S) { g.fillStyle = 'rgb(0,70,20)'; g.fillRect(0, y, 1024, 256); g.fillStyle = 'rgb(0,10,130)'; g.fillRect(40, y + 20, 560, 236); g.fillRect(700, y + 60, 260, 130); return; }
      g.fillStyle = C ? '#7b766d' : '#000'; g.fillRect(0, y, 1024, 256);
      if (C) for (let j = 0; j < 4; j++) for (let i = 0; i < 9; i++) { g.fillStyle = `rgba(0,0,0,${r() * 0.12})`; g.fillRect(i * 114, y + j * 64, 112, 62); }
      const gr = g.createLinearGradient(0, y, 0, y + 256);
      gr.addColorStop(0, C ? '#6d8089' : '#d9e6ea'); gr.addColorStop(1, C ? '#262f35' : '#6d747a');
      g.fillStyle = gr; g.fillRect(40, y + 20, 560, 236); g.fillRect(700, y + 60, 260, 130);
      g.fillStyle = C ? '#3a3f42' : '#000'; for (const x of [40, 180, 318, 326, 460, 594]) g.fillRect(x, y + 20, 7, 236);
    });
  });
}
export const FRONT = (i: number, w: number, r: () => number): [number, number, number, number] => {
  const span = Math.min(1, w / 9);
  const a = Math.round(r() * (1 - span) * 8) / 8;
  return [a, 0.752 - i * 0.25, a + span, 0.998 - i * 0.25];
};

/** 小さなタイルの壁。1 = 2m */
export function tiles(k: Kit) {
  return k.m.painted('tiles', 512, 512, (g, pass) => {
    const r = rng(3);
    if (pass === 'light') return;
    if (pass === 'surface') { g.fillStyle = 'rgb(0,112,0)'; g.fillRect(0, 0, 512, 512); return; }
    g.fillStyle = '#b9b7b0';
    g.fillRect(0, 0, 512, 512);
    for (let j = 0; j < 32; j++) for (let i = -1; i < 16; i++) {
      const v = 214 + r() * 41;
      g.fillStyle = `rgb(${v},${v - 1},${v - 4})`;
      g.fillRect(i * 32 + (j % 2) * 16 + 1, j * 16 + 1, 30, 14);
    }
  });
}

/** 横に溝の入った外壁。1 = 3m */
export function siding(k: Kit) {
  return k.m.painted('siding', 512, 512, (g, pass) => {
    const r = rng(9);
    if (pass === 'light') return;
    if (pass === 'surface') { g.fillStyle = 'rgb(0,190,0)'; g.fillRect(0, 0, 512, 512); return; }
    g.fillStyle = '#e9e9e6';
    g.fillRect(0, 0, 512, 512);
    for (let i = 0; i < 9000; i++) { g.fillStyle = r() < 0.5 ? 'rgba(0,0,0,.05)' : 'rgba(255,255,255,.16)'; g.fillRect(r() * 512, r() * 512, 2 + r() * 5, 2); }
    for (let j = 0; j < 8; j++) {
      g.fillStyle = 'rgba(0,0,0,.05)'; if (j % 2) g.fillRect(0, j * 64, 512, 64);
      g.fillStyle = 'rgba(0,0,0,.34)'; g.fillRect(0, j * 64, 512, 3);
      g.fillStyle = 'rgba(255,255,255,.5)'; g.fillRect(0, j * 64 + 3, 512, 2);
    }
    g.fillStyle = 'rgba(0,0,0,.2)'; g.fillRect(0, 0, 2, 512);
  });
}

/** 建物。正面は rot = 0 で +z を向く。w × d の中に収まる */
export function building(k: Kit, x: number, z: number, w: number, d: number, floors: number, seed: number, rot = 0, o: BuildingOptions = {}) {
  const r = rng(seed * 31 + 7);
  if (floors <= 2 && !o.shop) return house(k, x, z, w, d, rot, r, o);
  if (floors >= 5 ? r() < 0.5 : r() < 0.42) return office(k, x, z, w, d, floors, rot, r, o);
  return mansion(k, x, z, w, d, floors, rot, r, o);
}

export function faces(k: Kit, x: number, y: number, z: number, w: number, d: number, rot: number) {
  const f = (a: number, b: number) => new Face(k, x, y, z, rot + a, b);
  return { front: f(0, d / 2), right: f(Math.PI / 2, w / 2), back: f(Math.PI, d / 2), left: f(-Math.PI / 2, w / 2) };
}

function shopFloor(k: Kit, f: Face, w: number, h: number, r: () => number, shop?: BuildingOptions['shop']) {
  const kind = shop ? (/ラーメン|そば|喫茶/.test(shop[0]) ? 1 : 0) : r() < 0.45 ? 2 : 3;
  f.quad(shopfronts(k), 0, 0.12, w - 0.7, h - 0.95, 0.03, FRONT(kind, w - 0.7, r));
  f.box(k.m.solid, 0, 0, w - 0.4, 0.12, 0.1, 0x8a8781, 0, false);
  if (shop) {
    const [t, bg, fg] = shop;
    const sh = 0.78;
    const [px, , pz] = f.at(0, 0, 0.2);
    f.box(k.m.metal, 0, h - 0.84, w - 0.5, sh, 0.18, parseInt(bg.slice(1).replace(/^(.)(.)(.)$/, '$1$1$2$2$3$3'), 16));
    const [, py] = f.at(0, h - 0.84, 0);
    k.plate(t, bg, fg, px, py + 0.02, pz, f.rot, Math.min(w - 0.7, 6.4), sh - 0.04);
    if (kind === 1) for (const s of [-1, 1]) {
      const [lx, ly, lz] = f.at(s * (w * 0.2), 1.5, 0.35);
      k.b.pole(k.m.glow, lx, ly, lz, 0.13, 0.4, 0xb8412c, 0.13, 8);
    }
  } else f.box(k.m.metal, 0, h - 0.8, w - 0.5, 0.16, 0.7, 0x8d9190);
}

/** ベランダの並ぶ集合住宅 */
export function mansion(k: Kit, x: number, z: number, w: number, d: number, floors: number, rot: number, r: () => number, o: BuildingOptions) {
  const y = k.h(x, z);
  const fine = getQuality() !== 'low' && !o.plain;
  const FH = 3;
  const H = floors * FH + 0.6;
  const own = pick(r, [0xd8cfbf, 0xb98f74, 0xe4e0d6, 0x9b7a66, 0xcfd0cb, 0xc9b79c, 0x8d8b86]);
  const tone = o.wall ?? own;
  const sub = pick(r, [0xe9e6de, 0xd9d5cb, 0x6b625a, dim(tone, 0.72)]);
  const wall = r() < 0.7 ? tiles(k) : k.m.wall;
  const depth = 1.25;
  const cx = x - Math.sin(rot) * (depth / 2);
  const cz = z - Math.cos(rot) * (depth / 2);
  const f = faces(k, cx, y, cz, w, d - depth, rot);
  const per = wall === k.m.wall ? 4 : 2;
  const open = openings(k);
  const side = (q: Face, len: number, color = tone) => q.quad(wall, 0, 0, len, H, 0, [0, 0, len / per, H / per], color, true);
  side(f.front, w, sub);
  side(f.back, w);
  side(f.left, d - depth);
  side(f.right, d - depth);
  roofTop(k, cx, y + H, cz, w, d - depth, rot, dim(tone, 0.9), floors >= 4, r, fine);
  const units = Math.max(1, Math.round(w / 5.6));
  const uw = w / units;
  const glassy = r() < 0.45;
  const panel = glassy ? pick(r, [0x9fb4b6, 0xb9c4c0, 0x7f8f92]) : r() < 0.5 ? tone : sub;
  for (let i = 0; i < floors; i++) {
    const v = i * FH + (i ? 0.12 : 0.05);
    if (i === 0 && !o.home) {
      if (o.floor) o.floor(f.front, w, FH);
      else shopFloor(k, f.front, w, FH, r, o.shop);
      continue;
    }
    // 床と手すり
    if (i) f.front.box(k.m.solid, 0, i * FH - 0.08, w, 0.2, depth, dim(sub, 0.95));
    f.front.box(glassy ? k.m.glass : wall, 0, v + 0.06, w - 0.04, 0.98, 0.07, glassy ? 0xffffff : panel, depth - 0.09);
    f.front.box(k.m.metal, 0, v + 1.05, w, 0.05, 0.09, 0xb7babb, depth - 0.1, false);
    for (let u = 0; u < units; u++) {
      const c = (u + 0.5) * uw - w / 2;
      const style = r() < 0.5 ? 4 : 5;
      f.front.quad(open, c - uw * 0.22, v, Math.min(1.9, uw * 0.38), 2.05, 0.03, OPEN(style));
      f.front.quad(open, c + uw * 0.22, v, Math.min(1.9, uw * 0.38), 2.05, 0.03, OPEN(r() < 0.12 ? 3 : style));
      if (fine && r() < 0.7) acUnit(k, f.front, c, v + 0.02, 0.1);
    }
    for (let u = 0; u <= units; u++) f.front.box(k.m.solid, Math.max(-w / 2 + 0.06, Math.min(w / 2 - 0.06, u * uw - w / 2)), v, u % units ? 0.05 : 0.12, FH - 0.2, depth - 0.12, u % units ? 0xdedfdb : tone, 0);
  }
  f.front.box(k.m.solid, 0, H - 0.55, w, 0.2, depth, dim(sub, 0.95));
  // 裏側は共用廊下、横は小さな窓
  for (let i = 0; i < floors; i++) {
    const v = i * FH + 0.12;
    for (let u = 0; u < units; u++) f.back.quad(open, (u + 0.5) * uw - w / 2, v, 2.2, 2.15, 0.03, OPEN(6));
    if (i) {
      f.back.box(k.m.solid, 0, i * FH - 0.08, w, 0.18, 0.5, dim(sub, 0.95));
      f.back.box(wall, 0, v, w, 1.05, 0.08, tone, 0.44);
    }
    for (const q of [f.left, f.right]) for (const u of [-0.27, 0.12]) if (d > 7) q.quad(open, u * (d - depth), v + 0.95, u < 0 ? 0.6 : 1.3, 1.05, 0.03, OPEN(u < 0 ? 2 : r() < 0.5 ? 0 : 1));
    if (o.relief) for (const q of [f.left, f.right]) {
      if (q === (o.street === 1 ? f.right : o.street === 3 ? f.left : null)) {
        const n = Math.floor((d - depth) / 2.7);
        for (let j = 0; j < n; j++) if (Math.abs((j + 0.5) / n - 0.23) > 0.08) q.quad(open, ((j + 0.5) / n - 0.5) * (d - depth), v + 0.95, 1.5, 1.1, 0.034, OPEN(r() < 0.6 ? 0 : 1));
      }
      if (i) q.quad(k.m.solid, 0, i * FH - 0.03, d - depth, 0.07, 0.012, [0, 0, 1, 1], dim(tone, 0.72));
      if (d > 11) q.quad(open, 0.36 * (d - depth), v + 0.95, 1.3, 1.05, 0.03, OPEN(r() < 0.5 ? 0 : 1));
    }
  }
  if (fine) for (const q of [f.left, f.right]) q.box(k.m.metal, (d - depth) / 2 - 0.25, 0, 0.09, H - 0.3, 0.09, 0xa9a9a4, 0, false);
}

/** 事務所ビル・雑居ビル */
function office(k: Kit, x: number, z: number, w: number, d: number, floors: number, rot: number, r: () => number, o: BuildingOptions) {
  const y = k.h(x, z);
  const fine = getQuality() !== 'low' && !o.plain;
  const kind = floors >= 6 ? pick(r, ['band', 'curtain', 'column', 'brick'] as const) : pick(r, ['band', 'brick', 'column', 'brick'] as const);
  const [cols, rows, cw, rowsPer] = { band: [16, 8, 1.35, 1], curtain: [16, 10, 1.5, 2], column: [6, 6, 2.4, 1], brick: [6, 6, 2.5, 1] }[kind];
  const g = 3.6;
  const FH = 3.1;
  const up = (floors - 1) * FH;
  const H = g + up + 0.5;
  const m = k.m.facadePhoto(kind);
  const wallC = { band: 0xd9dbd8, curtain: 0x3c4348, column: 0x6b5c50, brick: 0xa98c78 }[kind];
  const tint = pick(r, kind === 'brick' ? [0xffffff, 0xf0e6d8, 0xd9d4d0] : [0xffffff, 0xe9eef0, 0xf4ece0]);
  const f = faces(k, x, y, z, w, d, rot);
  const blind = r() < 0.55; // 隣に面した壁には窓が少ない
  const plain = pick(r, [0xc4c0b6, 0xb1aca2, 0xd3d0c8, wallC]);
  const windows = (q: Face, len: number) => {
    const n = Math.max(1, Math.round(len / cw));
    const a = (r() * cols) | 0;
    const b = (r() * rows) | 0;
    q.quad(m, 0, g, len, up, 0, [a / cols, b / rows, (a + n) / cols, (b + (floors - 1) * rowsPer) / rows], tint, true);
  };
  windows(f.front, w);
  windows(f.back, w);
  for (const q of [f.left, f.right]) {
    if (blind) {
      q.quad(k.m.wall, 0, g, d, up, 0, [0, 0, d / 4, up / 4], plain, true);
      if (fine) for (let i = 1; i < floors; i++) q.quad(openings(k), d * 0.25, g + (i - 1) * FH + 1, 0.9, 1.1, 0.03, OPEN(2));
    } else windows(q, d);
  }
  // 1階と、屋上の縁
  for (const [q, len] of [[f.front, w], [f.back, w], [f.left, d], [f.right, d]] as const) {
    q.quad(k.m.concrete, 0, 0, len, g, 0, [0, 0, len / 3, 1], q === f.front ? dim(wallC, 0.95) : blind ? plain : wallC, true);
    q.box(k.m.solid, 0, g - 0.12, len + 0.16, 0.2, 0.1, dim(wallC, 1.05), -0.02);
    q.quad(k.m.wall, 0, g + up, len, 0.5, 0, [0, 0, len / 4, 0.12], blind && q !== f.front && q !== f.back ? plain : wallC, true);
  }
  shopFloor(k, f.front, w, g, r, o.shop);
  roofTop(k, x, y + H, z, w, d, rot, dim(wallC, 1.02), true, r, fine);
  if (!fine) return;
  // 袖看板
  if (floors >= 3 && r() < 0.75) {
    const s = r() < 0.5 ? -1 : 1;
    const n = Math.min(floors - 1, 2 + ((r() * 4) | 0));
    const u = s * (w / 2 - 0.12);
    f.front.box(k.m.metal, u, g + 0.35, 0.16, n * 1.25 + 0.1, 0.95, 0xe9e9e6, 0.12);
    for (let i = 0; i < n; i++) {
      const [t, bg, fg] = pick(r, TENANTS);
      for (const e of [-1, 1]) {
        const [px, py, pz] = f.front.at(u + e * 0.09, g + 0.4 + i * 1.25, 0.595);
        k.plate(t, bg, fg, px, py, pz, rot + (e * Math.PI) / 2, 0.88, 1.18, true);
      }
    }
  }
  if (floors >= 5 && r() < 0.4) {
    // 屋上広告
    const [t, bg, fg] = pick(r, BOARDS);
    const bw = Math.min(w - 1, 9);
    const [px, py, pz] = f.front.at(0, H + 1.4, -0.7);
    k.plate(t, bg, fg, px, py, pz, rot, bw, bw * 0.34);
    f.front.box(k.m.solid, 0, H + 1.35, bw + 0.1, bw * 0.34 + 0.1, 0.25, 0x6d7172, -1.02);
    for (let i = 0; i < 4; i++) f.front.box(k.m.metal, ((i - 1.5) * bw) / 4, H, 0.09, 1.5, 0.09, 0x7c8182, -0.92);
  }
}

export const TENANTS: [string, string, string][] = [
  ['学習塾', '#f2c230', '#1b2d5a'], ['歯科', '#ffffff', '#1f7f8a'], ['居酒屋', '#a3271f', '#fff'], ['整体院', '#2f7d4f', '#fff'], ['英会話', '#1f5fae', '#fff'], ['美容室', '#26262a', '#e8dcc4'],
  ['行政書士', '#f4f4f0', '#333'], ['珈琲', '#4a2f20', '#f0dfc2'], ['囲碁', '#efe6cf', '#2a2a2a'], ['旅行', '#e4692c', '#fff'], ['眼科', '#eaf4fa', '#1d5fa5'], ['司法書士', '#22405f', '#fff'],
];
const BOARDS: [string, string, string][] = [['みどり不動産', '#1f7a4a', '#fff'], ['さくら保険', '#f6e3e8', '#b03a5b'], ['ひまわり学園', '#f7c52c', '#2a2a2a'], ['あおぞら銀座店', '#1d62b0', '#fff']];

export function acUnit(k: Kit, f: Face, u: number, v: number, out: number) {
  f.box(k.m.metal, u, v, 0.78, 0.56, 0.28, 0xdedfda, out);
  const m = k.m.sign('acfan', 128, 96, (g) => {
    g.fillStyle = '#dcddd8'; g.fillRect(0, 0, 128, 96);
    g.fillStyle = '#3b3e40'; g.beginPath(); g.arc(50, 48, 38, 0, 7); g.fill();
    g.strokeStyle = '#c5c7c3'; g.lineWidth = 2;
    for (let i = 6; i < 40; i += 6) { g.beginPath(); g.arc(50, 48, i, 0, 7); g.stroke(); }
  });
  f.quad(m, u, v + 0.02, 0.74, 0.52, out + 0.285, [0, 0, 1, 1]);
}

export function roofTop(k: Kit, x: number, y: number, z: number, w: number, d: number, rot: number, color: number, tall: boolean, r: () => number, fine: boolean, cover?: number) {
  const S = k.m.concrete;
  const f = faces(k, x, y, z, w, d, rot);
  k.b.poly(S, [f.front.at(-w / 2, -0.35, 0), f.front.at(w / 2, -0.35, 0), f.back.at(-w / 2, -0.35, 0), f.back.at(w / 2, -0.35, 0)], { color: 0x8d8f8c, cast: true });
  // 防水した床。色は、空から見た写真に合わせる
  if (cover !== undefined) {
    const a = SKIN.proof * STEP + 20;
    k.b.poly(k.m.street().wall, [f.front.at(-w / 2, -0.33, -0.15), f.front.at(w / 2, -0.33, -0.15), f.back.at(-w / 2, -0.33, -0.15), f.back.at(w / 2, -0.33, -0.15)], { color: cover, uvs: [[a, 0], [a + w, 0], [a + w, d], [a, d]] });
  }
  for (const [q, len] of [[f.front, w], [f.back, w], [f.left, d], [f.right, d]] as const) {
    q.box(S, 0, -0.42, len, 0.5, 0.18, dim(color, 0.92), -0.18);
    q.box(k.m.metal, 0, 0.08, len + 0.06, 0.05, 0.26, 0xb1b4b3, -0.22, false);
  }
  if (tall) {
    const u = (r() - 0.5) * w * 0.35;
    f.back.box(k.m.wall, u, -0.35, 3, 2.5, 2.6, color, -Math.min(d * 0.5, 3.4));
    if (fine) {
      const [px, py, pz] = f.back.at(-u - w * 0.18, -0.3, -d * 0.4);
      if (r() < 0.55) {
        k.b.pole(k.m.metal, px, py + 0.9, pz, 0.85, 1.6, 0xd4d3c6, 0.85, 14);
        for (const s of [-0.5, 0.5]) for (const t of [-0.5, 0.5]) k.b.pole(k.m.metal, px + s, py, pz + t, 0.05, 0.9, 0x8d9191, 0.05, 5);
      } else for (let i = 0; i < 3; i++) f.back.box(k.m.metal, -u - w * 0.18 + (i - 1) * 1.15, -0.35, 0.95, 1.15, 0.8, 0xc6c9c6, -d * 0.45);
      const [ax, ay, az] = f.back.at(u + 0.8, 2.1, -1.8);
      k.b.pole(k.m.metal, ax, ay, az, 0.025, 2.6, 0x9da1a1, 0.02, 4);
      for (let i = 0; i < 4; i++) k.b.beam(k.m.metal, [ax - 0.4, ay + 1.6 + i * 0.22, az], [ax + 0.4, ay + 1.6 + i * 0.22, az], 0.02, 0x9da1a1, false);
    }
  }
}

/** 二階建ての一戸建て */
export function house(k: Kit, x: number, z: number, w: number, d: number, rot: number, r: () => number, o: BuildingOptions) {
  const y = k.h(x, z);
  const fine = getQuality() !== 'low' && !o.plain;
  const old = o.coat?.old ?? r() < 0.4;
  const walls = old ? [0xd9cfb8, 0xcfc6b2, 0xe0dccf, 0xc4b59a] : [0xeeece6, 0xd8d3c8, 0xb9b4aa, 0xe6dfd0, 0x8f8a84, 0xcdd2d2];
  const tint = pick(r, walls);
  const color = o.coat?.up.color ?? tint;
  const spare = old ? dim(color, 0.96) : pick(r, [0x5b4a3e, 0x3f444a, 0x8a6a50, dim(color, 0.8), 0xf0eee8]);
  const accent = o.coat?.accent.color ?? spare;
  const { coat } = o;
  // 着せ方が決まっていれば、細かい部品のほかは街並みの材質で描く
  const M = o.coat ? k.m.solid : old ? k.m.wall : siding(k);
  const per = old ? 4 : 3;
  const back = 1.1;
  const H = 5.8;
  const bw = w - 0.6;
  const bd = d - back;
  const cx = x - Math.sin(rot) * (back / 2);
  const cz = z - Math.cos(rot) * (back / 2);
  const f = faces(k, cx, y, cz, bw, bd, rot);
  const open = openings(k);
  for (const [q, len] of [[f.front, bw], [f.back, bw], [f.left, bd], [f.right, bd]] as const) {
    if (coat) {
      // 1階と2階で材質が違えば、境目に帯を回す
      const cut = coat.low === coat.up ? 0 : 2.85;
      if (cut) {
        skinQuad(k, q, 0, 0, len, cut, 0, coat.low.fin, coat.low.color, true);
        q.box(k.m.metal, 0, cut - 0.06, len + 0.06, 0.12, 0.03, dim(coat.up.color, 0.8), 0, false);
      }
      skinQuad(k, q, 0, cut, len, H - cut, 0, coat.up.fin, color, true);
    } else q.quad(M, 0, 0, len, H, 0, [0, 0, Math.round(len / per * 2) / 2, H / per], color, true);
    q.box(k.m.concrete, 0, 0, len + 0.04, 0.42, 0.03, 0xa9a7a0, 0, false);
  }
  /** 壁と同じ仕上げの箱 */
  const slab = (q: Face, u: number, v: number, w: number, h: number, depth: number, c: Paint, out = 0) => (coat ? skinBox(k, q, u, v, w, h, depth, out, c.fin, c.color) : q.box(M, u, v, w, h, depth, c.color, out));
  const deco: Paint = coat?.accent ?? { fin: SKIN.plaster, color: accent };
  // 屋根
  const hip = r() < 0.5;
  const shed = !old && !hip && r() < 0.35;
  const top: Top = o.top ?? { kind: hip ? 'hip' : shed ? 'shed' : 'gable', rise: 0, eave: 0, ridge: 0, high: 2, real: false, frame: 1, step: null };
  const roofC = o.roof ?? (old ? pick(r, [0x9a9ea3, 0x8b8f96, 0xa66a50]) : pick(r, [0x55585c, 0x6b5a50, 0x4a4f58, 0x6f7072]));
  const rise = top.kind === 'flat' ? 0 : riseOf(top, bw, bd, old ? 0.46 : 0.36);
  const run = top.kind === 'gable' ? bd / 2 : top.kind === 'across' ? bw / 2 : top.kind === 'hip' ? Math.min(bw, bd) / 2 : top.high % 2 ? bw : bd;
  const tile = coat ? roofSkin(r, old, roofC, rise / run) : undefined;
  if (top.kind === 'flat') roofTop(k, cx, y + H, cz, bw, bd, rot, dim(color, 0.95), false, r, false, coat && roofC);
  else pitched(k, cx, y + H, cz, bw, bd, rot, {
    kind: top.kind, ridge: top.ridge, high: top.high, rise, eave: top.kind === 'shed' ? 0.35 : 0.5, color: roofC, mat: k.m.roof, fin: tile,
    wall: coat ? k.m.street().wall : M, wallColor: color, wallUv: (u, v) => (coat ? [coat.up.fin * STEP + 60 + u, H + v] : [u / per, (H + v) / per]), trim: old ? 0x5d564e : dim(accent, 1.05), low: getQuality() === 'low',
  });
  const F = f.front;
  const side = r() < 0.5 ? -1 : 1;
  const form = o.top ? (old ? pick(r, [0, 1, 1]) : pick(r, [0, 2, 2, 3])) : 0;
  if (form === 0) {
    // 正面：玄関と、掃き出し窓、二階のベランダ
    const pw = bw * 0.46;
    const pu = side * (bw / 2 - pw / 2);
    slab(F, pu, 2.75, pw, 1.15, 0.1, deco, back - 0.12);
    F.box(k.m.solid, pu, 2.6, pw, 0.2, back, dim(accent, 0.95));
    for (const q of [-1, 1]) F.box(M, pu + (q * (pw - 0.1)) / 2, 2.75, 0.1, 1.15, back - 0.1, accent);
    F.box(k.m.metal, pu, 3.9, pw + 0.04, 0.05, 0.16, 0xc3c6c6, back - 0.15, false);
    F.box(k.m.solid, pu + side * (pw / 2 - 0.09), 0, 0.16, 2.6, 0.16, accent, back - 0.2);
    F.quad(open, pu, 0.16, 1.15, 2.2, 0.03, OPEN(7));
    F.box(k.m.concrete, pu, 0, 2, 0.16, back - 0.1, 0xb5b1a6, 0, false);
    F.quad(open, pu, 2.85, 1.75, 2, 0.03, OPEN(4));
    F.quad(open, -side * (bw / 2 - bw * 0.27), 0.42, Math.min(2.5, bw * 0.34), 1.95, 0.04, OPEN(r() < 0.25 ? 3 : 5));
    F.quad(open, -side * (bw / 2 - bw * 0.27), 3.75, Math.min(1.7, bw * 0.24), 1.1, 0.04, OPEN(r() < 0.5 ? 0 : 1));
    F.box(k.m.metal, -side * (bw / 2 - bw * 0.27), 3.68, Math.min(1.8, bw * 0.26), 0.06, 0.1, 0xc9cccc, 0, false);
  } else if (form === 1) {
    // 1階が前へ出て、その上に小さな屋根がかかる
    const out = back - 0.1;
    const g = faces(k, cx, y, cz, bw, bd + out * 2, rot);
    const v = 2.72;
    const base = coat?.low;
    if (base) skinQuad(k, g.front, 0, 0, bw, v, 0, base.fin, base.color, true);
    else g.front.quad(M, 0, 0, bw, v, 0, [0, 0, bw / per, v / per], color, true);
    for (const e of [-1, 1]) {
      const p = [F.at((e * bw) / 2, 0, e > 0 ? out : 0), F.at((e * bw) / 2, 0, e > 0 ? 0 : out), F.at((e * bw) / 2, e > 0 ? v + 0.4 : v, e > 0 ? 0 : out), F.at((e * bw) / 2, e > 0 ? v : v + 0.4, e > 0 ? out : 0)];
      const s = base ? base.fin * STEP + 20 : 0;
      const l = base ? 1 : per;
      k.b.poly(base ? k.m.street().wall : M, p, { color: base?.color ?? color, cast: true, uvs: [[s, 0], [s + out / l, 0], [s + out / l, v / l], [s, v / l]] });
    }
    const w2 = bw / 2 + 0.3;
    const e0 = tile === undefined ? 0 : tile * STEP + 20;
    const l0 = tile === undefined ? 3.4 : 1;
    k.b.poly(tile === undefined ? k.m.roof : k.m.street().wall, [F.at(-w2, v - 0.1, out + 0.35), F.at(w2, v - 0.1, out + 0.35), F.at(w2, v + 0.42, 0), F.at(-w2, v + 0.42, 0)], { color: roofC, cast: true, uvs: [[e0, 0], [e0 + (w2 * 2) / l0, 0], [e0 + (w2 * 2) / l0, 1.53 / l0], [e0, 1.53 / l0]] });
    k.b.poly(k.m.solid, [F.at(-w2, v - 0.14, 0), F.at(w2, v - 0.14, 0), F.at(w2, v - 0.14, out + 0.35), F.at(-w2, v - 0.14, out + 0.35)], { color: 0xb8b2a4 });
    k.b.beam(k.m.metal, F.at(-w2, v - 0.12, out + 0.38), F.at(w2, v - 0.12, out + 0.38), 0.11, 0x5d564e);
    const pu = side * (bw / 2 - Math.min(1.4, bw * 0.24));
    g.front.quad(open, pu, 0.12, 1.5, 2.15, 0.03, OPEN(7));
    g.front.box(k.m.concrete, pu, 0, 1.8, 0.12, 0.35, 0xb5b1a6, 0, false);
    const ww = Math.min(2.6, bw * 0.4);
    g.front.quad(open, -side * (bw / 2 - ww / 2 - 0.5), 0.35, ww, 1.95, 0.04, OPEN(r() < 0.35 ? 3 : 5));
    for (const e of bw > 6 ? [-1, 1] : [0]) {
      const u = e * bw * 0.24;
      F.quad(open, u, 3.72, 1.75, 1.2, 0.04, OPEN(r() < 0.3 ? 3 : 0));
      // 雨戸の箱と、手すり
      if (fine) F.box(k.m.metal, u + 1.18, 3.68, 0.55, 1.28, 0.14, 0x9a8f7c);
      F.box(k.m.metal, u, 4.05, 1.9, 0.05, 0.05, 0x77706a, 0.2, false);
      F.box(k.m.metal, u, 3.8, 1.9, 0.05, 0.05, 0x77706a, 0.2, false);
    }
  } else if (form === 2) {
    // 新しい家：平らな正面に、色の違う縦の壁と、薄いひさし
    const aw = Math.max(1.9, bw * 0.34);
    const au = side * (bw / 2 - aw / 2);
    const out = 0.45;
    slab(F, au, 0, aw, H - 0.05, out, deco, 0);
    const G = (u: number, v: number, w: number, h: number, i: number) => F.quad(open, u, v, w, h, out + 0.03, OPEN(i));
    G(au, 0.16, Math.min(1.15, aw - 0.4), 2.2, 7);
    F.box(k.m.metal, au, 2.52, aw + 0.1, 0.1, 0.75, 0x3d4042, out);
    F.box(k.m.concrete, au, 0, Math.min(aw, 1.9), 0.16, 0.8, 0xb5b1a6, out, false);
    G(au, 3.7, Math.min(0.75, aw - 0.6), 1.35, 2);
    const cu = -side * (aw / 2);
    const cw = bw - aw;
    F.quad(open, cu, 0.42, Math.min(2.5, cw * 0.7), 1.95, 0.04, OPEN(r() < 0.4 ? 3 : 5));
    // 2階のベランダは、棒の手すりか、壁のまま
    if (cw > 2.4) {
      const bright = r() < 0.5;
      F.quad(open, cu, 2.95, Math.min(1.75, cw * 0.6), 2, 0.03, OPEN(4));
      slab(F, cu, 2.75, cw - 0.1, 0.14, back - 0.15, deco);
      if (bright) F.box(k.m.metal, cu, 2.95, cw - 0.1, 0.72, 0.06, 0xdfe3e4, back - 0.22);
      else slab(F, cu, 2.89, cw - 0.1, 0.95, 0.06, deco, back - 0.22);
      F.box(k.m.metal, cu, 3.86, cw - 0.06, 0.05, 0.1, 0xb9bcbc, back - 0.24, false);
      for (const e of [-1, 1]) F.box(bright ? k.m.metal : M, cu + e * (cw / 2 - 0.08), 2.89, 0.06, 0.95, back - 0.2, bright ? 0xc9cdce : accent);
    }
  } else {
    // 1階の一部を車庫にした家。上の階が前へ張り出す
    const gw = Math.min(2.9, bw * 0.55);
    const gu = side * (bw / 2 - gw / 2);
    const out = back - 0.1;
    slab(F, 0, 2.7, bw, H - 2.72, out, deco, 0);
    const G = (u: number, v: number, w: number, h: number, i: number) => F.quad(open, u, v, w, h, out + 0.03, OPEN(i));
    F.quad(open, gu, 0.05, gw - 0.3, 2.35, 0.04, OPEN(3));
    for (const e of [-1, 1]) slab(F, e * (bw / 2 - 0.14), 0, 0.28, 2.72, 0.28, deco, out - 0.28);
    F.quad(open, -side * (gw / 2), 0.16, Math.min(1.1, bw - gw - 0.4), 2.2, 0.03, OPEN(7));
    const n = Math.max(1, Math.round(bw / 2.6));
    for (let i = 0; i < n; i++) G(((i + 0.5) / n - 0.5) * bw, r() < 0.5 ? 3.75 : 3.3, r() < 0.4 ? 0.8 : 1.6, r() < 0.5 ? 1.2 : 1.6, r() < 0.5 ? 0 : 1);
  }
  for (const [q, len] of [[f.left, bd], [f.right, bd], [f.back, bw]] as const) {
    const n = Math.max(2, Math.round(len / 2.8));
    for (let i = 0; i < n; i++) for (const v of [1.15, 3.85]) {
      if (r() < 0.3) continue;
      const small = r() < 0.35;
      q.quad(open, ((i + 0.5) / n - 0.5) * len, v, small ? 0.65 : 1.55, small ? 0.75 : 1.05, 0.035, OPEN(small ? 2 : r() < 0.15 ? 3 : r() < 0.5 ? 0 : 1));
    }
  }
  if (!fine) return;
  for (const q of [f.left, f.right]) {
    if (r() < 0.8) acUnit(k, q, (r() - 0.5) * bd * 0.5, 0.1, 0.12);
    q.box(k.m.metal, bd / 2 - 0.12, 0.1, 0.07, H - 0.2, 0.07, old ? 0x6a6259 : 0xd3d3cf, 0, false);
  }
}

/** スーパーマーケット（駐車場の北側。正面は +z） */
export function market(k: Kit) {
  const x = 0;
  const z = -43;
  const y = 0.13;
  const [w, d, H] = [78, 7, 7];
  const r = rng(41);
  const f = faces(k, x, y, z, w, d, 0);
  const m = siding(k);
  for (const [q, len] of [[f.front, w], [f.left, d], [f.right, d]] as const) q.quad(m, 0, 0, len, H, 0, [0, 0, len / 3, H / 3], 0xf0ece2, true);
  roofTop(k, x, y + H, z, w, d, 0, 0xd9d4c6, false, r, true);
  f.front.box(k.m.metal, 0, 5.02, w + 0.1, 2.06, 0.12, 0xb9482f);
  f.front.box(k.m.metal, 0, 6.9, w + 0.14, 0.16, 0.2, 0xe9e6dc);
  const shop = shopfronts(k);
  for (let i = 0; i < 7; i++) {
    const u = -27 + i * 9;
    if (i === 3) f.front.quad(shop, u, 0.06, 5.4, 2.9, 0.05, FRONT(3, 5.4, () => 0));
    else f.front.quad(shop, u, 0.5, 8.3, 2.7, 0.05, FRONT(0, 8.3, r));
    f.front.box(k.m.wall, u - 4.5, 0, 0.6, 5, 0.14, 0xb98a6a);
  }
  f.front.box(k.m.wall, 31.5, 0, 0.6, 5, 0.14, 0xb98a6a);
  // ひさしと柱、積んだ箱
  f.front.box(k.m.metal, 0, 3.55, 62, 0.28, 2.6, 0xe6e4dc);
  f.front.box(k.m.metal, 0, 3.6, 62.1, 0.18, 0.06, 0xb9482f, 2.6);
  for (let i = 0; i < 8; i++) k.b.pole(k.m.metal, -30 + i * 8.57, y, z + d / 2 + 2.3, 0.09, 3.45, 0xd9dbd9, 0.09, 10);
  for (let i = 0; i < 22; i++) {
    const u = -29 + r() * 58;
    if (Math.abs(u) < 4) continue;
    f.front.box(k.m.solid, u, 0, 0.55, 0.35 + ((r() * 3) | 0) * 0.32, 0.42, pick(r, [0x3f7fb5, 0x4f9a5a, 0xc9a24a, 0xb5543a]), 0.12);
  }
  for (const u of [-20, 14, 24]) k.vending(u, y, z + d / 2 + 0.5, 0, pick(r, [0xc4342c, 0xf0f0ee, 0x2c5fa6]));
}

/** 教習所の校舎。コースの南側に建ち、正面は北（-z）を向く */
export function schoolHouse(k: Kit) {
  const [w, d] = [34, 7];
  const y = 0;
  const f = faces(k, 0, y, 52.5, w, d, Math.PI);
  const r = rng(2);
  const open = openings(k);
  const H = 6.9;
  for (const [q, len] of [[f.front, w], [f.back, w], [f.left, d], [f.right, d]] as const) q.quad(k.m.wall, 0, 0, len, H, 0, [0, 0, len / 4, H / 4], 0xe9e4d6, true);
  f.front.box(k.m.wall, 0, 3.05, w + 0.08, 0.5, 0.08, 0xb8463a);
  f.front.box(k.m.wall, 0, 6.4, w + 0.08, 0.5, 0.08, 0xd3cdbd);
  roofTop(k, 0, y + H, 52.5, w, d, Math.PI, 0xd9d4c6, false, r, true);
  const shop = shopfronts(k);
  f.front.quad(shop, 0, 0.12, 8, 2.75, 0.05, FRONT(3, 8, () => 0));
  for (let i = 0; i < 9; i++) {
    const u = -15 + i * 3.75;
    f.front.box(k.m.wall, u - 1.875, 0, 0.35, H - 0.5, 0.16, 0xdad4c4);
    f.front.quad(open, u, 4.05, 2.7, 1.7, 0.04, OPEN(i % 3 ? 0 : 1));
    if (Math.abs(u) > 4.5) f.front.quad(open, u, 0.75, 2.7, 1.9, 0.04, OPEN(i % 2 ? 4 : 1));
  }
  // 車寄せの屋根
  f.front.box(k.m.metal, 0, 3.2, 36, 0.2, 2.6, 0xe4e2da);
  f.front.box(k.m.metal, 0, 3.17, 36.1, 0.26, 0.06, 0xb8463a, 2.6);
  for (let i = 0; i < 7; i++) {
    const [px, py, pz] = f.front.at(-16.5 + i * 5.5, 0, 2.4);
    k.b.pole(k.m.metal, px, py, pz, 0.07, 3.2, 0xc9ccca, 0.07, 10);
  }
  const [px, , pz] = f.front.at(0, 0, 0.02);
  k.plate('みどり自動車教習所', '#f3f1ea', '#1f5f46', px, H - 0.35, pz, Math.PI, 11, 1.3);
}

/** 郊外の家の敷地：砂利の庭、ブロック塀、庭木。塀の当たり判定に使う [x, z, 長さの半分, 向き] を返す */
export function homestead(k: Kit, x: number, z: number, rot: number, seed: number): [number, number, number, number][] {
  const r = rng(seed * 17 + 3);
  const c = Math.cos(rot);
  const s = Math.sin(rot);
  const [W, D] = [8, 7.4];
  const at = (u: number, v: number): [number, number] => [x + u * c + v * s, z - u * s + v * c];
  const P = (u: number, v: number, up: number): P3 => { const [a, b] = at(u, v); return [a, k.h(a, b) + up, b]; };
  const N = 5;
  for (let i = 0; i < N; i++) for (let j = 0; j < N; j++) {
    const [u0, u1, v0, v1] = [-W + (2 * W * i) / N, -W + (2 * W * (i + 1)) / N, -D + (2 * D * j) / N, -D + (2 * D * (j + 1)) / N];
    k.b.poly(k.m.gutter, [P(u0, v1, 0.05), P(u1, v1, 0.05), P(u1, v0, 0.05), P(u0, v0, 0.05)], { color: 0xa79d88, normal: [0, 1, 0] });
  }
  const out: [number, number, number, number][] = [];
  const side = r() < 0.5 ? -1 : 1;
  const wall = (u0: number, v0: number, u1: number, v1: number, hedge: boolean) => {
    const len = Math.hypot(u1 - u0, v1 - v0);
    const n = Math.max(1, Math.round(len / 3));
    const yaw = rot + (u1 !== u0 ? Math.PI / 2 : 0);
    for (let i = 0; i < n; i++) {
      const [px, pz] = at(u0 + ((u1 - u0) * (i + 0.5)) / n, v0 + ((v1 - v0) * (i + 0.5)) / n);
      if (hedge) k.hedge(px, pz, yaw, len / n, 0.7, 1.15);
      else {
        const y = k.h(px, pz);
        k.b.box(k.m.concrete, px, y - 0.3, pz, 0.14, 1.35, len / n + 0.02, { rot: yaw, color: 0xb4b2aa });
        k.b.box(k.m.concrete, px, y + 1.05, pz, 0.2, 0.07, len / n + 0.02, { rot: yaw, color: 0x9b9992 });
      }
    }
    const [mx, mz] = at((u0 + u1) / 2, (v0 + v1) / 2);
    out.push([mx, mz, len / 2, yaw]);
  };
  const green = r() < 0.4;
  wall(-W, -D, W, -D, green);
  wall(-W, -D, -W, D, green);
  wall(W, -D, W, D, false);
  wall(side * W, D, -side * 1.5, D, green);
  for (let i = 0; i < 4; i++) {
    const [a, b] = at(side * (2 + r() * 5), D - 0.8 - r() * 0.8);
    k.shrub(a, b, 0.55 + r() * 0.5, r);
  }
  const [tx, tz] = at(side * (W - 1.2), D - 1.4);
  k.tree(tx, tz, 0.72 + r() * 0.3, r);
  return out;
}

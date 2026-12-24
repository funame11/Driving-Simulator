import { Face, FRONT, shopfronts, TENANTS } from './buildings';
import type { Kit } from './kit';
import { rng } from './materials';

/** 大通りに面した店の正面（縦に4種）。0 飾り窓 1 石の柱と大きなガラス 2 明るい売り場 3 ビルの入口 */
function boutiques(k: Kit) {
  return k.m.painted('boutique', 1024, 1024, (g, pass) => {
    const r = rng(41);
    const C = pass === 'color';
    const S = pass === 'surface';
    const row = (j: number, fn: (y: number) => void) => { g.save(); g.beginPath(); g.rect(0, j * 256, 1024, 256); g.clip(); fn(j * 256); g.restore(); };
    /** ガラスの奥の、明かりのついた室内 */
    const room = (x: number, y: number, w: number, h: number, hi: string, lo: string) => {
      if (S) { g.fillStyle = 'rgb(0,14,70)'; g.fillRect(x, y, w, h); return; }
      const gr = g.createLinearGradient(0, y, 0, y + h);
      gr.addColorStop(0, hi);
      gr.addColorStop(1, lo);
      g.fillStyle = gr;
      g.fillRect(x, y, w, h);
      g.fillStyle = C ? 'rgba(255,244,220,.75)' : '#fff6e0';
      for (let i = x + 22; i < x + w - 10; i += 46) { g.beginPath(); g.arc(i, y + 12, 5, 0, 7); g.fill(); }
      if (!C) return;
      // 向かいの空と建物の映り込み
      g.fillStyle = 'rgba(190,212,226,.13)';
      g.beginPath(); g.moveTo(x, y); g.lineTo(x + w * 0.62, y); g.lineTo(x + w * 0.3, y + h); g.lineTo(x, y + h); g.fill();
    };
    const frame = (x: number, y: number, w: number, h: number, t: number, col: string) => {
      g.fillStyle = S ? 'rgb(0,80,180)' : C ? col : '#000';
      g.fillRect(x, y, w, t); g.fillRect(x, y + h - t, w, t); g.fillRect(x, y, t, h); g.fillRect(x + w - t, y, t, h);
    };
    const wall = (y: number, col: string, joint: string) => {
      g.fillStyle = S ? 'rgb(0,110,0)' : C ? col : '#000';
      g.fillRect(0, y, 1024, 256);
      if (!C) return;
      for (let i = 0; i < 260; i++) { g.fillStyle = r() < 0.5 ? 'rgba(255,255,255,.06)' : 'rgba(0,0,0,.07)'; g.fillRect(r() * 1024, y + r() * 256, 4 + r() * 40, 2); }
      g.fillStyle = joint;
      for (let j = 0; j < 256; j += 64) g.fillRect(0, y + j, 1024, 2);
    };
    /** 服を着せた人形 */
    const figure = (x: number, y: number, s: number, col: string) => {
      if (S) return;
      g.fillStyle = C ? '#d9cfc0' : '#e9d9bd';
      g.beginPath(); g.ellipse(x, y - 112 * s, 8 * s, 10 * s, 0, 0, 7); g.fill();
      g.fillRect(x - 3 * s, y - 104 * s, 6 * s, 10 * s);
      g.fillStyle = col;
      g.beginPath(); g.moveTo(x - 17 * s, y - 95 * s); g.lineTo(x + 17 * s, y - 95 * s); g.lineTo(x + 10 * s, y - 62 * s); g.lineTo(x + 20 * s, y - 22 * s); g.lineTo(x - 20 * s, y - 22 * s); g.lineTo(x - 10 * s, y - 62 * s); g.fill();
      g.fillStyle = C ? '#3a332d' : '#4a3c2c';
      g.fillRect(x - 8 * s, y - 22 * s, 5 * s, 22 * s); g.fillRect(x + 3 * s, y - 22 * s, 5 * s, 22 * s);
    };
    const tone = ['#7d2f34', '#23303f', '#d8cdb8', '#5d6b57', '#b08a4e', '#e8e4dc', '#30302f'];
    row(0, (y) => {
      wall(y, '#2f2e2d', 'rgba(0,0,0,.4)');
      for (let i = 0; i < 4; i++) {
        const x = i * 256 + 18;
        room(x, y + 18, 220, 206, C ? '#c9b48f' : '#ffdf9f', C ? '#54463a' : '#a87c48');
        if (!S) { g.fillStyle = C ? '#e6dfd2' : '#f2dfb8'; g.fillRect(x + 14, y + 204, 192, 14); }
        for (let n = 0; n < 2; n++) figure(x + 62 + n * 94, y + 204, 1.05, tone[(r() * 7) | 0]);
        frame(x, y + 18, 220, 206, 5, '#a08555');
      }
    });
    row(1, (y) => {
      wall(y, '#cfc7b8', 'rgba(60,50,40,.35)');
      for (let i = 0; i < 3; i++) {
        const x = i * 341 + 34;
        room(x, y + 10, 274, 246, C ? '#a6a294' : '#fff0cf', C ? '#33302c' : '#8f7350');
        if (!S) for (let n = 0; n < 5; n++) { g.fillStyle = tone[(r() * 7) | 0]; const w = 20 + r() * 26; g.fillRect(x + 14 + n * 52, y + 176 - r() * 40, w, 60); }
        if (i === 1) for (const q of [92, 137, 182]) { g.fillStyle = S ? 'rgb(0,80,190)' : C ? '#2b2a29' : '#000'; g.fillRect(x + q, y + 10, 5, 246); }
        frame(x, y + 10, 274, 250, 6, '#3a3734');
      }
    });
    row(2, (y) => {
      g.fillStyle = S ? 'rgb(0,60,60)' : C ? '#e4e3df' : '#000';
      g.fillRect(0, y, 1024, 256);
      room(10, y + 8, 1004, 236, C ? '#dcdcd4' : '#ffffff', C ? '#71706b' : '#c9c2b2');
      if (!S) for (let i = 0; i < 26; i++) { g.fillStyle = tone[(r() * 7) | 0]; g.globalAlpha = 0.85; g.fillRect(20 + i * 38, y + 122 + r() * 40, 26, 70); g.globalAlpha = 1; }
      if (!S) { g.fillStyle = C ? '#f1efe8' : '#fff'; for (let i = 0; i < 6; i++) g.fillRect(30 + i * 170, y + 196, 110, 10); }
      for (let i = 0; i <= 6; i++) { g.fillStyle = S ? 'rgb(0,70,190)' : C ? '#b9bcbb' : '#000'; g.fillRect(i * 169, y, 6, 256); }
    });
    row(3, (y) => {
      wall(y, '#6d6862', 'rgba(0,0,0,.32)');
      room(300, y + 14, 420, 242, C ? '#bcb4a2' : '#ffeac4', C ? '#4a4640' : '#9a8262');
      if (!S) { g.fillStyle = C ? '#8b847a' : '#c8b48c'; g.fillRect(330, y + 60, 120, 110); }
      for (const x of [300, 404, 506, 514, 616, 714]) { g.fillStyle = S ? 'rgb(0,70,190)' : C ? '#9da1a2' : '#000'; g.fillRect(x, y + 14, 6, 242); }
      if (!S) { g.fillStyle = C ? '#d6d2c6' : '#fff0d0'; g.fillRect(800, y + 70, 120, 90); g.fillStyle = C ? '#55524c' : '#7a6a50'; for (let i = 0; i < 6; i++) g.fillRect(810, y + 80 + i * 13, 60 + r() * 40, 5); }
    });
  });
}

/** 帯に入れる言葉。実在の店の名前は使わない */
const NAMES: [string, string][] = [
  ['BOUTIQUE', '#efe6d0'], ['JEWELRY', '#d9c28a'], ['GALLERY', '#ffffff'], ['CAFE', '#f3e4c8'], ['画廊', '#efe6d0'], ['時計', '#d9c28a'], ['洋服店', '#ffffff'], ['文具', '#ffffff'],
  ['和菓子', '#f0e2c0'], ['呉服', '#efe6d0'], ['TAILOR', '#d9c28a'], ['BAR', '#e8c98a'], ['PARFUM', '#ffffff'], ['宝飾', '#d9c28a'], ['洋食', '#f3e4c8'], ['靴', '#ffffff'],
];

export interface Base {
  x0: number;
  z0: number;
  x1: number;
  z1: number;
  /** 壁の高さ */
  h: number;
  /** 大通りに面しているか */
  main: boolean;
}

/** 上空の写真ではつぶれてしまう1階を、店先として作り直す。壁の写真のすぐ手前に重ねる */
export function storefronts(k: Kit, list: Base[], busy: (x: number, z: number) => boolean) {
  const r = rng(404);
  for (const q of list) {
    const dx = q.x1 - q.x0;
    const dz = q.z1 - q.z0;
    const len = Math.hypot(dx, dz);
    if (len < 1.6) continue;
    const rot = Math.atan2(-dz, dx);
    const n = Math.max(1, Math.round(len / (q.main ? 8 : 6)));
    const w = len / n;
    const kindOf = () => (q.main ? [0, 0, 1, 1, 2, 3][(r() * 6) | 0] : -1);
    const body = q.main ? [0xb9b2a5, 0x35383b, 0xd4cfc4, 0x5c5650, 0x8f8a82][(r() * 5) | 0] : [0x8a8781, 0x4a4643, 0xb3ada1, 0x6f6a63][(r() * 4) | 0];
    const H = Math.min(q.main ? 3.9 : 3.3, q.h - 0.3);
    const kind = kindOf();
    for (let i = 0; i < n; i++) {
      const t = (i + 0.5) / n;
      const x = q.x0 + dx * t;
      const z = q.z0 + dz * t;
      const f = new Face(k, x, k.h(x, z), z, rot, 0.04);
      const small = w < 3.2;
      const glass = H - 0.62;
      if (q.main) {
        const j = small ? 1 : i && r() < 0.35 ? kindOf() : kind;
        const span = Math.min(1, w / (j === 3 ? 8 : 9));
        const a = j === 3 ? (1 - span) / 2 : Math.round(r() * (1 - span) * 4) / 4;
        f.quad(boutiques(k), 0, 0.1, w - 0.16, glass, 0, [a, 0.752 - j * 0.25, a + span, 0.998 - j * 0.25]);
      } else {
        const j = [0, 1, 1, 2, 3, 3][(r() * 6) | 0];
        f.quad(shopfronts(k), 0, 0.1, w - 0.16, glass, 0, FRONT(j, w, r));
        if (j === 1 && w > 4) for (const s of [-1, 1]) {
          const [lx, ly, lz] = f.at(s * w * 0.2, 1.75, 0.2);
          k.b.pole(k.m.glow, lx, ly, lz, 0.12, 0.36, 0xb8412c, 0.12, 8);
        }
      }
      f.box(k.m.solid, 0, 0, w, 0.1, 0.07, 0x77746e, 0, false);
      f.box(k.m.wall, -w / 2 + 0.05, 0.1, 0.24, glass, 0.09, body, 0, false);
      // 店の名前が入る帯と、ひさし
      f.box(k.m.wall, 0, H - 0.52, w, 0.52, 0.14, body, 0, false);
      const u = r();
      if (w > 3 && u < 0.3) f.box(k.m.metal, 0, H - 0.6, w - 0.5, 0.09, 1.0, 0x5c6062);
      else if (w > 3 && u < 0.42) {
        const col = [0x7a2a2a, 0x24443a, 0x2a3350, 0x8c7a58][(r() * 4) | 0];
        const e = w / 2 - 0.3;
        k.b.poly(k.m.solid, [f.at(-e, H - 1.05, 1.1), f.at(e, H - 1.05, 1.1), f.at(e, H - 0.42, 0.14), f.at(-e, H - 0.42, 0.14)], { color: col, cast: true });
        k.b.poly(k.m.solid, [f.at(e, H - 1.07, 1.1), f.at(-e, H - 1.07, 1.1), f.at(-e, H - 0.44, 0.14), f.at(e, H - 0.44, 0.14)], { color: col });
      }
      // 帯の店名
      if (w > 3 && r() < (q.main ? 0.5 : 0.4)) {
        const [name, fg] = NAMES[(r() * NAMES.length) | 0];
        const [px, py, pz] = f.at(0, H - 0.45, 0.15);
        const wide = Math.min(w - 0.6, name.length * (name.charCodeAt(0) > 255 ? 0.42 : 0.3) + 0.5);
        k.plate(name, `#${body.toString(16).padStart(6, '0')}`, body < 0x808080 ? fg : '#26241f', px, py, pz, rot, wide, 0.36);
      }
      // 路地の袖看板
      if (!q.main && w > 3.5 && q.h > 9 && r() < 0.34 && !busy(x, z)) {
        const m = 2 + ((r() * 3) | 0);
        const s = (r() < 0.5 ? -1 : 1) * (w / 2 - 0.3);
        f.box(k.m.metal, s, H + 0.35, 0.16, m * 1.15 + 0.1, 0.85, 0xdedfdc, 0.1);
        for (let c = 0; c < m; c++) {
          const [text, bg, fg] = TENANTS[(r() * TENANTS.length) | 0];
          for (const e of [-1, 1]) {
            const [px, py, pz] = f.at(s + e * 0.09, H + 0.4 + c * 1.15, 0.525);
            k.plate(text, bg, fg, px, py, pz, rot + (e * Math.PI) / 2, 0.8, 1.08, true);
          }
        }
      }
    }
  }
}

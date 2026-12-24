import { Face, FRONT, shopfronts, TENANTS } from './buildings';
import type { Kit } from './kit';
import { rng } from './materials';

/** 大通りに面した店の正面（縦に4種）。0 飾り窓 1 石の柱と大きなガラス 2 明るい売り場 3 ビルの入口 */
function boutiques(k: Kit) {
  return k.m.painted('boutique', 2048, 2048, (g, pass) => {
    // 1種 = 1024×256 の座標で描き、2倍の細かさで焼く
    g.scale(2, 2);
    const r = rng(41);
    const C = pass === 'color';
    const S = pass === 'surface';
    type P = [number, number];
    const row = (j: number, fn: (y: number) => void) => { g.save(); g.beginPath(); g.rect(0, j * 256, 1024, 256); g.clip(); fn(j * 256); g.restore(); };
    const poly = (col: string | CanvasGradient, ...p: P[]) => { g.fillStyle = col; g.beginPath(); p.forEach(([x, y], i) => (i ? g.lineTo(x, y) : g.moveTo(x, y))); g.fill(); };
    const down = (y0: number, y1: number, ...c: string[]) => { const q = g.createLinearGradient(0, y0, 0, y1); c.forEach((v, i) => q.addColorStop(i / (c.length - 1), v)); return q; };
    const across = (x0: number, x1: number, ...c: string[]) => { const q = g.createLinearGradient(x0, 0, x1, 0); c.forEach((v, i) => q.addColorStop(i / (c.length - 1), v)); return q; };
    /** 左右の縁を暗くして、丸みをつける */
    const round = (x: number, w: number) => across(x, x + w, 'rgba(0,0,0,.35)', 'rgba(255,255,255,.12)', 'rgba(0,0,0,.05)', 'rgba(0,0,0,.4)');

    /** ガラスの奥の部屋。奥の壁・床・天井を遠近をつけて描き、中身を並べてから、昼は暗く、夜は電球色にする */
    const room = (x: number, y: number, w: number, h: number, tint: [string, string, string], fill: (bx: number, by: number, bw: number, bh: number) => void) => {
      if (S) { g.fillStyle = 'rgb(0,14,70)'; g.fillRect(x, y, w, h); return; }
      g.save();
      g.beginPath(); g.rect(x, y, w, h); g.clip();
      const e = Math.min(w * 0.13, 46);
      const bx = x + e;
      const bw = w - e * 2;
      const by = y + h * 0.15;
      const bh = h * 0.65;
      const [back, floor, ceil] = tint;
      poly(ceil, [x, y], [x + w, y], [bx + bw, by], [bx, by]);
      poly(floor, [x, y + h], [x + w, y + h], [bx + bw, by + bh], [bx, by + bh]);
      poly(back, [x, y], [bx, by], [bx, by + bh], [x, y + h]);
      poly(back, [x + w, y], [bx + bw, by], [bx + bw, by + bh], [x + w, y + h]);
      g.fillStyle = across(x, x + w, 'rgba(0,0,0,.5)', 'rgba(0,0,0,0)', 'rgba(0,0,0,0)', 'rgba(0,0,0,.5)');
      g.fillRect(x, y, w, h);
      g.fillStyle = back;
      g.fillRect(bx, by, bw, bh);
      // 床の目地
      g.strokeStyle = 'rgba(0,0,0,.22)';
      g.lineWidth = 0.7;
      const n = Math.max(4, Math.round(w / 26));
      for (let i = 0; i <= n; i++) { g.beginPath(); g.moveTo(bx + (bw * i) / n, by + bh); g.lineTo(x + (w * i) / n, y + h); g.stroke(); }
      // 天井の明かりと、奥の壁に落ちる光
      const m = Math.max(3, Math.round(bw / 40));
      for (let i = 0; i < m; i++) {
        const lx = bx + ((i + 0.5) / m) * bw;
        const q = g.createRadialGradient(lx, by - 6, 1, lx, by + bh * 0.3, bh * 0.62);
        q.addColorStop(0, 'rgba(255,240,205,.75)');
        q.addColorStop(1, 'rgba(255,240,205,0)');
        poly(q, [lx - 3, by], [lx + 3, by], [lx + 26, by + bh], [lx - 26, by + bh]);
        g.fillStyle = '#fffaf0';
        g.beginPath(); g.ellipse(lx, by - h * 0.06, 4.6, 1.7, 0, 0, 7); g.fill();
      }
      g.fillStyle = down(by, by + bh, 'rgba(0,0,0,.18)', 'rgba(0,0,0,0)', 'rgba(0,0,0,.28)');
      g.fillRect(bx, by, bw, bh);
      fill(bx, by, bw, bh);
      g.globalCompositeOperation = 'multiply';
      g.fillStyle = C ? down(y, y + h, '#c6c3bd', '#a19c94', '#837e77') : '#ffd9a0';
      g.fillRect(x, y, w, h);
      g.globalCompositeOperation = 'source-over';
      if (C) {
        // 斜めに走る空の映り込みと、向かいの屋並み
        const q = g.createLinearGradient(x, y, x + w * 0.5, y + h);
        q.addColorStop(0, 'rgba(196,214,228,.26)');
        q.addColorStop(0.55, 'rgba(196,214,228,.1)');
        q.addColorStop(0.56, 'rgba(196,214,228,.02)');
        q.addColorStop(1, 'rgba(196,214,228,.07)');
        g.fillStyle = q;
        g.fillRect(x, y, w, h);
        g.fillStyle = 'rgba(18,22,28,.13)';
        for (let i = 0; i < w; i += 34) g.fillRect(x + i, y + h * (0.12 + r() * 0.28), 34, h);
      }
      g.restore();
    };
    const frame = (x: number, y: number, w: number, h: number, t: number, col: string) => {
      const bar = (a: number, b: number, c: number, d: number) => {
        g.fillStyle = S ? 'rgb(0,80,180)' : C ? col : '#000';
        g.fillRect(a, b, c, d);
        if (!C) return;
        // 枠の角に光と影
        g.fillStyle = 'rgba(255,255,255,.35)'; g.fillRect(a, b, c > d ? c : 0.8, c > d ? 0.8 : d);
        g.fillStyle = 'rgba(0,0,0,.45)'; g.fillRect(c > d ? a : a + c - 0.9, c > d ? b + d - 0.9 : b, c > d ? c : 0.9, c > d ? 0.9 : d);
      };
      bar(x, y, w, t); bar(x, y + h - t, w, t); bar(x, y, t, h); bar(x + w - t, y, t, h);
    };
    /** 石張りの壁。1枚ごとに色を変え、目地に影と光を入れる */
    const wall = (y: number, rgb: [number, number, number], tw: number, th: number) => {
      for (let j = 0; j * th < 256; j++) for (let i = -1; i * tw < 1024; i++) {
        const v = 0.93 + r() * 0.14;
        const x = i * tw + (j % 2 ? tw / 2 : 0);
        g.fillStyle = S ? `rgb(0,${95 + ((r() * 40) | 0)},0)` : C ? `rgb(${rgb.map((c) => Math.min(255, c * v) | 0).join()})` : '#000';
        g.fillRect(x, y + j * th, tw, th);
        if (!C) continue;
        for (let n = 0; n < 26; n++) { g.fillStyle = r() < 0.5 ? 'rgba(255,255,255,.06)' : 'rgba(0,0,0,.07)'; const w = 2 + r() * 16; g.fillRect(x + r() * (tw - w), y + (j + r()) * th, w, 0.6 + r()); }
        g.fillStyle = 'rgba(0,0,0,.42)'; g.fillRect(x, y + j * th, tw, 1); g.fillRect(x, y + j * th, 1, th);
        g.fillStyle = 'rgba(255,255,255,.2)'; g.fillRect(x + 1, y + j * th + 1, tw - 1, 0.7);
      }
    };
    /** 服を着せた人形。kind 0 ワンピース 1 コート 2 上着とズボン */
    const figure = (x: number, y: number, s: number, col: string, kind: number) => {
      const X = (v: number) => x + v * s;
      const Y = (v: number) => y - v * s;
      const body = (pts: P[]) => {
        g.beginPath();
        pts.forEach(([a, b], i) => {
          if (!i) { g.moveTo(X(a), Y(b)); return; }
          const [c, d] = pts[i - 1];
          g.quadraticCurveTo(X(c), Y((b + d) / 2), X(a), Y(b));
        });
        for (let i = pts.length - 1; i >= 0; i--) {
          const [a, b] = pts[i];
          if (i === pts.length - 1) { g.lineTo(X(-a), Y(b)); continue; }
          const [c, d] = pts[i + 1];
          g.quadraticCurveTo(X(-c), Y((b + d) / 2), X(-a), Y(b));
        }
        g.closePath();
      };
      const paint = (c: string, half: number, pts: P[]) => { body(pts); g.fillStyle = c; g.fill(); g.fillStyle = round(X(-half), half * 2 * s); g.fill(); };
      g.fillStyle = 'rgba(0,0,0,.35)';
      g.beginPath(); g.ellipse(x, y, 20 * s, 3.4 * s, 0, 0, 7); g.fill();
      const skin = '#e2dad0';
      // 足・腕・首・頭
      for (const e of [-1, 1]) {
        g.strokeStyle = kind === 2 ? '#2a2c33' : skin;
        g.lineWidth = (kind === 2 ? 9 : 4.4) * s;
        g.beginPath(); g.moveTo(X(e * 5), Y(60)); g.lineTo(X(e * 6), Y(3)); g.stroke();
        g.fillStyle = '#1d1a19'; g.fillRect(X(e * 6) - 3.4 * s, Y(4), 7 * s, 4 * s);
        g.strokeStyle = kind ? col : skin;
        g.lineWidth = (kind ? 6.6 : 3.8) * s;
        g.lineCap = 'round';
        g.beginPath(); g.moveTo(X(e * 13), Y(92)); g.quadraticCurveTo(X(e * 21), Y(74), X(e * 17), Y(54)); g.stroke();
        g.lineCap = 'butt';
      }
      g.fillStyle = skin;
      g.fillRect(X(-2.6), Y(106), 5.2 * s, 12 * s);
      g.beginPath(); g.ellipse(X(0), Y(112), 6 * s, 8.4 * s, 0, 0, 7); g.fill();
      g.fillStyle = round(X(-6), 12 * s); g.fill();
      if (kind === 0) paint(col, 20, [[5, 99], [13, 95], [8.5, 72], [15, 50], [20, 28]]);
      else if (kind === 1) paint(col, 18, [[5, 100], [16, 96], [12, 72], [15, 50], [18, 22]]);
      else paint(col, 16, [[5, 100], [16, 96], [12, 74], [14, 52]]);
      // ひだ・襟・帯
      g.strokeStyle = 'rgba(0,0,0,.25)';
      g.lineWidth = 0.9;
      if (kind === 0) for (let i = -3; i <= 3; i++) { g.beginPath(); g.moveTo(X(i * 2.2), Y(70)); g.quadraticCurveTo(X(i * 3.6), Y(50), X(i * 5.4), Y(28)); g.stroke(); }
      else {
        poly('#f1ece2', [X(-4), Y(100)], [X(4), Y(100)], [X(0), Y(80)]);
        g.beginPath(); g.moveTo(X(0), Y(80)); g.lineTo(X(0), Y(kind === 1 ? 24 : 54)); g.stroke();
        g.beginPath(); g.moveTo(X(-5), Y(99)); g.lineTo(X(-7), Y(88)); g.lineTo(X(0), Y(78)); g.lineTo(X(7), Y(88)); g.lineTo(X(5), Y(99)); g.stroke();
      }
      if (kind < 2) { g.fillStyle = 'rgba(0,0,0,.45)'; g.fillRect(X(-9.4), Y(73), 18.8 * s, 2.6 * s); }
    };
    /** 手さげかばん */
    const bag = (x: number, y: number, w: number, col: string) => {
      const h = w * 0.72;
      g.strokeStyle = col; g.lineWidth = w * 0.07;
      g.beginPath(); g.ellipse(x, y - h, w * 0.24, w * 0.34, 0, Math.PI, 0); g.stroke();
      const p: P[] = [[x - w * 0.43, y - h], [x + w * 0.43, y - h], [x + w * 0.5, y], [x - w * 0.5, y]];
      poly(col, ...p); poly(round(x - w / 2, w), ...p); poly(down(y - h, y, 'rgba(255,255,255,.2)', 'rgba(0,0,0,.25)'), ...p);
      g.strokeStyle = 'rgba(0,0,0,.35)'; g.lineWidth = 0.7;
      g.beginPath(); g.moveTo(x - w * 0.45, y - h * 0.62); g.lineTo(x + w * 0.45, y - h * 0.62); g.stroke();
      g.fillStyle = '#d9b968'; g.fillRect(x - w * 0.06, y - h * 0.68, w * 0.12, h * 0.13);
    };
    const bottle = (x: number, y: number, w: number, col: string) => {
      g.fillStyle = col; g.fillRect(x - w / 2, y - w * 1.25, w, w * 1.25);
      g.fillStyle = round(x - w / 2, w); g.fillRect(x - w / 2, y - w * 1.25, w, w * 1.25);
      g.fillStyle = '#e6d9b2'; g.fillRect(x - w * 0.18, y - w * 1.65, w * 0.36, w * 0.4);
      g.fillStyle = 'rgba(255,255,255,.75)'; g.fillRect(x - w * 0.3, y - w * 0.85, w * 0.6, w * 0.4);
    };
    const tone = ['#8e2f36', '#25364b', '#d9cbb0', '#5f7058', '#b98f4c', '#ece7dd', '#2f2e2d', '#a9614a', '#8fa3b5'];
    const any = () => tone[(r() * tone.length) | 0];
    /** 壁の棚。裏から光る板に品物を並べる */
    const shelves = (x: number, y: number, w: number, h: number, n: number) => {
      const s = h / n;
      g.fillStyle = 'rgba(60,44,30,.55)';
      g.fillRect(x - 2, y - 2, w + 4, h + 4);
      for (let j = 0; j < n; j++) {
        const b = y + (j + 1) * s;
        g.fillStyle = down(b - s, b, '#fff0cc', '#d8bd8c');
        g.fillRect(x, b - s + 2, w, s - 4);
        const kind = (r() * 3) | 0;
        const size = s * (kind === 1 ? 0.3 : 0.62);
        for (let i = x + size * 0.8; i < x + w - size * 0.5; i += size * (1.35 + r() * 0.5)) {
          if (kind === 0) bag(i, b - 2, size, any());
          else if (kind === 1) bottle(i, b - 2, size, any());
          else { let t = b - 2; for (let f = 0; f < 4; f++) { g.fillStyle = any(); g.fillRect(i - size * 0.42, t - s * 0.13, size * 0.84, s * 0.12); g.fillStyle = 'rgba(0,0,0,.2)'; g.fillRect(i - size * 0.42, t - 1, size * 0.84, 1); t -= s * 0.14; } }
        }
        g.fillStyle = '#8a6d4a'; g.fillRect(x, b - 2, w, 2);
      }
    };
    /** 品物をのせる台 */
    const plinth = (x: number, y: number, w: number, h: number, col = '#eee9df') => {
      g.fillStyle = 'rgba(0,0,0,.3)'; g.beginPath(); g.ellipse(x, y, w * 0.62, 4, 0, 0, 7); g.fill();
      g.fillStyle = col; g.fillRect(x - w / 2, y - h, w, h);
      g.fillStyle = across(x - w / 2, x + w / 2, 'rgba(0,0,0,.05)', 'rgba(0,0,0,.28)'); g.fillRect(x - w / 2, y - h, w, h);
      poly('#fffaf0', [x - w / 2, y - h], [x + w / 2, y - h], [x + w * 0.44, y - h - 5], [x - w * 0.44, y - h - 5]);
    };
    row(0, (y) => {
      wall(y, [52, 50, 48], 128, 64);
      const looks: [string, string, string][] = [['#cdb88f', '#8d7a63', '#efe6d2'], ['#7d3138', '#4a3a34', '#d9c9b6'], ['#b9c3c4', '#77797a', '#f2f2ee'], ['#d8cfbf', '#6b5a49', '#f4ecdc']];
      for (let i = 0; i < 4; i++) {
        const x = i * 256 + 18;
        room(x, y + 18, 220, 206, looks[i], (bx, by, bw, bh) => {
          if (i % 2) shelves(bx + bw * 0.2, by + 12, bw * 0.6, bh * 0.5, 2);
          else { g.fillStyle = 'rgba(255,255,255,.25)'; g.fillRect(bx + 20, by + 14, bw - 40, bh * 0.62); g.strokeStyle = '#a08555'; g.lineWidth = 2; g.strokeRect(bx + 20, by + 14, bw - 40, bh * 0.62); }
          poly('#d9d2c4', [x + 6, y + 224], [x + 214, y + 224], [x + 198, y + 200], [x + 22, y + 200]);
          figure(x + 66, y + 213, 1.32, any(), i % 3);
          figure(x + 150, y + 215, 1.32, any(), (i + 1) % 3);
          plinth(x + 108, y + 220, 30, 34);
          bag(x + 108, y + 183, 24, any());
        });
        frame(x, y + 18, 220, 206, 5, '#a08555');
      }
    });
    row(1, (y) => {
      wall(y, [207, 199, 184], 170, 51.2);
      for (let i = 0; i < 3; i++) {
        const x = i * 341 + 34;
        room(x, y + 10, 274, 246, [['#c8c0ae', '#8a8175', '#f1ede2'], ['#9c8467', '#5d4c3d', '#e6d9c2'], ['#b7bcb9', '#6d6a66', '#f4f3ee']][i] as [string, string, string], (bx, by, bw, bh) => {
          shelves(bx + 8, by + 14, bw * 0.4, bh * 0.78, 4);
          shelves(bx + bw * 0.6 - 8, by + 14, bw * 0.4, bh * 0.78, 4);
          if (i !== 1) figure(x + 137, y + 238, 1.28, any(), i ? 1 : 0);
          for (const e of [58, 216]) { plinth(x + e, y + 246, 60, 44, '#d8cdb8'); bag(x + e - 14, y + 197, 24, any()); bag(x + e + 15, y + 198, 20, any()); }
        });
        if (i === 1) for (const q of [70, 135, 200]) frame(x + q, y + 10, 5, 246, 5, '#2b2a29');
        if (i === 1 && !S) { g.fillStyle = C ? '#d7dadb' : '#000'; for (const q of [128, 144]) g.fillRect(x + q, y + 118, 2.4, 60); }
        frame(x, y + 10, 274, 250, 6, '#3a3734');
      }
    });
    row(2, (y) => {
      g.fillStyle = S ? 'rgb(0,60,60)' : C ? '#d9d8d3' : '#000';
      g.fillRect(0, y, 1024, 256);
      room(10, y + 8, 1004, 236, ['#e9e8e2', '#a5a29a', '#ffffff'], (bx, by, bw, bh) => {
        for (let i = 0; i < 6; i++) shelves(bx + 14 + (i * bw) / 6, by + 16, bw / 6 - 28, bh * 0.74, 4);
        for (let i = 0; i < 7; i++) {
          const x = 88 + i * 142;
          if (i % 3 === 1) { figure(x - 20, y + 236, 1.2, any(), i % 2); figure(x + 26, y + 240, 1.2, any(), 2); continue; }
          plinth(x, y + 240, 104, 40);
          for (let n = 0; n < 4; n++) (i % 2 ? bag : bottle)(x - 38 + n * 25, y + 197, i % 2 ? 19 : 11, any());
        }
      });
      for (let i = 0; i <= 6; i++) frame(i * 169, y, 6, 256, 6, '#b9bcbb');
      frame(0, y, 1024, 256, 8, '#c9ccca');
    });
    row(3, (y) => {
      wall(y, [109, 104, 98], 102.4, 64);
      room(300, y + 14, 420, 242, ['#cfc4ae', '#7c756b', '#f3ecdc'], (bx, by, bw, bh) => {
        // 奥の受付とエレベーター
        for (const e of [0.62, 0.8]) {
          g.fillStyle = across(bx + bw * e, bx + bw * e + 46, '#8f9496', '#d6dadb', '#8f9496'); g.fillRect(bx + bw * e, by + bh * 0.24, 46, bh * 0.76);
          g.fillStyle = '#5c6062'; g.fillRect(bx + bw * e + 22.4, by + bh * 0.24, 1.2, bh * 0.76);
          g.fillStyle = '#ffcf7a'; g.fillRect(bx + bw * e + 17, by + bh * 0.15, 12, 5);
        }
        g.fillStyle = down(by + bh * 0.62, by + bh, '#6a4d35', '#3b2a1e'); g.fillRect(bx + 24, by + bh * 0.62, 130, bh * 0.4);
        g.fillStyle = '#efe6d4'; g.fillRect(bx + 20, by + bh * 0.6, 138, 4);
        plinth(332, y + 240, 26, 22, '#4b4a48');
        g.strokeStyle = '#3f6a35'; g.lineWidth = 3;
        for (let i = 0; i < 26; i++) { g.strokeStyle = ['#3f6a35', '#55853f', '#2d5229'][i % 3]; const a = -Math.PI / 2 + (r() - 0.5) * 2.3; const q = 24 + r() * 36; g.beginPath(); g.moveTo(332, y + 214); g.quadraticCurveTo(332 + Math.cos(a) * q * 0.4, y + 214 + Math.sin(a) * q, 332 + Math.cos(a) * q, y + 214 + Math.sin(a) * q * 0.75); g.stroke(); }
      });
      for (const x of [300, 404, 506, 514, 616, 714]) frame(x, y + 14, 6, 242, 6, '#9da1a2');
      frame(300, y + 14, 420, 246, 6, '#9da1a2');
      frame(300, y + 60, 420, 5, 5, '#9da1a2');
      if (!S) for (const q of [501, 521]) { g.fillStyle = C ? '#e4e7e8' : '#000'; g.fillRect(q, y + 130, 3, 62); }
      // 入居している店の案内板
      frame(796, y + 66, 128, 98, 4, '#b8bbba');
      if (!S) {
        g.fillStyle = C ? '#d6d2c6' : '#fff0d0'; g.fillRect(800, y + 70, 120, 90);
        for (let i = 0; i < 6; i++) { g.fillStyle = C ? '#8b2f2f' : '#7a5040'; g.fillRect(808, y + 77 + i * 13.5, 9, 8); g.fillStyle = C ? '#45423d' : '#6a5a44'; for (let c = 0, x = 824; c < 5 + r() * 5; c++, x += 8) g.fillRect(x, y + 78 + i * 13.5, 6, 6); }
      }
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
        const wide = Math.max(0.5, Math.floor(Math.min(w - 0.6, name.length * (name.charCodeAt(0) > 255 ? 0.42 : 0.3) + 0.5) / 0.36)) * 0.36;
        k.plate(name, `#${body.toString(16).padStart(6, '0')}`, body < 0x808080 ? fg : '#26241f', px, py, pz, rot, wide, 0.36, false, 96);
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

import type { Texture } from 'three';
import { canvasTexture, rng } from '../world/materials';
import { doors, lampPlan, plateRear, type BodyFrame } from './shape';

// 1枚の絵（1024 × 1024）の中の割り付け。上から、側面・上面（右半分）・前と後ろ（右半分ずつ）と小物
const S = 1024;
const PX = 210;
const TOP_Y = 424;
const TOP_K = 205;
const END_Y = 622;
const END_KX = 415;
const END_KY = 200;
const REAR_X = 408;
const HI = 2.05;

export const SWATCH = { paint: 0, black: 1, plastic: 2, metal: 3, chrome: 4, amber: 5, redLens: 6, white: 7, rubber: 8, alloy: 9, disc: 10, steel: 11, wood: 12, mirror: 13 } as const;
export type Swatch = keyof typeof SWATCH;
const COLORS: Record<Exclude<Swatch, 'paint'>, [string, number, number]> = {
  black: ['#020202', 1, 1], plastic: ['#1b1d1f', 0.6, 0], metal: ['#878b8d', 0.45, 0.6], chrome: ['#dfe3e6', 0.1, 1], amber: ['#b8620f', 0.2, 0.1], redLens: ['#8c0f0c', 0.18, 0.1], white: ['#d9dcdc', 0.2, 0.1],
  rubber: ['#161718', 0.88, 0], alloy: ['#c3c7ca', 0.26, 0.85], disc: ['#7b7470', 0.4, 0.8], steel: ['#b9bcbd', 0.45, 0.4], wood: ['#7a634a', 0.9, 0], mirror: ['#aeb9c0', 0.04, 1],
};

export const ATLAS = {
  /** chart: 0 側面 1 上 2 前 3 後ろ */
  uv(chart: number, x: number, y: number, s: number): [number, number] {
    const X = Math.abs(x);
    const p = chart === 0 ? [2 + s * PX, (HI - y) * PX] : chart === 1 ? [2 + s * PX, TOP_Y + X * TOP_K] : [(chart === 3 ? REAR_X : 2) + X * END_KX, END_Y + (HI - y) * END_KY];
    return [p[0] / S, 1 - p[1] / S];
  },
  swatch: (i: number): [number, number] => [(822 + (i % 7) * 28 + 14) / S, 1 - (948 + Math.floor(i / 7) * 34 + 17) / S],
  plate: [820 / S, 1 - 942 / S, 1018 / S, 1 - 844 / S] as [number, number, number, number],
  wheel: [812 / S, 1 - 838 / S, 1022 / S, 1 - 628 / S] as [number, number, number, number],
  /** これより上が側面の絵 */
  sideV: 1 - (HI * PX - 4) / S,
  perMeter: [PX / S, PX / S],
};

type G = CanvasRenderingContext2D;
type Pt = [number, number];
type Fill = string | CanvasGradient;

/** 色の絵と、つやの絵へ同時に描く */
class Brush {
  constructor(readonly c: G, readonly s: G | null) {}
  private each(fn: (g: G, surface: boolean) => void) {
    fn(this.c, false);
    if (this.s) fn(this.s, true);
  }
  chart(n: number, k: number, fn: () => void) {
    this.each((g) => {
      g.save();
      g.beginPath();
      if (n === 0) { g.rect(0, 0, S * k, (HI * PX - 2) * k); g.clip(); g.setTransform(PX * k, 0, 0, -PX * k, 2 * k, HI * PX * k); }
      else if (n === 1) { g.rect(0, (TOP_Y - 3) * k, S * k, 199 * k); g.clip(); g.setTransform(PX * k, 0, 0, TOP_K * k, 2 * k, TOP_Y * k); }
      else { const x = n === 3 ? REAR_X : 2; g.rect((x - 2) * k, END_Y * k, 400 * k, 402 * k); g.clip(); g.setTransform(END_KX * k, 0, 0, -END_KY * k, x * k, (END_Y + HI * END_KY) * k); }
    });
    fn();
    this.each((g) => g.restore());
  }
  path(p: Pt[], round = 0) {
    this.each((g) => {
      g.beginPath();
      if (!round) p.forEach(([x, y], i) => (i ? g.lineTo(x, y) : g.moveTo(x, y)));
      else {
        const n = p.length;
        const mid = (a: Pt, b: Pt): Pt => [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
        g.moveTo(...mid(p[n - 1], p[0]));
        for (let i = 0; i < n; i++) {
          const q = p[(i + 1) % n];
          const l = Math.min(round, Math.hypot(q[0] - p[i][0], q[1] - p[i][1]) / 2, Math.hypot(p[(i + n - 1) % n][0] - p[i][0], p[(i + n - 1) % n][1] - p[i][1]) / 2);
          g.arcTo(p[i][0], p[i][1], q[0], q[1], l * 0.98);
        }
      }
      g.closePath();
    });
  }
  fill(p: Pt[], color: Fill, rough: number, metal: number, round = 0) {
    this.path(p, round);
    this.c.fillStyle = color;
    this.c.fill();
    if (this.s) { this.s.fillStyle = `rgb(0,${Math.round(rough * 255)},${Math.round(metal * 255)})`; this.s.fill(); }
  }
  rect(x0: number, y0: number, x1: number, y1: number, color: Fill, rough: number, metal: number, round = 0) {
    this.fill([[x0, y0], [x1, y0], [x1, y1], [x0, y1]], color, rough, metal, round);
  }
  line(p: Pt[], w: number, color: string, rough = 0.6, metal = 0) {
    this.each((g, surface) => {
      g.beginPath();
      p.forEach(([x, y], i) => (i ? g.lineTo(x, y) : g.moveTo(x, y)));
      g.lineWidth = w;
      g.lineJoin = 'round';
      g.strokeStyle = surface ? `rgb(0,${Math.round(rough * 255)},${Math.round(metal * 255)})` : color;
      g.stroke();
    });
  }
  disc(x: number, y: number, r: number, color: Fill, rough: number, metal: number) {
    this.fill(Array.from({ length: 28 }, (_, i): Pt => [x + Math.cos((i / 28) * 6.2832) * r, y + Math.sin((i / 28) * 6.2832) * r]), color, rough, metal);
  }
  /** 継ぎ目。暗い線のわきに、細い明るい線を添える */
  seam(p: Pt[], dx = 0.004, dy = 0) {
    this.line(p, 0.0075, 'rgba(6,7,8,.82)');
    this.c.save();
    this.c.beginPath();
    p.forEach(([x, y], i) => (i ? this.c.lineTo(x + dx, y + dy) : this.c.moveTo(x + dx, y + dy)));
    this.c.lineWidth = 0.004;
    this.c.strokeStyle = 'rgba(255,255,255,.2)';
    this.c.stroke();
    this.c.restore();
  }
}

/** 車種ごとの絵を描く */
export function paintSkin(f: BodyFrame, size: number, shiny: boolean): { map: Texture; surface: Texture | null } {
  const k = size / S;
  let surface: Texture | null = null;
  let sg: G | null = null;
  if (shiny) {
    surface = canvasTexture(size, size, (g) => {
      // 塗装のつや
      g.fillStyle = 'rgb(0,42,26)';
      g.fillRect(0, 0, size, size);
      sg = g;
    });
    surface.colorSpace = '';
  }
  const map = canvasTexture(size, size, (g) => {
    const B = new Brush(g, sg);
    B.chart(0, k, () => side(f, B));
    B.chart(1, k, () => above(f, B));
    B.chart(2, k, () => front(f, B));
    B.chart(3, k, () => rear(f, B));
    extras(f, B, k);
  });
  if (surface) surface.needsUpdate = true;
  return { map, surface };
}

const GLASS: [number, number] = [0.045, 0.9];
const lin = (g: G, a: Pt, b: Pt, stops: [number, string][]) => {
  const gr = g.createLinearGradient(a[0], a[1], b[0], b[1]);
  for (const [t, c] of stops) gr.addColorStop(t, c);
  return gr;
};

function side(f: BodyFrame, B: Brush) {
  const { spec } = f;
  const b = spec.body;
  const st = b.style;
  const { two, B: pB, C: pC, hinge } = doors(f);
  const c = spec.clearance;
  const c0 = B.c;
  // すその影と、黒い部分
  const clad = st === 'suv';
  B.rect(0, 0, f.end, c + (clad ? 0.15 : 0.055), '#191b1d', 0.65, 0);
  if (clad) for (const a of [spec.frontOverhang, spec.frontOverhang + spec.wheelbase]) B.disc(a, spec.tireRadius, f.arch + 0.055, '#191b1d', 0.65, 0);
  for (const a of f.truck ? [spec.frontOverhang] : [spec.frontOverhang, spec.frontOverhang + spec.wheelbase]) B.disc(a, spec.tireRadius, f.arch + 0.007, '#050505', 1, 0.9);

  // ---- 窓 ----
  const lo = (s: number) => f.belt(s) + 0.035;
  const hi = (s: number) => f.roofAt(s) - (st === 'coupe' ? 0.075 : 0.095);
  const lead = f.truck ? 0.15 : st === 'coupe' ? 0.33 : 0.2;
  const lag = { hatch: 0.3, box: 0.13, van: 0.15, sedan: 0.36, coupe: 0.62, suv: 0.3, truck: 0.2 }[st];
  const outline = (grow: number): Pt[] => {
    const p: Pt[] = [];
    const y0 = lo(b.cowlS) - grow;
    const a = f.screenF(y0) + lead - grow * 1.6;
    const t0 = f.screenF(hi(b.roofFrontS)) + lead + 0.02 - grow;
    const e = f.screenR(lo(b.rearBaseS)) - lag + grow;
    const t1 = f.screenR(hi(b.roofRearS)) - lag * (st === 'coupe' ? 1.1 : st === 'sedan' ? 1.05 : st === 'box' || st === 'van' ? 1.2 : 0.9) + grow;
    p.push([a, y0]);
    for (let i = 0; i <= 8; i++) { const s = t0 + ((t1 - t0) * i) / 8; p.push([s, hi(s) + grow]); }
    if (st === 'sedan' || st === 'hatch' || st === 'suv') p.push([(t1 + e) / 2 + 0.05, (hi(t1) + lo(e)) / 2 + 0.06]);
    p.push([e, lo(e) - grow]);
    for (let i = 1; i < 6; i++) { const s = e + ((a - e) * i) / 6; p.push([s, lo(s) - grow]); }
    return p;
  };
  B.fill(outline(0.022), '#0b0c0d', 0.35, 0, 0.03);
  const W = outline(0);
  B.fill(W, lin(c0, [0, f.belt(2)], [0, f.roof], [[0, '#20282c'], [0.45, '#323c42'], [1, '#465259']]), ...GLASS, 0.025);
  // 車内がうっすら見える：座席と、反対側の窓の明かり
  c0.save();
  B.path(W, 0.025);
  c0.clip();
  const y1 = f.belt(b.eyeS);
  for (const s of two ? [b.eyeS + 0.2] : st === 'van' ? [b.eyeS + 0.2, b.eyeS + 1.15, b.eyeS + 1.95] : [b.eyeS + 0.2, b.eyeS + 1.08]) {
    c0.fillStyle = 'rgba(8,10,12,.62)';
    c0.beginPath();
    c0.ellipse(s + 0.03, y1 + 0.02, 0.1, 0.2, 0, 0, 7);
    c0.ellipse(s + 0.06, y1 + 0.27, 0.055, 0.085, 0, 0, 7);
    c0.fill();
  }
  c0.fillStyle = 'rgba(210,228,238,.10)';
  c0.beginPath();
  c0.moveTo(b.cowlS + 0.7, 0.8); c0.lineTo(b.cowlS + 1.15, 2); c0.lineTo(b.cowlS + 1.5, 2); c0.lineTo(b.cowlS + 1.05, 0.8);
  c0.fill();
  c0.restore();
  const post = (s: number, w: number, tilt = 0.03) => B.fill([[s - w / 2, lo(s) - 0.03], [s + w / 2, lo(s) - 0.03], [s + w / 2 + tilt, hi(s) + 0.03], [s - w / 2 + tilt, hi(s) + 0.03]], '#0e0f11', 0.28, 0);
  if (!two) {
    post(pB, 0.1);
    if (b.rearBaseS - b.cowlS > 2.4) post(pC + (st === 'van' ? 0.12 : 0.02), 0.06, 0.02);
    if (st === 'van' || st === 'box') post(f.screenF(lo(b.cowlS)) + lead + 0.36, 0.045, 0.02);
  } else if (!f.truck) post(pB + 0.03, 0.05, 0.06);
  // 窓の下のモール
  if (st !== 'coupe' && !f.truck) B.line([[W[0][0], lo(W[0][0]) - 0.012], [f.screenR(lo(b.rearBaseS)) - lag, lo(b.rearBaseS - lag) - 0.012]], 0.013, st === 'box' ? '#1a1c1e' : '#c9ced1', st === 'box' ? 0.5 : 0.18, st === 'box' ? 0 : 1);

  // ---- 継ぎ目 ----
  const sill = c + (clad ? 0.16 : 0.11);
  const bot = (s: number) => lo(s) - 0.03;
  const cr = 0.05;
  const door = (a: number, e: number, cut: boolean) => {
    const y = bot(a);
    B.seam([[a, y], [a - 0.005, sill + cr], [a + cr, sill], ...(cut ? [] : [[e - cr, sill] as Pt, [e, sill + cr] as Pt, [e, bot(e)] as Pt])]);
  };
  const axR = spec.frontOverhang + spec.wheelbase;
  if (f.truck) {
    const w = spec.frontOverhang - f.arch - 0.01;
    B.seam([[hinge - 0.02, bot(0.4)], [hinge, 0.62], [w, 0.55]]);
    B.seam([[pB, bot(pB)], [pB, 0.82]]);
  } else {
    door(hinge, pB, false);
    if (!two) {
      const e = Math.min(pC + 0.12, axR - 0.02);
      const y = Math.sqrt(Math.max(0, (f.arch + 0.05) ** 2 - (e - axR) ** 2)) + spec.tireRadius;
      if (st === 'van' || st === 'box') {
        B.seam([[pB + 0.012, sill + 0.05], [pB + 0.06, sill], [axR - f.arch - 0.05, sill], [axR - f.arch - 0.04, 0.5], [pC + 0.15, Math.max(0.72, y)], [pC + 0.15, bot(pC)]]);
        B.seam([[pC + 0.15, bot(pC) - 0.16], [b.rearBaseS - 0.12, bot(b.rearBaseS) - 0.16]], 0, -0.004);
      } else B.seam([[pB + 0.01, sill + 0.05], [pB + 0.06, sill], [axR - f.arch - 0.12, sill], [axR - f.arch - 0.03, spec.tireRadius + 0.12], [e - 0.02, y], [e + 0.03, bot(e)]]);
    }
    // バンパーとフェンダーの境、給油口
    const n = b.noseH;
    B.seam([[spec.frontOverhang - f.arch + 0.03, spec.tireRadius + 0.2], [0.42, n - 0.2], [0.33, n - 0.17]], 0, -0.004);
    B.seam([[axR + f.arch - 0.03, spec.tireRadius + 0.2], [f.L - 0.24, b.tailH - 0.32], [f.L - 0.12, b.tailH - 0.32]], 0, -0.004);
    if (st !== 'box' && st !== 'van') B.seam([[hinge, b.cowlH - 0.06], [b.cowlS * 0.75, f.belt(b.cowlS) - 0.05], [0.5, n + 0.0]], 0, -0.004);
    const fx = Math.min(f.L - 0.62, axR + 0.12);
    if (st !== 'van') B.seam([[fx, 0.78], [fx + 0.15, 0.78], [fx + 0.15, 0.93], [fx, 0.93], [fx, 0.78]].map(([x, y]) => [x, y - (st === 'coupe' || st === 'sedan' ? 0.06 : 0)] as Pt));
    // 取っ手のくぼみ
    for (const s of two ? [pB - 0.17] : [pB - 0.15, st === 'van' || st === 'box' ? pB + 0.2 : pC - 0.1]) {
      const y = f.belt(s) - 0.137;
      c0.fillStyle = 'rgba(0,0,0,.42)';
      c0.beginPath();
      c0.ellipse(s, y, 0.075, 0.026, 0, 0, 7);
      c0.fill();
    }
  }
  // ---- 回り込んだランプ ----
  const p = lampPlan(f);
  if (!f.truck) {
    const [, h1, h2] = p.head;
    const wrap = st === 'box' ? 0.26 : st === 'van' ? 0.42 : 0.52;
    B.fill([[0, h1[1] - 0.004], [wrap * 0.75, h1[1] + 0.03], [wrap, h2[1] + 0.012], [0, h2[1] + 0.006]], lin(c0, [0, h1[1]], [0, h2[1]], [[0, '#22272a'], [1, '#6e777d']]), 0.08, 0.7, 0.015);
    B.line([[0, h1[1] + 0.02], [wrap * 0.66, h1[1] + 0.045]], 0.012, '#eef2f4', 0.2, 0.2);
    const t = p.tail;
    const low = Math.min(t[1], p.blinkR[1], p.back[1]);
    const rw = st === 'sedan' || st === 'coupe' ? 0.26 : st === 'box' || st === 'van' ? 0.15 : 0.24;
    B.fill([[f.L + 0.05, low], [f.L - rw * 0.7, low + 0.01], [f.L - rw, t[3] + 0.004], [f.L + 0.05, t[3] + 0.01]], lin(c0, [0, low], [0, t[3]], [[0, '#4d0908'], [0.6, '#8d1210'], [1, '#6a0c0a']]), 0.08, 0.3, 0.012);
    B.rect(0.2, 0.47, 0.27, 0.485, '#b8620f', 0.3, 0);
  }
}

/** フロントガラス・後ろの窓。3枚の絵で同じ形になるように、高さから形を決める */
function screens(f: BodyFrame, rear: boolean, put: (x: number, y: number) => Pt, B: Brush) {
  const b = f.spec.body;
  const base = rear ? b.rearBaseH : b.cowlH;
  const van = b.style === 'box' || b.style === 'van' || b.style === 'suv' || b.style === 'hatch';
  const lo = base + (rear ? (van ? 0.05 : 0.02) : 0.015);
  const hi = f.roof - (rear ? 0.13 : 0.085);
  const inset = rear ? (van ? 0.145 : 0.13) : f.truck ? 0.085 : 0.1;
  const make = (g: number): Pt[] => {
    const p: Pt[] = [];
    for (let i = 0; i <= 8; i++) { const y = lo - g + ((hi - lo + g * 2) * i) / 8; p.push(put(f.cabinHalf(y) - inset + g, y)); }
    // 中央へ向かって少し反る
    p.push(put(f.cabinHalf(hi) * 0.5, hi + g + 0.012), put(-0.05, hi + g + 0.015), put(-0.05, lo - g - 0.012), put(f.cabinHalf(lo) * 0.5, lo - g - 0.008));
    return p;
  };
  B.fill(make(0.022), '#0a0b0c', 0.3, 0);
  const a = put(0, lo);
  const c = put(0, hi);
  B.fill(make(-0.018), lin(B.c, a, c, rear ? [[0, '#252d32'], [1, '#3b464d']] : [[0, '#1c2327'], [0.3, '#2c363b'], [1, '#434f56']]), ...GLASS);
  if (!rear) {
    // ダッシュボードの映り込みと、ルームミラー
    const q = (x0: number, y0: number, x1: number, y1: number, col: string) => { B.c.fillStyle = col; B.c.beginPath(); [put(x0, y0), put(x1, y0), put(x1, y1), put(x0, y1)].forEach(([x, y], i) => (i ? B.c.lineTo(x, y) : B.c.moveTo(x, y))); B.c.fill(); };
    q(0, lo, f.hw * 0.8, lo + 0.09, 'rgba(6,8,9,.5)');
    q(0.2, lo, 0.52, lo + 0.26, 'rgba(6,8,9,.32)');
    q(0.29, lo + 0.26, 0.43, lo + 0.4, 'rgba(6,8,9,.35)');
    q(0, hi - 0.09, 0.09, hi - 0.03, 'rgba(6,8,9,.8)');
  } else {
    // 熱線
    B.c.strokeStyle = 'rgba(20,12,8,.35)';
    B.c.lineWidth = 0.004;
    for (let y = lo + 0.06; y < hi - 0.04; y += 0.035) { B.c.beginPath(); B.c.moveTo(...put(0, y)); B.c.lineTo(...put(f.cabinHalf(y) - inset - 0.05, y)); B.c.stroke(); }
    B.fill([put(0, hi - 0.015), put(0.13, hi - 0.015), put(0.13, hi - 0.04), put(0, hi - 0.04)], '#6a0f0c', 0.2, 0.1);
  }
}

function above(f: BodyFrame, B: Brush) {
  const b = f.spec.body;
  const e = (x: number) => (x / f.hw) ** 2;
  const F = (x: number, y: number): Pt => [f.screenF(y) + (f.truck ? 0.04 : 0.09) * e(x), x];
  const R = (x: number, y: number): Pt => [f.screenR(y) - (f.truck ? 0 : 0.05) * e(x), x];
  if (!f.truck) {
    // ボンネットの縁と、ワイパーの入る溝
    const s0 = 0.2;
    if (b.style !== 'box' && b.style !== 'van') B.seam([[s0 + 0.2, f.hw * 0.76], [b.cowlS * 0.7, f.hw * 0.84], [b.cowlS - 0.02, f.hw * 0.88]], 0, -0.004);
    B.fill([[b.cowlS - 0.075, -0.05], [b.cowlS + 0.0, f.hw * 0.84], [b.cowlS + 0.22, f.hw * 0.86], [b.cowlS + 0.12, -0.05]], '#121416', 0.7, 0);
  }
  screens(f, false, F, B);
  screens(f, true, R, B);
  // 屋根の両わきの溝
  if (!f.truck) B.seam([[b.roofFrontS + 0.03, f.cabinHalf(f.roof) - 0.12], [(b.roofFrontS + b.roofRearS) / 2, f.cabinHalf(f.roof) - 0.09], [b.roofRearS - 0.06, f.cabinHalf(f.roof) - 0.12]], 0, -0.004);
  if (b.style === 'sedan' || b.style === 'coupe') {
    B.seam([[b.rearBaseS + 0.03, 0], [b.rearBaseS + 0.02, f.hw * 0.72], [b.rearBaseS + 0.08, f.hw * 0.8], [f.L, f.hw * 0.78]], 0, -0.004);
  }
}

function mesh(B: Brush, p: Pt[], pitch: number, bars: 'h' | 'x' | 'v', shine: string) {
  const g = B.c;
  g.save();
  B.path(p, 0.01);
  g.clip();
  g.strokeStyle = shine;
  g.lineWidth = pitch * 0.2;
  const [y0, y1] = [Math.min(...p.map((q) => q[1])), Math.max(...p.map((q) => q[1]))];
  if (bars === 'h') for (let y = y0; y < y1; y += pitch) { g.beginPath(); g.moveTo(-0.1, y); g.lineTo(1, y); g.stroke(); }
  if (bars === 'v') for (let x = 0; x < 1; x += pitch) { g.beginPath(); g.moveTo(x, y0); g.lineTo(x, y1); g.stroke(); }
  if (bars === 'x') for (let x = -1; x < 2; x += pitch) for (const d of [-1, 1]) { g.beginPath(); g.moveTo(x, y0); g.lineTo(x + d * (y1 - y0), y1); g.stroke(); }
  g.restore();
}

function front(f: BodyFrame, B: Brush) {
  const { spec, hw } = f;
  const b = spec.body;
  const st = b.style;
  const n = b.noseH;
  const c = spec.clearance;
  const g = B.c;
  const p = lampPlan(f);
  const ev = spec.id === 'ev';
  screens(f, false, (x, y) => [x, y], B);
  const dark = '#0b0c0e';
  const badge = (y: number) => {
    B.fill(Array.from({ length: 24 }, (_, i): Pt => [Math.cos(i * 0.2618) * 0.062, y + Math.sin(i * 0.2618) * 0.036]), '#cfd4d7', 0.12, 1);
    B.fill(Array.from({ length: 24 }, (_, i): Pt => [Math.cos(i * 0.2618) * 0.05, y + Math.sin(i * 0.2618) * 0.026]), '#22272a', 0.25, 0.4);
    B.line([[-0.05, y], [0.05, y]], 0.01, '#cfd4d7', 0.12, 1);
  };
  if (f.truck) {
    B.fill([[-0.1, 0.84], [hw * 0.86, 0.84], [hw * 0.84, 1.06], [-0.1, 1.06]], '#141618', 0.5, 0, 0.02);
    B.rect(-0.1, 0.99, hw * 0.8, 1.0, '#8e9497', 0.3, 0.9);
    badge(0.93);
    B.rect(-0.1, c, hw, 0.58, '#d8dadb', 0.35, 0);
    B.fill([[-0.1, 0.3], [0.5, 0.3], [0.52, 0.56], [-0.1, 0.56]], dark, 0.7, 0, 0.01);
    mesh(B, [[-0.1, 0.3], [0.5, 0.3], [0.52, 0.56], [-0.1, 0.56]], 0.045, 'h', '#3a3e41');
    B.disc(0.64, 0.42, 0.055, '#b8bfc3', 0.1, 0.8);
  } else {
    // ボンネットの前の縁
    B.seam([[-0.1, n - 0.06], [p.head[3][0] - 0.02, n - 0.072], ...(st === 'box' || st === 'van' ? [] : [[hw * 0.72, n - 0.03], [hw * 0.77, n + 0.03]] as Pt[])], 0, -0.004);
    // 上のグリル
    const gx = p.head[0][0] - 0.015;
    if (ev) {
      B.fill([[-0.1, n - 0.16], [gx, n - 0.165], [gx + 0.01, n - 0.095], [-0.1, n - 0.09]], '#101214', 0.12, 0.2, 0.01);
      B.line([[-0.1, n - 0.168], [gx, n - 0.17]], 0.008, '#5f9fd0', 0.2, 0.8);
      badge(n - 0.125);
    } else if (st === 'van') {
      const q: Pt[] = [[-0.1, 0.42], [gx - 0.02, 0.42], [gx + 0.03, n - 0.13], [gx, n - 0.09], [-0.1, n - 0.085]];
      B.fill(q, dark, 0.5, 0, 0.02);
      for (let y = 0.47; y < n - 0.12; y += 0.055) B.line([[-0.1, y], [gx + (y > 0.6 ? 0.01 : -0.015), y]], 0.02, '#cdd2d5', 0.12, 1);
      B.line([[gx - 0.02, 0.42], [gx + 0.03, n - 0.13]], 0.018, '#dfe3e5', 0.1, 1);
      badge(n - 0.17);
    } else if (st === 'suv') {
      const q: Pt[] = [[-0.1, 0.55], [gx - 0.08, 0.55], [gx + 0.02, n - 0.2], [gx - 0.02, n - 0.08], [-0.1, n - 0.08]];
      B.fill(q, dark, 0.5, 0, 0.02);
      mesh(B, q, 0.05, 'x', '#33383b');
      B.line([[-0.1, n - 0.14], [gx - 0.01, n - 0.14]], 0.022, '#3c4245', 0.25, 0.8);
      badge(n - 0.14);
    } else if (st === 'box') {
      B.fill([[-0.1, n - 0.19], [gx, n - 0.19], [gx, n - 0.075], [-0.1, n - 0.075]], dark, 0.4, 0, 0.01);
      B.line([[-0.1, n - 0.105], [gx, n - 0.105]], 0.016, '#d5d9db', 0.12, 1);
      B.line([[-0.1, n - 0.165], [gx, n - 0.165]], 0.016, '#d5d9db', 0.12, 1);
      badge(n - 0.135);
    } else if (st === 'coupe') {
      B.seam([[-0.1, n - 0.09], [0.4, n - 0.1]], 0, -0.004);
      badge(n - 0.04);
    } else {
      B.fill([[-0.1, n - 0.165], [gx, n - 0.175], [gx, n - 0.115], [-0.1, n - 0.1]], dark, 0.4, 0, 0.01);
      B.line([[-0.1, n - 0.128], [gx, n - 0.145]], 0.014, st === 'sedan' ? '#d5d9db' : '#3a4044', 0.15, 0.9);
      badge(n - 0.125);
    }
    // 下の開口部
    const top = st === 'van' ? 0.36 : st === 'suv' ? 0.47 : st === 'box' ? 0.4 : n - 0.25;
    const w = st === 'box' ? 0.42 : st === 'van' ? 0.5 : 0.56;
    const q: Pt[] = st === 'suv' || st === 'van'
      ? [[-0.1, c + 0.07], [w, c + 0.07], [w - 0.03, top], [-0.1, top]]
      : [[-0.1, c + 0.07], [w + 0.1, c + 0.07], [w + 0.03, c + 0.13], [w - 0.06, top], [-0.1, top + 0.012]];
    B.fill(q, dark, 0.6, 0, 0.02);
    mesh(B, q, st === 'coupe' ? 0.04 : 0.036, st === 'coupe' || st === 'hatch' ? 'x' : 'h', '#2c3134');
    // 端の縦長のくぼみと霧灯
    if (st !== 'box') {
      B.fill([[hw * 0.74, 0.25], [hw * 0.85, 0.27], [hw * 0.875, 0.45], [hw * 0.8, 0.42]], '#111315', 0.6, 0, 0.02);
      if (st === 'sedan' || st === 'suv' || st === 'van') B.disc(hw * 0.805, 0.33, 0.028, '#c3cace', 0.1, 0.8);
      if (st === 'sedan' || st === 'coupe') B.line([[hw * 0.755, 0.265], [hw * 0.815, 0.42]], 0.012, '#8f9699', 0.2, 0.9);
    } else B.disc(hw * 0.78, 0.36, 0.036, '#c3cace', 0.1, 0.8);
    B.rect(-0.1, 0, hw, c + 0.05, '#17191b', 0.7, 0);
    if (st === 'suv') { B.rect(-0.1, 0, hw, c + 0.09, '#191b1d', 0.7, 0); B.fill([[-0.1, c + 0.01], [0.42, c + 0.01], [0.48, c + 0.06], [-0.1, c + 0.06]], '#a9afb2', 0.35, 0.7); }
  }
  headlamp(p, B, g, f);
}

function headlamp(p: ReturnType<typeof lampPlan>, B: Brush, g: G, f: BodyFrame) {
  const h = p.head;
  const ys = h.map((q) => q[1]);
  const [lo, hi] = [Math.min(...ys), Math.max(...ys)];
  const cx = (h[0][0] + h[1][0]) / 2;
  const cy = (lo + hi) / 2;
  B.fill(h.map(([x, y]): Pt => [x + (x < cx ? -0.008 : 0.02), y + (y < cy ? -0.007 : 0.007)]), '#0a0b0c', 0.4, 0, 0.018);
  B.fill(h, lin(g, [0, lo], [0, hi], [[0, '#4a5257'], [0.5, '#23282b'], [1, '#7f898f']]), 0.07, 0.75, 0.016);
  g.save();
  B.path(h, 0.016);
  g.clip();
  // 奥の反射板のひだ
  for (let x = h[0][0]; x < h[1][0]; x += 0.02) { g.fillStyle = 'rgba(210,222,228,.13)'; g.fillRect(x, lo, 0.007, hi - lo); }
  const [bx0, by0, bx1, by1] = p.blinkF;
  B.rect(bx0, by0, bx1, by1, '#7c6a52', 0.12, 0.6, 0.006);
  for (const e of p.beam) {
    // 絵の横と縦の縮尺は違うが、メートル単位で描けば円になる
    B.disc(e.x, e.y, e.r * 1.25, '#0d0f10', 0.2, 0.5);
    B.disc(e.x, e.y, e.r * 1.08, '#c9d1d5', 0.1, 1);
    const gr = g.createRadialGradient(e.x - e.r * 0.25, e.y + e.r * 0.3, 0, e.x, e.y, e.r);
    gr.addColorStop(0, '#f4f8fa');
    gr.addColorStop(0.28, '#8d9aa1');
    gr.addColorStop(0.62, '#2b3338');
    gr.addColorStop(1, '#69767d');
    B.disc(e.x, e.y, e.r * 0.92, gr, 0.04, 0.8);
  }
  B.line(p.drl, 0.017, '#f3f6f8', 0.2, 0.1);
  const gl = lin(g, [0, lo], [0, hi], [[0, 'rgba(255,255,255,0)'], [0.72, 'rgba(255,255,255,.03)'], [0.8, 'rgba(255,255,255,.28)'], [1, 'rgba(255,255,255,.08)']]);
  g.fillStyle = gl;
  g.fillRect(h[0][0] - 0.1, lo, 0.9, hi - lo);
  g.restore();
  void f;
}

function rear(f: BodyFrame, B: Brush) {
  const { spec, hw } = f;
  const b = spec.body;
  const st = b.style;
  const g = B.c;
  const p = lampPlan(f);
  const c = spec.clearance;
  screens(f, true, (x, y) => [x, y], B);
  if (f.truck) {
    B.rect(-0.1, 0, hw, 0.62, '#17191b', 0.7, 0);
    return;
  }
  const deck = st === 'sedan' || st === 'coupe';
  const py = plateRear(f);
  // 荷室の扉
  const low = deck ? b.tailH - 0.34 : st === 'box' ? 0.42 : 0.6;
  const inner = Math.min(p.tail[0], p.blinkR[0], p.back[0]);
  if (deck) B.seam([[-0.1, low], [hw * 0.6, low], [hw * 0.74, low + 0.05], [hw * 0.78, b.tailH]], 0, -0.004);
  else B.seam([[-0.1, low], [hw * 0.72, low], [inner - 0.03 < 0.45 ? hw * 0.8 : inner - 0.02, low + 0.05], [inner - 0.03 < 0.45 ? hw * 0.8 : inner - 0.02, b.rearBaseH + 0.02], [f.cabinHalf(f.roof) - 0.05, f.roof - 0.08]], 0, -0.004);
  // ナンバーのくぼみと、上の飾り
  B.fill([[-0.1, py - 0.115], [0.24, py - 0.115], [0.27, py + 0.12], [-0.1, py + 0.12]], 'rgba(0,0,0,.38)', 0.3, 0, 0.02);
  if (st !== 'coupe' && st !== 'box') B.rect(-0.1, py + 0.115, 0.36, py + 0.14, '#c9ced1', 0.14, 1, 0.006);
  // バンパー
  B.rect(-0.1, 0, hw, c + (st === 'suv' ? 0.16 : 0.05), '#17191b', 0.7, 0);
  B.fill([[-0.1, c + 0.03], [hw * 0.62, c + 0.03], [hw * 0.68, c + 0.15], [-0.1, c + 0.16]], '#131517', 0.65, 0, 0.02);
  if (st === 'suv') B.fill([[-0.1, c + 0.02], [0.4, c + 0.02], [0.44, c + 0.08], [-0.1, c + 0.08]], '#a9afb2', 0.35, 0.7);
  B.rect(hw * 0.72, 0.36, hw * 0.9, 0.385, '#8c0f0c', 0.2, 0.2);
  if (!deck) B.seam([[-0.1, 0.5], [hw, 0.5]].map(([x, y]) => [x, st === 'box' ? 0.4 : y] as Pt), 0, -0.004);
  // ---- 尾灯 ----
  const all = [p.tail, p.blinkR, p.back];
  const x0 = Math.min(...all.map((q) => q[0])) - 0.012;
  const y0 = Math.min(...all.map((q) => q[1])) - 0.01;
  const y1 = p.tail[3] + 0.012;
  const low2 = p.blinkR[1] < p.tail[1] ? Math.min(p.blinkR[1], p.back[1]) : p.tail[1];
  if (st === 'suv' || spec.id === 'ev') B.rect(-0.1, p.tail[1] + 0.02, p.tail[0], p.tail[3] - 0.02, spec.id === 'ev' ? '#121416' : '#5c0b09', 0.1, 0.2);
  B.fill([[x0, y0], [hw + 0.02, y0], [hw + 0.02, y1], [x0, y1]], '#120708', 0.15, 0.1, 0.018);
  const lens = (r: number[], a: string, c2: string) => {
    B.rect(r[0], r[1], hw + 0.02, r[3], lin(g, [0, r[1]], [0, r[3]], [[0, c2], [0.55, a], [1, c2]]), 0.08, 0.25, 0.008);
    for (let x = r[0]; x < hw; x += 0.014) { g.fillStyle = 'rgba(0,0,0,.14)'; g.fillRect(x, r[1], 0.004, r[3] - r[1]); }
  };
  lens(p.tail, '#b01914', '#6d0c0a');
  const e = 0.016;
  B.line([[p.tail[0] + 0.02, p.tail[1] + e], [hw - 0.02, p.tail[1] + e], [hw - 0.02, p.tail[3] - e], [p.tail[0] + 0.02, p.tail[3] - e]], 0.012, '#e0463c', 0.12, 0.1);
  B.rect(p.blinkR[0], p.blinkR[1], p.blinkR[2] + 0.02, p.blinkR[3], '#a8703c', 0.1, 0.3, 0.006);
  B.rect(p.back[0], p.back[1], p.back[2] + (p.back[2] > p.blinkR[0] ? 0.02 : 0), p.back[3], '#b9bfc2', 0.1, 0.5, 0.006);
  void low2;
  // 車名のかわりの飾り
  if (st !== 'box') B.fill(Array.from({ length: 24 }, (_, i): Pt => [Math.cos(i * 0.2618) * 0.055, b.tailH - 0.06 + Math.sin(i * 0.2618) * 0.032]), '#cfd4d7', 0.12, 1);
  // 後ろのワイパー
  if (!deck) { B.line([[0, b.rearBaseH + 0.02], [0.34, b.rearBaseH + 0.075]], 0.016, '#101214', 0.6, 0); B.disc(0, b.rearBaseH + 0.02, 0.03, '#101214', 0.6, 0); }
}

/** ナンバープレート・車輪・色見本 */
function extras(f: BodyFrame, B: Brush, k: number) {
  const g = B.c;
  const s = B.s;
  const both = (fn: (q: G) => void) => { fn(g); if (s) fn(s); };
  const surf = (r: number, m: number) => { if (s) s.fillStyle = `rgb(0,${Math.round(r * 255)},${Math.round(m * 255)})`; };
  both((q) => { q.save(); q.setTransform(k, 0, 0, k, 0, 0); });
  // ナンバー
  const kei = f.spec.id === 'kei';
  const r = rng(f.spec.id.length * 97 + f.spec.length * 1000);
  const ink = kei ? '#1a1a18' : f.truck ? '#0f5a3a' : '#0f5a3a';
  g.fillStyle = kei ? '#f0c52a' : '#f1f2ee';
  g.fillRect(820, 844, 198, 98);
  surf(0.45, 0);
  s?.fillRect(820, 844, 198, 98);
  g.fillStyle = ink;
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  const jp = '"Hiragino Sans","Yu Gothic","Noto Sans CJK JP","Noto Sans JP",sans-serif';
  g.font = `600 21px ${jp}`;
  g.fillText(`練習 ${f.truck ? 400 : kei ? 580 : 300 + ((r() * 60) | 0)}`, 919, 861);
  g.font = `700 24px ${jp}`;
  g.fillText('さすせそたちつ'[(r() * 7) | 0], 838, 908);
  g.font = '800 54px "Arial Narrow",Arial,sans-serif';
  const d = () => 1 + ((r() * 9) | 0);
  g.fillText(`${d()}${d()}-${d()}${d()}`, 932, 910);
  // 車輪
  const [cx, cy, R] = [917, 733, 104];
  g.fillStyle = '#0c0d0e';
  g.beginPath(); g.arc(cx, cy, R, 0, 7); g.fill();
  surf(0.7, 0);
  s?.beginPath(); s?.arc(cx, cy, R, 0, 7); s?.fill();
  const steel = f.truck;
  surf(0.28, 0.8);
  both((q) => {
    if (q === g) {
      const gr = g.createLinearGradient(0, cy - R, 0, cy + R);
      gr.addColorStop(0, '#e4e8ea'); gr.addColorStop(0.5, '#a6abae'); gr.addColorStop(1, '#777d80');
      g.fillStyle = gr;
    }
    q.strokeStyle = q.fillStyle;
    if (steel) {
      q.beginPath(); q.arc(cx, cy, R * 0.94, 0, 7); q.fill();
      return;
    }
    q.lineWidth = 9;
    q.beginPath(); q.arc(cx, cy, R * 0.93, 0, 7); q.stroke();
    const n = f.spec.body.style === 'box' ? 8 : 5;
    for (let i = 0; i < n; i++) for (const e of n === 5 ? [-1, 1] : [0]) {
      const a = (i / n) * 6.2832 - 1.5708;
      const a1 = a + e * 0.17;
      q.lineWidth = n === 5 ? 10 : 14;
      q.beginPath();
      q.moveTo(cx + Math.cos(a) * 14, cy + Math.sin(a) * 14);
      q.lineTo(cx + Math.cos(a1) * R * 0.92, cy + Math.sin(a1) * R * 0.92);
      q.stroke();
    }
    q.beginPath(); q.arc(cx, cy, 24, 0, 7); q.fill();
  });
  g.fillStyle = '#1b1e20';
  if (steel) for (let i = 0; i < 8; i++) { g.beginPath(); g.arc(cx + Math.cos(i * 0.785) * 74, cy + Math.sin(i * 0.785) * 74, 9, 0, 7); g.fill(); }
  for (let i = 0; i < 5; i++) { g.beginPath(); g.arc(cx + Math.cos(i * 1.2566) * 16, cy + Math.sin(i * 1.2566) * 16, 3.4, 0, 7); g.fill(); }
  // 色見本（0 は塗装の色なので空けておく）
  for (const [name, [c, ro, me]] of Object.entries(COLORS)) {
    const i = SWATCH[name as Swatch];
    const x = 822 + (i % 7) * 28;
    const y = 948 + Math.floor(i / 7) * 34;
    g.fillStyle = c;
    surf(ro, me);
    both((q) => q.fillRect(x, y, 28, 34));
  }
  both((q) => q.restore());
}

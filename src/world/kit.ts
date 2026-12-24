import { IcosahedronGeometry, Matrix4, Quaternion, Vector3 } from 'three';
import type { Builder, P3 } from './builder';
import { canvasTexture, getQuality, mat, rng, type Materials } from './materials';

export const WHITE = 0xf1f1ec;
export const YELLOW = 0xe9ab1c;
const FONT = '"Hiragino Sans","Noto Sans CJK JP","Noto Sans JP","Yu Gothic","IPAGothic",sans-serif';

type HeightFn = (x: number, z: number) => number;

/** 道路標示・標識・木など、どの場所でも使う部品 */
export class Kit {
  private texts = new Map<string, ReturnType<typeof mat>>();
  constructor(readonly b: Builder, readonly m: Materials, readonly h: HeightFn = () => 0) {}

  /** 線を引く。dash を渡すと破線 */
  line(pts: [number, number][], width: number, color = WHITE, dash?: [number, number]) {
    const step = 4;
    let along = 0;
    const L: [number, number][] = [];
    const R: [number, number][] = [];
    // 角でも幅が保たれるように、隣り合う線分の向きを平均する
    for (let i = 0; i < pts.length; i++) {
      const a = pts[Math.max(0, i - 1)];
      const c = pts[Math.min(pts.length - 1, i + 1)];
      const l = Math.hypot(c[0] - a[0], c[1] - a[1]) || 1;
      const nx = ((c[1] - a[1]) / l) * (width / 2);
      const nz = (-(c[0] - a[0]) / l) * (width / 2);
      L.push([pts[i][0] + nx, pts[i][1] + nz]);
      R.push([pts[i][0] - nx, pts[i][1] - nz]);
    }
    const at = (p: [number, number]): P3 => [p[0], this.h(p[0], p[1]) + 0.012, p[1]];
    const mix = (p: [number, number], q: [number, number], t: number): [number, number] => [p[0] + (q[0] - p[0]) * t, p[1] + (q[1] - p[1]) * t];
    for (let i = 0; i < pts.length - 1; i++) {
      const len = Math.hypot(pts[i + 1][0] - pts[i][0], pts[i + 1][1] - pts[i][1]);
      if (len < 1e-4) continue;
      const cut = (s: number, e: number) => {
        const n = Math.max(1, Math.ceil((e - s) / step));
        for (let k = 0; k < n; k++) {
          const t0 = (s + ((e - s) * k) / n) / len;
          const t1 = (s + ((e - s) * (k + 1)) / n) / len;
          this.b.poly(this.m.paint, [at(mix(R[i], R[i + 1], t0)), at(mix(R[i], R[i + 1], t1)), at(mix(L[i], L[i + 1], t1)), at(mix(L[i], L[i + 1], t0))], { color, normal: [0, 1, 0] });
        }
      };
      if (!dash) cut(0, len);
      else {
        const period = dash[0] + dash[1];
        let k = Math.floor(along / period);
        for (; k * period < along + len; k++) {
          const s = Math.max(0, k * period - along);
          const e = Math.min(len, k * period + dash[0] - along);
          if (e - s > 0.02) cut(s, e);
        }
      }
      along += len;
    }
  }

  /** 向き yaw の座標で置く長方形の標示（w: 横, l: 奥行き） */
  mark(x: number, z: number, yaw: number, w: number, l: number, color = WHITE, dx = 0, dz = 0) {
    this.shape(x, z, yaw, [[dx - w / 2, dz + l / 2], [dx + w / 2, dz + l / 2], [dx + w / 2, dz - l / 2], [dx - w / 2, dz - l / 2]], color);
  }

  /** 進行方向を -z とした座標の凸多角形 */
  shape(x: number, z: number, yaw: number, pts: [number, number][], color = WHITE) {
    const c = Math.cos(yaw);
    const s = Math.sin(yaw);
    let area = 0;
    pts.forEach(([ax, az], i) => {
      const [bx, bz] = pts[(i + 1) % pts.length];
      area += bx * az - ax * bz;
    });
    if (area < 0) pts = [...pts].reverse();
    this.b.poly(this.m.paint, pts.map(([lx, lz]): P3 => {
      const wx = x + lx * c + lz * s;
      const wz = z - lx * s + lz * c;
      return [wx, this.h(wx, wz) + 0.012, wz];
    }), { color, normal: [0, 1, 0] });
  }

  arrow(x: number, z: number, yaw: number, kind: 's' | 'l' | 'r' | 'sl' | 'sr', color = WHITE) {
    const bar = (a: [number, number][]) => this.shape(x, z, yaw, a, color);
    if (kind.includes('s')) {
      bar([[-0.08, 2.4], [0.08, 2.4], [0.08, -1.2], [-0.08, -1.2]]);
      bar([[-0.42, -1.2], [0.42, -1.2], [0, -2.6]]);
    } else bar([[-0.08, 2.4], [0.08, 2.4], [0.08, 0], [-0.08, 0]]);
    for (const d of [-1, 1]) {
      if (!kind.includes(d < 0 ? 'l' : 'r')) continue;
      const y0 = kind.includes('s') ? 0.7 : 0;
      const f = (a: [number, number][]) => (d < 0 ? a : (a.map(([u, v]) => [-u, v]).reverse() as [number, number][]));
      bar(f([[-0.75, y0 - 0.35], [-0.75, y0 - 0.65], [0.08, y0 - 0.1], [0.08, y0 + 0.4]].reverse() as [number, number][]));
      bar(f([[-0.75, y0 + 0.35], [-0.75, y0 - 1.35], [-1.45, y0 - 0.9]]));
    }
  }

  /** 横断歩道。yaw は車の進行方向、w は道幅 */
  crosswalk(x: number, z: number, yaw: number, w: number, l = 3.6) {
    const n = Math.floor(w / 0.9);
    for (let i = 0; i < n; i++) this.mark(x, z, yaw, 0.45, l, WHITE, (i - (n - 1) / 2) * 0.9);
  }

  /** 路面の文字（縦長に書く） */
  text(str: string, x: number, z: number, yaw: number, w: number, l: number, color = '#f1f1ec') {
    const key = str + color;
    let m = this.texts.get(key);
    if (!m) {
      const chars = [...str];
      const map = canvasTexture(128, 128 * chars.length, (g) => {
        g.fillStyle = color;
        g.textAlign = 'center';
        g.textBaseline = 'middle';
        g.font = `900 118px ${FONT}`;
        chars.forEach((ch, i) => g.fillText(ch, 64, 128 * i + 68));
      });
      m = this.m.own(mat({ map, alphaTest: 0.4, layer: 3, rough: 0.8 }));
      this.texts.set(key, m);
    }
    const c = Math.cos(yaw);
    const s = Math.sin(yaw);
    const at = (lx: number, lz: number): P3 => {
      const wx = x + lx * c + lz * s;
      const wz = z - lx * s + lz * c;
      return [wx, this.h(wx, wz) + 0.014, wz];
    };
    this.b.poly(m, [at(-w / 2, l / 2), at(w / 2, l / 2), at(w / 2, -l / 2), at(-w / 2, -l / 2)], { uvs: [[0, 0], [1, 0], [1, 1], [0, 1]], normal: [0, 1, 0] });
  }

  /** 標識の柱と板。yaw は「見る車」の進行方向 */
  sign(kind: SignKind, x: number, z: number, yaw: number, o: { h?: number; size?: number; pole?: boolean; y?: number } = {}) {
    const y = o.y ?? this.h(x, z);
    const h = o.h ?? 2.4;
    const def = signFace(kind);
    const size = o.size ?? 0.62;
    const w = size * (def.w / def.h) * (def.scale ?? 1);
    const hh = size * (def.scale ?? 1);
    if (o.pole !== false) this.b.pole(this.m.solid, x, y, z, 0.035, h + hh * 0.6, 0xc9ccce);
    this.board(this.m.sign(kind, def.w, def.h, def.draw), x, y + h, z, yaw, w, hh);
  }

  /** 進行方向 yaw の車に正面を向けた板。y は板の下端 */
  board(m: Parameters<Builder['poly']>[0], x: number, y: number, z: number, yaw: number, w: number, h: number, fwd = 0.05) {
    const c = Math.cos(yaw);
    const s = Math.sin(yaw);
    const at = (lx: number, ly: number): P3 => [x + lx * c + fwd * s, y + ly, z - lx * s + fwd * c];
    this.b.poly(m, [at(-w / 2, 0), at(w / 2, 0), at(w / 2, h), at(-w / 2, h)], { uvs: [[0, 0], [1, 0], [1, 1], [0, 1]], cast: true });
  }

  /** 文字だけの看板 */
  plate(text: string, bg: string, fg: string, x: number, y: number, z: number, yaw: number, w: number, h: number) {
    const px = Math.round(Math.min(1024, (256 * w) / h));
    const f = label(text, bg, fg, px, 256);
    this.board(this.m.sign(`plate:${text}${bg}${px}`, px, 256, f.draw), x, y, z, yaw, w, h);
  }

  private leaf = [new IcosahedronGeometry(1, 0), new IcosahedronGeometry(1, 1)];
  tree(x: number, z: number, size: number, rand: () => number, kind: 'round' | 'cedar' = 'round') {
    const y = this.h(x, z) - 0.1;
    const M = new Matrix4();
    const Q = new Quaternion();
    if (kind === 'cedar') {
      const c = [0x2f4a33, 0x35533a, 0x2a4230][(rand() * 3) | 0];
      this.b.pole(this.m.solid, x, y, z, 0.16 * size, 1.6 * size, 0x5b4a3a, 0.13 * size, 5);
      this.b.pole(this.m.foliage, x, y + 1.1 * size, z, 1.45 * size, 3.2 * size, c, 0.55 * size, 6);
      this.b.pole(this.m.foliage, x, y + 3.2 * size, z, 1.05 * size, 3.6 * size, c, 0.02, 6);
      return;
    }
    // 木ごとの乱数を使い、画質が変わっても街並みの配置が変わらないようにする
    const r = rng(Math.round(Math.abs(x * 73.1 + z * 31.7) * 10) + 1);
    const cs = [0x55773c, 0x4c6c36, 0x638545, 0x5a7a3a];
    this.b.pole(this.m.solid, x, y, z, 0.13 * size, 2.3 * size, 0x6a5642, 0.09 * size, 5);
    if (getQuality() !== 'low') {
      const c = cs[(r() * cs.length) | 0];
      for (let i = 0; i < 4; i++) {
        const s = size * (0.72 + r() * 0.4) * (i === 3 ? 0.85 : 1);
        const a = (i / 3) * Math.PI * 2 + r();
        const off = i === 3 ? 0.1 : 0.62;
        this.leafBall([x + Math.cos(a) * off * size, y + size * (i === 3 ? 3.75 : 2.55 + r() * 0.55), z + Math.sin(a) * off * size], s, [x, y + size * 2.6, z], c, r);
      }
      return;
    }
    for (let i = 0; i < 3; i++) {
      const s = size * (0.85 + r() * 0.5);
      Q.setFromAxisAngle(new Vector3(r(), r(), r()).normalize(), r() * 6);
      M.compose(new Vector3(x + (r() - 0.5) * size * 1.1, y + size * (2.4 + i * 0.6 + r() * 0.3), z + (r() - 0.5) * size * 1.1), Q, new Vector3(s, s * 0.85, s));
      this.b.geo(this.m.foliage, this.leaf[0], M, cs[(r() * cs.length) | 0]);
    }
  }

  /** 葉のかたまり。暗い芯のまわりに、葉の絵の板を並べる */
  private leafBall(o: P3, s: number, center: P3, color: number, r: () => number, cards = 13) {
    const M = new Matrix4().compose(new Vector3(...o), new Quaternion().setFromAxisAngle(new Vector3(r(), 1, r()).normalize(), r() * 6), new Vector3(s * 0.8, s * 0.68, s * 0.8));
    this.b.geo(this.m.foliage, this.leaf[0], M, mix(color, 0x1f2a16, 0.55));
    const n = new Vector3();
    const u = new Vector3();
    const v = new Vector3();
    const out = new Vector3();
    for (let i = 0; i < cards; i++) {
      // 球の表面にほぼ均等に並べる
      const h = 1 - (2 * (i + 0.5)) / cards;
      const a = i * 2.39996 + r() * 0.7;
      const q = Math.sqrt(1 - h * h);
      n.set(Math.cos(a) * q, h, Math.sin(a) * q);
      const px = o[0] + n.x * s * 0.74;
      const py = o[1] + n.y * s * 0.62;
      const pz = o[2] + n.z * s * 0.74;
      out.set(px - center[0], (py - center[1]) * 0.9 + 0.35 * s, pz - center[2]).normalize();
      n.x += (r() - 0.5) * 0.9;
      n.y += (r() - 0.5) * 0.9;
      n.z += (r() - 0.5) * 0.9;
      n.normalize();
      u.set(r() - 0.5, r() - 0.5, r() - 0.5).cross(n).normalize();
      v.copy(n).cross(u);
      const w = s * (0.78 + r() * 0.3);
      const at = (a1: number, b1: number): P3 => [px + (u.x * a1 + v.x * b1) * w, py + (u.y * a1 + v.y * b1) * w, pz + (u.z * a1 + v.z * b1) * w];
      const shade = 0.72 + 0.5 * Math.max(0, Math.min(1, (py - center[1]) / (s * 2.2) + 0.45)) + (r() - 0.5) * 0.12;
      this.b.poly(this.m.leaves, [at(-1, -1), at(1, -1), at(1, 1), at(-1, 1)], { color: scaleColor(color, shade), uvs: [[0, 0], [1, 0], [1, 1], [0, 1]], normal: [out.x, out.y, out.z], receive: false });
    }
  }

  shrub(x: number, z: number, s: number, rand: () => number) {
    const pick = [0x4f6f38, 0x5b7c41][(rand() * 2) | 0];
    const turn = rand() * 6;
    if (getQuality() !== 'low') {
      const y = this.h(x, z);
      this.leafBall([x, y + s * 0.42, z], s * 0.8, [x, y, z], pick, rng(Math.round(Math.abs(x * 73.1 + z * 31.7) * 10) + 1), 9);
      return;
    }
    const M = new Matrix4().compose(new Vector3(x, this.h(x, z) + s * 0.35, z), new Quaternion().setFromAxisAngle(new Vector3(0, 1, 0), turn), new Vector3(s, s * 0.7, s));
    this.b.geo(this.m.foliage, this.leaf[0], M, pick);
  }

  /** 電柱 */
  utilityPole(x: number, z: number, yaw: number) {
    const y = this.h(x, z);
    this.b.pole(this.m.solid, x, y, z, 0.17, 9.5, 0x9a9891, 0.12);
    const c = Math.cos(yaw);
    const s = Math.sin(yaw);
    for (const h of [8.9, 8.1]) this.b.beam(this.m.solid, [x - 0.8 * c, y + h, z + 0.8 * s], [x + 0.8 * c, y + h, z - 0.8 * s], 0.09, 0x6d6f70);
    this.b.pole(this.m.solid, x + 0.32 * c, y + 6.7, z - 0.32 * s, 0.2, 0.8, 0x8b9092);
  }

  wires(a: [number, number], c: [number, number], yaw: number) {
    const cs = Math.cos(yaw);
    const sn = Math.sin(yaw);
    for (const [o, h] of [[-0.7, 9], [0.7, 9], [0, 8.2], [0.1, 6.4]] as const) {
      let prev: P3 | null = null;
      for (let i = 0; i <= 4; i++) {
        const t = i / 4;
        const x = a[0] + (c[0] - a[0]) * t + o * cs;
        const z = a[1] + (c[1] - a[1]) * t - o * sn;
        const y0 = this.h(a[0], a[1]) * (1 - t) + this.h(c[0], c[1]) * t;
        const cur: P3 = [x, y0 + h - 0.7 * 4 * t * (1 - t), z];
        if (prev) this.b.beam(this.m.solid, prev, cur, 0.035, 0x2c2e30, false);
        prev = cur;
      }
    }
  }

  /** 街灯。腕は道路側（yaw の車から見て右）へ伸びる */
  streetLight(x: number, z: number, yaw: number, lamps: [number, number, number][], h = 7, reach = 1.8) {
    const y = this.h(x, z);
    const c = Math.cos(yaw);
    const s = Math.sin(yaw);
    this.b.pole(this.m.solid, x, y, z, 0.09, h, 0x8f9598, 0.06);
    this.b.beam(this.m.solid, [x, y + h, z], [x + reach * c, y + h + 0.25, z - reach * s], 0.07, 0x8f9598);
    const lx = x + reach * c;
    const lz = z - reach * s;
    this.b.box(this.m.solid, lx, y + h + 0.16, lz, 0.6, 0.12, 0.25, { rot: yaw, color: 0xd8dbdc, bottom: true });
    lamps.push([lx, y + h + 0.14, lz]);
  }
}

export type SignKind =
  | 'stop' | 'slow' | 'crossing' | 'rail' | 'noparking' | 'oneway' | 'curve' | 'merge' | 'ic' | 'exit' | 'toll' | 'parking' | 'km'
  | 'limit20' | 'limit30' | 'limit40' | 'limit50' | 'limit80' | 'limit100' | 's-course' | 'crank' | 'hill' | 'parallel' | 'garage' | 'start';

interface Face {
  w: number;
  h: number;
  scale?: number;
  draw: (g: CanvasRenderingContext2D, w: number, h: number) => void;
}

const label = (text: string, bg: string, fg = '#fff', w = 512, h = 192, scale = 1.4): Face => ({
  w, h, scale,
  draw(g) {
    g.fillStyle = fg;
    g.fillRect(0, 0, w, h);
    g.fillStyle = bg;
    g.fillRect(8, 8, w - 16, h - 16);
    g.fillStyle = fg;
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    const lines = text.split('\n');
    const size = Math.min((h * 0.72) / lines.length, (w * 0.88) / Math.max(...lines.map((l) => [...l].reduce((a, ch) => a + (ch.charCodeAt(0) < 256 ? 0.6 : 1), 0))));
    g.font = `800 ${size}px ${FONT}`;
    lines.forEach((l, i) => g.fillText(l, w / 2, h / 2 + (i - (lines.length - 1) / 2) * size * 1.2 + size * 0.05));
  },
});

const disc = (inner: (g: CanvasRenderingContext2D) => void, ring = '#c8202b', bg = '#fff'): Face => ({
  w: 256, h: 256,
  draw(g) {
    g.fillStyle = '#fff';
    g.beginPath(); g.arc(128, 128, 126, 0, 7); g.fill();
    g.fillStyle = ring;
    g.beginPath(); g.arc(128, 128, 120, 0, 7); g.fill();
    g.fillStyle = bg;
    g.beginPath(); g.arc(128, 128, 92, 0, 7); g.fill();
    inner(g);
  },
});

const limit = (n: number) => disc((g) => {
  g.fillStyle = '#1c3f94';
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  g.font = `900 ${n >= 100 ? 92 : 120}px Arial, ${FONT}`;
  g.fillText(String(n), 128, 136);
});

const diamond = (inner: (g: CanvasRenderingContext2D) => void): Face => ({
  w: 256, h: 256, scale: 1.15,
  draw(g) {
    const d = (r: number, c: string) => {
      g.fillStyle = c;
      g.beginPath(); g.moveTo(128, 128 - r); g.lineTo(128 + r, 128); g.lineTo(128, 128 + r); g.lineTo(128 - r, 128); g.fill();
    };
    d(127, '#1b1b1b');
    d(116, '#f3c11b');
    g.strokeStyle = g.fillStyle = '#1b1b1b';
    g.lineWidth = 16;
    g.lineCap = g.lineJoin = 'round';
    inner(g);
  },
});

const triangle = (text: string, sub?: string): Face => ({
  w: 256, h: 230, scale: 1.15,
  draw(g) {
    const t = (k: number, c: string) => {
      g.fillStyle = c;
      g.beginPath(); g.moveTo(k * 1.6, k); g.lineTo(256 - k * 1.6, k); g.lineTo(128, 226 - k * 1.7); g.fill();
    };
    t(2, '#fff');
    t(8, '#c4202c');
    t(17, '#fff');
    t(21, '#c4202c');
    g.fillStyle = '#fff';
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    g.font = `900 52px ${FONT}`;
    g.fillText(text, 128, 74);
    if (sub) {
      g.font = `800 26px Arial`;
      g.fillText(sub, 128, 118);
    }
  },
});

const faces: Record<SignKind, Face> = {
  stop: triangle('止まれ', 'STOP'),
  slow: triangle('徐行', 'SLOW'),
  limit20: limit(20), limit30: limit(30), limit40: limit(40), limit50: limit(50), limit80: limit(80), limit100: limit(100),
  crossing: {
    w: 256, h: 256, scale: 1.1,
    draw(g) {
      g.fillStyle = '#1558a8';
      g.beginPath(); g.moveTo(128, 6); g.lineTo(250, 100); g.lineTo(206, 250); g.lineTo(50, 250); g.lineTo(6, 100); g.fill();
      g.fillStyle = '#fff';
      g.beginPath(); g.moveTo(128, 52); g.lineTo(204, 214); g.lineTo(52, 214); g.fill();
      g.fillStyle = '#1a1a1a';
      g.beginPath(); g.arc(128, 100, 13, 0, 7); g.fill();
      g.lineWidth = 15; g.lineCap = 'round'; g.strokeStyle = '#1a1a1a';
      g.beginPath(); g.moveTo(128, 122); g.lineTo(126, 160); g.lineTo(104, 200); g.moveTo(126, 160); g.lineTo(150, 198); g.moveTo(104, 146); g.lineTo(128, 128); g.lineTo(152, 148); g.stroke();
    },
  },
  rail: diamond((g) => {
    g.fillRect(70, 118, 116, 44);
    g.fillRect(84, 88, 34, 36);
    g.beginPath(); g.arc(92, 172, 13, 0, 7); g.arc(128, 172, 13, 0, 7); g.arc(164, 172, 13, 0, 7); g.fill();
    g.fillRect(156, 92, 14, 30);
  }),
  curve: diamond((g) => {
    g.beginPath(); g.moveTo(148, 188); g.quadraticCurveTo(152, 122, 100, 84); g.stroke();
    g.beginPath(); g.moveTo(84, 118); g.lineTo(92, 78); g.lineTo(132, 78); g.fill();
  }),
  merge: diamond((g) => {
    g.beginPath(); g.moveTo(140, 192); g.lineTo(140, 74); g.moveTo(92, 180); g.quadraticCurveTo(96, 138, 138, 118); g.stroke();
    g.beginPath(); g.moveTo(112, 92); g.lineTo(140, 54); g.lineTo(168, 92); g.fill();
  }),
  noparking: disc((g) => {
    g.strokeStyle = '#c8202b'; g.lineWidth = 26;
    g.beginPath(); g.moveTo(62, 62); g.lineTo(194, 194); g.stroke();
  }, '#c8202b', '#1e4fa0'),
  oneway: {
    w: 256, h: 110,
    draw(g) {
      g.fillStyle = '#fff'; g.fillRect(0, 0, 256, 110);
      g.fillStyle = '#1558a8'; g.fillRect(6, 6, 244, 98);
      g.fillStyle = '#fff'; g.fillRect(76, 40, 150, 30);
      g.beginPath(); g.moveTo(26, 55); g.lineTo(86, 18); g.lineTo(86, 92); g.fill();
    },
  },
  ic: label('高速道路 入口\n環状自動車道', '#0a7a4b', '#fff', 640, 300, 2.2),
  exit: label('出口 IC\n一般道路', '#0a7a4b', '#fff', 512, 300, 3.4),
  toll: label('料金所  ETC 20km/h', '#0a7a4b', '#fff', 896, 160, 1.5),
  parking: label('P', '#1558a8', '#fff', 256, 256, 1.6),
  km: label('100', '#0a7a4b', '#fff', 256, 160, 0.8),
  's-course': label('S字', '#1558a8'),
  crank: label('クランク', '#1558a8'),
  hill: label('坂道', '#1558a8'),
  parallel: label('縦列駐車', '#1558a8'),
  garage: label('方向変換', '#1558a8'),
  start: label('発着所', '#a63d2f'),
};
const signFace = (k: SignKind) => faces[k];

/** 建物。窓の模様は約3mごとに並ぶ */
export function building(k: Kit, x: number, z: number, w: number, d: number, floors: number, seed: number, rot = 0) {
  const r = rng(seed);
  const y = k.h(x, z);
  const h = floors * 3 + 0.6;
  const kind = floors >= 5 ? (r() < 0.55 ? 'office' : 'flat') : floors >= 3 ? 'flat' : 'house';
  const palette = {
    office: [0x9da5a9, 0xb9b4a8, 0x7f8a92, 0xc9c6bd],
    flat: [0xd9d2c3, 0xc7b8a3, 0xe3ded2, 0xb79f8a, 0xcfd2d0],
    house: [0xe4dccb, 0xcdbfa9, 0xd6d8d4, 0xb8a58f],
  }[kind];
  const color = palette[(r() * palette.length) | 0];
  k.b.box(k.m.facade(kind, (r() * 2) | 0), x, y, z, w, h, d, { rot, wallUv: 3.2, top: false, color });
  const roof = kind === 'house' ? [0x4a4e57, 0x5d4a42, 0x3f4a4a][(r() * 3) | 0] : 0x8c8d8a;
  if (kind === 'house' && floors <= 2) {
    // 切妻屋根
    const c = Math.cos(rot);
    const s = Math.sin(rot);
    const o = 0.4;
    const hw = w / 2 + o;
    const hd = d / 2 + o;
    const rh = Math.min(w, d) * 0.28;
    const at = (lx: number, ly: number, lz: number): P3 => [x + lx * c + lz * s, y + h + ly, z - lx * s + lz * c];
    const S = k.m.solid;
    k.b.poly(S, [at(-hw, 0, hd), at(hw, 0, hd), at(hw, rh, 0), at(-hw, rh, 0)], { color: roof, cast: true });
    k.b.poly(S, [at(hw, 0, -hd), at(-hw, 0, -hd), at(-hw, rh, 0), at(hw, rh, 0)], { color: roof, cast: true });
    k.b.poly(S, [at(hw - o, 0, hd), at(hw - o, 0, -hd), at(hw - o, rh, 0)], { color: 0xd8d0c0, cast: true });
    k.b.poly(S, [at(-hw + o, 0, -hd), at(-hw + o, 0, hd), at(-hw + o, rh, 0)], { color: 0xd8d0c0, cast: true });
    k.b.poly(S, [at(-hw, 0, -hd), at(hw, 0, -hd), at(hw, 0, hd), at(-hw, 0, hd)], { color: 0x8a8378 });
  } else {
    k.b.box(k.m.solid, x, y + h, z, w + 0.3, 0.5, d + 0.3, { rot, color: roof, bottom: true });
    if (floors >= 4) k.b.box(k.m.solid, x + (r() - 0.5) * w * 0.4, y + h + 0.5, z + (r() - 0.5) * d * 0.3, 2.8, 2.2, 2.4, { rot, color: 0xa7a8a4 });
  }
}

const mix = (a: number, b: number, t: number) => {
  const f = (s: number) => Math.round(((a >> s) & 255) * (1 - t) + ((b >> s) & 255) * t) << s;
  return f(16) | f(8) | f(0);
};
const scaleColor = (c: number, k: number) => {
  const f = (s: number) => Math.min(255, Math.round(((c >> s) & 255) * k)) << s;
  return f(16) | f(8) | f(0);
};

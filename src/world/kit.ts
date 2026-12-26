import { IcosahedronGeometry, Matrix4, Quaternion, Vector3 } from 'three';
import { linear, type Builder, type P3 } from './builder';
import { canvasTexture, getQuality, mat, rng, type Materials } from './materials';

export const WHITE = 0xf1f1ec;
export const YELLOW = 0xe9ab1c;
export const FONT = '"Hiragino Sans","Noto Sans CJK JP","Noto Sans JP","Yu Gothic","IPAGothic",sans-serif';

type HeightFn = (x: number, z: number) => number;

/** 道路標示・標識・木など、どの場所でも使う部品 */
export class Kit {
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
    let m = this.m.texts.get(key);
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
      this.m.texts.set(key, m);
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

  /** 文字だけの看板。tall を true にすると縦書き */
  plate(text: string, bg: string, fg: string, x: number, y: number, z: number, yaw: number, w: number, h: number, tall = false, fine = 256) {
    if (tall) {
      const chars = [...text];
      const m = this.m.sign(`tall:${text}${bg}`, 192, 256, (g) => {
        g.fillStyle = bg; g.fillRect(0, 0, 192, 256);
        g.strokeStyle = 'rgba(0,0,0,.25)'; g.lineWidth = 4; g.strokeRect(2, 2, 188, 252);
        g.fillStyle = fg; g.textAlign = 'center'; g.textBaseline = 'middle';
        const two = chars.length > 3;
        const n = two ? 2 : chars.length;
        const size = Math.min(two ? 88 : 150, 232 / n);
        g.font = `900 ${size * 0.94}px ${FONT}`;
        chars.forEach((c, i) => g.fillText(c, two ? 138 - Math.floor(i / 2) * 88 : 96, 128 + ((two ? i % 2 : i) - (n - 1) / 2) * size * 1.02 + 4));
      });
      this.board(m, x, y, z, yaw, w, h, 0);
      return;
    }
    // 幅を 1/8 刻みにそろえ、同じ文字の看板で絵を使い回す
    const px = fine * Math.min(4, Math.max(0.25, Math.round((8 * w) / h) / 8));
    const f = label(text, bg, fg, px, fine);
    this.board(this.m.sign(`plate:${text}${bg}${px}:${fine}`, px, fine, f.draw), x, y, z, yaw, w, h);
  }

  /** 停めてある車（props.ts がまとめて描く） */
  readonly cars: { index: number; M: Matrix4; color: number }[] = [];

  private core = new IcosahedronGeometry(1, 1);
  /** 木。lite は遠くの森用 */
  tree(x: number, z: number, size: number, rand: () => number, kind: 'round' | 'cedar' = 'round', lite = false, leaf?: [count: number, size: number]) {
    const y = this.h(x, z) - 0.1;
    if (kind === 'cedar') rand();
    // 木ごとの乱数を使い、画質が変わっても街並みの配置が変わらないようにする
    const r = rng(Math.round(Math.abs(x * 73.1 + z * 31.7) * 10) + 1);
    const low = getQuality() === 'low';
    if (kind === 'cedar') return this.cedar(x, y, z, size, r, lite || low);
    const tint = [0xefe6e0, 0xdcdcc4, 0xeadfbe, 0xcdd2c0][(r() * 4) | 0];
    const H = size * (4.6 + r() * 1.3);
    const trunk = size * (1.75 + r() * 0.5);
    const R = size * (1.35 + r() * 0.35);
    const cy = y + trunk + (H - trunk) * 0.48;
    const ry = (H - trunk) * 0.56;
    const lean = [(r() - 0.5) * 0.3 * size, (r() - 0.5) * 0.3 * size];
    const fork: P3 = [x + lean[0] * 0.5, y + trunk, z + lean[1] * 0.5];
    this.b.limb(this.m.bark, [x, y - 0.1, z], fork, 0.15 * size, 0.095 * size, 0xcfc4b6, lite ? 4 : 8, 0.6);
    const limbs = lite ? 0 : low ? 2 : 5;
    for (let i = 0; i < limbs; i++) {
      const a = (i / limbs) * Math.PI * 2 + r();
      const e: P3 = [x + lean[0] + Math.cos(a) * R * 0.62, cy + ry * (r() * 0.7 - 0.1), z + lean[1] + Math.sin(a) * R * 0.62];
      this.b.limb(this.m.bark, [fork[0], fork[1] - 0.1, fork[2]], e, 0.065 * size, 0.022 * size, 0xb8ac9d, 4, 0.6, false);
    }
    // 芯：向こうが透けすぎないようにし、影も落とす
    const M = new Matrix4().compose(new Vector3(x + lean[0], cy, z + lean[1]), new Quaternion().setFromAxisAngle(new Vector3(0, 1, 0), r() * 6), new Vector3(R * 0.7, ry * 0.74, R * 0.7));
    this.b.geo(this.m.foliage, this.core, M, 0x9a9a90);
    const n = leaf?.[0] ?? (lite ? 9 : low ? 14 : getQuality() === 'high' ? 62 : 38);
    this.crown([x + lean[0], cy, z + lean[1]], R, ry, n, (leaf?.[1] ?? (lite ? 1.05 : low ? 0.9 : getQuality() === 'high' ? 0.64 : 0.74)) * size, tint, r);
  }

  /** 楕円体の表面に沿って、葉の束の絵を並べる */
  private crown(o: P3, R: number, ry: number, n: number, w: number, tint: number, r: () => number) {
    const nn = new Vector3();
    const u = new Vector3();
    const v = new Vector3();
    const T = linear(tint);
    for (let i = 0; i < n; i++) {
      const h = 1 - (1.86 * (i + 0.5)) / n;
      const a = i * 2.39996 + r() * 0.9;
      const q = Math.sqrt(Math.max(0, 1 - h * h));
      // でこぼこのある輪郭にする
      const lump = 0.74 + 0.2 * Math.sin(a * 2.3 + h * 4 + o[0]) + r() * 0.18;
      const dir: P3 = [Math.cos(a) * q, h, Math.sin(a) * q];
      const c: P3 = [o[0] + dir[0] * R * lump, o[1] + dir[1] * ry * lump, o[2] + dir[2] * R * lump];
      nn.set(dir[0] + (r() - 0.5) * 1.5, dir[1] * 0.8 + (r() - 0.5) * 1.3 + 0.15, dir[2] + (r() - 0.5) * 1.5).normalize();
      u.set(r() - 0.5, r() - 0.5, r() - 0.5).cross(nn).normalize();
      v.copy(nn).cross(u);
      const s = w * (0.8 + r() * 0.45);
      const pts: P3[] = [];
      const nor: P3[] = [];
      const col: P3[] = [];
      for (const [e, f] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) {
        const p: P3 = [c[0] + (u.x * e + v.x * f) * s, c[1] + (u.y * e + v.y * f) * s, c[2] + (u.z * e + v.z * f) * s];
        const k: P3 = [(p[0] - o[0]) / R, (p[1] - o[1]) / ry + 0.25, (p[2] - o[2]) / R];
        const l = Math.hypot(...k) || 1;
        pts.push(p);
        nor.push([k[0] / l, k[1] / l, k[2] / l]);
        // 下のほう・内側ほど暗い
        const g = Math.min(1.12, 0.5 + 0.34 * Math.min(1.2, l) + 0.3 * Math.max(-0.6, (p[1] - o[1]) / ry));
        col.push([T[0] * g, T[1] * g, T[2] * g]);
      }
      this.b.card(this.m.leaves, pts, nor, col, [[0, 0], [1, 0], [1, 1], [0, 1]], getQuality() === 'high');
    }
  }

  private cedar(x: number, y: number, z: number, size: number, r: () => number, lite: boolean) {
    const H = size * (6.2 + r() * 2.2);
    const W = size * (1.7 + r() * 0.4);
    this.b.limb(this.m.bark, [x, y, z], [x, y + H * 0.55, z], 0.15 * size, 0.07 * size, 0xb39c88, lite ? 4 : 6, 0.5);
    const tone = 0.8 + r() * 0.42;
    const turn = r() * 3;
    const planes = lite ? 2 : 3;
    const rows = lite ? 2 : 4;
    const y0 = y + H * 0.14;
    const core = new Matrix4().makeScale(W * 0.2, H * 0.36, W * 0.2).setPosition(x, y + H * 0.5, z);
    this.b.geo(this.m.foliage, this.core, core, 0x8f9a86);
    for (let i = 0; i < rows; i++) {
      const t = i / rows;
      const w = W * (1 - t * 0.8) * (0.92 + r() * 0.16);
      const h = (H * 0.92) * (lite ? 0.62 : 0.4);
      const b = y0 + (H * 0.88 - h) * (i / Math.max(1, rows - 1));
      for (let p = 0; p < planes; p++) {
        const a = turn + (p / planes) * Math.PI + i * 0.6;
        const c = Math.cos(a) * w;
        const s = Math.sin(a) * w;
        const g = tone * (0.95 + 0.4 * t);
        const d = tone * (0.6 + 0.4 * t);
        const C = Math.cos(a) * 0.86;
        const S = Math.sin(a) * 0.86;
        this.b.card(this.m.cedar, [[x - c, b, z - s], [x + c, b, z + s], [x + c, b + h, z + s], [x - c, b + h, z - s]], [[-C, 0.4, -S], [C, 0.4, S], [C, 0.6, S], [-C, 0.6, -S]], [[d, d, d], [d, d, d], [g, g, g], [g, g, g]], [[0, 0], [1, 0], [1, 1], [0, 1]], getQuality() === 'high');
      }
    }
  }

  shrub(x: number, z: number, s: number, rand: () => number) {
    rand();
    rand();
    const y = this.h(x, z);
    const r = rng(Math.round(Math.abs(x * 73.1 + z * 31.7) * 10) + 1);
    const M = new Matrix4().makeScale(s * 0.68, s * 0.56, s * 0.68).setPosition(x, y + s * 0.4, z);
    this.b.geo(this.m.foliage, this.core, M, 0xa5a59a);
    this.crown([x, y + s * 0.42, z], s * 0.8, s * 0.62, getQuality() === 'low' ? 6 : 11, s * 0.55, [0xffffff, 0xdfeccb][(r() * 2) | 0], r);
  }

  /** 低く刈り込んだ植え込み。(x, z) が中心で、yaw の向きに長さ len */
  hedge(x: number, z: number, yaw: number, len: number, w = 0.8, h = 0.62) {
    const y = this.h(x, z);
    const r = rng(Math.round(Math.abs(x * 73.1 + z * 31.7) * 10) + 1);
    const c = Math.cos(yaw);
    const s = Math.sin(yaw);
    const T = linear([0xe9f2cf, 0xffffff, 0xf0e6c0][(r() * 3) | 0]);
    this.b.box(this.m.foliage, x, y, z, w * 0.96, h * 0.97, len, { rot: yaw, color: 0xc4c4b4 });
    const at = (a: number, v: number, l: number): P3 => [x + a * c - l * s, y + v, z - a * s - l * c];
    const face = (p: P3[], n: P3, a: number, b: number, lo: number, hi: number) => {
      const u = r();
      this.b.card(this.m.leaves, p, [n, n, n, n], [lo, lo, hi, hi].map((g): P3 => [T[0] * g, T[1] * g, T[2] * g]), [[0.28 + u * 0.1, 0.3], [0.28 + u * 0.1 + a, 0.3], [0.28 + u * 0.1 + a, 0.3 + b], [0.28 + u * 0.1, 0.3 + b]]);
    };
    const n = Math.max(1, Math.round(len / 0.7));
    const q = len / n;
    for (let i = 0; i < n; i++) {
      const l0 = -len / 2 + i * q;
      const l1 = l0 + q;
      const e = (r() - 0.5) * 0.07;
      for (const d of [-1, 1]) {
        const X = d * (w / 2 + e * 0.5);
        const p = [at(X, 0, d > 0 ? l0 : l1), at(X, 0, d > 0 ? l1 : l0), at(X * 0.94, h + e, d > 0 ? l1 : l0), at(X * 0.94, h + e, d > 0 ? l0 : l1)];
        face(p.reverse(), [d * c * 0.9, 0.42, -d * s * 0.9], 0.36, 0.34, 0.95, 0.5);
      }
      face([at(-w / 2, h + e, l0), at(w / 2, h + e, l0), at(w / 2, h - e, l1), at(-w / 2, h - e, l1)], [0, 1, 0], 0.32, 0.3, 1.02, 1.02);
    }
  }

  /** 車道ぎわの植え込み。角を丸くし、葉を少しはみ出させる。a から c まで。cap は、両はしをふさぐか */
  verge(a: [number, number], c: [number, number], w: number, h: number, cap: [boolean, boolean]) {
    const len = Math.hypot(c[0] - a[0], c[1] - a[1]);
    const [ux, uz] = [(c[0] - a[0]) / len, (c[1] - a[1]) / len];
    const low = getQuality() === 'low';
    const n = Math.max(1, Math.round(len / (low ? 1 : 0.5)));
    /** 断面 [横, 高さ, 明るさ] */
    const S: P3[] = low ? [[-0.5, 0, 0.5], [-0.46, 0.78, 0.9], [0, 1, 1.1], [0.46, 0.78, 0.9], [0.5, 0, 0.5]] : [[-0.46, 0, 0.45], [-0.54, 0.45, 0.72], [-0.42, 0.86, 0.98], [0, 1, 1.12], [0.42, 0.86, 0.98], [0.54, 0.45, 0.72], [0.46, 0, 0.45]];
    // 芯。葉の透き間から向こうが見えないようにする
    this.b.box(this.m.foliage, (a[0] + c[0]) / 2, this.h((a[0] + c[0]) / 2, (a[1] + c[1]) / 2), (a[1] + c[1]) / 2, w * 0.8, h * 0.84, len - (cap[0] || cap[1] ? 0.08 : 0), { rot: Math.atan2(-ux, -uz), color: 0x8f9478 });
    /** 場所だけで決まる、でこぼこ。となりの区間とつながる */
    const bump = (x: number, z: number, k: number) => Math.sin(x * 5.1 + z * 3.7 + k * 2.1) * 0.5 + Math.sin(x * 2.3 - z * 4.9 + k) * 0.5;
    const T = linear([0xf4f3c8, 0xffffff, 0xf7e9a8][Math.abs(Math.round(a[0] / 14) + Math.round(a[1] / 14)) % 3]);
    const at = (d: number, j: number, k = 1): P3 => {
      const [x, z] = [a[0] + ux * d, a[1] + uz * d];
      const b = bump(x, z, j);
      const o = S[j][0] * w * k * (1 + b * 0.1);
      return [x - uz * o, this.h(x, z) + S[j][1] * h * (0.75 + 0.25 * k) * (1 + b * 0.07), z + ux * o];
    };
    const nor = (j: number): P3 => { const [o, v] = S[j]; const l = Math.hypot(o * 1.6, v + 0.1); return [(-uz * o * 1.6) / l, (v + 0.1) / l, (ux * o * 1.6) / l]; };
    const shade = (j: number, b: number): P3 => { const g = S[j][2] * (1 + b * 0.12); return [T[0] * g, T[1] * g, T[2] * g]; };
    const ring = [0];
    for (let j = 1; j < S.length; j++) ring.push(ring[j - 1] + Math.hypot((S[j][0] - S[j - 1][0]) * w, (S[j][1] - S[j - 1][1]) * h));
    for (let i = 0; i < n; i++) {
      const [d0, d1] = [(len * i) / n, (len * (i + 1)) / n];
      // はしは、少しすぼめる
      const [k0, k1] = [cap[0] && !i ? 0.72 : 1, cap[1] && i === n - 1 ? 0.72 : 1];
      const u = (Math.abs(a[0] * 0.37 + a[1] * 0.53) + i * 0.17) % 0.1;
      for (let j = 0; j < S.length - 1; j++) {
        const f = (p: number) => 0.3 + (ring[p] / ring[S.length - 1]) * 0.36;
        const [q0, q1] = [u + 0.28, u + 0.28 + (d1 - d0) * 0.45];
        this.b.card(this.m.leaves, [at(d0, j, k0), at(d0, j + 1, k0), at(d1, j + 1, k1), at(d1, j, k1)], [nor(j), nor(j + 1), nor(j + 1), nor(j)], [shade(j, bump(d0, j, 1)), shade(j + 1, bump(d0, j, 2)), shade(j + 1, bump(d1, j, 2)), shade(j, bump(d1, j, 1))], [[q0, f(j)], [q0, f(j + 1)], [q1, f(j + 1)], [q1, f(j)]], j === 2);
      }
    }
    for (const e of [0, 1]) if (cap[e]) {
      const d = e ? len : 0;
      const N: P3 = [ux * (e ? 0.8 : -0.8), 0.6, uz * (e ? 0.8 : -0.8)];
      for (let j = 0; j < (S.length - 1) / 2; j++) {
        const q = [at(d, j, 0.72), at(d, S.length - 1 - j, 0.72), at(d, S.length - 2 - j, 0.72), at(d, j + 1, 0.72)];
        const c2 = [j, j, j + 1, j + 1].map((p) => shade(p, 0));
        const uv: [number, number][] = [[0.3, 0.3 + S[j][1] * 0.2], [0.55, 0.3 + S[j][1] * 0.2], [0.55, 0.3 + S[j + 1][1] * 0.2], [0.3, 0.3 + S[j + 1][1] * 0.2]];
        if (e) { q.reverse(); c2.reverse(); uv.reverse(); }
        this.b.card(this.m.leaves, q, [N, N, N, N], c2, uv);
      }
    }
    if (low) return;
    // 飛び出した葉
    const r = rng(Math.round(Math.abs(a[0] * 73.1 + a[1] * 31.7) * 10) + 1);
    for (let i = 0; i < len * 2.2; i++) {
      const j = 1 + ((r() * (S.length - 2)) | 0);
      const [px, py, pz] = at(r() * len, j);
      const [g, s, t] = [r() * 6.28, 0.13 + r() * 0.09, S[j][2] * (0.95 + r() * 0.25)];
      const [gx, gz] = [Math.cos(g) * s, Math.sin(g) * s];
      const N = nor(j);
      const C: P3 = [T[0] * t, T[1] * t, T[2] * t];
      this.b.card(this.m.leaves, [[px - gx, py - s * 0.8, pz - gz], [px + gx, py - s * 0.8, pz + gz], [px + gx + N[0] * s, py + s, pz + gz + N[2] * s], [px - gx + N[0] * s, py + s, pz - gz + N[2] * s]], [N, N, N, N], [C, C, C, C], [[0, 0], [1, 0], [1, 1], [0, 1]]);
    }
  }

  /** 草むら。いくつかの板を交差させる */
  grass(x: number, z: number, s: number, r: () => number, tint: P3 = [1, 1, 1]) {
    const y = this.h(x, z) - 0.03;
    for (let i = 0; i < 2; i++) {
      const a = r() * 3 + i * 1.5;
      const c = Math.cos(a) * s;
      const d = Math.sin(a) * s;
      const g = 0.8 + r() * 0.35;
      const lo: P3 = [tint[0] * g * 0.6, tint[1] * g * 0.6, tint[2] * g * 0.6];
      const hi: P3 = [tint[0] * g * 1.15, tint[1] * g * 1.15, tint[2] * g];
      this.b.card(this.m.tuft, [[x - c, y, z - d], [x + c, y, z + d], [x + c, y + s, z + d], [x - c, y + s, z - d]], [[0, 1, 0], [0, 1, 0], [0, 1, 0], [0, 1, 0]], [lo, lo, hi, hi], [[0, 0], [1, 0], [1, 1], [0, 1]]);
    }
  }

  /** 稲や麦の列。1枚の長い板に草の絵をくり返す */
  cropRow(a: P3, c: P3, h: number, tint: P3) {
    const n = Math.max(1, Math.round(Math.hypot(c[0] - a[0], c[2] - a[2]) / (h * 2.4)));
    const lo: P3 = [tint[0] * 0.6, tint[1] * 0.6, tint[2] * 0.6];
    const up = (p: P3): P3 => [p[0], p[1] + h, p[2]];
    const N: P3 = [0, 1, 0];
    this.b.card(this.m.tuft, [a, c, up(c), up(a)], [N, N, N, N], [lo, lo, tint, tint], [[0, 0.02], [n, 0.02], [n, 0.98], [0, 0.98]]);
  }

  /** 歩道と車道のあいだの柵（ガードパイプ） */
  guardPipe(a: [number, number], c: [number, number], color = 0xe8e9e6, base = 0) {
    const len = Math.hypot(c[0] - a[0], c[1] - a[1]);
    const n = Math.max(1, Math.round(len / 2));
    const y = (p: [number, number]) => this.h(p[0], p[1]) + base;
    for (let i = 0; i <= n; i++) {
      const p: [number, number] = [a[0] + ((c[0] - a[0]) * i) / n, a[1] + ((c[1] - a[1]) * i) / n];
      this.b.pole(this.m.metal, p[0], y(p), p[1], 0.045, 0.8, color, 0.045, 7);
    }
    for (const h of [0.3, 0.52, 0.76]) this.b.limb(this.m.metal, [a[0], y(a) + h, a[1]], [c[0], y(c) + h, c[1]], 0.027, 0.027, color, 6);
  }

  /** 点字ブロック */
  tactile(a: [number, number], c: [number, number], up: number) {
    const m = this.m.decal('tactile', 256, (g) => {
      g.fillStyle = '#c9a02a'; g.fillRect(0, 0, 256, 256);
      g.strokeStyle = 'rgba(70,50,10,.55)'; g.lineWidth = 4; g.strokeRect(0, 0, 256, 256);
      for (let i = 0; i < 4; i++) { g.fillStyle = '#e6bf46'; g.fillRect(28 + i * 56, 18, 28, 220); g.fillStyle = 'rgba(80,55,10,.5)'; g.fillRect(54 + i * 56, 18, 5, 220); }
    });
    const len = Math.hypot(c[0] - a[0], c[1] - a[1]);
    const n = Math.round(len / 0.3);
    const yaw = Math.atan2(-(c[0] - a[0]), -(c[1] - a[1]));
    const mx = m.map!;
    mx.wrapS = mx.wrapT = 1000;
    const cs = Math.cos(yaw) * 0.15;
    const sn = Math.sin(yaw) * 0.15;
    const at = (p: [number, number], d: number): P3 => [p[0] + d * cs, this.h(p[0], p[1]) + up, p[1] - d * sn];
    this.b.poly(m, [at(a, -1), at(a, 1), at(c, 1), at(c, -1)], { uvs: [[0, 0], [1, 0], [1, n], [0, n]], normal: [0, 1, 0] });
  }

  /** コンクリートの側溝などの帯 */
  strip(a: [number, number], c: [number, number], w: number, color: number, up = 0.005) {
    const l = Math.hypot(c[0] - a[0], c[1] - a[1]) || 1;
    const nx = (-(c[1] - a[1]) / l) * (w / 2);
    const nz = ((c[0] - a[0]) / l) * (w / 2);
    const at = (p: [number, number], d: number): P3 => [p[0] + nx * d, this.h(p[0], p[1]) + up, p[1] + nz * d];
    this.b.poly(this.m.gutter, [at(a, 1), at(c, 1), at(c, -1), at(a, -1)], { color, normal: [0, 1, 0] });
  }

  /** 自動販売機。rot の向きが正面 */
  vending(x: number, y: number, z: number, rot: number, color: number) {
    this.b.box(this.m.metal, x, y, z, 1, 1.85, 0.72, { rot, color });
    const m = this.m.sign('vending', 256, 480, (g) => {
      const r = rng(6);
      g.fillStyle = '#e8eaec'; g.fillRect(0, 0, 256, 480);
      g.fillStyle = '#f7fbff'; g.fillRect(14, 16, 228, 250);
      for (let j = 0; j < 3; j++) for (let i = 0; i < 9; i++) {
        g.fillStyle = ['#c0392b', '#2f6db5', '#e3b23c', '#3d8c5a', '#5b3a29', '#e8e6df', '#d9722c'][(r() * 7) | 0];
        g.fillRect(22 + i * 24.4, 26 + j * 80, 17, 52);
        g.fillStyle = 'rgba(255,255,255,.55)'; g.fillRect(24 + i * 24.4, 28 + j * 80, 4, 48);
        g.fillStyle = '#3a6ea8'; g.fillRect(24 + i * 24.4, 84 + j * 80, 13, 7);
      }
      g.fillStyle = '#c9ced2'; g.fillRect(14, 280, 228, 90);
      g.fillStyle = '#2b2f33'; g.fillRect(186, 290, 40, 62); g.fillRect(30, 396, 196, 56);
    });
    const c = Math.cos(rot);
    const s = Math.sin(rot);
    this.board(m, x + s * 0.362, y + 0.05, z + c * 0.362, rot, 0.94, 1.76, 0.002);
  }

  /** 波形のガードレール。both は両側に板のある中央分離帯 */
  wBeam(a: P3, c: P3, y: number, both = false) {
    const l = Math.hypot(c[0] - a[0], c[2] - a[2]) || 1;
    const nx = -(c[2] - a[2]) / l;
    const nz = (c[0] - a[0]) / l;
    // 断面 [出っぱり, 高さ]
    const S: [number, number][] = [[0.0, -0.17], [0.07, -0.13], [0.07, -0.06], [0.01, -0.02], [0.01, 0.02], [0.07, 0.06], [0.07, 0.13], [0.0, 0.17]];
    for (const d of [-1, 1]) for (let i = 0; i < S.length - 1; i++) {
      const o = both ? 0.08 : 0.02;
      const at = (p: P3, [e, v]: [number, number]): P3 => [p[0] + nx * d * (e + o), p[1] + y + v, p[2] + nz * d * (e + o)];
      const q = [at(a, S[i]), at(c, S[i]), at(c, S[i + 1]), at(a, S[i + 1])];
      this.b.poly(this.m.metal, d > 0 ? q : q.reverse(), { color: 0xeceeed, cast: i % 3 === 0 });
    }
  }

  /** マンホール */
  manhole(x: number, z: number, yaw: number) {
    const m = this.m.decal('manhole', 128, (g) => {
      g.fillStyle = '#4a4947'; g.beginPath(); g.arc(64, 64, 62, 0, 7); g.fill();
      g.fillStyle = '#6b6965'; g.beginPath(); g.arc(64, 64, 56, 0, 7); g.fill();
      g.strokeStyle = '#3e3d3b'; g.lineWidth = 3;
      for (let i = 1; i < 5; i++) { g.beginPath(); g.arc(64, 64, i * 11, 0, 7); g.stroke(); }
      for (let i = 0; i < 12; i++) { g.beginPath(); g.moveTo(64, 64); g.lineTo(64 + Math.cos(i * 0.5236) * 54, 64 + Math.sin(i * 0.5236) * 54); g.stroke(); }
    });
    this.flat(m, x, z, yaw, 0.68, 0.68, 0.009);
  }

  /** 掘り返して埋めた跡 */
  patch(x: number, z: number, yaw: number, w: number, l: number, shade = 0.72) {
    const m = this.m.decal('patch', 256, (g) => {
      g.fillStyle = 'rgba(24,24,25,.3)'; g.fillRect(6, 6, 244, 244);
      g.strokeStyle = 'rgba(10,10,11,.6)'; g.lineWidth = 5; g.strokeRect(6, 6, 244, 244);
    });
    this.flat(m, x, z, yaw, w, l, 0.006, Math.round(shade * 255) * 0x10101);
  }

  /** ひび割れ */
  crack(x: number, z: number, yaw: number, l: number) {
    const m = this.m.decal('crack', 256, (g) => {
      const r = rng(4);
      g.strokeStyle = 'rgba(14,14,15,.8)';
      g.lineJoin = 'round';
      const go = (px: number, py: number, a: number, n: number, w: number) => {
        g.lineWidth = w;
        g.beginPath();
        g.moveTo(px, py);
        for (let i = 0; i < n; i++) {
          a += (r() - 0.5) * 1.1;
          px += Math.cos(a) * 9;
          py += Math.sin(a) * 9;
          g.lineTo(px, py);
          if (n > 14 && r() < 0.16) { g.stroke(); go(px, py, a + (r() < 0.5 ? 1 : -1), 7, w * 0.6); g.lineWidth = w; g.beginPath(); g.moveTo(px, py); }
          a += (Math.PI / 2 - a) * 0.3;
        }
        g.stroke();
      };
      go(110, 2, 1.5, 28, 3);
    });
    this.flat(m, x, z, yaw, l * 0.7, l, 0.007);
  }

  private flat(m: Parameters<Builder['poly']>[0], x: number, z: number, yaw: number, w: number, l: number, up: number, color = 0xffffff) {
    const c = Math.cos(yaw);
    const s = Math.sin(yaw);
    const at = (lx: number, lz: number): P3 => {
      const wx = x + lx * c + lz * s;
      const wz = z - lx * s + lz * c;
      return [wx, this.h(wx, wz) + up, wz];
    };
    this.b.poly(m, [at(-w / 2, l / 2), at(w / 2, l / 2), at(w / 2, -l / 2), at(-w / 2, -l / 2)], { uvs: [[0, 0], [1, 0], [1, 1], [0, 1]], normal: [0, 1, 0], color });
  }

  /** 電柱。lite は、脇道に立てる簡単な形 */
  utilityPole(x: number, z: number, yaw: number, lite = false) {
    const y = this.h(x, z);
    const M = this.m.metal;
    this.b.limb(this.m.solid, [x, y, z], [x, y + 11, z], 0.17, 0.115, 0xb3b0a8, lite ? 7 : 10);
    const c = Math.cos(yaw);
    const s = Math.sin(yaw);
    const at = (o: number, h: number, f = 0): P3 => [x + o * c + f * s, y + h, z - o * s + f * c];
    for (const [h, w] of [[10.6, 0.95], [9.7, 0.8]] as const) {
      this.b.beam(M, at(-w, h, 0.13), at(w, h, 0.13), 0.075, 0x9a9d9c);
      for (const o of [-w + 0.08, 0.32, w - 0.08]) this.b.pole(M, ...at(o, h + 0.04, 0.13), 0.045, 0.17, 0xe9e7df, 0.03, lite ? 4 : 6);
    }
    if (lite && getQuality() !== 'low' && Math.abs(Math.round(x + z)) % 3 === 0) this.b.pole(M, ...at(0.42, 7.9), 0.23, 0.86, 0xb9bbb7, 0.23, 9);
    if (lite || getQuality() === 'low') return;
    // 変圧器と、足もとの黄色い板、巻き看板
    const r = rng(Math.round(Math.abs(x * 13.1 + z * 7.7) * 10) + 1);
    if (r() < 0.55) {
      for (const o of r() < 0.4 ? [-0.42, 0.42] : [0.42]) {
        this.b.pole(M, ...at(o, 7.9), 0.23, 0.86, 0xb9bbb7, 0.23, 12);
        this.b.pole(M, ...at(o, 8.76), 0.2, 0.05, 0x9da09d, 0.05, 12);
      }
      this.b.beam(M, at(-0.6, 7.86), at(0.6, 7.86), 0.09, 0x8f9291);
    }
    this.b.limb(this.m.paint, at(0, 0.35), at(0, 1.55), 0.18, 0.176, 0xe2b21c, 10, 1, false);
    for (const h of [0.45, 0.85, 1.25]) this.b.limb(this.m.paint, at(0, h), at(0, h + 0.17), 0.183, 0.182, 0x2a2a28, 10, 1, false);
    if (r() < 0.4) {
      const [t, bg, fg] = [['医院', '#fff', '#1f6fae'], ['質店', '#f2c230', '#222'], ['塾', '#1f5fae', '#fff'], ['接骨院', '#2f7d4f', '#fff']][(r() * 4) | 0];
      for (const f of [-1, 1]) this.plate(t, bg, fg, ...at(0, 2.6, f * 0.185), yaw + (f > 0 ? 0 : Math.PI), 0.36, 1.1, true);
    }
    for (let i = 0; i < 8; i++) this.b.beam(M, at(i % 2 ? 0.12 : -0.12, 2.2 + i * 0.42), at(i % 2 ? 0.3 : -0.3, 2.2 + i * 0.42), 0.022, 0x8b8e8d, false);
  }

  wires(a: [number, number], c: [number, number], yaw: number, lite = false) {
    const cs = Math.cos(yaw);
    const sn = Math.sin(yaw);
    const set: [number, number, number][] = getQuality() === 'low'
      ? [[-0.85, 10.8, 0.03], [0.85, 10.8, 0.03], [0, 6.6, 0.05]]
      : [[-0.87, 10.8, 0.024], [0.32, 10.8, 0.024], [0.87, 10.8, 0.024], [-0.7, 9.9, 0.028], [0.72, 9.9, 0.028], [0.2, 7.2, 0.045], [-0.2, 6.6, 0.06], [-0.16, 6.35, 0.04], [0.22, 6.1, 0.035]];
    if (lite && set.length > 5) set.splice(0, 9, [-0.87, 10.8, 0.024], [0.87, 10.8, 0.024], [0.72, 9.9, 0.028], [-0.2, 6.6, 0.06], [0.22, 6.1, 0.035]);
    for (const [o, h, w] of set) {
      let prev: P3 | null = null;
      const sag = 0.55 + ((o * 7.3 + h) % 1) * 0.35;
      for (let i = 0; i <= 5; i++) {
        const t = i / 5;
        const x = a[0] + (c[0] - a[0]) * t + o * cs;
        const z = a[1] + (c[1] - a[1]) * t - o * sn;
        const y0 = this.h(a[0], a[1]) * (1 - t) + this.h(c[0], c[1]) * t;
        const cur: P3 = [x, y0 + h - sag * 4 * t * (1 - t), z];
        if (prev) this.b.limb(this.m.solid, prev, cur, w / 2, w / 2, 0x2a2c2e, 3, 1, false);
        prev = cur;
      }
    }
  }

  /** 街灯。腕は道路側（yaw の車から見て右）へ伸びる */
  streetLight(x: number, z: number, yaw: number, lamps: [number, number, number][], h = 7, reach = 1.8) {
    const y = this.h(x, z);
    const c = Math.cos(yaw);
    const s = Math.sin(yaw);
    const M = this.m.metal;
    const col = 0x8b9294;
    this.b.pole(M, x, y, z, 0.13, 0.5, col, 0.12, 10);
    this.b.limb(M, [x, y + 0.5, z], [x, y + h - 0.5, z], 0.095, 0.065, col, 10);
    const at = (o: number, v: number): P3 => [x + o * c, y + v, z - o * s];
    this.b.limb(M, at(0, h - 0.5), at(reach * 0.22, h + 0.02), 0.062, 0.05, col, 8);
    this.b.limb(M, at(reach * 0.22, h + 0.02), at(reach * 0.75, h + 0.22), 0.05, 0.042, col, 8);
    const [lx, , lz] = at(reach, 0);
    this.b.box(M, lx, y + h + 0.17, lz, 0.72, 0.09, 0.28, { rot: yaw, color: 0xc3c7c8, bottom: true });
    this.b.box(this.m.glow, lx, y + h + 0.155, lz, 0.52, 0.016, 0.2, { rot: yaw, color: 0xe9ebe6, bottom: true, cast: false });
    lamps.push([lx, y + h + 0.14, lz]);
  }
}

export type SignKind =
  | 'stop' | 'slow' | 'crossing' | 'rail' | 'noparking' | 'noentry' | 'oneway' | 'onewayR' | 'curve' | 'merge' | 'ic' | 'exit' | 'toll' | 'parking' | 'km'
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

const oneway = (right: boolean): Face => ({
  w: 256, h: 110,
  draw(g) {
    if (right) { g.translate(256, 0); g.scale(-1, 1); }
    g.fillStyle = '#fff'; g.fillRect(0, 0, 256, 110);
    g.fillStyle = '#1558a8'; g.fillRect(6, 6, 244, 98);
    g.fillStyle = '#fff'; g.fillRect(76, 40, 150, 30);
    g.beginPath(); g.moveTo(26, 55); g.lineTo(86, 18); g.lineTo(86, 92); g.fill();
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
  noentry: disc((g) => { g.fillStyle = '#fff'; g.fillRect(48, 106, 160, 44); }, '#c8202b', '#c8202b'),
  oneway: oneway(false),
  onewayR: oneway(true),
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

export { building } from './buildings';

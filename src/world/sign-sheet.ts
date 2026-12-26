import { Material } from 'three';

/** 大きな絵の中で、看板1枚ぶんの絵がある所。uv に掛けて足す */
export interface Slot {
  mat: Material;
  u: number;
  v: number;
  w: number;
  h: number;
}

interface Item {
  w: number;
  h: number;
  draw: (g: CanvasRenderingContext2D, w: number, h: number) => void;
  slot: Slot | null;
}

const SIZE = 2048;
/** 絵のまわりに、縁の色をのばしておく幅。遠くでとなりの絵がにじまないようにする */
const PAD = 12;

const slots = new WeakMap<Material, () => Slot>();
/** 大きな絵にまとめた看板なら、その場所を返す */
export const slotOf = (m: Material) => slots.get(m)?.();

/** たくさんの看板の絵を、大きな絵にまとめる。材質が1つになるので、まとめて描ける */
export class SignSheet {
  private waiting: Item[] = [];

  /** page は、描き終えた大きな絵から材質を作る。k は絵の細かさ */
  constructor(private page: (c: HTMLCanvasElement) => Material, private k = 1) {}

  /** 看板を1枚足す。返す材質は目印で、形をまとめるとき（Builder）に大きな絵の材質へ替わる */
  add(w: number, h: number, draw: Item['draw']): Material {
    const { k } = this;
    const [W, H] = [Math.max(1, Math.round(w * k)), Math.max(1, Math.round(h * k))];
    const it: Item = { w: W, h: H, draw: k === 1 ? draw : (g) => { g.scale(W / w, H / h); draw(g, w, h); }, slot: null };
    this.waiting.push(it);
    const m = new Material();
    slots.set(m, () => {
      if (!it.slot) this.settle();
      return it.slot!;
    });
    return m;
  }

  /** たまっている看板を、背の高い順に棚へ並べるように詰めて描く */
  private settle() {
    const list = this.waiting.sort((a, b) => b.h - a.h || b.w - a.w);
    this.waiting = [];
    let put: { it: Item; x: number; y: number }[] = [];
    let x = 0;
    let y = 0;
    let row = 0;
    const flush = () => {
      if (put.length) this.paint(put, y + row);
      put = [];
      x = y = row = 0;
    };
    for (const it of list) {
      const w = it.w + PAD * 2;
      const h = it.h + PAD * 2;
      if (x + w > SIZE) {
        x = 0;
        y += row;
        row = 0;
      }
      if (y + h > SIZE) flush();
      put.push({ it, x: x + PAD, y: y + PAD });
      x += w;
      row = Math.max(row, h);
    }
    flush();
  }

  private paint(put: { it: Item; x: number; y: number }[], H: number) {
    const c = document.createElement('canvas');
    c.width = SIZE;
    c.height = H;
    const g = c.getContext('2d')!;
    const one = document.createElement('canvas');
    for (const { it: { w, h, draw }, x, y } of put) {
      // 幅を入れ直すと、前の看板の絵と描き方の設定が消える
      one.width = w;
      one.height = h;
      draw(one.getContext('2d')!, w, h);
      for (const [sx, sw, dx, dw] of [[0, 1, x - PAD, PAD], [w - 1, 1, x + w, PAD], [0, w, x, w]]) {
        g.drawImage(one, sx, 0, sw, 1, dx, y - PAD, dw, PAD);
        g.drawImage(one, sx, h - 1, sw, 1, dx, y + h, dw, PAD);
        g.drawImage(one, sx, 0, sw, h, dx, y, dw, h);
      }
    }
    one.width = one.height = 0;
    const mat = this.page(c);
    for (const { it, x, y } of put) it.slot = { mat, u: x / SIZE, v: 1 - (y + it.h) / H, w: it.w / SIZE, h: it.h / H };
  }
}

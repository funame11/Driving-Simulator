/** 路面の性質 */
export interface Surface {
  /** 摩擦の倍率（乾いた舗装 = 1） */
  grip: number;
  /** 転がり抵抗係数 */
  roll: number;
  kind: 'road' | 'grass' | 'walk';
}

export const ROAD: Surface = { grip: 1, roll: 0.0115, kind: 'road' };
export const GRASS: Surface = { grip: 0.55, roll: 0.055, kind: 'grass' };
export const WALK: Surface = { grip: 0.95, roll: 0.013, kind: 'walk' };

export interface Ground {
  height(x: number, z: number): number;
  surface(x: number, z: number): Surface;
}

/** 動かない障害物。上から見た長方形（half: 半分の長さ）か円 */
export interface Collider {
  x: number;
  z: number;
  /** 円の半径。0なら長方形 */
  r: number;
  hx: number;
  hz: number;
  /** 長方形の向き（y軸まわり） */
  rot: number;
  /** ぶつかったときに表示する名前 */
  label: string;
}

export const circle = (x: number, z: number, r: number, label: string): Collider => ({ x, z, r, hx: 0, hz: 0, rot: 0, label });
export const box = (x: number, z: number, hx: number, hz: number, rot: number, label: string): Collider => ({ x, z, r: 0, hx, hz, rot, label });

/** 障害物を升目に分けて、近くのものだけを素早く取り出す */
export class ColliderGrid {
  private cells = new Map<number, Collider[]>();
  constructor(list: Collider[], private size = 12) {
    for (const c of list) this.add(c);
  }
  private key(i: number, j: number) {
    return (i + 5000) * 10007 + (j + 5000);
  }
  add(c: Collider) {
    const cs = Math.abs(Math.cos(c.rot));
    const sn = Math.abs(Math.sin(c.rot));
    const ex = c.r || c.hx * cs + c.hz * sn;
    const ez = c.r || c.hx * sn + c.hz * cs;
    const s = this.size;
    for (let i = Math.floor((c.x - ex) / s); i <= Math.floor((c.x + ex) / s); i++)
      for (let j = Math.floor((c.z - ez) / s); j <= Math.floor((c.z + ez) / s); j++) {
        const k = this.key(i, j);
        const cell = this.cells.get(k);
        if (cell) cell.push(c);
        else this.cells.set(k, [c]);
      }
  }
  near(x: number, z: number, radius: number, out: Collider[]) {
    out.length = 0;
    const s = this.size;
    for (let i = Math.floor((x - radius) / s); i <= Math.floor((x + radius) / s); i++)
      for (let j = Math.floor((z - radius) / s); j <= Math.floor((z + radius) / s); j++) {
        const cell = this.cells.get(this.key(i, j));
        if (cell) for (const c of cell) if (!out.includes(c)) out.push(c);
      }
    return out;
  }
}

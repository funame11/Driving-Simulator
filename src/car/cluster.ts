import { CanvasTexture, SRGBColorSpace } from 'three';
import type { CarSpec } from '../physics/specs';
import { HAND } from '../world/materials';

export interface ClusterState {
  power: boolean;
  engine: boolean;
  kmh: number;
  rpm: number;
  gear: string;
  left: boolean;
  right: boolean;
  belt: boolean;
  parking: boolean;
  /** 0 消灯, 1 車幅灯, 2 ロービーム, 3 ハイビーム */
  lights: number;
  abs: boolean;
  esc: boolean;
  odo: number;
  /** EV: 出力(+)と回生(-) */
  powerFlow: number;
}

const FONT = '"Hiragino Sans","Noto Sans CJK JP","Noto Sans JP","Yu Gothic",sans-serif';

/** メーター。速度計・回転計・シフト位置・警告灯を描く */
export class Cluster {
  readonly texture: CanvasTexture;
  private g: CanvasRenderingContext2D;
  private last = '';
  private shown = 0;
  private maxRpm: number;
  /** 次に描き直すまでの時間 [s] */
  private wait = 0;

  constructor(private spec: CarSpec) {
    const c = document.createElement('canvas');
    // スマホでは画面に小さく映る。送る量を減らし、描く場所も、送るときに待たされない方にする
    const k = HAND ? 0.75 : 1;
    c.width = 768 * k;
    c.height = 288 * k;
    this.g = c.getContext('2d', { willReadFrequently: HAND })!;
    this.g.scale(k, k);
    this.texture = new CanvasTexture(c);
    this.texture.colorSpace = SRGBColorSpace;
    this.texture.anisotropy = 4;
    this.maxRpm = spec.engine.kind === 'diesel' ? 5 : 8;
  }

  draw(s: ClusterState, dt: number) {
    // 針は少し遅れて動く。電源を入れたときは0から立ち上がる
    this.shown += ((s.power ? Math.abs(s.kmh) : 0) - this.shown) * Math.min(1, dt * 14);
    const key = [s.power, this.shown.toFixed(1), Math.round(s.rpm / 25), s.gear, s.left, s.right, s.belt, s.parking, s.lights, s.abs, s.esc, s.engine, Math.round(s.odo / 100), s.powerFlow.toFixed(2)].join();
    this.wait -= dt;
    // 針の動きは、1秒に20回の描き直しで十分に見える
    if (key === this.last || (HAND && this.wait > 0)) return;
    this.last = key;
    this.wait = 0.048;
    const g = this.g;
    g.fillStyle = '#08090b';
    g.fillRect(0, 0, 768, 288);
    if (!s.power) {
      this.texture.needsUpdate = true;
      return;
    }
    if (this.spec.engine.kind === 'ev') this.dial(150, 152, 112, s.powerFlow, -0.5, 1, 'POWER', ['CHG', '', '', '', 'MAX'], '');
    else this.dial(150, 152, 112, s.rpm / 1000, 0, this.maxRpm, '×1000 r/min', Array.from({ length: this.maxRpm + 1 }, (_, i) => String(i)), '', this.spec.engine.redline / 1000);
    this.dial(618, 152, 112, this.shown, 0, 180, 'km/h', ['0', '20', '40', '60', '80', '100', '120', '140', '160', '180'], '');

    // 中央：デジタル速度とシフト
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    g.fillStyle = '#f4f6f7';
    g.font = `700 92px Arial, ${FONT}`;
    g.fillText(String(Math.round(this.shown)), 384, 118);
    g.font = `500 22px Arial`;
    g.fillStyle = '#9aa4aa';
    g.fillText('km/h', 384, 172);
    ['P', 'R', 'N', 'D'].forEach((q, i) => {
      const on = s.gear === q;
      const x = 312 + i * 48;
      if (on) {
        g.fillStyle = q === 'R' ? '#ff6a4d' : '#e9eef0';
        g.beginPath();
        g.roundRect(x - 20, 196, 40, 44, 7);
        g.fill();
      }
      g.fillStyle = on ? '#0a0b0d' : '#5b646a';
      g.font = `700 32px Arial`;
      g.fillText(q, x, 220);
    });
    g.fillStyle = '#7b858b';
    g.font = `500 18px Arial`;
    g.fillText(`${(s.odo / 1000).toFixed(1)} km`, 384, 266);

    // 方向指示灯
    const arrow = (x: number, d: number, on: boolean) => {
      g.fillStyle = on ? '#2ee06f' : '#182019';
      g.beginPath();
      g.moveTo(x + d * 24, 34);
      g.lineTo(x, 12);
      g.lineTo(x, 25);
      g.lineTo(x - d * 22, 25);
      g.lineTo(x - d * 22, 43);
      g.lineTo(x, 43);
      g.lineTo(x, 56);
      g.fill();
    };
    arrow(276, -1, s.left);
    arrow(492, 1, s.right);

    // 警告灯
    const lamp = (x: number, y: number, on: boolean, color: string, text: string, w = 54) => {
      if (!on) return;
      g.strokeStyle = g.fillStyle = color;
      g.lineWidth = 3;
      g.beginPath();
      g.roundRect(x - w / 2, y - 14, w, 28, 6);
      g.stroke();
      g.font = `700 18px Arial, ${FONT}`;
      g.fillText(text, x, y + 1);
    };
    lamp(330, 38, s.belt, '#ff4438', 'BELT', 60);
    lamp(396, 38, s.parking, '#ff4438', '( P )', 56);
    lamp(452, 38, !s.engine, '#ffb02e', '!', 28);
    if (s.lights > 0) lamp(40, 262, true, s.lights === 3 ? '#4f9dff' : '#2ee06f', s.lights === 3 ? 'HIGH' : s.lights === 2 ? 'LOW' : 'SIDE', 58);
    lamp(270, 262, s.abs, '#ffb02e', 'ABS', 50);
    lamp(498, 262, s.esc, '#ffb02e', 'ESC', 50);
    this.texture.needsUpdate = true;
  }

  private dial(x: number, y: number, r: number, v: number, lo: number, hi: number, unit: string, labels: string[], _title: string, red = Infinity) {
    const g = this.g;
    const a0 = Math.PI * 0.78;
    const a1 = Math.PI * 2.22;
    const ang = (q: number) => a0 + ((a1 - a0) * (q - lo)) / (hi - lo);
    g.lineCap = 'butt';
    g.strokeStyle = '#2a3035';
    g.lineWidth = 5;
    g.beginPath();
    g.arc(x, y, r, a0, a1);
    g.stroke();
    if (red < hi) {
      g.strokeStyle = '#d8362a';
      g.lineWidth = 8;
      g.beginPath();
      g.arc(x, y, r - 2, ang(red), a1);
      g.stroke();
    }
    const n = labels.length - 1;
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    for (let i = 0; i <= n * 2; i++) {
      const a = a0 + ((a1 - a0) * i) / (n * 2);
      const big = i % 2 === 0;
      const c = Math.cos(a);
      const s = Math.sin(a);
      g.strokeStyle = big ? '#eef1f2' : '#77818a';
      g.lineWidth = big ? 4 : 2;
      g.beginPath();
      g.moveTo(x + c * (r - 3), y + s * (r - 3));
      g.lineTo(x + c * (r - (big ? 19 : 11)), y + s * (r - (big ? 19 : 11)));
      g.stroke();
      if (big) {
        g.fillStyle = '#dfe5e8';
        g.font = `600 ${labels.length > 9 ? 17 : 21}px Arial`;
        g.fillText(labels[i / 2], x + c * (r - 36), y + s * (r - 36));
      }
    }
    g.fillStyle = '#87929a';
    g.font = '500 15px Arial';
    g.fillText(unit, x, y + r * 0.62);
    const a = ang(Math.max(lo, Math.min(hi, v)));
    g.strokeStyle = '#ff5a36';
    g.lineWidth = 6;
    g.lineCap = 'round';
    g.beginPath();
    g.moveTo(x - Math.cos(a) * 14, y - Math.sin(a) * 14);
    g.lineTo(x + Math.cos(a) * (r - 22), y + Math.sin(a) * (r - 22));
    g.stroke();
    g.fillStyle = '#1c2024';
    g.beginPath();
    g.arc(x, y, 15, 0, 7);
    g.fill();
  }

  dispose() {
    this.texture.dispose();
  }
}

import type { Quality } from './world/materials';

/** 自動のとき、最初から描く画素の数の上限。余裕があれば、少しずつ細かくしていく */
const START = 4.2e6;
const MAX: Record<Quality, number> = { low: 1.25, mid: 1.5, high: 2 };
const MIN: Record<Quality, number> = { low: 0.6, mid: 0.7, high: 0.8 };

/** 最初の画質を、端末の種類から決める */
export function guessQuality(gl: WebGLRenderingContext | WebGL2RenderingContext): Quality {
  const nav = navigator as Navigator & { deviceMemory?: number };
  const ext = gl.getExtension('WEBGL_debug_renderer_info');
  const gpu = String(ext ? gl.getParameter(ext.UNMASKED_RENDERER_WEBGL) : gl.getParameter(gl.RENDERER));
  if (/swiftshader|llvmpipe|software|basic render/i.test(gpu)) return 'low';
  if (matchMedia('(pointer: coarse)').matches) return (nav.deviceMemory ?? 4) < 4 || (nav.hardwareConcurrency ?? 6) < 6 ? 'low' : 'mid';
  return levelFor(gpu);
}

/** パソコンの GPU の名前から決める。CPU に内蔵の GPU は、標準の画質から始める */
export const levelFor = (gpu: string): Quality =>
  /intel(?!.*\barc\b)|radeon(\(tm\))? (graphics|vega \d+ graphics|r\d graphics)|mali|adreno/i.test(gpu) ? 'mid' : 'high';

const ORDER: Quality[] = ['low', 'mid', 'high'];
const LEARNED = 'driving-simulator:level';
const KEEP = 14 * 24 * 3600 * 1000;
type Learned = Record<string, { level: Quality; at: number }>;

function learned(): Learned {
  try {
    return JSON.parse(localStorage.getItem(LEARNED) ?? '{}') ?? {};
  } catch {
    return {};
  }
}

/** 前にこの場所で画質を下げていたら、最初からその画質で始める。運転中に作り直して止まるのを防ぐ */
export function recall(place: string, guess: Quality): Quality {
  const l = learned()[place];
  return l && Date.now() - l.at < KEEP && ORDER.includes(l.level) && ORDER.indexOf(l.level) < ORDER.indexOf(guess) ? l.level : guess;
}

/** 下げた画質を場所ごとに覚える。level が null なら、すべて忘れる */
export function learn(place: string, level: Quality | null) {
  try {
    if (level) localStorage.setItem(LEARNED, JSON.stringify({ ...learned(), [place]: { level, at: Date.now() } }));
    else localStorage.removeItem(LEARNED);
  } catch {
    // 保存できなければ、次も同じように測って決める
  }
}

/** 動きの滑らかさを測り、解像度と画質を自動で調整する */
export class AutoQuality {
  ratio: number;
  private sum = 0;
  private n = 0;
  private before = 0;
  private futile = 0;
  private calm = 0;
  private skip = 1.5;

  constructor(public level: Quality, private auto: boolean) {
    this.ratio = this.max;
    if (auto) this.ratio = Math.min(this.max, Math.max(MIN[level], Math.sqrt(START / Math.max(1, innerWidth * innerHeight))));
  }

  /** 重いので、解像度を下げている */
  get eased() {
    return this.auto && this.slow;
  }
  private slow = false;

  get max() {
    return Math.min(devicePixelRatio || 1, MAX[this.level]);
  }

  /** 場所を読み込んだ直後など、測っても意味がないとき */
  pause(seconds = 1.5) {
    this.skip = seconds;
    this.sum = this.n = 0;
  }

  /** 1コマの時間を渡す。変更が必要なら 'ratio' か 'level' を返す */
  sample(dt: number): 'ratio' | 'level' | null {
    if (!this.auto || dt > 0.5) return null;
    if (this.skip > 0) {
      this.skip -= dt;
      return null;
    }
    this.sum += dt;
    this.n++;
    if (this.sum < 1.2) return null;
    const ms = (this.sum / this.n) * 1000;
    this.sum = this.n = 0;
    if (ms > 22) {
      this.calm = 0;
      // 解像度を下げても速くならないなら、原因は別にある
      if (this.before && ms > this.before * 0.93) this.futile++;
      else this.futile = 0;
      this.before = ms;
      if (this.ratio > MIN[this.level] + 0.01 && this.futile < 2) {
        this.slow = true;
        this.ratio = Math.max(MIN[this.level], this.ratio * (ms > 34 ? 0.72 : 0.85));
        return 'ratio';
      }
      if (this.level !== 'low' && ms > 28) {
        this.level = this.level === 'high' ? 'mid' : 'low';
        this.ratio = Math.min(this.max, 1);
        this.before = this.futile = 0;
        this.slow = false;
        return 'level';
      }
      return null;
    }
    this.before = 0;
    if (ms < 17.4 && this.ratio < this.max - 0.01 && ++this.calm >= 5) {
      this.calm = 0;
      this.ratio = Math.min(this.max, this.ratio * 1.12);
      if (this.ratio > this.max - 0.01) this.slow = false;
      return 'ratio';
    }
    return null;
  }
}

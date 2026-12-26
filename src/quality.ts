import { memory, type Quality } from './world/materials';

const MAX: Record<Quality, number> = { low: 1.25, mid: 1.5, high: 2 };
const MIN: Record<Quality, number> = { low: 0.6, mid: 0.7, high: 0.8 };
/** スマホで画質を選んだとき。画面の画素が細かいので、選んだ画質らしさが残るところまでしか下げない */
const KEPT: Record<Quality, number> = { low: 0.8, mid: 1, high: 1.25 };

/** all: 解像度と画質を下げてよい、ratio: 画質は選んだまま、解像度とミラーだけを加減する、none: 何も変えない */
export type Tune = 'all' | 'ratio' | 'none';

/** 最初の画質を、端末の種類から決める */
export function guessQuality(gl: WebGLRenderingContext | WebGL2RenderingContext): Quality {
  const nav = navigator as Navigator & { deviceMemory?: number };
  const ext = gl.getExtension('WEBGL_debug_renderer_info');
  const gpu = String(ext ? gl.getParameter(ext.UNMASKED_RENDERER_WEBGL) : gl.getParameter(gl.RENDERER));
  if (/swiftshader|llvmpipe|software|basic render/i.test(gpu)) return 'low';
  if (matchMedia('(pointer: coarse)').matches) return (nav.deviceMemory ?? 4) < 4 || (nav.hardwareConcurrency ?? 6) < 6 ? 'low' : 'mid';
  return 'high';
}

/** 1つ下の画質 */
const lower = (q: Quality): Quality => (q === 'high' ? 'mid' : 'low');

/** 目標とする1コマの時間 [ms] */
const GOAL = 1000 / 60;
/** 何コマかをまとめて測る時間 [s] */
const SPAN = 0.6;

interface Rung {
  ratio: number;
  eased: boolean;
}

/**
 * 1秒に60コマを保つように、解像度と画質を自動で調整する。
 * いちばんきれいな状態から始め、重いときだけ下げる。余裕が続いたら1段ずつ戻す。戻して重くなったら、しばらくはその段を試さない。
 */
export class AutoQuality {
  private rungs: Rung[] = [];
  private at = 0;
  /** 画面が書きかわる間隔 [ms]。省電力などで60より遅い画面では、それに合わせる */
  private goal = GOAL;
  private sum = 0;
  private worst = 0;
  private n = 0;
  private skip = 1.5;
  private bad = 0;
  private calm = 0;
  /** 1段戻すまでに待つ時間 [s] */
  private wait = 4;
  /** 1段戻してからの時間 [s] */
  private tried = Infinity;
  /** 下げ始めたときの段と、1コマの時間 */
  private from: { at: number; ms: number } | null = null;
  /** 下げても速くならないので、しばらく測らない [s] */
  private rest = 0;
  /** 休み始めたときの1コマの時間 */
  private idle = 0;
  private probed = false;
  /** 解像度を下げきっても、30コマを割っている回数 */
  private awful = 0;

  constructor(public level: Quality, private tune: Tune) {
    this.climb(Infinity);
  }

  /** 段を作り、解像度が limit を超えない、いちばんよい段から始める */
  private climb(limit: number) {
    const { max } = this;
    const min = (this.tune === 'ratio' ? KEPT : MIN)[this.level];
    this.rungs = [{ ratio: max, eased: false }];
    if (this.level === 'high') this.rungs.push({ ratio: max, eased: true });
    for (let r = max * 0.87; r > min; r *= 0.87) this.rungs.push({ ratio: r, eased: true });
    if (max > min) this.rungs.push({ ratio: min, eased: true });
    const i = this.rungs.findIndex((r) => r.ratio <= limit);
    this.at = i < 0 ? this.rungs.length - 1 : i;
    this.from = null;
    this.bad = this.calm = this.awful = 0;
  }

  get max() {
    return Math.min(devicePixelRatio || 1, MAX[this.level] * (memory.lean ? 0.8 : 1));
  }

  get ratio() {
    return this.rungs[this.at].ratio;
  }

  /** ミラーを1コマに1枚ずつにして、軽くする */
  get eased() {
    return this.rungs[this.at].eased;
  }

  /** 場所を読み込んだ直後など、測っても意味がないとき */
  pause(seconds = 1.5) {
    this.skip = seconds;
    this.sum = this.n = this.worst = 0;
  }

  /** 何も描かずに測った、画面が書きかわる間隔を伝える */
  setBeat(ms: number) {
    const goal = Math.min(50, Math.max(GOAL, ms));
    // 画面のほうが遅いのなら、下げた解像度を元に戻す
    if (goal > GOAL * 1.2) this.climb(Infinity);
    this.goal = goal;
    this.pause(0.5);
  }

  /**
   * 1コマの時間を渡す。変更が必要なら、次のどれかを返す。
   * ratio 解像度を変えた、level 画質を下げた、probe 画面の間隔を測ってほしい
   */
  sample(dt: number, running = true): 'ratio' | 'level' | 'probe' | null {
    // 別の画面から戻ったときや、1回だけの引っかかりは数えない
    if (this.tune === 'none' || dt > 0.5) return null;
    if (this.skip > 0) {
      this.skip -= dt;
      return null;
    }
    this.sum += dt;
    this.worst = Math.max(this.worst, dt);
    this.n++;
    if (this.sum < SPAN || this.n < 6) return null;
    const ms = ((this.sum - this.worst) / (this.n - 1)) * 1000;
    const span = this.sum;
    this.sum = this.n = this.worst = 0;
    this.tried += span;
    // 休んでいる間も、前よりはっきり重くなったら、すぐに測り直す
    if ((this.rest -= span) > 0 && ms < this.idle * 1.2) return null;
    this.rest = 0;
    return ms > this.goal * 1.08 ? this.down(ms) : this.up(span, running);
  }

  private down(ms: number) {
    this.calm = 0;
    const over = ms / this.goal;
    if (++this.bad < 2 && over < 1.3) return null;
    if (this.tried < 5) {
      // 戻したばかりの段が重かった。元の段に下げ、次に試すまでを長くする
      this.wait = Math.min(240, this.wait * 3);
      this.tried = Infinity;
      this.at++;
      this.pause(0.25);
      return 'ratio';
    }
    this.tried = Infinity;
    this.from ??= { at: this.at, ms };
    const bottom = this.at === this.rungs.length - 1;
    const futile = this.at - this.from.at >= 4 && ms > this.from.ms * 0.94;
    if (!bottom && !futile) {
      this.at = Math.min(this.rungs.length - 1, this.at + (over > 1.9 ? 3 : over > 1.3 ? 2 : 1));
      this.pause(0.25);
      return 'ratio';
    }
    if (!this.probed) {
      this.probed = true;
      return 'probe';
    }
    // 見た目が大きく変わり、作り直しで止まるので、30コマを割る状態が続いたときだけ画質を下げる
    if (this.tune === 'all' && this.level !== 'low' && over > 2) {
      if (++this.awful < 8) return null;
      this.level = lower(this.level);
      this.climb(1);
      return 'level';
    }
    // 解像度を下げても速くならないなら、ぼやけるだけなので元に戻す
    const back = futile && this.from.at !== this.at;
    if (back) this.at = this.from.at;
    this.from = null;
    this.awful = 0;
    this.rest = 20;
    this.idle = ms;
    return back ? 'ratio' : null;
  }

  private up(span: number, running: boolean) {
    this.bad = this.awful = 0;
    this.from = null;
    if (this.tried > 5 && this.tried < Infinity) {
      this.tried = Infinity;
      this.wait = Math.max(4, this.wait / 2);
    }
    // 止まっている画面は軽いので、そこで上げると運転を始めたときに重くなる
    if (!running || !this.at) return null;
    this.calm += span;
    if (this.calm < this.wait) return null;
    this.calm = this.tried = 0;
    this.at--;
    return 'ratio';
  }
}

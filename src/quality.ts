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
/** 間隔をそろえて描いたあと、60コマに戻せるかを試すまでの時間 [s] */
const AGAIN = 60;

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
  /** 画面が何回書きかわるごとに描くか。60コマに届かないときは、遅れが混ざらないように、1回おきにそろえる */
  pace: 1 | 2 = 1;
  /** そろえて描いている時間と、60コマを試すまでに待つ時間 [s] */
  private slow = 0;
  /** そろえても重いので、ミラーは1枚ずつにする */
  private strain = false;
  private again = AGAIN;
  /** 60コマを試しているときの、戻る段と、残りの時間 [s] */
  private test: { at: number; left: number } | null = null;

  constructor(public level: Quality, private tune: Tune) {
    this.climb(Infinity);
  }

  /** 段を作り、解像度が limit を超えない、いちばんよい段から始める */
  private climb(limit: number) {
    const { max } = this;
    const min = (this.tune === 'ratio' ? KEPT : MIN)[this.level];
    // スマホで選んだ画質では、ミラーは初めから1枚ずつにして、なめらかさを優先する
    const light = this.level !== 'high' || this.tune === 'ratio';
    this.rungs = [{ ratio: max, eased: light }];
    if (!light) this.rungs.push({ ratio: max, eased: true });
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
    return this.pace === 1 ? this.rungs[this.at].eased : this.strain;
  }

  /** 1コマにかけてよい時間 [ms] */
  private get budget() {
    return this.goal * this.pace;
  }

  /** このコマは描かずに、次の書きかえを待つか。since は前に描いてからの時間 [ms] */
  hold(since: number) {
    return this.pace > 1 && since < this.goal * (this.pace - 0.4);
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
    if (goal > GOAL * 1.2) {
      this.pace = 1;
      this.climb(Infinity);
    }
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
    if (this.pace > 1 && running && (this.slow += span) > this.again) {
      // 端末が冷えたり、軽い所に来たりしていれば、60コマに戻す
      this.test = { at: this.at, left: 5 };
      this.pace = 1;
      this.at = this.rungs.length - 1;
      this.bad = this.calm = 0;
      this.pause(0.25);
      return 'ratio';
    }
    if (this.test && (this.test.left -= span) <= 0) {
      this.test = null;
      this.again = AGAIN;
    }
    return ms > this.budget * 1.08 ? this.down(ms) : this.up(span, running);
  }

  private down(ms: number) {
    this.calm = 0;
    const over = ms / this.budget;
    if (++this.bad < 2 && over < 1.3) return null;
    if (this.test) {
      this.again = Math.min(480, this.again * 2);
      return this.steady(this.test.at);
    }
    if (this.pace > 1 && !this.strain) {
      this.strain = true;
      this.pause(0.25);
      return 'ratio';
    }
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
    if (this.tune === 'ratio' && this.pace === 1 && over > 1.2 && this.goal < 20) {
      // 60コマと30コマの間を行き来すると、がくがくして見える。30コマにそろえ、空いた時間を細かさに回す
      const { ratio } = this;
      const room = futile ? Infinity : ratio * Math.sqrt((this.goal * 1.8) / ms);
      return this.steady(futile ? this.from.at : this.rungs.findIndex((r) => r.ratio <= Math.max(room, ratio)));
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

  /** 1回おきに、同じ間隔で描く */
  private steady(at: number) {
    this.pace = 2;
    this.strain = false;
    this.at = at;
    this.test = this.from = null;
    this.slow = this.bad = this.calm = this.awful = 0;
    this.tried = Infinity;
    this.pause(0.25);
    return 'ratio' as const;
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

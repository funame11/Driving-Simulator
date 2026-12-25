import type { Quality } from './world/materials';

/** 自動のとき、最初から描く画素の数の上限。余裕があれば、少しずつ細かくしていく */
const START = 4.2e6;
const MAX: Record<Quality, number> = { low: 1.25, mid: 1.5, high: 2 };
const MIN: Record<Quality, number> = { low: 0.5, mid: 0.65, high: 0.75 };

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
const KEEP = 3 * 24 * 3600 * 1000;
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

/** 1つ下の画質 */
export const lower = (q: Quality): Quality => (q === 'high' ? 'mid' : 'low');

/** 下げた画質を場所ごとに覚える。level が null なら、すべて忘れる */
export function learn(place: string, level: Quality | null) {
  try {
    if (level) localStorage.setItem(LEARNED, JSON.stringify({ ...learned(), [place]: { level, at: Date.now() } }));
    else localStorage.removeItem(LEARNED);
  } catch {
    // 保存できなければ、次も同じように測って決める
  }
}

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
 * 重ければすぐ下げ、余裕が続いたら1段ずつ戻す。戻して重くなったら、しばらくはその段を試さない。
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
  private probed = false;

  constructor(public level: Quality, private auto: boolean) {
    this.climb(auto ? Math.sqrt(START / Math.max(1, innerWidth * innerHeight)) : Infinity);
  }

  /** 段を作り、解像度が limit を超えない、いちばんよい段から始める */
  private climb(limit: number) {
    const { max } = this;
    this.rungs = [{ ratio: max, eased: false }];
    if (this.level === 'high') this.rungs.push({ ratio: max, eased: true });
    for (let r = max * 0.87; r > MIN[this.level]; r *= 0.87) this.rungs.push({ ratio: r, eased: true });
    if (max > MIN[this.level]) this.rungs.push({ ratio: MIN[this.level], eased: true });
    const i = this.rungs.findIndex((r) => r.ratio <= limit);
    this.at = i < 0 ? this.rungs.length - 1 : i;
    this.from = null;
    this.bad = this.calm = 0;
  }

  get max() {
    return Math.min(devicePixelRatio || 1, MAX[this.level]);
  }

  get ratio() {
    return this.auto ? this.rungs[this.at].ratio : this.max;
  }

  /** ミラーを1コマに1枚ずつにして、軽くする */
  get eased() {
    return this.auto && this.rungs[this.at].eased;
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
    if (goal > GOAL * 1.2) this.climb(1.5);
    this.goal = goal;
    this.pause(0.5);
  }

  /**
   * 1コマの時間を渡す。変更が必要なら、次のどれかを返す。
   * ratio 解像度を変えた、level 画質を下げた、later 次に開くときは画質を下げたほうがよい、probe 画面の間隔を測ってほしい
   */
  sample(dt: number, running = true): 'ratio' | 'level' | 'later' | 'probe' | null {
    // 別の画面から戻ったときや、1回だけの引っかかりは数えない
    if (!this.auto || dt > 0.5) return null;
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
    if ((this.rest -= span) > 0) return null;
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
    if (this.level !== 'low' && over > 1.6) {
      this.level = lower(this.level);
      this.climb(1);
      return 'level';
    }
    // 解像度を下げても速くならないなら、ぼやけるだけなので元に戻す
    const back = futile && this.from.at !== this.at;
    if (back) this.at = this.from.at;
    this.from = null;
    this.rest = 20;
    return back ? 'ratio' : 'later';
  }

  private up(span: number, running: boolean) {
    this.bad = 0;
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

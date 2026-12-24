import type { CarSpec } from './specs';

export type Gear = 'P' | 'R' | 'N' | 'D';
export type EngineState = 'off' | 'cranking' | 'on';

const RPM = 30 / Math.PI;
const clamp = (v: number, a: number, b: number) => (v < a ? a : v > b ? b : v);
const lerp = (a: number, b: number, t: number) => a + (b - a) * t;

/** エンジン（またはモーター）、トルクコンバーター、変速機 */
export class Powertrain {
  gear: Gear = 'P';
  engine: EngineState = 'off';
  /** エンジン回転 [rad/s] */
  we = 0;
  /** 段数（1始まり）。CVT・EVでは常に1 */
  step = 1;
  /** 今の総減速比（後退は負）。0なら駆動が切れている */
  overall = 0;
  /** 変速機の出口に出る、駆動輪の合計トルク [Nm] */
  outTorque = 0;
  /** 駆動輪1輪あたりに加わる回転部分の慣性 [kg m^2] */
  reflected = 0;
  /** トラクションコントロールによる出力制限 0..1 */
  tcs = 1;
  locked = false;
  /** 実際に出しているエンジントルク（音の計算用）0..1 */
  load = 0;
  /** 回生ブレーキの強さ 0..1（EVのみ） */
  regen = 0;

  private throttle = 0;
  private crank = 0;
  private sinceShift = 10;
  private ratio: number;
  private ratioFrom: number;
  private ratioTo: number;
  private shiftT = 1;
  private lockAmount = 0;

  constructor(private spec: CarSpec) {
    this.ratio = this.ratioFrom = this.ratioTo = spec.trans.ratios[0];
  }

  get rpm() {
    return this.we * RPM;
  }

  get isEv() {
    return this.spec.engine.kind === 'ev';
  }

  startEngine() {
    if (this.engine !== 'off') return;
    this.engine = 'cranking';
    this.crank = 0;
  }

  stopEngine() {
    this.engine = 'off';
  }

  selectGear(g: Gear) {
    if (g === this.gear) return;
    this.gear = g;
    this.step = 1;
    this.ratio = this.ratioFrom = this.ratioTo = this.spec.trans.ratios[0];
    this.shiftT = 1;
    this.lockAmount = 0;
  }

  /** 全開トルク [Nm] */
  peakTorque(rpm: number): number {
    const c = this.spec.engine.curve;
    if (rpm <= c[0][0]) return this.isEv ? c[0][1] : (c[0][1] * Math.max(0, rpm)) / c[0][0];
    for (let i = 1; i < c.length; i++) {
      if (rpm <= c[i][0]) return lerp(c[i - 1][1], c[i][1], (rpm - c[i - 1][0]) / (c[i][0] - c[i - 1][0]));
    }
    return 0;
  }

  /**
   * @param wDrive 駆動輪の平均回転 [rad/s]
   * @param pedal アクセル 0..1
   * @param brake ブレーキ 0..1
   */
  update(dt: number, wDrive: number, pedal: number, brake: number, wheelRadius: number) {
    if (this.isEv) this.stepEv(dt, wDrive, pedal, brake, wheelRadius);
    else this.stepEngine(dt, wDrive, pedal, wheelRadius);
  }

  private stepEv(dt: number, w: number, pedal: number, brake: number, r: number) {
    const { trans, engine } = this.spec;
    if (this.engine === 'cranking') {
      this.crank += dt;
      if (this.crank > 0.4) this.engine = 'on';
    }
    this.throttle += clamp(pedal - this.throttle, -dt / 0.05, dt / 0.08);
    const dir = this.gear === 'D' ? 1 : this.gear === 'R' ? -1 : 0;
    this.overall = dir * trans.final;
    this.reflected = dir ? (engine.inertia * trans.final ** 2) / 2 : 0;
    this.we = Math.abs(w * trans.final);
    this.regen = 0;
    this.load = 0;
    if (!dir || this.engine !== 'on') {
      this.outTorque = 0;
      return;
    }
    const v = w * r * dir;
    const peak = this.peakTorque(this.rpm) * (dir < 0 ? 0.55 : 1);
    const t = this.throttle ** 1.25;
    let torque = t * peak * this.tcs;
    // クリープ：トルコン車と同じように、ブレーキを離すとゆっくり動き出す
    const creep = clamp((1.95 - v) * 22, 0, 26) * (1 - clamp(brake * 3, 0, 1));
    torque = Math.max(torque, creep * (1 - t));
    // アクセルを戻したときの回生ブレーキ
    if (v > 2) {
      const lift = clamp(1 - this.throttle / 0.12, 0, 1);
      const want = this.spec.mass * r * (0.75 * lift + 1.0 * clamp(brake * 2.5, 0, 1));
      const reg = Math.min(want / trans.final, peak * 0.6) * clamp((v - 2) / 3, 0, 1);
      torque -= reg;
      this.regen = reg / (peak * 0.6);
    }
    this.load = clamp(Math.abs(torque) / 320, 0, 1);
    this.outTorque = dir * torque * trans.final * 0.96;
  }

  private stepEngine(dt: number, w: number, pedal: number, r: number) {
    const { trans, engine } = this.spec;
    const idleW = engine.idle / RPM;

    // 始動
    if (this.engine === 'cranking') {
      this.crank += dt;
      this.we += (230 / RPM - this.we) * Math.min(1, dt * 12);
      if (this.crank > 0.75) {
        this.engine = 'on';
        this.we = idleW * 1.35;
      }
    }

    this.throttle += clamp(pedal - this.throttle, -dt / 0.08, dt / 0.12);
    const rpm = this.rpm;
    const wide = this.peakTorque(rpm);
    const friction = engine.kind === 'diesel' ? 22 + rpm * 0.012 : (0.075 * Math.max(...engine.curve.map((c) => c[1]))) + rpm * 0.0032;
    let te = 0;
    if (this.engine === 'on') {
      const t = this.throttle ** 1.15 * this.tcs;
      const open = 1 - (1 - t) ** 1.5;
      // 少しでも踏めば、エンジン自体の抵抗を打ち消すだけの力がすぐに出る
      const drag = friction * clamp(1 - t / 0.05, 0, 1);
      te = open * wide - drag;
      if (rpm < engine.idle + 250) {
        const hold = drag + (engine.idle - rpm) * 0.35;
        te += clamp(hold, 0, wide * 0.8);
      }
      if (rpm > engine.redline + 300) te = -friction;
      this.load = clamp(te / Math.max(1, wide), 0, 1);
    } else if (this.engine === 'off') {
      te = -friction * clamp(this.we / 8, 0, 1) * 1.6;
      this.load = 0;
    }

    const dir = this.gear === 'D' ? 1 : this.gear === 'R' ? -1 : 0;
    if (!dir) {
      this.overall = 0;
      this.outTorque = 0;
      this.reflected = 0;
      this.locked = false;
      this.we = Math.max(0, this.we + (dt * te) / engine.inertia);
      return;
    }

    this.updateRatio(dt, w, pedal, r);
    const ratio = dir > 0 ? this.ratio : trans.reverse;
    this.overall = dir * ratio * trans.final;
    const wt = w * this.overall; // タービン回転。逆向きに転がると負
    const wp = this.we;

    // トルクコンバーター
    let tp: number;
    let tt: number;
    if (wp >= wt) {
      const nu = clamp(wt / Math.max(wp, 1), -1, 1);
      const cap = nu > 0 ? 1 - nu ** 5 : 1;
      tp = trans.tcCap * wp * wp * cap;
      const mult = nu < 0.87 ? trans.tcRatio - (trans.tcRatio - 1) * (Math.max(0, nu) / 0.87) : 1;
      tt = tp * mult;
    } else {
      const inv = clamp(wp / Math.max(wt, 1), 0, 1);
      tp = -trans.tcCap * 0.7 * wt * wt * (1 - inv ** 4);
      tt = tp;
    }

    // ロックアップ：速度が乗ったら直結にする
    const kmh = Math.abs(w * r * 3.6);
    const allow = dir > 0 && kmh > (trans.kind === 'cvt' ? 16 : 24) && (trans.kind === 'cvt' || this.step >= 2) && wt > idleW * 1.12 && this.shiftT >= 1;
    this.lockAmount = clamp(this.lockAmount + (allow ? dt / 0.5 : -dt / 0.08), 0, 1);
    if (this.lockAmount > 0) {
      const lim = Math.max(...engine.curve.map((c) => c[1])) * 1.3 * this.lockAmount;
      const tl = clamp((wp - wt) * 7, -lim, lim);
      tp = tp * (1 - this.lockAmount) + tl;
      tt = tt * (1 - this.lockAmount) + tl;
    }
    this.locked = this.lockAmount > 0.9;

    this.we = Math.max(0, wp + (dt * (te - tp)) / engine.inertia);
    if (this.engine === 'on' && this.rpm < 250) this.engine = 'off';
    this.outTorque = tt * this.overall * (tt * this.overall * w > 0 ? (trans.kind === 'cvt' ? 0.85 : 0.9) : 1 / 0.96);
    this.reflected = (0.018 * this.overall ** 2) / 2;
  }

  private updateRatio(dt: number, w: number, pedal: number, r: number) {
    const { trans, engine } = this.spec;
    if (this.gear !== 'D') return;
    this.sinceShift += dt;
    const wOut = Math.max(0, w) * trans.final * RPM;

    if (trans.kind === 'cvt') {
      const [hi, lo] = trans.ratios;
      const target = lerp(engine.idle * 1.75, engine.redline * 0.88, pedal ** 1.25);
      const v = w * r;
      // 速度に応じて回転も少しずつ上げ、実車のような加速感にする
      const aim = target * lerp(0.82, 1.05, clamp(v / 30, 0, 1));
      const want = clamp(aim / Math.max(wOut, 1), lo, hi);
      const rate = want > this.ratio ? 1.6 : 1.1;
      this.ratio = clamp(want, this.ratio - rate * this.ratio * dt, this.ratio + rate * this.ratio * dt);
      return;
    }

    const span = engine.redline;
    const base = engine.kind === 'diesel' ? 1450 : 1750;
    const up = lerp(base, span * 0.94, pedal ** 1.5);
    const down = lerp(engine.idle * 1.5, span * 0.6, pedal ** 2);
    const n = trans.ratios.length;
    if (this.shiftT >= 1 && this.sinceShift > 0.7) {
      const now = wOut * trans.ratios[this.step - 1];
      if (this.step < n && now > up && wOut * trans.ratios[this.step] > engine.idle * 1.35) this.shiftTo(this.step + 1);
      else if (this.step > 1 && now < down && wOut * trans.ratios[this.step - 2] < Math.max(up * 0.93, engine.idle * 1.6)) this.shiftTo(this.step - 1);
    }
    if (this.shiftT < 1) {
      this.shiftT = Math.min(1, this.shiftT + dt / 0.38);
      const k = this.shiftT * this.shiftT * (3 - 2 * this.shiftT);
      this.ratio = lerp(this.ratioFrom, this.ratioTo, k);
    }
  }

  private shiftTo(s: number) {
    this.step = s;
    this.ratioFrom = this.ratio;
    this.ratioTo = this.spec.trans.ratios[s - 1];
    this.shiftT = 0;
    this.sinceShift = 0;
  }
}

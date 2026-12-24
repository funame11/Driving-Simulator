import type { Vehicle } from '../physics/vehicle';
import type { Settings } from '../settings';

export type Action =
  | 'belt' | 'engine' | 'parking' | 'light' | 'high' | 'wiper' | 'hazard' | 'view' | 'mirrors' | 'menu' | 'reset' | 'tools' | 'map'
  | 'P' | 'R' | 'N' | 'D' | 'blinkL' | 'blinkR';
export type Look = 'none' | 'left' | 'right' | 'back';

export const KEYS: Record<string, Action> = {
  KeyB: 'belt', KeyI: 'engine', Space: 'parking', KeyL: 'light', KeyK: 'high', KeyO: 'wiper', KeyH: 'hazard', KeyV: 'view', KeyM: 'mirrors', KeyN: 'map',
  Escape: 'menu', Backspace: 'reset', Tab: 'tools', Digit1: 'P', Digit2: 'R', Digit3: 'N', Digit4: 'D', KeyQ: 'blinkL', KeyE: 'blinkR',
};

const clamp = (v: number, a: number, b: number) => (v < a ? a : v > b ? b : v);
const fast = (v: Vehicle) => Math.abs(v.speed);
const toward = (v: number, to: number, up: number, down: number) => (v < to ? Math.min(to, v + up) : Math.max(to, v - down));

/** キーボードとタッチの操作をまとめて、車への入力に変える */
export class Controls {
  belt = false;
  blinker: -1 | 0 | 1 = 0;
  hazard = false;
  /** 0 消灯, 1 車幅灯, 2 ロービーム, 3 ハイビーム */
  lights = 0;
  /** 0 停止, 1 間欠, 2 低速, 3 高速 */
  wiper = 0;
  horn = false;
  throttle = 0;
  brake = 0;
  /** 画面のボタンで見ている方向 */
  lookButton: Look = 'none';
  touch: { throttle: number | null; brake: number | null; steer: number | null } = { throttle: null, brake: null, steer: null };
  /** 最後に使った操作（表示の切り替え用） */
  device: 'key' | 'touch' = 'key';
  enabled = false;
  onAction: (a: Action) => void = () => {};
  private down = new Set<string>();
  private steerTime = 0;
  private steerDir = 0;
  private armed = false;

  constructor(private settings: Settings) {
    addEventListener('keydown', (e) => {
      if (e.ctrlKey || e.metaKey || e.altKey) return;
      if (e.code === 'Escape' && !e.repeat) {
        this.onAction('menu');
        return;
      }
      if (!this.enabled) return;
      if (/^(Arrow|Space|Backspace|Tab)/.test(e.code)) e.preventDefault();
      this.device = 'key';
      this.down.add(e.code);
      const a = KEYS[e.code];
      if (a && !e.repeat) this.onAction(a);
    });
    addEventListener('keyup', (e) => this.down.delete(e.code));
    addEventListener('blur', () => this.releaseAll());
  }

  releaseAll() {
    this.down.clear();
    this.touch.throttle = this.touch.brake = this.touch.steer = null;
    this.horn = false;
    this.lookButton = 'none';
  }

  get look(): Look {
    if (this.has('KeyX')) return 'back';
    if (this.has('KeyZ')) return 'left';
    if (this.has('KeyC')) return 'right';
    return this.lookButton;
  }

  get honking() {
    return this.horn || this.has('KeyG');
  }

  private has(...c: string[]) {
    return this.enabled && c.some((k) => this.down.has(k));
  }

  update(dt: number, v: Vehicle) {
    const deep = this.has('ShiftLeft', 'ShiftRight');
    const cap = this.settings.keyPedal;
    // アクセル・ブレーキ：押しているあいだ少しずつ深く踏み、離すと戻る
    if (this.touch.throttle !== null) this.throttle = toward(this.throttle, this.touch.throttle, dt * 7, dt * 9);
    else {
      const on = this.has('KeyW', 'ArrowUp');
      const to = on ? (deep ? 1 : cap * 0.8) : 0;
      this.throttle = toward(this.throttle, to, dt * (deep ? 2.4 : 0.42), dt * (on ? 1.5 : 4));
    }
    if (this.touch.brake !== null) this.brake = toward(this.brake, this.touch.brake, dt * 8, dt * 9);
    else {
      const on = this.has('KeyS', 'ArrowDown');
      const to = on ? (deep ? 1 : cap) : 0;
      this.brake = toward(this.brake, to, dt * (deep ? 6 : 0.9), dt * (on ? 1.5 : 3));
    }

    const i = v.input;
    i.throttle = this.throttle;
    i.brake = this.brake;
    i.steerHold = this.touch.steer;
    const dir = (this.has('KeyA', 'ArrowLeft') ? 1 : 0) - (this.has('KeyD', 'ArrowRight') ? 1 : 0);
    if (dir !== this.steerDir) {
      this.steerDir = dir;
      this.steerTime = 0;
    }
    if (dir) {
      this.steerTime += dt;
      // 速いほどゆっくり回す。押し始めは小さく、押し続けると速くなる
      let rate = 1.15 + 6.6 * (1 - clamp(fast(v) / 24, 0, 1)) ** 1.6;
      rate *= 0.3 + 0.7 * clamp(this.steerTime / 0.4, 0, 1);
      if (Math.sign(v.steerAngle) === -dir) rate *= 1.5;
      if (deep) rate *= 1.6;
      i.steerRate = dir * rate;
    } else {
      // キーでは戻す量を加減できないので、走っているときは手を添えて中央へ戻す
      const a = v.steerAngle;
      const assist = i.steerHold === null && this.device === 'key' ? clamp((fast(v) - 1.6) / 4, 0, 1) : 0;
      i.steerRate = Math.abs(a) > 0.012 && assist > 0 ? -clamp(a * 3.2, -4.2, 4.2) * assist : 0;
    }

    // ウインカーの自動戻り：曲がる方向へ大きく切ってから戻すと消える
    if (this.blinker) {
      if (-v.steerAngle * this.blinker > 1.5) this.armed = true;
      if (this.armed && Math.abs(v.steerAngle) < 0.55) {
        this.blinker = 0;
        this.armed = false;
      }
    } else this.armed = false;
  }

  setBlinker(d: -1 | 1) {
    this.blinker = this.blinker === d ? 0 : d;
    this.armed = false;
  }
}

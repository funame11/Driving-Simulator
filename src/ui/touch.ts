import type { Controls } from '../input/controls';
import type { Vehicle } from '../physics/vehicle';
import { h, svg } from './dom';

/** 画面上のハンドルとペダル */
export class TouchPad {
  readonly root: HTMLElement;
  private wheel: HTMLElement;
  private spin: SVGSVGElement;
  private grip: { id: number; angle: number; steer: number } | null = null;
  private pedals: { key: 'throttle' | 'brake'; el: HTMLElement; fill: HTMLElement; id: number | null }[] = [];
  private shown = '';

  constructor(private c: Controls, private vehicle: () => Vehicle) {
    this.spin = svg(
      '<circle cx="50" cy="50" r="42" stroke="#0d0f10" stroke-width="13"/><circle cx="50" cy="50" r="42" stroke="#3a4045" stroke-width="9"/>' +
      '<path d="M12 46c14 0 18 2 25 4M88 46c-14 0-18 2-25 4M50 66v22" stroke="#3a4045" stroke-width="9"/><circle cx="50" cy="52" r="15" fill="#2a2f33" stroke="#15181a" stroke-width="2"/>' +
      '<path d="M43.5 8.6a42 42 0 0 1 13 0" stroke="#e2523d" stroke-width="9" stroke-linecap="butt"/>', '0 0 100 100');
    this.wheel = h('div', { class: 'wheel', role: 'slider', 'aria-label': 'ハンドル', 'aria-valuenow': 0 }, this.spin);
    const pedal = (key: 'throttle' | 'brake', name: string) => {
      const fill = h('i');
      const el = h('div', { class: `pedal ${key}`, role: 'slider', 'aria-label': name, 'aria-valuenow': 0 }, fill, h('span', {}, name));
      this.pedals.push({ key, el, fill, id: null });
      this.bindPedal(this.pedals[this.pedals.length - 1]);
      return el;
    };
    this.root = h('div', { class: 'touch' }, this.wheel, h('div', { class: 'pedals' }, pedal('brake', 'ブレーキ'), pedal('throttle', 'アクセル')));
    this.bindWheel();
  }

  private angle(e: PointerEvent): number | null {
    const b = this.wheel.getBoundingClientRect();
    const x = e.clientX - (b.left + b.width / 2);
    const y = e.clientY - (b.top + b.height / 2);
    // 中心のすぐ近くは角度が決まらないので使わない
    if (Math.hypot(x, y) < b.width * 0.1) return null;
    return Math.atan2(-y, x);
  }

  private bindWheel() {
    const w = this.wheel;
    w.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      w.setPointerCapture(e.pointerId);
      // 別の指で持ち替えると、その位置から回し続けられる
      this.grip = { id: e.pointerId, angle: this.angle(e) ?? 0, steer: this.vehicle().steerAngle };
      this.c.touch.steer = this.grip.steer;
    });
    w.addEventListener('pointermove', (e) => {
      const g = this.grip;
      if (!g || g.id !== e.pointerId) return;
      const a = this.angle(e);
      if (a === null) return;
      let d = a - g.angle;
      d = Math.atan2(Math.sin(d), Math.cos(d));
      g.angle = a;
      const max = this.vehicle().limits.maxWheelAngle;
      g.steer = Math.max(-max, Math.min(max, g.steer + d));
      this.c.touch.steer = g.steer;
    });
    const up = (e: PointerEvent) => {
      if (this.grip?.id !== e.pointerId) return;
      this.grip = null;
      this.c.touch.steer = null;
    };
    w.addEventListener('pointerup', up);
    w.addEventListener('pointercancel', up);
  }

  private bindPedal(p: { key: 'throttle' | 'brake'; el: HTMLElement; fill: HTMLElement; id: number | null }) {
    const set = (e: PointerEvent) => {
      const b = p.el.getBoundingClientRect();
      const t = Math.max(0, Math.min(1, ((b.bottom - e.clientY) / b.height - 0.06) / 0.82));
      // 浅いところを細かく調整できるようにする
      this.c.touch[p.key] = p.key === 'throttle' ? Math.max(0.02, t ** 1.4) : Math.max(0.04, t ** 1.25);
    };
    p.el.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      p.el.setPointerCapture(e.pointerId);
      p.id = e.pointerId;
      set(e);
    });
    p.el.addEventListener('pointermove', (e) => p.id === e.pointerId && set(e));
    const up = (e: PointerEvent) => {
      if (p.id !== e.pointerId) return;
      p.id = null;
      this.c.touch[p.key] = null;
    };
    p.el.addEventListener('pointerup', up);
    p.el.addEventListener('pointercancel', up);
  }

  /** メニューを開いたときなど、指を離した扱いにする */
  release() {
    this.grip = null;
    for (const p of this.pedals) p.id = null;
  }

  update(steer: number) {
    const deg = ((-steer * 180) / Math.PI).toFixed(1);
    if (deg !== this.shown) {
      this.shown = deg;
      this.spin.style.transform = `rotate(${deg}deg)`;
    }
    for (const p of this.pedals) {
      const v = this.c[p.key];
      const depth = p.key === 'throttle' ? v ** (1 / 1.4) : v ** (1 / 1.25);
      p.fill.style.transform = `scaleY(${(depth * 0.82 + (v > 0.001 ? 0.06 : 0)).toFixed(3)})`;
      p.el.classList.toggle('on', p.id !== null);
    }
  }
}

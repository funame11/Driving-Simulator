import type { Controls, Look } from '../input/controls';
import type { Session } from '../session';
import type { StallResult } from '../world/stall';
import { h, ICON, svg, text } from './dom';

export type ToolId = 'belt' | 'engine' | 'parking' | 'light' | 'wiper' | 'hazard' | 'horn' | 'view' | 'mirrors' | 'blinkL' | 'blinkR' | 'menu';
const LIGHTS = ['消灯', '車幅灯', 'ロー', 'ハイ'];
const WIPER = ['ワイパー', '間欠', '低速', '高速'];
const KEY: Partial<Record<ToolId, string>> = { belt: 'B', engine: 'I', parking: 'Space', light: 'L', wiper: 'O', hazard: 'H', horn: 'G', view: 'V', blinkL: 'Q', blinkR: 'E', mirrors: 'M' };

export interface Step {
  text: string;
  key: string;
  /** 押すボタン（タッチ操作で目立たせる） */
  tool?: ToolId | 'D' | 'brake' | 'look';
  n: number;
  of: number;
}

/** 運転中の表示。速度、シフト、案内、ボタン */
export class Hud {
  readonly root: HTMLElement;
  private tool: Partial<Record<ToolId, HTMLButtonElement>> = {};
  private gears: Record<string, HTMLButtonElement> = {};
  private speed = h('b', {}, '0');
  private sign = h('div', { class: 'limit', 'aria-label': '制限速度' });
  private pedalA = h('i');
  private pedalB = h('i');
  private steerText = h('span', { class: 'turn' });
  private tires: SVGSVGElement;
  private guide = h('div', { class: 'guide', role: 'status' });
  private toast = h('div', { class: 'toast', role: 'status' });
  private stall = h('div', { class: 'stall', role: 'status' });
  private frames: Record<string, HTMLElement> = {};
  private toastT = 0;
  private guideKey = '';
  private looks: HTMLButtonElement[] = [];

  constructor(private c: Controls, act: (id: string) => void) {
    const btn = (id: ToolId, label: string, aria = label) => {
      const b = h('button', { class: `tool ${id}`, type: 'button', tabindex: -1, 'aria-label': aria }, svg(ICON[id as keyof typeof ICON]), h('span', {}, label), KEY[id] ? h('kbd', {}, KEY[id]) : null);
      b.addEventListener('pointerdown', (e) => {
        e.preventDefault();
        if (id === 'horn') c.horn = true;
        else act(id);
      });
      if (id === 'horn') for (const n of ['pointerup', 'pointercancel', 'pointerleave'] as const) b.addEventListener(n, () => (c.horn = false));
      this.tool[id] = b;
      return b;
    };
    const look = (dir: Look, label: string, icon: string, key: string) => {
      const b = h('button', { class: `look ${dir}`, type: 'button', tabindex: -1 }, svg(icon), h('span', {}, label), h('kbd', {}, key));
      b.addEventListener('pointerdown', (e) => {
        e.preventDefault();
        b.setPointerCapture(e.pointerId);
        c.lookButton = dir;
      });
      for (const n of ['pointerup', 'pointercancel'] as const) b.addEventListener(n, () => (c.lookButton = 'none'));
      this.looks.push(b);
      return b;
    };
    const shift = h('div', { class: 'shift', role: 'group', 'aria-label': 'シフト' });
    ['P', 'R', 'N', 'D'].forEach((g, i) => {
      const b = h('button', { type: 'button', tabindex: -1 }, g, h('kbd', {}, String(i + 1)));
      b.addEventListener('pointerdown', (e) => {
        e.preventDefault();
        act(g);
      });
      this.gears[g] = b;
      shift.append(b);
    });
    this.tires = svg(
      '<rect x="9" y="4" width="22" height="40" rx="7" fill="#4a5258" stroke="none"/><path d="M12.500 17.500c4-2 11-2 15 0l-1.200 5c-4-1-8.600-1-12.600 0Z" fill="#1b1f22" stroke="none"/>'.replace(/(\d)00/g, '$1') +
      '<g fill="#f3f1ea" stroke="none"><rect class="fl" x="5.5" y="8" width="5" height="10" rx="1.5"/><rect class="fr" x="29.5" y="8" width="5" height="10" rx="1.5"/><rect x="5.5" y="31" width="5" height="10" rx="1.5"/><rect x="29.5" y="31" width="5" height="10" rx="1.5"/></g>', '0 0 40 48');
    for (const k of ['left', 'right', 'back']) this.frames[k] = h('div', { class: `frame ${k}` }, h('span', {}, { left: '左ミラー', right: '右ミラー', back: 'バックモニター' }[k]!));

    this.root = h('div', { class: 'hud' },
      ...Object.values(this.frames),
      h('div', { class: 'top' }, this.guide, this.toast, this.stall),
      h('div', { class: 'low' },
        h('div', { class: 'dash' },
          h('div', { class: 'speed' }, this.speed, h('span', {}, 'km/h')),
          this.sign,
          h('div', { class: 'tires' }, this.tires, this.steerText),
          h('div', { class: 'bars' }, h('div', { class: 'bar a' }, h('span', {}, 'アクセル'), h('div', {}, this.pedalA)), h('div', { class: 'bar b' }, h('span', {}, 'ブレーキ'), h('div', {}, this.pedalB)))),
        shift,
        h('div', { class: 'blinkers' }, btn('blinkL', '左', '左ウインカー'), btn('blinkR', '右', '右ウインカー'))),
      h('div', { class: 'looks' }, look('left', '左を見る', ICON.lookL, 'Z'), look('back', 'うしろ', ICON.lookB, 'X'), look('right', '右を見る', ICON.lookR, 'C')),
      h('div', { class: 'tools' }, btn('belt', 'ベルト', 'シートベルト'), btn('engine', '始動', 'エンジンの始動と停止'), btn('parking', '駐車', 'パーキングブレーキ'), btn('light', '消灯', 'ライト'), btn('wiper', 'ワイパー'), btn('hazard', 'ハザード'), btn('horn', 'ホーン'), btn('view', '視点', '視点の切り替え')),
      btn('menu', 'メニュー'),
    );
  }

  say(msg: string, seconds = 2.6) {
    text(this.toast, msg);
    this.toast.classList.add('on');
    this.toastT = seconds;
  }

  setStep(s: Step | null, touch: boolean) {
    const key = s ? `${s.n}${s.text}${touch}` : '';
    if (key === this.guideKey) return;
    this.guideKey = key;
    this.root.querySelectorAll('.hint').forEach((e) => e.classList.remove('hint'));
    document.querySelector('.pedal.hint')?.classList.remove('hint');
    this.guide.classList.toggle('on', !!s);
    if (!s) return;
    this.guide.replaceChildren(h('span', { class: 'n' }, `${s.n}/${s.of}`), h('span', { class: 't' }, s.text), ...(touch ? [] : s.key.split(' ').map((k) => h('kbd', {}, k))));
    if (s.tool === 'brake') document.querySelector('.pedal.brake')?.classList.add('hint');
    else if (s.tool === 'D') this.gears.D.classList.add('hint');
    else if (s.tool === 'look') this.looks.forEach((b) => b.classList.add('hint'));
    else if (s.tool) this.tool[s.tool]?.classList.add('hint');
  }

  setStall(r: StallResult | null) {
    this.stall.classList.toggle('on', !!r);
    if (!r) return;
    const cm = (v: number) => `${Math.round(v * 100)} cm`;
    const t = Math.abs(r.tilt);
    this.stall.replaceChildren(
      h('b', {}, r.inside ? '枠の中に止まっています' : '枠からはみ出しています'),
      h('span', {}, `左のすき間 ${cm(r.left)}`), h('span', {}, `右のすき間 ${cm(r.right)}`),
      h('span', {}, t < 0.5 ? '傾き ほぼなし' : `傾き ${r.tilt > 0 ? '左' : '右'}へ ${t.toFixed(1)}°`),
    );
  }

  /** ミラーの枠を、描画した位置に合わせる */
  place(panels: { key: string; x: number; y: number; w: number; h: number }[]) {
    for (const [k, e] of Object.entries(this.frames)) {
      const p = panels.find((q) => q.key === k);
      e.hidden = !p;
      if (p) Object.assign(e.style, { left: `${p.x}px`, top: `${p.y}px`, width: `${p.w}px`, height: `${p.h}px` });
    }
  }

  update(dt: number, s: Session, limit: number | null) {
    const { c } = this;
    const v = s.vehicle;
    const p = v.power;
    if (this.toastT > 0 && (this.toastT -= dt) <= 0) this.toast.classList.remove('on');
    text(this.speed, String(Math.round(Math.abs(v.kmh))));
    this.sign.hidden = !limit;
    if (limit) text(this.sign, String(limit));
    for (const g in this.gears) this.gears[g].classList.toggle('on', p.gear === g);
    this.pedalA.style.transform = `scaleX(${c.throttle.toFixed(2)})`;
    this.pedalB.style.transform = `scaleX(${c.brake.toFixed(2)})`;
    const deg = Math.round((v.steerAngle * 180) / Math.PI / 5) * 5;
    text(this.steerText, deg === 0 ? '中央' : `${deg > 0 ? '左' : '右'}${Math.abs(deg)}°`);
    const road = ((-v.steerAngle / v.limits.ratio) * 180) / Math.PI;
    for (const [k, x] of [['.fl', 8], ['.fr', 32]] as const) this.tires.querySelector(k)!.setAttribute('transform', `rotate(${road.toFixed(1)} ${x} 13)`);
    const set = (id: ToolId, on: boolean, cls = 'on') => this.tool[id]!.classList.toggle(cls, on);
    set('belt', c.belt);
    set('engine', p.engine !== 'off');
    set('parking', v.input.parkingBrake, 'red');
    set('light', c.lights > 0);
    set('wiper', c.wiper > 0);
    set('hazard', c.hazard);
    set('blinkL', c.blinker < 0 || c.hazard);
    set('blinkR', c.blinker > 0 || c.hazard);
    set('blinkL', s.blinkOn && (c.blinker < 0 || c.hazard), 'lit');
    set('blinkR', s.blinkOn && (c.blinker > 0 || c.hazard), 'lit');
    text(this.tool.light!.children[1], c.lights ? LIGHTS[c.lights] : 'ライト');
    text(this.tool.wiper!.children[1], WIPER[c.wiper]);
    text(this.tool.engine!.children[1], p.engine === 'off' ? '始動' : '停止');
  }
}

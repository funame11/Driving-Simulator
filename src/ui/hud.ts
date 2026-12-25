import type { Controls, Look } from '../input/controls';
import type { Session } from '../session';
import { distance, minutes, sideOf, turnWord, type Guidance, type Turn } from '../nav/navigator';
import type { StallPose, StallResult } from '../world/stall';
import { Chart, type Marks, type View } from './chart';
import { h, ICON, svg, text } from './dom';

export type ToolId = 'belt' | 'engine' | 'parking' | 'light' | 'wiper' | 'hazard' | 'horn' | 'view' | 'mirrors' | 'blinkL' | 'blinkR' | 'tools' | 'menu' | 'map';
const LIGHTS = ['ライト', '車幅灯', 'ロー', 'ハイ'];
const WIPER = ['ワイパー', '間欠', '低速', '高速'];
const KEY: Partial<Record<ToolId, string>> = { belt: 'B', engine: 'I', parking: 'Space', light: 'L', wiper: 'O', hazard: 'H', horn: 'G', view: 'V', blinkL: 'Q', blinkR: 'E', mirrors: 'M', tools: 'Tab', menu: 'Esc', map: 'N' };
const LOOK_KEY = { left: 'Z', right: 'C', back: 'X' };
const SIDE = { left: '左', right: '右', back: 'うしろ' };

export interface Step {
  text: string;
  why: string;
  key: string;
  /** 押すもの。案内と一緒に目立たせる */
  tool?: ToolId | 'D' | 'brake' | 'look' | 'blink';
  /** 何番目の手順か。of が 0 なら番号のない助言 */
  n: number;
  of: number;
}

/** 運転中の表示。いま必要なことだけを出し、ほかは「装備」にまとめる */
export class Hud {
  readonly root: HTMLElement;
  private tool: Partial<Record<ToolId, HTMLButtonElement>> = {};
  private gears: Record<string, HTMLButtonElement> = {};
  private speed = h('b', {}, '0');
  private sign = h('div', { class: 'limit', role: 'img' });
  private pedalA = h('i');
  private pedalB = h('i');
  private steerText = h('b');
  private tires: SVGSVGElement;
  private guide = h('div', { class: 'guide', role: 'status' });
  private toast = h('div', { class: 'toast', role: 'status' });
  private stall = h('div', { class: 'stall', role: 'status' });
  private top: HTMLElement;
  private park: ParkPanel;
  private navi = new NaviCard();
  readonly mini: MiniMap;
  private frames: Record<'left' | 'right' | 'back', HTMLButtonElement>;
  private caption = { left: h('span'), right: h('span'), back: h('span') };
  private drawer: HTMLElement;
  private active = h('span', { class: 'active' });
  private toastT = 0;
  private guideKey = '';
  private step: Step | null = null;
  private touch = false;
  private looked = { left: false, right: false };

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
      '<rect x="9" y="4" width="22" height="40" rx="7" fill="#66717a" stroke="none"/><path d="M12.5 17.5c4-2 11-2 15 0l-1.2 5c-4-1-8.6-1-12.6 0Z" fill="#15181b" stroke="none"/>' +
      '<g fill="#f3f1ea" stroke="none"><rect class="fl" x="5.5" y="8" width="5" height="10" rx="1.5"/><rect class="fr" x="29.5" y="8" width="5" height="10" rx="1.5"/><rect x="5.5" y="31" width="5" height="10" rx="1.5"/><rect x="29.5" y="31" width="5" height="10" rx="1.5"/></g>', '0 0 40 48');
    const mirror = (k: 'left' | 'right' | 'back') => this.looker(h('button', { class: `frame ${k}`, type: 'button', tabindex: -1, 'aria-label': `${SIDE[k]}を見る` }, this.caption[k]), k);
    this.frames = { left: mirror('left'), right: mirror('right'), back: mirror('back') };
    this.guide.addEventListener('pointerdown', (e) => {
      const t = this.step?.tool;
      if (!t || !this.tappable(t)) return;
      e.preventDefault();
      act(t);
    });
    this.park = new ParkPanel();
    this.top = h('div', { class: 'top' }, this.guide, this.navi.root, this.toast, this.stall);
    this.mini = new MiniMap(() => act('map'));

    const look = (dir: 'left' | 'right' | 'back', label: string, icon: string) => this.looker(h('button', { class: `look ${dir}`, type: 'button', tabindex: -1 }, svg(icon), h('span', {}, label)), dir);
    this.drawer = h('div', { class: 'drawer', hidden: true, role: 'group', 'aria-label': '装備' },
      btn('light', 'ライト'), btn('wiper', 'ワイパー'), btn('hazard', 'ハザード'), btn('horn', 'ホーン'), btn('belt', 'ベルト', 'シートベルト'), btn('engine', '始動', 'エンジンの始動と停止'), btn('parking', '駐車', 'パーキングブレーキ'), btn('view', '視点', '視点の切り替え'));
    const tools = btn('tools', '装備');
    tools.setAttribute('aria-expanded', 'false');
    tools.insertBefore(this.active, tools.lastChild);

    this.root = h('div', { class: 'hud' },
      ...Object.values(this.frames),
      this.top,
      this.park.root,
      this.mini.root,
      h('div', { class: 'low' },
        h('div', { class: 'dash' }, h('div', { class: 'speed' }, this.speed, h('span', {}, 'km/h')), this.sign),
        h('div', { class: 'tires' }, this.tires, h('span', {}, h('small', {}, 'ハンドル'), this.steerText)),
        h('div', { class: 'bars' }, h('div', { class: 'bar a' }, h('span', {}, 'アクセル'), h('div', {}, this.pedalA)), h('div', { class: 'bar b' }, h('span', {}, 'ブレーキ'), h('div', {}, this.pedalB))),
        shift,
        h('div', { class: 'blinkers' }, btn('blinkL', '左', '左ウインカー'), btn('blinkR', '右', '右ウインカー'))),
      h('div', { class: 'corner' }, look('left', '左を見る', ICON.lookL), look('right', '右を見る', ICON.lookR), tools, look('back', 'うしろ', ICON.lookB), btn('menu', '中断', '中断する')),
      this.drawer,
    );
  }

  /** 押しているあいだ、その方向を見るボタンにする */
  private looker(b: HTMLButtonElement, dir: Look) {
    b.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      b.setPointerCapture(e.pointerId);
      this.c.lookButton = dir;
    });
    for (const n of ['pointerup', 'pointercancel'] as const) b.addEventListener(n, () => (this.c.lookButton = 'none'));
    return b;
  }

  /** 案内の札を押して済ませられる手順か */
  private tappable(t: Step['tool']) {
    return t === 'belt' || t === 'engine' || t === 'parking' || t === 'light' || t === 'wiper' || t === 'D';
  }

  /** 短い知らせ。weak なら、ほかの知らせが出ているあいだは出さない */
  say(msg: string, seconds = 2.6, weak = false) {
    if (weak && this.toastT > 0 && this.toast.textContent !== msg) return;
    text(this.toast, msg);
    this.toast.classList.add('on');
    this.toastT = seconds;
  }

  /** 「装備」を開け閉めする */
  toggleTools(on = this.drawer.hidden === true) {
    this.drawer.hidden = !on;
    this.tool.tools!.setAttribute('aria-expanded', String(on));
  }

  setStep(s: Step | null, touch: boolean, looked = this.looked) {
    this.step = s;
    const key = s ? `${s.n}${s.text}${s.why}${touch}${s.tool === 'look' ? `${looked.left}${looked.right}` : ''}` : `${touch}`;
    if (key === this.guideKey) return;
    this.guideKey = key;
    this.touch = touch;
    this.looked = { ...looked };
    this.root.querySelectorAll('.hint').forEach((e) => e.classList.remove('hint'));
    document.querySelector('.pedal.hint')?.classList.remove('hint');
    this.captions(s?.tool === 'look');
    this.guide.classList.toggle('on', !!s);
    if (!s) return;
    const tap = this.tappable(s.tool);
    this.guide.classList.toggle('tap', tap);
    const keys = touch || s.tool === 'look' ? [] : s.key.split(' ').filter(Boolean);
    this.guide.replaceChildren(
      ...(s.of ? [h('div', { class: 'dots', role: 'img', 'aria-label': `手順 ${s.n}/${s.of}` }, ...Array.from({ length: s.of }, (_, i) => h('i', { class: i < s.n ? 'on' : null })))] : []),
      h('div', { class: 't' }, h('b', {}, s.text), ...keys.map((k) => h('kbd', {}, k))),
      ...(s.why ? [h('p', {}, s.why)] : []),
      ...(s.tool === 'look' && (!touch || this.frames.left.hidden) ? [h('div', { class: 'chips' }, ...(['left', 'right'] as const).map((k) => (looked[k] ? h('span', { class: 'ok' }, svg(ICON.check), SIDE[k]) : h('span', {}, SIDE[k], touch ? null : h('kbd', {}, LOOK_KEY[k])))))] : []),
    );
    if (s.tool === 'brake') document.querySelector('.pedal.brake')?.classList.add('hint');
    else if (s.tool === 'D') this.gears.D.classList.add('hint');
    else if (s.tool === 'blink') for (const k of ['blinkL', 'blinkR'] as const) this.tool[k]!.classList.add('hint');
    else if (s.tool === 'look') {
      for (const k of ['left', 'right'] as const) if (!looked[k]) {
        this.frames[k].classList.add('hint');
        this.root.querySelector(`.look.${k}`)!.classList.add('hint');
      }
    } else if (s.tool) this.tool[s.tool]?.classList.add('hint');
  }

  /** ミラーの下に出す言葉 */
  private captions(asking: boolean) {
    for (const k of ['left', 'right'] as const) {
      const done = asking && this.looked[k];
      this.frames[k].classList.toggle('done', done);
      this.caption[k].replaceChildren(...(done ? [svg(ICON.check), `${SIDE[k]}を確認しました`]
        : asking ? [`${SIDE[k]}を見る`, ...(this.touch ? [] : [h('kbd', {}, LOOK_KEY[k])])]
          : [this.touch ? `${SIDE[k]}を見る` : `${SIDE[k]}ミラー`]));
    }
    text(this.caption.back, this.touch ? 'うしろを見る' : 'バックモニター');
  }

  /** 次に曲がるところの案内 */
  setNav(g: Guidance | null, touch: boolean) {
    // タッチ操作では、前をふさがないよう、上の札とは別の所に置く
    const home = touch ? this.root : this.top;
    if (this.navi.root.parentElement !== home) {
      if (touch) home.append(this.navi.root);
      else this.guide.after(this.navi.root);
    }
    this.navi.set(g, touch);
    for (const [k, side] of [['blinkL', -1], ['blinkR', 1]] as const) this.tool[k]!.classList.toggle('want', !!g && g.blink === side);
  }

  /** 止まったときの、枠に対する位置。review: P に入れるとふりかえりが出る */
  setStall(r: StallResult | null, review = false) {
    this.stall.classList.toggle('on', !!r);
    if (!r) return;
    const cm = (v: number) => `${Math.round(v * 100)} cm`;
    const t = Math.abs(r.tilt);
    this.stall.replaceChildren(
      h('b', {}, r.inside ? '枠の中に止まっています' : '枠からはみ出しています'),
      h('span', {}, `左のすき間 ${cm(r.left)}`), h('span', {}, `右のすき間 ${cm(r.right)}`),
      h('span', {}, t < 0.5 ? '傾き ほぼなし' : `傾き ${r.tilt > 0 ? '左' : '右'}へ ${t.toFixed(1)}°`),
      ...(review && r.inside ? [h('em', {}, 'シフトをPに入れると、ふりかえりが出ます')] : []),
    );
  }

  /** バックで入れようとしている枠の、真上からの図と数字 */
  setPark(p: StallPose | null, s: Session) {
    this.root.classList.toggle('parking', !!p);
    this.park.set(p, s);
  }

  /** ミラーの枠を、描画した位置に合わせる */
  place(panels: { key: string; x: number; y: number; w: number; h: number }[]) {
    for (const [k, e] of Object.entries(this.frames)) {
      const p = panels.find((q) => q.key === k);
      e.hidden = !p;
      if (p) Object.assign(e.style, { left: `${p.x}px`, top: `${p.y}px`, width: `${p.w}px`, height: `${p.h}px` });
    }
    this.root.classList.toggle('nomirror', this.frames.left.hidden === true);
    const { left } = this.frames;
    this.root.classList.toggle('slim', left.hidden !== true && left.offsetHeight > left.offsetWidth);
    this.guideKey = '';
  }

  update(dt: number, s: Session, limit: number | null) {
    const { c } = this;
    const v = s.vehicle;
    const p = v.power;
    if (this.toastT > 0 && (this.toastT -= dt) <= 0) this.toast.classList.remove('on');
    text(this.speed, String(Math.round(Math.abs(v.kmh))));
    this.sign.hidden = !limit;
    if (limit && this.sign.textContent !== String(limit)) {
      this.sign.textContent = String(limit);
      this.sign.setAttribute('aria-label', `制限速度 ${limit} km/h`);
    }
    for (const g in this.gears) this.gears[g].classList.toggle('on', p.gear === g);
    this.pedalA.style.transform = `scaleX(${c.throttle.toFixed(2)})`;
    this.pedalB.style.transform = `scaleX(${c.brake.toFixed(2)})`;
    const deg = Math.round((v.steerAngle * 180) / Math.PI / 5) * 5;
    text(this.steerText, deg === 0 ? 'まっすぐ' : `${deg > 0 ? '左' : '右'}へ ${Math.abs(deg)}°`);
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
    text(this.tool.light!.children[1], LIGHTS[c.lights]);
    text(this.tool.wiper!.children[1], WIPER[c.wiper]);
    text(this.tool.engine!.children[1], p.engine === 'off' ? '始動' : '停止');
    // 閉じていても、使っている装備が分かるようにする
    const using = (['parking', 'light', 'wiper', 'hazard'] as const).filter((k) => ({ parking: v.input.parkingBrake, light: c.lights > 0, wiper: c.wiper > 0, hazard: c.hazard })[k]);
    if (this.active.dataset.k !== using.join()) {
      this.active.dataset.k = using.join();
      this.active.replaceChildren(...using.map((k) => {
        const i = svg(ICON[k]);
        i.classList.add(k);
        return i;
      }));
    }
  }
}

const ARROW: Record<Turn | 'on', string> = { left: ICON.goLeft, right: ICON.goRight, slightLeft: ICON.goSlightLeft, slightRight: ICON.goSlightRight, back: ICON.goBack, goal: ICON.goal, on: ICON.goStraight };

/** 案内標識の形をした、曲がるところの案内 */
class NaviCard {
  readonly root: HTMLElement;
  private icon = h('div', { class: 'go-icon' });
  private dist = h('b');
  private what = h('span', { class: 'what' });
  private note = h('div', { class: 'go-note', role: 'status' });
  private drawn = '';

  constructor() {
    this.root = h('div', { class: 'navi' }, h('div', { class: 'go-main' }, this.icon, h('div', {}, this.dist, this.what)), this.note);
  }

  set(g: Guidance | null, touch: boolean) {
    this.root.classList.toggle('on', !!g);
    if (!g) return;
    const { move } = g;
    const far = move.turn !== 'goal' && g.d > 950;
    const arrow = far || (move.turn === 'goal' && g.d > 200) || g.lost ? 'on' : move.turn;
    text(this.dist, g.lost ? (touch ? '道に戻る' : '道に戻ると案内します') : g.d < 15 && move.turn !== 'goal' ? 'ここを' : distance(g.d));
    const at = move.at || move.to;
    const where = touch ? (g.lost ? `${g.place.name}まで ${distance(g.d)}` : move.turn === 'goal' ? `目的地 ${g.place.name}` : `${turnWord(move.turn)} ${at}`)
      : g.lost ? `${g.place.name}まで、まっすぐ測って ${distance(g.d)}`
      : move.turn === 'goal' ? `先が目的地（${g.place.name}）`
        : `${g.d < 15 ? '' : '先を'}${turnWord(move.turn)}${move.at ? `（${move.at}）` : move.to ? `（${move.to}へ）` : ''}`;
    text(this.what, where);
    this.root.classList.toggle('lost', g.lost);
    const side = sideOf(move.turn);
    const key = `${arrow}${g.lane}${g.blink}${g.d < 300 ? g.then : ''}${touch}`;
    if (key === this.drawn) return;
    this.drawn = key;
    this.icon.replaceChildren(svg(ARROW[arrow]));
    const word = side < 0 ? '左' : '右';
    this.note.replaceChildren(...(g.blink ? [h('span', { class: 'do' }, touch ? `${word}ウインカー` : `${word}のウインカーを出す`, touch ? null : h('kbd', {}, side < 0 ? 'Q' : 'E'))]
      : g.lane ? [h('span', { class: 'do' }, `${g.lane < 0 ? '左' : '右'}の車線へ${touch ? '' : '移る'}`)]
        : g.then && g.d < 300 ? [h('span', {}, `${touch ? '' : 'そのあと、'}すぐに${turnWord(g.then)}`)] : []));
  }
}

/** 走りながら見る、小さい地図。押すと大きい地図を開く */
export class MiniMap {
  readonly root: HTMLButtonElement;
  chart: Chart | null = null;
  private canvas = h('canvas');
  private g = this.canvas.getContext('2d')!;
  private town = h('small');
  private road = h('span');
  private foot = h('span', { class: 'mini-foot' }, this.town, this.road);
  private size = [0, 0, 1];
  private k = 1;

  constructor(open: () => void) {
    this.root = h('button', { class: 'mini', type: 'button', tabindex: -1, 'aria-label': '地図を開く', hidden: true }, this.canvas, h('span', { class: 'mini-icon' }, svg(ICON.map), h('span', {}, '地図')), h('kbd', {}, 'N'), this.foot);
    this.root.addEventListener('pointerdown', (e) => e.preventDefault());
    this.root.addEventListener('click', open);
  }

  /** small なら、地図は描かずにボタンだけにする */
  show(on: boolean, small: boolean) {
    this.root.hidden = !on;
    this.root.classList.toggle('only-icon', small);
  }

  /** 描く直前に、見えている大きさへ合わせる。隠れているあいだに変わっても、次に描くときに直る */
  private measure() {
    const [w, hh] = [this.canvas.clientWidth, this.canvas.clientHeight];
    const r = Math.min(2, devicePixelRatio || 1);
    if (!w || !hh || (this.size[0] === w && this.size[1] === hh && this.size[2] === r)) return;
    this.size = [w, hh, r];
    this.canvas.width = Math.round(w * r);
    this.canvas.height = Math.round(hh * r);
  }

  /** 進む向きを上にした見え方。速いほど、曲がるところから遠いほど、広く見せる */
  static view(w: number, hh: number, me: { x: number; z: number; yaw: number }, k: number, dark: boolean): View {
    return { w, h: hh, x: me.x, z: me.z, ax: 0.5, ay: (Math.max(hh * 0.5, hh - 28) * 0.8) / hh, k, up: me.yaw, dark };
  }

  draw(m: Marks, kmh: number, g: Guidance | null, road: string, dark: boolean, town = '') {
    this.measure();
    const want = g && !g.lost && g.d < 130 ? 1.25 : 1.1 - Math.min(0.65, Math.abs(kmh) / 90);
    this.k += (want - this.k) * 0.12;
    text(this.town, town);
    text(this.road, g && !g.lost ? `${this.size[0] < 135 ? '' : 'あと '}${distance(g.left)}　${minutes(g.time)}` : road);
    const [w, hh, r] = this.size;
    if (!this.chart || !w || !hh || !m.me) return;
    this.g.setTransform(r, 0, 0, r, 0, 0);
    this.chart.draw(this.g, MiniMap.view(w, hh, m.me, this.k * Math.min(1, w / 200), dark), m);
  }

  /** 車内の画面にも、同じ地図を出す */
  copy(g: CanvasRenderingContext2D, w: number, hh: number, m: Marks) {
    if (!this.chart || !m.me) return;
    g.setTransform(1, 0, 0, 1, 0, 0);
    this.chart.draw(g, MiniMap.view(w, hh, m.me, this.k * 1.5, true), m);
  }
}

/** 1m を何 px で描くか */
const PX = 24;
const CX = 118;
const CY = 176;

/** 真上からの図。枠を固定して、車のほうを動かす */
class ParkPanel {
  readonly root: HTMLElement;
  private fig: SVGSVGElement;
  private num: Record<'remain' | 'tilt' | 'left' | 'right', HTMLElement> = { remain: h('dd'), tilt: h('dd'), left: h('dd'), right: h('dd') };
  private drawn = '';

  constructor() {
    this.fig = svg('<path class="lot"/><g class="me"><path class="way"/><rect class="body"/><path class="glass"/></g>', '0 0 236 262');
    const row = (label: string, k: 'remain' | 'tilt' | 'left' | 'right') => h('div', {}, h('dt', {}, label, k === 'left' || k === 'right' ? h('span', {}, 'のすき間') : null), this.num[k]);
    this.root = h('div', { class: 'park' }, this.fig, h('dl', {}, row('枠の奥まで', 'remain'), row('傾き', 'tilt'), row('左', 'left'), row('右', 'right')));
  }

  set(p: StallPose | null, s: Session) {
    if (!p) return;
    const v = s.vehicle;
    const { spec } = v;
    const f = (n: number) => n.toFixed(1);
    const [stall, me] = Array.from(this.fig.children);
    const [way, body, glass] = Array.from(me.children);
    const id = `${spec.id}${p.stall.x},${p.stall.z}`;
    if (this.drawn !== id) {
      this.drawn = id;
      const w = (p.stall.width / 2) * PX;
      const l = (p.stall.length / 2) * PX;
      stall.setAttribute('d', `M${f(CX - w)} ${f(CY - l)}V${f(CY + l)}H${f(CX + w)}V${f(CY - l)}`);
      const W = spec.width * PX;
      const L = spec.length * PX;
      for (const [k, n] of Object.entries({ x: -W / 2, y: -L / 2, width: W, height: L, rx: 0.4 * PX })) body.setAttribute(k, f(n));
      glass.setAttribute('d', `M${f(-W * 0.4)} ${f(-L * 0.2)}Q0 ${f(-L * 0.3)} ${f(W * 0.4)} ${f(-L * 0.2)}L${f(W * 0.34)} ${f(-L * 0.06)}H${f(-W * 0.34)}Z`);
    }
    me.setAttribute('transform', `translate(${f(CX + p.off * PX)} ${f(CY - p.along * PX)}) rotate(${f(-p.tilt)})`);
    // このままのハンドルで下がったときに、うしろの角が通る線
    const road = v.steerAngle / v.limits.ratio;
    const axle = spec.wheelbase + spec.frontOverhang - spec.length / 2;
    const back = spec.length / 2 - axle;
    const side = (d: number) => {
      let [x, y, a, out] = [0, axle, 0, ''];
      for (let i = 0; i <= 12; i++) {
        const X = x + Math.cos(a) * d * (spec.width / 2) + Math.sin(a) * back;
        const Y = y - Math.sin(a) * d * (spec.width / 2) + Math.cos(a) * back;
        out += `${i ? 'L' : 'M'}${f(X * PX)} ${f(Y * PX)}`;
        x += Math.sin(a) * 0.3;
        y += Math.cos(a) * 0.3;
        a -= (Math.tan(road) / spec.wheelbase) * 0.3;
      }
      return out;
    };
    way.setAttribute('d', side(-1) + side(1));

    const t = Math.round(Math.abs(p.tilt));
    text(this.num.remain, `${Math.max(0, p.remain).toFixed(1)} m`);
    text(this.num.tilt, t ? `${p.tilt > 0 ? '左' : '右'}へ ${t}°` : 'なし');
    this.num.tilt.classList.toggle('warn', t >= 3);
    for (const k of ['left', 'right'] as const) {
      // 車のうしろが枠にかかるまでは、すき間とは言えないので出さない
      const c = p.remain < p.stall.length ? Math.round(p[k] * 100) : null;
      text(this.num[k], c === null ? '−' : c >= 0 ? `${c} cm` : 'はみ出し');
      this.num[k].classList.toggle('warn', c !== null && c < 15);
    }
  }
}

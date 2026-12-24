import { CARS, type CarSpec } from '../physics/specs';
import type { Settings } from '../settings';
import type { Spawn } from '../world/types';
import { h, svg } from './dom';

export const PLACES = [
  { id: 'school', name: '教習所コース', note: 'S字、クランク、坂道、縦列駐車、方向変換、踏切' },
  { id: 'parking', name: '駐車場', note: '前向き、うしろ向き、縦列、斜めの枠に止める' },
  { id: 'city', name: '市街地', note: '信号と一時停止、片側2車線の大通り、住宅街' },
  { id: 'suburb', name: '郊外と高速道路', note: '曲がりくねった道と、合流のある高速道路' },
];

/** 何を変えたか。place と car は読み込み直しが必要 */
export type Change = 'place' | 'car' | 'spawn' | 'mood' | 'quality' | 'traffic' | 'mirror' | 'light';

export interface MenuHost {
  change(kind: Change): void;
  start(): void;
  restart(): void;
  fullscreen(): void;
}

/** 車を横から見た輪郭。実際の寸法から描くので、大きさを見比べられる */
function silhouette(c: CarSpec) {
  const b = c.body;
  const k = 10;
  const H = 25;
  const y = (v: number) => (H - v * k).toFixed(1);
  const x = (v: number) => (v * k).toFixed(1);
  const low = c.clearance + 0.05;
  const body = `M0.3 ${y(low)}V${y(b.noseH)}L${x(b.cowlS)} ${y(b.cowlH)}L${x(b.roofFrontS)} ${y(c.height)}H${x(b.roofRearS)}L${x(b.rearBaseS)} ${y(b.rearBaseH)}L${x(c.length - 0.03)} ${y(b.tailH)}V${y(low)}Z`;
  const glass = `M${x(b.cowlS + 0.16)} ${y(b.cowlH + 0.02)}L${x(b.roofFrontS + 0.08)} ${y(c.height - 0.12)}H${x(b.roofRearS - 0.06)}L${x(b.rearBaseS - 0.18)} ${y(b.rearBaseH + 0.03)}Z`;
  const wheel = (s: number) => `<circle cx="${x(s)}" cy="${y(c.tireRadius)}" r="${x(c.tireRadius)}" fill="#0d0f10" stroke="none"/><circle cx="${x(s)}" cy="${y(c.tireRadius)}" r="${x(c.tireRadius * 0.5)}" fill="#a9b0b5" stroke="none"/>`;
  const s = svg(`<path d="${body}" fill="currentColor" stroke="none"/><path d="${glass}" fill="#15181b" stroke="none"/>${wheel(c.frontOverhang)}${wheel(c.frontOverhang + c.wheelbase)}`, `0 0 52 ${H}`);
  s.classList.add('sil');
  return s;
}

export class Menu {
  readonly root: HTMLElement;
  private startBtn = h('button', { class: 'go', type: 'button' });
  private again = h('button', { class: 'sub', type: 'button' }, '出発位置からやり直す');
  private spawn = h('select', { id: 'spawn' });
  private carInfo = h('p', { class: 'info' });
  private colors = h('div', { class: 'colors', role: 'radiogroup', 'aria-label': '車の色' });
  private help = h('div', { class: 'help' });

  constructor(private s: Settings, private host: MenuHost, touch: boolean) {
    this.startBtn.addEventListener('click', () => host.start());
    this.again.addEventListener('click', () => host.restart());
    this.spawn.addEventListener('change', () => {
      s.spawn = +this.spawn.value;
      host.change('spawn');
    });
    const full = h('button', { class: 'sub', type: 'button', onclick: () => host.fullscreen() }, '全画面にする');

    this.root = h('div', { class: 'menu' },
      h('div', { class: 'scroll' },
        h('h1', {}, '運転練習シミュレーター'),
        this.section('場所', this.cards('place', PLACES.map((p) => ({ value: p.id, body: [h('b', {}, p.name), h('span', {}, p.note)] })), (v) => {
          s.place = v;
          s.spawn = 0;
          host.change('place');
        }, 'places'), h('label', { class: 'row', for: 'spawn' }, h('span', {}, '出発位置'), this.spawn)),
        this.section('車', this.cards('car', CARS.map((c) => ({ value: c.id, body: [silhouette(c), h('b', {}, c.name)] })), (v) => {
          s.car = v;
          s.color = 0;
          this.syncCar();
          host.change('car');
        }, 'cars'), this.carInfo, h('div', { class: 'row' }, h('span', {}, '色'), this.colors)),
        this.section('時間と天気',
          this.seg('time', '時間帯', [['day', '昼'], ['evening', '夕方'], ['night', '夜']], 'mood'),
          this.seg('weather', '天気', [['clear', '晴れ'], ['rain', '雨']], 'mood'),
          this.toggle('traffic', '他の車を走らせる', 'traffic')),
        this.section('はじめ方',
          this.toggle('guide', '発進までの手順を案内する', 'light'),
          this.toggle('ready', 'エンジンをかけた状態ではじめる', 'light')),
        h('details', { class: 'sec' }, h('summary', {}, '設定'),
          this.seg('quality', '画質', [['auto', '自動'], ['low', '軽い'], ['mid', '標準'], ['high', 'きれい']], 'quality'),
          this.range('volume', '音量', 0, 1, 0.05, (v) => `${Math.round(v * 100)}%`),
          this.range('fov', '視野の広さ', 46, 74, 2, (v) => `${v}°`),
          this.range('keyPedal', 'キーでペダルを踏む深さ', 0.25, 0.8, 0.05, (v) => `${Math.round(v * 100)}%`),
          h('p', { class: 'note' }, 'Shiftを押しながらだと、いっぱいまで踏み込みます。'),
          this.toggle('sideMirrors', 'ドアミラーを画面の上に出す', 'light'),
          this.mirrorRow(),
          this.toggle('autoCenter', '停車中もハンドルを中央に戻す', 'light'),
          h('p', { class: 'note' }, '実際の車は、止まっているとハンドルが戻りません。'),
          this.toggle('aids', '横滑り防止などの安全装置を使う', 'light')),
        h('details', { class: 'sec' }, h('summary', {}, '操作のしかた'), this.help),
      ),
      h('div', { class: 'foot' }, this.startBtn, h('div', { class: 'subs' }, this.again, touch && document.fullscreenEnabled ? full : null)),
    );
    this.setTouch(touch);
    this.syncCar();
  }

  private section(title: string, ...kids: Node[]) {
    return h('section', { class: 'sec' }, h('h2', {}, title), ...kids);
  }

  private cards(name: string, items: { value: string; body: Node[] }[], pick: (v: string) => void, cls: string) {
    const cur = (this.s as unknown as Record<string, string>)[name];
    return h('div', { class: `cards ${cls}`, role: 'radiogroup' }, ...items.map((i) => h('label', {}, h('input', { type: 'radio', name, value: i.value, checked: i.value === cur, onchange: () => pick(i.value) }), h('div', {}, ...i.body))));
  }

  private seg(key: keyof Settings, label: string, opts: [string, string][], kind: Change) {
    const s = this.s as unknown as Record<string, unknown>;
    return h('fieldset', { class: 'row' }, h('legend', {}, label), h('div', { class: 'seg' }, ...opts.map(([v, t]) => h('label', {}, h('input', {
      type: 'radio', name: key, value: v, checked: s[key] === v, onchange: () => { s[key] = v; this.host.change(kind); },
    }), h('span', {}, t)))));
  }

  private toggle(key: keyof Settings, label: string, kind: Change) {
    const s = this.s as unknown as Record<string, unknown>;
    const i = h('input', { type: 'checkbox', checked: !!s[key] });
    i.addEventListener('change', () => { s[key] = i.checked; this.host.change(kind); });
    return h('label', { class: 'row sw' }, h('span', {}, label), i);
  }

  private range(key: keyof Settings, label: string, min: number, max: number, step: number, fmt: (v: number) => string) {
    const s = this.s as unknown as Record<string, number>;
    const out = h('output', {}, fmt(s[key]));
    const i = h('input', { type: 'range', min, max, step, value: s[key] });
    i.addEventListener('input', () => { s[key] = +i.value; out.textContent = fmt(s[key]); this.host.change('light'); });
    return h('label', { class: 'row' }, h('span', {}, label), i, out);
  }

  private mirrorRow() {
    const m = this.s.mirror;
    const sel = h('select', { 'aria-label': '調整するミラー' }, h('option', { value: 'left' }, '左ミラー'), h('option', { value: 'right' }, '右ミラー'), h('option', { value: 'room' }, 'ルームミラー'));
    const move = (y: number, p: number) => {
      const a = m[sel.value as 'left'];
      a[0] = Math.max(-0.4, Math.min(0.4, a[0] + y));
      a[1] = Math.max(-0.3, Math.min(0.3, a[1] + p));
      this.host.change('mirror');
    };
    const b = (label: string, icon: string, y: number, p: number) => h('button', { type: 'button', 'aria-label': `ミラーを${label}へ向ける`, onclick: () => move(y, p) }, svg(icon));
    // 後ろ向きのカメラなので、映る範囲を左へ動かすには yaw を右回りに変える
    return h('div', { class: 'row mir' }, h('span', {}, 'ミラーの向き'), sel, h('div', { class: 'pad' },
      b('左', '<path d="m14 6-6 6 6 6"/>', -0.02, 0), b('右', '<path d="m10 6 6 6-6 6"/>', 0.02, 0), b('上', '<path d="m6 14 6-6 6 6"/>', 0, 0.02), b('下', '<path d="m6 10 6 6 6-6"/>', 0, -0.02),
      h('button', { type: 'button', class: 'txt', onclick: () => { m[sel.value as 'left'] = [0, 0]; this.host.change('mirror'); } }, '戻す')));
  }

  private syncCar() {
    const c = CARS.find((x) => x.id === this.s.car) ?? CARS[0];
    const drive = { FF: '前輪駆動', FR: '後輪駆動', '4WD': '4輪駆動' }[c.drive];
    this.carInfo.replaceChildren(h('span', {}, c.note), h('br'), `全長 ${c.length.toFixed(2)} m　全幅 ${c.width.toFixed(2)} m　最小回転半径 ${c.minTurnRadius.toFixed(1)} m　${drive}`);
    this.colors.replaceChildren(...c.colors.map((v, i) => h('label', {}, h('input', { type: 'radio', name: 'color', checked: i === this.s.color, 'aria-label': `色${i + 1}`, onchange: () => { this.s.color = i; this.host.change('car'); } }), h('span', { style: `background:#${v.toString(16).padStart(6, '0')}` }))));
  }

  setSpawns(list: Spawn[]) {
    this.spawn.replaceChildren(...list.map((p, i) => h('option', { value: i, selected: i === this.s.spawn }, p.name)));
  }

  /** paused: 運転の途中で開いた */
  show(on: boolean, paused: boolean) {
    this.root.hidden = !on;
    this.startBtn.textContent = paused ? '運転にもどる' : '運転をはじめる';
    this.again.hidden = !paused;
    if (on && paused) this.startBtn.focus({ preventScroll: true });
  }

  setTouch(touch: boolean) {
    const row = (k: string, t: string) => h('div', {}, h('dt', {}, ...k.split(' ').map((x) => h('kbd', {}, x))), h('dd', {}, t));
    const line = (k: string, t: string) => h('div', {}, h('dt', { class: 'w' }, k), h('dd', {}, t));
    this.help.replaceChildren(touch
      ? h('dl', {},
        line('ハンドル', '指で円を描くように回します。何回転でも回せて、別の指で持ち替えもできます。'),
        line('ペダル', '上のほうを押すほど深く踏み込みます。押したまま指を上下に動かすと、踏み具合を変えられます。'),
        line('シフト', 'ブレーキを踏みながら P・R・N・D を押します。'),
        line('左右を見る', '押しているあいだ、そちらを見ます。景色を指でなぞって見回すこともできます。'))
      : h('dl', {},
        row('W ↑', 'アクセル'), row('S ↓', 'ブレーキ'), row('A D ← →', 'ハンドル'), row('Shift', '一緒に押すと、深く踏む・速く回す'),
        row('1 2 3 4', 'シフト P・R・N・D'), row('Space', 'パーキングブレーキ'), row('B', 'シートベルト'), row('I', 'エンジンの始動と停止'),
        row('Q E', '左・右ウインカー'), row('H', 'ハザード'), row('L K', 'ライト、ハイビーム'), row('O', 'ワイパー'), row('G', 'ホーン'),
        row('Z C X', '左・右・うしろを見る'), row('V', '視点の切り替え'), row('M', 'ドアミラーの表示'), row('Backspace', '出発位置に戻る'), row('Esc', 'メニュー')),
      h('p', { class: 'note' }, touch ? '横向きに持つと、景色が広く見えます。' : 'マウスで景色をドラッグすると、見回せます。'));
  }
}

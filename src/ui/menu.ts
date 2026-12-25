import { LESSONS, lessonAt, PLACES, SIGNS } from '../lessons';
import { CARS, type CarSpec } from '../physics/specs';
import type { Settings } from '../settings';
import { h, ICON, sign, svg, text } from './dom';
import { Form, type Change } from './form';

export interface MenuHost {
  change(kind: Change): void;
  start(): void;
  fullscreen(): void;
  /** 走る前に、地図で目的地をえらぶ */
  map(): void;
  /** 運転の途中で開いた設定を閉じる */
  closeSettings(): void;
  /** できたことのある練習か */
  done(place: string, spot: string): boolean;
}

type Page = 'pick' | 'car' | 'mood' | 'settings';
const TITLE: Record<Page, string> = { pick: '', car: '車をえらぶ', mood: '時間と天気', settings: '設定' };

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
  const wheel = (s: number) => `<circle cx="${x(s)}" cy="${y(c.tireRadius)}" r="${x(c.tireRadius)}" class="tire" stroke="none"/><circle cx="${x(s)}" cy="${y(c.tireRadius)}" r="${x(c.tireRadius * 0.5)}" class="hub" stroke="none"/>`;
  const s = svg(`<path d="${body}" fill="currentColor" stroke="none"/><path d="${glass}" class="glass" stroke="none"/>${wheel(c.frontOverhang)}${wheel(c.frontOverhang + c.wheelbase)}`, `0 0 52 ${H}`);
  s.classList.add('sil');
  return s;
}

/** 実在の街の、もとにした地図 */
const CREDITS: Record<string, string | undefined> = {
  ginza: '地図：国土交通省 PLATEAU を加工、© OpenStreetMap contributors',
  route: '走りながら街を読み込むので、通信が必要です。地図：国土地理院の地理院タイルを加工、© OpenStreetMap contributors、国土交通省 PLATEAU（CC BY 4.0）、店や施設の名前は Overture Maps Foundation も使用',
};

/** スタート画面。練習をえらび、車や天気を決めて走り出す */
export class Menu {
  readonly root: HTMLElement;
  /** 3D の景色を隠す部分。景色の中心を決めるために使う */
  readonly side: HTMLElement;
  readonly board: HTMLElement;
  private form: Form;
  private page: Page = 'pick';
  private midway = false;
  private tabs: HTMLButtonElement[];
  private lessons = h('div', { class: 'lessons', role: 'group', 'aria-label': '練習' });
  private name = h('h2');
  private tips = h('ol');
  private goal = h('button', { class: 'togo', type: 'button', hidden: true }, svg(ICON.map), h('span'), svg(ICON.next));
  private warn = h('p', { class: 'warn', role: 'status', hidden: true });
  private pick: HTMLElement;
  private sheet: HTMLElement;
  private sheetTitle = h('h1', { tabindex: -1 });
  private bodies: Record<Exclude<Page, 'pick'>, HTMLElement>;
  private conds: Record<'car' | 'mood' | 'traffic', { b: HTMLButtonElement; v: HTMLElement; i: HTMLElement }>;
  private go = h('button', { class: 'go', type: 'button' }, '運転をはじめる');
  private carInfo = h('p', { class: 'info' });
  private colors = h('div', { class: 'colors', role: 'radiogroup', 'aria-label': '車の色' });
  private help = h('div', { class: 'help' });
  private from: HTMLElement | null = null;

  constructor(private s: Settings, private host: MenuHost, touch: boolean) {
    const f = (this.form = new Form(s, (k) => { host.change(k); this.sync(); }));
    this.go.addEventListener('click', () => host.start());
    this.goal.addEventListener('click', () => host.map());

    this.tabs = PLACES.map((p) => h('button', { type: 'button', onclick: () => {
      if (s.place === p.id) return;
      s.place = p.id;
      s.spawn = 0;
      this.warn.hidden = true;
      this.sync();
      this.lessons.scrollTop = 0;
      host.change('place');
    } }, p.name));
    this.pick = h('div', { class: 'pick' },
      h('p', { class: 'app' }, '運転練習シミュレーター'),
      h('h1', {}, '今日はどれを練習しますか'),
      h('div', { class: 'tabs', role: 'group', 'aria-label': '場所' }, ...this.tabs),
      this.lessons);

    const cars = CARS.map((c) => h('input', { type: 'radio', name: 'car', value: c.id, checked: c.id === s.car, onchange: () => {
      s.car = c.id;
      s.color = 0;
      this.sync();
      host.change('car');
    } }));
    this.bodies = {
      car: h('div', {}, h('div', { class: 'cars', role: 'radiogroup', 'aria-label': '車' }, ...CARS.map((c, i) => h('label', {}, cars[i], h('div', {}, silhouette(c), h('b', {}, c.name))))), this.carInfo, h('div', { class: 'row' }, h('span', {}, '色'), this.colors)),
      mood: h('div', {},
        f.seg('time', '時間帯', [['day', '昼'], ['evening', '夕方'], ['night', '夜']], 'mood'),
        f.seg('weather', '天気', [['clear', '晴れ'], ['rain', '雨']], 'mood'),
        h('p', { class: 'note' }, '夜はライト、雨の日はワイパーを使います。雨の日は路面が滑りやすくなります。')),
      settings: h('div', {},
        f.toggle('guide', '手順の案内', 'light'),
        f.toggle('ready', 'エンジンをかけた状態ではじめる', 'light'),
        f.toggle('traffic', '他の車を走らせる', 'traffic'),
        f.toggle('miniMap', '走りながら小さい地図を出す', 'light'),
        f.toggle('voice', 'ナビの案内を読み上げる', 'light'),
        f.range('volume', '音量', 0, 1, 0.05, (v) => `${Math.round(v * 100)}%`),
        f.range('fov', '視野の広さ', 46, 74, 2, (v) => `${v}°`),
        f.seg('quality', '画質', [['auto', '自動'], ['low', '軽い'], ['mid', '標準'], ['high', 'きれい']], 'quality'),
        f.toggle('sideMirrors', 'ドアミラーを画面に出す', 'light'),
        this.mirrorRow(),
        h('details', {}, h('summary', {}, '運転の細かい設定'),
          f.range('keyPedal', 'キーでペダルを踏む深さ', 0.25, 0.8, 0.05, (v) => `${Math.round(v * 100)}%`),
          h('p', { class: 'note' }, 'Shiftを押しながらだと、いっぱいまで踏み込みます。'),
          f.toggle('autoCenter', '停車中もハンドルを中央に戻す', 'light'),
          h('p', { class: 'note' }, '実際の車は、止まっているとハンドルが戻りません。'),
          f.toggle('aids', '横滑り防止などの安全装置を使う', 'light')),
        h('details', {}, h('summary', {}, '操作のしかた'), this.help)),
    };
    this.sheet = h('div', { class: 'sheet', hidden: true },
      h('div', { class: 'head' }, h('button', { class: 'ret', type: 'button', 'aria-label': 'もどる', onclick: () => this.back() }, svg(ICON.prev)), this.sheetTitle),
      h('div', { class: 'scroll' }, ...Object.values(this.bodies)));

    const cond = (label: string, icon: string, act: () => void) => {
      const v = h('b');
      const i = h('span', { class: 'ic' }, svg(icon));
      return { v, i, b: h('button', { type: 'button', onclick: act }, i, h('span', {}, h('small', {}, label), v)) };
    };
    this.conds = {
      car: cond('車', ICON.road, () => this.open('car')),
      mood: cond('時間・天気', ICON.sun, () => this.open('mood')),
      traffic: cond('他の車', ICON.road, () => { s.traffic = !s.traffic; host.change('traffic'); this.sync(); }),
    };
    const more = cond('そのほか', ICON.tune, () => this.open('settings'));
    more.v.textContent = '設定';
    const full = touch && document.fullscreenEnabled ? h('button', { class: 'full', type: 'button', 'aria-label': '全画面にする', onclick: () => host.fullscreen() }, svg(ICON.full)) : null;

    this.side = h('div', { class: 'side' }, this.pick, this.sheet);
    this.board = h('div', { class: 'board' }, h('div', {}, this.name, this.tips, this.goal, this.warn));
    this.root = h('div', { class: 'start' }, this.board, this.side,
      h('div', { class: 'base' }, h('div', { class: 'conds' }, this.conds.car.b, this.conds.mood.b, this.conds.traffic.b, more.b), h('div', { class: 'gos' }, this.go, full)));
    this.setTouch(touch);
    this.sync();
  }

  /** 設定の値を、画面の表示に合わせる */
  sync() {
    const { s } = this;
    this.form.refresh();
    PLACES.forEach((p, i) => this.tabs[i].setAttribute('aria-pressed', String(p.id === s.place)));
    const now = lessonAt(s.place, s.spawn);
    text(this.name, now.name);
    this.tips.replaceChildren(...now.tips.map((t) => h('li', {}, t)));
    const had = this.lessons.contains(document.activeElement);
    this.lessons.replaceChildren(...LESSONS[s.place].map((l, i) => {
      const done = this.host.done(s.place, l.spot);
      const b = h('button', { type: 'button', 'aria-pressed': String(l === now), onclick: () => {
        if (s.spawn === i) return;
        s.spawn = i;
        this.sync();
        this.host.change('spawn');
      } }, sign(SIGNS[l.icon]), h('span', {}, l.name), done ? h('em', {}, svg(ICON.check), 'できた') : null);
      if (had && l === now) queueMicrotask(() => b.focus({ preventScroll: true }));
      return b;
    }));
    const from = CREDITS[s.place];
    if (from) this.lessons.append(h('p', { class: 'credit' }, from));

    const c = CARS.find((x) => x.id === s.car) ?? CARS[0];
    const drive = { FF: '前輪駆動', FR: '後輪駆動', '4WD': '4輪駆動' }[c.drive];
    this.carInfo.replaceChildren(h('span', {}, c.note), h('br'), `全長 ${c.length.toFixed(2)} m　全幅 ${c.width.toFixed(2)} m　最小回転半径 ${c.minTurnRadius.toFixed(1)} m　${drive}`);
    this.colors.replaceChildren(...c.colors.map((v, i) => h('label', {}, h('input', { type: 'radio', name: 'color', checked: i === s.color, 'aria-label': `色${i + 1}`, onchange: () => { s.color = i; this.host.change('car'); } }), h('span', { style: `background:#${v.toString(16).padStart(6, '0')}` }))));
    const time = { day: '昼', evening: '夕方', night: '夜' }[s.time];
    text(this.conds.car.v, c.name);
    this.conds.car.i.replaceChildren(silhouette(c));
    text(this.conds.mood.v, `${time}・${s.weather === 'rain' ? '雨' : '晴れ'}`);
    this.conds.mood.i.replaceChildren(svg(s.weather === 'rain' ? ICON.rain : s.time === 'night' ? ICON.moon : ICON.sun));
    text(this.conds.traffic.v, s.traffic ? '走らせる' : 'なし');
    this.conds.traffic.b.setAttribute('aria-pressed', String(s.traffic));
  }

  /** 地図のある場所で、目的地をえらぶボタンを出す */
  setGoal(on: boolean, name = '') {
    this.goal.hidden = !on;
    text(this.goal.children[1], name ? `目的地：${name}` : '地図で目的地をえらぶ');
    this.goal.classList.toggle('set', !!name);
  }

  /** 場所をえらび直すまで、お知らせを出しておく */
  notice(message: string) {
    this.sync();
    text(this.warn, message);
    this.warn.hidden = false;
  }

  private open(p: Page) {
    if (this.page === 'pick') this.from = document.activeElement as HTMLElement | null;
    this.page = p;
    this.pick.hidden = p !== 'pick';
    this.sheet.hidden = p === 'pick';
    if (p === 'pick') return;
    text(this.sheetTitle, TITLE[p]);
    for (const [k, b] of Object.entries(this.bodies)) b.hidden = k !== p;
    this.sheet.querySelector('.scroll')!.scrollTop = 0;
    this.sheetTitle.focus({ preventScroll: true });
  }

  /** 開いている設定を閉じる。閉じるものがなければ false */
  back(): boolean {
    if (this.root.hidden || this.page === 'pick') return false;
    this.open('pick');
    if (this.midway) this.host.closeSettings();
    else this.from?.focus({ preventScroll: true });
    return true;
  }

  show(on: boolean) {
    this.root.hidden = !on;
    this.midway = false;
    this.root.classList.remove('only');
    this.open('pick');
    if (on) this.sync();
  }

  /** 運転の途中で、設定だけを開く */
  settings() {
    this.root.hidden = false;
    this.root.classList.add('only');
    this.midway = true;
    this.sync();
    this.open('settings');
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

  setTouch(touch: boolean) {
    const row = (k: string, t: string) => h('div', {}, h('dt', {}, ...k.split(' ').map((x) => h('kbd', {}, x))), h('dd', {}, t));
    const line = (k: string, t: string) => h('div', {}, h('dt', { class: 'w' }, k), h('dd', {}, t));
    this.help.replaceChildren(touch
      ? h('dl', {},
        line('ハンドル', '指で円を描くように回します。何回転でも回せて、別の指で持ち替えもできます。'),
        line('ペダル', '上のほうを押すほど深く踏み込みます。押したまま指を上下に動かすと、踏み具合を変えられます。'),
        line('シフト', 'ブレーキを踏みながら P・R・N・D を押します。'),
        line('左右の確認', '画面の上のミラーを押しているあいだ、そちらを見ます。景色を指でなぞって見回すこともできます。'),
        line('地図', '小さい地図を押すと、大きい地図が開きます。行き先をえらぶと、曲がるところを案内します。'),
        line('装備', 'ライトやワイパー、パーキングブレーキは「装備」にまとまっています。'))
      : h('dl', {},
        row('W ↑', 'アクセル'), row('S ↓', 'ブレーキ'), row('A D ← →', 'ハンドル'), row('Shift', '一緒に押すと、深く踏む・速く回す'),
        row('1 2 3 4', 'シフト P・R・N・D'), row('Space', 'パーキングブレーキ'), row('B', 'シートベルト'), row('I', 'エンジンの始動と停止'),
        row('Q E', '左・右ウインカー'), row('Z C X', '左・右・うしろを見る'), row('Tab', '装備を開く'), row('H', 'ハザード'), row('L K', 'ライト、ハイビーム'), row('O', 'ワイパー'), row('G', 'ホーン'),
        row('V', '視点の切り替え'), row('M', 'ドアミラーの表示'), row('N', '地図（銀座、足立〜野田、市街地）'), row('Backspace', '出発位置に戻る'), row('Esc', '中断する')),
      h('p', { class: 'note' }, touch ? '横向きに持つと、景色が広く見えます。' : 'マウスで景色をドラッグすると、見回せます。'));
  }
}

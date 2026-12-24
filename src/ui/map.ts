import { distance, minutes, type Navigator } from '../nav/navigator';
import { pinAt, type Place } from '../nav/town';
import { Chart, type View } from './chart';
import { h, ICON, svg, text } from './dom';

type Plan = ReturnType<Navigator['preview']>;

export interface MapHost {
  close(): void;
  /** この目的地で案内を始める */
  begin(p: Plan): void;
  stop(): void;
}

/** 画面いっぱいの地図。目的地をえらぶ */
export class MapScreen {
  readonly root: HTMLElement;
  private canvas = h('canvas', { role: 'img', 'aria-label': '街の地図' });
  private g = this.canvas.getContext('2d')!;
  private side: HTMLElement;
  private card = h('div', { class: 'dest', role: 'status' });
  private list = h('div', { class: 'spots' });
  private credit = h('p', { class: 'mcredit' });
  private ret: HTMLButtonElement;
  private nav: Navigator | null = null;
  private chart: Chart | null = null;
  private me = { x: 0, z: 0, yaw: 0 };
  private driving = false;
  private plan: Plan | null = null;
  private v: View = { w: 1, h: 1, x: 0, z: 0, ax: 0.5, ay: 0.5, k: 1, up: 0, dark: false };
  private least = 0.02;
  private drawing = false;
  private touches = new Map<number, [number, number]>();
  private moved = 0;

  constructor(private host: MapHost) {
    this.ret = h('button', { class: 'ret', type: 'button', 'aria-label': '地図を閉じる', onclick: () => host.close() }, svg(ICON.prev));
    this.side = h('div', { class: 'mside' }, h('div', { class: 'head' }, this.ret, h('h1', {}, '地図')), h('div', { class: 'mscroll' }, this.card, this.list));
    const ctl = (label: string, icon: string, f: () => void) => h('button', { type: 'button', 'aria-label': label, title: label, onclick: f }, svg(icon));
    this.root = h('div', { class: 'mapview', role: 'dialog', 'aria-label': '地図', hidden: true }, this.canvas, this.side,
      h('div', { class: 'mctl' },
        ctl('大きくする', '<path d="M12 5v14M5 12h14" stroke-width="2.6"/>', () => this.zoom(1.6)),
        ctl('小さくする', '<path d="M5 12h14" stroke-width="2.6"/>', () => this.zoom(1 / 1.6)),
        ctl('いまの場所', ICON.here, () => this.centre()),
        ctl('全体を見る', ICON.full, () => this.whole())),
      this.credit);
    this.root.addEventListener('keydown', (e) => { if (e.code === 'KeyN' && !e.repeat) host.close(); });
    this.bind();
    new ResizeObserver(() => { if (this.root.hidden !== true) this.fit(); }).observe(this.canvas);
  }

  get open() {
    return this.root.hidden !== true;
  }

  show(nav: Navigator, chart: Chart, me: { x: number; z: number; yaw: number }, dark: boolean, driving: boolean) {
    this.nav = nav;
    this.chart = chart;
    chart.onReady = () => this.redraw();
    this.me = me;
    this.driving = driving;
    this.plan = null;
    this.root.hidden = false;
    this.v.dark = dark;
    this.v.up = chart.map.north;
    this.root.classList.toggle('dark', dark);
    text(this.credit, chart.map.credit);
    this.spots();
    this.info();
    this.fit();
    this.v.k = 0.9;
    this.centre();
    if (nav.place && nav.path) this.whole();
    this.list.parentElement!.scrollTop = 0;
    this.ret.focus({ preventScroll: true });
  }

  hide() {
    this.root.hidden = true;
    this.touches.clear();
  }

  /** 地図が見えている所の中心を、地図の中心にする */
  private fit() {
    const { v } = this;
    const [W, H] = [this.canvas.clientWidth, this.canvas.clientHeight];
    if (!W || !H) return;
    const r = Math.min(2, devicePixelRatio || 1);
    this.canvas.width = Math.round(W * r);
    this.canvas.height = Math.round(H * r);
    const b = this.side.getBoundingClientRect();
    const wide = b.width < W * 0.9;
    [v.w, v.h] = [W, H];
    v.ax = wide ? (b.right + W) / 2 / W : 0.5;
    v.ay = wide ? 0.5 : b.top / 2 / H;
    const [x0, z0, x1, z1] = this.bounds(this.nav!.map.roads.flatMap((q) => Array.from(q.x, (x, i): [number, number] => [x, q.z[i]])));
    this.least = this.scale(x1 - x0, z1 - z0) * 0.8;
    this.redraw();
  }

  /** 画面の向きにそろえた範囲 */
  private bounds(pts: [number, number][]) {
    const [c, s] = [Math.cos(this.v.up), Math.sin(this.v.up)];
    const b = [Infinity, Infinity, -Infinity, -Infinity];
    for (const [x, z] of pts) {
      const [p, q] = [x * c - z * s, x * s + z * c];
      b[0] = Math.min(b[0], p); b[1] = Math.min(b[1], q); b[2] = Math.max(b[2], p); b[3] = Math.max(b[3], q);
    }
    return b;
  }

  /** この大きさの範囲がおさまる縮尺 */
  private scale(w: number, hh: number) {
    const { v } = this;
    return Math.min(((1 - v.ax) * 2 * v.w - 110) / Math.max(w, 1), (v.ay * 2 * v.h - 90) / Math.max(hh, 1));
  }

  private look(pts: [number, number][]) {
    const { v } = this;
    const b = this.bounds(pts);
    const [p, q] = [(b[0] + b[2]) / 2, (b[1] + b[3]) / 2];
    const [c, s] = [Math.cos(v.up), Math.sin(v.up)];
    v.x = p * c + q * s;
    v.z = -p * s + q * c;
    v.k = Math.max(this.least, Math.min(1.6, this.scale(b[2] - b[0], b[3] - b[1])));
    this.redraw();
  }

  private centre() {
    this.v.x = this.me.x;
    this.v.z = this.me.z;
    this.v.k = Math.max(this.v.k, 0.5);
    this.redraw();
  }

  /** 道順があればその全体、なければ街の全体 */
  private whole() {
    const p = this.plan ? this.plan.path : this.nav!.path;
    const to = this.plan?.place ?? this.nav!.place;
    if (p && to) this.look(p.x.map((x, i): [number, number] => [x, p.z[i]]).concat([[this.me.x, this.me.z], [to.x, to.z]]));
    else this.look(this.nav!.map.roads.flatMap((q) => Array.from(q.x, (x, i): [number, number] => [x, q.z[i]])));
  }

  /** px, py の下にある所を動かさずに、大きさを変える */
  private zoom(f: number, px = this.v.w * this.v.ax, py = this.v.h * this.v.ay) {
    const { v } = this;
    const [x, z] = Chart.at(v, px, py);
    v.k = Math.max(this.least, Math.min(4, v.k * f));
    const [a, b] = Chart.at(v, px, py);
    v.x += x - a;
    v.z += z - b;
    this.redraw();
  }

  private bind() {
    const c = this.canvas;
    c.addEventListener('wheel', (e) => {
      e.preventDefault();
      this.zoom(Math.exp(-Math.max(-60, Math.min(60, e.deltaY)) * 0.004), e.offsetX, e.offsetY);
    }, { passive: false });
    c.addEventListener('pointerdown', (e) => {
      c.setPointerCapture(e.pointerId);
      if (!this.touches.size) this.moved = 0;
      this.touches.set(e.pointerId, [e.offsetX, e.offsetY]);
    });
    c.addEventListener('pointermove', (e) => {
      const was = this.touches.get(e.pointerId);
      if (!was) return;
      const { v } = this;
      const now: [number, number] = [e.offsetX, e.offsetY];
      const others = [...this.touches].filter(([id]) => id !== e.pointerId).map(([, p]) => p);
      this.touches.set(e.pointerId, now);
      this.moved += Math.hypot(now[0] - was[0], now[1] - was[1]);
      if (others.length) {
        // 2本の指で広げる
        const o = others[0];
        this.moved = 99;
        this.zoom(Math.max(0.5, Math.min(2, (Math.hypot(now[0] - o[0], now[1] - o[1]) || 1) / (Math.hypot(was[0] - o[0], was[1] - o[1]) || 1))), (now[0] + o[0]) / 2, (now[1] + o[1]) / 2);
      }
      const n = others.length ? 2 : 1;
      const [x0, z0] = Chart.at(v, was[0], was[1]);
      const [x1, z1] = Chart.at(v, now[0], now[1]);
      v.x += (x0 - x1) / n;
      v.z += (z0 - z1) / n;
      this.redraw();
    });
    c.addEventListener('pointerup', (e) => {
      this.touches.delete(e.pointerId);
      if (this.touches.size || this.moved > 9) return;
      this.tap(e.offsetX, e.offsetY);
    });
    c.addEventListener('pointercancel', (e) => this.touches.delete(e.pointerId));
  }

  /** 地図を押したところの近くに名前のある場所があればそこを、なければ道の上を目的地にする */
  private tap(px: number, py: number) {
    const { map } = this.nav!;
    const [x, z] = Chart.at(this.v, px, py);
    let reach = 24;
    let best: Place | null = null;
    for (const p of map.places) {
      if (!p.main && this.v.k < 0.2) continue;
      const [a, b] = Chart.to(this.v, p.x, p.z);
      const d = Math.min(Math.hypot(a - px, b - py), Math.hypot(a - px, b - 14 - py));
      if (d < reach) [best, reach] = [p, d];
    }
    best ??= pinAt(map, x, z, Math.max(10, 34 / this.v.k));
    if (best) this.choose(best, false);
  }

  private choose(p: Place, move = true) {
    this.plan = this.nav!.preview(p, this.me.x, this.me.z, this.me.yaw);
    this.info();
    this.list.parentElement!.scrollTop = 0;
    if (move) {
      if (this.plan.path) this.whole();
      else this.look([[p.x, p.z], [this.me.x, this.me.z]]);
    }
    this.redraw();
    this.card.querySelector<HTMLElement>('.go')?.focus({ preventScroll: true });
  }

  /** えらんだ目的地か、いまの案内 */
  private info() {
    const nav = this.nav!;
    const { plan } = this;
    for (const b of this.list.querySelectorAll('button')) b.setAttribute('aria-pressed', String(b.dataset.name === (plan?.place.name ?? nav.place?.name)));
    if (plan) {
      const { path, place } = plan;
      const far = path ? path.len : Math.hypot(place.x - this.me.x, place.z - this.me.z);
      this.card.replaceChildren(
        h('h2', {}, place.name),
        h('p', {}, path ? `${distance(far)}　約${minutes(path.t[path.t.length - 1])}` : `まっすぐ測って ${distance(far)}`),
        ...(path ? (path.back.length ? [h('p', { class: 'mnote' }, 'とちゅうで、向きを変えるところがあります。')] : []) : [h('p', { class: 'mnote' }, '車が道に出ると、道順を案内します。')]),
        h('div', { class: 'gos' }, h('button', { class: 'go', type: 'button', onclick: () => this.host.begin(plan) }, 'ここへ案内する'), h('button', { class: 'no', type: 'button', onclick: () => { this.plan = null; this.info(); this.redraw(); } }, 'やめる')));
    } else if (nav.place) {
      const g = nav.now;
      this.card.replaceChildren(
        h('p', {}, '目的地'), h('h2', {}, nav.place.name),
        ...(g && !g.lost ? [h('p', {}, `あと ${distance(g.left)}　約${minutes(g.time)}`)] : []),
        h('div', { class: 'gos' }, h('button', { class: 'no', type: 'button', onclick: () => { this.host.stop(); this.info(); this.redraw(); } }, '案内を終える')));
    } else this.card.replaceChildren(h('p', { class: 'mnote' }, `下の一覧か、地図の道を押して、行き先をえらびます。${this.driving ? '地図を見ているあいだ、車は止まっています。' : ''}`));
  }

  private spots() {
    const { map } = this.nav!;
    const far = (p: Place) => Math.hypot(p.x - this.me.x, p.z - this.me.z);
    const row = (p: Place) => h('button', { type: 'button', 'data-name': p.name, onclick: () => this.choose(p) }, h('span', {}, p.name), h('small', {}, distance(far(p))));
    const main = map.places.filter((p) => p.main);
    const rest = map.places.filter((p) => !p.main).sort((a, b) => far(a) - far(b));
    this.list.replaceChildren(h('h2', {}, 'おもな場所'), ...main.map(row), ...(rest.length ? [h('h2', {}, 'ほかの交差点（近い順）'), ...rest.map(row)] : []));
  }

  private redraw() {
    if (this.drawing) return;
    this.drawing = true;
    requestAnimationFrame(() => {
      this.drawing = false;
      if (!this.open || !this.chart || !this.nav) return;
      const { v, g, nav } = this;
      const r = this.canvas.width / v.w;
      g.setTransform(r, 0, 0, r, 0, 0);
      this.chart.draw(g, v, {
        me: this.me, path: this.plan ? this.plan.path : nav.path, at: this.plan ? undefined : nav.at, goal: this.plan?.place ?? nav.place,
        spots: nav.map.places.filter((p) => p.main), names: true,
      });
    });
  }
}

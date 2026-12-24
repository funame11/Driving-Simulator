import { SIGNS, type Lesson } from '../lessons';
import type { Review } from '../review';
import type { StallPose } from '../world/stall';
import { h, ICON, sign, svg, text } from './dom';

export interface ResultHost {
  again(): void;
  next(): void;
  lessons(): void;
  resume(): void;
}

type Project = (x: number, z: number) => [number, number];

/** 駐車のふりかえり。真上からの景色に寸法を重ね、よかった点と次の課題を出す */
export class Result {
  readonly root: HTMLElement;
  readonly side: HTMLElement;
  private name = h('p', { class: 'app' });
  private title = h('h1');
  private lead = h('p', { class: 'lead' });
  private list = h('ul');
  private again = h('button', { class: 'go', type: 'button' }, 'もう一度やる');
  private next = h('button', { class: 'act next', type: 'button' });
  private lines = svg('<path class="box"/><path class="gap"/>', '0 0 1 1');
  private tags = { left: this.tag('左'), right: this.tag('右'), tilt: this.tag('傾き') };

  constructor(host: ResultHost) {
    this.again.addEventListener('click', () => host.again());
    this.next.addEventListener('click', () => host.next());
    this.lines.classList.add('lines');
    this.lines.removeAttribute('viewBox');
    this.side = h('div', { class: 'side' },
      h('div', { class: 'scroll' }, this.name, this.title, this.lead, this.list),
      h('div', { class: 'foot' }, this.again, this.next,
        h('div', { class: 'links' }, h('button', { type: 'button', onclick: () => host.lessons() }, 'ほかの練習をえらぶ'), h('button', { type: 'button', onclick: () => host.resume() }, '運転を続ける'))));
    this.root = h('div', { class: 'result', role: 'dialog', 'aria-label': 'ふりかえり', hidden: true }, this.lines, ...Object.values(this.tags).map((t) => t.root), this.side);
  }

  private tag(label: string) {
    const v = h('b');
    return { v, root: h('div', { class: 'tag' }, h('span', {}, label), v) };
  }

  show(lesson: Lesson, next: Lesson | null, r: Review, p: StallPose) {
    text(this.name, lesson.name);
    text(this.title, r.title);
    text(this.lead, r.lead);
    this.list.replaceChildren(...r.items.map((i) => h('li', { class: i.ok ? 'ok' : 'todo' }, h('i', { role: 'img', 'aria-label': i.ok ? 'できた' : '次の課題' }, svg(i.ok ? ICON.check : ICON.bang)), h('span', {}, h('b', {}, i.text), h('small', {}, i.note)))));
    this.next.hidden = !next;
    if (next) this.next.replaceChildren(sign(SIGNS[next.icon]), h('span', {}, h('b', {}, `次は「${next.name}」`)), svg(ICON.next));
    text(this.tags.left.v, `${Math.round(p.left * 100)} cm`);
    text(this.tags.right.v, `${Math.round(p.right * 100)} cm`);
    text(this.tags.tilt.v, `${Math.round(Math.abs(p.tilt))}°`);
    this.root.hidden = false;
    this.side.querySelector('.scroll')!.scrollTop = 0;
    this.again.focus({ preventScroll: true });
  }

  hide() {
    this.root.hidden = true;
  }

  /** 枠と、左右のすき間の線を、映っている位置に合わせる。画面では車の前が上になる */
  place(p: StallPose, length: number, project: Project) {
    const { stall } = p;
    const c = Math.cos(stall.yaw) * p.flip;
    const s = Math.sin(stall.yaw) * p.flip;
    // 枠の中での位置（右、前）を、画面の位置に変える
    const at = (r: number, f: number) => project(stall.x + r * c - f * s, stall.z - r * s - f * c);
    const W = stall.width / 2;
    const L = stall.length / 2;
    const d = (pts: [number, number][]) => `M${pts.map((q) => q.map((v) => v.toFixed(1)).join(' ')).join('L')}`;
    const [box, gap] = Array.from(this.lines.children);
    box.setAttribute('d', `${d([at(-W, L), at(W, L), at(W, -L), at(-W, -L)])}Z`);
    // 車体が枠線にいちばん近い所までの線
    const y = p.along;
    const [l0, l1, r0, r1] = [at(-W, y), at(-W + Math.max(0, p.left), y), at(W - Math.max(0, p.right), y), at(W, y)];
    gap.setAttribute('d', [l0, l1, r0, r1].map(([x, z]) => `M${x.toFixed(1)} ${(z - 7).toFixed(1)}v14`).join('') + d([l0, l1]) + d([r0, r1]));
    const put = (e: HTMLElement, x: number, z: number) => (e.style.transform = `translate(${x.toFixed(1)}px, ${z.toFixed(1)}px)`);
    put(this.tags.left.root, l0[0], l0[1]);
    put(this.tags.right.root, r1[0], r1[1]);
    const top = at(0, Math.max(L, y + length / 2));
    put(this.tags.tilt.root, top[0], top[1]);
  }
}

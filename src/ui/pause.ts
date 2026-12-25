import type { Settings } from '../settings';
import { h, ICON, svg, text } from './dom';
import type { RealView } from '../world/real';
import { Form, type Change } from './form';

export interface PauseHost {
  change(kind: Change): void;
  resume(): void;
  restart(): void;
  lessons(): void;
  settings(): void;
}

const act = (cls: string, icon: string, title: string, note: string, onclick: () => void) => h('button', { class: `act ${cls}`, type: 'button', onclick }, svg(icon), h('span', {}, h('b', {}, title), h('small', {}, note)));

/** 運転を中断したときの画面 */
export class Pause {
  readonly root: HTMLElement;
  private form: Form;
  private name = h('h1');
  private first: HTMLButtonElement;
  private google = h('a', { target: '_blank', rel: 'noopener noreferrer' }, 'Google ストリートビュー', svg(ICON.next));
  private apple = h('a', { target: '_blank', rel: 'noopener noreferrer' }, 'Apple「見て回る」', svg(ICON.next));
  private real = h('div', { class: 'real' }, h('b', {}, 'いまいる場所の、本物の景色を見る'), this.google, this.apple);

  constructor(s: Settings, host: PauseHost) {
    const f = (this.form = new Form(s, (k) => host.change(k)));
    this.first = act('main', ICON.play, '運転にもどる', '止まったところから続けます', () => host.resume());
    this.root = h('div', { class: 'pause', role: 'dialog', 'aria-label': '中断しています', hidden: true },
      h('div', { class: 'acts' }, h('p', {}, '中断しています'), this.name, this.first,
        act('', ICON.redo, 'はじめからやり直す', '出発位置にもどります', () => host.restart()),
        act('', ICON.list, 'ほかの練習をえらぶ', 'いまの運転は終わります', () => host.lessons()), this.real),
      h('div', { class: 'quick' }, h('h2', {}, 'すぐ変えられる設定'),
        f.range('volume', '音量', 0, 1, 0.05, (v) => `${Math.round(v * 100)}%`),
        f.range('fov', '視野の広さ', 46, 74, 2, (v) => `${v}°`),
        f.toggle('sideMirrors', 'ドアミラーを画面に出す', 'light'),
        f.toggle('guide', '手順の案内', 'light'),
        f.toggle('weather', '雨を降らせる', 'mood', 'rain', 'clear'),
        h('button', { class: 'row all', type: 'button', onclick: () => host.settings() }, h('span', {}, 'すべての設定'), svg(ICON.next))));
  }

  show(on: boolean, lesson = '', real: RealView | null = null) {
    this.root.hidden = !on;
    if (!on) return;
    this.form.refresh();
    text(this.name, lesson);
    this.real.hidden = !real;
    if (real) [this.google.href, this.apple.href] = [real.google, real.apple];
    this.first.focus({ preventScroll: true });
  }
}

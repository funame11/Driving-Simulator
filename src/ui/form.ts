import type { Settings } from '../settings';
import { h } from './dom';

/** 何を変えたか。place と car は読み込み直しが必要 */
export type Change = 'place' | 'car' | 'spawn' | 'mood' | 'quality' | 'traffic' | 'mirror' | 'light';

let count = 0;

/** 設定を変える部品。同じ設定が2か所にあっても、refresh で表示をそろえられる */
export class Form {
  private synced: (() => void)[] = [];
  private id = `f${count++}`;

  constructor(readonly s: Settings, readonly change: (k: Change) => void) {}

  refresh() {
    for (const f of this.synced) f();
  }

  private bag<T>() {
    return this.s as unknown as Record<string, T>;
  }

  seg(key: keyof Settings, label: string, opts: [string, string][], kind: Change) {
    const s = this.bag<string>();
    const inputs = opts.map(([v]) => h('input', { type: 'radio', name: `${this.id}-${key}`, value: v, onchange: () => { s[key] = v; this.change(kind); } }));
    this.track(() => inputs.forEach((i) => (i.checked = i.value === s[key])));
    return h('fieldset', { class: 'row' }, h('legend', {}, label), h('div', { class: 'seg' }, ...opts.map(([, t], i) => h('label', {}, inputs[i], h('span', {}, t)))));
  }

  /** get / set を渡すと、真偽値でない設定も切り替えにできる */
  toggle(key: keyof Settings, label: string, kind: Change, on: unknown = true, off: unknown = false) {
    const s = this.bag<unknown>();
    const i = h('input', { type: 'checkbox', role: 'switch' });
    i.addEventListener('change', () => { s[key] = i.checked ? on : off; this.change(kind); });
    this.track(() => (i.checked = s[key] === on));
    return h('label', { class: 'row sw' }, h('span', {}, label), i);
  }

  range(key: keyof Settings, label: string, min: number, max: number, step: number, fmt: (v: number) => string) {
    const s = this.bag<number>();
    const out = h('output');
    const i = h('input', { type: 'range', min, max, step });
    i.addEventListener('input', () => { s[key] = +i.value; out.textContent = fmt(s[key]); this.change('light'); });
    this.track(() => { i.value = String(s[key]); out.textContent = fmt(s[key]); });
    return h('label', { class: 'row' }, h('span', {}, label), i, out);
  }

  private track(f: () => void) {
    f();
    this.synced.push(f);
  }
}

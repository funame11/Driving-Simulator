type Kid = Node | string | null | false | undefined;

/** 要素を作る。on で始まる属性はイベント、それ以外は属性として付ける */
export function h<K extends keyof HTMLElementTagNameMap>(tag: K, attrs: Record<string, unknown> = {}, ...kids: Kid[]): HTMLElementTagNameMap[K] {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (v === null || v === undefined || v === false) continue;
    if (k.startsWith('on')) e.addEventListener(k.slice(2), v as EventListener);
    else e.setAttribute(k, v === true ? '' : String(v));
  }
  for (const c of kids) if (c) e.append(c);
  return e;
}

export function svg(markup: string, box = '0 0 24 24'): SVGSVGElement {
  const t = document.createElement('template');
  t.innerHTML = `<svg viewBox="${box}" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">${markup}</svg>`;
  return t.content.firstChild as SVGSVGElement;
}

/** 値が変わったときだけ書き換える */
export function text(e: Element, s: string) {
  if (e.textContent !== s) e.textContent = s;
}

export const ICON = {
  belt: '<circle cx="12" cy="5" r="2.6"/><path d="M6.5 21v-6.5a5.5 5.5 0 0 1 11 0V21M8 11l8.5 8M7 18h10"/>',
  engine: '<path d="M12 3.5v8"/><path d="M7 6.6a7.5 7.5 0 1 0 10 0"/>',
  parking: '<circle cx="12" cy="12" r="6.2"/><path d="M10.4 15.2V8.9h2.1a1.9 1.9 0 0 1 0 3.9h-2.1M3.6 6.2a10.3 10.3 0 0 0 0 11.6M20.4 6.2a10.3 10.3 0 0 1 0 11.6"/>',
  light: '<path d="M13 5.5c4.4 0 7.5 2.9 7.5 6.5s-3.1 6.5-7.5 6.5c-1.4-4.2-1.4-8.8 0-13ZM9 7l-6 1.6M8.4 12H2.8M9 17l-6 1.6"/>',
  wiper: '<path d="M2.8 10.5C8.3 6 15.7 6 21.2 10.5l-3 6.3c-3.8-2.8-8.6-2.8-12.4 0ZM12 17.5 7.2 8.2"/><circle cx="12" cy="18.5" r="1.2"/>',
  hazard: '<path d="M12 3.6 21.5 20h-19Z"/><path d="M12 9.2 16.6 17.2H7.4Z"/>',
  horn: '<path d="M3.5 10.3v3.4h3.2l8.3 4.3V6L6.7 10.3ZM18 9.3a4 4 0 0 1 0 5.4M20.3 7a7.2 7.2 0 0 1 0 10"/>',
  view: '<path d="M3 8.5 5.5 6h4l1.5-2h2l1.5 2h4L21 8.5V18H3Z"/><circle cx="12" cy="12.3" r="3.2"/>',
  blinkL: '<path d="M14 4 5 12l9 8v-5h5V9h-5Z" fill="currentColor"/>',
  blinkR: '<path d="M10 4l9 8-9 8v-5H5V9h5Z" fill="currentColor"/>',
  lookL: '<path d="M15 12s-2.7 4.5-6.5 4.5S2 12 2 12s2.7-4.5 6.5-4.5S15 12 15 12Z" transform="translate(6.5 0)"/><circle cx="13" cy="12" r="1.9" fill="currentColor"/><path d="M5 8.5 1.8 12 5 15.5"/>',
  lookR: '<path d="M15 12s-2.7 4.5-6.5 4.5S2 12 2 12s2.7-4.5 6.5-4.5S15 12 15 12Z" transform="translate(.5 0)"/><circle cx="11" cy="12" r="1.9" fill="currentColor"/><path d="m19 8.5 3.2 3.5-3.2 3.5"/>',
  lookB: '<path d="M18.5 9s-2.7 4.5-6.5 4.5S5.5 9 5.5 9 8.2 4.5 12 4.5 18.5 9 18.5 9Z"/><circle cx="12" cy="9" r="1.9" fill="currentColor"/><path d="m8.5 17.5 3.5 3.2 3.5-3.2"/>',
  menu: '<path d="M8.5 5v14M15.5 5v14" stroke-width="3"/>',
  mirror: '<rect x="3" y="6" width="18" height="10" rx="3"/><path d="M12 16v4M7 12l4-3"/>',
};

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

/** 標識（黄色いひし形）の絵 */
export function sign(d: string): SVGSVGElement {
  const s = svg(`<rect x="7" y="7" width="26" height="26" rx="4" transform="rotate(45 20 20)" fill="#ffcc1a" stroke="#17140a" stroke-width="1.6"/><path d="${d}" stroke="#17140a" stroke-width="2.6"/>`, '0 0 40 40');
  s.classList.add('sign');
  return s;
}

export const ICON = {
  tools: '<path d="M5 5h5v5H5zM14 5h5v5h-5zM5 14h5v5H5zM14 14h5v5h-5z"/>',
  check: '<path d="m5 13 5 5 9-11" stroke-width="3"/>',
  bang: '<path d="M12 6v7M12 17.5v.1" stroke-width="3"/>',
  next: '<path d="m9 5 7 7-7 7" stroke-width="2.4"/>',
  prev: '<path d="m15 5-7 7 7 7" stroke-width="2.4"/>',
  play: '<path d="m8 5 11 7-11 7Z" fill="currentColor"/>',
  redo: '<path d="M5 12a7 7 0 1 0 2.3-5.2M7 3v4h4" stroke-width="2.2"/>',
  list: '<path d="M5 7h14M5 12h14M5 17h14" stroke-width="2.2"/>',
  sun: '<circle cx="12" cy="12" r="4"/><path d="M12 3v2M12 19v2M3 12h2M19 12h2M5.6 5.6 7 7M17 17l1.4 1.4M18.4 5.6 17 7M7 17l-1.4 1.4"/>',
  moon: '<path d="M19.5 14.5A8 8 0 0 1 9.5 4.5a8 8 0 1 0 10 10Z"/>',
  rain: '<path d="M7 14a4 4 0 0 1 .5-8 5 5 0 0 1 9.3 1.2A3.5 3.5 0 0 1 17 14M8 17l-1 3M12.5 17l-1 3M17 17l-1 3"/>',
  road: '<path d="M7 20 9 4M17 20 15 4M12 5v2M12 11v2M12 17v2"/>',
  tune: '<path d="M4 7h10M18 7h2M4 17h2M10 17h10"/><circle cx="16" cy="7" r="2"/><circle cx="8" cy="17" r="2"/>',
  full: '<path d="M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5"/>',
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
  here: '<circle cx="12" cy="12" r="6"/><circle cx="12" cy="12" r="1.6" fill="currentColor"/><path d="M12 2.5V6M12 18v3.5M2.5 12H6M18 12h3.5"/>',
  map: '<path d="M9 4 3.5 6.5v13L9 17l6 3 5.5-2.5v-13L15 7ZM9 4v13M15 7v13"/>',
  goStraight: '<path d="M12 21V5M5.5 11 12 4.5 18.5 11" stroke-width="3.2"/>',
  goRight: '<path d="M6 21v-7a4 4 0 0 1 4-4h9M13.5 4.5 19 10l-5.5 5.5" stroke-width="3.2"/>',
  goLeft: '<path d="M18 21v-7a4 4 0 0 0-4-4H5M10.5 4.5 5 10l5.5 5.5" stroke-width="3.2"/>',
  goSlightRight: '<path d="M8 21v-6.5L17.5 5M10 5h7.5v7.5" stroke-width="3.2"/>',
  goSlightLeft: '<path d="M16 21v-6.5L6.5 5M14 5H6.5v7.5" stroke-width="3.2"/>',
  goBack: '<path d="M18.5 21V9.5a5 5 0 0 0-10 0V18M4 13.5 8.5 18l4.5-4.5" stroke-width="3.2"/>',
  goal: '<path d="M6 21V4h12l-3 4.5 3 4.5H6" stroke-width="2.600"/>',
  menu: '<path d="M8.5 5v14M15.5 5v14" stroke-width="3"/>',
  mirror: '<rect x="3" y="6" width="18" height="10" rx="3"/><path d="M12 16v4M7 12l4-3"/>',
};

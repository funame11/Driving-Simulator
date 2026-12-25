import { beforeEach, expect, test } from 'vitest';
import { AutoQuality, learn, levelFor, recall } from '../src/quality';

beforeEach(() => {
  const box = new Map<string, string>();
  Object.assign(globalThis, {
    devicePixelRatio: 2, innerWidth: 1920, innerHeight: 1080,
    localStorage: { getItem: (k: string) => box.get(k) ?? null, setItem: (k: string, v: string) => void box.set(k, v), removeItem: (k: string) => void box.delete(k) },
  });
});

test('CPU に内蔵の GPU は標準、別に積んだ GPU はきれいから始める', () => {
  for (const g of ['ANGLE (Intel, Intel(R) Iris(R) Xe Graphics (0x46A6) Direct3D11)', 'ANGLE (Intel, Intel(R) UHD Graphics 620)', 'ANGLE (AMD, AMD Radeon(TM) Graphics (0x1638) Direct3D11)', 'AMD Radeon(TM) Vega 8 Graphics']) expect(levelFor(g), g).toBe('mid');
  for (const g of ['ANGLE (NVIDIA, NVIDIA GeForce RTX 3060 Direct3D11)', 'ANGLE (Intel, Intel(R) Arc(TM) A770 Graphics)', 'ANGLE (AMD, AMD Radeon RX 6600 XT)', 'ANGLE (Apple, Apple M1, OpenGL 4.1)', 'Radeon RX Vega 56']) expect(levelFor(g), g).toBe('high');
});

/** 1画素あたりの重さが決まっている端末で s 秒動かす。画面は hz で書きかわり、間に合わないコマは次を待つ */
function run(q: AutoQuality, s: number, cost: (q: AutoQuality) => number, o: { hz?: number; until?: string } = {}) {
  const beat = 1000 / (o.hz ?? 60);
  const seen: string[] = [];
  let late = 0;
  let debt = 0;
  let last = 0;
  let time = 0;
  for (; time < s * 1000 && !(o.until && seen.includes(o.until));) {
    debt += cost(q);
    const n = Math.max(1, Math.ceil(debt / beat - 1e-6));
    debt = Math.max(0, debt - n * beat);
    const dt = n * beat;
    time += dt;
    if (n > 1) [late, last] = [late + 1, time];
    const c = q.sample(dt / 1000);
    if (c === 'probe') q.setBeat(beat);
    if (c) seen.push(c);
  }
  return { seen, late, last: last / 1000 };
}
const fill = (ms: number) => (q: AutoQuality) => ms * q.ratio ** 2 + (q.eased ? 2 : 4);

test('重い端末では、すぐに解像度を下げて60コマを保つ', () => {
  const q = new AutoQuality('high', true);
  expect(q.ratio).toBeLessThan(2);
  const a = run(q, 8, fill(12));
  expect(a.seen).not.toContain('level');
  expect(q.level).toBe('high');
  expect(a.last).toBeLessThan(5);
  // 落ち着いたあとは、上げ下げをくり返さない
  const b = run(q, 300, fill(12));
  expect(b.seen.length).toBeLessThan(26);
  expect(b.late / (300 * 60)).toBeLessThan(0.02);
});

test('余裕のある端末では、いちばん細かくする', () => {
  const q = new AutoQuality('high', true);
  run(q, 60, fill(1.5));
  expect(q.ratio).toBe(2);
  expect(q.eased).toBe(false);
});

test('解像度では足りないときだけ、画質を下げる', () => {
  const q = new AutoQuality('high', true);
  const a = run(q, 20, () => 40, { until: 'level' });
  expect(a.seen.at(-1)).toBe('level');
  expect(q.level).toBe('mid');
});

test('省電力で30コマの画面では、画質を下げない', () => {
  const q = new AutoQuality('high', true);
  const a = run(q, 60, fill(3), { hz: 30 });
  expect(a.seen).not.toContain('level');
  expect(q.level).toBe('high');
  expect(q.ratio).toBeGreaterThan(1.4);
});

test('運転していない間は、解像度を上げない', () => {
  const q = new AutoQuality('high', true);
  const was = q.ratio;
  for (let i = 0; i < 3000; i++) q.sample(1 / 60, false);
  expect(q.ratio).toBe(was);
});

test('手で選んだ画質は変えない', () => {
  const q = new AutoQuality('high', false);
  expect(q.ratio).toBe(2);
  for (let i = 0; i < 400; i++) expect(q.sample(0.05)).toBe(null);
});

test('下げた画質を場所ごとに覚え、選び直したら忘れる', () => {
  learn('ginza', 'mid');
  expect(recall('ginza', 'high')).toBe('mid');
  expect(recall('ginza', 'low')).toBe('low');
  expect(recall('school', 'high')).toBe('high');
  learn('ginza', null);
  expect(recall('ginza', 'high')).toBe('high');
});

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

test('重ければ解像度、次に画質を下げる。軽ければ細かく戻す', () => {
  const q = new AutoQuality('high', true);
  expect(q.ratio).toBeLessThan(2);
  const seen: string[] = [];
  const run = (ms: number, s: number) => {
    for (let t = 0; t < s && seen.at(-1) !== 'level'; t += ms / 1000) {
      const c = q.sample(ms / 1000);
      if (c) seen.push(c);
    }
  };
  run(40, 3);
  expect(seen).toEqual(['ratio']);
  expect(q.eased).toBe(true);
  run(40, 8);
  expect(q.level).toBe('mid');
  expect(q.eased).toBe(false);
  seen.length = 0;
  run(16, 60);
  expect(q.ratio).toBeCloseTo(q.max);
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

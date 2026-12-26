import './canvas';
import { expect, test } from 'vitest';
import { coatOf, roofSkin } from '../src/world/coat';
import { rng } from '../src/world/materials';
import { SKIN } from '../src/world/street-skin';

test('家の壁と屋根の材質は、どれか1つに偏らない', () => {
  const walls = new Map<number, number>();
  const roofs = new Map<number, number>();
  const n = 4000;
  for (let i = 0; i < n; i++) {
    const r = rng(i * 7 + 1);
    const c = coatOf(r);
    walls.set(c.up.fin, (walls.get(c.up.fin) ?? 0) + 1);
    const f = roofSkin(r, c.old, 0x808488, 0.4);
    roofs.set(f, (roofs.get(f) ?? 0) + 1);
  }
  expect(walls.size).toBeGreaterThanOrEqual(9);
  expect(Math.max(...walls.values()) / n).toBeLessThan(0.3);
  expect(roofs.size).toBe(4);
  expect(Math.max(...roofs.values()) / n).toBeLessThan(0.5);
});

test('ゆるい屋根には、雨のもる瓦を使わない', () => {
  for (let i = 0; i < 2000; i++) for (const old of [true, false]) for (const color of [0x808488, 0x2f6fa8]) for (const slope of [0.05, 0.15, 0.25]) {
    const f = roofSkin(rng(i), old, color, slope);
    expect(f === SKIN.kawara || f === SKIN.flatTile).toBe(false);
  }
});

test('同じ家は、いつも同じ着せ方になる', () => {
  expect(coatOf(rng(123))).toEqual(coatOf(rng(123)));
});

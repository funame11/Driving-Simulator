import { describe, expect, it } from 'vitest';
import { DriveLog, makeReview } from '../src/review';

const run = (l: DriveLog, sec: number, speed: number, reverse: boolean, look: 'none' | 'left' | 'right' | 'back' = 'none') => { for (let t = 0; t < sec; t += 0.1) l.update(0.1, speed, reverse, look); };
const good = { left: 0.42, right: 0.38, tilt: 0.6, inside: true };

describe('駐車のふりかえり', () => {
  it('下がる直前の確認は数え、ずっと前の確認は数えない', () => {
    const a = new DriveLog();
    run(a, 0.5, 0, false, 'back');
    run(a, 2, 0, false);
    run(a, 1, -0.5, true);
    expect(a.seen.back).toBe(true);
    const b = new DriveLog();
    run(b, 0.5, 0, false, 'back');
    run(b, 8, 1, false);
    run(b, 1, -0.5, true);
    expect(b.seen.back).toBe(false);
  });
  it('下がってから前に出た回数を、切り返しとして数える', () => {
    const l = new DriveLog();
    run(l, 2, 1, false);
    for (let i = 0; i < 2; i++) {
      run(l, 2, -0.5, true);
      run(l, 1, 0, false);
      run(l, 2, 0.5, false);
    }
    run(l, 2, -0.5, true);
    expect(l.retries).toBe(2);
  });
  it('見ていない方向だけを、次の課題として最後に出す', () => {
    const l = new DriveLog();
    run(l, 0.3, 0, true, 'back');
    run(l, 0.3, -0.5, true, 'left');
    const r = makeReview(l, good, 0, null, false);
    expect(r.items.map((i) => i.ok)).toEqual([true, true, false]);
    expect(r.items[2]).toMatchObject({ text: '右を見ていない', note: '枠に入る前に、C キーで見ましょう' });
    expect(r.lead).toBe('左右のすき間がほぼそろっています。');
  });
  it('ずれと傾き、前回からよくなった点を伝える', () => {
    const l = new DriveLog();
    const r = makeReview(l, { left: 0.2, right: 0.6, tilt: -3, inside: true }, 1, { tilt: 7, off: 0.2 }, true);
    expect(r.lead).toBe('左に 20 cm 寄っています。車が右へ 3° 傾いています。前回より傾きが 4° 小さくなりました。');
    expect(r.items).toHaveLength(1);
    expect(r.items[0].ok).toBe(false);
  });
});

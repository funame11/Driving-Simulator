import { beforeEach, expect, test } from 'vitest';
import { AutoQuality } from '../src/quality';

beforeEach(() => {
  Object.assign(globalThis, { devicePixelRatio: 2 });
});

test('いちばんきれいな状態から始める', () => {
  const q = new AutoQuality('high', 'all');
  expect(q.ratio).toBe(2);
  expect(q.eased).toBe(false);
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
  const q = new AutoQuality('high', 'all');
  const a = run(q, 5, fill(12));
  expect(a.seen).not.toContain('level');
  expect(q.level).toBe('high');
  expect(a.last).toBeLessThan(4.5);
  // 落ち着いたあとは、上げ下げをくり返さない
  const b = run(q, 300, fill(12));
  expect(b.seen.length).toBeLessThan(26);
  expect(b.late / (300 * 60)).toBeLessThan(0.02);
});

test('余裕のある端末では、いちばん細かくする', () => {
  const q = new AutoQuality('high', 'all');
  run(q, 60, fill(1.5));
  expect(q.ratio).toBe(2);
  expect(q.eased).toBe(false);
});

test('解像度では足りないときだけ、画質を下げる', () => {
  const q = new AutoQuality('high', 'all');
  const a = run(q, 20, () => 40, { until: 'level' });
  expect(a.seen.at(-1)).toBe('level');
  expect(q.level).toBe('mid');
  // 40コマほど出ていれば、きれいなままにする
  const r = new AutoQuality('high', 'all');
  expect(run(r, 120, () => 25).seen).not.toContain('level');
});

test('解像度で速くならず元に戻したあとでも、重くなればすぐ下げる', () => {
  const q = new AutoQuality('high', 'all');
  run(q, 6, () => 20);
  expect(q.ratio).toBe(2);
  run(q, 5, fill(12));
  expect(q.ratio).toBeLessThan(1.4);
});

test('省電力で30コマの画面では、画質を下げない', () => {
  const q = new AutoQuality('high', 'all');
  const a = run(q, 60, fill(3), { hz: 30 });
  expect(a.seen).not.toContain('level');
  expect(q.level).toBe('high');
  expect(q.ratio).toBeGreaterThan(1.4);
});

test('運転していない間は、解像度を上げない', () => {
  const q = new AutoQuality('high', 'all');
  run(q, 8, fill(12));
  const was = q.ratio;
  for (let i = 0; i < 3000; i++) q.sample(1 / 60, false);
  expect(q.ratio).toBeLessThanOrEqual(was);
});

test('手で選んだ画質は変えない', () => {
  const q = new AutoQuality('high', 'none');
  expect(q.ratio).toBe(2);
  for (let i = 0; i < 400; i++) expect(q.sample(0.05)).toBe(null);
});

test('スマホで選んだ画質は、重くても変えずに、解像度だけを加減する', () => {
  const q = new AutoQuality('high', 'ratio');
  expect(q.ratio).toBe(2);
  const a = run(q, 60, fill(40));
  expect(a.seen).not.toContain('level');
  expect(q.level).toBe('high');
  expect(q.ratio).toBeGreaterThanOrEqual(1.25);
  // 軽くなれば、元の細かさに戻る
  run(q, 200, fill(2));
  expect(q.ratio).toBe(2);
});

/** 描くと決めたコマの間隔を並べる。cost はその端末で1コマにかかる時間 [ms] */
function drive(q: AutoQuality, s: number, cost: (q: AutoQuality) => number) {
  const beat = 1000 / 60;
  const gaps: number[] = [];
  let free = 0;
  let last = 0;
  for (let t = beat; t < s * 1000; t += beat) {
    if (t < free - 1e-6 || q.hold(t - last)) continue;
    const dt = t - last;
    last = t;
    free = t + cost(q);
    gaps.push(Math.round(dt / beat));
    if (q.sample(dt / 1000) === 'probe') q.setBeat(beat);
  }
  return gaps;
}

test('スマホで60コマに届かないときは、同じ間隔の30コマにそろえる', () => {
  const q = new AutoQuality('high', 'ratio');
  let n = 0;
  // 16 ms と 33 ms の間を行き来する重さ
  const heavy = (q: AutoQuality) => (n++ % 2 ? 12 : 21) + (q.pace === 1 ? 0 : 1);
  drive(q, 12, heavy);
  expect(q.pace).toBe(2);
  const gaps = drive(q, 40, heavy);
  expect(gaps.filter((g) => g !== 2).length / gaps.length).toBeLessThan(0.02);
  // 空いた時間で、画面を細かくする
  expect(q.ratio).toBe(2);
  // 軽くなれば、60コマに戻る
  drive(q, 200, () => 5);
  expect(q.pace).toBe(1);
  expect(q.ratio).toBe(2);
});

test('60コマを保てるスマホでは、間引かない', () => {
  const q = new AutoQuality('high', 'ratio');
  drive(q, 120, fill(5));
  expect(q.pace).toBe(1);
});

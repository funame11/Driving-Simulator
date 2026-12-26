import { afterEach, beforeEach, expect, test, vi } from 'vitest';

/** スマホかパソコンのふりをして、前に残した記録から開き直す */
async function open(phone: boolean, saved: Record<string, string>) {
  const box = new Map(Object.entries(saved).map(([k, v]) => [`driving-simulator:${k}`, v]));
  vi.stubGlobal('matchMedia', () => ({ matches: phone }));
  vi.stubGlobal('screen', { width: 390, height: 844 });
  vi.stubGlobal('localStorage', { getItem: (k: string) => box.get(k) ?? null, setItem: (k: string, v: string) => void box.set(k, v), removeItem: (k: string) => void box.delete(k) });
  vi.resetModules();
  const { loadSettings, escapeCrash } = await import('../src/settings');
  const { memory } = await import('../src/world/materials');
  const s = loadSettings();
  const said = escapeCrash(s);
  return { s, said, lean: memory.lean, box };
}
const at = (quality: string, place = 'school') => ({ mid: '1', v1: JSON.stringify({ quality, place }) });

beforeEach(() => vi.resetModules());
afterEach(() => vi.unstubAllGlobals());

test('スマホで落ちたら、まず画質を変えずにメモリーを節約し、また落ちたら1つ下げる', async () => {
  const one = await open(true, { ...at('high', 'city'), trial: 'try' });
  expect([one.s.quality, one.s.place, one.lean]).toEqual(['high', 'city', true]);
  expect(one.said).toContain('「きれい」のまま');
  const two = await open(true, { ...at('high', 'city'), trial: 'try', lean: '1' });
  expect([two.s.quality, two.lean]).toEqual(['mid', true]);
  const three = await open(true, { ...at('mid', 'city'), trial: 'try', lean: '1' });
  expect(three.s.quality).toBe('low');
});

test('実在の街で落ちたら、教習所から始める', async () => {
  const r = await open(true, { ...at('mid', 'ginza'), trial: 'try' });
  expect([r.s.quality, r.s.place, r.lean]).toEqual(['mid', 'school', true]);
});

test('ふつうに閉じたあとや、前の版で落ちた記録では、何も変えない', async () => {
  for (const extra of [{ trial: 'ok' }, {}, { ginza: 'try' }] as Record<string, string>[]) {
    const r = await open(true, { ...at('high', 'ginza'), ...extra });
    expect([r.s.quality, r.s.place, r.lean, r.said]).toEqual(['high', 'ginza', false, null]);
  }
});

test('はじめの画質は、スマホは標準、パソコンは自動', async () => {
  expect((await open(true, {})).s.quality).toBe('mid');
  expect((await open(false, {})).s.quality).toBe('auto');
});

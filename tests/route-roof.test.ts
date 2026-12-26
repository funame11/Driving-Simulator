import './canvas';
import { Vector3, MeshStandardMaterial } from 'three';
import { expect, test } from 'vitest';
import { Builder } from '../src/world/builder';
import { Kit } from '../src/world/kit';
import { Materials } from '../src/world/materials';
import { pitched, readTop, riseOf, turnTop, type Top } from '../src/world/roof-shape';
import { parseIndex, parseRoofs } from '../src/world/route-data';
import { unpack } from '../src/world/ginza-data';
import { source } from './route-kit';

test('屋根の形は、どの区画でも建物の数だけある', async () => {
  const roofs = await parseRoofs(await source.roofs());
  const kinds: Record<string, number> = {};
  const wrong: string[] = [];
  let real = 0;
  for (const [ti, tj] of (await parseIndex(await source.index())).tiles) {
    const { get } = await unpack(await source.bin(ti, tj));
    const n = get('bldg').length / 9;
    const list = roofs.get(`${ti},${tj}`) ?? [];
    if (list.length / 4 !== n) wrong.push(`${ti}_${tj} ${n} ${list.length / 4}`);
    for (let i = 0; i < n; i++) {
      const t = readTop(list, i);
      kinds[t.kind] = (kinds[t.kind] ?? 0) + 1;
      if (t.real) real++;
    }
  }
  expect(wrong).toEqual([]);
  expect(real).toBeGreaterThan(2500);
  for (const k of ['flat', 'gable', 'across', 'hip', 'shed']) expect(kinds[k], k).toBeGreaterThan(1000);
}, 60000);

/** 屋根を1つ作って、面の並びを返す。座標は建物の中央から */
function roof(rot: number, w: number, d: number, o: Top) {
  const b = new Builder();
  const mat = new MeshStandardMaterial();
  pitched(new Kit(b, new Materials()), 0, 0, 0, w, d, rot, { color: 0xffffff, mat, wall: new MeshStandardMaterial(), wallColor: 0xffffff, wallUv: (u, v) => [u, v], trim: 0, low: true, ...o, kind: o.kind === 'flat' ? 'gable' : o.kind });
  const g = b.take(mat);
  const p = g.getAttribute('position');
  const at = Array.from({ length: g.index ? g.index.count : p.count }, (_, i) => new Vector3().fromBufferAttribute(p, g.index ? g.index.getX(i) : i));
  return { at, top: at.filter((q) => q.y > 1.99) };
}

const PLAIN: Top = { kind: 'flat', rise: 2, eave: 0, ridge: 0, high: 2, real: true, frame: 1, step: null };

test('屋根は上を向いて建物をおおい、どの面を正面にしても、棟と高い側が同じ所に来る', () => {
  for (const base of [0, 0.7, -2.1]) for (const o of [{ kind: 'gable', ridge: 0.4 }, { kind: 'across', ridge: 0.4 }, { kind: 'gable', ridge: 0 }, { kind: 'hip' }, { kind: 'shed', high: 0 }, { kind: 'shed', high: 1 }, { kind: 'shed', high: 2 }, { kind: 'shed', high: 3 }] as Partial<Top>[]) {
    const first = roof(base, 6, 10, { ...PLAIN, ...o }).top;
    const mid = (l: Vector3[]) => l.reduce((a, q) => a.add(q), new Vector3()).divideScalar(l.length);
    for (let q = 0; q < 4; q++) {
      const t = turnTop({ ...PLAIN, ...o }, q);
      const { at, top } = roof(base + (q * Math.PI) / 2, q % 2 ? 10 : 6, q % 2 ? 6 : 10, t);
      const name = `${o.kind} ${o.high ?? ''} ${base} ${q}`;
      let area = 0;
      for (let i = 0; i < at.length; i += 3) {
        const n = at[i + 1].clone().sub(at[i]).cross(at[i + 2].clone().sub(at[i]));
        expect(n.y, name).toBeGreaterThan(0);
        area += n.y / 2;
      }
      expect(area, name).toBeCloseTo(60, 1);
      expect(mid(top).distanceTo(mid([...first])), name).toBeLessThan(0.02);
    }
  }
});

test('屋根の高さは、測ってあればそのとおりで、なければ幅に合わせる', () => {
  expect(riseOf({ ...PLAIN, kind: 'gable', rise: 1.7 }, 9, 7, 0.36)).toBeCloseTo(1.7);
  expect(riseOf({ ...PLAIN, kind: 'gable', rise: 0 }, 9, 7, 0.4)).toBeCloseTo(1.4);
  // 測り違いのような、とがりすぎた屋根にはしない
  expect(riseOf({ ...PLAIN, kind: 'across', rise: 9 }, 6, 12, 0.36)).toBeLessThan(3);
});

test('4バイトの記録から、段のある屋根と片流れの向きを読める', () => {
  expect(readTop([8, 15, 60, (1 << 6) | 21], 0)).toMatchObject({ kind: 'flat', real: true, step: { side: 3, part: 21 / 63, drop: 3 } });
  expect(turnTop(readTop([8, 15, 60, (1 << 6) | 21], 0), 3).step!.side).toBe(0);
  expect(readTop([4 | 16, 0, 0, 2], 0)).toMatchObject({ kind: 'shed', real: false, frame: 1, high: 0 });
  expect(readTop([], 5).kind).toBe('flat');
});

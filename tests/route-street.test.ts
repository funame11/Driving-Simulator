import { open } from './route-kit';
import { expect, test } from 'vitest';
import { Kit } from '../src/world/kit';

/** 綾瀬駅、川の手通り、綾瀬4丁目 */
const PLACES = [[-1244, 11924], [-978, 11847], [-1480, 11219]];

test('電線の両はしには電柱があり、道ばたの物は車線にも横断歩道にもかからない', async () => {
  const poles: [number, number][] = [];
  const ends: [number, number][] = [];
  const { utilityPole, wires } = Kit.prototype;
  Kit.prototype.utilityPole = function (x, z, ...a) { poles.push([x, z]); return utilityPole.call(this, x, z, ...a); };
  Kit.prototype.wires = function (a, c, ...r) { ends.push([...a], [...c]); return wires.call(this, a, c, ...r); };
  try {
    const { w, ix } = await open();
    const zebras = ix.edges.flatMap((e) => [w.walk!.zebra(e, 0), w.walk!.zebra(e, 1), ...w.walk!.middle(e)]).filter((z) => !!z);
    const bad = new Set<string>();
    const count: Record<string, number> = {};
    for (const [x, z] of [...PLACES, ...w.spawns.slice(0, 4).map((q) => [q.x, q.z])]) {
      await w.load!(x, z);
      const seen = new Set<unknown>();
      for (let u = -160; u <= 160; u += 20) for (let v = -160; v <= 160; v += 20) for (const c of w.grid!.near(x + u, z + v, 15, [])) if (!seen.has(c)) {
        seen.add(c);
        count[c.label] = (count[c.label] ?? 0) + 1;
        if (!/^(植え込み|自動販売機|カーブミラー|標識|信号機の柱|電柱)$/.test(c.label)) continue;
        // 横断歩道と、その両はしの上がり口を、ふさがない
        for (const q of zebras) {
          const [dx, dz] = [c.x - q.x, c.z - q.z];
          const across = dx * q.ux + dz * q.uz;
          if (across > -1.2 && across < q.w + 1.2 && Math.abs(dx * q.uz - dz * q.ux) < 1.4) bad.add(`${c.label} ${c.x.toFixed(0)},${c.z.toFixed(0)}`);
        }
      }
    }
    const loose = ends.filter(([x, z]) => !poles.some((p) => Math.hypot(p[0] - x, p[1] - z) < 0.01));
    expect(poles.length).toBeGreaterThan(100);
    expect(ends.length).toBeGreaterThan(200);
    for (const k of ['植え込み', '自動販売機', 'カーブミラー']) expect(count[k], k).toBeGreaterThan(3);
    expect([...bad]).toEqual([]);
    expect(loose.map((p) => p.map(Math.round).join(','))).toEqual([]);
  } finally {
    Object.assign(Kit.prototype, { utilityPole, wires });
  }
}, 120000);

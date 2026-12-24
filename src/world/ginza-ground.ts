import type { GinzaData } from './ginza-data';

type XZ = [number, number];
const HALF = 450;
const STEP = 0.5;
const N = (HALF * 2) / STEP + 1;
/** 縁からこれより遠いところは、距離を測らない [m] */
const REACH = 3;

/** 車道の輪郭から、どこが車道でどこが歩道かを引ける地図を作る */
export function roadMap(data: GinzaData) {
  const loops = (count: string, pos: string): XZ[][] => {
    const c = data.get(count);
    const p = data.get(pos);
    const n = p.length / 2;
    let at = 0;
    return Array.from(c, (len) => {
      const l = Array.from({ length: len }, (_, i): XZ => [p[at + i] * data.unit, p[n + at + i] * data.unit]);
      at += len;
      return l;
    });
  };
  const roads = loops('roadN', 'roadP');
  const isles = loops('isleN', 'isleP');
  const lows = loops('lowN', 'lowP');

  const dist = new Float32Array(N * N).fill(REACH);
  const cross: number[][] = Array.from({ length: N }, () => []);
  for (const loop of roads) for (let i = 0; i < loop.length; i++) {
    const [ax, az] = loop[i];
    const [bx, bz] = loop[(i + 1) % loop.length];
    const lo = Math.min(az, bz);
    const hi = Math.max(az, bz);
    // 行ごとに、輪郭と交わる x を集める（奇数回またいだ内側が車道）
    for (let j = Math.max(0, Math.ceil((lo + HALF) / STEP)); j < N && j * STEP - HALF < hi; j++) cross[j].push(ax + ((bx - ax) * (j * STEP - HALF - az)) / (bz - az));
    const len2 = (bx - ax) ** 2 + (bz - az) ** 2 || 1;
    const i0 = Math.max(0, Math.floor((Math.min(ax, bx) - REACH + HALF) / STEP));
    const i1 = Math.min(N - 1, Math.ceil((Math.max(ax, bx) + REACH + HALF) / STEP));
    const j0 = Math.max(0, Math.floor((lo - REACH + HALF) / STEP));
    const j1 = Math.min(N - 1, Math.ceil((hi + REACH + HALF) / STEP));
    const slant = Math.sqrt(len2);
    for (let j = j0; j <= j1; j++) for (let u = i0; u <= i1; u++) {
      const px = u * STEP - HALF - ax;
      const pz = j * STEP - HALF - az;
      // 斜めの長い線では、遠い升目を先に捨てる
      if (Math.abs(px * (bz - az) - pz * (bx - ax)) > REACH * slant) continue;
      const t = Math.max(0, Math.min(1, (px * (bx - ax) + pz * (bz - az)) / len2));
      const d = Math.hypot(px - (bx - ax) * t, pz - (bz - az) * t);
      if (d < dist[j * N + u]) dist[j * N + u] = d;
    }
  }
  for (let j = 0; j < N; j++) {
    const row = cross[j].sort((a, b) => a - b);
    for (let i = 0; i + 1 < row.length; i += 2) {
      const a = Math.max(0, Math.ceil((row[i] + HALF) / STEP));
      const b = Math.min(N - 1, Math.floor((row[i + 1] + HALF) / STEP));
      for (let u = a; u <= b; u++) dist[j * N + u] *= -1;
    }
  }

  /** 車道の縁からの距離。正なら歩道や敷地の上、負なら車道の上 */
  const walk = (x: number, z: number) => {
    const u = (x + HALF) / STEP;
    const v = (z + HALF) / STEP;
    if (!(u >= 0 && v >= 0 && u < N - 1 && v < N - 1)) return -REACH;
    const i = Math.floor(u);
    const j = Math.floor(v);
    const s = u - i;
    const t = v - j;
    const o = j * N + i;
    return (dist[o] * (1 - s) + dist[o + 1] * s) * (1 - t) + (dist[o + N] * (1 - s) + dist[o + N + 1] * s) * t;
  };

  const parapets: [XZ, XZ][] = [];
  for (const l of lows) l.forEach((p, i) => {
    const q = l[(i + 1) % l.length];
    if (Math.hypot(q[0] - p[0], q[1] - p[1]) > 0.3) parapets.push([p, q]);
  });
  return { walk, roads, isles, lows, parapets };
}

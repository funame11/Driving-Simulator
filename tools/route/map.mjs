// 地図画面の下絵を作る。区画ごとのファイル（列_行.bin）を読み、2 m 四方に1マスの荒い絵を map.bin にまとめる。
// 使い方：node map.mjs ../../public/route
import { readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { gunzipSync, gzipSync } from 'node:zlib';

const dir = process.argv[2] ?? new URL('../../public/route', import.meta.url).pathname;
const [SIZE, PX] = [256, 2];
const N = SIZE / PX;
const [ROAD, HOUSE, WATER, LOT] = [1, 2, 3, 4]; // 0 は草地
const KIND = { u1: Uint8Array, i1: Int8Array, u2: Uint16Array, i2: Int16Array, u4: Uint32Array };

function open(name) {
  const raw = new Uint8Array(gunzipSync(readFileSync(`${dir}/${name}`))).buffer;
  const n = new DataView(raw).getUint32(0, true);
  const { arrays } = JSON.parse(new TextDecoder().decode(new Uint8Array(raw, 4, n)));
  return (k) => new KIND[arrays[k][0]](raw, 4 + n + arrays[k][1], arrays[k][2]);
}

/** 1つの区画を、下から 敷地・水面・建物・道路 の順に塗る */
function paint(get) {
  const out = new Uint8Array(N * N);
  const kind = get('kind');
  const each = (f) => { for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) f(j * N + i, i * PX + PX / 2, j * PX + PX / 2); };
  const at = (x, z) => kind[Math.round(z) * (SIZE + 1) + Math.round(x)];
  each((o, x, z) => { if (at(x, z) >= 2) out[o] = LOT; });

  const V = get('watV');
  for (let i = 0; i + 5 < V.length; i += 6) {
    const p = Array.from({ length: 6 }, (_, k) => V[i + k] / 100);
    const area = (p[2] - p[0]) * (p[5] - p[1]) - (p[4] - p[0]) * (p[3] - p[1]);
    if (Math.abs(area) < 1e-6) continue;
    const range = (a, b, c) => [Math.max(0, Math.floor(Math.min(a, b, c) / PX)), Math.min(N - 1, Math.floor(Math.max(a, b, c) / PX))];
    const [i0, i1] = range(p[0], p[2], p[4]);
    const [j0, j1] = range(p[1], p[3], p[5]);
    for (let j = j0; j <= j1; j++) for (let u = i0; u <= i1; u++) {
      const [x, z] = [u * PX + PX / 2, j * PX + PX / 2];
      const s = ((x - p[0]) * (p[5] - p[1]) - (p[4] - p[0]) * (z - p[1])) / area;
      const t = ((p[2] - p[0]) * (z - p[1]) - (x - p[0]) * (p[3] - p[1])) / area;
      if (s >= 0 && t >= 0 && s + t <= 1) out[j * N + u] = WATER;
    }
  }

  const B = get('bldg');
  const R = get('rect');
  for (let n = 0, q = 0; n * 9 < B.length; n++) {
    const [x, z, rot] = [B[n * 9] / 100, B[n * 9 + 1] / 100, B[n * 9 + 2] / 5000];
    const [c, s] = [Math.cos(rot), Math.sin(rot)];
    for (let k = B[n * 9 + 4] >> 3; k > 0; k--, q += 4) {
      const [cx, cz, w, d] = [R[q] / 50, R[q + 1] / 50, R[q + 2] / 50, R[q + 3] / 50];
      const [px, pz, reach] = [x + cx * c + cz * s, z - cx * s + cz * c, Math.hypot(w, d) / 2];
      for (let j = Math.max(0, Math.floor((pz - reach) / PX)); j < N && j * PX < pz + reach; j++) for (let i = Math.max(0, Math.floor((px - reach) / PX)); i < N && i * PX < px + reach; i++) {
        const [dx, dz] = [i * PX + PX / 2 - px, j * PX + PX / 2 - pz];
        if (Math.abs(dx * c - dz * s) <= w / 2 && Math.abs(dx * s + dz * c) <= d / 2) out[j * N + i] = HOUSE;
      }
    }
  }
  each((o, x, z) => { if (at(x, z) === ROAD) out[o] = ROAD; });
  return out;
}

const tiles = readdirSync(dir).flatMap((f) => { const m = /^(-?\d+)_(-?\d+)\.bin$/.exec(f); return m ? [[+m[1], +m[2]]] : []; }).sort((a, b) => a[1] - b[1] || a[0] - b[0]);
const data = Buffer.concat(tiles.map(([i, j]) => {
  const p = paint(open(`${i}_${j}.bin`));
  return Buffer.from(Uint8Array.from({ length: p.length / 2 }, (_, k) => p[k * 2] | (p[k * 2 + 1] << 4))); // 1バイトに2マス
}));
let head = JSON.stringify({ unit: PX, n: N, tiles, arrays: { map: ['u1', 0, data.length] } });
while (Buffer.byteLength(head) % 4) head += ' ';
const len = Buffer.alloc(4);
len.writeUInt32LE(Buffer.byteLength(head));
const gz = gzipSync(Buffer.concat([len, Buffer.from(head), data]), { level: 9 });
writeFileSync(`${dir}/map.bin`, gz);
console.log(`${tiles.length} 区画、${(gz.length / 1024).toFixed(0)} KB`);

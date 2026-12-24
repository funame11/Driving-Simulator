import { BufferAttribute, BufferGeometry, type Group, type Material, Mesh } from 'three';
import type { GinzaData } from './ginza-data';
import type { Kit } from './kit';

/** 壁を区切る大きさ [m]。見えない区画を描かずにすむ */
const BLOCK = 120;

/** 近くは色・仕上げ・窓の並びから描き、遠くは写真で見せる街並み。写真から読み取った窓は、別に置いてある */
export function cityWalls(root: Group, k: Kit, d: GinzaData) {
  const { b, m } = k;
  walls(root, m.cityWall(d.pages), d);
  fillers(root, m.cityWindow(true), d);
  const cap = d.get('cap');
  const n = cap.length / 10;
  const at = (c: number, i: number) => cap[c * n + i] * d.unit;
  for (let i = 0; i < n; i++) {
    const [x0, z0, x1, z1, y, h, deep] = [0, 1, 2, 3, 4, 8, 9].map((c) => at(c, i));
    const [r, g, u] = [5, 6, 7].map((c) => Math.round((at(c, i) / 5) * 255));
    b.box(m.solid, (x0 + x1) / 2, y, (z0 + z1) / 2, Math.hypot(x1 - x0, z1 - z0) + 0.2, h, deep, { rot: Math.atan2(z0 - z1, x1 - x0), color: (r << 16) | (g << 8) | u, bottom: true, cast: h > 0.45 });
  }
  clocks(k);
  arch(k);
}

/** 四丁目の時計塔。塔の4面に文字盤を付ける */
function clocks(k: Kit) {
  const face = k.m.sign('tower-clock', 256, 256, (g) => {
    const disc = (r: number, c: string) => { g.fillStyle = c; g.beginPath(); g.arc(128, 128, r, 0, 7); g.fill(); };
    disc(126, '#5d5240');
    disc(116, '#efe9d8');
    g.translate(128, 128);
    g.fillStyle = '#2a2620';
    for (let i = 0; i < 60; i++) {
      g.save();
      g.rotate((i * Math.PI) / 30);
      if (i % 5) g.fillRect(-1.2, -108, 2.4, 6);
      else g.fillRect(i % 15 ? -4 : -7, -106, i % 15 ? 8 : 14, 26);
      g.restore();
    }
    for (const [a, w, l] of [[305, 11, 60], [60, 7, 92]]) { g.save(); g.rotate((a * Math.PI) / 180); g.fillRect(-w / 2, -l, w, l + 14); g.restore(); }
  });
  for (let i = 0; i < 4; i++) {
    const a = 0.764 + (i * Math.PI) / 2;
    k.board(face, -21.9 + Math.sin(a) * 3.12, 35.6, -25.4 + Math.cos(a) * 3.12, a, 3.5, 3.5);
  }
}

/** 四丁目の角の百貨店。角の壁いっぱいのアーチ */
function arch(k: Kit) {
  const face = k.m.sign('corner-arch', 384, 1024, (g, w, h) => {
    const shape = (e: number) => {
      const r = w / 2 - e;
      g.beginPath();
      g.moveTo(e, h);
      g.lineTo(e, e + r);
      g.arc(w / 2, e + r, r, Math.PI, 0);
      g.lineTo(w - e, h);
      g.closePath();
    };
    g.fillStyle = '#6d675d';
    g.fillRect(0, 0, w, h);
    // ひし形の飾り格子
    for (let y = -12; y < h; y += 24) for (let x = (y / 24) % 2 ? 0 : 12; x < w + 12; x += 24) {
      g.fillStyle = (x + y) % 5 ? '#a89d8a' : '#c2b7a2';
      g.beginPath();
      g.moveTo(x, y - 10); g.lineTo(x + 10, y); g.lineTo(x, y + 10); g.lineTo(x - 10, y);
      g.fill();
    }
    shape(44); g.fillStyle = '#3a342c'; g.fill();
    shape(50); g.fillStyle = '#b39c7c'; g.fill();
    shape(76); g.fillStyle = '#57493a'; g.fill();
    shape(82);
    const q = g.createLinearGradient(0, 0, w, h);
    ['#3b3029', '#2a231f', '#372c25', '#1f1a18'].forEach((c, i) => q.addColorStop(i / 3, c));
    g.fillStyle = q;
    g.fill();
    g.clip();
    g.strokeStyle = 'rgba(255,240,215,.13)';
    g.lineWidth = 2;
    for (let y = 60; y < h; y += 74) { g.beginPath(); g.moveTo(0, y); g.lineTo(w, y); g.stroke(); }
    for (let x = 82; x < w; x += 55) { g.beginPath(); g.moveTo(x, 0); g.lineTo(x, h); g.stroke(); }
  });
  k.board(face, 17.2, 4.7, -21.2, -Math.PI / 4 - 0.014, 9.6, 25.4, 0.6);
}

function put(root: Group, material: Material, attrs: Record<string, BufferAttribute>, idx: Uint32Array, cast: boolean) {
  const g = new BufferGeometry();
  for (const [k, a] of Object.entries(attrs)) g.setAttribute(k, a);
  g.setIndex(new BufferAttribute(idx, 1));
  const mesh = new Mesh(g, material);
  mesh.castShadow = cast;
  mesh.receiveShadow = true;
  root.add(mesh);
}

function walls(root: Group, material: Material, d: GinzaData) {
  const step = d.get('wallF');
  const nv = d.get('wallV');
  const nt = d.get('wallT');
  const p = d.get('pos');
  const idx = d.get('idx');
  const face = d.get('face');
  const grid = d.get('faceG');
  const page = d.get('page');
  const puv = d.get('uv');
  const N = p.length / 3;
  const F = face.length / 4;
  const at = (c: number, i: number) => p[c * N + i] * d.unit;
  interface Block { pos: number[]; nor: number[]; uv: number[]; trim: number[]; photo: number[]; skin: number[]; idx: number[] }
  const blocks = new Map<string, Block>();
  let f = 0;
  let v0 = 0;
  let i0 = 0;
  for (let w = 0; w < nv.length; w++) {
    f += step[w];
    const key = `${Math.floor(at(0, v0) / BLOCK)},${Math.floor(at(2, v0) / BLOCK)}`;
    let o = blocks.get(key);
    if (!o) blocks.set(key, (o = { pos: [], nor: [], uv: [], trim: [], photo: [], skin: [], idx: [] }));
    const n = [0, 0, 0];
    for (let i = i0; i < i0 + nt[w] * 3; i += 3) {
      const [a, b, c] = [idx[i], idx[i + 1], idx[i + 2]].map((q) => [at(0, v0 + q), at(1, v0 + q), at(2, v0 + q)]);
      const e = b.map((s, k) => s - a[k]);
      const g = c.map((s, k) => s - a[k]);
      n[0] += e[1] * g[2] - e[2] * g[1];
      n[1] += e[2] * g[0] - e[0] * g[2];
      n[2] += e[0] * g[1] - e[1] * g[0];
    }
    const l = Math.hypot(n[0], n[1], n[2]) || 1;
    const [nx, ny, nz] = n.map((s) => s / l);
    const h = Math.hypot(nx, nz) || 1;
    const [fh, fy, fu, top] = [0, 1, 2, 3].map((c) => grid[c * F + f] * d.unit);
    const base = o.pos.length / 3;
    for (let i = v0; i < v0 + nv[w]; i++) {
      const [x, y, z] = [at(0, i), at(1, i), at(2, i)];
      o.pos.push(x, y, z);
      o.nor.push(nx * 127, ny * 127, nz * 127);
      o.uv.push((x * nz - z * nx) / h - fu, y - fy);
      o.photo.push(puv[i] / 65535, puv[N + i] / 65535, page[w]);
      o.trim.push(face[3 * F + f], fh, top - y);
      o.skin.push(face[f], face[F + f], face[2 * F + f]);
    }
    for (let i = i0; i < i0 + nt[w] * 3; i++) o.idx.push(base + idx[i]);
    v0 += nv[w];
    i0 += nt[w] * 3;
  }
  for (const o of blocks.values()) {
    put(root, material, {
      position: new BufferAttribute(new Float32Array(o.pos), 3),
      normal: new BufferAttribute(new Int8Array(o.nor.map(Math.round)), 3, true),
      at: new BufferAttribute(new Float32Array(o.uv), 2),
      photo: new BufferAttribute(new Float32Array(o.photo), 3),
      trim: new BufferAttribute(new Float32Array(o.trim), 3),
      skin: new BufferAttribute(new Uint8Array(o.skin), 3, true),
    }, new Uint32Array(o.idx), true);
  }
}

/** 写真からは読み取れなかった窓。近くだけに見せる */
function fillers(root: Group, material: Material, d: GinzaData) {
  const P = d.get('fillP');
  const C = d.get('fillC');
  const K = d.get('fillK');
  const W = d.get('fillF');
  const H = d.get('fillH');
  const face = d.get('face');
  const F = face.length / 4;
  const n = K.length;
  const at = (c: number, i: number) => P[c * n + i] * d.unit;
  const blocks = new Map<string, number[]>();
  for (let i = 0; i < n; i++) {
    const key = `${Math.floor(at(0, i) / BLOCK)},${Math.floor(at(2, i) / BLOCK)}`;
    const list = blocks.get(key);
    if (list) list.push(i);
    else blocks.set(key, [i]);
  }
  for (const list of blocks.values()) {
    const N = list.length * 4;
    const pos = new Float32Array(N * 3);
    const nor = new Int8Array(N * 3);
    const uv = new Float32Array(N * 2);
    const span = new Float32Array(N * 2);
    const tone = new Uint8Array(N * 3);
    const skin = new Uint8Array(N * 3);
    const look = new Uint8Array(N);
    const idx = new Uint32Array(list.length * 6);
    list.forEach((i, k) => {
      const [x, y, z, dx, dz, h] = [0, 1, 2, 3, 4, 5].map((c) => at(c, i));
      const w = Math.hypot(dx, dz);
      const nx = -dz / w;
      const nz = dx / w;
      for (let c = 0; c < 4; c++) {
        const j = k * 4 + c;
        const s = c === 1 || c === 2 ? 1 : 0;
        const t = c > 1 ? 1 : 0;
        pos.set([x + dx * s + nx * 0.03, y + h * t, z + dz * s + nz * 0.03], j * 3);
        nor.set([Math.round(nx * 127), 0, Math.round(nz * 127)], j * 3);
        uv.set([w * s, h * t], j * 2);
        span.set([w, h], j * 2);
        look[j] = K[i] + H[i] * 8;
        for (let q = 0; q < 3; q++) {
          tone[j * 3 + q] = C[q * n + i];
          skin[j * 3 + q] = face[q * F + W[i]];
        }
      }
      idx.set([0, 1, 2, 0, 2, 3].map((q) => q + k * 4), k * 6);
    });
    put(root, material, {
      position: new BufferAttribute(pos, 3), normal: new BufferAttribute(nor, 3, true), at: new BufferAttribute(uv, 2), span: new BufferAttribute(span, 2),
      tone: new BufferAttribute(tone, 3, true), skin: new BufferAttribute(skin, 3, true), look: new BufferAttribute(look, 1),
    }, idx, false);
  }
}

import { BufferAttribute, BufferGeometry, Mesh } from 'three';
import type { Kit } from './kit';
import type { Materials } from './materials';
import type { TileData } from './route-data';

/** 写真のある建物を、遠くで見せる写真の壁。近くでは消えて、描いた建物に替わる。ground は建物ごとの地面の高さ */
export function photoWalls(m: Materials, t: TileData, ground: Map<number, number>, skip: Set<number>) {
  const w = t.walls!;
  const [P, U, N, own, count] = ['P', 'U', 'N', 'own', 'count'].map((k) => w.get(k));
  const n = P.length / 3;
  const pos = new Float32Array(n * 3);
  let at = 0;
  const hidden = new Uint8Array(n);
  for (let b = 0; b < own.length; b++) {
    const y = ground.get(own[b]) ?? 0;
    const hide = skip.has(own[b]) ? 1 : 0;
    for (const end = at + count[b]; at < end; at++) {
      hidden[at] = hide;
      pos[at * 3] = P[at * 3] / 100;
      pos[at * 3 + 1] = P[at * 3 + 1] / 100 + y;
      pos[at * 3 + 2] = P[at * 3 + 2] / 100;
    }
  }
  const g = new BufferGeometry();
  g.setAttribute('position', new BufferAttribute(pos, 3));
  g.setAttribute('normal', new BufferAttribute(Int8Array.from(N), 3, true));
  g.setAttribute('uv', new BufferAttribute(Uint16Array.from(U), 2, true));
  g.setIndex(new BufferAttribute(Uint16Array.from(w.get('I')).filter((_, i, a) => !hidden[a[i - (i % 3)]]), 1));
  g.computeBoundingSphere();
  const mesh = new Mesh(g, m.photoWall(w.photo));
  mesh.position.set(t.x0, 0, t.z0);
  mesh.updateMatrix();
  mesh.matrixAutoUpdate = false;
  return mesh;
}

/** 写真のある建物を描くための道具。描いたものは、遠くでは写真に替わって消える */
export const nearKit = (k: Kit): Kit => Object.assign(Object.create(Object.getPrototypeOf(k)), k, { m: k.m.near });

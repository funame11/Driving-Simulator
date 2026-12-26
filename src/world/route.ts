import { BoxGeometry, CircleGeometry, Group, Mesh, Sphere, type Vector3 } from 'three';
import { ColliderGrid, ROAD, type Collider } from '../physics/ground';
import { LaneNet } from '../traffic/lanes';
import { SignalSystem } from '../traffic/signals';
import { still, type P3 } from './builder';
import { getQuality, HAND, mat, type Materials } from './materials';
import { along, loadTile, parseIndex, parseRoofs, type Roofs, type RouteEdge, type RouteSource, type TileData } from './route-data';
import { Field, type Parked, type Tree } from './route-field';
import { routeMap } from './route-map';
import { atStation, EAST, eave, POSTS, WEST, EAST_ZEBRA } from './ayase-site';
import { overSides } from './route-over';
import { realView, routeLatLon } from './real';
import { NO_NAMES, parseNames } from './route-signs';
import { profile, routeLanes } from './route-roads';
import { buildTile, routeSignals, SIGNAL_CELL, type Cycle, type Mouth, type Plan, type TileParts } from './route-tile';
import { WalkMap } from './route-walk';
import type { World } from './types';

/** 読み込み中か、読み込んだ区画 */
interface Slot {
  i: number;
  j: number;
  data: TileData | null;
  parts: TileParts | null;
  grid: ColliderGrid | null;
  /** 区画の中身がすべて入る大きさ */
  bound: Sphere | null;
  work: Generator | null;
  /** 読み込みに失敗し、次に試すまで待つ時刻 */
  retry: number;
  gone: boolean;
}

/** 遠くの土地を敷く、道の高さからの深さ。川底よりも下 [m] */
const BELOW = 15;

const key = (i: number, j: number) => `${i},${j}`;

/** 中の形がすべて入る球 */
function bound(root: Group) {
  const all = new Sphere().makeEmpty();
  const one = new Sphere();
  for (const o of root.children as Mesh[]) {
    if (!o.geometry) continue;
    if (!o.geometry.boundingSphere) o.geometry.computeBoundingSphere();
    all.union(one.copy(o.geometry.boundingSphere!).applyMatrix4(o.matrix));
  }
  return all;
}

/**
 * 関東の実在の街と、そこからつながる幹線道路。広いので、車のまわりの区画だけを取り寄せて作り、離れたら捨てる。
 * 道路の形・標高・建物の位置は国土地理院、車線や橋や信号の情報は OpenStreetMap から tools/route で作った。
 */
export async function buildRoute(m: Materials, src: RouteSource): Promise<World> {
  const ix = await parseIndex(await src.index());
  src.version = ix.v;
  // 名前は飾りなので、取り寄せられなくても街は作る
  const names = await src.names().then(parseNames).then((n) => (n.ref.length === ix.edges.length ? n : NO_NAMES)).catch(() => NO_NAMES);
  // 屋根の形も、なければ平らな屋根で作る
  const shapes: Roofs = await src.roofs().then(parseRoofs).catch(() => new Map());
  const townAt = (edge: number, s: number): [string, string] => {
    const l = names.et[edge];
    const [city = '', town = ''] = (l && names.towns[l[Math.max(0, Math.min(l.length - 1, Math.floor((s / ix.edges[edge].len) * l.length)))]])?.split('|') ?? [];
    return [city, town];
  };
  const number = new Map(ix.edges.map((e, i) => [e, i]));
  m.streamed = true;
  m.town.value = 1;
  const root = still(new Group());
  const size = ix.tile;
  const low = getQuality() === 'low';
  /** 作っておく範囲と、出発や再開を待つ範囲 [m] */
  const REACH = low ? 360 : HAND ? 440 : getQuality() === 'mid' ? 520 : 600;
  /** 離れた区画を捨てるまでの余り */
  const SLACK = HAND ? 60 : 110;
  const FIRST = low ? 160 : 260;
  const exists = new Set(ix.tiles.map(([i, j]) => key(i, j)));
  const shot = new Set((ix.walls ?? []).map(([i, j]) => key(i, j)));
  const slots = new Map<string, Slot>();
  const signals = new SignalSystem();
  const net = new LaneNet();
  const approaches = routeLanes(ix, net, signals);

  // ---- 道からの距離と、道の高さ ----
  const cells = new Map<string, [RouteEdge, number][]>();
  const C = 40;
  for (const e of ix.edges) e.x.forEach((x, i) => {
    const k = key(Math.floor(x / C), Math.floor(e.z[i] / C));
    const l = cells.get(k);
    if (l) l.push([e, i]);
    else cells.set(k, [[e, i]]);
  });
  const nearest = (x: number, z: number, reach: number) => {
    let best = Infinity;
    let hit: [RouteEdge, number] | null = null;
    const [u, v] = [Math.floor(x / C), Math.floor(z / C)];
    for (let i = -reach; i <= reach; i++) for (let j = -reach; j <= reach; j++) for (const c of cells.get(key(u + i, v + j)) ?? []) {
      const d = (c[0].x[c[1]] - x) ** 2 + (c[0].z[c[1]] - z) ** 2;
      if (d < best) [best, hit] = [d, c];
    }
    return { d: Math.sqrt(best), hit };
  };
  const slot = (x: number, z: number) => slots.get(key(Math.floor(x / size), Math.floor(z / size)))?.data ?? null;
  /** データがまだないところでは、いちばん近い道の高さを使う */
  const guess = (x: number, z: number) => {
    for (const r of [1, 4, 12]) {
      const { hit } = nearest(x, z, r);
      if (hit) return hit[0].h[hit[1]];
    }
    return 6;
  };
  const height = (x: number, z: number) => slot(x, z)?.height(x, z) ?? guess(x, z);
  const base = (x: number, z: number) => slot(x, z)?.base(x, z) ?? guess(x, z);

  const mouths = new Map<RouteEdge, Mouth[]>();
  for (const [x, z, , , half] of ix.side) {
    const { d, hit } = nearest(x, z, 1);
    if (!hit || d > 22) continue;
    const [e, i] = hit;
    const list = mouths.get(e) ?? [];
    list.push({ s: e.s[i], side: (x - e.x[i]) * e.nx[i] + (z - e.z[i]) * e.nz[i] > 0 ? 1 : -1, half });
    mouths.set(e, list);
  }
  const water = m.own(mat({ color: 0x35463f, rough: 0.07, metal: 0.1, env: 1.1 }));
  const over = ix.over.map((o) => ({ o, n: overSides(o) }));
  const roofs = new Map<string, [number, number, number][]>();
  for (const o of ix.over) o.x.forEach((x, i) => {
    const q = key(Math.floor(x / C), Math.floor(o.z[i] / C));
    roofs.set(q, [...(roofs.get(q) ?? []), [x, o.z[i], o.w / 2 + 4]]);
  });
  const covered = (x: number, z: number) => {
    if (atStation(x, z)) return true;
    const [u, v] = [Math.floor(x / C), Math.floor(z / C)];
    for (let i = -1; i <= 1; i++) for (let j = -1; j <= 1; j++) for (const [a, b, r] of roofs.get(key(u + i, v + j)) ?? []) if (Math.hypot(a - x, b - z) < r) return true;
    return false;
  };
  const cycle = new Map<RouteEdge, Cycle[]>();
  for (const [i, side, kind, from, to] of ix.cyc ?? []) {
    const e = ix.edges[i];
    if (e) cycle.set(e, [...(cycle.get(e) ?? []), { side: side ? -1 : 1, lane: kind === 1, from, to }]);
  }
  const plan: Plan = {
    cycle, poles: new Map(), roofs: shapes, over, covered, ix, m, water, approaches, mouths, height, base, nearLane: (x, z, r) => net.close(x, z, r),
    nearMain: (x, z) => Math.min(200, nearest(x, z, 3).d),
    toMain: (x, z) => {
      const { d, hit } = nearest(x, z, 3);
      if (!hit || d > 200) return { d: 200, x: x + 200, z, edge: 0 };
      const [e, i] = hit;
      return { d, x: e.x[i], z: e.z[i], edge: (x - e.x[i]) * e.nx[i] + (z - e.z[i]) * e.nz[i] > 0 ? e.L[i] : e.R[i] };
    },
    names, townAt,
    has: (i, j) => exists.has(key(i, j)),
  };
  const { poles, cells: posts } = routeSignals(plan, signals, root, ix.signals);
  const FAR = low ? 400 : HAND ? 500 : 620;
  /** 信号機を選び直した所 */
  const postsAt = { x: Infinity, z: 0 };
  const showSignals = (x: number, z: number) => {
    if (Math.hypot(x - postsAt.x, z - postsAt.z) < 40) return;
    [postsAt.x, postsAt.z] = [x, z];
    signals.focus(x, z, FAR + 60);
    for (const c of posts) c.root.visible = Math.hypot(c.x - x, c.z - z) < FAR + 60 + SIGNAL_CELL * 0.75;
    // 路面の線や側溝は、遠くでは細くて見えないので描かない
    for (const s of slots.values()) {
      if (!s.grid) continue;
      const d = gap(s, x, z);
      for (const o of s.parts!.root.children) {
        const mt = (o as Mesh).material;
        if (mt === m.gutter) o.visible = d < 220;
        else if (mt === m.paint) o.visible = d < 340;
      }
    }
  };
  root.add(signals.buildMesh(), signals.buildWalkers());
  const poleGrid = new ColliderGrid(poles);

  const field = new Field(m, (x, z) => slot(x, z)?.bare(x, z) ? 0 : 1, height);
  root.add(field.root);

  // 作っていない遠くの土地。白く抜けて見えないように、低いところに敷いておく
  const plain = new Mesh(new CircleGeometry(900, 40).rotateX(-Math.PI / 2), m.own(mat({ color: 0x66704f, rough: 1, env: 0.3 })));
  root.add(plain);
  let floor = 0;
  const seen = { x: Infinity, z: 0 };

  const lamps: P3[] = [];
  let lampsChanged = false;
  const drop = (s: Slot) => {
    s.gone = true;
    slots.delete(key(s.i, s.j));
    if (!s.parts) {
      s.data?.photo?.dispose();
      s.data?.walls?.photo.dispose();
      return;
    }
    root.remove(s.parts.root);
    s.parts.root.traverse((o) => (o as Mesh).geometry?.dispose());
    for (const x of s.parts.own) m.drop(x);
    field.changed(false);
    lampsChanged = true;
  };
  /** (x, z) から r [m] までにかかる区画 */
  const around = (x: number, z: number, r: number) => {
    const out: [number, number][] = [];
    for (let i = Math.floor((x - r) / size); i <= Math.floor((x + r) / size); i++) for (let j = Math.floor((z - r) / size); j <= Math.floor((z + r) / size); j++) {
      if (exists.has(key(i, j)) && gap({ i, j }, x, z) <= r) out.push([i, j]);
    }
    return out;
  };
  const gap = (s: { i: number; j: number }, x: number, z: number) => Math.hypot(Math.max(s.i * size - x, 0, x - (s.i + 1) * size), Math.max(s.j * size - z, 0, z - (s.j + 1) * size));

  let busy = 0;
  let failed: unknown = null;
  const pull = async (s: Slot) => {
    busy++;
    try {
      const t = await loadTile(src, s.i, s.j, size, shot.has(key(s.i, s.j)), low || HAND);
      if (s.gone) {
        t.photo?.dispose();
        t.walls?.photo.dispose();
        return;
      }
      s.data = t;
      s.parts = { root: still(new Group()), colliders: [], lamps: [], trees: [], cars: [], own: [] };
      root.add(s.parts.root);
      s.work = buildTile(t, plan, s.parts);
      failed = null;
    } catch (e) {
      failed = e;
      s.retry = performance.now() + 4000;
    } finally {
      busy--;
    }
  };
  /** 足りない区画を取り寄せ、持ち時間 ms のあいだだけ組み立てを進める */
  let want: { i: number; j: number; k: string; d: number }[] = [];
  const wantAt = { x: Infinity, z: 0 };
  /** 近くの区画がまだなら急ぎ、遠くだけなら、滑らかに走れるように少しずつ作る */
  const pace = () => {
    const next = want.find((t) => !slots.get(t.k)?.grid);
    return !next ? 0 : next.d < 200 ? 4 : next.d < 320 ? 2.5 : 1.2;
  };
  const step = (x: number, z: number, ms: number) => {
    // 並べ直しは、少し動くごとでよい
    if (Math.hypot(x - wantAt.x, z - wantAt.z) > 6) {
      [wantAt.x, wantAt.z] = [x, z];
      want = around(x, z, REACH).map(([i, j]) => ({ i, j, k: key(i, j), d: gap({ i, j }, x, z) })).sort((a, b) => a.d - b.d);
      for (const s of [...slots.values()]) if (gap(s, x, z) > REACH + SLACK) drop(s);
    }
    for (const t of want) {
      if (busy >= 4) break;
      let s = slots.get(t.k);
      if (!s) slots.set(t.k, (s = { i: t.i, j: t.j, data: null, parts: null, grid: null, bound: null, work: null, retry: 0, gone: false }));
      else if (s.data || !s.retry || performance.now() < s.retry) continue;
      s.retry = 0;
      void pull(s);
    }
    const end = performance.now() + ms;
    for (const t of want) {
      const s = slots.get(t.k);
      while (s?.work && performance.now() < end) {
        if (!s.work.next().done) continue;
        s.work = null;
        s.grid = new ColliderGrid(s.parts!.colliders);
        s.bound = bound(s.parts!.root);
        field.changed(gap(s, x, z) < 60);
        postsAt.x = Infinity;
        if (s.parts!.lamps.length) lampsChanged = true;
      }
      if (performance.now() >= end) break;
    }
  };
  const done = (x: number, z: number, r: number) => around(x, z, r).every(([i, j]) => !!slots.get(key(i, j))?.grid);

  const near: Collider[] = [];
  const all = <T,>(f: (p: TileParts) => T) => [...slots.values()].flatMap((s) => (s.grid ? [f(s.parts!)] : []));
  let sinceLamps = 0;
  const grid: Pick<ColliderGrid, 'near'> = {
    near(x, z, r, out) {
      poleGrid.near(x, z, r, out);
      for (const s of slots.values()) if (s.grid && gap(s, x, z) < r) out.push(...s.grid.near(x, z, r, near));
      return out;
    },
  };
  const walk = new WalkMap(ix, approaches, signals, grid, (x, z) => !!slots.get(key(Math.floor(x / size), Math.floor(z / size)))?.grid, (x, z, r) => net.close(x, z, r), POSTS, [EAST, WEST].map((x) => [x, eave(x)]), [-9, 0, 9].map((d) => [EAST_ZEBRA[0] + d, EAST_ZEBRA[1] - d * 0.133]));
  let ready: Group | null = null;
  const world: World = {
    id: 'route', name: '関東の街', root, colliders: [], stalls: [], lanes: net, signals, traffic: low ? 26 : 38, roam: low ? 300 : 420, far: FAR, lamps,
    map: routeMap(ix, src),
    place: (x, z) => {
      const { d, hit } = nearest(x, z, 1);
      if (!hit || d > 45) return null;
      const i = number.get(hit[0])!;
      const [city, town] = townAt(i, hit[0].s[hit[1]]);
      const ref = names.ref[i];
      const no = ref && `${ref[0] === 'n' ? '国道' : city.endsWith('区') ? '都道' : '県道'}${ref.slice(1)}号`;
      const name = hit[0].name;
      return { city, town, road: no && name && !name.startsWith('国道') ? `${name}（${no}）` : name || no };
    },
    real: (x, z, yaw) => realView(...routeLatLon(x, z), yaw),
    ground: { height, surface: (x, z) => slot(x, z)?.surface(x, z) ?? ROAD },
    grid, walk,
    outside: (x, z) => !exists.has(key(Math.floor(x / size), Math.floor(z / size))),
    async load(x, z) {
      while (!done(x, z, FIRST)) {
        step(x, z, 40);
        await new Promise((r) => setTimeout(r, 0));
        if (failed) throw failed;
      }
      lampsChanged = true;
      sinceLamps = 9;
      if (shot.size && !ready) {
        // 写真のある建物に初めて近づいたときに止まらないよう、見えない見本を置いて、先にシェーダーを用意させる
        ready = still(new Group());
        ready.visible = false;
        const g = new BoxGeometry();
        g.setAttribute('color', g.getAttribute('normal').clone());
        for (const x of m.wallSamples()) ready.add(new Mesh(g, x));
        root.add(ready);
      }
    },
    follow(x, z) {
      step(x, z, Math.min(low ? 3 : 4, pace()));
      return done(x, z, 24);
    },
    detail(eye: Vector3) {
      const y = guess(eye.x, eye.z) - BELOW;
      // ふだんは少しずつ動かし、遠くへ移ったときは一度に合わせる
      floor = Math.hypot(eye.x - seen.x, eye.z - seen.z) > 40 ? y : Math.min(floor + (y - floor) * 0.02, y + BELOW / 2);
      [seen.x, seen.z] = [eye.x, eye.z];
      plain.position.set(eye.x, floor, eye.z);
      showSignals(eye.x, eye.z);
      field.update(eye, () => all<Tree[]>((p) => p.trees), () => all<Parked[]>((p) => p.cars));
    },
    update(dt) {
      sinceLamps += dt;
      if (!lampsChanged || sinceLamps < 1.5) return;
      sinceLamps = 0;
      lampsChanged = false;
      lamps.length = 0;
      for (const l of all((p) => p.lamps)) lamps.push(...l);
      world.onLamps?.();
    },
    cull(view, near) {
      for (const s of slots.values()) if (s.bound) s.parts!.root.visible = view.intersectsSphere(s.bound) || gap(s, seen.x, seen.z) < near;
    },
    dispose() {
      for (const s of [...slots.values()]) drop(s);
      field.dispose();
    },
    spawns: ix.spawns.map(([name, ei, s, end]) => {
      const e = ix.edges[ei];
      const q = along(e, s);
      const w = profile(e, s, q.car);
      const o = (w.half - w.lane / 2) * (end ? 1 : -1);
      return { name, x: q.x + q.lx * o, z: q.z + q.lz * o, yaw: q.yaw + (end ? 0 : Math.PI) };
    }),
  };
  return world;
}

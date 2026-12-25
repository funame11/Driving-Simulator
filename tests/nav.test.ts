import './canvas';
import { beforeAll, describe, expect, test } from 'vitest';
import { crossings, onRoad, pinAt } from '../src/nav/town';
import { distance, Navigator, sideOf, type News } from '../src/nav/navigator';
import { buildCity } from '../src/world/city';
import { buildGinza } from '../src/world/ginza';
import { parseGinza } from '../src/world/ginza-data';
import { Materials } from '../src/world/materials';
import { buildRoute } from '../src/world/route';
import { parseIndex } from '../src/world/route-data';
import type { World } from '../src/world/types';
import { ginzaBytes } from './ginza-kit';
import { source } from './route-kit';

const worlds: Record<string, World> = {};
beforeAll(async () => {
  worlds.city = buildCity(new Materials());
  worlds.ginza = buildGinza(new Materials(), await parseGinza(ginzaBytes));
  worlds.route = await buildRoute(new Materials(), source);
}, 60000);

const PLACES = ['city', 'ginza', 'route'];

/** 道順の線のとおりに走ったことにする */
function drive(nav: Navigator, from: { x: number; z: number; yaw: number }, v = 10) {
  const news: News[] = [];
  const seen: string[] = [];
  let { x, z, yaw } = from;
  for (let i = 0; i < 60000 && nav.place; i++) {
    news.push(...nav.update(0.1, x, z, yaw, v, 0));
    const p = nav.path;
    if (!p) continue;
    const k = p.s.findIndex((s) => s > nav.s + v * 0.1);
    const q = k < 0 ? p.x.length - 1 : k;
    const g = nav.now;
    if (g && !g.lost && g.move.turn !== 'goal' && g.d < 5) {
      const id = `${g.move.turn}@${g.move.at}`;
      if (seen[seen.length - 1] !== id) seen.push(id);
    }
    const [dx, dz] = [p.x[q] - x, p.z[q] - z];
    const l = Math.hypot(dx, dz);
    if (l > 1e-3) yaw = Math.atan2(-dx, -dz);
    const t = Math.min(1, (v * 0.1) / (l || 1));
    x += dx * t;
    z += dz * t;
  }
  return { news, seen, x, z };
}

describe.each(PLACES)('ナビ：%s', (id) => {
  test('どの出発位置からも、おもな場所へ行ける。道順は車線に沿ってつながる', () => {
    const w = worlds[id];
    const nav = new Navigator(w.lanes!, w.map!);
    const bad: string[] = [];
    const main = w.map!.places.filter((p) => p.main);
    expect(main.length).toBeGreaterThan(2);
    for (const p of main) for (const s of w.spawns) {
      const { path } = nav.preview(p, s.x, s.z, s.yaw);
      if (!path) { bad.push(`${s.name} → ${p.name}`); continue; }
      const n = path.x.length - 1;
      if (Math.hypot(path.x[n] - p.x, path.z[n] - p.z) > p.r + 45) bad.push(`${s.name} → ${p.name} 着く所が遠い`);
      for (let i = 1; i <= n; i++) if (path.s[i] - path.s[i - 1] > 34) bad.push(`${s.name} → ${p.name} ${i} 点目が離れている`);
    }
    expect(bad).toEqual([]);
  }, 60000);

  test('案内のとおりに走ると、曲がるところを知らせてから着く', () => {
    const w = worlds[id];
    const nav = new Navigator(w.lanes!, w.map!);
    const s = w.spawns[0];
    for (const p of w.map!.places.filter((q) => q.main && Math.hypot(q.x - s.x, q.z - s.z) > q.r + 60)) {
      nav.begin(nav.preview(p, s.x, s.z, s.yaw));
      const r = drive(nav, s);
      expect(r.news[r.news.length - 1]?.kind, p.name).toBe('arrive');
      expect(r.news.filter((n) => n.kind === 'reroute').length, p.name).toBe(0);
      // 曲がるところは、どれも手前で声に出している
      expect(r.news.filter((n) => /まもなく、.*(折|方向)/.test(n.voice)).length, p.name).toBeGreaterThanOrEqual(r.seen.filter((q) => !q.startsWith('back')).length);
    }
  }, 60000);

  test('曲がるところを過ぎて道を外れると、新しい道順で案内を続ける', () => {
    const w = worlds[id];
    const nav = new Navigator(w.lanes!, w.map!);
    const s = w.spawns[0];
    const p = w.map!.places.filter((q) => q.main).find((q) => { nav.begin(nav.preview(q, s.x, s.z, s.yaw)); nav.update(0.1, s.x, s.z, s.yaw, 0, 0); return nav.moves.some((m) => m.turn !== 'back'); })!;
    const old = nav.path!;
    // 最初に曲がる交差点の先の、道順にない車線へ
    const m = nav.moves[0];
    const i = old.s.findIndex((q) => q >= m.s0);
    const l = w.lanes!.lanes.filter((q) => q.junction < 0 && q.x.length > 4 && q.x.every((x, k) => old.x.every((u, j) => Math.hypot(u - x, old.z[j] - q.z[k]) > 14)))
      .sort((a, b) => Math.hypot(a.x[0] - old.x[i], a.z[0] - old.z[i]) - Math.hypot(b.x[0] - old.x[i], b.z[0] - old.z[i]))[0];
    const at = { x: l.x[1], z: l.z[1], yaw: Math.atan2(l.x[1] - l.x[2], l.z[1] - l.z[2]) };
    const news: News[] = [];
    for (let k = 0; k < 20; k++) news.push(...nav.update(0.1, at.x, at.z, at.yaw, 8, 0));
    expect(news.map((n) => n.kind)).toContain('reroute');
    expect(nav.path).not.toBe(old);
    expect(nav.now?.lost).toBe(false);
    const r = drive(nav, at);
    expect(r.news[r.news.length - 1]?.kind, p.name).toBe('arrive');
  }, 60000);

  test('道から遠く離れると、戻るまで待つ', () => {
    const w = worlds[id];
    const nav = new Navigator(w.lanes!, w.map!);
    const s = w.spawns[0];
    nav.begin(nav.preview(w.map!.places.find((q) => q.main && Math.hypot(q.x - s.x, q.z - s.z) > q.r + 60)!, s.x, s.z, s.yaw));
    nav.update(0.1, s.x, s.z, s.yaw, 0, 0);
    for (let k = 0; k < 20; k++) nav.update(0.1, s.x + 9000, s.z, s.yaw, 0, 0);
    expect(nav.now?.lost).toBe(true);
    for (let k = 0; k < 20; k++) nav.update(0.1, s.x, s.z, s.yaw, 0, 0);
    expect(nav.now?.lost).toBe(false);
  }, 60000);

  test('地図の道を押すと、道の上の行き先になる。道から遠い所は選べない', () => {
    const map = worlds[id].map!;
    for (const r of map.roads) {
      const k = r.x.length >> 1;
      const p = pinAt(map, r.x[k] + 3, r.z[k] - 2, 20)!;
      expect(p.name).toBeTruthy();
      expect(onRoad(map, p.x, p.z)!.d).toBeLessThan(0.1);
    }
    expect(pinAt(map, 1e6, 1e6, 100)).toBeNull();
  });
});

test('曲がる手前で車線とウインカーを知らせ、ウインカーを出すと消える', () => {
  const w = worlds.ginza;
  const nav = new Navigator(w.lanes!, w.map!);
  const s = w.spawns[0];
  nav.begin(nav.preview(w.map!.places.find((p) => p.name === '三原橋')!, s.x, s.z, s.yaw));
  nav.update(0.1, s.x, s.z, s.yaw, 0, 0);
  expect(nav.now!.move.turn).toBe('right');
  expect(nav.now!.lane).toBe(1); // 左の車線から出発する
  const p = nav.path!;
  const i = p.s.findIndex((q) => q > nav.moves[0].s0 - 20);
  const yaw = Math.atan2(p.x[i - 1] - p.x[i], p.z[i - 1] - p.z[i]);
  nav.update(0.1, p.x[i], p.z[i], yaw, 5, 0);
  expect(nav.now!.lane).toBe(0);
  expect(nav.now!.blink).toBe(sideOf('right'));
  nav.update(0.1, p.x[i], p.z[i], yaw, 5, 1);
  expect(nav.now!.blink).toBe(0);
});

test('距離は、近いと 10 m ごと、遠いと km で表す', () => {
  expect([3, 42, 338, 949, 951, 26720].map(distance)).toEqual(['0 m', '40 m', '340 m', '950 m', '1.0 km', '26.7 km']);
});

test('近くに並ぶ同じ名前の信号は、1つの行き先になる', () => {
  const list = crossings([{ x: 0, z: 0, name: '甲' }, { x: 20, z: 0, name: '甲' }, { x: 500, z: 0, name: '甲' }, { x: 5, z: 5, name: '' }]);
  expect(list.map((p) => [p.name, p.x])).toEqual([['甲', 10], ['甲', 500]]);
});

test('足立〜野田の地図の下絵は、走れる区画をすべて含み、道が車道と重なる', async () => {
  const w = worlds.route;
  const [ix, sheet] = [await parseIndex(await source.index()), await w.map!.sheet!()];
  const at = new Map(sheet.tiles.map(([i, j], k) => [`${i},${j}`, k]));
  const size = sheet.n * sheet.unit;
  expect(size).toBe(ix.tile);
  let [on, all, far] = [0, 0, 0];
  // 道は、下絵のある区画の外へほとんど出ない（端の線がわずかにはみ出すだけ）
  const out = (x: number, z: number) => Math.min(...sheet.tiles.map(([i, j]) => Math.hypot(Math.max(i * size - x, 0, x - (i + 1) * size), Math.max(j * size - z, 0, z - (j + 1) * size))));
  for (const r of w.map!.roads) for (const k of [0, r.x.length >> 1, r.x.length - 1]) far = Math.max(far, out(r.x[k], r.z[k]));
  expect(far).toBeLessThan(1);
  for (const l of w.lanes!.lanes) for (let k = 0; k < l.x.length; k += 3) {
    const [i, j] = [Math.floor(l.x[k] / size), Math.floor(l.z[k] / size)];
    const t = at.get(`${i},${j}`);
    if (t === undefined) continue; // 区画の端を、車線がわずかにかすめる所がある
    const c = t * sheet.n * sheet.n + Math.floor((l.z[k] - j * size) / sheet.unit) * sheet.n + Math.floor((l.x[k] - i * size) / sheet.unit);
    all++;
    if (((sheet.data[c >> 1] >> ((c & 1) * 4)) & 15) === 1) on++;
  }
  expect(on / all).toBeGreaterThan(0.98);
}, 60000);

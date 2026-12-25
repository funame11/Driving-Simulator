import { crossings, type MapSheet, type Place, type TownMap } from '../nav/town';
import { unpack } from './ginza-data';
import { along, type RouteIndex, type RouteSource, type XZ } from './route-data';

/** 一覧の上に出す、おもな場所と、その前にある交差点の名前 */
const MAIN: [name: string, at: string][] = [
  ['綾瀬駅', '綾瀬駅'], ['六町駅', '六町駅前'], ['八潮団地', '八潮団地'], ['そうか公園', 'そうか公園前'], ['レイクタウン', 'レイクタウン'],
  ['越谷総合公園', '越谷総合公園東'], ['松伏記念公園', '松伏記念公園入口'], ['野田橋', '野田橋'],
];

export function routeMap(ix: RouteIndex, src: RouteSource): TownMap {
  const named = ix.nodes.filter((n) => n.signal).map((n) => ({ x: n.x, z: n.z, name: n.name ?? '' }));
  const spots = crossings(ix.nodes.flatMap((n) => (n.name ? [{ x: n.x, z: n.z, name: n.name }] : [])));
  const main = MAIN.flatMap(([name, at]): Place[] => {
    const p = spots.find((s) => s.name === at);
    return p ? [{ ...p, name, main: true }] : [];
  });
  // 交差点に名前がない所は、出発する場所から決める
  for (const [name, spot] of [
    ['清水公園の近く', '清水公園の近くの橋'], ['七光台駅', '七光台駅の前'], ['北千住駅の近く', '北千住駅の近く（国道4号）'], ['梅島', '梅島の環七の手前（国道4号）'],
    ['青井駅の近く', '青井駅の近く'], ['保木間', '保木間（国道4号）'], ['花畑', '花畑'], ['大谷田', '大谷田（環七通り）'],
  ]) {
    const s = ix.spawns.find((q) => q[0] === spot);
    if (!s) continue;
    const q = along(ix.edges[s[1]], s[2]);
    main.push({ name, x: q.x, z: q.z, r: 26, main: true });
  }
  return {
    north: 0,
    roads: ix.edges.map((e) => ({ name: e.name, x: e.x, z: e.z, w: e.car[e.car.length >> 1], big: e.big, ow: !!e.ow })),
    signals: named,
    places: [...main, ...spots.filter((s) => !main.some((m) => m.name === s.name))],
    rails: ix.rail,
    sheet: async () => {
      const { head, get } = await unpack<{ n: number; tiles: XZ[] }>(await src.map());
      return { unit: head.unit, n: head.n, tiles: head.tiles, data: get('map') } satisfies MapSheet;
    },
    credit: '地図：国土地理院の地理院タイルを加工、© OpenStreetMap contributors、国土交通省 PLATEAU',
  };
}

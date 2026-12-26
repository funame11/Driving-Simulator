/** 綾瀬駅の場所。形は landmark-ayase.ts。地図から作る側（tools/route/landmark.py）と同じ場所にする */
export const X0 = -1516;
export const X1 = -1127;
/** 5 本の線路。北から、緩行線の下り・折り返し・上り、快速線の下り・上り */
const XS = [-1530, -1500, -1470, -1440, -1410, -1380, -1350, -1320, -1290, -1260, -1230, -1200, -1170, -1140, -1110];
export const TRACK = [
  [11985.2, 11977.3, 11969.5, 11964.4, 11960, 11956, 11952, 11948.2, 11944.4, 11940.5, 11937, 11933.7, 11929.8, 11926.1, 11922.4],
  [11989.1, 11983.8, 11978.6, 11974.3, 11970.1, 11965.9, 11961.6, 11957.3, 11953.1, 11948.9, 11944.9, 11941.6, 11938.4, 11935.2, 11932.2],
  [11993.3, 11990.1, 11987.6, 11984, 11980.1, 11976.1, 11972.1, 11968.2, 11964.4, 11960.5, 11956.6, 11952.8, 11948.9, 11944.6, 11940.6],
  [12000.5, 11996.7, 11992.7, 11988.8, 11985, 11981.2, 11977.4, 11973.7, 11969.9, 11965.8, 11961.7, 11957.5, 11953.6, 11949.7, 11945.7],
  [12004.5, 12000.5, 11996.6, 11993, 11989.1, 11984.9, 11981.2, 11977.5, 11973.9, 11969.6, 11965.2, 11961, 11957.3, 11953.5, 11949.8],
];
export const lerp = (ys: number[], x: number) => {
  const u = Math.max(0, Math.min(XS.length - 1.001, (x - XS[0]) / 30));
  const i = Math.floor(u);
  return ys[i] + (ys[i + 1] - ys[i]) * (u - i);
};
export const north = (x: number) => lerp(TRACK[0], x);
export const south = (x: number) => lerp(TRACK[4], x);
/** 北のひさしの先。東口では、横断歩道のすぐ手前まで出る */
export const eave = (x: number) => north(x) - 4 - 2 * Math.max(0, Math.min(1, (-1240 - x) / 110));

export const EAST = -1245;
export const WEST = -1498;

/** 東口の前の、信号のない横断歩道の真ん中 */
export const EAST_ZEBRA: [number, number] = [-1241.5, 11930];

/** 待ち合わせなどで、入口のわきに立つ人 [x, z, 向き] */
export const POSTS = ([[EAST, [-13.5, -11.8, -8.2, -5.4, 1.2, 4.6, 5.6, 9.2, 10.4, 13]], [WEST, [-6.8, -5.2, -2.2, 3.4, 4.3, 7.6, 9]]] as [number, number[]][]).flatMap(([x0, list]) => list.map((d, i): [number, number, number] => [x0 + d, eave(x0 + d) - 1.7 + (i % 3) * 0.3, ((i * 2.4) % 1.6) - 0.8]));

/** 駅の高架とひさしの下か。電柱や街路樹を立てない */
export const atStation = (x: number, z: number) => x > X0 && x < X1 && z > eave(x) - 0.6 && z < south(x) + 4;
/** 東口の前。人が渡るので、歩道の柵を置かない */
export const atGate = (x: number, z: number) => Math.abs(x - EAST) < 17 && Math.abs(z - eave(x)) < 5 || Math.abs(x - WEST) < 12 && Math.abs(z - eave(x)) < 6;


/** 実際の同じ場所の写真を見られる、よその地図のページ。画像は取り込まず、運転する人がひらいたときだけ、その会社のページへ行く */
export interface RealView {
  google: string;
  apple: string;
}

/** 緯度と経度、向き（上から見て左回り、北が 0 [rad]）から、道から見た写真のページを作る */
export function realView(lat: number, lon: number, yaw: number): RealView {
  const at = `${lat.toFixed(6)},${lon.toFixed(6)}`;
  const heading = ((Math.round((-yaw * 180) / Math.PI) % 360) + 360) % 360;
  return {
    google: `https://www.google.com/maps/@?api=1&map_action=pano&viewpoint=${encodeURIComponent(at)}&heading=${heading}`,
    apple: `https://maps.apple.com/look-around?coordinate=${at}`,
  };
}

// 街のデータと同じ、北緯 35.87 度・東経 139.84 度を原点にした座標（tools/route/geo.py と同じ計算）
const [LAT0, LON0] = [35.87, 139.84];
const E2 = (2 - 1 / 298.257222101) / 298.257222101;
const S2 = Math.sin((LAT0 * Math.PI) / 180) ** 2;
const KN = ((Math.PI / 180) * 6378137 * (1 - E2)) / (1 - E2 * S2) ** 1.5;
const KE = (((Math.PI / 180) * 6378137) / Math.sqrt(1 - E2 * S2)) * Math.cos((LAT0 * Math.PI) / 180);

export const routeLatLon = (x: number, z: number): [number, number] => [LAT0 - z / KN, LON0 + x / KE];

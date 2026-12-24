import type { Quality } from './world/materials';

export interface Settings {
  car: string;
  color: number;
  place: string;
  spawn: number;
  time: 'day' | 'evening' | 'night';
  weather: 'clear' | 'rain';
  quality: 'auto' | Quality;
  /** キーを押し続けたときに踏み込む深さ */
  keyPedal: number;
  /** 停車中もハンドルを中央へ戻す */
  autoCenter: boolean;
  aids: boolean;
  /** 画面の左右上にドアミラーを表示 */
  sideMirrors: boolean;
  traffic: boolean;
  volume: number;
  /** 発進までの手順を案内する */
  guide: boolean;
  /** エンジンをかけた状態ではじめる */
  ready: boolean;
  fov: number;
  mirror: { left: [number, number]; right: [number, number]; room: [number, number] };
}

export const DEFAULTS: Settings = {
  car: 'compact', color: 0, place: 'school', spawn: 0, time: 'day', weather: 'clear', quality: 'auto', keyPedal: 0.45, autoCenter: false, aids: true,
  sideMirrors: true, traffic: true, volume: 0.7, guide: true, ready: false, fov: 58, mirror: { left: [0, 0], right: [0, 0], room: [0, 0] },
};

const KEY = 'driving-simulator:v1';

export function loadSettings(): Settings {
  try {
    const s = JSON.parse(localStorage.getItem(KEY) ?? '{}');
    return { ...DEFAULTS, ...s, mirror: { ...DEFAULTS.mirror, ...s.mirror } };
  } catch {
    return structuredClone(DEFAULTS);
  }
}

export function saveSettings(s: Settings) {
  try {
    localStorage.setItem(KEY, JSON.stringify(s));
  } catch {
    // 保存できない環境でも、そのまま遊べる
  }
}

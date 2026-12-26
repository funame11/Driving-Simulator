import { PLACES } from './lessons';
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
  /** 走りながら、小さい地図を出す（地図のある場所だけ） */
  miniMap: boolean;
  /** ナビの案内を読み上げる */
  voice: boolean;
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
  sideMirrors: true, traffic: true, miniMap: true, voice: true, volume: 0.7, guide: true, ready: false, fov: 58, mirror: { left: [0, 0], right: [0, 0], room: [0, 0] },
};

const KEY = 'driving-simulator:v1';

export function loadSettings(): Settings {
  try {
    const s = JSON.parse(localStorage.getItem(KEY) ?? '{}');
    const v: Settings = { ...DEFAULTS, ...s, mirror: { ...DEFAULTS.mirror, ...s.mirror } };
    // 一覧にない場所が残っていたら、はじめの場所に戻す
    return PLACES.some((p) => p.id === v.place) ? v : { ...v, place: DEFAULTS.place, spawn: 0 };
  } catch {
    return structuredClone(DEFAULTS);
  }
}

const TRIAL = 'driving-simulator:ginza';

/** 実在の街。メモリーを多く使う */
export const heavy = (place: string) => place === 'ginza' || place === 'route';

/** 実在の街はメモリーを多く使う。開いている間は 'try'、ふつうに閉じたら 'ok' と書いておき、落ちたかどうかを次に開いたときに見分ける */
export function markGinza(v: 'try' | 'ok') {
  try {
    localStorage.setItem(TRIAL, v);
  } catch {
    // 保存できなければ場所も残らないので、くり返し落ちることはない
  }
}

/** 前回、実在の街で落ちていたら、別の場所から始める。くり返し落ちて開けなくなるのを防ぐ。戻り値は画面に出すお知らせ */
export function escapeGinza(s: Settings): string | null {
  if (!heavy(s.place)) return null;
  let was: string | null = null;
  try {
    was = localStorage.getItem(TRIAL);
  } catch {
    return null;
  }
  if (was === 'ok' || (!was && s.place !== 'ginza')) return null;
  const name = s.place === 'ginza' ? '銀座' : '関東の街';
  s.place = DEFAULTS.place;
  s.spawn = 0;
  if (was === 'try') s.quality = 'low';
  saveSettings(s);
  return was === 'try' ? `前回、${name}を開いている間にページが止まったようです。画質を「軽い」にして、教習所から始めます。` : '銀座を軽くしました。念のため、教習所から始めます。';
}

export function saveSettings(s: Settings) {
  try {
    localStorage.setItem(KEY, JSON.stringify(s));
  } catch {
    // 保存できない環境でも、そのまま遊べる
  }
}

import { PLACES } from './lessons';
import { HAND, memory, type Quality } from './world/materials';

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
  car: 'compact', color: 0, place: 'school', spawn: 0, time: 'day', weather: 'clear', quality: HAND ? 'mid' : 'auto', keyPedal: 0.45, autoCenter: false, aids: true,
  sideMirrors: true, traffic: true, miniMap: true, voice: true, volume: 0.7, guide: true, ready: false, fov: 58, mirror: { left: [0, 0], right: [0, 0], room: [0, 0] },
};

const KEY = 'driving-simulator:v1';
const BEGAN = 'driving-simulator:mid';

export function loadSettings(): Settings {
  try {
    const s = JSON.parse(localStorage.getItem(KEY) ?? '{}');
    const v: Settings = { ...DEFAULTS, ...s, mirror: { ...DEFAULTS.mirror, ...s.mirror } };
    // スマホのはじめの画質を「自動」から「標準」に変えた。前の「自動」が残っている端末でも、1回だけ「標準」にする
    if (HAND && !localStorage.getItem(BEGAN)) {
      localStorage.setItem(BEGAN, '1');
      if (v.quality === 'auto') {
        v.quality = 'mid';
        saveSettings(v);
      }
    }
    // 一覧にない場所が残っていたら、はじめの場所に戻す
    return PLACES.some((p) => p.id === v.place) ? v : { ...v, place: DEFAULTS.place, spawn: 0 };
  } catch {
    return structuredClone(DEFAULTS);
  }
}

const TRIAL = 'driving-simulator:trial';
const LEAN = 'driving-simulator:lean';

/** 実在の街。メモリーを多く使う */
export const heavy = (place: string) => place === 'ginza' || place === 'route';

/** メモリーが足りずに、ページごと落ちるかもしれないとき */
export const risky = (s: Settings) => heavy(s.place) || (HAND && s.quality !== 'low');

/** 落ちるかもしれない設定で開いている間は 'try'、ふつうに閉じたら 'ok' と書いておき、落ちたかどうかを次に開いたときに見分ける */
export function markTrial(v: 'try' | 'ok') {
  try {
    localStorage.setItem(TRIAL, v);
  } catch {
    // 保存できなければ場所も残らないので、くり返し落ちることはない
  }
}

const LABEL: Record<Settings['quality'], string> = { auto: '自動', low: '軽い', mid: '標準', high: 'きれい' };

/**
 * 前回落ちていたら、次は落ちにくい設定で始める。くり返し落ちて開けなくなるのを防ぐ。戻り値は画面に出すお知らせ。
 * スマホでは、まず選んだ画質のままメモリーを節約し、それでも落ちたときだけ画質を1つ下げる。実在の街なら別の場所から始める
 */
export function escapeCrash(s: Settings): string | null {
  let crashed = false;
  try {
    memory.lean = HAND && localStorage.getItem(LEAN) === '1';
    crashed = localStorage.getItem(TRIAL) === 'try';
    localStorage.removeItem(TRIAL);
    if (!crashed || !risky(s)) return null;
    if (HAND && !memory.lean) localStorage.setItem(LEAN, '1');
  } catch {
    return null;
  }
  let what = `画質は「${LABEL[s.quality]}」のまま、使うメモリーを減らして`;
  if (HAND && !memory.lean) memory.lean = true;
  else {
    s.quality = HAND && s.quality === 'high' ? 'mid' : 'low';
    what = `画質を「${LABEL[s.quality]}」にして`;
  }
  const name = s.place === 'ginza' ? '銀座' : '関東の街';
  const moved = heavy(s.place);
  if (moved) {
    s.place = DEFAULTS.place;
    s.spawn = 0;
  }
  saveSettings(s);
  return moved ? `前回、${name}を開いている間にページが止まったようです。${what}、教習所から始めます。` : `前回、ページが止まったようです。${what}始めます。`;
}

export function saveSettings(s: Settings) {
  try {
    localStorage.setItem(KEY, JSON.stringify(s));
  } catch {
    // 保存できない環境でも、そのまま遊べる
  }
}

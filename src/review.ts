import type { Look } from './input/controls';
import type { StallResult } from './world/stall';

/** 前回の結果。くらべるために端末に残す */
export interface Past {
  /** 傾きの大きさ [度] */
  tilt: number;
  /** 枠の中央からのずれ [m] */
  off: number;
}

export interface Item {
  ok: boolean;
  text: string;
  note: string;
}

export interface Review {
  title: string;
  lead: string;
  items: Item[];
  past: Past;
}

/** 下がりはじめる前の確認も、この秒数までなら数える */
const BEFORE = 6;

/** 運転中のできごとを、ふりかえりのために数える */
export class DriveLog {
  /** 下がるときに見た方向 */
  seen = { back: false, left: false, right: false };
  /** 下がったあとで前に出た回数 */
  retries = 0;
  /** 走った距離 [m] */
  moved = 0;
  /** うしろ向きに下がったか */
  reversed = false;
  private t = 0;
  private last = { back: -99, left: -99, right: -99 };
  private inR = false;
  private dir = 0;

  /** speed は m/s、うしろ向きがマイナス */
  update(dt: number, speed: number, reverse: boolean, look: Look) {
    this.t += dt;
    this.moved += Math.abs(speed) * dt;
    if (look !== 'none') this.last[look] = this.t;
    if (reverse) for (const k of ['back', 'left', 'right'] as const) if (look === k || (!this.inR && this.t - this.last[k] < BEFORE)) this.seen[k] = true;
    this.inR = reverse;
    if (speed < -0.25) {
      this.dir = -1;
      this.reversed = true;
    } else if (speed > 0.25) {
      if (this.dir < 0) this.retries++;
      this.dir = 1;
    }
  }
}

const cm = (m: number) => Math.round(m * 100);

export function makeReview(log: DriveLog, r: StallResult, contacts: number, past: Past | null, touch: boolean): Review {
  const now: Past = { tilt: Math.abs(r.tilt), off: Math.abs(r.left - r.right) / 2 };
  const items: Item[] = [];
  if (log.reversed) {
    items.push(log.seen.back
      ? { ok: true, text: 'うしろを見て下がった', note: 'バックモニターに映らない所も確かめられました' }
      : { ok: false, text: 'うしろを見ていない', note: touch ? '下がる前に「うしろ」を押して見ましょう' : '下がる前に、X キーでうしろを見ましょう' });
    const miss = [!log.seen.left && '左', !log.seen.right && '右'].filter(Boolean).join('と');
    items.push(miss
      ? { ok: false, text: `${miss}を見ていない`, note: touch ? '枠に入る前に、ミラーを押して見ましょう' : `枠に入る前に、${[!log.seen.left && 'Z', !log.seen.right && 'C'].filter(Boolean).join(' と ')} キーで見ましょう` }
      : { ok: true, text: '左右を見て確かめた', note: 'となりとの間に気を配れています' });
  }
  const cut = log.retries ? `切り返しは${log.retries}回` : '切り返しなし';
  items.push(contacts
    ? { ok: false, text: `${contacts}回ぶつかった`, note: `せまいと感じたら、止まって前に出ましょう。${cut}` }
    : { ok: true, text: 'どこにも当たらなかった', note: cut });
  // よかった点を先に、次の課題をあとに
  items.sort((a, b) => +b.ok - +a.ok);

  const place = now.off < 0.1 ? '左右のすき間がほぼそろっています。' : `${r.left < r.right ? '左' : '右'}に ${cm(now.off)} cm 寄っています。`;
  const lean = now.tilt < 1.5 ? '' : `車が${r.tilt > 0 ? '左' : '右'}へ ${Math.round(now.tilt)}° 傾いています。`;
  let than = '';
  if (past && past.tilt - now.tilt >= 1) than = `前回より傾きが ${Math.round(past.tilt - now.tilt)}° 小さくなりました。`;
  else if (past && past.off - now.off >= 0.05) than = `前回より左右のずれが ${cm(past.off - now.off)} cm 小さくなりました。`;
  return { title: '枠の中に止まれました', lead: place + lean + than, items, past: now };
}

const KEY = 'driving-simulator:record:v1';
const id = (place: string, spot: string) => `${place}/${spot}`;

/** できた練習と、前回の結果 */
export class Records {
  private data: Record<string, Past> = {};
  constructor() {
    try {
      const d: unknown = JSON.parse(localStorage.getItem(KEY) ?? '{}');
      if (d && typeof d === 'object') for (const [k, v] of Object.entries(d)) if (Number.isFinite(v?.tilt) && Number.isFinite(v?.off)) this.data[k] = { tilt: v.tilt, off: v.off };
    } catch {
      // 読めないときは、記録なしではじめる
    }
  }
  get(place: string, spot: string): Past | null {
    return this.data[id(place, spot)] ?? null;
  }
  set(place: string, spot: string, p: Past) {
    this.data[id(place, spot)] = p;
    try {
      localStorage.setItem(KEY, JSON.stringify(this.data));
    } catch {
      // 保存できない環境でも、そのまま遊べる
    }
  }
}

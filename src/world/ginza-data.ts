import { imageFrom } from '../assets';

// 国土交通省 PLATEAU（中央区 2025年度）から tools/ginza で作ったデータ。ビルドすると HTML の中に埋め込まれる。
const files = import.meta.glob('../assets/ginza/*', { eager: true, query: '?inline', import: 'default' }) as Record<string, string>;

type Arr = Uint8Array | Uint16Array | Int16Array | Uint32Array;
const KIND = { u1: Uint8Array, u2: Uint16Array, i2: Int16Array, u4: Uint32Array } as const;

export interface GinzaData {
  /** 建物の写真 */
  pages: HTMLImageElement[];
  /** 座標の1目盛り [m] */
  unit: number;
  get(name: string): Arr;
}

export async function parseGinza(gz: Uint8Array, pages: HTMLImageElement[] = []): Promise<GinzaData> {
  const raw = await new Response(new Blob([gz as BlobPart]).stream().pipeThrough(new DecompressionStream('gzip'))).arrayBuffer();
  const n = new DataView(raw).getUint32(0, true);
  const head = JSON.parse(new TextDecoder().decode(new Uint8Array(raw, 4, n))) as { unit: number; arrays: Record<string, [keyof typeof KIND, number, number]> };
  return {
    pages,
    unit: head.unit,
    get(name) {
      const [kind, at, len] = head.arrays[name];
      return new KIND[kind](raw, 4 + n + at, len);
    },
  };
}

/** 街の形のデータ（圧縮されたまま） */
export function ginzaBytes() {
  const url = Object.entries(files).find(([p]) => p.endsWith('.bin'))![1];
  return Uint8Array.from(atob(url.replace(/^[^,]*,/, '')), (c) => c.charCodeAt(0));
}

let loaded: Promise<GinzaData> | null = null;

/** はじめて銀座をえらんだときに1回だけ読み込む */
export function loadGinza() {
  loaded ??= (async () => {
    const pages = Object.entries(files).filter(([p]) => p.endsWith('.webp')).sort(([a], [b]) => a.localeCompare(b, 'en', { numeric: true }));
    return parseGinza(ginzaBytes(), await Promise.all(pages.map(([, url]) => imageFrom(url))));
  })();
  loaded.catch(() => { loaded = null; });
  return loaded;
}

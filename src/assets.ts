import { DataArrayTexture, LinearFilter, LinearMipmapLinearFilter, NoColorSpace, RepeatWrapping, SRGBColorSpace, Texture, TextureSource } from 'three';

// 写真から作った素材（すべて CC0。出典は README）。1ファイルのビルドでは HTML の中に埋め込まれ、公開サイトでは別のファイルになる。
const urls = import.meta.glob('./assets/*.webp', { eager: true, import: 'default' }) as Record<string, string>;
const images = new Map<string, HTMLImageElement>();
/** 同じ写真を使う材質どうしで、GPU に置く絵を1枚で共有する */
const sources = new Map<string, TextureSource<HTMLImageElement>>();

export async function imageFrom(url: string) {
  const im = new Image();
  im.src = url;
  await im.decode();
  return im;
}

/** 最初に1回だけ、すべての画像を読み込む。失敗した画像は使わずに続ける */
export async function loadAssets() {
  await Promise.all(Object.entries(urls).map(async ([path, url]) => {
    try {
      images.set(path.replace(/^.*\/|\.webp$/g, ''), await imageFrom(url));
    } catch {
      console.warn('画像を読み込めませんでした', path);
    }
  }));
}

export const photoImage = (name: string) => images.get(name) ?? null;

/** 画像からテクスチャを作る。data: 色ではなく数値として扱う（凹凸など） */
export function photo(name: string, data = false): Texture | null {
  const im = images.get(name);
  if (!im) return null;
  const t = new Texture<HTMLImageElement>();
  let from = sources.get(name);
  if (!from) sources.set(name, (from = new TextureSource(im)));
  t.source = from;
  t.colorSpace = data ? NoColorSpace : SRGBColorSpace;
  t.wrapS = t.wrapT = RepeatWrapping;
  // 凹凸の絵は、斜めから見た細かさを控えめにしても違いが分からない
  t.anisotropy = data ? 2 : 8;
  t.needsUpdate = true;
  return t;
}

/**
 * 壁と屋根の質感を、材質ごとに重ねた絵（tools/surface.py）。R 濃淡（0.5 が平均）、G・B 凹凸の右と上の傾き。
 * 画像が読めないときは、模様のない絵にする
 */
export function surfaces(size: number, layers: number): DataArrayTexture {
  const im = images.get('surface');
  const n = im ? size : 1;
  const data = new Uint8Array(n * n * 4 * layers).fill(128);
  if (im) {
    const c = document.createElement('canvas');
    c.width = c.height = n;
    const g = c.getContext('2d', { willReadFrequently: true })!;
    const from = im.naturalWidth;
    for (let k = 0; k < layers; k++) {
      g.drawImage(im, 0, k * from, from, from, 0, 0, n, n);
      const p = g.getImageData(0, 0, n, n).data;
      // 絵の上の端が、いちばん上の段になるようにする
      for (let j = 0; j < n; j++) for (let i = 0, a = j * n * 4, b = (k * n + n - 1 - j) * n * 4; i < n; i++, a += 4, b += 4) {
        const y = 0.299 * p[a] + 0.587 * p[a + 1] + 0.114 * p[a + 2];
        data[b] = y;
        data[b + 1] = 128 + (p[a + 2] - y) / 1.772;
        data[b + 2] = 128 + (p[a] - y) / 1.402;
      }
    }
    c.width = c.height = 0;
  }
  const t = new DataArrayTexture(data, n, n, layers);
  t.wrapS = t.wrapT = RepeatWrapping;
  t.magFilter = LinearFilter;
  t.minFilter = LinearMipmapLinearFilter;
  t.generateMipmaps = true;
  t.anisotropy = 4;
  t.needsUpdate = true;
  return t;
}

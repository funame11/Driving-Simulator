import { NoColorSpace, RepeatWrapping, SRGBColorSpace, Texture, TextureSource } from 'three';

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

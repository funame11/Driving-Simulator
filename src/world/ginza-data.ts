import { SRGBColorSpace, Texture, type WebGLRenderer } from 'three';

// 国土交通省 PLATEAU（中央区 2025年度）から tools/ginza で作ったデータ。ビルドすると HTML の中に埋め込まれる。
const files = import.meta.glob('../assets/ginza/*', { eager: true, query: '?inline', import: 'default' }) as Record<string, string>;

type Arr = Uint8Array | Int8Array | Uint16Array | Int16Array | Uint32Array;
const KIND = { u1: Uint8Array, i1: Int8Array, u2: Uint16Array, i2: Int16Array, u4: Uint32Array } as const;

export interface GinzaData {
  /** 遠くの建物を見せる写真。GPU へ送り終えたもの */
  pages: Texture[];
  /** 座標の1目盛り [m] */
  unit: number;
  get(name: string): Arr;
}

export const gunzip = (gz: Uint8Array) => new Response(new Blob([gz as BlobPart]).stream().pipeThrough(new DecompressionStream('gzip'))).arrayBuffer();

/** 見出し（JSON）と、数の並びをまとめたファイルを開く */
export async function unpack<H>(gz: Uint8Array) {
  const raw = await gunzip(gz);
  const n = new DataView(raw).getUint32(0, true);
  const head = JSON.parse(new TextDecoder().decode(new Uint8Array(raw, 4, n))) as H & { unit: number; arrays: Record<string, [keyof typeof KIND, number, number]> };
  return {
    head,
    get(name: string): Arr {
      const [kind, at, len] = head.arrays[name];
      return new KIND[kind](raw, 4 + n + at, len);
    },
  };
}

export async function parseGinza(gz: Uint8Array, pages: Texture[] = []): Promise<GinzaData> {
  const { head, get } = await unpack(gz);
  return { pages, unit: head.unit, get };
}

const bytes = (url: string) => Uint8Array.from(atob(url.replace(/^[^,]*,/, '')), (c) => c.charCodeAt(0));

/** 街の形のデータ（圧縮されたまま） */
export const ginzaBytes = () => bytes(Object.entries(files).find(([p]) => p.endsWith('.bin'))![1]);

let shape: GinzaData | null = null;

/**
 * 街のデータを読み込む。写真は場所を作るたびに読み直す。
 * すべてを広げたまま持つと数百 MB になり、スマホではページごと落ちるので、1枚ずつ広げて GPU へ送り、すぐに手放す
 */
export async function loadGinza(renderer: WebGLRenderer, half: boolean): Promise<GinzaData> {
  shape ??= await parseGinza(ginzaBytes());
  const list = Object.entries(files).filter(([p]) => p.endsWith('.webp')).sort(([a], [b]) => a.localeCompare(b, 'en', { numeric: true }));
  const pages: Texture[] = [];
  try {
    for (const [, url] of list) {
      const im = await picture(url, half);
      const t = new Texture<ImageBitmap | HTMLCanvasElement>(im);
      t.colorSpace = SRGBColorSpace;
      t.anisotropy = 8;
      t.flipY = false;
      t.needsUpdate = true;
      pages.push(t);
      renderer.initTexture(t);
      if ('close' in im) im.close();
      else im.width = im.height = 0;
    }
  } catch (e) {
    pages.forEach((t) => t.dispose());
    throw e;
  }
  return { ...shape, pages };
}

async function picture(url: string, half: boolean): Promise<ImageBitmap | HTMLCanvasElement> {
  const blob = new Blob([bytes(url)], { type: 'image/webp' });
  try {
    const full = await createImageBitmap(blob);
    if (!half) return full;
    const c = shrink(full, full.width / 2, full.height / 2);
    full.close();
    return c;
  } catch {
    // createImageBitmap が使えないブラウザ
    const im = new Image();
    im.src = url;
    await im.decode();
    const k = half ? 2 : 1;
    return shrink(im, im.width / k, im.height / k);
  }
}

function shrink(im: CanvasImageSource, w: number, h: number) {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  const g = c.getContext('2d')!;
  g.imageSmoothingQuality = 'high';
  g.drawImage(im, 0, 0, w, h);
  return c;
}

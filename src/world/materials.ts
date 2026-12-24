import {
  CanvasTexture, Color, DoubleSide, MeshBasicMaterial, MeshLambertMaterial, MeshStandardMaterial, RepeatWrapping, ShaderChunk, SRGBColorSpace,
  type Material, type Side, type Texture,
} from 'three';

export type Quality = 'low' | 'mid' | 'high';

let quality: Quality = 'mid';
export const setMaterialQuality = (q: Quality) => { quality = q; };
export const getQuality = () => quality;

/** 再現できる乱数（同じ種なら同じ街になる） */
export function rng(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export interface MatOptions {
  color?: number;
  map?: Texture | null;
  rough?: number;
  metal?: number;
  vertexColors?: boolean;
  side?: Side;
  /** 標示など、路面に重ねて描くものの優先度 */
  layer?: number;
  emissive?: number;
  emissiveMap?: Texture;
  transparent?: boolean;
  opacity?: number;
  alphaTest?: number;
  depthWrite?: boolean;
}

export function mat(o: MatOptions): MeshStandardMaterial | MeshLambertMaterial {
  const common = {
    color: o.color ?? 0xffffff,
    map: o.map ?? null,
    vertexColors: o.vertexColors ?? false,
    side: o.side ?? 0,
    emissive: new Color(o.emissive ?? 0),
    emissiveMap: o.emissiveMap ?? null,
    transparent: o.transparent ?? false,
    opacity: o.opacity ?? 1,
    alphaTest: o.alphaTest ?? 0,
    depthWrite: o.depthWrite ?? true,
    polygonOffset: !!o.layer,
    polygonOffsetFactor: -(o.layer ?? 0),
    polygonOffsetUnits: -(o.layer ?? 0) * 2,
  };
  return quality === 'low'
    ? new MeshLambertMaterial(common)
    : new MeshStandardMaterial({ ...common, roughness: o.rough ?? 0.9, metalness: o.metal ?? 0 });
}

export function canvasTexture(w: number, h: number, draw: (g: CanvasRenderingContext2D) => void, repeat = false): CanvasTexture {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  draw(c.getContext('2d')!);
  const t = new CanvasTexture(c);
  t.colorSpace = SRGBColorSpace;
  t.anisotropy = 8;
  if (repeat) t.wrapS = t.wrapT = RepeatWrapping;
  return t;
}

function speckle(g: CanvasRenderingContext2D, s: number, base: string, colors: string[], count: number, size: number, seed: number) {
  const r = rng(seed);
  g.fillStyle = base;
  g.fillRect(0, 0, s, s);
  for (let i = 0; i < count; i++) {
    g.fillStyle = colors[(r() * colors.length) | 0];
    const d = size * (0.5 + r());
    g.fillRect(r() * s, r() * s, d, d);
  }
}

/** 一つの場所で使う材質のまとまり。昼夜・雨の切り替えもここで行う */
export class Materials {
  readonly asphalt;
  readonly grass;
  readonly walk;
  readonly paint;
  /** 色を頂点に持たせた、一般的な部品用 */
  readonly solid;
  readonly foliage;
  /** 葉の束の絵を貼った板 */
  readonly leaves;
  /** 起伏のある地面（色むらを頂点に持つ） */
  readonly terrain;
  readonly glass;
  readonly glow: MeshBasicMaterial;
  private list: Material[] = [];
  private facades = new Map<string, MeshStandardMaterial | MeshLambertMaterial>();
  private signs = new Map<string, Material>();
  night = 0;

  constructor() {
    const asphaltTex = canvasTexture(256, 256, (g) => {
      speckle(g, 256, '#5a5c5f', ['#515356', '#636568', '#4b4d50', '#6b6d70', '#575a5d'], 9000, 1.8, 3);
      const r = rng(8);
      g.globalAlpha = 0.1;
      for (let i = 0; i < 10; i++) {
        g.fillStyle = r() > 0.5 ? '#3c3e40' : '#7a7c7e';
        g.beginPath();
        g.ellipse(r() * 256, r() * 256, 20 + r() * 46, 10 + r() * 30, r() * 3, 0, 7);
        g.fill();
      }
    }, true);
    const grassTex = canvasTexture(256, 256, (g) => speckle(g, 256, '#6d8a4a', ['#5f7c3f', '#7d9a56', '#567338', '#89a45f', '#72884a'], 9000, 2.6, 5), true);
    const walkTex = canvasTexture(128, 128, (g) => {
      speckle(g, 128, '#a9a69f', ['#a19e97', '#b2afa8', '#9c9992'], 900, 2, 9);
      g.strokeStyle = 'rgba(80,78,72,.35)';
      g.lineWidth = 1.5;
      for (let y = 0; y < 128; y += 32) for (let x = 0; x < 128; x += 64) g.strokeRect(x + ((y / 32) % 2) * 32, y, 64, 32);
    }, true);
    this.asphalt = this.own(mat({ map: asphaltTex, rough: 0.94 }));
    this.grass = this.own(mat({ map: grassTex, rough: 1 }));
    this.walk = this.own(mat({ map: walkTex, rough: 0.95 }));
    this.paint = this.own(mat({ vertexColors: true, rough: 0.8, layer: 2 }));
    this.solid = this.own(mat({ vertexColors: true, rough: 0.8 }));
    this.terrain = this.own(mat({ map: grassTex, vertexColors: true, rough: 1 }));
    this.foliage = this.own(mat({ vertexColors: true, rough: 1 }));
    const leafTex = canvasTexture(256, 256, (g) => {
      const r = rng(17);
      for (let i = 0; i < 420; i++) {
        const a = r() * Math.PI * 2;
        const d = Math.sqrt(r()) * 104 * (0.72 + 0.28 * Math.abs(Math.sin(a * 2.5 + 1)));
        const v = Math.round(150 + r() * 105 - (d / 104) * 10);
        g.fillStyle = `rgb(${v - 12 + r() * 20},${v},${v - 34})`;
        g.beginPath();
        g.ellipse(128 + Math.cos(a) * d, 128 + Math.sin(a) * d, 6 + r() * 7, 3.5 + r() * 3.5, r() * 3.2, 0, 7);
        g.fill();
      }
    });
    this.leaves = this.own(mat({ map: leafTex, vertexColors: true, rough: 1, alphaTest: 0.4, side: DoubleSide }));
    // 板の向きではなく、木の丸みに沿った向きで明るさを決める
    this.leaves.onBeforeCompile = (sh) => {
      sh.fragmentShader = sh.fragmentShader.replace('#include <normal_fragment_begin>', ShaderChunk.normal_fragment_begin.replace('gl_FrontFacing ? 1.0 : - 1.0', '1.0'));
    };
    this.glass = this.own(mat({ color: 0x9fc0cc, rough: 0.12, metal: 0.4 }));
    this.glow = this.own(new MeshBasicMaterial({ vertexColors: true, toneMapped: false }));
  }

  own<T extends Material>(m: T): T {
    this.list.push(m);
    return m;
  }

  /** 窓のある壁。夜は一部の窓に明かりがつく */
  facade(kind: 'office' | 'flat' | 'house' | 'shop', seed: number) {
    const key = `${kind}${seed}`;
    let m = this.facades.get(key);
    if (m) return m;
    const cell = 64;
    const n = 4;
    const paint = (g: CanvasRenderingContext2D, lit: boolean) => {
      const r = rng(seed * 77 + 5);
      g.fillStyle = lit ? '#000' : '#fff';
      g.fillRect(0, 0, 256, 256);
      for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) {
        const x = i * cell;
        const y = j * cell;
        const on = r() < 0.42;
        const warm = r() < 0.7 ? '#ffd9a0' : '#e8f0ff';
        const win = (a: number, b: number, w: number, h: number) => {
          g.fillStyle = lit ? (on ? warm : '#000') : ['#566a76', '#627885', '#4a5b66'][(r() * 3) | 0];
          g.fillRect(x + a, y + b, w, h);
          if (!lit) {
            g.fillStyle = 'rgba(255,255,255,.16)';
            g.beginPath();
            g.moveTo(x + a, y + b);
            g.lineTo(x + a + w * 0.6, y + b);
            g.lineTo(x + a, y + b + h * 0.8);
            g.fill();
          }
        };
        if (kind === 'office') win(3, 12, 58, 36);
        else if (kind === 'flat') {
          win(9, 16, 46, 34);
          if (!lit) {
            g.fillStyle = 'rgba(0,0,0,.07)';
            g.fillRect(x + 2, y + 44, 60, 14);
            g.fillStyle = 'rgba(0,0,0,.2)';
            g.fillRect(x + 2, y + 58, 60, 3);
          }
        } else win(16, 18, 32, 28);
      }
    };
    const map = canvasTexture(256, 256, (g) => paint(g, false), true);
    const em = canvasTexture(256, 256, (g) => paint(g, true), true);
    m = this.own(mat({ map, vertexColors: true, emissive: 0xffffff, emissiveMap: em, rough: 0.85 }));
    m.emissiveIntensity = this.night * 0.9;
    m.userData.window = true;
    this.facades.set(key, m);
    return m;
  }

  /** 標識や看板の面 */
  sign(key: string, w: number, h: number, draw: (g: CanvasRenderingContext2D, w: number, h: number) => void) {
    let m = this.signs.get(key);
    if (!m) {
      const map = canvasTexture(w, h, (g) => draw(g, w, h));
      const x = mat({ map, alphaTest: 0.5, side: DoubleSide, emissive: 0xffffff, emissiveMap: map, rough: 0.6 });
      x.emissiveIntensity = 0.12 + this.night * 0.35;
      x.userData.sign = true;
      // 裏から見たら、文字のない灰色の板にする
      x.onBeforeCompile = (sh) => {
        sh.fragmentShader = sh.fragmentShader
          .replace('#include <map_fragment>', '#include <map_fragment>\nif (!gl_FrontFacing) diffuseColor.rgb = vec3(0.32, 0.33, 0.34);')
          .replace('#include <emissivemap_fragment>', '#include <emissivemap_fragment>\nif (!gl_FrontFacing) totalEmissiveRadiance = vec3(0.0);');
      };
      m = this.own(x);
      this.signs.set(key, m);
    }
    return m;
  }

  setMood(night: number, wet: boolean) {
    this.night = night;
    for (const m of this.list) {
      if (!('emissiveIntensity' in m)) continue;
      const x = m as MeshStandardMaterial;
      if (m.userData.window) x.emissiveIntensity = night * 0.9;
      if (m.userData.sign) x.emissiveIntensity = 0.12 + night * 0.35;
    }
    this.asphalt.color.set(wet ? 0x8b9096 : 0xffffff);
    if ('roughness' in this.asphalt) this.asphalt.roughness = wet ? 0.35 : 0.94;
    this.walk.color.set(wet ? 0xb4b6b8 : 0xffffff);
  }

  dispose() {
    for (const m of this.list) {
      for (const k of ['map', 'emissiveMap'] as const) (m as MeshStandardMaterial)[k]?.dispose();
      m.dispose();
    }
  }
}

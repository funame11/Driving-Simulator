import {
  CanvasTexture, Color, DoubleSide, MeshBasicMaterial, MeshLambertMaterial, MeshStandardMaterial, RepeatWrapping, ShaderChunk, SRGBColorSpace, Texture, Vector2,
  type Material, type Side, type WebGLProgramParametersWithUniforms,
} from 'three';
import { photo } from '../assets';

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
  /** 凹凸 */
  normal?: Texture | null;
  bump?: number;
  /** 緑: ざらつき, 青: 金属らしさ */
  surface?: Texture | null;
  /** 空の映り込みの強さ */
  env?: number;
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
    : new MeshStandardMaterial({
      ...common, roughness: o.rough ?? 0.9, metalness: o.metal ?? 0, envMapIntensity: o.env ?? 1,
      normalMap: o.normal ?? null, normalScale: new Vector2(o.bump ?? 1, o.bump ?? 1), roughnessMap: o.surface ?? null, metalnessMap: o.surface ?? null,
    });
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

type Lit = MeshStandardMaterial | MeshLambertMaterial;

/** 地点ごとの座標を使って、材質に模様や汚れを足す。code では vWp（位置）と vWn（向き）が使える */
export function shade(m: Lit, key: string, o: { head?: string; color?: string; rough?: string; uniforms?: Record<string, { value: unknown }> }) {
  const run = (sh: WebGLProgramParametersWithUniforms) => {
    Object.assign(sh.uniforms, o.uniforms);
    sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>\nvarying vec3 vWp;\nvarying vec3 vWn;').replace('#include <project_vertex>', `#include <project_vertex>
      vec4 wp4 = vec4(transformed, 1.0);
      vec3 wn3 = objectNormal;
      #ifdef USE_INSTANCING
        wp4 = instanceMatrix * wp4;
        wn3 = mat3(instanceMatrix) * wn3;
      #endif
      vWp = (modelMatrix * wp4).xyz;
      vWn = mat3(modelMatrix) * wn3;`);
    sh.fragmentShader = sh.fragmentShader.replace('#include <common>', `#include <common>\nvarying vec3 vWp;\nvarying vec3 vWn;\n${NOISE}\n${o.head ?? ''}`);
    if (o.color) sh.fragmentShader = sh.fragmentShader.replace('#include <color_fragment>', `#include <color_fragment>\n${o.color}`);
    if (o.rough) sh.fragmentShader = sh.fragmentShader.replace('#include <roughnessmap_fragment>', `#include <roughnessmap_fragment>\n${o.rough}`);
  };
  m.onBeforeCompile = run;
  m.customProgramCacheKey = () => key;
  return m;
}

const NOISE = `
float h21(vec2 p) { p = fract(p * vec2(123.34, 456.21)); p += dot(p, p + 45.32); return fract(p.x * p.y); }
float vnoise(vec2 p) {
  vec2 i = floor(p); vec2 f = fract(p); f = f * f * (3.0 - 2.0 * f);
  return mix(mix(h21(i), h21(i + vec2(1, 0)), f.x), mix(h21(i + vec2(0, 1)), h21(i + vec2(1, 1)), f.x), f.y);
}`;

/** 遠くの葉が消えてしまわないように、縮小したぶん不透明にする */
const LEAF_ALPHA = `
  #ifdef USE_MAP
    vec2 lp = vMapUv * 512.0;
    float lod = max(0.0, 0.5 * log2(max(dot(dFdx(lp), dFdx(lp)), dot(dFdy(lp), dFdy(lp)))));
    diffuseColor.a *= 1.0 + lod * 0.32;
  #endif`;

/** 一つの場所で使う材質のまとまり。昼夜・雨の切り替えもここで行う */
export class Materials {
  readonly asphalt: Lit;
  readonly grass: Lit;
  readonly walk: Lit;
  readonly paint: Lit;
  /** 色を頂点に持たせた、一般的な部品用 */
  readonly solid: Lit;
  /** 塗装した金属の柱など、少しつやのある部品 */
  readonly metal: Lit;
  /** 塗り壁・サイディング。uv は 1 = 4m */
  readonly wall: Lit;
  readonly concrete: Lit;
  /** 路面のすぐ上に重ねるコンクリートの帯 */
  readonly gutter: Lit;
  readonly roof: Lit;
  readonly bark: Lit;
  readonly foliage: Lit;
  /** 山を覆う森 */
  readonly forest: Lit;
  /** 葉の束の絵を貼った板 */
  readonly leaves: Lit;
  readonly cedar: Lit;
  readonly tuft: Lit;
  /** 起伏のある地面（色むらを頂点に持つ） */
  readonly terrain: Lit;
  readonly glass: Lit;
  readonly glow: MeshBasicMaterial;
  /** 車の塗装と、それ以外の部品 */
  private list: Material[] = [];
  private facades = new Map<string, Lit>();
  private signs = new Map<string, Material>();
  private wet = { value: 0 };
  night = 0;

  constructor() {
    const fine = quality !== 'low';
    const n = (name: string) => (fine ? photo(name, true) : null);
    this.asphalt = this.own(shade(mat({ map: photo('asphalt'), color: photo('asphalt') ? 0xffffff : 0x6a6c6e, normal: n('asphalt-n'), bump: 0.7, rough: 0.92 }), 'asphalt', {
      uniforms: { wet: this.wet },
      head: 'uniform float wet;',
      color: `
        float big = vnoise(vWp.xz * 0.11) * 0.6 + vnoise(vWp.xz * 0.43 + 7.0) * 0.4;
        #ifdef USE_MAP
          diffuseColor.rgb = mix(diffuseColor.rgb, texture2D(map, vMapUv.yx * 0.37 + 0.31).rgb, 0.45);
        #endif
        diffuseColor.rgb *= 0.86 + 0.24 * big;
        float oil = smoothstep(0.72, 0.9, vnoise(vWp.xz * 0.9 + 31.0)) * 0.1;
        diffuseColor.rgb *= (1.0 - oil) * mix(1.0, 0.55, wet);`,
      rough: `
        float pud = smoothstep(0.42, 0.72, vnoise(vWp.xz * 0.33) * 0.7 + vnoise(vWp.xz * 1.7) * 0.3);
        roughnessFactor = mix(roughnessFactor, mix(0.42, 0.06, pud), wet);`,
    }));
    const lawn = `
      #ifdef USE_MAP
        vec3 g2 = texture2D(map, vMapUv.yx * 0.23 + 0.17).rgb;
        diffuseColor.rgb = mix(diffuseColor.rgb, g2 * diffuse, 0.5);
      #endif
      float gb = vnoise(vWp.xz * 0.06) * 0.55 + vnoise(vWp.xz * 0.31 + 3.0) * 0.45;
      diffuseColor.rgb *= mix(vec3(0.82, 0.86, 0.72), vec3(1.18, 1.06, 0.98), gb);`;
    this.grass = this.own(shade(mat({ map: photo('grass'), color: photo('grass') ? 0xd2d2b4 : 0x6d8a4a, rough: 1, env: 0.4 }), 'grass', { color: lawn }));
    this.terrain = this.own(shade(mat({ map: photo('grass'), color: photo('grass') ? 0xffffff : 0x7a9455, vertexColors: true, rough: 1, env: 0.4 }), 'terrain', { color: lawn.replace('* diffuse', '* vColor.rgb') }));
    this.walk = this.own(shade(mat({ map: photo('paver'), color: photo('paver') ? 0xffffff : 0xa9a69f, vertexColors: true, normal: n('paver-n'), rough: 0.9 }), 'walk', {
      uniforms: { wet: this.wet },
      head: 'uniform float wet;',
      color: 'diffuseColor.rgb *= (0.88 + 0.2 * vnoise(vWp.xz * 0.5)) * mix(1.0, 0.68, wet);',
      rough: 'roughnessFactor = mix(roughnessFactor, 0.35, wet);',
    }));
    this.paint = this.own(shade(mat({ map: photo('asphalt'), vertexColors: true, rough: 0.75, layer: 2 }), 'paint', {
      color: `
        // 塗装のかすれ。粒の出っぱったところから剥げていく
        #ifdef USE_MAP
          float gr = texture2D(map, vWp.xz * 0.61).g;
          float worn = smoothstep(0.42, 0.8, vnoise(vWp.xz * 1.3) * 0.62 + vnoise(vWp.xz * 6.0) * 0.38);
          float chip = smoothstep(0.17, 0.2, gr + worn * 0.13 - 0.06) * worn;
          diffuseColor.rgb = vColor.rgb * (0.9 + 0.1 * vnoise(vWp.xz * 3.0)) * (0.8 + gr);
          diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.17), clamp(chip, 0.0, 1.0) * 0.72);
        #endif`,
    }));
    const dust = `
      #ifdef USE_MAP
        vec3 wn = abs(normalize(vWn));
        vec2 du = wn.y > 0.7 ? vWp.xz : wn.x > wn.z ? vWp.zy : vWp.xy;
        vec3 dt = texture2D(map, du * 0.29).rgb;
        diffuseColor.rgb = diffuse * vColor.rgb * (0.42 + dt * 1.28);
      #endif`;
    this.solid = this.own(shade(mat({ map: photo('concrete'), vertexColors: true, rough: 0.82 }), 'solid', { color: dust }));
    this.metal = this.own(mat({ vertexColors: true, rough: 0.42, metal: 0.25 }));
    this.wall = this.own(shade(mat({ map: photo('plaster'), vertexColors: true, rough: 0.86 }), 'wall', {
      color: `
        // 雨だれと、下のほうの汚れ
        float wx = abs(vWn.x) > abs(vWn.z) ? vWp.z : vWp.x;
        float streak = vnoise(vec2(wx * 2.6, vWp.y * 0.22)) * 0.6 + vnoise(vec2(wx * 7.0, vWp.y * 0.35)) * 0.4;
        diffuseColor.rgb *= 0.9 + 0.13 * streak;`,
    }));
    this.concrete = this.own(shade(mat({ map: photo('concrete'), vertexColors: true, rough: 0.9 }), 'solid', { color: dust }));
    this.gutter = this.own(shade(mat({ map: photo('concrete'), vertexColors: true, rough: 0.9, layer: 1 }), 'solid', { color: dust }));
    this.roof = this.own(mat({ map: photo('roof'), vertexColors: true, normal: n('roof-n'), rough: 0.6 }));
    this.bark = this.own(mat({ map: photo('bark'), vertexColors: true, rough: 0.95 }));
    this.foliage = this.own(shade(mat({ map: photo('leafwall'), vertexColors: true, rough: 0.9, env: 0.35 }), 'foliage', {
      color: `
        #ifdef USE_MAP
          vec3 fn = abs(normalize(vWn));
          vec2 fu = fn.y > 0.6 ? vWp.xz : fn.x > fn.z ? vWp.zy : vWp.xy;
          diffuseColor.rgb = diffuse * vColor.rgb * texture2D(map, fu * 0.42).rgb * vec3(1.32, 1.18, 1.3);
        #endif`,
    }));
    this.forest = this.own(shade(mat({ map: photo('leafwall'), vertexColors: true, rough: 1, env: 0.3 }), 'forest', {
      color: `
        // 遠くの山の木々。大きな模様は木の1本ずつ、小さな模様は葉
        #ifdef USE_MAP
          vec3 big = texture2D(map, vWp.xz * 0.045).rgb;
          vec3 small = texture2D(map, vec2(vWp.x + vWp.z, vWp.y + vWp.x * 0.3) * 0.16).rgb;
          float crownS = smoothstep(0.02, 0.2, big.g);
          diffuseColor.rgb = diffuse * vColor.rgb * mix(small, big, 0.5) * (0.4 + 0.75 * crownS) * vec3(1.0, 0.86, 1.05);
          diffuseColor.rgb *= mix(vec3(0.62, 0.8, 0.72), vec3(1.12, 1.05, 0.8), smoothstep(0.35, 0.65, vnoise(vWp.xz * 0.035) * 0.7 + vnoise(vWp.xz * 0.16) * 0.3));
        #endif`,
    }));
    const leafy = (map: Texture | null, key: string) => {
      const m = this.own(mat({ map, vertexColors: true, rough: 0.72, alphaTest: 0.42, side: DoubleSide, env: 0.35 }));
      m.onBeforeCompile = (sh) => {
        sh.fragmentShader = sh.fragmentShader
          // 板の向きではなく、木の丸みに沿った向きで明るさを決める
          .replace('#include <normal_fragment_begin>', ShaderChunk.normal_fragment_begin.replace('gl_FrontFacing ? 1.0 : - 1.0', '1.0'))
          .replace('#include <alphatest_fragment>', `${LEAF_ALPHA}\n#include <alphatest_fragment>`)
          // 日の光が葉を透ける感じ
          .replace('#include <lights_fragment_end>', '#include <lights_fragment_end>\nreflectedLight.indirectDiffuse += diffuseColor.rgb * vec3(0.10, 0.12, 0.03);');
      };
      m.customProgramCacheKey = () => key;
      return m;
    };
    this.leaves = leafy(photo('leaves'), 'leaf');
    this.cedar = leafy(photo('cedar'), 'leaf');
    this.tuft = leafy(photo('tuft'), 'leaf');
    this.glass = this.own(mat({ color: 0x4d6068, rough: 0.06, metal: 0.75 }));
    this.glow = this.own(new MeshBasicMaterial({ vertexColors: true, toneMapped: false }));
  }

  own<T extends Material>(m: T): T {
    this.list.push(m);
    return m;
  }

  /** 写真から作ったビルの壁 */
  facadePhoto(kind: 'brick' | 'column' | 'band' | 'curtain') {
    let m = this.facades.get(kind);
    if (m) return m;
    const fine = quality !== 'low';
    const em = photo(`f-${kind}-e`);
    m = this.own(mat({
      map: photo(`f-${kind}`), vertexColors: true, normal: fine ? photo(`f-${kind}-n`, true) : null, surface: fine ? photo(`f-${kind}-r`, true) : null,
      rough: fine ? 1 : 0.6, metal: fine ? 0.85 : 0, emissive: em ? 0xffffff : 0x000000, emissiveMap: em ?? undefined, env: 1.1,
    }));
    this.lit(m);
    this.facades.set(kind, m);
    return m;
  }

  /** 絵で描いた壁や窓。draw は 'color' 'surface'（緑=ざらつき, 青=金属） 'light'（夜の明かり）の3回呼ばれる */
  painted(key: string, w: number, h: number, draw: (g: CanvasRenderingContext2D, pass: 'color' | 'surface' | 'light') => void) {
    let m = this.facades.get(key);
    if (m) return m;
    const tex = (pass: 'color' | 'surface' | 'light') => {
      const t = canvasTexture(w, h, (g) => {
        if (pass !== 'color') {
          g.fillStyle = pass === 'surface' ? '#00d900' : '#000';
          g.fillRect(0, 0, w, h);
        }
        draw(g, pass);
      }, true);
      if (pass === 'surface') t.colorSpace = '';
      return t;
    };
    m = this.own(mat({ map: tex('color'), vertexColors: true, surface: quality === 'low' ? null : tex('surface'), rough: quality === 'low' ? 0.8 : 1, metal: quality === 'low' ? 0 : 1, emissive: 0xffffff, emissiveMap: tex('light'), env: 1.1 }));
    this.lit(m);
    this.facades.set(key, m);
    return m;
  }

  /** 実在の建物の写真を貼った壁。夜は、暗く写っている窓のところに明かりをともす */
  cityPhoto(im: HTMLImageElement | null) {
    let map: Texture | null = null;
    if (im) {
      // 軽い画質では、半分の大きさにしてメモリーを節約する
      if (quality === 'low') map = canvasTexture(im.width / 2, im.height / 2, (g) => g.drawImage(im, 0, 0, im.width / 2, im.height / 2));
      else {
        map = new Texture(im);
        map.colorSpace = SRGBColorSpace;
        map.anisotropy = 8;
      }
      map.flipY = false;
      map.needsUpdate = true;
    }
    const m = this.own(shade(mat({ map, color: map ? 0xffffff : 0x9a9a98, rough: 0.62, metal: 0.08, env: 0.7, emissive: 0xffffff }), 'city', {
      // 近くで見たときに、ぼやけた写真がのっぺりしないよう、細かいむらを足す
      color: `
        vec2 wq = vec2(abs(vWn.x) > abs(vWn.z) ? vWp.z : vWp.x, vWp.y);
        diffuseColor.rgb *= 0.95 + 0.1 * vnoise(wq * vec2(9.0, 7.0));`,
    }));
    const base = m.onBeforeCompile;
    m.onBeforeCompile = (sh, r) => {
      base.call(m, sh, r);
      sh.fragmentShader = sh.fragmentShader.replace('#include <emissivemap_fragment>', `
        {
          float lum = dot(diffuseColor.rgb, vec3(0.3, 0.6, 0.1));
          vec2 room = floor(wq / vec2(3.2, 3.5));
          float seed = h21(room + floor(abs(vWn.xz) * 7.0));
          float lit = step(0.5, seed) * step(abs(vWn.y), 0.5) * step(3.6, vWp.y);
          vec3 lamp = mix(vec3(1.0, 0.72, 0.42), vec3(0.85, 0.93, 1.0), step(0.72, h21(room + 9.0)));
          // 1部屋を2枚の窓に分け、窓と窓、階と階のあいだは暗く残す
          vec2 win = fract(wq / vec2(1.6, 3.5));
          float glass = smoothstep(0.05, 0.09, win.x) * smoothstep(0.95, 0.91, win.x) * smoothstep(0.24, 0.28, win.y) * smoothstep(0.9, 0.84, win.y);
          float pane = smoothstep(0.15, 0.03, lum) * glass * mix(0.6, 1.0, win.y);
          totalEmissiveRadiance *= lamp * lit * pane * (0.25 + seed * 0.5) + diffuseColor.rgb * vec3(1.0, 0.82, 0.62) * (0.1 + 0.5 * exp(-max(vWp.y, 0.0) / 9.0));
        }`);
    };
    this.lit(m);
    return m;
  }

  private lit(m: Lit) {
    m.userData.window = true;
    m.emissiveIntensity = this.night * 0.9;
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

  /** 路面に貼る絵 */
  decal(key: string, size: number, draw: (g: CanvasRenderingContext2D) => void) {
    let m = this.signs.get(`d:${key}`) as Lit | undefined;
    if (!m) {
      m = this.own(mat({ map: canvasTexture(size, size, draw), vertexColors: true, transparent: true, depthWrite: false, rough: 0.85, layer: 1 }));
      this.signs.set(`d:${key}`, m);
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
    this.wet.value = wet ? 1 : 0;
  }

  dispose() {
    for (const m of this.list) {
      for (const k of ['map', 'emissiveMap', 'normalMap', 'roughnessMap'] as const) (m as MeshStandardMaterial)[k]?.dispose();
      m.dispose();
    }
  }
}

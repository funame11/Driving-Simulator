import {
  CanvasTexture, Color, DoubleSide, MeshBasicMaterial, MeshLambertMaterial, MeshStandardMaterial, RepeatWrapping, ShaderChunk, SRGBColorSpace, Texture, Vector2, Material,
  type Side, type WebGLProgramParametersWithUniforms,
} from 'three';
import { photo } from '../assets';
import { SignSheet } from './sign-sheet';
import { streetSkin, type StreetSkin } from './street-skin';

// 消えているライトや、光の届かない所の計算を飛ばす。前照灯を消していても、重くならない
ShaderChunk.lights_pars_begin = ShaderChunk.lights_pars_begin.replace(/(void getSpotLightInfo\([^)]*\) \{)/, `$1
		if ( spotLight.color == vec3( 0.0 ) ) {
			light.direction = vec3( 0.0, 1.0, 0.0 );
			light.color = vec3( 0.0 );
			light.visible = false;
			return;
		}`);
ShaderChunk.lights_fragment_begin = ShaderChunk.lights_fragment_begin.replace(/(getSpotLightInfo\([\s\S]*?)(RE_Direct\( directLight,)/, '$1if ( directLight.visible ) $2')
  // 太陽と反対を向いた面には光が当たらないので、影も調べない
  .replace(/(getDirectionalLightInfo\( directionalLight, directLight \);)([\s\S]*?)(RE_Direct\( directLight,)/, `$1
		#ifndef USE_CLEARCOAT
			directLight.visible = dot( geometryNormal, directLight.direction ) > 0.0;
		#endif
		$2if ( directLight.visible ) $3`);

// 影のふちのぼかしは、遠くでは1画素より細かくて見えないので、1点だけ調べる
ShaderChunk.shadowmap_pars_fragment = ShaderChunk.shadowmap_pars_fragment.replace(/(float getShadow\( sampler2DShadow [\s\S]*?if \( frustumTest \) \{)([\s\S]*?\) \* 0\.2;)/, `$1
				if ( vViewPosition.z > 45.0 ) {
					shadow = texture( shadowMap, shadowCoord.xyz );
				} else {
				$2
				}`);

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

/** スマホやタブレット。画面が小さく、使えるメモリーも少ない */
export const HAND = typeof matchMedia === 'function' && matchMedia('(pointer: coarse)').matches;
/** タブレットより小さい画面。細かい絵を使っても、違いが見えない */
export const PHONE = HAND && Math.min(screen.width, screen.height) < 600;

/** 前に開いたときページが落ちた端末で、画質を変えずに、さらにメモリーを減らす */
export const memory = { lean: false };
/** 絵の細かさ。スマホの画面では見分けがつかないところまで小さくする */
export const artScale = () => (!HAND ? 1 : memory.lean ? 0.5 : 0.7);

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
  return drawn(c, repeat);
}

function drawn(c: HTMLCanvasElement, repeat = false) {
  const t = new CanvasTexture(c);
  t.colorSpace = SRGBColorSpace;
  t.anisotropy = 8;
  if (repeat) t.wrapS = t.wrapT = RepeatWrapping;
  return t;
}

/** 描き直さない絵。GPU へ送ったら、描いた紙を手放してメモリーを空ける */
function once(t: CanvasTexture) {
  t.onUpdate = () => { t.image.width = t.image.height = 0; };
  return t;
}

export type Lit = MeshStandardMaterial | MeshLambertMaterial;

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
float h21(vec2 p) { p = mod(p, 1024.0); p = fract(p * vec2(123.34, 456.21)); p += dot(p, p + 45.32); return fract(p.x * p.y); }
float vnoise(vec2 p) {
  vec2 i = floor(p); vec2 f = fract(p); f = f * f * (3.0 - 2.0 * f);
  return mix(mix(h21(i), h21(i + vec2(1, 0)), f.x), mix(h21(i + vec2(0, 1)), h21(i + vec2(1, 1)), f.x), f.y);
}`;

/** 写真で見せる割合。近くは 0、遠くは 1。夜は、窓の明かりを描ける 0 のまま */
const FAR = `
uniform float dusk;
float farPhoto(vec3 p) { return smoothstep(85.0, 140.0, distance(p, cameraPosition)) * (1.0 - smoothstep(0.5, 0.9, dusk)); }`;

/** 街の窓ガラスの映り込み。glassy（0..1）を求めたあとの fragment shader に足す。pane は窓1枚ごとに変わる値 */
export const glassFacade = (src: string, pane: string) => src
  // ガラスは1枚ごとにわずかに傾いていて、映り込みが窓ごとにずれる
  .replace('#include <normal_fragment_maps>', `#include <normal_fragment_maps>
    {
      vec2 pane = ${pane};
      vec3 tilt = vec3(h21(pane + 3.0) - 0.5, h21(pane + 17.0) - 0.5, h21(pane + 31.0) - 0.5) * 0.045;
      normal = normalize(normal + mat3(viewMatrix) * tilt * glassy);
    }`)
  // 低い角度の映り込みは、空ではなく向かいの建物になる
  .replace('#include <lights_fragment_maps>', `#include <lights_fragment_maps>
    #if defined(RE_IndirectSpecular) && defined(USE_ENVMAP)
    {
      vec3 back = reflect(normalize(vWp - cameraPosition), inverseTransformDirection(normal, viewMatrix));
      float line = 0.42 + 0.3 * h21(floor(vec2(vWp.x + vWp.z + back.x * 40.0, 1.0) / 9.0));
      radiance *= mix(0.16, 1.0, smoothstep(line - 0.02, line + 0.02, back.y + vWp.y * 0.006));
    }
    #endif`)
  // 軽い画質には空の映り込みがないので、空の明るさだけを足す
  .replace('#include <opaque_fragment>', `
    #if defined(LAMBERT) && NUM_HEMI_LIGHTS > 0
    {
      vec3 ray = normalize(vWp - cameraPosition);
      vec3 face = inverseTransformDirection(normal, viewMatrix);
      float fresnel = 0.05 + 0.6 * pow(1.0 - abs(dot(ray, face)), 3.0);
      outgoingLight += glassy * fresnel * hemisphereLights[0].skyColor * mix(0.05, 0.3, smoothstep(0.3, 0.6, reflect(ray, face).y + vWp.y * 0.006));
    }
    #endif
    #include <opaque_fragment>`);

/** 遠くの葉が消えてしまわないように、縮小したぶん不透明にする */
const LEAF_ALPHA = `
  #ifdef USE_MAP
    vec2 lp = vMapUv * 512.0;
    float lod = max(0.0, 0.5 * log2(max(dot(dFdx(lp), dFdx(lp)), dot(dFdy(lp), dFdy(lp)))));
    diffuseColor.a *= 1.0 + lod * 0.32;
  #endif`;

/** 地面を描く順番。計算の重い地面を、上に立つ物のあとに描くと、隠れる所を計算しなくてすむ */
const FLOOR = 1;
/** その材質の物を描く順番 */
export const orderOf = (m: Material): number => m.userData.order ?? 0;

/** 一つの場所で使う材質のまとまり。昼夜・雨の切り替えもここで行う */
export class Materials {
  readonly asphalt: Lit;
  readonly grass: Lit;
  readonly walk: Lit;
  private pave: Lit | null = null;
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
  /** 路面の文字 */
  readonly texts = new Map<string, Lit>();
  private wet = { value: 0 };
  private dusk = { value: 0 };
  /** 現実の街では 1。舗装をなめらかで濃い色に、白線をはっきりさせる */
  readonly town = { value: 0 };
  night = 0;

  constructor() {
    const fine = quality !== 'low';
    const n = (name: string) => (fine ? photo(name, true) : null);
    this.asphalt = this.own(shade(mat({ map: photo('asphalt'), color: photo('asphalt') ? 0xffffff : 0x6a6c6e, normal: n('asphalt-n'), bump: 0.7, rough: 0.92 }), 'asphalt', {
      uniforms: { wet: this.wet, town: this.town },
      head: 'uniform float wet; uniform float town;',
      color: `
        float big = vnoise(vWp.xz * 0.11) * 0.6 + vnoise(vWp.xz * 0.43 + 7.0) * 0.4;
        #ifdef USE_MAP
          diffuseColor.rgb = mix(diffuseColor.rgb, texture2D(map, vMapUv.yx * 0.37 + 0.31).rgb, 0.45);
        #endif
        // 街の舗装は、粒の目立たない、濃い灰色。タイヤの通るところと補修のむらだけが残る
        diffuseColor.rgb = mix(diffuseColor.rgb * (0.86 + 0.24 * big), mix(vec3(0.062, 0.062, 0.066), diffuseColor.rgb * 0.62, 0.35) * (0.9 + 0.2 * big), town);
        float oil = smoothstep(0.72, 0.9, vnoise(vWp.xz * 0.9 + 31.0)) * 0.1;
        diffuseColor.rgb *= (1.0 - oil) * mix(1.0, 0.55, wet);`,
      rough: `
        if (wet > 0.0) {
          float pud = smoothstep(0.42, 0.72, vnoise(vWp.xz * 0.33) * 0.7 + vnoise(vWp.xz * 1.7) * 0.3);
          roughnessFactor = mix(roughnessFactor, mix(0.42, 0.06, pud), wet);
        }`,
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
      uniforms: { town: this.town },
      head: 'uniform float town;',
      color: `
        // 塗装のかすれ。粒の出っぱったところから剥げていく
        #ifdef USE_MAP
          float gr = texture2D(map, vWp.xz * 0.61).g;
          float worn = smoothstep(0.42, 0.8, vnoise(vWp.xz * 1.3) * 0.62 + vnoise(vWp.xz * 6.0) * 0.38);
          float chip = smoothstep(0.17, 0.2, gr + worn * 0.13 - 0.06) * worn;
          diffuseColor.rgb = vColor.rgb * (0.9 + 0.1 * vnoise(vWp.xz * 3.0)) * mix(0.8 + gr, 0.94 + gr * 0.35, town);
          diffuseColor.rgb = mix(diffuseColor.rgb, vec3(mix(0.17, 0.075, town)), clamp(chip, 0.0, 1.0) * mix(0.72, 0.4, town));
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
    for (const m of [this.asphalt, this.grass, this.terrain, this.walk, this.concrete]) m.userData.order = FLOOR;
    // 模様を位置から決める材質。形に uv を持たせなくてよい
    for (const m of [this.solid, this.concrete, this.gutter, this.paint, this.metal, this.foliage, this.forest, this.glass, this.glow]) m.userData.flat = true;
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
      // 大きな絵は、画面の小さい端末では半分の細かさで描く
      const k = HAND && (w > 1024 || (w === 1024 && (memory.lean || pass !== 'color'))) ? 0.5 : 1;
      const t = canvasTexture(w * k, h * k, (g) => {
        g.scale(k, k);
        if (pass !== 'color') {
          g.fillStyle = pass === 'surface' ? '#00d900' : '#000';
          g.fillRect(0, 0, w, h);
        }
        draw(g, pass);
      }, true);
      if (pass === 'surface') t.colorSpace = '';
      return once(t);
    };
    m = this.own(mat({ map: tex('color'), vertexColors: true, surface: quality === 'low' ? null : tex('surface'), rough: quality === 'low' ? 0.8 : 1, metal: quality === 'low' ? 0 : 1, emissive: 0xffffff, emissiveMap: tex('light'), env: 1.1 }));
    this.lit(m);
    this.facades.set(key, m);
    return m;
  }

  /**
   * 近くは、色と仕上げの種類から目地や階の境目を計算で描き、遠くは写真で見せる壁。
   * 属性 at は壁に沿った長さと高さ [m]、trim は仕上げの種類・階の高さ・上端までの距離、skin は壁の色、photo は写真の位置と番号
   */
  cityWall(pages: Texture[]) {
    for (const t of pages) this.keep(t);
    const grain = this.wall.map;
    const m = this.own(shade(mat({ rough: 0.85, env: 1, emissive: 0xffffff }), 'citywall', {
      uniforms: { grain: { value: grain }, dusk: this.dusk, ...Object.fromEntries(pages.map((t, i) => [`page${i}`, { value: t }])) },
      head: `
        uniform sampler2D grain;
        ${pages.map((_, i) => `uniform sampler2D page${i};`).join(' ')}
        varying vec2 vPhoto; flat varying float vPage;
        ${FAR}
        varying vec2 vAt; varying float vTop; flat varying float vFin; flat varying float vFloor; varying vec3 vSkin;
        float wide(float w, float p) { return min(1.0, 2.0 * w / max(p, 1e-4)); }
        float line(float d, float w, float p) { return clamp((w - d) / max(p, 1e-4) + 0.5, 0.0, 1.0) * wide(w, p); }`,
      // 0 石 1 タイル 2 打放し 3 金属板 4 れんが 5 ガラスの腰壁 6 塗り壁 7 縦のひだ 8 ひし形の格子 9 大きなパネル
      color: `
        int fin = int(vFin + 0.5);
        float up = step(0.5, abs(vWn.y));
        vec2 wq = up > 0.5 ? vWp.xz : vAt;
        vec2 px = vec2(length(vec2(dFdx(wq.x), dFdy(wq.x))), length(vec2(dFdx(wq.y), dFdy(wq.y))));
        vec3 wall = vSkin;
        float glassy = 0.0;
        ${grain ? 'float skin = dot(texture2D(grain, wq * 0.6).rgb, vec3(0.333)) / max(0.05, dot(textureLod(grain, wq * 0.6, 8.0).rgb, vec3(0.333)));' : 'float skin = 1.0;'}
        vec2 unit = fin == 0 ? vec2(1.2, 0.6) : fin == 1 ? vec2(0.3, 0.1) : fin == 2 ? vec2(1.8, 0.9) : fin == 3 ? vec2(1.5, max(1.0, vFloor * 0.5)) : fin == 4 ? vec2(0.24, 0.08) : fin == 5 ? vec2(1.45, 50.0) : fin == 9 ? vec2(2.4, 1.2) : vec2(3.0, max(2.0, vFloor));
        float jw = fin == 1 || fin == 4 ? 0.004 : fin == 3 ? 0.012 : fin == 9 ? 0.022 : fin == 5 ? 0.03 : 0.007;
        vec2 tq = wq / unit;
        if (fin == 0 || fin == 1 || fin == 4) tq.x += 0.5 * mod(floor(tq.y), 2.0);
        vec2 te = min(fract(tq), 1.0 - fract(tq)) * unit;
        float joint = max(line(te.x, jw, px.x), line(te.y, jw, px.y));
        float seen = clamp(1.5 - 2.5 * max(px.x / unit.x, px.y / unit.y), 0.0, 1.0);
        float slab = (h21(floor(tq) + 7.0) - 0.5) * seen;
        if (fin == 7) {
          float s = fract(wq.x / 0.45);
          float k = clamp(1.6 - px.x * 9.0, 0.0, 1.0);
          float gap = smoothstep(0.62, 0.68, s) * smoothstep(1.0, 0.94, s);
          wall *= mix(0.86, mix(1.0, 0.42, gap) * (0.94 + 0.12 * smoothstep(0.0, 0.6, s)), k);
          joint = line(te.y, 0.015, px.y);
        } else if (fin == 8) {
          vec2 q = vec2(wq.x / 1.5 + wq.y / 2.1, wq.x / 1.5 - wq.y / 2.1);
          vec2 e = abs(fract(q) - 0.5);
          float edge = 0.5 - max(e.x, e.y);
          float f = fwidth(q.x);
          float hole = smoothstep(0.14 - f, 0.14 + f, edge) * step(0.35, h21(floor(q) + 3.0));
          wall *= mix(0.9 + 0.16 * h21(floor(q)), 0.34, hole * 0.8);
          joint = clamp((0.03 - edge) / max(f, 1e-4) + 0.5, 0.0, 1.0);
        } else if (fin == 2) {
          vec2 h = abs(fract(wq / vec2(0.6, 0.45)) - 0.5) * vec2(0.6, 0.45);
          joint = max(joint, line(length(h), 0.016, max(px.x, px.y)) * 0.8);
        } else if (fin == 5) {
          wall = mix(wall * 0.42, vec3(0.10, 0.125, 0.145), 0.55);
          glassy = 0.85 * (1.0 - joint);
        }
        wall *= 1.0 + slab * (fin == 4 ? 0.42 : fin == 0 ? 0.13 : fin == 1 ? 0.12 : fin == 5 ? 0.25 : fin == 9 ? 0.2 : 0.05);
        wall *= mix(1.0, skin, fin == 3 || fin == 5 || fin >= 8 ? 0.12 : 0.6);
        // 階の境目の細い出っぱりと、その影
        if (vFloor > 0.5 && (fin <= 1 || fin == 4 || fin == 6)) {
          float fy = mod(wq.y, vFloor);
          wall *= mix(1.0, 1.09, line(abs(fy - 0.06), 0.06, px.y)) * mix(1.0, 0.72, line(abs(vFloor - fy - 0.02), 0.02, px.y));
        }
        // 雨だれは窓の下と笠木の下から
        float streak = vnoise(vec2(wq.x * 2.4, wq.y * 0.2)) * 0.6 + vnoise(vec2(wq.x * 6.5, wq.y * 0.33)) * 0.4;
        wall *= mix(1.0, 0.88 + 0.18 * streak, fin == 5 ? 0.0 : 0.8);
        wall *= mix(1.0, 0.72, line(abs(vTop - 0.42), 0.1, px.y)) * (0.8 + 0.2 * smoothstep(0.0, 5.0, vWp.y));
        diffuseColor.rgb = up > 0.5 ? vSkin * (0.85 + 0.3 * vnoise(vWp.xz * 0.6)) * skin : wall * 1.1 * (1.0 - 0.42 * joint);
        glassy *= 1.0 - up;
        // 遠くは写真に溶けるように替える。8 を足してある番号は、窓を別に作ってある壁
        if (${pages.length ? 'vPage < 100.0' : 'false'}) {
          float far = farPhoto(vWp);
          vec2 gx = dFdx(vPhoto), gy = dFdy(vPhoto);
          if (far > 0.0) {
            int pg = int(mod(vPage, 8.0) + 0.5);
            vec3 ph = vec3(0.0);
            ${pages.map((_, i) => `if (pg == ${i}) ph = textureGrad(page${i}, vPhoto, gx, gy).rgb;`).join(' ')}
            float mirror = (1.0 - step(7.5, vPage)) * (1.0 - up) * smoothstep(0.17, 0.07, dot(ph, vec3(0.3, 0.6, 0.1)) + 0.5 * max(0.0, ph.r - ph.b));
            diffuseColor.rgb = mix(diffuseColor.rgb, ph * mix(1.0, 0.72, mirror), far);
            glassy = mix(glassy, mirror, far);
          }
        }`,
      rough: 'roughnessFactor = mix(fin == 1 ? 0.45 : fin == 3 || fin >= 7 ? 0.42 : 0.86, 0.07, glassy);',
    }));
    const base = m.onBeforeCompile;
    m.onBeforeCompile = (sh, r) => {
      base.call(m, sh, r);
      sh.vertexShader = sh.vertexShader
        .replace('#include <common>', '#include <common>\nattribute vec2 at; attribute vec3 trim; attribute vec3 skin; attribute vec3 photo;\nvarying vec2 vPhoto; flat varying float vPage;\nvarying vec2 vAt; varying float vTop; flat varying float vFin; flat varying float vFloor; varying vec3 vSkin;')
        .replace('#include <begin_vertex>', '#include <begin_vertex>\nvAt = at; vPhoto = photo.xy; vPage = photo.z; vFin = trim.x; vFloor = trim.y; vTop = trim.z; vSkin = skin * skin;');
      sh.fragmentShader = glassFacade(sh.fragmentShader, 'floor(tq)').replace('#include <emissivemap_fragment>', `
        totalEmissiveRadiance *= diffuseColor.rgb * vec3(1.0, 0.82, 0.62) * (0.07 + 0.4 * exp(-max(vWp.y, 0.0) / 8.0));`);
    };
    this.lit(m);
    return m;
  }

  /**
   * 写真から位置を読み取って作り直した窓。1枚の四角の中に、壁の厚み・枠・桟・ブラインド・映り込みを計算で描く。
   * uv は左下からの長さ [m]、属性 span は窓の幅と高さ、tone は窓の色、skin は壁の色
   */
  cityWindow(fade = false) {
    // fade：写真からは読み取れず、描き足した窓。遠くでは写真が見えるように消す
    const m = this.own(shade(mat({ rough: 0.5, env: 1, emissive: 0xffffff, layer: fade ? 2 : 1, transparent: fade }), fade ? 'citywin-fade' : 'citywin', {
      uniforms: { dusk: this.dusk },
      head: `
        ${FAR}
        flat varying float vHide;
        varying vec2 vAt; flat varying vec2 vSpan; flat varying vec3 vTone; flat varying vec3 vSkin; flat varying float vId; flat varying float vLook;
        // 太さ w の線。遠くで細くなりすぎたら、そのぶん薄くする
        float bar(float d, float w, float f) { return clamp((w - abs(d)) / max(f, 1e-4) + 0.5, 0.0, 1.0) * min(1.0, 2.0 * w / max(f, 1e-4)); }`,
      color: `
        ${fade ? 'diffuseColor.a = 1.0 - vHide * farPhoto(vWp); if (diffuseColor.a < 0.01) discard;' : ''}
        vec3 wn = normalize(vWn);
        vec3 look = normalize(vWp - cameraPosition);
        vec2 slope = vec2(dot(look, vec3(wn.z, 0.0, -wn.x)), look.y) / max(0.08, -dot(look, wn));
        vec2 px = vec2(length(vec2(dFdx(vAt.x), dFdy(vAt.x))), length(vec2(dFdx(vAt.y), dFdy(vAt.y))));
        float near = clamp(1.6 - 14.0 * max(px.x, px.y), 0.0, 1.0);
        float deep = min(0.16, min(vSpan.x, vSpan.y) * 0.16) * near;
        vec2 q = vAt + slope * deep;                       // 奥まったガラス面での位置
        vec2 gap = min(q, vSpan - q);
        float side = step(min(gap.x, gap.y), 0.0);          // 壁の厚みの部分
        // vLook：0 ふつうの窓 1 横に続く窓 2 全面ガラス 3 縦の柱が並ぶ窓
        float cols = max(1.0, floor(vSpan.x / (vLook > 2.5 ? 1.5 : vLook > 0.5 ? 1.45 : 1.25) + 0.4));
        vec2 cell = vec2(vSpan.x / cols, vSpan.y);
        float ci = clamp(floor(q.x / cell.x), 0.0, cols - 1.0);
        float seed = h21(vec2(ci * 3.7 + 1.0, vId * 0.37));
        float inx = q.x - ci * cell.x;
        float fw = clamp(min(vSpan.x, vSpan.y) * 0.05, 0.03, 0.06);
        float frame = max(max(bar(gap.x, fw, px.x), bar(gap.y, fw, px.y)), cols > 1.0 ? bar(min(inx, cell.x - inx), fw * 0.55, px.x) : 0.0);
        if (vSpan.y > 1.9) frame = max(frame, bar(q.y - vSpan.y * 0.72, fw * 0.6, px.y));
        if (vSpan.y > 1.1 && vSpan.y <= 1.9 && cols == 1.0 && vSpan.x > 0.9) frame = max(frame, bar(q.x - vSpan.x * 0.5, fw * 0.6, px.x));
        // 縦の柱。手前に出ているので、奥まる前の位置で決める
        float cx = abs(vAt.x - (floor(vAt.x / cell.x) + 0.5) * cell.x);
        float fin = vLook > 2.5 ? clamp((cx - cell.x * 0.29) / max(px.x, 1e-4) + 0.5, 0.0, 1.0) : 0.0;
        side = max(side * (1.0 - fin), 0.0);
        frame *= (1.0 - side) * (1.0 - fin);
        float wallL = dot(vSkin, vec3(0.3, 0.6, 0.1));
        vec3 steel = wallL < 0.12 ? vec3(0.05) : mix(vec3(0.30, 0.31, 0.32), vSkin, 0.35);
        // 部屋の中：上は天井、下は暗い床。ところどころブラインドが下りている
        float hy = clamp(q.y / vSpan.y, 0.0, 1.0);
        float blind = step(0.52, seed) * smoothstep(0.0, 0.02, hy - (1.0 - fract(seed * 13.0) * 0.95));
        vec3 room = vTone * mix(0.42, 0.75, hy * hy) * (0.8 + 0.4 * fract(seed * 31.0));
        float slat = mix(0.86, 0.72 + 0.28 * smoothstep(0.1, 0.5, abs(fract(q.y / 0.09) - 0.5)), clamp(1.0 - px.y * 22.0, 0.0, 1.0));
        room = mix(room, mix(vTone, vec3(0.42, 0.42, 0.40), 0.45) * slat, blind * 0.75);
        // 上と左右の縁が落とす影
        float dark = mix(0.55, 1.0, smoothstep(0.0, 0.35, gap.y + step(q.y, vSpan.y * 0.5))) * mix(0.8, 1.0, smoothstep(0.0, 0.15, gap.x));
        vec3 cut = vSkin * (q.y < 0.0 ? 1.08 : q.y > vSpan.y ? 0.42 : 0.7);
        diffuseColor.rgb = mix(mix(mix(room * dark, steel * dark, frame), cut, side), vSkin * (0.92 + 0.16 * smoothstep(cell.x * 0.29, cell.x * 0.34, cx)), fin);
        float glassy = (1.0 - frame) * (1.0 - side) * (1.0 - fin);`,
      rough: 'roughnessFactor = mix(0.55, blind > 0.5 ? 0.16 : 0.05, glassy);',
    }));
    const base = m.onBeforeCompile;
    m.onBeforeCompile = (sh, r) => {
      base.call(m, sh, r);
      sh.vertexShader = sh.vertexShader
        .replace('#include <common>', '#include <common>\nattribute vec2 at; attribute vec2 span; attribute vec3 tone; attribute vec3 skin; attribute float look;\nvarying vec2 vAt; flat varying vec2 vSpan; flat varying vec3 vTone; flat varying vec3 vSkin; flat varying float vId; flat varying float vLook; flat varying float vHide;')
        .replace('#include <begin_vertex>', '#include <begin_vertex>\nvAt = at; vSpan = span; vTone = tone * tone; vSkin = skin * skin; vId = float(gl_VertexID / 4); vHide = step(7.5, look); vLook = look - 8.0 * vHide;');
      sh.fragmentShader = glassFacade(sh.fragmentShader, 'vec2(ci, vId * 0.31)').replace('#include <emissivemap_fragment>', `
        {
          // 階ごとにまとまって明かりがつく
          float floorLit = h21(vec2(floor(vId / 5.0), 3.0));
          float on = step(0.45, seed * 0.55 + floorLit * 0.6);
          vec3 lamp = mix(vec3(1.0, 0.76, 0.48), vec3(0.88, 0.95, 1.0), step(0.45, floorLit));
          float strips = 0.55 + 0.45 * smoothstep(0.5, 1.0, hy);
          totalEmissiveRadiance *= lamp * on * glassy * strips * (0.22 + 0.4 * fract(seed * 7.0)) * mix(1.0, 0.7 * slat, blind) + diffuseColor.rgb * side * 0.2;
        }`);
    };
    this.lit(m);
    return m;
  }

  private lit(m: Lit) {
    m.userData.window = true;
    m.emissiveIntensity = this.night * 0.9;
  }

  private skin: StreetSkin | null = null;
  private nearSkin: StreetSkin | null = null;
  /** 街並みの細かい壁・窓・店・小物・汚れの材質 */
  street(): StreetSkin {
    return (this.skin ??= streetSkin(this, { dusk: this.dusk }, HAND));
  }

  /** 四角いコンクリートの板を並べた歩道。1 = 3.2m */
  get slabs() {
    if (this.pave) return this.pave;
    const map = canvasTexture(512, 512, (g) => {
      const r = rng(41);
      const n = 8;
      const s = 512 / n;
      g.fillStyle = '#7f7d77';
      g.fillRect(0, 0, 512, 512);
      for (let j = 0; j < n * 2; j++) for (let i = -1; i < n; i++) {
        const v = 172 + r() * 26;
        g.fillStyle = r() < 0.12 ? `rgb(${v - 4},${v - 20},${v - 30})` : `rgb(${v},${v - 2},${v - 7})`;
        g.fillRect(i * s + (j % 2) * (s / 2) + 1, (j * s) / 2 + 1, s - 2, s / 2 - 2);
      }
      for (let i = 0; i < 6000; i++) { g.fillStyle = r() < 0.5 ? 'rgba(0,0,0,.07)' : 'rgba(255,255,255,.07)'; g.fillRect(r() * 512, r() * 512, 2, 2); }
    }, true);
    this.pave = this.own(shade(mat({ map, vertexColors: true, rough: 0.92 }), 'slabs', {
      uniforms: { wet: this.wet },
      head: 'uniform float wet;',
      color: 'diffuseColor.rgb *= (0.8 + 0.3 * vnoise(vWp.xz * 0.23) + 0.08 * vnoise(vWp.xz * 2.1)) * mix(1.0, 0.68, wet);',
      rough: 'roughnessFactor = mix(roughnessFactor, 0.35, wet);',
    }));
    return this.pave;
  }

  /** 標識や看板の面 */
  sign(key: string, w: number, h: number, draw: (g: CanvasRenderingContext2D, w: number, h: number) => void) {
    let m = this.signs.get(key);
    if (!m) {
      m = this.streamed ? this.board(canvasTexture(w, h, (g) => draw(g, w, h))) : this.sheet.add(w, h, draw);
      this.signs.set(key, m);
    }
    return m;
  }

  /** 走りながら街を足していく場所。看板の絵を先にまとめておけないので、1枚ずつの材質にする */
  streamed = false;
  private sheet = new SignSheet((c) => this.board(drawn(c)), artScale());

  /** 文字の書いてある板の材質 */
  board(map: CanvasTexture) {
    once(map);
    const x = mat({ map, alphaTest: 0.5, side: DoubleSide, emissive: 0xffffff, emissiveMap: map, rough: 0.6 });
    x.emissiveIntensity = 0.12 + this.night * 0.35;
    x.userData.sign = true;
    // 裏から見たら、文字のない灰色の板にする
    x.onBeforeCompile = (sh) => {
      sh.fragmentShader = sh.fragmentShader
        .replace('#include <map_fragment>', '#include <map_fragment>\nif (!gl_FrontFacing) diffuseColor.rgb = vec3(0.32, 0.33, 0.34);')
        .replace('#include <emissivemap_fragment>', '#include <emissivemap_fragment>\nif (!gl_FrontFacing) totalEmissiveRadiance = vec3(0.0);');
    };
    return this.own(x);
  }

  /** 航空写真を色のもとにした地面。近くでは、草か土かに合わせて細かい模様を足す */
  /** 遠くで見せる、建物の写真の壁。描いた建物の上に少しずつ重なり、重なりきると描いたほうが消える */
  photoWall(photoMap: Texture) {
    const m = shade(mat({ map: photoMap, rough: 0.9, env: 0.6, transparent: true }), 'photo-wall', { uniforms: { dusk: this.dusk }, head: FAR, color: 'diffuseColor.a = farPhoto(vWp); if (diffuseColor.a < 0.01) discard;' });
    const base = m.onBeforeCompile;
    m.onBeforeCompile = (sh, r) => {
      base(sh, r);
      // 描いた壁やベランダより手前にあるものとして重ねる
      sh.vertexShader = sh.vertexShader.replace('#include <project_vertex>', `#include <project_vertex>
        vec4 lead = projectionMatrix * vec4(mvPosition.xyz * (1.0 - min(0.5, 2.6 / length(mvPosition.xyz))), 1.0);
        if (gl_Position.w > 0.1 && lead.w > 0.1) gl_Position.z = lead.z / lead.w * gl_Position.w;`);
    };
    return m;
  }

  private nears = new Map<Material, Material>();
  private nearSelf: Materials | null = null;
  /** 同じ材質で、遠くでは写真の壁に替わって消えるもの */
  get near(): Materials {
    const swap = (v: unknown): unknown => (v instanceof Material ? this.fading(v) : v && v === this.skin ? (this.nearSkin ??= Object.fromEntries(Object.entries(this.skin!).map(([k, m]) => [k, this.fading(m)])) as unknown as StreetSkin) : v);
    return (this.nearSelf ??= new Proxy(this, {
      get: (o, k) => {
        const v = Reflect.get(o, k, o) as unknown;
        return typeof v === 'function' ? (...a: unknown[]) => swap((v as (...a: unknown[]) => unknown).apply(o, a)) : swap(v);
      },
    }));
  }

  private fading(src: Material) {
    let m = this.nears.get(src);
    if (m) return m;
    m = src.clone();
    m.onBeforeCompile = (sh, r) => {
      src.onBeforeCompile(sh, r);
      sh.uniforms.duskNear = this.dusk;
      sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>\nvarying vec3 vNearP;').replace('#include <project_vertex>', '#include <project_vertex>\nvNearP = (modelMatrix * vec4(transformed, 1.0)).xyz;');
      sh.fragmentShader = sh.fragmentShader.replace('#include <common>', `#include <common>\nvarying vec3 vNearP;\n${FAR.replace(/dusk/g, 'duskNear').replace('farPhoto', 'farNear')}`)
        .replace('#include <clipping_planes_fragment>', '#include <clipping_planes_fragment>\nif (farNear(vNearP) > 0.995) discard;');
    };
    m.customProgramCacheKey = () => `${src.customProgramCacheKey()}|near`;
    this.nears.set(src, m);
    return this.own(m);
  }

  /** 写真のある建物に使う材質の見本。先にシェーダーを用意しておくために使う */
  wallSamples(): Material[] {
    const { near } = this;
    const blank = canvasTexture(4, 4, () => {});
    const list: Material[] = [near.solid, near.metal, near.wall, near.glass, near.roof, ...Object.values(near.street()), ...Object.values(this.street()), this.own(this.photoWall(blank))];
    const [facade] = this.facades.values();
    const sign = [...this.signs].find(([k]) => !k.startsWith('d:'))?.[1];
    for (const m of [facade, sign]) if (m) list.push(this.fading(m as Lit));
    return list;
  }

  land(photoMap: Texture) {
    const [grass, soil] = [photo('grass'), photo('concrete')];
    this.landMaps ??= [grass, soil, photo('asphalt')].map((t) => t && this.keep(t));
    const m = mat({ map: photoMap, rough: 1, env: 0.4 });
    m.userData.order = FLOOR;
    if (this.landMaps[0] && this.landMaps[1]) shade(m, 'land', {
      uniforms: { wet: this.wet, tGrass: { value: this.landMaps[0] }, tSoil: { value: this.landMaps[1] }, tTar: { value: this.landMaps[2] } },
      head: 'uniform float wet; uniform sampler2D tGrass; uniform sampler2D tSoil; uniform sampler2D tTar;',
      color: `
        {
          float near = 1.0 - smoothstep(25.0, 110.0, distance(vWp, cameraPosition));
          vec3 base = diffuseColor.rgb;
          // 近くでは写真のぼやけた模様が目立つので、ならした色を混ぜる
          base = mix(base, textureLod(map, vMapUv, 4.0).rgb, near * 0.6);
          float green = smoothstep(0.0, 0.035, base.g - max(base.r, base.b) * 0.96);
          vec2 lp = mod(vWp.xz, 1536.0);
          vec3 a = texture2D(tGrass, lp / 3.0).rgb * 0.6 + texture2D(tGrass, lp.yx / 12.0).rgb * 0.4;
          vec3 am = textureLod(tGrass, lp / 3.0, 9.0).rgb;
          float s = dot(texture2D(tSoil, lp / 3.0).rgb, vec3(0.333)) * 0.65 + dot(texture2D(tSoil, lp.yx / 0.75).rgb, vec3(0.333)) * 0.35;
          float sm = dot(textureLod(tSoil, lp / 3.0, 9.0).rgb, vec3(0.333));
          vec3 lawn = base * mix(vec3(1.0), a / max(am, vec3(0.02)), 0.85);
          vec3 dirt = base * mix(1.0, s / max(sm, 0.02), 0.8) * (0.92 + 0.16 * vnoise(vWp.xz * 1.9));
          ${quality === 'low' ? '' : `
          // 舗装した敷地：骨材の粒と、枝分かれするひび、黒ずみ
          vec3 tar = texture2D(tTar, lp / 2.2).rgb / max(textureLod(tTar, lp / 2.2, 9.0).rgb, vec3(0.02));
          float grey = 1.0 - smoothstep(0.05, 0.16, (max(base.r, max(base.g, base.b)) - min(base.r, min(base.g, base.b))) / max(0.05, max(base.r, base.g)));
          float seamy = abs(vnoise(vWp.xz * 0.42) + 0.34 * vnoise(vWp.xz * 1.7 + 9.0) + 0.12 * vnoise(vWp.xz * 6.0) - 0.74);
          float crack = (1.0 - smoothstep(0.004, 0.016, seamy)) * smoothstep(0.45, 0.7, vnoise(vWp.xz * 0.13 + 40.0));
          float worn = 0.84 + 0.3 * vnoise(vWp.xz * 0.27 + 3.0);
          dirt = mix(dirt, base * mix(vec3(1.0), tar, 0.75) * worn, grey) * (1.0 - 0.5 * crack * (0.3 + 0.7 * grey));`}
          diffuseColor.rgb = mix(base, mix(dirt, lawn, green), near) * mix(1.0, 0.7, wet);
        }`,
    });
    return m;
  }
  private landMaps?: (Texture | null)[];
  private extra: Texture[] = [];
  keep(t: Texture) {
    this.extra.push(t);
    return t;
  }

  /** 区画ごとに捨てる材質 */
  drop(m: Material) {
    const i = this.list.indexOf(m);
    if (i >= 0) this.list.splice(i, 1);
    (m as MeshStandardMaterial).map?.dispose();
    m.dispose();
  }

  /** 路面に貼る絵 */
  decal(key: string, size: number, draw: (g: CanvasRenderingContext2D) => void) {
    let m = this.signs.get(`d:${key}`) as Lit | undefined;
    if (!m) {
      m = this.own(mat({ map: once(canvasTexture(size, size, draw)), vertexColors: true, transparent: true, depthWrite: false, rough: 0.85, layer: 1 }));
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
    this.dusk.value = night;
  }

  dispose() {
    for (const t of this.extra) t.dispose();
    for (const m of this.list) {
      for (const k of ['map', 'emissiveMap', 'normalMap', 'roughnessMap'] as const) (m as MeshStandardMaterial)[k]?.dispose();
      m.dispose();
    }
  }
}

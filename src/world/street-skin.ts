import { DoubleSide, type Texture } from 'three';
import { photo, surfaces } from '../assets';
import { canvasTexture, getQuality, glassFacade, mat, rng, shade, type Lit, type Materials } from './materials';
import { drawGrime, drawProps, drawRooms } from './street-art';

/** 壁と屋根の仕上げ。並びは下の FINISH と同じ */
export const SKIN = {
  plaster: 0, mosaic: 1, brick: 2, panel: 3, alc: 4, concrete: 5, rib: 6, siding: 7, shutter: 8, wood: 9,
  /** 吹き付け、石積み風、れんが風、波板、櫛引き、横張りの板 */
  spray: 10, stone: 11, oldBrick: 12, tin: 13, comb: 14, plank: 15,
  /** ここから屋根：瓦、スレート、縦の継ぎ目のある金属、折板、平たい瓦、防水した平らな屋根 */
  kawara: 16, slate: 17, seam: 18, deck: 19, flatTile: 20, proof: 21,
  /** 家の前の地面：砂利、れんが敷き、コンクリートの板 */
  gravel: 22, paver: 23, slab: 24,
} as const;
/** 質感の絵の並び（tools/surface.py） */
const GRAIN = { plaster: 0, spray: 1, concrete: 2, wood: 3, stone: 4, brick: 5, comb: 6, kawara: 7, flatTile: 8, slate: 9 } as const;
interface Finish {
  /** 質感の絵と、その横・縦の実寸 [m]、濃淡と凹凸の強さ */
  grain: keyof typeof GRAIN; w: number; h: number; tone: number; bump: number;
  /** ざらつき。小さいほどつやがある */
  rough: number;
  /** 1枚の大きさ [m] と、目地の幅・枚ごとの色むら・目地の明るさ。0 は目地なし */
  unit: [number, number]; joint: number; vary: number; deep: number;
  /** 色に掛ける明るさ。屋根の色は、空から見た明るい色を渡すので、暗くする */
  light: number;
}
const WIDE = 400;
const fin = (grain: Finish['grain'], w: number, h: number, tone: number, bump: number, rough: number, unit: [number, number] = [WIDE, WIDE], joint = 0, vary = 0, deep = 0.5, light = 1): Finish => ({ grain, w, h, tone, bump, rough, unit, joint, vary, deep, light });
const FINISH: Record<keyof typeof SKIN, Finish> = {
  plaster: fin('plaster', 2.4, 2.4, 0.9, 1.6, 0.88),
  mosaic: fin('spray', 0.9, 0.9, 0.25, 0.3, 0.32, [0.1, 0.05], 0.006, 0.16, 0.34),
  brick: fin('concrete', 0.8, 0.8, 0.45, 0.8, 0.62, [0.24, 0.07], 0.01, 0.26, 0.34),
  panel: fin('concrete', 2.6, 2.6, 0.3, 0.2, 0.3, [0.6, 0.3], 0.006, 0.08),
  alc: fin('spray', 1.1, 1.1, 0.8, 1.3, 0.8, [3, 0.6], 0.012, 0.05),
  concrete: fin('concrete', 3.2, 3.2, 0.45, 0.7, 0.74, [1.8, 0.9], 0.008, 0.12),
  rib: fin('concrete', 4, 4, 0.18, 0.12, 0.4, [0.15, WIDE], 0.03, 0, 0.42),
  siding: fin('comb', 1.5, 1.5, 0.7, 0.8, 0.7, [3.03, 0.227], 0.012, 0.04),
  shutter: fin('concrete', 3, 3, 0.25, 0.15, 0.45, [WIDE, 0.085], 0.018, 0, 0.42),
  wood: fin('wood', 1.9, 1.9, 0.8, 1.6, 0.78),
  spray: fin('spray', 0.7, 0.7, 0.9, 1.5, 0.92),
  stone: fin('stone', 2.6, 1.3, 0.62, 2.2, 0.86, [3.03, 0.455], 0.006, 0.04, 0.4),
  oldBrick: fin('brick', 1.8, 1.8, 0.62, 1.8, 0.84),
  tin: fin('concrete', 1.7, 2.6, 0.5, 0.3, 0.52, [0.076, WIDE], 0, 0, 0.4),
  comb: fin('comb', 1.1, 1.1, 1, 1.9, 0.84, [WIDE, 3.03], 0.012),
  plank: fin('wood', 1.9, 1.9, 0.7, 1.7, 0.72),
  kawara: fin('kawara', 3.4, 3.4, 0.95, 3.6, 0.5, undefined, 0, 0, 0.5, 0.3),
  slate: fin('slate', 3.1, 3.1, 0.75, 1.6, 0.86, undefined, 0, 0, 0.5, 0.34),
  seam: fin('concrete', 5, 7, 0.22, 0.15, 0.4, [0.42, WIDE], 0.03, 0.03, 0.3, 0.42),
  deck: fin('concrete', 4, 6, 0.35, 0.2, 0.46, [0.5, WIDE], 0, 0, 0.4, 0.75),
  flatTile: fin('flatTile', 3.3, 3.3, 0.9, 3, 0.6, undefined, 0, 0, 0.5, 0.36),
  proof: fin('concrete', 4.6, 4.6, 0.6, 0.4, 0.68, [1, 12], 0.02, 0.05, 0.25, 0.62),
  gravel: fin('spray', 0.42, 0.42, 1, 3.4, 1, [0.035, 0.03], 0.008, 0.5, 0.45),
  paver: fin('concrete', 1.4, 1.4, 0.55, 0.9, 0.86, [0.2, 0.1], 0.006, 0.3, 0.5),
  slab: fin('concrete', 3.6, 3.6, 0.5, 0.5, 0.9, [2.4, 2.4], 0.014, 0.07, 0.45),
};
/** 質感の絵の枚数 */
const LAYERS = Object.keys(GRAIN).length;
/** 仕上げごとの数を、シェーダーの表にする */
const table = (name: string, pick: (f: Finish) => number[]) => {
  const rows = Object.values(FINISH).map((f) => `vec4(${[...pick(f), 0, 0, 0].slice(0, 4).map((v) => v.toFixed(4)).join(',')})`);
  return `const vec4 ${name}[${rows.length}] = vec4[](${rows.join(',')});`;
};
const TABLES = [table('GRAIN', (f) => [GRAIN[f.grain], f.w, f.h, f.tone]), table('UNIT', (f) => [...f.unit, f.joint, f.vary]), table('FEEL', (f) => [f.bump, f.rough, f.deep, f.light])].join('\n');

/** 仕上げの番号は、横の座標に足して渡す [m]。1つの材質で全部の壁を描くため */
export const STEP = 256;

/** 街並みの細かい部分に使う材質。場所ごとに1組だけ作る */
export interface StreetSkin {
  /** 壁。uv は [横の長さ + 仕上げ × STEP, 地面からの高さ]（m） */
  wall: Lit;
  /** 窓。uv は左下からの長さ（m）、色は [幅, 高さ, 種類 + 枠の色 × 4 + 乱数] */
  window: Lit;
  /** 店の中まで見えるガラス。uv と色は窓と同じで、種類は 16 通り */
  shop: Lit;
  /** のれんや立て看板など、切り抜いた絵 */
  props: Lit;
  /** 汚れ・ひび・マンホール */
  grime: Lit;
}

/** 1画素の大きさ px より細い線を、ちらつかせずに描く */
const LINES = `
  float seam(float d, float w, float p) { return clamp((w * 0.5 - d) / max(p, 1e-4) + 0.5, 0.0, 1.0) * min(1.0, w / max(p, 1e-4)); }
  float rim(vec2 q, vec2 span, float w, vec2 p) { vec2 g = min(q, span - q); return max(seam(g.x, w * 2.0, p.x), seam(g.y, w * 2.0, p.y)); }
  vec3 across(vec3 n) { return vec3(n.z, 0.0, -n.x); }`;

function wall(m: Materials, hand: boolean) {
  const low = getQuality() === 'low';
  const surf = m.keep(surfaces(low || hand ? 256 : 512, LAYERS));
  const w = m.own(shade(mat({ map: photo('plaster'), vertexColors: true, rough: 1 }), `street-wall-${low}`, {
    uniforms: { surf: { value: surf } },
    head: `${LINES}\n${TABLES}\nuniform mediump sampler2DArray surf;`,
    color: `
      vec2 tilt = vec2(0.0);       // 表面の傾き（右、上）
      float matte = 0.85;
      #ifdef USE_MAP
      {
        int fin = clamp(int(vMapUv.x / ${STEP}.0), 0, ${Object.keys(FINISH).length - 1});
        vec2 q = vec2(vMapUv.x - float(fin) * ${STEP}.0, vMapUv.y);
        vec2 px = vec2(length(vec2(dFdx(vMapUv.x), dFdy(vMapUv.x))), length(vec2(dFdx(vMapUv.y), dFdy(vMapUv.y))));
        vec4 gr = GRAIN[fin];
        vec4 un = UNIT[fin];
        vec4 feel = FEEL[fin];
        bool roof = fin >= ${SKIN.kawara};
        matte = feel.y;
        vec2 unit = un.xy;
        float jw = un.z;
        vec2 t = q / unit;
        if (fin == ${SKIN.brick}) t.x += 0.5 * mod(floor(t.y), 2.0);
        vec2 id = floor(t);
        vec2 f = fract(t);
        vec2 e = min(f, 1.0 - f) * unit;
        float joint = max(seam(e.x, jw, px.x), seam(e.y, jw, px.y));
        // 1枚が画素より小さくなる遠くでは、色のばらつきや細かい凹凸をならす
        float fine = clamp(1.6 - 2.4 * max(px.x / unit.x, px.y / unit.y), 0.0, 1.0);
        vec2 each = clamp(1.4 - 3.0 * px / unit, 0.0, 1.0);
        float tone = 1.0 + (h21(id + float(fin) * 7.0) - 0.5) * un.w * fine;
        // 段の上のふちは明るく、下は影になる
        if (fin == ${SKIN.shutter} || fin == ${SKIN.siding}) tone *= mix(1.0, 0.86 + 0.2 * f.y, each.y);
        if (fin == ${SKIN.rib}) tone *= mix(1.0, 0.88 + 0.4 * abs(f.x - 0.5), each.x);
        if (fin == ${SKIN.tin}) tone *= mix(1.0, 0.86 + 0.22 * sin(f.x * 6.2832), each.x);
        if (fin == ${SKIN.deck}) tone *= mix(1.0, f.x > 0.12 && f.x < 0.5 ? 1.04 : f.x < 0.62 ? 0.74 : 0.92, each.x);
        if (fin == ${SKIN.concrete}) {
          vec2 h = abs(fract(q / vec2(0.6, 0.45) + 0.5) - 0.5) * vec2(0.6, 0.45);
          joint = max(joint, clamp((0.016 - length(h)) / max(px.y, 1e-4) + 0.5, 0.0, 1.0) * 0.8 * clamp(0.03 / max(px.y, 1e-4) - 1.0, 0.0, 1.0));
        }
        // 縦張りの板は、横張りの絵を回して使う
        bool turn = fin == ${SKIN.wood};
        vec3 g = texture(surf, vec3((turn ? q.yx : q) / gr.yz, gr.x)).rgb;
        float grain = mix(1.0, g.r * 2.0, gr.w);
        ${low ? '' : `
        vec2 s = (g.gb - 0.502) * 2.0 * feel.x;
        tilt = turn ? s.yx : s;
        // 目地のふちは、溝のほうへ傾く
        vec2 lip = sign(f - 0.5) * clamp(1.0 - (e - jw * 0.3) / max(jw * 1.6, 1e-3), 0.0, 1.0) * step(1e-4, jw);
        // 溝が画素より細くなる所では、傾きを消してちらつきを防ぐ
        tilt += lip * (fin == ${SKIN.seam} ? -1.1 : 0.6) * clamp(1.7 - px / max(jw * 1.3, 1e-3), 0.0, 1.0);
        if (fin == ${SKIN.siding}) tilt.y -= 0.04 * each.y + 0.35 * smoothstep(0.1, 0.0, f.y) * clamp(1.7 - px.y / 0.014, 0.0, 1.0);
        if (fin == ${SKIN.shutter}) tilt.y += (f.y - 0.5) * 1.6 * each.y;
        if (fin == ${SKIN.tin}) tilt.x -= cos(f.x * 6.2832) * 0.75 * each.x;
        if (fin == ${SKIN.deck}) tilt.x += (step(abs(f.x - 0.06), 0.06) * -1.0 + step(abs(f.x - 0.56), 0.06)) * each.x;
        // 薄い金属の板は、わずかに波打つ
        if (fin == ${SKIN.seam} || fin == ${SKIN.rib}) tilt.x += (vnoise(q * vec2(2.4, 0.9)) - 0.5) * 0.07;`}
        // 雨だれと、足もとの跳ね返り
        float streak = vnoise(vec2(q.x * 3.1, q.y * 0.16 + 3.0)) ${low ? '' : '* 0.62 + vnoise(vec2(q.x * 11.0, q.y * 0.3)) * 0.38'};
        float splash = roof ? 0.0 : exp(-q.y * 2.2) * (0.35 + 0.65 * vnoise(vec2(q.x * 1.7, 1.0)));
        float dirt = (0.93 + 0.12 * streak) * (1.0 - 0.3 * splash);
        // 屋根は、日当たりや苔で、まだらに色あせる
        if (roof) dirt *= 0.86 + 0.26 * vnoise(vWp.xz * 0.55 + 9.0);
        diffuseColor.rgb = diffuse * vColor.rgb * tone * grain * dirt * (1.0 - joint * feel.z) * feel.w;
        diffuseColor.rgb *= mix(vec3(1.0), vec3(1.0, 0.97, 0.92), splash);
        // 古い波板は、下のほうや継ぎ目から錆びる
        if (fin == ${SKIN.tin}) diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.2, 0.085, 0.035) * grain, 0.75 * smoothstep(0.62, 0.86, vnoise(q * vec2(1.3, 0.5) + 5.0) * 0.7 + 0.45 * exp(-q.y * 0.9)));
        matte = clamp(matte + (g.r - 0.5) * 0.3 + joint * 0.2, 0.08, 1.0);
      }
      #endif`,
    rough: 'roughnessFactor *= matte;',
  }));
  if (low) return w;
  const base = w.onBeforeCompile;
  w.onBeforeCompile = (sh, r) => {
    base.call(w, sh, r);
    sh.fragmentShader = sh.fragmentShader.replace('#include <normal_fragment_maps>', `#include <normal_fragment_maps>
      {
        vec3 flat3 = normalize(vWn);
        vec3 right = abs(flat3.y) > 0.999 ? vec3(1.0, 0.0, 0.0) : normalize(across(flat3));
        normal = normalize(normal + mat3(viewMatrix) * (right * tilt.x + cross(flat3, right) * tilt.y));
      }`);
  };
  return w;
}

function windows(m: Materials, uniforms: Record<string, { value: unknown }>) {
  const w = m.own(shade(mat({ vertexColors: true, map: photo('plaster'), rough: 0.5, emissive: 0xffffff }), 'street-window', {
    uniforms,
    head: `${LINES}\nuniform float dusk;`,
    color: `
      float glassy = 0.0;
      vec2 pane = vec2(0.0);
      vec3 inside = vec3(0.0);
      #ifdef USE_MAP
      {
        vec2 span = vColor.xy;
        float code = vColor.z;
        float seed = fract(code);
        int all = int(code);
        int kind = all - (all / 4) * 4;                    // 0 住まい 1 事務所 2 すりガラス 3 縦長の窓
        int metal = all / 4;
        vec3 wn = normalize(vWn);
        vec3 look = normalize(vWp - cameraPosition);
        vec2 slope = vec2(dot(look, across(wn)), look.y) / max(0.12, -dot(look, wn));
        vec2 px = vec2(length(vec2(dFdx(vMapUv.x), dFdy(vMapUv.x))), length(vec2(dFdx(vMapUv.y), dFdy(vMapUv.y))));
        float near = clamp(1.6 - 16.0 * max(px.x, px.y), 0.0, 1.0);
        vec2 q = vMapUv + slope * 0.09 * near;              // 奥まったガラス面での位置
        vec2 gap = min(q, span - q);
        float side = step(min(gap.x, gap.y), 0.0);          // 壁の厚みの部分
        float cols = kind == 3 ? 1.0 : max(1.0, floor(span.x / (kind == 1 ? 1.1 : 0.85) + 0.3));
        float cw = span.x / cols;
        float ci = clamp(floor(q.x / cw), 0.0, cols - 1.0);
        float inx = q.x - ci * cw;
        pane = vec2(ci + floor(seed * 97.0), floor(vWp.y / 2.0));
        vec3 frame = metal == 0 ? vec3(0.52, 0.54, 0.55) : metal == 1 ? vec3(0.10, 0.075, 0.055) : metal == 2 ? vec3(0.035) : vec3(0.72);
        float bars = max(rim(q, span, 0.045, px), seam(min(inx, cw - inx), 0.06, px.x) * step(1.5, cols));
        if (span.y > 1.75) bars = max(bars, seam(abs(q.y - (kind == 1 ? span.y - 0.5 : span.y * 0.5)), kind == 1 ? 0.05 : 0.0, px.y));
        bars *= 1.0 - side;
        float r1 = h21(pane + 5.0);
        float r2 = h21(vec2(floor(seed * 131.0), 4.0));
        float hy = clamp(q.y / span.y, 0.0, 1.0);
        // 部屋の中。奥は暗く、上のほうに天井がうっすら見える
        vec3 room = vec3(0.045, 0.05, 0.055) * (0.7 + 1.1 * hy * hy);
        float cover = 0.0;
        vec3 cloth = vec3(0.0);
        if (kind == 2) { cover = 1.0; cloth = vec3(0.36, 0.41, 0.42) * (0.75 + 0.4 * vnoise(q * 3.0 + pane)); }
        else if (kind == 1) {
          float down = r1 < 0.45 ? 0.0 : fract(r1 * 9.0);
          cover = step(1.0 - down, hy) * 0.9;
          cloth = vec3(0.5, 0.5, 0.47) * mix(0.85, 0.7 + 0.3 * abs(fract(q.y / 0.05) - 0.5) * 2.0, clamp(1.3 - px.y * 40.0, 0.0, 1.0));
          // 窓ぎわに積んだ書類や箱
          float pile = 0.12 + 0.3 * h21(vec2(floor(q.x / 0.22), floor(seed * 53.0)));
          if (r2 < 0.4 && q.y < pile) { cover = 0.8; cloth = vec3(0.22, 0.2, 0.17) * (0.6 + 0.8 * h21(vec2(floor(q.x / 0.22), floor(q.y / 0.08)))); }
        } else {
          float folds = 0.78 + 0.22 * sin(q.x * 46.0 + 2.0 * sin(q.x * 13.0));
          folds = mix(0.85, folds, clamp(1.3 - px.x * 30.0, 0.0, 1.0));
          float open = r2 < 0.3 ? 0.5 : r2 < 0.75 ? 0.16 + 0.12 * r1 : 0.0;    // 開いている割合
          float edge = min(q.x, span.x - q.x) / span.x;
          vec3 dye = r1 < 0.3 ? vec3(0.42, 0.34, 0.25) : r1 < 0.55 ? vec3(0.30, 0.34, 0.36) : r1 < 0.75 ? vec3(0.44, 0.42, 0.33) : vec3(0.36, 0.26, 0.23);
          cover = 0.62; cloth = vec3(0.46, 0.47, 0.45);                          // レースのカーテン
          if (r2 > 0.86) cover = 0.0;
          if (edge < 0.5 - open * 0.5 && open < 0.45 && (open == 0.0 || edge < open)) { cover = 0.95; cloth = dye; }
          cloth *= folds;
        }
        room = mix(room, cloth * (0.55 + 0.45 * hy), cover);
        // 上のふちと、開くほうの縁が落とす影
        float dark = mix(0.5, 1.0, smoothstep(0.0, 0.32, span.y - q.y)) * mix(0.8, 1.0, smoothstep(0.0, 0.1, gap.x));
        vec3 cut = vec3(0.42, 0.41, 0.39) * (q.y < 0.0 ? 1.1 : q.y > span.y ? 0.35 : 0.65);
        diffuseColor.rgb = mix(mix(room * dark, frame * (0.65 + 0.35 * dark), bars), cut, side);
        glassy = (1.0 - bars) * (1.0 - side) * (kind == 2 ? 0.25 : 1.0);
        float on = step(kind == 1 ? 0.5 : 0.42, h21(vec2(floor(seed * 211.0), 9.0)));
        vec3 lamp = kind == 1 ? vec3(0.9, 0.96, 1.0) : mix(vec3(1.0, 0.72, 0.42), vec3(1.0, 0.9, 0.74), r2);
        inside = lamp * on * (1.0 - bars) * (1.0 - side) * mix(vec3(0.3 + 0.4 * hy), cloth * 1.1, cover);
      }
      #endif`,
    rough: 'roughnessFactor = mix(0.55, 0.06, glassy);',
  }));
  glaze(w, 'totalEmissiveRadiance = inside * dusk * 0.9;');
  // 色の代わりに、窓の大きさと種類の番号を持つ
  w.userData.exact = true;
  return w;
}

/** ガラスの映り込みと、中の明かりを足す */
function glaze(w: Lit, light: string) {
  const base = w.onBeforeCompile;
  w.onBeforeCompile = (sh, r) => {
    base.call(w, sh, r);
    sh.fragmentShader = glassFacade(sh.fragmentShader, 'pane').replace('#include <emissivemap_fragment>', light);
  };
}

function shops(m: Materials, uniforms: Record<string, { value: unknown }>, rooms: Texture) {
  const w = m.own(shade(mat({ vertexColors: true, map: photo('plaster'), rough: 0.4, emissive: 0xffffff }), 'street-shop', {
    uniforms: { ...uniforms, rooms: { value: rooms } },
    head: `${LINES}
      uniform float dusk; uniform sampler2D rooms;
      // 店の中の絵。上の4段が奥の壁、下の4段が手前に置く物
      vec4 scene(int k, float layer, vec2 p, float lod) {
        vec2 c = vec2(float(k - (k / 4) * 4), float(k / 4) + layer * 4.0);
        vec2 f = vec2(fract(p.x / 5.12), clamp(1.0 - p.y / 2.56, 0.0, 1.0));
        f = clamp(f, 0.006, 0.994);
        return textureLod(rooms, vec2((c.x + f.x) / 4.0, 1.0 - (c.y + f.y) / 8.0), lod);
      }`,
    color: `
      float glassy = 0.0;
      vec2 pane = vec2(0.0);
      vec3 inside = vec3(0.0);
      #ifdef USE_MAP
      {
        vec2 span = vColor.xy;
        float seed = fract(vColor.z);
        int all = int(vColor.z);
        int kind = all - (all / 16) * 16;
        int metal = all / 16;
        vec3 wn = normalize(vWn);
        vec3 look = normalize(vWp - cameraPosition);
        vec3 rd = vec3(dot(look, across(wn)), look.y, max(0.03, -dot(look, wn)));
        vec2 px = vec2(length(vec2(dFdx(vMapUv.x), dFdy(vMapUv.x))), length(vec2(dFdx(vMapUv.y), dFdy(vMapUv.y))));
        vec3 room = vec3(span.x, max(span.y, 2.5), kind == 14 || kind == 8 ? 2.6 : 4.2);
        vec2 q = vMapUv;
        // 奥の壁・横の壁・床・天井のうち、いちばん先に当たるもの
        vec3 hit = vec3((rd.x > 0.0 ? room.x - q.x : -q.x) / (abs(rd.x) < 1e-4 ? 1e-4 : rd.x), (rd.y > 0.0 ? room.y - q.y : -q.y) / (abs(rd.y) < 1e-4 ? 1e-4 : rd.y), room.z / rd.z);
        float t = min(hit.x, min(hit.y, hit.z));
        vec3 p = vec3(q, 0.0) + rd * t;
        float lod = clamp(log2(max(px.x, px.y) * 100.0) + 0.3, 0.0, 6.0);
        float shift = floor(seed * 8.0) * 0.64;
        vec3 c;
        if (t == hit.z) c = scene(kind, 0.0, vec2(p.x + shift, p.y), lod).rgb;
        else if (t == hit.x) c = scene(kind, 0.0, vec2(p.z + shift + 1.3, p.y), lod).rgb * 0.72;
        else if (rd.y > 0.0) {
          vec2 g = abs(fract(vec2(p.x / 1.8, p.z / 1.4)) - 0.5);
          c = vec3(0.5) + vec3(1.4, 1.36, 1.25) * step(g.x, 0.3) * step(g.y, 0.09);
        } else c = (kind == 3 || kind == 5 || kind == 6 ? vec3(0.16, 0.10, 0.06) : vec3(0.42, 0.41, 0.38)) * (0.85 + 0.15 * step(0.03, abs(fract(p.x / 0.6) - 0.5)));
        c *= mix(1.0, 0.5, clamp(p.z / room.z, 0.0, 1.0)) * mix(0.72, 1.0, smoothstep(0.0, 1.6, p.y));
        // 手前に置いてある物
        vec2 f = q + rd.xy / rd.z * 0.9;
        if (0.9 / rd.z < t) { vec4 s = scene(kind, 1.0, vec2(f.x + shift, f.y), lod); c = mix(c, s.rgb / max(s.a, 0.05), smoothstep(0.35, 0.65, s.a)); }
        // 医院と銀行は、ガラスの目の高さを白くぼかしてある
        float film = kind == 8 || kind == 7 ? smoothstep(0.0, 0.01, q.y - 0.55) * smoothstep(0.0, 0.01, 1.75 - q.y) * (kind == 8 ? 0.8 : 0.45) : 0.0;
        c = mix(c, vec3(0.62, 0.66, 0.67), film);
        float cols = max(1.0, floor(span.x / 1.15 + 0.4));
        float cw = span.x / cols;
        float inx = mod(q.x, cw);
        pane = vec2(floor(q.x / cw) + floor(seed * 97.0), 3.0);
        c = mix(vec3(dot(c, vec3(0.3, 0.6, 0.1))), c, 0.72);
        vec3 frame = metal == 0 ? vec3(0.5, 0.52, 0.53) : metal == 1 ? vec3(0.09, 0.07, 0.05) : metal == 2 ? vec3(0.03) : vec3(0.24, 0.13, 0.06);
        float bars = max(rim(q, span, 0.05, px), seam(min(inx, cw - inx), 0.055, px.x));
        bars = max(bars, seam(abs(q.y - 2.12), 0.06, px.y) * step(2.3, span.y));
        bars = max(bars, step(q.y, metal == 3 ? 0.4 : 0.12));
        diffuseColor.rgb = mix(vec3(0.015), frame, bars);
        glassy = (1.0 - bars) * (1.0 - film * 0.7);
        // 昼は外が明るいので、中は控えめに見える
        inside = c * (1.0 - bars) * mix(0.27, 0.8, dusk) * (kind == 6 ? 0.8 : 1.0);
      }
      #endif`,
    rough: 'roughnessFactor = mix(0.45, 0.05, glassy);',
  }));
  glaze(w, 'totalEmissiveRadiance = inside;');
  // 色の代わりに、窓の大きさと種類の番号を持つ
  w.userData.exact = true;
  return w;
}

export function streetSkin(m: Materials, uniforms: Record<string, { value: unknown }>, hand: boolean): StreetSkin {
  const size = (n: number) => (hand ? n / 2 : n);
  const art = (n: number, draw: (g: CanvasRenderingContext2D, r: () => number) => void) => canvasTexture(size(n), size(n), (g) => {
    g.scale(size(n) / n, size(n) / n);
    draw(g, rng(17));
  });
  const props = m.own(mat({ map: art(1024, drawProps), vertexColors: true, alphaTest: 0.42, side: DoubleSide, rough: 0.8 }));
  const grime = m.own(mat({ map: art(1024, drawGrime), vertexColors: true, transparent: true, depthWrite: false, rough: 0.95, layer: 2 }));
  return { wall: wall(m, hand), window: windows(m, uniforms), shop: shops(m, uniforms, m.keep(art(2048, drawRooms))), props, grime };
}

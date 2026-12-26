import { DoubleSide, type Texture } from 'three';
import { photo } from '../assets';
import { canvasTexture, getQuality, glassFacade, mat, rng, shade, type Lit, type Materials } from './materials';
import { drawGrime, drawProps, drawRooms } from './street-art';

/** 壁の仕上げ */
export const SKIN = { plaster: 0, mosaic: 1, brick: 2, panel: 3, alc: 4, concrete: 5, rib: 6, siding: 7, shutter: 8, wood: 9 } as const;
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

function wall(m: Materials) {
  const low = getQuality() === 'low';
  return m.own(shade(mat({ map: photo('plaster'), vertexColors: true, rough: 0.8 }), 'street-wall', {
    head: LINES,
    color: `
      #ifdef USE_MAP
      {
        int fin = int(vMapUv.x / ${STEP}.0);
        vec2 q = vec2(vMapUv.x - float(fin) * ${STEP}.0, vMapUv.y);
        vec2 px = vec2(length(vec2(dFdx(vMapUv.x), dFdy(vMapUv.x))), length(vec2(dFdx(vMapUv.y), dFdy(vMapUv.y))));
        vec2 unit = fin == 1 ? vec2(0.1, 0.05) : fin == 2 ? vec2(0.24, 0.07) : fin == 3 ? vec2(0.6, 0.3) : fin == 4 ? vec2(3.0, 0.6) : fin == 5 ? vec2(1.8, 0.9) : fin == 6 ? vec2(0.15, 400.0) : fin == 7 ? vec2(3.03, 0.227) : fin == 8 ? vec2(400.0, 0.085) : fin == 9 ? vec2(0.12, 400.0) : vec2(400.0);
        float jw = fin == 1 ? 0.006 : fin == 2 ? 0.01 : fin == 3 ? 0.006 : fin == 4 ? 0.012 : fin == 5 ? 0.008 : fin == 6 ? 0.03 : fin == 7 ? 0.012 : fin == 8 ? 0.018 : fin == 9 ? 0.008 : 0.0;
        float vary = fin == 1 ? 0.16 : fin == 2 ? 0.26 : fin == 3 ? 0.08 : fin == 4 ? 0.05 : fin == 5 ? 0.12 : fin == 9 ? 0.3 : fin == 7 ? 0.04 : 0.0;
        float deep = fin == 1 || fin == 2 ? 0.34 : fin == 6 || fin == 8 ? 0.42 : 0.5;
        vec2 t = q / unit;
        if (fin == 2) t.x += 0.5 * mod(floor(t.y), 2.0);
        vec2 id = floor(t);
        vec2 e = min(fract(t), 1.0 - fract(t)) * unit;
        float joint = max(seam(e.x, jw, px.x), seam(e.y, jw, px.y));
        // 1枚が画素より小さくなる遠くでは、色のばらつきをならす
        float fine = clamp(1.6 - 2.4 * max(px.x / unit.x, px.y / unit.y), 0.0, 1.0);
        float tone = 1.0 + (h21(id + float(fin) * 7.0) - 0.5) * vary * fine;
        // 段の上のふちは明るく、下は影になる
        if (fin == 8 || fin == 7) tone *= mix(1.0, 0.86 + 0.2 * fract(t.y), clamp(1.4 - 3.0 * px.y / unit.y, 0.0, 1.0));
        if (fin == 6) tone *= mix(1.0, 0.88 + 0.2 * abs(fract(t.x) - 0.5) * 2.0, clamp(1.4 - 3.0 * px.x / unit.x, 0.0, 1.0));
        if (fin == 5) {
          vec2 h = abs(fract(q / vec2(0.6, 0.45) + 0.5) - 0.5) * vec2(0.6, 0.45);
          joint = max(joint, clamp((0.016 - length(h)) / max(px.y, 1e-4) + 0.5, 0.0, 1.0) * 0.8 * clamp(0.03 / max(px.y, 1e-4) - 1.0, 0.0, 1.0));
        }
        float grain = dot(texture2D(map, q * vec2(0.55, 0.55)).rgb, vec3(0.333)) / max(0.05, dot(textureLod(map, vec2(0.5), 9.0).rgb, vec3(0.333)));
        grain = mix(1.0, grain, fin == 0 || fin == 5 ? 0.9 : fin == 4 ? 0.6 : 0.3);
        // 雨だれと、足もとの跳ね返り
        float streak = vnoise(vec2(q.x * 3.1, q.y * 0.16 + 3.0)) ${low ? '' : '* 0.62 + vnoise(vec2(q.x * 11.0, q.y * 0.3)) * 0.38'};
        float splash = exp(-q.y * 2.2) * (0.35 + 0.65 * vnoise(vec2(q.x * 1.7, 1.0)));
        float dirt = (0.93 + 0.12 * streak) * (1.0 - 0.3 * splash);
        diffuseColor.rgb = diffuse * vColor.rgb * tone * grain * dirt * (1.0 - joint * deep);
        diffuseColor.rgb *= mix(vec3(1.0), vec3(1.0, 0.97, 0.92), splash);
      }
      #endif`,
  }));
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
  return { wall: wall(m), window: windows(m, uniforms), shop: shops(m, uniforms, m.keep(art(2048, drawRooms))), props, grime };
}

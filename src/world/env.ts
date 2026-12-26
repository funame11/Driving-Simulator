import {
  AdditiveBlending, BackSide, BufferAttribute, BufferGeometry, Color, DepthTexture, DirectionalLight, DynamicDrawUsage, Fog, HemisphereLight, InstancedMesh, LineBasicMaterial, LineSegments,
  CircleGeometry, ClampToEdgeWrapping, Float32BufferAttribute, Matrix4, Mesh, MeshBasicMaterial, PlaneGeometry, PMREMGenerator, Scene, SphereGeometry, Vector3,
  LessEqualCompare, LinearFilter, RedFormat, UnsignedIntType, WebGLRenderTarget, type WebGLRenderer,
} from 'three';
import { photo } from '../assets';
import { canvasTexture, rng, type Quality } from './materials';

export type TimeOfDay = 'day' | 'evening' | 'night';
export type Weather = 'clear' | 'rain';

interface Mood {
  photo: string;
  /** 空の写真の中の太陽の左右位置（0〜1） */
  sunU: number;
  /** 空の写真の明るさ */
  skyGain: number;
  sun: number; sunPower: number; sky: number; bounce: number; ambient: number; env: number; fog: number; ground: number; exposure: number; elevation: number; azimuth: number;
}

const MOODS: Record<TimeOfDay, Mood> = {
  day: { photo: 'sky-day', sunU: 0.6, skyGain: 1.12, sun: 0xfff0dc, sunPower: 4.1, sky: 0xc4d6ea, bounce: 0x9a9484, ambient: 0.75, env: 0.8, fog: 0xc6d6e2, ground: 0x7d7c74, exposure: 0.82, elevation: 47, azimuth: 35 },
  evening: { photo: 'sky-evening', sunU: 0.6, skyGain: 1.1, sun: 0xffb877, sunPower: 3.3, sky: 0xb4bed2, bounce: 0x8a7a66, ambient: 0.75, env: 0.8, fog: 0xc9bda2, ground: 0x6a6052, exposure: 0.86, elevation: 11, azimuth: 70 },
  night: { photo: '', sunU: 0, skyGain: 1, sun: 0x8fa9d8, sunPower: 0.42, sky: 0x55658a, bounce: 0x4a4238, ambient: 3.0, env: 1.6, fog: 0x1a2233, ground: 0x15181f, exposure: 1.15, elevation: 40, azimuth: -60 },
};
const RAIN: Partial<Record<TimeOfDay, Partial<Mood>>> = {
  day: { photo: 'sky-rain', skyGain: 1, sunPower: 0.55, sun: 0xdfe6ea, sky: 0xc6ccd2, bounce: 0x85837c, ambient: 1.0, env: 1, fog: 0xa3a8ab, exposure: 0.92 },
  evening: { photo: 'sky-rain', skyGain: 0.55, sunPower: 0.4, sun: 0xd8c4b4, sky: 0x9a99a4, ambient: 0.9, env: 0.6, fog: 0x6b6968 },
  night: { sunPower: 0.1, fog: 0x10151e },
};

/** 空・太陽・霧・雨 */
export class Environment {
  readonly sun = new DirectionalLight(0xffffff, 3);
  readonly hemi = new HemisphereLight(0xffffff, 0x888888, 1);
  readonly sunDir = new Vector3();
  exposure = 1;
  night = 0;
  wet = false;
  private dome: Mesh<SphereGeometry, MeshBasicMaterial>;
  /** 遠くの山なみや街並み */
  private far: Mesh<BufferGeometry, MeshBasicMaterial>;
  private haze = { value: new Color() };
  private envMap: WebGLRenderTarget | null = null;
  private rain: LineSegments | null = null;
  private pools: InstancedMesh | null = null;
  private shadowSize = 90;
  private drops = 1400;

  constructor(readonly scene: Scene, private renderer: WebGLRenderer) {
    const g = new SphereGeometry(1, 48, 32);
    // 写真は地平線から上だけなので、下半分には地平線の色をのばす
    const uv = g.getAttribute('uv');
    for (let i = 0; i < uv.count; i++) uv.setY(i, Math.max(0.003, (uv.getY(i) - 0.5) * 2));
    this.dome = new Mesh(g, new MeshBasicMaterial({ side: BackSide, fog: false, depthWrite: false }));
    this.dome.material.onBeforeCompile = (sh) => {
      sh.uniforms.haze = this.haze;
      sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>\nvarying float vUp;').replace('#include <begin_vertex>', '#include <begin_vertex>\nvUp = position.y;');
      sh.vertexShader = farthest(sh.vertexShader);
      sh.fragmentShader = sh.fragmentShader.replace('#include <common>', '#include <common>\nvarying float vUp;\nuniform vec3 haze;').replace('#include <map_fragment>', '#include <map_fragment>\ndiffuseColor.rgb = mix(diffuseColor.rgb, haze, exp(-max(vUp, 0.0) * 13.0) * 0.92);');
    };
    // 空と遠くの景色は、いちばん奥にあるものとして最後に描く。建物や車内に隠れる所は計算しなくてすむ
    this.dome.renderOrder = 10;
    this.dome.frustumCulled = false;
    this.far = new Mesh(new BufferGeometry(), new MeshBasicMaterial({ vertexColors: true, fog: false, depthWrite: false }));
    this.far.material.onBeforeCompile = (sh) => { sh.vertexShader = farthest(sh.vertexShader); };
    this.far.renderOrder = 11;
    this.far.frustumCulled = false;
    scene.add(this.dome, this.far, this.hemi, this.sun, this.sun.target);
  }

  setQuality(q: Quality) {
    this.sun.castShadow = q !== 'low';
    const s = q === 'high' ? 2048 : 1024;
    this.shadowSize = q === 'high' ? 64 : 48;
    this.sun.shadow.mapSize.set(s, s);
    this.sun.shadow.map?.dispose();
    // 使うのは奥行きだけ。色の面は、いちばん小さい形式にしてメモリーを減らす
    const depth = new DepthTexture(s, s, UnsignedIntType);
    depth.name = 'sun.shadowMap';
    depth.compareFunction = LessEqualCompare;
    depth.minFilter = depth.magFilter = LinearFilter;
    this.sun.shadow.map = q === 'low' ? null : new WebGLRenderTarget(s, s, { format: RedFormat, depthTexture: depth });
    const c = this.sun.shadow.camera;
    c.left = c.bottom = -this.shadowSize;
    c.right = c.top = this.shadowSize;
    c.near = 1;
    c.far = 260;
    c.updateProjectionMatrix();
    this.sun.shadow.bias = -0.0006;
    this.sun.shadow.normalBias = 0.035;
    this.sun.shadow.radius = q === 'high' ? 1.4 : 1.2;
    this.drops = q === 'low' ? 600 : 1400;
  }

  apply(time: TimeOfDay, weather: Weather, far: number, useEnvMap: boolean, skyline: 'hills' | 'town' | 'plain' = 'town') {
    const m = { ...MOODS[time], ...(weather === 'rain' ? RAIN[time] : null) };
    // 現実の街では、写真と同じくらい日なたと日かげの差をつける（実際の写真の明るさの平均とばらつきに合わせた）
    if (skyline === 'plain' && weather === 'clear' && time !== 'night') {
      const k = time === 'day' ? 1 : 0.4;
      m.sunPower *= 1 + (useEnvMap ? 0.7 : 0.27) * k;
      // 軽い画質には影と空の映り込みがないので、日かげの面がつぶれないように空の光を足す
      m.ambient *= 1 + (useEnvMap ? -0.4 : 0.73) * k;
      m.env *= 1 - 0.38 * k;
      m.exposure *= 1 + 0.28 * k;
    }
    this.night = time === 'night' ? 1 : time === 'evening' ? 0.45 : 0;
    this.wet = weather === 'rain';
    this.exposure = m.exposure;
    const tex = (m.photo && photo(m.photo)) || this.paintedSky(time === 'night' && weather === 'clear');
    tex.wrapT = ClampToEdgeWrapping;
    // 画面では元の絵より大きく映るので、縮めた絵は要らない
    tex.generateMipmaps = false;
    tex.minFilter = LinearFilter;
    const dome = this.dome.material;
    dome.map?.dispose();
    dome.map = tex;
    dome.color.setScalar(m.skyGain);
    dome.needsUpdate = true;
    // いちばん奥に置いて描くので、小さくても必ず背景になる（遠くを切ったミラーにも映る）
    this.dome.scale.setScalar(60);

    const el = (m.elevation * Math.PI) / 180;
    const az = (m.azimuth * Math.PI) / 180;
    // 写真の太陽を、影を作る光の向きに合わせる
    const phi = m.sunU * Math.PI * 2;
    this.dome.rotation.y = m.photo ? az - Math.atan2(-Math.cos(phi), Math.sin(phi)) : 0;
    this.sunDir.set(Math.cos(el) * Math.sin(az), Math.sin(el), Math.cos(el) * Math.cos(az));
    this.sun.color.set(m.sun);
    this.sun.intensity = m.sunPower;
    this.hemi.color.set(m.sky);
    this.hemi.groundColor.set(m.bounce);
    const scene = this.scene;
    const fog = new Color(m.fog);
    this.haze.value.copy(fog);
    scene.fog = new Fog(fog, weather === 'rain' ? 20 : far * 0.12, weather === 'rain' ? Math.min(far, 380) : far * 0.96);
    this.hemi.intensity = m.ambient;
    this.far.geometry.dispose();
    this.far.geometry = skylineShape(skyline, fog, this.night, weather === 'rain');

    this.envMap?.dispose();
    this.envMap = null;
    scene.environment = null;
    if (useEnvMap) {
      // 車や窓に映る景色。空のほかに、地面とまわりの建物の影も入れておく
      const s = new Scene();
      const d = this.dome.clone();
      d.renderOrder = -10;
      const ground = new Mesh(new CircleGeometry(58, 24).rotateX(-Math.PI / 2).translate(0, -1.2, 0), new MeshBasicMaterial({ color: m.ground, fog: false }));
      const town = new Mesh(skylineShape('near', new Color(m.ground).lerp(fog, 0.25), this.night, false), new MeshBasicMaterial({ vertexColors: true }));
      s.add(d, ground, town);
      const gen = new PMREMGenerator(this.renderer);
      this.envMap = gen.fromScene(s, 0.004);
      gen.dispose();
      for (const o of [ground, town]) {
        o.geometry.dispose();
        o.material.dispose();
      }
      scene.environment = this.envMap.texture;
      scene.environmentIntensity = m.env;
      this.hemi.intensity = m.ambient * 0.45;
    }
    this.setRain(weather === 'rain');
    if (this.pools) this.pools.visible = this.night > 0.6;
  }

  /** 夜空 */
  private paintedSky(stars: boolean) {
    return canvasTexture(1024, 256, (g) => {
      const gr = g.createLinearGradient(0, 0, 0, 256);
      gr.addColorStop(0, '#04070f');
      gr.addColorStop(0.6, '#0b1322');
      gr.addColorStop(1, '#2b3040');
      g.fillStyle = gr;
      g.fillRect(0, 0, 1024, 256);
      const r = rng(31);
      if (stars) for (let i = 0; i < 420; i++) {
        g.globalAlpha = 0.15 + r() ** 3 * 0.8;
        g.fillStyle = r() < 0.2 ? '#ffe9cf' : '#dfe8ff';
        const d = 0.6 + r() * 0.8;
        g.fillRect(r() * 1024, r() * 215, d, d);
      }
      else {
        g.globalAlpha = 0.3;
        for (let i = 0; i < 60; i++) {
          const x = r() * 1024;
          const y = r() * 220;
          const w = 60 + r() * 130;
          const c = g.createRadialGradient(0, 0, 0, 0, 0, 1);
          c.addColorStop(0, '#2c3344');
          c.addColorStop(1, '#2c334400');
          g.save();
          g.translate(x, y);
          g.scale(w, w * 0.25);
          g.fillStyle = c;
          g.fillRect(-1, -1, 2, 2);
          g.restore();
        }
      }
    });
  }

  /** 街灯の光だまり */
  setLamps(lamps: [number, number, number][], height: (x: number, z: number) => number) {
    if (this.pools) {
      this.scene.remove(this.pools);
      this.pools.geometry.dispose();
      (this.pools.material as MeshBasicMaterial).map?.dispose();
      (this.pools.material as MeshBasicMaterial).dispose();
      this.pools = null;
    }
    if (!lamps.length) return;
    const tex = canvasTexture(128, 128, (g) => {
      const gr = g.createRadialGradient(64, 64, 0, 64, 64, 64);
      gr.addColorStop(0, 'rgba(255,214,150,1)');
      gr.addColorStop(0.35, 'rgba(255,205,140,.5)');
      gr.addColorStop(1, 'rgba(255,200,130,0)');
      g.fillStyle = gr;
      g.fillRect(0, 0, 128, 128);
    });
    const geo = new PlaneGeometry(23, 23).rotateX(-Math.PI / 2);
    const m = new MeshBasicMaterial({ map: tex, transparent: true, blending: AdditiveBlending, depthWrite: false, opacity: 0.3, polygonOffset: true, polygonOffsetFactor: -4, polygonOffsetUnits: -8 });
    this.pools = new InstancedMesh(geo, m, lamps.length);
    const M = new Matrix4();
    lamps.forEach(([x, , z], i) => this.pools!.setMatrixAt(i, M.makeTranslation(x, height(x, z) + 0.17, z)));
    this.pools.frustumCulled = false;
    this.pools.renderOrder = 3;
    this.pools.visible = this.night > 0.6;
    additive(this.pools, 1);
    this.scene.add(this.pools);
  }

  private setRain(on: boolean) {
    if (this.rain) {
      this.scene.remove(this.rain);
      this.rain.geometry.dispose();
      (this.rain.material as LineBasicMaterial).dispose();
      this.rain = null;
    }
    if (!on) return;
    const g = new BufferGeometry();
    const a = new BufferAttribute(new Float32Array(this.drops * 6), 3);
    a.setUsage(DynamicDrawUsage);
    g.setAttribute('position', a);
    this.rain = new LineSegments(g, new LineBasicMaterial({ color: this.night > 0.6 ? 0x6f7f95 : 0xdfe8ee, transparent: true, opacity: 0.34, depthWrite: false }));
    this.rain.frustumCulled = false;
    this.scene.add(this.rain);
    const r = rng(4);
    this.seeds = Float32Array.from({ length: this.drops * 3 }, () => r());
  }
  private seeds = new Float32Array(0);

  update(focus: Vector3, eye: Vector3, vel: Vector3, time: number) {
    this.dome.position.copy(eye);
    this.far.position.copy(eye);
    // 影がちらつかないように、影の地図の1画素単位で動かす
    const texel = (this.shadowSize * 2) / this.sun.shadow.mapSize.x;
    const x = Math.round(focus.x / texel) * texel;
    const z = Math.round(focus.z / texel) * texel;
    this.sun.target.position.set(x, focus.y, z);
    this.sun.position.set(x, focus.y, z).addScaledVector(this.sunDir, 130);

    if (!this.rain) return;
    const a = this.rain.geometry.getAttribute('position') as BufferAttribute;
    const p = a.array as Float32Array;
    const S = 26;
    const H = 13;
    const fall = 9.5;
    const len = 0.045;
    for (let i = 0; i < this.drops; i++) {
      const sx = this.seeds[i * 3];
      const sy = this.seeds[i * 3 + 1];
      const sz = this.seeds[i * 3 + 2];
      const wrap = (v: number, c: number, s: number) => c + ((((v - c) / s + 0.5) % 1) + 1) % 1 * s - s / 2;
      const X = wrap(sx * S, eye.x + vel.x * 0.25, S);
      const Z = wrap(sz * S, eye.z + vel.z * 0.25, S);
      const Y = wrap(sy * H - time * fall * (0.85 + sx * 0.3), eye.y + 2, H);
      // 自分の車の中には降らせない
      const near = Math.hypot(X - eye.x, Z - eye.z) < 2.6;
      const k = i * 6;
      p[k] = X; p[k + 1] = near ? -999 : Y; p[k + 2] = Z;
      p[k + 3] = X - vel.x * len * 0.4; p[k + 4] = near ? -999 : Y + fall * len; p[k + 5] = Z - vel.z * len * 0.4;
    }
    a.needsUpdate = true;
  }
}

/** 足し合わせて光らせる板の明るさを、画面とミラー（色の扱いが違う）でそろえる */
export function additive(m: Mesh, opacity: number) {
  const x = m.material as MeshBasicMaterial;
  m.onBeforeRender = (r) => { x.opacity = r.getRenderTarget() ? opacity * 0.15 : opacity; };
}

/** 地平線に見える山なみ・街並みの影絵。near は映り込み用の近くの建物 */
/** 奥行きを、いちばん奥にする */
const farthest = (vs: string) => vs.replace('#include <project_vertex>', '#include <project_vertex>\ngl_Position.z = gl_Position.w;');

function skylineShape(kind: 'hills' | 'town' | 'plain' | 'near', haze: Color, night: number, wet: boolean): BufferGeometry {
  const pos: number[] = [];
  const col: number[] = [];
  const r = rng(kind === 'hills' ? 12 : 7);
  const R = 55;
  const quad = (a0: number, a1: number, h0: number, h1: number, c: Color, low: Color) => {
    const p = (a: number, y: number) => [Math.cos(a) * R, y, Math.sin(a) * R];
    // 内側から見えるように、時計回りに並べる
    const v = [[a0, -1.5, low], [a1, h1, c], [a0, h0, c], [a0, -1.5, low], [a1, -1.5, low], [a1, h1, c]] as const;
    for (const [a, y, k] of v) {
      pos.push(...p(a, y));
      col.push(k.r, k.g, k.b);
    }
  };
  if (kind === 'near') {
    for (let a = 0; a < Math.PI * 2; ) {
      const w = 0.06 + r() * 0.2;
      const h = r() < 0.2 ? 0.5 : 4 + r() * 14;
      const c = haze.clone().multiplyScalar(0.45 + r() * 0.8);
      quad(a, a + w, h, h, c, c);
      a += w;
    }
  } else {
    const tint = new Color(night > 0.6 ? 0x0b0f18 : night > 0.2 ? 0x5a5a62 : 0x54708a);
    const layers = kind === 'hills' ? [[0.7, 4.6], [0.42, 2.9]] : kind === 'plain' ? [[0.8, 0.95], [0.6, 0.6]] : [[0.72, 2.1], [0.5, 1.3]];
    layers.forEach(([mist, height], l) => {
      const top = tint.clone().lerp(haze, wet ? 0.93 : mist);
      const n = 220;
      const y = (i: number) => {
        const t = ((i % n) / n) * Math.PI * 2;
        const wave = Math.sin(t * 3 + l * 2) * 0.35 + Math.sin(t * 7 + 1 + l) * 0.24 + Math.sin(t * 17 + l * 5) * 0.12 + Math.sin(t * 41) * 0.05;
        return height * Math.max(0.12, 0.62 + wave * 0.75);
      };
      if (kind !== 'town' || l === 0) for (let i = 0; i < n; i++) quad((i / n) * Math.PI * 2, ((i + 1) / n) * Math.PI * 2, y(i), y(i + 1), top, haze);
      else for (let a = 0; a < Math.PI * 2; ) {
        const w = 0.008 + r() * 0.03;
        const h = 0.4 + r() ** 3 * 4;
        quad(a, a + w, h, h, top.clone().multiplyScalar(0.96 + r() * 0.1), haze);
        a += w;
      }
    });
  }
  const g = new BufferGeometry();
  g.setAttribute('position', new Float32BufferAttribute(pos, 3));
  g.setAttribute('color', new Float32BufferAttribute(col, 3));
  return g;
}

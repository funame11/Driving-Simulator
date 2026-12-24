import {
  AdditiveBlending, BackSide, BufferAttribute, BufferGeometry, Color, DirectionalLight, DynamicDrawUsage, Fog, HemisphereLight, InstancedMesh, LineBasicMaterial, LineSegments,
  Matrix4, Mesh, MeshBasicMaterial, PlaneGeometry, PMREMGenerator, Scene, SphereGeometry, Vector3, type Texture, type WebGLRenderer,
} from 'three';
import { canvasTexture, rng, type Quality } from './materials';

export type TimeOfDay = 'day' | 'evening' | 'night';
export type Weather = 'clear' | 'rain';

interface Mood {
  top: string; mid: string; low: string; ground: string; cloud: string; cloudAlpha: number;
  sun: number; sunPower: number; sky: number; bounce: number; ambient: number; fog: number; exposure: number; elevation: number; azimuth: number;
}

const MOODS: Record<TimeOfDay, Mood> = {
  day: { top: '#3f7fc4', mid: '#8dbbe2', low: '#dce9ee', ground: '#8f9a86', cloud: '#ffffff', cloudAlpha: 0.75, sun: 0xfff1da, sunPower: 3.0, sky: 0xbcd6f0, bounce: 0x8d8a78, ambient: 1.25, fog: 0xcfdde4, exposure: 0.95, elevation: 48, azimuth: 35 },
  evening: { top: '#3c4a7c', mid: '#c2a099', low: '#ffd2a0', ground: '#6f6257', cloud: '#ffb59a', cloudAlpha: 0.7, sun: 0xffc08a, sunPower: 2.5, sky: 0xaeb0cc, bounce: 0x7d7468, ambient: 1.15, fog: 0xd9aa92, exposure: 0.95, elevation: 13, azimuth: 70 },
  night: { top: '#060b18', mid: '#0d1629', low: '#1c2740', ground: '#10141c', cloud: '#26314a', cloudAlpha: 0.5, sun: 0x8fa9d8, sunPower: 0.28, sky: 0x3a4a6c, bounce: 0x2a2826, ambient: 1.9, fog: 0x121a2b, exposure: 1.1, elevation: 40, azimuth: -60 },
};
const RAIN: Partial<Record<TimeOfDay, Partial<Mood>>> = {
  day: { top: '#76828c', mid: '#98a3aa', low: '#b9c1c4', cloud: '#7f8a92', sunPower: 0.7, sun: 0xdfe6ea, ambient: 1.5, fog: 0xaab4b9 },
  evening: { top: '#4a4c5c', mid: '#7b7078', low: '#a88f88', cloud: '#5b5661', sunPower: 0.6, ambient: 1.05, fog: 0x8f8184 },
  night: { cloud: '#1a2030', sunPower: 0.12, fog: 0x0e1420 },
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
  private envMap: Texture | null = null;
  private rain: LineSegments | null = null;
  private pools: InstancedMesh | null = null;
  private shadowSize = 90;
  private drops = 1400;

  constructor(readonly scene: Scene, private renderer: WebGLRenderer) {
    this.dome = new Mesh(new SphereGeometry(1, 32, 20), new MeshBasicMaterial({ side: BackSide, fog: false, depthWrite: false }));
    this.dome.renderOrder = -10;
    this.dome.frustumCulled = false;
    scene.add(this.dome, this.hemi, this.sun, this.sun.target);
  }

  setQuality(q: Quality) {
    this.sun.castShadow = q !== 'low';
    const s = q === 'high' ? 2048 : 1024;
    this.shadowSize = q === 'high' ? 64 : 48;
    this.sun.shadow.mapSize.set(s, s);
    this.sun.shadow.map?.dispose();
    this.sun.shadow.map = null;
    const c = this.sun.shadow.camera;
    c.left = c.bottom = -this.shadowSize;
    c.right = c.top = this.shadowSize;
    c.near = 1;
    c.far = 260;
    c.updateProjectionMatrix();
    this.sun.shadow.bias = -0.0006;
    this.sun.shadow.normalBias = 0.04;
    this.drops = q === 'low' ? 600 : 1400;
  }

  apply(time: TimeOfDay, weather: Weather, far: number, useEnvMap: boolean) {
    const m = { ...MOODS[time], ...(weather === 'rain' ? RAIN[time] : null) };
    this.night = time === 'night' ? 1 : time === 'evening' ? 0.45 : 0;
    this.wet = weather === 'rain';
    this.exposure = m.exposure;
    const tex = canvasTexture(1024, 512, (g) => {
      const gr = g.createLinearGradient(0, 0, 0, 512);
      gr.addColorStop(0, m.top);
      gr.addColorStop(0.36, m.mid);
      gr.addColorStop(0.495, m.low);
      gr.addColorStop(0.505, m.ground);
      gr.addColorStop(1, m.ground);
      g.fillStyle = gr;
      g.fillRect(0, 0, 1024, 512);
      const r = rng(31);
      if (time === 'night' && weather === 'clear') {
        for (let i = 0; i < 260; i++) {
          g.globalAlpha = 0.25 + r() * 0.6;
          g.fillStyle = '#dfe8ff';
          g.fillRect(r() * 1024, r() * 215, 1.3, 1.3);
        }
      }
      const blobs = weather === 'rain' ? 30 : 13;
      for (let i = 0; i < blobs; i++) {
        const cx = r() * 1024;
        const cy = (weather === 'rain' ? 40 : 120) + r() * (weather === 'rain' ? 190 : 95);
        const w = 40 + r() * 90;
        for (let k = 0; k < 16; k++) {
          const x = cx + (r() - 0.5) * w * 2;
          const y = cy + (r() - 0.6) * 16 - (1 - Math.abs(x - cx) / w) * 9;
          const s = 9 + r() * 22 * (1 - Math.abs(x - cx) / w / 1.3);
          for (const ox of [-1024, 0, 1024]) {
            const gg = g.createRadialGradient(x + ox, y, 0, x + ox, y, s);
            gg.addColorStop(0, m.cloud);
            gg.addColorStop(1, m.cloud + '00');
            g.globalAlpha = m.cloudAlpha * 0.42;
            g.fillStyle = gg;
            g.fillRect(x + ox - s, y - s * 0.7, s * 2, s * 1.4);
          }
        }
      }
      g.globalAlpha = 1;
    });
    this.dome.material.map?.dispose();
    this.dome.material.map = tex;
    this.dome.material.needsUpdate = true;
    // 最初に描いて奥行きを書かないので、小さくても必ず背景になる（遠くを切ったミラーにも映る）
    this.dome.scale.setScalar(60);

    const el = (m.elevation * Math.PI) / 180;
    const az = (m.azimuth * Math.PI) / 180;
    this.sunDir.set(Math.cos(el) * Math.sin(az), Math.sin(el), Math.cos(el) * Math.cos(az));
    this.sun.color.set(m.sun);
    this.sun.intensity = m.sunPower;
    this.hemi.color.set(m.sky);
    this.hemi.groundColor.set(m.bounce);
    const scene = this.scene;
    const fog = new Color(m.fog);
    scene.fog = new Fog(fog, weather === 'rain' ? 25 : far * 0.25, weather === 'rain' ? Math.min(far, 420) : far * 0.9);
    this.hemi.intensity = m.ambient;

    this.envMap?.dispose();
    this.envMap = null;
    scene.environment = null;
    if (useEnvMap) {
      const s = new Scene();
      const d = new Mesh(new SphereGeometry(50, 24, 16), new MeshBasicMaterial({ map: tex, side: BackSide }));
      s.add(d);
      const gen = new PMREMGenerator(this.renderer);
      this.envMap = gen.fromScene(s, 0.02).texture;
      gen.dispose();
      d.geometry.dispose();
      d.material.dispose();
      scene.environment = this.envMap;
      scene.environmentIntensity = 0.55;
      this.hemi.intensity = m.ambient * 0.6;
    }
    this.setRain(weather === 'rain');
    if (this.pools) this.pools.visible = this.night > 0.6;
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

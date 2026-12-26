import { ACESFilmicToneMapping, Frustum, HalfFloatType, MathUtils, Matrix4, Mesh, MeshBasicMaterial, OrthographicCamera, PCFShadowMap, PerspectiveCamera, PlaneGeometry, Scene, SRGBColorSpace, Vector3, WebGLRenderer, WebGLRenderTarget, type Object3D } from 'three';
import { LAYER } from './car/layers';
import { Mirrors, type ViewKey } from './car/mirrors';
import { PlayerCar } from './car/player';
import type { Look } from './input/controls';
import { box, circle, ColliderGrid, type Collider } from './physics/ground';
import { carById } from './physics/specs';
import { Vehicle } from './physics/vehicle';
import type { Settings } from './settings';
import { PeopleSim } from './traffic/people';
import { PeopleView } from './traffic/people-view';
import { TrafficSim } from './traffic/sim';
import { TrafficView } from './traffic/view';
import { turnBack } from './turnback';
import { still } from './world/builder';
import { buildCity } from './world/city';
import { Environment } from './world/env';
import { buildGinza } from './world/ginza';
import { loadGinza, type GinzaData } from './world/ginza-data';
import { HAND, Materials, setMaterialQuality, type Quality } from './world/materials';
import { webSource } from './world/route-data';
import { buildRoute } from './world/route';
import { buildParking } from './world/parking';
import { buildSchool } from './world/school';
import { buildSuburb } from './world/suburb';
import { findTarget, measureStall, type StallPose } from './world/stall';
import type { Stall, World } from './world/types';

export type CameraMode = 'cockpit' | 'chase' | 'top' | 'menu' | 'result';
/** 銀座だけは、先に街のデータを読み込んでおく */
let ginza: GinzaData | null = null;
const BUILD: Record<string, (m: Materials) => World | Promise<World>> = { school: buildSchool, parking: buildParking, city: buildCity, suburb: buildSuburb, ginza: (m) => buildGinza(m, ginza!), route: (m) => buildRoute(m, webSource()) };
const OTHER_CAR = '他の車';
const WALKER = '歩行者';
const CYCLIST = '自転車';
/** 出す歩行者と自転車の数と、出す範囲 [m] */
const PEOPLE = { low: [42, 7, 100], mid: [95, 16, 150], high: [130, 22, 180] } as const;
const PARKED = '停車中の車';

/** 画面に重ねて出すミラーの枠（画面左上からの px） */
export interface Panel {
  key: ViewKey;
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface Drive {
  lights: number;
  blinker: -1 | 0 | 1;
  hazard: boolean;
  wiper: number;
  belt: boolean;
  look: Look;
}

/** 場所・車・交通・カメラ・描画をまとめて動かす */
export class Session {
  readonly renderer: WebGLRenderer;
  readonly scene = still(new Scene());
  readonly camera = new PerspectiveCamera(58, 1, 0.1, 500);
  readonly env: Environment;
  world!: World;
  vehicle!: Vehicle;
  car!: PlayerCar;
  mode: CameraMode = 'menu';
  /** 指やマウスで動かした視線 */
  freeYaw = 0;
  freePitch = 0;
  /** 現在のウインカーの点灯（点滅の「点いている」瞬間） */
  blinkOn = false;
  contacts = 0;
  /** 車内の中央の画面に出す地図 */
  carMap: ((g: CanvasRenderingContext2D, w: number, h: number) => void) | null = null;
  panels: Panel[] = [];
  /** ふりかえりで真上から映す枠と、画面の高さに収める長さ [m] */
  focus: { stall: Stall; yaw: number; span: number } | null = null;
  /** 止まっている車がいない枠 */
  private free: Stall[] = [];
  private target: Stall | null = null;
  onImpact: (label: string, speed: number) => void = () => {};
  onBlink: (on: boolean) => void = () => {};
  /** 街の端に着いて、車の向きを変えたとき */
  onTurnBack: () => void = () => {};
  private mats: Materials | null = null;
  private traffic: TrafficSim | null = null;
  private trafficView: TrafficView | null = null;
  private people: PeopleSim | null = null;
  private peopleView: PeopleView | null = null;
  private mirrors!: Mirrors;
  private grid!: Pick<ColliderGrid, 'near'>;
  /** まわりの街を取り寄せているので、車を止めて待っている */
  waiting = false;
  /** 動きが重いとき、ミラーを1コマに1枚ずつ描く */
  eased = false;
  private near: Collider[] = [];
  private quality: Quality = 'mid';
  private look = { yaw: 0, pitch: 0, lean: 0 };
  private chase = { yaw: 0, y: 0, ready: false };
  private blinkT = 0;
  private flashing = false;
  private time = 0;
  private lastHit = -9;
  private overlay = new Scene();
  private overlayCam = new OrthographicCamera(0, 1, 0, 1, -1, 1);
  private overlayMesh: Record<ViewKey, Mesh<PlaneGeometry, MeshBasicMaterial>>;
  private eye = new Vector3();
  private at = new Vector3();
  private vel = new Vector3();
  private size = { w: 1, h: 1 };

  constructor(canvas: HTMLCanvasElement) {
    this.renderer = new WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' });
    this.renderer.toneMapping = ACESFilmicToneMapping;
    // シェーダーの誤りを調べると、作り終わるまで待たされる。開発のときだけ調べる
    this.renderer.debug.checkShaderErrors = import.meta.env.DEV;
    this.renderer.outputColorSpace = SRGBColorSpace;
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = PCFShadowMap;
    this.env = new Environment(this.scene, this.renderer);
    this.camera.rotation.order = 'YXZ';
    // 物の位置は、render の始めに1回だけ計算する（ミラーを描くたびには計算し直さない）
    this.scene.matrixWorldAutoUpdate = false;
    const mk = (flip: boolean) => {
      const g = new PlaneGeometry(1, 1).translate(0.5, 0.5, 0);
      const uv = g.getAttribute('uv');
      // 画面の y は下向き。鏡は左右も反転する
      for (let i = 0; i < uv.count; i++) uv.setXY(i, flip ? 1 - uv.getX(i) : uv.getX(i), 1 - uv.getY(i));
      const i = g.getIndex()!;
      for (let t = 0; t < i.count; t += 3) {
        const a = i.getX(t);
        i.setX(t, i.getX(t + 1));
        i.setX(t + 1, a);
      }
      const m = new Mesh(g, new MeshBasicMaterial({ depthTest: false, depthWrite: false }));
      m.visible = false;
      this.overlay.add(m);
      return m;
    };
    this.overlayMesh = { left: mk(true), right: mk(true), room: mk(true), back: mk(false) };
  }

  /** 画質によって変わる、材質と光の設定。場所を作る前に呼ぶ */
  setQuality(q: Quality) {
    this.quality = q;
    setMaterialQuality(q);
    this.env.setQuality(q);
  }

  /** keep: 今の車の状態を保ったまま作り直す（画質を変えたとき） */
  async loadWorld(s: Settings, keep = false) {
    const { place } = s;
    this.disposeCar();
    this.disposeTraffic();
    if (this.world) {
      this.world.dispose?.();
      this.scene.remove(this.world.root);
      this.world.root.traverse((o: Object3D) => (o as Mesh).geometry?.dispose());
      this.world.root.clear();
      this.mats?.dispose();
      this.mats = null;
      this.renderer.renderLists.dispose();
      // 片付けた分のメモリーが実際に空くのを待つ
      if (HAND) for (let i = 0; i < 3; i++) {
        this.renderer.clear();
        await new Promise((r) => setTimeout(r, 120));
      }
    }
    // 前の場所を片付けてから読み込み、2つぶんのメモリーを同時に使わないようにする
    if (place === 'ginza') ginza = await loadGinza(this.renderer, HAND || this.quality === 'low');
    this.mats = new Materials();
    this.world = await BUILD[place](this.mats);
    this.scene.add(this.world.root);
    this.grid = this.world.grid ?? new ColliderGrid(this.world.colliders);
    this.free = this.world.stalls.filter((p) => !this.world.colliders.some((c) => c.label === PARKED && Math.hypot(c.x - p.x, c.z - p.z) < 1.5));
    this.target = null;
    this.waiting = false;
    const lamps = () => this.env.setLamps(this.world.lamps, (x, z) => this.world.ground.height(x, z) - 0.1);
    this.world.onLamps = lamps;
    lamps();
    await this.prepare(s, keep);
    this.loadMood(s);
    this.loadCar(s, keep);
    await this.warm();
  }

  /** 描き始める前に、画面用とミラー用のシェーダーをまとめて用意する。1つずつ待たずにすむので、早く終わる */
  private async warm() {
    const r = this.renderer;
    r.compile(this.scene, this.camera);
    if (this.quality !== 'low') {
      r.setRenderTarget(this.mirrors.target.room);
      r.compile(this.scene, this.camera);
      r.setRenderTarget(null);
    }
    const until = performance.now() + 8000;
    const busy = () => r.info.programs?.some((p) => !(p as unknown as { isReady(): boolean }).isReady());
    while (busy() && performance.now() < until) await new Promise((ok) => setTimeout(ok, 8));
    this.prime();
  }

  /**
   * 運転席からの景色を小さく1回描いて、形や絵を GPU へ送っておく。
   * 運転を始めたときや、初めて見る向きを向いたときに、送り終わるまで止まるのを防ぐ
   */
  private prime() {
    const { mode, renderer: r, camera: cam } = this;
    const at = new WebGLRenderTarget(64, 36, { type: HalfFloatType, samples: this.mirrors.target.room.samples });
    this.mode = 'cockpit';
    this.vehicle.origin(this.at);
    this.moveCamera(0, 'none');
    cam.layers.enable(LAYER.exterior);
    cam.getWorldPosition(this.eye);
    this.world.detail?.(this.eye);
    this.env.update(this.at, this.eye, this.vel, this.time);
    this.scene.updateMatrixWorld();
    // 向いていない所の形も送る。メモリーの少ない端末では、見えた所から順に送る
    const all: Mesh[] = [];
    if (!HAND) this.scene.traverse((o) => { if (o.frustumCulled && (o as Mesh).isMesh) all.push(o as Mesh); });
    // 送るだけなので、描くのは三角形1つずつにする
    const range = new Map(all.map((o) => [o.geometry, { ...o.geometry.drawRange }]));
    for (const o of all) {
      o.frustumCulled = false;
      if (o.geometry.drawRange.count > 3) o.geometry.setDrawRange(0, 3);
    }
    r.setRenderTarget(at);
    r.render(this.scene, cam);
    r.setRenderTarget(null);
    for (const o of all) o.frustumCulled = true;
    for (const [g, d] of range) g.setDrawRange(d.start, d.count);
    at.dispose();
    this.mode = mode;
    this.moveCamera(0, 'none');
  }

  /** 走りながら読み込む場所で、出発位置（keep なら今の位置）のまわりがそろうのを待つ */
  async prepare(s: Settings, keep = false) {
    const p = keep && this.vehicle ? this.vehicle.origin(new Vector3()) : this.world.spawns[s.spawn] ?? this.world.spawns[0];
    await this.world.load?.(p.x, p.z);
  }

  loadMood(s: Settings) {
    this.env.apply(s.time, s.weather, this.viewFar, this.quality !== 'low', s.place === 'suburb' ? 'hills' : s.place === 'route' ? 'plain' : 'town');
    this.mats!.setMood(this.env.night, this.env.wet);
    this.renderer.toneMappingExposure = this.env.exposure;
    this.camera.far = this.viewFar;
    if (this.vehicle) this.vehicle.wet = this.env.wet ? 0.7 : 1;
  }

  private get viewFar() {
    return this.quality === 'low' ? Math.min(this.world.far, 700) : this.world.far;
  }

  loadCar(s: Settings, keep = false) {
    this.disposeCar();
    const spec = carById(s.car);
    if (!keep) this.vehicle = new Vehicle(spec);
    this.vehicle.wet = this.env.wet ? 0.7 : 1;
    this.car = new PlayerCar(this.vehicle, spec.colors[s.color] ?? spec.colors[0], this.quality !== 'low');
    this.scene.add(this.car.root);
    this.mirrors = new Mirrors(this.car, this.quality, this.viewFar);
    this.fitMirrors();
    this.applyMirrors(s);
    for (const k of ['left', 'right', 'room', 'back'] as const) {
      this.overlayMesh[k].material.map = this.mirrors.target[k].texture;
      this.overlayMesh[k].material.needsUpdate = true;
    }
    if (keep) this.loadTraffic(s);
    else this.respawn(s);
  }

  applyMirrors(s: Settings) {
    for (const k of ['left', 'right', 'room'] as const) this.mirrors.adjust(k, s.mirror[k][0], s.mirror[k][1]);
  }

  /** 出発位置に戻す */
  respawn(s: Settings) {
    const p = this.world.spawns[s.spawn] ?? this.world.spawns[0];
    this.vehicle.place(p.x, p.z, p.yaw, this.world.ground);
    this.contacts = 0;
    this.target = null;
    this.chase.ready = false;
    this.loadTraffic(s);
    this.car.sync(1, { lights: 0, brake: false, reverse: false, left: false, right: false });
  }

  loadTraffic(s: Settings) {
    this.disposeTraffic();
    const w = this.world;
    if (!w.lanes || !w.traffic || !s.traffic) return;
    const n = this.quality === 'low' ? Math.ceil(w.traffic * 0.7) : w.traffic;
    this.traffic = new TrafficSim(w.lanes, w.signals, n, this.vehicle.origin(new Vector3()), w.id === 'suburb' || w.id === 'city' || w.id === 'ginza' || w.id === 'route' ? undefined : [0, 1, 2, 3], w.roam);
    this.trafficView = new TrafficView(this.traffic, w.ground, this.quality === 'high');
    this.scene.add(this.trafficView.group);
    if (!w.walk) return;
    const [walkers, bikes, reach] = PEOPLE[this.quality];
    this.people = new PeopleSim(w.walk, walkers, bikes, reach, this.vehicle.origin(new Vector3()));
    this.traffic.crossings = this.people.crossings;
    this.peopleView = new PeopleView(this.people, w.ground, this.quality === 'high');
    this.scene.add(this.peopleView.group);
  }

  private disposeCar() {
    if (!this.car) return;
    this.scene.remove(this.car.root);
    this.mirrors.dispose();
    this.car.dispose();
  }

  private disposeTraffic() {
    if (this.peopleView) {
      this.scene.remove(this.peopleView.group);
      this.peopleView.dispose();
      this.people = this.peopleView = null;
    }
    if (!this.trafficView) return;
    this.scene.remove(this.trafficView.group);
    this.trafficView.dispose();
    this.traffic = this.trafficView = null;
  }

  resize(w: number, h: number, ratio: number) {
    this.size = { w, h };
    this.renderer.setPixelRatio(ratio);
    this.renderer.setSize(w, h, false);
    this.camera.aspect = w / h;
    this.overlayCam.right = w;
    this.overlayCam.top = 0;
    this.overlayCam.bottom = h;
    this.overlayCam.updateProjectionMatrix();
  }

  /** ミラーを、画面に見える大きさに合わせた細かさで描く。割合は、運転席から車内の鏡や画面が見える幅 */
  fitMirrors() {
    const width = (k: ViewKey, inside: number) => Math.max(inside * this.size.w, this.panels.find((p) => p.key === k)?.w ?? 0) * this.renderer.getPixelRatio();
    this.mirrors?.fit({ left: width('left', 0.13), right: width('right', 0.13), room: width('room', 0.37), back: width('back', 0.3) });
  }

  /** 街の端では、見えない壁にぶつかる前に、来たほうへ向きを変える */
  private keepInside(outside: (x: number, z: number) => boolean) {
    const v = this.vehicle;
    const reach = v.spec.wheelbase / 2 + v.spec.frontOverhang + 2.5 + v.speed * 0.15;
    if (!outside(this.at.x - Math.sin(v.yaw) * reach, this.at.z - Math.cos(v.yaw) * reach)) return;
    const cars = this.traffic?.cars ?? [];
    const p = turnBack({ x: this.at.x, z: this.at.z, yaw: v.yaw }, v.spec, this.world, (x, z, r) => [
      ...this.grid.near(x, z, r, []), ...cars.filter((c) => Math.hypot(c.x - x, c.z - z) < r + c.length).map((c) => box(c.x, c.z, 0.86, c.length / 2, c.yaw, OTHER_CAR)),
    ]);
    v.place(p.x, p.z, p.yaw, this.world.ground);
    v.origin(this.at);
    this.chase.ready = false;
    this.onTurnBack();
  }

  /** 1コマ進める。running が false なら車は動かさない */
  update(dt: number, running: boolean, d: Drive, clock: string) {
    const v = this.vehicle;
    const w = this.world;
    this.time += dt;
    const f = this.car.frame;

    // ウインカー・ハザードの点滅。操作した瞬間から点く
    const flashing = d.blinker !== 0 || d.hazard;
    if (flashing && !this.flashing) this.blinkT = 0;
    this.flashing = flashing;
    this.blinkT += dt;
    const on = flashing && this.blinkT % 0.7 < 0.37;
    if (on !== this.blinkOn) {
      this.blinkOn = on;
      if (running) this.onBlink(on);
    }

    v.origin(this.at);
    this.waiting = w.follow ? !w.follow(this.at.x, this.at.z) : false;
    if (this.waiting) running = false;
    if (running) {
      const reach = v.spec.length / 2 + 2.5;
      this.grid.near(this.at.x, this.at.z, reach, this.near);
      if (this.traffic) for (const c of this.traffic.cars) {
        if (Math.hypot(c.x - this.at.x, c.z - this.at.z) < reach + c.length) this.near.push(box(c.x, c.z, 0.86, c.length / 2, c.yaw, OTHER_CAR));
      }
      if (this.people) for (const p of this.people.people) {
        if (p.on && Math.hypot(p.x - this.at.x, p.z - this.at.z) < reach + 1) this.near.push(p.bike ? box(p.x, p.z, 0.25, 0.8, p.yaw, CYCLIST) : circle(p.x, p.z, 0.26, WALKER));
      }
      v.advance(dt, w.ground, this.near);
      if (v.impact) {
        const hit = v.impact;
        v.impact = null;
        if (this.time - this.lastHit > 0.6) {
          this.contacts++;
          this.onImpact(hit.label, hit.speed);
        }
        this.lastHit = this.time;
        if (hit.label === WALKER || hit.label === CYCLIST) this.people?.startle(this.at.x, this.at.z);
        if (hit.label === OTHER_CAR && this.traffic) {
          let best = this.traffic.cars[0];
          const far = (c: { x: number; z: number }) => Math.hypot(c.x - this.at.x, c.z - this.at.z);
          for (const c of this.traffic.cars) if (far(c) < far(best)) best = c;
          best.halted = 6;
        }
      }
      v.origin(this.at);
      if (w.outside && v.speed > 0.3) this.keepInside(w.outside);
    }
    const yaw = v.yaw;
    const dx = -Math.sin(yaw);
    const dz = -Math.cos(yaw);
    w.signals?.update(dt);
    const mid = f.z(f.L / 2); // 車体の中央は車軸の中央と少しずれる
    const me = { x: this.at.x - dx * mid, z: this.at.z - dz * mid, dx, dz, speed: v.speed, length: v.spec.length, width: v.spec.width, blinker: d.hazard ? 0 : d.blinker };
    this.traffic?.update(dt, me);
    this.people?.update(dt, this.at, me, this.traffic!.cars);
    this.peopleView?.update(this.env.wet, this.eye);
    this.trafficView?.update(this.env.night, this.env.wet, this.time % 0.72 < 0.38, this.eye);
    w.update?.(dt, this.time);

    const p = v.power;
    const power = p.engine !== 'off';
    this.car.sync(dt, {
      lights: d.lights, brake: v.input.brake > 0.03, reverse: power && p.gear === 'R',
      left: on && (d.hazard || d.blinker < 0), right: on && (d.hazard || d.blinker > 0),
    });
    this.car.interior.cluster.draw({
      power, engine: p.engine === 'on', kmh: v.kmh, rpm: p.rpm, gear: p.gear, left: on && (d.hazard || d.blinker < 0), right: on && (d.hazard || d.blinker > 0),
      belt: !d.belt, parking: v.input.parkingBrake, lights: d.lights, abs: v.absActive, esc: v.escActive || v.tcsActive, odo: v.odo, powerFlow: p.isEv ? (p.regen > 0 ? -p.regen : p.load) : p.load,
    }, dt);
    this.car.interior.update(dt, {
      steer: v.steerAngle, blinker: d.blinker, gear: p.gear, wiper: power ? d.wiper : 0, rain: this.env.wet, speed: v.speed, power, camera: this.mirrors.target.back.texture, place: w.name, clock, map: this.carMap,
    });
    this.moveCamera(dt, d.look);
    this.vel.set(dx * v.speed, 0, dz * v.speed);
    this.camera.getWorldPosition(this.eye);
    w.detail?.(this.eye);
    this.env.update(this.at, this.eye, this.vel, this.time);
  }

  private moveCamera(dt: number, look: Look) {
    const v = this.vehicle;
    const cam = this.camera;
    const aspect = this.size.w / this.size.h;
    const fit = (vertical: number, minHorizontal: number) => {
      const need = MathUtils.radToDeg(2 * Math.atan(Math.tan(MathUtils.degToRad(minHorizontal / 2)) / aspect));
      return Math.min(84, Math.max(vertical, need));
    };
    if (this.mode === 'cockpit') {
      const e = this.car.interior.eye;
      if (cam.parent !== this.car.root) this.car.root.add(cam);
      cam.layers.set(LAYER.world);
      cam.layers.enable(LAYER.interior);
      const to = { none: [0, -0.075, 0], left: [1.22, -0.1, 0], right: [-1.12, -0.1, 0], back: [2.72, -0.1, 1] }[look];
      const k = 1 - Math.exp(-dt * 11);
      this.look.yaw += (to[0] + this.freeYaw - this.look.yaw) * k;
      this.look.pitch += (to[1] + this.freePitch - this.look.pitch) * k;
      this.look.lean += (to[2] - this.look.lean) * k;
      const g = (a: number, m: number) => MathUtils.clamp(a * 0.0035, -m, m);
      cam.position.set(e.x - this.look.lean * 0.16 + g(v.ay, 0.03), e.y + this.look.lean * 0.02, e.z + g(v.ax, 0.03));
      cam.rotation.set(this.look.pitch, this.look.yaw, 0);
      cam.fov = fit(this.fov, 62);
      cam.near = 0.08;
    } else {
      if (cam.parent) cam.removeFromParent();
      cam.layers.set(LAYER.world);
      cam.layers.enable(LAYER.exterior);
      const L = v.spec.length;
      cam.near = 0.2;
      if (this.mode === 'chase') {
        const turn = look === 'left' ? 1.4 : look === 'right' ? -1.4 : look === 'back' ? Math.PI : 0;
        if (!this.chase.ready) {
          this.chase.yaw = v.yaw;
          this.chase.y = this.at.y;
          this.chase.ready = true;
        }
        let d = v.yaw - this.chase.yaw;
        d = Math.atan2(Math.sin(d), Math.cos(d));
        this.chase.yaw += d * (1 - Math.exp(-dt * 4.5));
        this.chase.y += (this.at.y - this.chase.y) * (1 - Math.exp(-dt * 9));
        const yaw = this.chase.yaw + turn + this.freeYaw;
        const r = L * 0.62 + 4.3;
        const h = v.spec.height * 0.55 + 1.75 - this.freePitch * 4;
        const x = this.at.x + Math.sin(yaw) * r;
        const z = this.at.z + Math.cos(yaw) * r;
        const floor = this.world.ground.height(x, z) + 0.5;
        cam.position.set(x, Math.max(floor, this.chase.y + h), z);
        cam.lookAt(this.at.x - Math.sin(yaw) * 2, this.chase.y + v.spec.height * 0.62, this.at.z - Math.cos(yaw) * 2);
        cam.fov = fit(52, 50);
      } else if (this.mode === 'top') {
        const h = 13 + L * 1.1 + Math.min(20, Math.abs(v.speed) * 0.9);
        const f = 1.5 + v.speed * 0.5;
        const px = this.at.x - Math.sin(v.yaw) * f;
        const pz = this.at.z - Math.cos(v.yaw) * f;
        cam.position.set(px, this.at.y + h, pz);
        cam.rotation.set(-Math.PI / 2, v.yaw, 0, 'YXZ');
        cam.fov = fit(48, 40);
      } else if (this.mode === 'result' && this.focus) {
        const { stall, yaw, span } = this.focus;
        cam.fov = 30;
        cam.position.set(stall.x, this.world.ground.height(stall.x, stall.z) + span / 2 / Math.tan(MathUtils.degToRad(15)), stall.z);
        cam.rotation.set(-Math.PI / 2, yaw, 0, 'YXZ');
      } else {
        const a = v.yaw + 2.5 + Math.sin(this.time * 0.11) * 0.55;
        const r = L * 0.75 + 3.4;
        const x = this.at.x + Math.sin(a) * r;
        const z = this.at.z + Math.cos(a) * r;
        cam.position.set(x, Math.max(this.at.y + 1.5, this.world.ground.height(x, z) + 1), z);
        cam.lookAt(this.at.x, this.at.y + 0.72, this.at.z);
        cam.fov = fit(40, 44);
      }
    }
    const [ox, oy] = this.mode === 'menu' || this.mode === 'result' ? this.menuShift : [0, this.mode === 'top' ? 0 : this.raise];
    if (ox || oy) cam.setViewOffset(this.size.w, this.size.h, ox * this.size.w, oy * this.size.h, this.size.w, this.size.h);
    else if (cam.view) cam.clearViewOffset();
    cam.updateProjectionMatrix();
    cam.updateWorldMatrix(true, false);
  }
  fov = 58;
  /** メニューで隠れない側に車を寄せる量（画面に対する割合） */
  menuShift: [number, number] = [0, 0];
  /** 画面の下が操作ボタンで隠れるぶん、景色を上に寄せる量 */
  raise = 0;

  /** 見えない区画を、描く前にまとめて外す */
  private cull(cam: PerspectiveCamera, near: number) {
    if (!this.world.cull) return;
    this.world.cull(this.view.setFromProjectionMatrix(this.viewM.multiplyMatrices(cam.projectionMatrix, cam.matrixWorldInverse)), near);
  }
  private view = new Frustum();
  private viewM = new Matrix4();

  render() {
    const r = this.renderer;
    this.scene.updateMatrixWorld();
    const inside = this.mode === 'cockpit';
    const use: Record<ViewKey, boolean> = { left: inside, right: inside, room: inside, back: inside && this.vehicle.power.gear === 'R' && this.vehicle.power.engine !== 'off' };
    for (const p of this.panels) use[p.key] = true;
    // 見えていない車内のミラーは、描かずに軽くする
    if (inside) {
      const y = this.look.yaw;
      const shown = new Set(this.panels.map((p) => p.key));
      if (y < 0.35 && !shown.has('left')) use.left = false;
      if (y > -0.1 && !shown.has('right')) use.right = Math.abs(y) < 0.6 && this.camera.aspect > 1.5;
      if (y < -0.7 || y > 1.7) use.room = false;
    }
    this.mirrors.render(r, this.scene, use, [this.env.sun.target], this.eased, (cam) => this.cull(cam, 0));
    this.cull(this.camera, 150);
    r.render(this.scene, this.camera);
    for (const k of ['left', 'right', 'room', 'back'] as const) this.overlayMesh[k].visible = false;
    if (this.panels.length) {
      for (const p of this.panels) {
        const m = this.overlayMesh[p.key];
        m.visible = true;
        m.position.set(p.x, p.y, 0);
        m.scale.set(p.w, p.h, 1);
      }
      r.autoClear = false;
      r.render(this.overlay, this.overlayCam);
      r.autoClear = true;
    }
  }

  /** 車のいる所と向き */
  get here() {
    const p = this.vehicle.origin(new Vector3());
    return { x: p.x, z: p.z, yaw: this.vehicle.yaw };
  }

  /** 車のいる場所の制限速度 [km/h] */
  limit(): number | null {
    const v = this.vehicle;
    const { x, z } = this.at;
    const own = this.world.limitAt?.(x, z);
    if (own != null) return own;
    const hit = this.world.lanes?.nearest(x, z, -Math.sin(v.yaw), -Math.cos(v.yaw), 3.4, false);
    return hit ? Math.round((hit.lane.limit * 3.6) / 10) * 10 : null;
  }

  /** 車軸の中間から車体の中央まで（うしろが +）[m] */
  private get mid() {
    const f = this.car.frame;
    return f.z(f.L / 2);
  }

  /** 駐車枠に入っていれば、枠に対する位置を測る */
  measureStall(): StallPose | null {
    return measureStall(this.world.stalls, this.vehicle.spec, this.at.x, this.at.z, this.vehicle.yaw, this.mid);
  }

  /** バックで入れようとしている、空いた枠 */
  aimStall(): StallPose | null {
    const p = findTarget(this.free, this.vehicle.spec, this.at.x, this.at.z, this.vehicle.yaw, this.mid, this.target);
    this.target = p?.stall ?? null;
    return p;
  }

  /** 地面の点が、画面のどこに映るか（左上からの px） */
  project(x: number, z: number): [number, number] {
    const p = new Vector3(x, this.world.ground.height(x, z), z).project(this.camera);
    return [((p.x + 1) / 2) * this.size.w, ((1 - p.y) / 2) * this.size.h];
  }
}

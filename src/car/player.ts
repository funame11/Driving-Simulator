import { AdditiveBlending, BufferGeometry, Group, Mesh, MeshBasicMaterial, PlaneGeometry, SpotLight, type Material } from 'three';
import type { Vehicle } from '../physics/vehicle';
import { getQuality, HAND, PHONE } from '../world/materials';
import { Interior } from './interior';
import { LAYER } from './layers';
import { BodyFrame, carMaterial, carShape, contactShadow, dropSkin, wheelShape, type Detail } from './shape';

export interface LampState {
  /** 0 消灯, 1 車幅灯, 2 ロービーム, 3 ハイビーム */
  lights: number;
  brake: boolean;
  reverse: boolean;
  left: boolean;
  right: boolean;
}

/** 自分の車の見た目（外側・車内・灯火） */
export class PlayerCar {
  readonly root = new Group();
  readonly interior: Interior;
  readonly frame: BodyFrame;
  private wheels: Mesh[] = [];
  /** 車の絵の細かさ */
  private detail: Detail = getQuality() === 'high' && !PHONE ? 2 : 1;
  private lamps: Record<'head' | 'tail' | 'left' | 'right' | 'back', MeshBasicMaterial>;
  private beams: SpotLight[] = [];
  private owned: Material[] = [];

  constructor(readonly vehicle: Vehicle, color: number, castShadow: boolean) {
    const spec = vehicle.spec;
    const shape = carShape(spec);
    this.frame = new BodyFrame(spec);
    this.root.matrixAutoUpdate = false;
    const own = <T extends Material>(m: T): T => { this.owned.push(m); return m; };
    const paint = own(carMaterial(spec, color, this.detail));
    // 光は、描いてあるランプの上に重ねる
    const lamp = (c: number) => own(new MeshBasicMaterial({ color: c, transparent: true, opacity: 0, blending: AdditiveBlending, depthWrite: false, toneMapped: false, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -4 }));
    this.lamps = { head: lamp(0xfff3d6), tail: lamp(0xff2614), left: lamp(0xff9412), right: lamp(0xff9412), back: lamp(0xffffff) };

    const put = (g: Mesh['geometry'], m: Material) => {
      const o = new Mesh(g, m);
      o.layers.set(LAYER.exterior);
      o.receiveShadow = true;
      this.root.add(o);
      return o;
    };
    put(shape.body, paint);
    for (const [g, m] of [[shape.head, 'head'], [shape.tail, 'tail'], [shape.blinkL, 'left'], [shape.blinkR, 'right'], [shape.reverse, 'back']] as const) put(g, this.lamps[m]).receiveShadow = false;
    const wheel = wheelShape(spec);
    for (const w of vehicle.wheels) {
      const m = put(wheel, paint);
      m.rotation.order = 'YXZ';
      m.position.set(w.x, spec.tireRadius, w.z);
      this.wheels.push(m);
    }
    if (castShadow) {
      // 運転席からの視点でも、車の影は路面に落ちるようにする
      const ghost = own(new MeshBasicMaterial({ colorWrite: false, depthWrite: false }));
      const g = new BufferGeometry();
      for (const [k, a] of Object.entries(shape.body.attributes)) g.setAttribute(k, a);
      g.setIndex(shape.body.index);
      const s = new Mesh(g, ghost);
      s.castShadow = true;
      // 影の地図にだけ描き、画面には1つも頂点を送らない
      s.onBeforeShadow = () => g.setDrawRange(0, Infinity);
      s.onAfterShadow = () => g.setDrawRange(0, 0);
      g.setDrawRange(0, 0);
      this.root.add(s);
    }

    const under = own(new MeshBasicMaterial({ map: contactShadow(), transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -3, polygonOffsetUnits: -6 }));
    const blob = new Mesh(new PlaneGeometry(spec.width * 1.42, spec.length * 1.08).rotateX(-Math.PI / 2), under);
    blob.position.set(0, 0.012, this.frame.z(spec.length / 2));
    this.root.add(blob);

    this.interior = new Interior(spec, paint);
    this.root.add(this.interior.group);

    const n = getQuality() === 'high' ? 2 : 1;
    for (let i = 0; i < n; i++) {
      const l = new SpotLight(0xfff2d8, 0, 120, 0.62, 0.7, 1.4);
      const x = n === 1 ? 0 : (i ? 1 : -1) * (this.frame.hw - 0.3);
      l.position.set(x, spec.body.noseH - 0.12, this.frame.z(0) - 0.1);
      l.target.position.set(x * 1.2 - 0.3, 0, this.frame.z(0) - 20);
      this.root.add(l, l.target);
      this.beams.push(l);
    }
    // 自分の車は目の前にあるので、先に描く。車内や車体に隠れる街は、色を計算しなくてすむ
    this.root.traverse((o) => {
      const m = o as Mesh;
      if (m.isMesh && !(m.material as Material).transparent) m.renderOrder = -20;
    });
  }

  sync(dt: number, s: LampState) {
    const v = this.vehicle;
    v.matrix(this.root.matrix);
    this.root.matrixWorldNeedsUpdate = true;
    v.wheels.forEach((w, i) => {
      const m = this.wheels[i];
      const flip = w.x < 0;
      m.position.y = v.spec.tireRadius + w.travel;
      m.rotation.y = w.steer + (flip ? Math.PI : 0);
      m.rotation.x = flip ? w.spin : -w.spin;
    });
    // 電球らしく、点くのも消えるのも少しだけなめらかに
    const go = (m: MeshBasicMaterial, to: number, speed = 22) => {
      m.opacity += (to - m.opacity) * Math.min(1, dt * speed);
      m.visible = m.opacity > 0.01;
    };
    go(this.lamps.head, s.lights >= 2 ? 1 : s.lights === 1 ? 0.4 : 0);
    go(this.lamps.tail, s.brake ? 0.95 : s.lights ? 0.32 : 0);
    go(this.lamps.left, s.left ? 1 : 0);
    go(this.lamps.right, s.right ? 1 : 0);
    go(this.lamps.back, s.reverse ? 0.9 : 0);
    // 消すときも明るさを0にするだけにする。ライトの数が変わると、すべてのシェーダーを作り直して止まってしまう
    const n = this.beams.length;
    for (const l of this.beams) {
      const high = s.lights === 3;
      l.intensity = s.lights >= 2 ? ((high ? 240 : 78) / n) : 0;
      l.angle = high ? 0.5 : 0.66;
      l.target.position.y = high ? 0.2 : -0.6;
      l.target.position.z = this.frame.z(0) - (high ? 40 : 15);
      l.distance = high ? 170 : 75;
    }
  }

  dispose() {
    this.interior.dispose();
    if (this.detail === 2 || HAND) dropSkin(this.vehicle.spec, this.detail);
    for (const m of this.owned) m.dispose();
    for (const l of this.beams) l.dispose();
  }
}

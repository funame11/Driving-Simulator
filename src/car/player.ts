import { Group, Mesh, MeshBasicMaterial, MeshStandardMaterial, SpotLight, type Material, type MeshLambertMaterial } from 'three';
import type { Vehicle } from '../physics/vehicle';
import { getQuality, mat } from '../world/materials';
import { Interior } from './interior';
import { LAYER } from './layers';
import { BodyFrame, carShape } from './shape';

type Lit = MeshStandardMaterial | MeshLambertMaterial;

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
  private lamps: Record<'head' | 'tail' | 'left' | 'right' | 'back', Lit>;
  private beams: SpotLight[] = [];
  private owned: Material[] = [];

  constructor(readonly vehicle: Vehicle, color: number, castShadow: boolean) {
    const spec = vehicle.spec;
    const shape = carShape(spec);
    this.frame = new BodyFrame(spec);
    this.root.matrixAutoUpdate = false;
    const own = <T extends Material>(m: T): T => { this.owned.push(m); return m; };
    const paint = own(mat({ color, rough: 0.32, metal: 0.2 }));
    const trim = own(mat({ vertexColors: true, rough: 0.55 }));
    const glass = own(mat({ color: 0x1c262b, rough: 0.08, metal: 0.3 }));
    const lamp = (c: number, e: number) => own(mat({ color: c, emissive: e, rough: 0.3 }));
    this.lamps = { head: lamp(0xd9dde0, 0xfff3d6), tail: lamp(0x7a1210, 0xff1f12), left: lamp(0xb05a10, 0xff8a10), right: lamp(0xb05a10, 0xff8a10), back: lamp(0xc9cccf, 0xffffff) };

    const put = (g: Mesh['geometry'], m: Material) => {
      const o = new Mesh(g, m);
      o.layers.set(LAYER.exterior);
      o.receiveShadow = true;
      this.root.add(o);
      return o;
    };
    put(shape.paint, paint);
    put(shape.trim, trim);
    put(shape.glass, glass);
    put(shape.head, this.lamps.head);
    put(shape.tail, this.lamps.tail);
    put(shape.blinkL, this.lamps.left);
    put(shape.blinkR, this.lamps.right);
    put(shape.reverse, this.lamps.back);
    for (const w of vehicle.wheels) {
      const m = put(shape.wheel, trim);
      m.rotation.order = 'YXZ';
      m.position.set(w.x, spec.tireRadius, w.z);
      this.wheels.push(m);
    }
    if (castShadow) {
      // 運転席からの視点でも、車の影は路面に落ちるようにする
      const ghost = own(new MeshBasicMaterial({ colorWrite: false, depthWrite: false }));
      const s = new Mesh(shape.paint, ghost);
      s.castShadow = true;
      this.root.add(s);
    }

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
    const go = (m: Lit, to: number, speed = 22) => { m.emissiveIntensity += (to - m.emissiveIntensity) * Math.min(1, dt * speed); };
    go(this.lamps.head, s.lights >= 2 ? 2.6 : s.lights === 1 ? 0.6 : 0);
    go(this.lamps.tail, s.brake ? 2.2 : s.lights ? 0.45 : 0);
    go(this.lamps.left, s.left ? 2.2 : 0);
    go(this.lamps.right, s.right ? 2.2 : 0);
    go(this.lamps.back, s.reverse ? 1.8 : 0);
    const n = this.beams.length;
    for (const l of this.beams) {
      const high = s.lights === 3;
      l.intensity = s.lights >= 2 ? ((high ? 420 : 210) / n) : 0;
      l.angle = high ? 0.5 : 0.66;
      l.target.position.y = high ? 0.2 : -0.6;
      l.target.position.z = this.frame.z(0) - (high ? 40 : 15);
      l.distance = high ? 170 : 75;
      l.visible = s.lights >= 2;
    }
  }

  dispose() {
    this.interior.dispose();
    for (const m of this.owned) m.dispose();
    for (const l of this.beams) l.dispose();
  }
}

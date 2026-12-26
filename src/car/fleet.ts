import { Color, DynamicDrawUsage, Group, InstancedMesh, Matrix4, MeshBasicMaterial, PlaneGeometry, type Material } from 'three';
import type { CarSpec } from '../physics/specs';
import { still } from '../world/builder';
import { getQuality, HAND } from '../world/materials';
import { carMaterial, carModel, contactShadow } from './shape';

/** これより遠い車の影は、影の地図に入らない [m]（日が低いときの、影の伸びる向きまで見込む） */
const CAST = 150;

/** 影のように地面へ重ねる材質 */
export const underMaterial = () => new MeshBasicMaterial({ map: contactShadow(), transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -3, polygonOffsetUnits: -6 });
export const underShape = (spec: CarSpec) => new PlaneGeometry(spec.width * 1.42, spec.length * 1.08).rotateX(-Math.PI / 2).translate(0, 0.02, spec.length / 2 - spec.frontOverhang - spec.wheelbase / 2);

/** 同じ車種の車をまとめて描く。遠い車は粗い形にする */
export class Fleet {
  readonly group = still(new Group());
  /** 遠い車のうち、影が見える近さの台数。足すときは、この車を先にする */
  private casters = 0;
  private rest: [Matrix4, number][] = [];
  private spare: Matrix4[] = [];
  private near: InstancedMesh;
  private far: InstancedMesh;
  private under: InstancedMesh;
  private c = new Color();

  constructor(spec: CarSpec, n: number, own: <T extends Material>(m: T) => T, under: Material, shadow: boolean) {
    const m = own(carMaterial(spec, 0xffffff));
    const make = (g: InstancedMesh['geometry'], mt: Material) => {
      const o = new InstancedMesh(g, mt, n);
      o.instanceMatrix.setUsage(DynamicDrawUsage);
      o.frustumCulled = false;
      this.group.add(o);
      return o;
    };
    this.near = make(carModel(spec, false), m);
    this.far = make(carModel(spec, true), m);
    for (const o of [this.near, this.far]) {
      o.castShadow = shadow;
      o.receiveShadow = true;
      o.setColorAt(0, this.c.set(0xffffff));
    }
    // 影の地図の外にいる車は、影の地図には描かない
    let all = 0;
    this.far.onBeforeShadow = () => { all = this.far.count; this.far.count = this.casters; };
    this.far.onAfterShadow = () => { this.far.count = all; };
    this.under = make(underShape(spec), under);
  }

  begin() {
    this.near.count = this.far.count = this.under.count = this.casters = 0;
  }
  /** dist2 は見ている場所からの距離の2乗 */
  add(M: Matrix4, color: number, dist2: number) {
    if (dist2 < 6400) this.under.setMatrixAt(this.under.count++, M);
    if (dist2 > CAST ** 2) {
      // M は使い回されることがあるので、写しておく
      this.rest.push([(this.spare.pop() ?? new Matrix4()).copy(M), color]);
      return;
    }
    const o = dist2 < (getQuality() === 'high' ? (HAND ? 25 : 32) : getQuality() === 'mid' ? 22 : 12) ** 2 ? this.near : this.far;
    this.put(o, M, color);
  }
  private put(o: InstancedMesh, M: Matrix4, color: number) {
    o.setMatrixAt(o.count, M);
    o.setColorAt(o.count++, this.c.set(color));
  }
  end() {
    this.casters = this.far.count;
    for (const [M, color] of this.rest) {
      this.put(this.far, M, color);
      this.spare.push(M);
    }
    this.rest.length = 0;
    for (const o of [this.near, this.far, this.under]) {
      o.visible = o.count > 0;
      o.instanceMatrix.needsUpdate = true;
      if (o.instanceColor) o.instanceColor.needsUpdate = true;
    }
  }
  dispose() {
    for (const o of [this.near, this.far, this.under]) o.dispose();
  }
}

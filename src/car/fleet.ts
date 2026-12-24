import { Color, DynamicDrawUsage, Group, InstancedMesh, MeshBasicMaterial, PlaneGeometry, type Material, type Matrix4 } from 'three';
import type { CarSpec } from '../physics/specs';
import { getQuality } from '../world/materials';
import { carMaterial, carModel, contactShadow } from './shape';

/** 影のように地面へ重ねる材質 */
export const underMaterial = () => new MeshBasicMaterial({ map: contactShadow(), transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -3, polygonOffsetUnits: -6 });
export const underShape = (spec: CarSpec) => new PlaneGeometry(spec.width * 1.42, spec.length * 1.08).rotateX(-Math.PI / 2).translate(0, 0.02, spec.length / 2 - spec.frontOverhang - spec.wheelbase / 2);

/** 同じ車種の車をまとめて描く。遠い車は粗い形にする */
export class Fleet {
  readonly group = new Group();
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
    this.under = make(underShape(spec), under);
  }

  begin() {
    this.near.count = this.far.count = this.under.count = 0;
  }
  /** dist2 は見ている場所からの距離の2乗 */
  add(M: Matrix4, color: number, dist2: number) {
    const o = dist2 < (getQuality() === 'high' ? 32 : getQuality() === 'mid' ? 22 : 12) ** 2 ? this.near : this.far;
    o.setMatrixAt(o.count, M);
    o.setColorAt(o.count++, this.c.set(color));
    if (dist2 < 6400) this.under.setMatrixAt(this.under.count++, M);
  }
  end() {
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

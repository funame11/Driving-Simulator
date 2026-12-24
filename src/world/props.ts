import { Matrix4, Quaternion, Vector3, type Group } from 'three';
import { Fleet, underMaterial } from '../car/fleet';
import { box, type Collider } from '../physics/ground';
import { CARS } from '../physics/specs';
import type { Kit } from './kit';

const Y = new Vector3(0, 1, 0);

/** 停めた車を、車種ごとにまとめて描く。場所を作り終えたら1回呼び、返ってきた関数に目の位置を渡し続ける */
export function placeCars(k: Kit, root: Group) {
  const under = k.m.own(underMaterial());
  const sets = CARS.map((spec, index) => {
    const cars = k.cars.filter((q) => q.index === index);
    const fleet = cars.length ? new Fleet(spec, cars.length, (m) => k.m.own(m), under, true) : null;
    if (fleet) root.add(fleet.group);
    return { cars, fleet };
  });
  const last = new Vector3(1e9, 0, 0);
  return (eye: Vector3) => {
    if (last.distanceToSquared(eye) < 9) return;
    last.copy(eye);
    for (const { cars, fleet } of sets) {
      if (!fleet) continue;
      fleet.begin();
      for (const q of cars) fleet.add(q.M, q.color, (q.M.elements[12] - eye.x) ** 2 + (q.M.elements[14] - eye.z) ** 2);
      fleet.end();
    }
  };
}

/** 停めてある車 */
export function parkedCar(k: Kit, colliders: Collider[], index: number, x: number, z: number, yaw: number, color: number) {
  const spec = CARS[index];
  const M = new Matrix4().compose(new Vector3(x, k.h(x, z), z), new Quaternion().setFromAxisAngle(Y, yaw), new Vector3(1, 1, 1));
  k.cars.push({ index, M, color });
  // 車体の中心は、車軸の中間から少しずれている
  const off = -spec.wheelbase / 2 - spec.frontOverhang + spec.length / 2;
  colliders.push(box(x + Math.sin(yaw) * off, z + Math.cos(yaw) * off, spec.width / 2, spec.length / 2, yaw, '停車中の車'));
}

export const CAR_COLORS = [0xf2f2ee, 0xe6e7e8, 0x9a9fa4, 0x2a2d31, 0x1d1f22, 0x31507c, 0x8c2f2a, 0x5b6b62, 0xc9bda6, 0x4a7a9c];

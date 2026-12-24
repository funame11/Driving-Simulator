import { Matrix4, Quaternion, Vector3 } from 'three';
import { carShape, staticTrim } from '../car/shape';
import { box, type Collider } from '../physics/ground';
import { CARS } from '../physics/specs';
import type { Kit } from './kit';

const Y = new Vector3(0, 1, 0);

/** 停めてある車 */
export function parkedCar(k: Kit, colliders: Collider[], index: number, x: number, z: number, yaw: number, color: number) {
  const spec = CARS[index];
  const M = new Matrix4().compose(new Vector3(x, k.h(x, z), z), new Quaternion().setFromAxisAngle(Y, yaw), new Vector3(1, 1, 1));
  k.b.geo(k.m.solid, carShape(spec).paint, M, color);
  k.b.geo(k.m.solid, staticTrim(spec), M);
  // 車体の中心は、車軸の中間から少しずれている
  const off = -spec.wheelbase / 2 - spec.frontOverhang + spec.length / 2;
  colliders.push(box(x + Math.sin(yaw) * off, z + Math.cos(yaw) * off, spec.width / 2, spec.length / 2, yaw, '停車中の車'));
}

export const CAR_COLORS = [0xf2f2ee, 0xe6e7e8, 0x9a9fa4, 0x2a2d31, 0x1d1f22, 0x31507c, 0x8c2f2a, 0x5b6b62, 0xc9bda6, 0x4a7a9c];

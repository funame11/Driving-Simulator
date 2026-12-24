import { ROAD, type Ground } from '../src/physics/ground';
import { carById } from '../src/physics/specs';
import { Vehicle } from '../src/physics/vehicle';

export const flat: Ground = { height: () => 0, surface: () => ROAD };
/** -z へ進むと上る坂 */
export const slope = (g: number): Ground => ({ height: (_x, z) => -z * g, surface: () => ROAD });

export function ready(id: string, ground: Ground = flat) {
  const v = new Vehicle(carById(id));
  v.place(0, 0, 0, ground);
  v.input.brake = 0.4;
  v.power.startEngine();
  run(v, 2, ground);
  v.tryShift('D');
  v.input.parkingBrake = false;
  run(v, 1, ground);
  return v;
}

export function run(v: Vehicle, sec: number, ground: Ground = flat, each?: (t: number) => boolean | void) {
  const dt = 1 / 60;
  for (let t = 0; t < sec; t += dt) {
    v.advance(dt, ground, []);
    if (each && each(t) === true) return t;
  }
  return sec;
}

import { Matrix4, Quaternion, Vector3 } from 'three';
import type { Collider, Ground, Surface } from './ground';
import { ROAD } from './ground';
import { Powertrain, type Gear } from './powertrain';
import { steeringLimits, type CarSpec } from './specs';
import { stepTire, type TireResult, type TireState } from './tire';

const G = 9.81;
const clamp = (v: number, a: number, b: number) => (v < a ? a : v > b ? b : v);

export interface DriverInput {
  throttle: number;
  brake: number;
  /** キーボード: ハンドルを回す速さ [rad/s]（+ が左）。0なら手を離している */
  steerRate: number;
  /** タッチ: 指で決めているハンドル角 [rad]。離しているときは null */
  steerHold: number | null;
  parkingBrake: boolean;
}

export interface Wheel {
  x: number;
  z: number;
  /** 回転速度 [rad/s] */
  w: number;
  spin: number;
  /** 切れ角 [rad]（+ が左） */
  steer: number;
  fz: number;
  /** 静止時を0とした沈み込み [m] */
  travel: number;
  onGround: boolean;
  surface: Surface;
  tire: TireState;
  res: TireResult;
  abs: number;
  front: boolean;
  driven: boolean;
  staticLoad: number;
  k: number;
  c: number;
}

export interface Impact {
  speed: number;
  label: string;
}

const v1 = new Vector3();
const v2 = new Vector3();
const up = new Vector3();
const fwd = new Vector3();
const right = new Vector3();
const contact = new Vector3();
const arm = new Vector3();
const vc = new Vector3();
const n = new Vector3();
const tf = new Vector3();
const ts = new Vector3();
const force = new Vector3();
const torque = new Vector3();
const wl = new Vector3();
const qi = new Quaternion();
const dq = new Quaternion();
const m4 = new Matrix4();

export class Vehicle {
  /** 重心の位置・姿勢・速度（ワールド座標） */
  readonly pos = new Vector3();
  readonly quat = new Quaternion();
  readonly vel = new Vector3();
  readonly angVel = new Vector3();
  /** 車の原点（前後車軸の中間の地面）から見た重心 */
  readonly cg: Vector3;
  readonly wheels: Wheel[] = [];
  readonly power: Powertrain;
  readonly input: DriverInput = { throttle: 0, brake: 0, steerRate: 0, steerHold: null, parkingBrake: true };
  /** ハンドルの角度 [rad]（+ が左） */
  steerAngle = 0;
  steerSpeed = 0;
  readonly limits: ReturnType<typeof steeringLimits>;
  /** 雨のときに下がる摩擦 */
  wet = 1;
  /** 停車中もハンドルを中央へ戻す補助 */
  autoCenter = false;
  electronicAids = true;
  absActive = false;
  escActive = false;
  tcsActive = false;
  /** 前後・左右の加速度 [m/s^2]（車体基準、なめらかにした値） */
  ax = 0;
  ay = 0;
  /** 直近の衝突。読んだら null に戻す */
  impact: Impact | null = null;
  /** 走行距離 [m] */
  odo = 0;

  private inertia: Vector3;
  private booster = 1;
  private brakePrev = 0;
  private prevVel = new Vector3();

  constructor(readonly spec: CarSpec) {
    const L = spec.wheelbase;
    const zf = -L / 2;
    const zr = L / 2;
    this.cg = new Vector3(0, spec.cgHeight, zf + L * (1 - spec.frontWeight));
    this.power = new Powertrain(spec);
    this.limits = steeringLimits(spec);
    const m = spec.mass;
    const h = spec.height * 0.8;
    this.inertia = new Vector3(
      (m * (spec.length ** 2 + h ** 2)) / 12.5,
      (m * (spec.length ** 2 + spec.width ** 2)) / 12.5,
      (m * (spec.width ** 2 + h ** 2)) / 11,
    );
    const defs: [number, number, boolean][] = [
      [-spec.trackF / 2, zf, true],
      [spec.trackF / 2, zf, true],
      [-spec.trackR / 2, zr, false],
      [spec.trackR / 2, zr, false],
    ];
    for (const [x, z, front] of defs) {
      const share = (front ? spec.frontWeight : 1 - spec.frontWeight) / 2;
      const load = m * share;
      const hz = front ? spec.suspHzF : spec.suspHzR;
      const k = load * (2 * Math.PI * hz) ** 2;
      this.wheels.push({
        x, z, front, w: 0, spin: 0, steer: 0, fz: load * G, travel: 0, onGround: true, surface: ROAD,
        tire: { ux: 0, uy: 0 },
        res: { fx: 0, fy: 0, slip: 0, kappa: 0, mz: 0 },
        abs: 1,
        driven: spec.drive === '4WD' || (spec.drive === 'FF') === front,
        staticLoad: load * G,
        k,
        c: 2 * 0.36 * Math.sqrt(k * load),
      });
    }
  }

  /** 前後方向の速度 [m/s]（後退は負） */
  get speed() {
    fwd.set(0, 0, -1).applyQuaternion(this.quat);
    return this.vel.dot(fwd);
  }

  get kmh() {
    return this.speed * 3.6;
  }

  /** 車の向き。0で -z を向き、左回りが + */
  get yaw() {
    fwd.set(0, 0, -1).applyQuaternion(this.quat);
    return Math.atan2(-fwd.x, -fwd.z);
  }

  /** 車の原点（表示用モデルの位置） */
  origin(out: Vector3) {
    return out.copy(this.cg).negate().applyQuaternion(this.quat).add(this.pos);
  }

  /** 車体座標の点をワールド座標に変換 */
  toWorld(local: Vector3, out: Vector3) {
    return out.copy(local).sub(this.cg).applyQuaternion(this.quat).add(this.pos);
  }

  /** 指定した場所に置き直す。x, z は車の原点の位置 */
  place(x: number, z: number, yaw: number, ground: Ground) {
    const f = this.spec.wheelbase / 2;
    const dx = -Math.sin(yaw);
    const dz = -Math.cos(yaw);
    const hf = ground.height(x + dx * f, z + dz * f);
    const hr = ground.height(x - dx * f, z - dz * f);
    const pitch = Math.atan2(hf - hr, this.spec.wheelbase);
    this.quat.setFromAxisAngle(v1.set(0, 1, 0), yaw).multiply(dq.setFromAxisAngle(v2.set(1, 0, 0), pitch));
    this.pos.set(x, (hf + hr) / 2, z).add(v1.copy(this.cg).applyQuaternion(this.quat));
    this.vel.set(0, 0, 0);
    this.prevVel.set(0, 0, 0);
    this.angVel.set(0, 0, 0);
    this.steerAngle = 0;
    this.ax = this.ay = 0;
    for (const w of this.wheels) {
      w.w = 0;
      w.tire.ux = w.tire.uy = 0;
      w.travel = 0;
    }
  }

  /** 1回の描画分を進める。細かい刻みに分けて計算する */
  advance(frameDt: number, ground: Ground, colliders: Collider[]) {
    const steps = Math.max(1, Math.round(frameDt * 500));
    const dt = frameDt / steps;
    for (const w of this.wheels) {
      this.toWorld(v1.set(w.x, 0, w.z), v2);
      w.surface = ground.surface(v2.x, v2.z);
    }
    this.absActive = this.escActive = this.tcsActive = false;
    this.prevVel.copy(this.vel);
    for (let i = 0; i < steps; i++) this.step(dt, ground, colliders);

    // 表示・音のための加速度
    v1.copy(this.vel).sub(this.prevVel).divideScalar(frameDt).applyQuaternion(qi.copy(this.quat).invert());
    const k = 1 - Math.exp(-frameDt * 10);
    this.ax += (-v1.z - this.ax) * k;
    this.ay += (v1.x - this.ay) * k;
    this.odo += Math.abs(this.speed) * frameDt;
  }

  private step(dt: number, ground: Ground, colliders: Collider[]) {
    const { spec, input, wheels, power } = this;
    up.set(0, 1, 0).applyQuaternion(this.quat);
    fwd.set(0, 0, -1).applyQuaternion(this.quat);
    right.set(1, 0, 0).applyQuaternion(this.quat);
    const speed = this.vel.dot(fwd);

    this.stepSteering(dt, speed);

    // ブレーキの倍力装置。エンジンを止めたまま何度も踏むと効きが悪くなる
    const powered = power.engine === 'on' || power.isEv;
    if (powered) this.booster = Math.min(1, this.booster + dt * 0.8);
    else if (input.brake < this.brakePrev) this.booster = Math.max(0.3, this.booster - (this.brakePrev - input.brake) * 0.3);
    this.brakePrev = input.brake;

    // 駆動
    let wd = 0;
    let nd = 0;
    for (const w of wheels) if (w.driven) { wd += w.w; nd++; }
    wd /= nd;
    this.stepTraction(dt, speed);
    power.update(dt, wd, input.throttle, input.brake, spec.tireRadius);
    const frontShare = spec.drive === '4WD' ? 0.55 : spec.drive === 'FF' ? 1 : 0;

    force.set(0, -spec.mass * G, 0);
    torque.set(0, 0, 0);

    // 空気抵抗
    const vm = this.vel.length();
    force.addScaledVector(this.vel, -0.5 * 1.2 * spec.cdA * vm);

    const pedal = input.brake * (0.3 + 0.7 * input.brake) * this.booster;
    const brakeAll = pedal * spec.mass * G * spec.tireRadius * 1.3;
    const esc = this.stepStability(speed);

    const travelF = wheels[0].travel - wheels[1].travel;
    const travelR = wheels[2].travel - wheels[3].travel;

    for (let i = 0; i < 4; i++) {
      const w = wheels[i];
      // 静止状態の接地点をワールドへ
      contact.set(w.x, 0, w.z).sub(this.cg).applyQuaternion(this.quat);
      arm.copy(contact);
      contact.add(this.pos);

      tf.copy(fwd);
      if (w.steer !== 0) tf.multiplyScalar(Math.cos(w.steer)).addScaledVector(right, -Math.sin(w.steer));

      const gh = this.sampleGround(ground, contact.x, contact.z, tf, spec.tireRadius);
      vc.copy(this.angVel).cross(arm).add(this.vel);

      const travel = (gh - contact.y) / Math.max(0.5, up.y);
      const rate = clamp(-vc.dot(n) / Math.max(0.4, n.y), -2.5, 2.5);
      w.travel = clamp(travel, -0.12, 0.12);
      let fz = w.staticLoad + w.k * travel + w.c * rate * (rate > 0 ? 0.75 : 1.2);
      fz += (w.front ? spec.arbF * travelF : spec.arbR * travelR) * (i % 2 === 0 ? 1 : -1);
      if (travel > 0.075) fz += w.k * 9 * (travel - 0.075);
      if (travel < -0.12) fz = 0;
      fz = clamp(fz, 0, w.staticLoad * 6);
      w.fz = fz;
      w.onGround = fz > 0;

      // 接地面に沿った前と横の向き
      tf.addScaledVector(n, -tf.dot(n)).normalize();
      ts.copy(tf).cross(n);
      const vx = vc.dot(tf);
      const vy = vc.dot(ts);

      const mu = spec.mu * w.surface.grip * (w.surface.kind === 'road' ? this.wet : 0.5 + this.wet / 2);
      stepTire(w.tire, w.res, dt, vx, vy, w.w * spec.tireRadius, fz, w.staticLoad, mu);

      // 車輪の回転
      const reflected = w.driven ? power.reflected * (spec.drive === '4WD' ? 0.5 : 1) : 0;
      const iw = 0.55 * 17 * spec.tireRadius ** 2 + reflected;
      let drive = 0;
      if (w.driven) drive = (power.outTorque * (w.front ? frontShare : 1 - frontShare)) / 2;
      let bias = (w.front ? spec.brakeBiasF : 1 - spec.brakeBiasF) / 2;
      let brake = brakeAll * bias * w.abs + esc[i];
      if (!w.front && input.parkingBrake) brake += spec.mass * G * spec.tireRadius * 0.17;
      if (power.gear === 'P' && w.driven) brake += spec.mass * G * spec.tireRadius * 0.6;
      brake += fz * w.surface.roll * spec.tireRadius;
      this.stepAbs(w, dt, vx);

      let nw = w.w + (dt * (drive - w.res.fx * spec.tireRadius)) / iw;
      const drop = (dt * brake) / iw;
      nw = Math.abs(nw) <= drop ? 0 : nw - Math.sign(nw) * drop;
      w.w = nw;
      w.spin = (w.spin + nw * dt) % (Math.PI * 2);

      v1.copy(n).multiplyScalar(fz).addScaledVector(tf, w.res.fx).addScaledVector(ts, w.res.fy);
      force.add(v1);
      torque.add(v2.copy(arm).cross(v1));
    }

    // 剛体の運動
    this.vel.addScaledVector(force, dt / spec.mass);
    qi.copy(this.quat).invert();
    const I = this.inertia;
    wl.copy(this.angVel).applyQuaternion(qi);
    v1.copy(torque).applyQuaternion(qi);
    wl.x += (dt * (v1.x - (I.z - I.y) * wl.y * wl.z)) / I.x;
    wl.y += (dt * (v1.y - (I.x - I.z) * wl.z * wl.x)) / I.y;
    wl.z += (dt * (v1.z - (I.y - I.x) * wl.x * wl.y)) / I.z;
    this.angVel.copy(wl).applyQuaternion(this.quat);

    this.collide(colliders);

    this.pos.addScaledVector(this.vel, dt);
    const a = this.angVel.length();
    if (a > 1e-7) this.quat.premultiply(dq.setFromAxisAngle(v1.copy(this.angVel).divideScalar(a), a * dt)).normalize();
  }

  /** 車輪の丸みを考えた路面の高さ。段差では、角に当たる向き（法線 n）も返す */
  private sampleGround(g: Ground, x: number, z: number, dir: Vector3, r: number): number {
    const e = 0.12;
    const h0 = g.height(x, z);
    const hx = g.height(x + e, z) - g.height(x - e, z);
    const hz = g.height(x, z + e) - g.height(x, z - e);
    n.set(clamp(-hx / (2 * e), -0.8, 0.8), 1, clamp(-hz / (2 * e), -0.8, 0.8));
    // 前後に離れた2点（車輪の円弧が持ち上がる分だけ引く）
    const s = r * 0.6;
    const lift = r * 0.2;
    const hf = g.height(x + dir.x * s, z + dir.z * s) - lift;
    const hb = g.height(x - dir.x * s, z - dir.z * s) - lift;
    let h = h0;
    const edge = Math.max(hf, hb);
    if (edge > h0) {
      const k = clamp((edge - h0) / 0.03, 0, 1);
      const sign = hf > hb ? -1 : 1;
      n.set(n.x * (1 - k) + sign * dir.x * 0.75 * k, 1, n.z * (1 - k) + sign * dir.z * 0.75 * k);
      h = edge;
    }
    n.normalize();
    return h;
  }

  private stepSteering(dt: number, speed: number) {
    const { limits, input, wheels, power, spec } = this;
    const max = limits.maxWheelAngle;
    const assist = power.engine === 'on' ? 1 : 0.3;
    const before = this.steerAngle;
    if (input.steerHold !== null) {
      const d = clamp(input.steerHold, -max, max) - this.steerAngle;
      const lim = 16 * assist * dt;
      this.steerAngle += clamp(d * Math.min(1, dt * 40), -lim, lim);
    } else if (input.steerRate !== 0) {
      this.steerAngle += input.steerRate * assist * dt;
    } else {
      // 手を離すと、タイヤが真っすぐに戻ろうとする力でハンドルが戻る
      const mz = wheels[0].res.mz + wheels[1].res.mz;
      const caster = -(this.steerAngle / limits.ratio) * 95 * clamp(speed / 1.6, -0.3, 1);
      const total = mz + caster;
      const friction = 5;
      const net = Math.abs(total) > friction ? total - Math.sign(total) * friction : 0;
      const target = clamp(net * 0.085 * assist, -9, 9);
      this.steerSpeed += (target - this.steerSpeed) * Math.min(1, dt * 14);
      this.steerAngle += this.steerSpeed * dt;
      if (this.autoCenter && Math.abs(speed) < 3) this.steerAngle -= clamp(this.steerAngle * 6, -7, 7) * dt;
    }
    this.steerAngle = clamp(this.steerAngle, -max, max);
    if (input.steerHold !== null || input.steerRate !== 0) {
      this.steerSpeed += ((this.steerAngle - before) / dt - this.steerSpeed) * Math.min(1, dt * 30);
    }

    // アッカーマン：内側の車輪のほうが大きく切れる
    const road = this.steerAngle / limits.ratio;
    // 横力によるたわみで、速いほど少し切れ角が減る（弱アンダーステア）
    const give = ((wheels[0].res.fy + wheels[1].res.fy) / (spec.mass * G)) * 0.012;
    const d = road + give;
    if (Math.abs(d) < 1e-6) {
      wheels[0].steer = wheels[1].steer = d;
      return;
    }
    const R = spec.wheelbase / Math.tan(d);
    wheels[0].steer = Math.atan(spec.wheelbase / (R - spec.trackF / 2));
    wheels[1].steer = Math.atan(spec.wheelbase / (R + spec.trackF / 2));
  }

  private stepAbs(w: Wheel, dt: number, vx: number) {
    if (Math.abs(vx) > 1.4 && this.input.brake > 0.05 && w.res.kappa * Math.sign(vx) < -0.13) {
      w.abs = Math.max(0.15, w.abs - dt * 11);
      if (w.surface.kind === 'road' || w.front) this.absActive = true;
    } else {
      w.abs = Math.min(1, w.abs + dt * 9);
    }
  }

  private stepTraction(dt: number, speed: number) {
    const p = this.power;
    if (!this.electronicAids) {
      p.tcs = 1;
      return;
    }
    let slip = 0;
    for (const w of this.wheels) if (w.driven) slip = Math.max(slip, Math.abs(w.w) * this.spec.tireRadius - Math.abs(speed));
    const allow = 0.7 + Math.abs(speed) * 0.09;
    if (slip > allow && this.input.throttle > 0.05) {
      p.tcs = Math.max(0.05, p.tcs - dt * 6 * Math.min(1, (slip - allow) * 2));
      this.tcsActive = true;
    } else p.tcs = Math.min(1, p.tcs + dt * 1.6);
  }

  private escOut = [0, 0, 0, 0];
  /** 横滑り防止装置。向きが変わりすぎ・足りないときに、1輪だけブレーキをかける */
  private stepStability(speed: number) {
    const o = this.escOut;
    o[0] = o[1] = o[2] = o[3] = 0;
    if (!this.electronicAids || speed < 6) return o;
    const road = this.steerAngle / this.limits.ratio;
    const mu = this.spec.mu * this.wet;
    const lim = (0.95 * mu * G) / speed;
    const want = clamp((speed * road) / (this.spec.wheelbase + 0.0022 * this.spec.wheelbase * speed * speed), -lim, lim);
    const r = this.angVel.dot(up);
    const err = r - want;
    const side = this.vel.dot(right);
    const beta = Math.atan2(side, speed);
    const over = Math.abs(r) > Math.abs(want) + 0.1 && Math.abs(beta) > 0.05;
    if (over) {
      const t = clamp((Math.abs(err) - 0.1) * 6, 0, 1) * this.spec.mass * G * this.spec.tireRadius * 0.35;
      o[r > 0 ? 1 : 0] = t; // 外側の前輪
      this.escActive = t > 60;
    }
    return o;
  }

  // ---- 衝突（水平面だけで扱う） ----
  private collide(list: Collider[]) {
    if (!list.length) return;
    const { spec } = this;
    // 車体の長方形の中心は、原点から少し前後にずれている
    const off = -spec.wheelbase / 2 - spec.frontOverhang + spec.length / 2 - this.cg.z;
    const cx = this.pos.x - fwd.x * off;
    const cz = this.pos.z - fwd.z * off;
    const fl = Math.hypot(fwd.x, fwd.z) || 1;
    const fx = fwd.x / fl;
    const fz = fwd.z / fl;
    // 右方向
    const rx = -fz;
    const rz = fx;
    const hl = spec.length / 2 - 0.03;
    const hw = spec.width / 2 - 0.02;
    for (const c of list) {
      const dx = c.x - cx;
      const dz = c.z - cz;
      const reach = Math.hypot(hl, hw) + (c.r || Math.hypot(c.hx, c.hz));
      if (dx * dx + dz * dz > reach * reach) continue;
      let nx = 0;
      let nz = 0;
      let depth = 0;
      let px = 0;
      let pz = 0;
      if (c.r) {
        const lx = dx * rx + dz * rz;
        const lz = dx * fx + dz * fz;
        const qx = clamp(lx, -hw, hw);
        const qz = clamp(lz, -hl, hl);
        const ex = lx - qx;
        const ez = lz - qz;
        const d = Math.hypot(ex, ez);
        if (d >= c.r) continue;
        let ox: number;
        let oz: number;
        if (d > 1e-5) {
          ox = -ex / d;
          oz = -ez / d;
          depth = c.r - d;
        } else if (hw - Math.abs(lx) < hl - Math.abs(lz)) {
          ox = -Math.sign(lx || 1);
          oz = 0;
          depth = hw - Math.abs(lx) + c.r;
        } else {
          ox = 0;
          oz = -Math.sign(lz || 1);
          depth = hl - Math.abs(lz) + c.r;
        }
        nx = ox * rx + oz * fx;
        nz = ox * rz + oz * fz;
        px = cx + qx * rx + qz * fx;
        pz = cz + qx * rz + qz * fz;
      } else {
        // 分離軸判定
        const ux = Math.cos(c.rot);
        const uz = -Math.sin(c.rot);
        const wx = -uz;
        const wz = ux;
        let best = 1e9;
        let hit = true;
        const axes = [rx, rz, fx, fz, ux, uz, wx, wz];
        for (let i = 0; i < 8; i += 2) {
          const ax = axes[i];
          const az = axes[i + 1];
          const ra = hw * Math.abs(rx * ax + rz * az) + hl * Math.abs(fx * ax + fz * az);
          const rb = c.hx * Math.abs(ux * ax + uz * az) + c.hz * Math.abs(wx * ax + wz * az);
          const d = dx * ax + dz * az;
          const o = ra + rb - Math.abs(d);
          if (o <= 0) {
            hit = false;
            break;
          }
          if (o < best) {
            best = o;
            nx = d > 0 ? -ax : ax;
            nz = d > 0 ? -az : az;
          }
        }
        if (!hit) continue;
        depth = best;
        // 接触点：互いに入り込んでいる角の平均
        let cnt = 0;
        for (const a of [-1, 1]) for (const b of [-1, 1]) {
          const qx = cx + a * hw * rx + b * hl * fx;
          const qz = cz + a * hw * rz + b * hl * fz;
          if (Math.abs((qx - c.x) * ux + (qz - c.z) * uz) <= c.hx + 0.01 && Math.abs((qx - c.x) * wx + (qz - c.z) * wz) <= c.hz + 0.01) { px += qx; pz += qz; cnt++; }
          const sx = c.x + a * c.hx * ux + b * c.hz * wx;
          const sz = c.z + a * c.hx * uz + b * c.hz * wz;
          if (Math.abs((sx - cx) * rx + (sz - cz) * rz) <= hw + 0.01 && Math.abs((sx - cx) * fx + (sz - cz) * fz) <= hl + 0.01) { px += sx; pz += sz; cnt++; }
        }
        if (cnt) { px /= cnt; pz /= cnt; } else { px = cx - nx * hw; pz = cz - nz * hw; }
      }
      this.push(nx, nz, depth, px, pz, c.label);
    }
  }

  private push(nx: number, nz: number, depth: number, px: number, pz: number, label: string) {
    const m = this.spec.mass;
    const iy = this.inertia.y;
    this.pos.x += nx * depth * 0.6;
    this.pos.z += nz * depth * 0.6;
    const ax = px - this.pos.x;
    const az = pz - this.pos.z;
    const wy = this.angVel.y;
    const vx = this.vel.x + wy * az;
    const vz = this.vel.z - wy * ax;
    const vn = vx * nx + vz * nz;
    if (vn >= 0) return;
    // y軸まわりの腕の長さ（r × n）
    const rn = az * nx - ax * nz;
    const jn = (-(1.12) * vn) / (1 / m + (rn * rn) / iy);
    const tx = -nz;
    const tz = nx;
    const vt = vx * tx + vz * tz;
    const rt = az * tx - ax * tz;
    const jt = clamp(-vt / (1 / m + (rt * rt) / iy), -0.35 * jn, 0.35 * jn);
    this.vel.x += (jn * nx + jt * tx) / m;
    this.vel.z += (jn * nz + jt * tz) / m;
    this.angVel.y += (jn * rn + jt * rt) / iy;
    const s = -vn;
    if (s > 0.15 && (!this.impact || this.impact.speed < s)) this.impact = { speed: s, label };
  }

  /** 表示用の行列（車の原点基準） */
  matrix(out: Matrix4) {
    this.origin(v1);
    return out.compose(v1, this.quat, v2.set(1, 1, 1));
  }

  /** 現在のシフトに入れてよいか。だめなら理由を返す */
  tryShift(g: Gear): string | null {
    const cur = this.power.gear;
    if (g === cur) return null;
    const v = Math.abs(this.kmh);
    if (cur === 'P' && this.input.brake < 0.08) return 'ブレーキを踏まないとPから動かせません';
    if (cur === 'P' && this.power.engine !== 'on') return '先にエンジンを始動してください';
    if (g === 'P' && v > 2) return '完全に止まってからPに入れてください';
    if ((g === 'R' && this.kmh > 5) || (g === 'D' && this.kmh < -5)) return '止まってから切り替えてください';
    if (cur === 'N' && (g === 'R' || g === 'D') && v < 1 && this.input.brake < 0.08) return 'ブレーキを踏んでから操作してください';
    this.power.selectGear(g);
    return null;
  }
}

export const tmpMatrix = m4;

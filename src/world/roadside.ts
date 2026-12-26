import { CylinderGeometry, Matrix4 } from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { circle, type Collider } from '../physics/ground';
import type { Approach, NetNode } from '../traffic/network';
import type { SignalSystem } from '../traffic/signals';
import type { P3 } from './builder';
import type { Kit, SignKind } from './kit';
import { leftOf } from './types';

interface Options {
  k: Kit;
  approaches: Approach[];
  nodes: NetNode[];
  signals: SignalSystem;
  colliders: Collider[];
  lamps: [number, number, number][];
  /** 進入路の道幅の半分 */
  hw: (ap: Approach) => number;
  crosswalk: boolean;
}

/** 停止線・横断歩道・矢印・一時停止・信号機を、交差点への進入路ごとに置く */
export function roadside(o: Options) {
  const { k, signals, colliders } = o;
  for (const ap of o.approaches) {
    const node = o.nodes[ap.node];
    const yaw = Math.atan2(-ap.dx, -ap.dz);
    const [lx, lz] = leftOf(ap.dx, ap.dz);
    const width = ap.n * ap.w;
    const hw = o.hw(ap);
    const cx = ap.x - (lx * width) / 2;
    const cz = ap.z - (lz * width) / 2;
    const curb = 0.12;
    if (ap.kind === 'free') continue;

    const need = ap.kind === 'signal' || ap.stop;
    if (need) k.mark(ap.x, ap.z, yaw, width - 0.2, 0.42);
    if (o.crosswalk && ap.kind === 'signal') k.crosswalk(cx + ap.dx * 3.1, cz + ap.dz * 3.1, yaw, hw * 2 - 0.6, 3);

    if (ap.stop) {
      k.text('止まれ', ap.x - ap.dx * 4.4, ap.z - ap.dz * 4.4, yaw, 1.9, 5.4);
      const sx = cx + lx * (hw + 0.75) - ap.dx * 0.2;
      const sz = cz + lz * (hw + 0.75) - ap.dz * 0.2;
      k.sign('stop', sx, sz, yaw, { h: 1.9, size: 0.72, y: k.h(sx, sz) + curb });
      colliders.push(circle(sx, sz, 0.05, '標識'));
    }
    if (ap.kind === 'signal') {
      ap.turns.forEach((t, i) => {
        const kind = ((t.has(0) ? 's' : '') + (t.has(-1) ? 'l' : '') + (t.has(1) ? 'r' : '')) as string;
        const off = (ap.n - 0.5 - i) * ap.w;
        const px = cx + lx * off - ap.dx * 8;
        const pz = cz + lz * off - ap.dz * 8;
        if (ap.n > 1 && ['s', 'l', 'r', 'sl', 'sr'].includes(kind)) k.arrow(px, pz, yaw, kind as 's');
      });
      // 信号機は、交差点を渡った先の左側に立てる
      const far = Math.hypot(node.x - cx, node.z - cz);
      const px = node.x + ap.dx * (far - 1.2) + lx * (hw + 0.8);
      const pz = node.z + ap.dz * (far - 1.2) + lz * (hw + 0.8);
      signalPole(k, signals, px, pz, yaw, hw > 5 ? 4.6 : 2.6, ap.group, curb);
      colliders.push(circle(px, pz, 0.14, '信号機の柱'));
    }
    const speed = `limit${ap.limit}` as SignKind;
    if (ap.limit >= 40) {
      const d = 46;
      const sx = cx + lx * (hw + 0.6) - ap.dx * d;
      const sz = cz + lz * (hw + 0.6) - ap.dz * d;
      k.sign(speed, sx, sz, yaw, { h: 2.3, y: k.h(sx, sz) + curb });
      colliders.push(circle(sx, sz, 0.05, '標識'));
    }
  }
}

export function signalPole(k: Kit, sys: SignalSystem, x: number, z: number, yaw: number, reach: number, group: number, base = 0, walkers = true) {
  const c = Math.cos(yaw);
  const s = Math.sin(yaw);
  const y = k.h(x, z) + base;
  const M = k.m.metal;
  const POLE = 0x9da2a2;
  const at = (o: number, v: number, f = 0): P3 => [x + o * c + f * s, y + v, z - o * s + f * c];
  k.b.pole(M, x, y, z, 0.15, 0.35, POLE, 0.14, 12);
  k.b.limb(M, at(0, 0.3), at(0, 6.3), 0.11, 0.085, POLE, 12);
  const H = 5.45;
  // 上下2本の腕と、斜めの支え
  k.b.limb(M, at(0, H + 0.62), at(reach + 0.55, H + 0.42), 0.05, 0.036, POLE, 8);
  k.b.limb(M, at(0, H - 0.1), at(reach - 0.55, H + 0.02), 0.042, 0.034, POLE, 8);
  k.b.limb(M, at(reach * 0.45, H + 0.52), at(reach * 0.45, H - 0.04), 0.026, 0.026, POLE, 6);
  k.b.box(M, ...at(0, 1.2, 0.17), 0.34, 0.62, 0.2, { rot: yaw, color: 0xc4c7c3, bottom: true });
  // 灯器：左から青・黄・赤
  const [hx, hy, hz] = at(reach, H - 0.24);
  const shell = 0x6f7575;
  k.b.box(M, hx, hy, hz, 0.8, 0.42, 0.13, { rot: yaw, color: shell, bottom: true });
  for (const e of [-0.4, 0.4]) k.b.geo(M, END, new Matrix4().makeRotationY(yaw).setPosition(hx + e * c, hy + 0.21, hz - e * s), shell);
  (['g', 'y', 'r'] as const).forEach((lamp, i) => {
    const o = (i - 1) * 0.39;
    const [lx, ly, lz] = at(reach + o, H - 0.03, 0.072);
    sys.addLamp(group, lamp, lx, ly, lz, yaw);
    k.b.geo(M, HOOD, new Matrix4().makeRotationY(yaw).setPosition(lx, ly, lz), 0x3a3f3f);
  });
  // 歩行者用
  if (!walkers) return;
  const [px, py, pz] = at(-0.28, 2.6, 0);
  k.b.box(M, px, py, pz, 0.34, 0.68, 0.2, { rot: yaw + Math.PI / 2, color: 0x5d6262, bottom: true });
}

/** 灯器の丸い両端と、筒形のひさし */
const END = new CylinderGeometry(0.21, 0.21, 0.13, 16).rotateX(Math.PI / 2);
const HOOD = (() => {
  const g = new CylinderGeometry(0.172, 0.165, 0.2, 14, 1, true, Math.PI * 0.5 - 0.35, Math.PI + 0.7).rotateX(Math.PI / 2);
  // 奥の縁が灯火の面に来るように置き、内側も描く
  g.translate(0, 0, 0.1);
  const back = g.clone();
  const i = back.getIndex()!;
  for (let t = 0; t < i.count; t += 3) {
    const a = i.getX(t);
    i.setX(t, i.getX(t + 1));
    i.setX(t + 1, a);
  }
  return mergeGeometries([g, back])!;
})();

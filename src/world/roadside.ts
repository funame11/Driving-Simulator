import { circle, type Collider } from '../physics/ground';
import type { Approach, NetNode } from '../traffic/network';
import type { SignalSystem } from '../traffic/signals';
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

export function signalPole(k: Kit, sys: SignalSystem, x: number, z: number, yaw: number, reach: number, group: number, base = 0) {
  const c = Math.cos(yaw);
  const s = Math.sin(yaw);
  const y = k.h(x, z) + base;
  const S = k.m.solid;
  k.b.pole(S, x, y, z, 0.11, 6.1, 0xa9adad, 0.09);
  const H = y + 5.45;
  k.b.beam(S, [x, H + 0.25, z], [x + (reach + 0.4) * c, H + 0.35, z - (reach + 0.4) * s], 0.08, 0xa9adad);
  // 灯器：左から青・黄・赤
  const hx = x + reach * c;
  const hz = z - reach * s;
  k.b.box(S, hx, H - 0.26, hz, 1.28, 0.44, 0.2, { rot: yaw, color: 0xc9cccb, bottom: true });
  k.b.box(S, hx + 0.105 * s, H - 0.24, hz + 0.105 * c, 1.22, 0.4, 0.02, { rot: yaw, color: 0x1d2021, bottom: true });
  (['g', 'y', 'r'] as const).forEach((lamp, i) => {
    const o = (i - 1) * 0.39;
    const lx = hx + o * c + 0.125 * s;
    const lz = hz - o * s + 0.125 * c;
    sys.addLamp(group, lamp, lx, H - 0.04, lz, yaw);
    // ひさし
    k.b.beam(S, [lx - 0.16 * c, H + 0.13, lz + 0.16 * s], [lx + 0.16 * c + 0.14 * s, H + 0.13, lz - 0.16 * s + 0.14 * c], 0.02, 0x2a2d2e, false);
  });
}

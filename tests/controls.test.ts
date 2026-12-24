import { beforeEach, describe, expect, it } from 'vitest';
import { Controls } from '../src/input/controls';
import { CARS, carById } from '../src/physics/specs';
import { Vehicle } from '../src/physics/vehicle';
import { DEFAULTS } from '../src/settings';
import { measureStall } from '../src/world/stall';

const listeners: Record<string, (e: unknown) => void> = {};
(globalThis as Record<string, unknown>).addEventListener = (n: string, f: (e: unknown) => void) => { listeners[n] = f; };
const key = (code: string, down = true, o = {}) => listeners[down ? 'keydown' : 'keyup']({ code, preventDefault() {}, ...o });

let c: Controls;
let v: Vehicle;
beforeEach(() => {
  c = new Controls({ ...DEFAULTS });
  c.enabled = true;
  v = new Vehicle(carById('compact'));
});
const run = (sec: number) => { for (let t = 0; t < sec; t += 1 / 60) c.update(1 / 60, v); };

describe('キーボード', () => {
  it('アクセルは少しずつ踏み込み、離すと戻る', () => {
    key('KeyW');
    run(0.2);
    expect(c.throttle).toBeGreaterThan(0.05);
    expect(c.throttle).toBeLessThan(0.12);
    run(2);
    expect(c.throttle).toBeCloseTo(DEFAULTS.keyPedal * 0.8, 3);
    key('KeyW', false);
    run(0.3);
    expect(c.throttle).toBe(0);
  });
  it('Shift と一緒に押すと、いっぱいまで踏む', () => {
    key('ShiftLeft');
    key('KeyS');
    run(0.4);
    expect(v.input.brake).toBe(1);
  });
  it('左のキーで左、右のキーで右に回す', () => {
    key('KeyA');
    run(0.1);
    expect(v.input.steerRate).toBeGreaterThan(0);
    key('KeyA', false);
    key('ArrowRight');
    run(0.1);
    expect(v.input.steerRate).toBeLessThan(0);
  });
  it('止まっているときに手を離しても、ハンドルはそのまま', () => {
    v.steerAngle = 3;
    run(0.1);
    expect(v.input.steerRate).toBe(0);
  });
  it('ブラウザのショートカット（Ctrl など）には反応しない', () => {
    const seen: string[] = [];
    c.onAction = (a) => seen.push(a);
    key('KeyL', true, { ctrlKey: true });
    key('KeyL');
    expect(seen).toEqual(['light']);
  });
  it('別の画面に移ったら、押していたキーを離したことにする', () => {
    key('KeyW');
    listeners.blur({});
    run(0.5);
    expect(c.throttle).toBe(0);
  });
});

describe('ウインカー', () => {
  it('右に曲がって戻すと、自動で消える', () => {
    c.setBlinker(1);
    v.steerAngle = -0.4;
    run(0.1);
    expect(c.blinker).toBe(1);
    v.steerAngle = -4;
    run(0.1);
    expect(c.blinker).toBe(1);
    v.steerAngle = -0.2;
    run(0.1);
    expect(c.blinker).toBe(0);
  });
  it('出した向きと反対に切っただけでは消えない', () => {
    c.setBlinker(1);
    v.steerAngle = 3;
    run(0.1);
    v.steerAngle = 0;
    run(0.1);
    expect(c.blinker).toBe(1);
  });
  it('同じ向きをもう一度押すと消える', () => {
    c.setBlinker(-1);
    c.setBlinker(-1);
    expect(c.blinker).toBe(0);
  });
});

describe('駐車枠の計測', () => {
  const spec = CARS[0];
  const stall = { x: 10, z: 5, yaw: 0, width: 2.5, length: 5 };
  const gap = (2.5 - spec.width) / 2;
  const at = (x: number, yaw: number) => measureStall([stall], spec, x, 5, yaw, 0)!;
  it('中央にまっすぐ止めると、左右が等しい', () => {
    const r = at(10, 0);
    expect(r.left).toBeCloseTo(gap, 6);
    expect(r.right).toBeCloseTo(gap, 6);
    expect(r.tilt).toBeCloseTo(0, 6);
    expect(r.inside).toBe(true);
  });
  it('前向き（-z）で右に 20cm ずれると、右のすき間が減る', () => {
    const r = at(10.2, 0);
    expect(r.right).toBeCloseTo(gap - 0.2, 6);
    expect(r.left).toBeCloseTo(gap + 0.2, 6);
  });
  it('うしろ向きに止めたときは、左右が入れ替わる', () => {
    const r = at(10.2, Math.PI);
    expect(r.left).toBeCloseTo(gap - 0.2, 6);
    expect(r.tilt).toBeCloseTo(0, 6);
  });
  it('はみ出しと、枠から離れた場所を見分ける', () => {
    expect(at(10.6, 0).inside).toBe(false);
    expect(measureStall([stall], spec, 14, 5, 0, 0)).toBeNull();
    expect(at(10, 1.2)).toBeNull();
  });
});

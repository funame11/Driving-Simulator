import { AdditiveBlending, Color, DynamicDrawUsage, Group, InstancedMesh, Matrix4, MeshBasicMaterial, PlaneGeometry, Vector3, type BufferGeometry, type Material } from 'three';
import { carShape, staticTrim } from '../car/shape';
import type { Ground } from '../physics/ground';
import { CARS } from '../physics/specs';
import { canvasTexture, mat } from '../world/materials';
import { additive } from '../world/env';
import { CAR_COLORS } from '../world/props';
import type { TrafficSim } from './sim';

const ZERO = new Matrix4().makeScale(0, 0, 0);
const up = new Vector3();
const f = new Vector3();
const r = new Vector3();
const M = new Matrix4();
const P = new Vector3();

/** 他の車をまとめて描く */
export class TrafficView {
  readonly group = new Group();
  private sets = new Map<number, { cars: number[]; all: InstancedMesh[]; brake: InstancedMesh; left: InstancedMesh; right: InstancedMesh; head: InstancedMesh }>();
  private pool: InstancedMesh;
  private mats: Material[] = [];
  private headM: MeshBasicMaterial;

  constructor(private sim: TrafficSim, private ground: Ground, shadow: boolean) {
    const own = <T extends Material>(m: T): T => { this.mats.push(m); return m; };
    const paint = own(mat({ rough: 0.35, metal: 0.2 }));
    const trim = own(mat({ vertexColors: true, rough: 0.5 }));
    const lit = (c: number) => own(new MeshBasicMaterial({ color: new Color(c).multiplyScalar(1.6), toneMapped: false }));
    const brakeM = lit(0xff2416);
    const blinkM = lit(0xff9412);
    this.headM = lit(0xfff0cf);
    sim.cars.forEach((c, i) => {
      const s = this.sets.get(c.type);
      if (s) s.cars.push(i);
      else this.sets.set(c.type, { cars: [i], all: [] } as never);
    });
    const col = new Color();
    for (const [type, s] of this.sets) {
      const spec = CARS[type];
      const shape = carShape(spec);
      const mk = (g: BufferGeometry, m: Material, cast = false) => {
        const o = new InstancedMesh(g, m, s.cars.length);
        o.instanceMatrix.setUsage(DynamicDrawUsage);
        o.frustumCulled = false;
        o.castShadow = cast;
        this.group.add(o);
        return o;
      };
      // 灯火は、消えているときの部品に重ねるので、わずかに大きくする
      const grow = (g: BufferGeometry) => {
        const o = g.clone();
        const p = o.getAttribute('position');
        const n = o.getAttribute('normal');
        for (let i = 0; i < p.count; i++) p.setXYZ(i, p.getX(i) + n.getX(i) * 0.006, p.getY(i) + n.getY(i) * 0.006, p.getZ(i) + n.getZ(i) * 0.006);
        return o;
      };
      const body = mk(shape.paint, paint, shadow);
      s.cars.forEach((_, i) => body.setColorAt(i, col.set(CAR_COLORS[(i * 7 + type * 3) % CAR_COLORS.length])));
      s.all = [body, mk(staticTrim(spec), trim)];
      s.brake = mk(grow(shape.tail), brakeM);
      s.left = mk(grow(shape.blinkL), blinkM);
      s.right = mk(grow(shape.blinkR), blinkM);
      s.head = mk(grow(shape.head), this.headM);
    }
    // 夜、前照灯が照らす路面
    const tex = canvasTexture(64, 128, (g) => {
      const gr = g.createRadialGradient(32, 84, 2, 32, 74, 60);
      gr.addColorStop(0, 'rgba(255,240,210,.9)');
      gr.addColorStop(1, 'rgba(255,240,210,0)');
      g.fillStyle = gr;
      g.fillRect(0, 0, 64, 128);
    });
    const pm = own(new MeshBasicMaterial({ map: tex, transparent: true, blending: AdditiveBlending, depthWrite: false, opacity: 0.28, polygonOffset: true, polygonOffsetFactor: -5, polygonOffsetUnits: -10 }));
    this.pool = new InstancedMesh(new PlaneGeometry(6, 15).rotateX(-Math.PI / 2).translate(0, 0.05, -10), pm, Math.max(1, sim.cars.length));
    this.pool.frustumCulled = false;
    this.pool.renderOrder = 4;
    additive(this.pool, 0.28);
    this.group.add(this.pool);
  }

  update(night: number, wet: boolean, blink: boolean) {
    const lights = night > 0.3 || wet;
    this.pool.visible = night > 0.6;
    for (const s of this.sets.values()) {
      s.cars.forEach((ci, i) => {
        const c = this.sim.cars[ci];
        const h = c.wheelbase / 2;
        const sx = -Math.sin(c.yaw);
        const sz = -Math.cos(c.yaw);
        const a = this.ground.height(c.x + sx * h, c.z + sz * h);
        const b = this.ground.height(c.x - sx * h, c.z - sz * h);
        f.set(sx * h * 2, a - b, sz * h * 2).normalize();
        r.set(-f.z, 0, f.x).normalize();
        up.copy(r).cross(f);
        M.makeBasis(r, up, P.copy(f).negate());
        M.setPosition(c.x, (a + b) / 2, c.z);
        for (const m of s.all) m.setMatrixAt(i, M);
        s.brake.setMatrixAt(i, c.braking ? M : ZERO);
        const hz = c.halted > 0;
        s.left.setMatrixAt(i, blink && (hz || c.blinker < 0) ? M : ZERO);
        s.right.setMatrixAt(i, blink && (hz || c.blinker > 0) ? M : ZERO);
        s.head.setMatrixAt(i, lights ? M : ZERO);
        if (this.pool.visible) this.pool.setMatrixAt(ci, M);
      });
      for (const m of [...s.all, s.brake, s.left, s.right, s.head]) m.instanceMatrix.needsUpdate = true;
    }
    this.pool.instanceMatrix.needsUpdate = true;
  }

  dispose() {
    for (const m of this.mats) {
      (m as MeshBasicMaterial).map?.dispose();
      m.dispose();
    }
    this.group.traverse((o) => (o as InstancedMesh).isInstancedMesh && (o as InstancedMesh).dispose());
  }
}


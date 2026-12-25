import { AdditiveBlending, Color, DynamicDrawUsage, Group, InstancedMesh, Matrix4, MeshBasicMaterial, PlaneGeometry, Vector3, type BufferGeometry, type Material } from 'three';
import { Fleet, underMaterial } from '../car/fleet';
import { carLamps } from '../car/shape';
import type { Ground } from '../physics/ground';
import { CARS } from '../physics/specs';
import { canvasTexture } from '../world/materials';
import { still } from '../world/builder';
import { additive } from '../world/env';
import { CAR_COLORS } from '../world/props';
import type { TrafficSim } from './sim';

const up = new Vector3();
const f = new Vector3();
const r = new Vector3();
const M = new Matrix4();
const P = new Vector3();

/** 他の車をまとめて描く */
export class TrafficView {
  readonly group = still(new Group());
  private sets = new Map<number, { cars: number[]; fleet: Fleet; type: number; brake: InstancedMesh; left: InstancedMesh; right: InstancedMesh; head: InstancedMesh }>();
  private pool: InstancedMesh;
  private mats: Material[] = [];
  private headM: MeshBasicMaterial;

  constructor(private sim: TrafficSim, private ground: Ground, shadow: boolean) {
    const own = <T extends Material>(m: T): T => { this.mats.push(m); return m; };
    const underM = own(underMaterial());
    const lit = (c: number) => own(new MeshBasicMaterial({ color: new Color(c).multiplyScalar(1.6), toneMapped: false }));
    const brakeM = lit(0xff2416);
    const blinkM = lit(0xff9412);
    this.headM = lit(0xfff0cf);
    sim.cars.forEach((c, i) => {
      const s = this.sets.get(c.type);
      if (s) s.cars.push(i);
      else this.sets.set(c.type, { cars: [i], type: c.type } as never);
    });
    for (const [type, s] of this.sets) {
      const spec = CARS[type];
      const shape = carLamps(spec);
      const mk = (g: BufferGeometry, m: Material) => {
        const o = new InstancedMesh(g, m, s.cars.length);
        o.instanceMatrix.setUsage(DynamicDrawUsage);
        o.frustumCulled = false;
        this.group.add(o);
        return o;
      };
      s.fleet = new Fleet(spec, s.cars.length, own, underM, shadow);
      this.group.add(s.fleet.group);
      s.brake = mk(shape.tail, brakeM);
      s.left = mk(shape.blinkL, blinkM);
      s.right = mk(shape.blinkR, blinkM);
      s.head = mk(shape.head, this.headM);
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

  update(night: number, wet: boolean, blink: boolean, eye: Vector3) {
    const lights = night > 0.3 || wet;
    this.pool.visible = night > 0.6;
    for (const s of this.sets.values()) {
      s.fleet.begin();
      s.brake.count = s.left.count = s.right.count = s.head.count = 0;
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
        s.fleet.add(M, CAR_COLORS[(i * 7 + s.type * 3) % CAR_COLORS.length], (c.x - eye.x) ** 2 + (c.z - eye.z) ** 2);
        if (c.braking) s.brake.setMatrixAt(s.brake.count++, M);
        const hz = c.halted > 0;
        if (blink && (hz || c.blinker < 0)) s.left.setMatrixAt(s.left.count++, M);
        if (blink && (hz || c.blinker > 0)) s.right.setMatrixAt(s.right.count++, M);
        if (lights) s.head.setMatrixAt(s.head.count++, M);
        if (this.pool.visible) this.pool.setMatrixAt(ci, M);
      });
      s.fleet.end();
      for (const m of [s.brake, s.left, s.right, s.head]) {
        m.visible = m.count > 0;
        if (m.visible) m.instanceMatrix.needsUpdate = true;
      }
    }
    if (this.pool.visible) this.pool.instanceMatrix.needsUpdate = true;
  }

  dispose() {
    for (const m of this.mats) {
      m.dispose();
    }
    (this.pool.material as MeshBasicMaterial).map?.dispose();
    this.group.traverse((o) => (o as InstancedMesh).isInstancedMesh && (o as InstancedMesh).dispose());
  }
}


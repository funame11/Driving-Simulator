import { CanvasTexture, Color, DynamicDrawUsage, Group, InstancedBufferAttribute, InstancedMesh, Matrix4, MeshBasicMaterial, PlaneGeometry, type Material, type Vector3 } from 'three';
import type { Ground } from '../physics/ground';
import { still } from '../world/builder';
import { canvasTexture, getQuality, HAND } from '../world/materials';
import { RAIN, personDepth, personMaterial, personShape, type Build } from './person';
import type { PeopleSim, Person } from './people';

const TOPS = [0x23262e, 0x2f3a4c, 0x6d6a66, 0xc9c4b8, 0x8a8f94, 0x51604f, 0x7a4a3f, 0xb9a88c, 0x3d3f45, 0xe3e1da, 0x46607c, 0x8c6f7d, 0x1f2023, 0x9a8264];
const LOWS = [0x22252b, 0x2c3850, 0x4a4b4e, 0x8c8272, 0x33302f, 0x3b4a66, 0x6b665e, 0x1d1e20];
const HAIRS = [0x15110f, 0x1c1613, 0x2a1e18, 0x17130f, 0x3b2a1f, 0x8b8a88];

/** 1種類の人をまとめて描く、1つ分の入れ物 */
class Crowd {
  readonly mesh: InstancedMesh;
  private attrs: Record<'top' | 'low' | 'hair' | 'gait', InstancedBufferAttribute>;
  private c = new Color();
  constructor(kind: Build, far: boolean, n: number, m: Material, depth: Material, shadow: boolean) {
    const g = personShape(kind, far);
    const mk = (name: string) => {
      const a = new InstancedBufferAttribute(new Float32Array(n * 3), 3);
      a.setUsage(DynamicDrawUsage);
      g.setAttribute(name, a);
      return a;
    };
    this.attrs = { top: mk('top'), low: mk('low'), hair: mk('hair'), gait: mk('gait') };
    this.mesh = new InstancedMesh(g, m, n);
    this.mesh.instanceMatrix.setUsage(DynamicDrawUsage);
    this.mesh.frustumCulled = false;
    this.mesh.receiveShadow = true;
    this.mesh.castShadow = shadow;
    this.mesh.customDepthMaterial = depth;
  }
  begin() {
    this.mesh.count = 0;
  }
  add(p: Person, M: Matrix4) {
    const i = this.mesh.count++;
    this.mesh.setMatrixAt(i, M);
    const pick = (l: number[], k: number) => this.c.set(l[Math.floor(((p.look * k) % 1) * l.length)]);
    pick(TOPS, 11.3).toArray(this.attrs.top.array, i * 3);
    pick(LOWS, 29.7).toArray(this.attrs.low.array, i * 3);
    pick(HAIRS, 53.9).toArray(this.attrs.hair.array, i * 3);
    this.attrs.gait.setXYZ(i, p.phase, Math.min(1, p.v / 1.2), (p.look * 97.1) % 1);
  }
  end() {
    this.mesh.visible = this.mesh.count > 0;
    if (!this.mesh.visible) return;
    this.mesh.instanceMatrix.needsUpdate = true;
    for (const a of Object.values(this.attrs)) a.needsUpdate = true;
  }
  dispose() {
    this.mesh.geometry.dispose();
    this.mesh.dispose();
  }
}

/** 歩行者と自転車をまとめて描く */
export class PeopleView {
  readonly group = still(new Group());
  private crowds = new Map<Build, { near: Crowd; far: Crowd }>();
  private mats: Material[] = [];
  private under: InstancedMesh;
  private blob: CanvasTexture;
  private M = new Matrix4();

  constructor(private sim: PeopleSim, private ground: Ground, shadow: boolean) {
    const keep = (m: Material) => { this.mats.push(m); return m; };
    const [walk, ride] = [keep(personMaterial(false)), keep(personMaterial(true))];
    const [walkD, rideD] = [keep(personDepth(false)), keep(personDepth(true))];
    const count = new Map<Build, number>();
    for (const p of sim.people) count.set(kindOf(p), (count.get(kindOf(p)) ?? 0) + 1);
    for (const [kind, n] of count) {
      const mk = (far: boolean) => {
        const c = new Crowd(kind, far, n, kind === 'bike' ? ride : walk, kind === 'bike' ? rideD : walkD, shadow);
        this.group.add(c.mesh);
        return c;
      };
      this.crowds.set(kind, { near: mk(false), far: mk(true) });
    }
    this.blob = canvasTexture(64, 64, (g) => {
      const r = g.createRadialGradient(32, 32, 2, 32, 32, 31);
      r.addColorStop(0, 'rgba(0,0,0,.62)');
      r.addColorStop(0.45, 'rgba(0,0,0,.34)');
      r.addColorStop(1, 'rgba(0,0,0,0)');
      g.fillStyle = r;
      g.fillRect(0, 0, 64, 64);
    });
    this.under = new InstancedMesh(new PlaneGeometry(0.8, 0.8).rotateX(-Math.PI / 2).translate(0, 0.02, 0), keep(new MeshBasicMaterial({ map: this.blob, transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -3, polygonOffsetUnits: -6 })), Math.max(1, sim.people.length));
    this.under.frustumCulled = false;
    this.group.add(this.under);
  }

  update(wet: boolean, eye: Vector3) {
    RAIN.value = wet ? 1 : 0;
    const near = { low: 14, mid: 24, high: HAND ? 27 : 36 }[getQuality()] ** 2;
    for (const c of this.crowds.values()) { c.near.begin(); c.far.begin(); }
    this.under.count = 0;
    for (const p of this.sim.people) {
      if (!p.on) continue;
      const d = (p.x - eye.x) ** 2 + (p.z - eye.z) ** 2;
      const kind = kindOf(p);
      // 背の高さは、一人ずつ少し変える
      const h = kind === 'bike' ? 1 : (kind === 'woman' ? 0.93 : 1) + ((p.look * 17.7) % 1) * 0.1;
      this.M.makeRotationY(p.yaw).scale({ x: h, y: h, z: h } as Vector3).setPosition(p.x, this.ground.height(p.x, p.z), p.z);
      const c = this.crowds.get(kind)!;
      (d < near ? c.near : c.far).add(p, this.M);
      if (d > 3600) continue;
      if (kind === 'bike') this.M.scale({ x: 0.9, y: 1, z: 2.2 } as Vector3);
      this.under.setMatrixAt(this.under.count++, this.M);
    }
    for (const c of this.crowds.values()) { c.near.end(); c.far.end(); }
    this.under.visible = this.under.count > 0;
    this.under.instanceMatrix.needsUpdate = true;
  }

  dispose() {
    for (const c of this.crowds.values()) { c.near.dispose(); c.far.dispose(); }
    for (const m of this.mats) m.dispose();
    this.blob.dispose();
    this.under.geometry.dispose();
    this.under.dispose();
  }
}

const kindOf = (p: Person): Build => (p.bike ? 'bike' : (p.look * 7) % 1 < 0.5 ? 'man' : 'woman');

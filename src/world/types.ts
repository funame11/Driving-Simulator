import type { Frustum, Group, Vector3 } from 'three';
import type { TownMap } from '../nav/town';
import type { Collider, ColliderGrid, Ground } from '../physics/ground';
import type { LaneNet } from '../traffic/lanes';
import type { SignalSystem } from '../traffic/signals';
import type { WalkMap } from './route-walk';
import type { RealView } from './real';

export interface Spawn {
  name: string;
  x: number;
  z: number;
  /** 0 で -z 向き。左回りが + */
  yaw: number;
}

/** 駐車枠。止めたときの位置と傾きを測るために使う */
export interface Stall {
  x: number;
  z: number;
  /** 枠の奥行き方向の向き */
  yaw: number;
  width: number;
  length: number;
  /** parallel: 縦列駐車の枠 / stop: 発着所の停車位置（駐車のガイドは出さない） */
  kind?: 'parallel' | 'stop';
}

export interface World {
  id: string;
  name: string;
  root: Group;
  /** 目の位置に合わせて、停めた車の細かさを切り替える */
  detail?: (eye: Vector3) => void;
  ground: Ground;
  colliders: Collider[];
  spawns: Spawn[];
  stalls: Stall[];
  lanes: LaneNet | null;
  signals: SignalSystem | null;
  /** 地図とナビのための情報。なければ、地図は使えない */
  map?: TownMap;
  /** その場所の、町と道の名前 */
  place?: (x: number, z: number) => { city: string; town: string; road: string } | null;
  /** 実際の同じ場所を、道から見た写真のページ */
  real?: (x: number, z: number, yaw: number) => RealView;
  /** 走らせる他の車の台数 */
  traffic: number;
  /** 見える距離 [m] */
  far: number;
  /** 街灯の位置（夜に路面を照らす） */
  lamps: [number, number, number][];
  /** 道路に沿った距離に応じた制限速度など、画面に出す情報 */
  limitAt?: (x: number, z: number) => number | null;
  /** 走りながら読み込む場所の、当たり判定 */
  grid?: Pick<ColliderGrid, 'near'>;
  /** 走りながら読み込む場所で、この位置のまわりがそろうまで待つ */
  load?: (x: number, z: number) => Promise<void>;
  /** 車の位置に合わせて、まわりを読み込み、遠くを捨てる。走ってよければ true */
  follow?: (x: number, z: number) => boolean;
  /** 作ってある街の外か。外へ出そうになった車は、向きを変えて戻す */
  outside?: (x: number, z: number) => boolean;
  /** 街灯の並びが変わったときに呼ぶ */
  onLamps?: () => void;
  /** 他の車を、プレイヤーからこの距離の中だけに走らせる [m] */
  roam?: number;
  /** 歩道のつながり。なければ、歩行者は出さない */
  walk?: WalkMap;
  /** 描く前に、見えない区画をまとめて外す。near [m] より近い区画は、影を落とすことがあるので残す */
  cull?: (view: Frustum, near: number) => void;
  /** 片付けるとき */
  dispose?: () => void;
  /** 毎回の更新が必要なもの */
  update?: (dt: number, time: number) => void;
}

/** 左方向のベクトル（進行方向 dx, dz に対して） */
export const leftOf = (dx: number, dz: number): [number, number] => [dz, -dx];

export const smooth = (a: number, b: number, v: number) => {
  const t = v <= a ? 0 : v >= b ? 1 : (v - a) / (b - a);
  return t * t * (3 - 2 * t);
};

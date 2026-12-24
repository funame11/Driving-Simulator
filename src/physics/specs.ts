// 車種データ。寸法・重量・最小回転半径・ギア比は、国内で一般的な各クラスの車に近い値にしている。
// 車の座標系: x = 右, y = 上, z = 後ろ（前は -z）。原点は前後車軸の中間の地面。

export type BodyStyle = 'box' | 'hatch' | 'sedan' | 'suv' | 'van' | 'coupe' | 'truck';

/** 車体を横から見た形。s は前端からの距離 [m]、h は地面からの高さ [m] */
export interface BodyProfile {
  style: BodyStyle;
  noseH: number;
  cowlS: number;
  cowlH: number;
  roofFrontS: number;
  roofRearS: number;
  rearBaseS: number;
  rearBaseH: number;
  tailH: number;
  /** 上に行くほど左右がすぼまる量 [m] */
  tumble: number;
  eyeS: number;
  eyeH: number;
  eyeX: number;
}

export interface CarSpec {
  id: string;
  name: string;
  /** 選択画面の説明 */
  note: string;
  length: number;
  width: number;
  height: number;
  wheelbase: number;
  trackF: number;
  trackR: number;
  frontOverhang: number;
  clearance: number;
  /** 運転者1名を含む重量 [kg] */
  mass: number;
  /** 前輪にかかる重量の割合 */
  frontWeight: number;
  cgHeight: number;
  tireRadius: number;
  tireWidth: number;
  /** 乾いた舗装での最大摩擦係数 */
  mu: number;
  suspHzF: number;
  suspHzR: number;
  /** 横G 1gあたりに受け持つロール剛性の追加分（スタビライザー）[N/m] */
  arbF: number;
  arbR: number;
  minTurnRadius: number;
  /** ハンドルを端から端まで回したときの回転数 */
  lockToLock: number;
  cdA: number;
  brakeBiasF: number;
  drive: 'FF' | 'FR' | '4WD';
  engine: {
    kind: 'petrol' | 'diesel' | 'ev';
    idle: number;
    redline: number;
    cylinders: number;
    inertia: number;
    /** [回転数 rpm, 全開トルク Nm] */
    curve: [number, number][];
  };
  trans: {
    kind: 'at' | 'cvt' | 'ev';
    /** at: 各段の変速比 / cvt: [最大, 最小] / ev: [1] */
    ratios: number[];
    reverse: number;
    final: number;
    /** トルクコンバーターの容量係数 [Nm/(rad/s)^2] */
    tcCap: number;
    /** 停止時のトルク増幅率 */
    tcRatio: number;
  };
  body: BodyProfile;
  colors: number[];
}

export const CARS: CarSpec[] = [
  {
    id: 'compact',
    name: 'コンパクトカー',
    note: '小さめで扱いやすい、最初の1台',
    length: 3.94, width: 1.695, height: 1.5, wheelbase: 2.55, trackF: 1.48, trackR: 1.475,
    frontOverhang: 0.8, clearance: 0.15,
    mass: 1100, frontWeight: 0.62, cgHeight: 0.53,
    tireRadius: 0.3, tireWidth: 0.185, mu: 0.98,
    suspHzF: 1.35, suspHzR: 1.5, arbF: 9000, arbR: 5000,
    minTurnRadius: 4.8, lockToLock: 3.0, cdA: 0.66, brakeBiasF: 0.7, drive: 'FF',
    engine: { kind: 'petrol', idle: 700, redline: 6600, cylinders: 3, inertia: 0.13,
      curve: [[600, 80], [1000, 100], [2000, 128], [3000, 138], [4800, 145], [6000, 136], [6600, 122], [7200, 60]] },
    trans: { kind: 'cvt', ratios: [2.6, 0.42], reverse: 2.6, final: 4.6, tcCap: 0.00228, tcRatio: 1.95 },
    body: { style: 'hatch', noseH: 0.74, cowlS: 1.02, cowlH: 0.98, roofFrontS: 1.78, roofRearS: 3.4, rearBaseS: 3.78, rearBaseH: 1.02, tailH: 0.92, tumble: 0.15, eyeS: 2.02, eyeH: 1.2, eyeX: 0.35 },
    colors: [0xc8342c, 0xf2f2ee, 0x2d5fa8, 0x3a3d40],
  },
  {
    id: 'kei',
    name: '軽自動車',
    note: '背が高く小回りが利く。加速は控えめ',
    length: 3.395, width: 1.475, height: 1.79, wheelbase: 2.52, trackF: 1.305, trackR: 1.305,
    frontOverhang: 0.46, clearance: 0.145,
    mass: 970, frontWeight: 0.6, cgHeight: 0.62,
    tireRadius: 0.279, tireWidth: 0.155, mu: 0.93,
    suspHzF: 1.4, suspHzR: 1.5, arbF: 10000, arbR: 4500,
    minTurnRadius: 4.5, lockToLock: 3.3, cdA: 0.72, brakeBiasF: 0.7, drive: 'FF',
    engine: { kind: 'petrol', idle: 800, redline: 7300, cylinders: 3, inertia: 0.09,
      curve: [[600, 38], [1200, 48], [2500, 58], [4800, 65], [6000, 62], [7300, 56], [7900, 25]] },
    trans: { kind: 'cvt', ratios: [3.0, 0.53], reverse: 2.9, final: 5.2, tcCap: 0.00126, tcRatio: 2.0 },
    body: { style: 'box', noseH: 0.86, cowlS: 0.62, cowlH: 1.04, roofFrontS: 1.12, roofRearS: 3.22, rearBaseS: 3.33, rearBaseH: 1.05, tailH: 1.0, tumble: 0.08, eyeS: 1.6, eyeH: 1.34, eyeX: 0.31 },
    colors: [0xe9e4d6, 0x8fb9b0, 0xf0f0f0, 0x6b4a3a],
  },
  {
    id: 'sedan',
    name: 'セダン',
    note: '教習車に多いサイズ。車両感覚の練習に',
    length: 4.495, width: 1.745, height: 1.45, wheelbase: 2.64, trackF: 1.51, trackR: 1.515,
    frontOverhang: 0.9, clearance: 0.145,
    mass: 1330, frontWeight: 0.6, cgHeight: 0.53,
    tireRadius: 0.316, tireWidth: 0.205, mu: 1.0,
    suspHzF: 1.25, suspHzR: 1.4, arbF: 11000, arbR: 7000,
    minTurnRadius: 5.3, lockToLock: 2.9, cdA: 0.63, brakeBiasF: 0.69, drive: 'FF',
    engine: { kind: 'petrol', idle: 680, redline: 6400, cylinders: 4, inertia: 0.16,
      curve: [[600, 105], [1000, 125], [2000, 152], [3900, 173], [5000, 166], [6200, 152], [6900, 80]] },
    trans: { kind: 'at', ratios: [3.55, 2.02, 1.45, 1.0, 0.71, 0.6], reverse: 3.39, final: 3.59, tcCap: 0.00264, tcRatio: 1.95 },
    body: { style: 'sedan', noseH: 0.74, cowlS: 1.3, cowlH: 0.96, roofFrontS: 2.1, roofRearS: 3.3, rearBaseS: 3.88, rearBaseH: 1.02, tailH: 1.0, tumble: 0.17, eyeS: 2.35, eyeH: 1.16, eyeX: 0.36 },
    colors: [0xf4f4f2, 0x9aa1a6, 0x1f2326, 0x24406b],
  },
  {
    id: 'suv',
    name: 'SUV',
    note: '目線が高く車幅が広い。4輪駆動',
    length: 4.6, width: 1.855, height: 1.685, wheelbase: 2.69, trackF: 1.6, trackR: 1.62,
    frontOverhang: 0.92, clearance: 0.195,
    mass: 1620, frontWeight: 0.59, cgHeight: 0.65,
    tireRadius: 0.36, tireWidth: 0.225, mu: 0.96,
    suspHzF: 1.3, suspHzR: 1.45, arbF: 19000, arbR: 11000,
    minTurnRadius: 5.5, lockToLock: 2.7, cdA: 0.82, brakeBiasF: 0.68, drive: '4WD',
    engine: { kind: 'petrol', idle: 680, redline: 6500, cylinders: 4, inertia: 0.18,
      curve: [[600, 125], [1000, 150], [2000, 182], [4400, 207], [5500, 200], [6600, 182], [7100, 90]] },
    trans: { kind: 'at', ratios: [5.25, 3.03, 1.95, 1.46, 1.22, 1.0, 0.81, 0.67], reverse: 4.01, final: 3.2, tcCap: 0.00288, tcRatio: 1.9 },
    body: { style: 'suv', noseH: 0.98, cowlS: 1.3, cowlH: 1.16, roofFrontS: 2.0, roofRearS: 3.95, rearBaseS: 4.38, rearBaseH: 1.18, tailH: 1.1, tumble: 0.17, eyeS: 2.32, eyeH: 1.42, eyeX: 0.38 },
    colors: [0x4b5a50, 0xe8e8e4, 0x1c1f22, 0x8a2b2b],
  },
  {
    id: 'van',
    name: 'ミニバン',
    note: '長くて背が高い。死角と内輪差に注意',
    length: 4.695, width: 1.73, height: 1.895, wheelbase: 2.85, trackF: 1.5, trackR: 1.5,
    frontOverhang: 0.93, clearance: 0.14,
    mass: 1720, frontWeight: 0.57, cgHeight: 0.7,
    tireRadius: 0.32, tireWidth: 0.205, mu: 0.95,
    suspHzF: 1.3, suspHzR: 1.45, arbF: 23000, arbR: 13000,
    minTurnRadius: 5.5, lockToLock: 3.1, cdA: 0.86, brakeBiasF: 0.68, drive: 'FF',
    engine: { kind: 'petrol', idle: 680, redline: 6600, cylinders: 4, inertia: 0.18,
      curve: [[600, 125], [1000, 150], [2000, 180], [4400, 202], [6600, 180], [7100, 90]] },
    trans: { kind: 'cvt', ratios: [2.65, 0.41], reverse: 2.6, final: 5.5, tcCap: 0.00288, tcRatio: 1.95 },
    body: { style: 'van', noseH: 0.96, cowlS: 0.92, cowlH: 1.12, roofFrontS: 1.66, roofRearS: 4.42, rearBaseS: 4.6, rearBaseH: 1.14, tailH: 1.06, tumble: 0.12, eyeS: 2.12, eyeH: 1.46, eyeX: 0.37 },
    colors: [0xf3f3f0, 0x2a2c31, 0x7d6a58, 0x8c97a3],
  },
  {
    id: 'sports',
    name: 'スポーツカー',
    note: '低くて速い後輪駆動。アクセルは丁寧に',
    length: 4.265, width: 1.775, height: 1.31, wheelbase: 2.575, trackF: 1.52, trackR: 1.55,
    frontOverhang: 0.85, clearance: 0.13,
    mass: 1350, frontWeight: 0.54, cgHeight: 0.46,
    tireRadius: 0.32, tireWidth: 0.215, mu: 1.08,
    suspHzF: 1.8, suspHzR: 1.9, arbF: 16000, arbR: 9000,
    minTurnRadius: 5.4, lockToLock: 2.5, cdA: 0.56, brakeBiasF: 0.64, drive: 'FR',
    engine: { kind: 'petrol', idle: 750, redline: 7300, cylinders: 4, inertia: 0.15,
      curve: [[600, 140], [1000, 165], [2500, 215], [3700, 250], [5500, 240], [7000, 235], [7400, 215], [7900, 80]] },
    trans: { kind: 'at', ratios: [3.54, 2.06, 1.4, 1.0, 0.71, 0.58], reverse: 3.17, final: 3.91, tcCap: 0.00264, tcRatio: 1.9 },
    body: { style: 'coupe', noseH: 0.66, cowlS: 1.52, cowlH: 0.88, roofFrontS: 2.28, roofRearS: 2.95, rearBaseS: 3.92, rearBaseH: 0.96, tailH: 0.94, tumble: 0.2, eyeS: 2.55, eyeH: 1.04, eyeX: 0.36 },
    colors: [0xd9421e, 0x1d4fa3, 0xf0f0ee, 0x26292c],
  },
  {
    id: 'ev',
    name: '電気自動車',
    note: '音が静かで出足が鋭い。回生ブレーキ付き',
    length: 4.48, width: 1.79, height: 1.56, wheelbase: 2.7, trackF: 1.54, trackR: 1.555,
    frontOverhang: 0.88, clearance: 0.15,
    mass: 1580, frontWeight: 0.57, cgHeight: 0.5,
    tireRadius: 0.316, tireWidth: 0.205, mu: 0.98,
    suspHzF: 1.35, suspHzR: 1.5, arbF: 12000, arbR: 9000,
    minTurnRadius: 5.4, lockToLock: 2.7, cdA: 0.63, brakeBiasF: 0.68, drive: 'FF',
    engine: { kind: 'ev', idle: 0, redline: 10400, cylinders: 0, inertia: 0.04,
      curve: [[0, 320], [3280, 320], [4500, 233], [6000, 175], [8000, 131], [9800, 107], [10400, 40]] },
    trans: { kind: 'ev', ratios: [1], reverse: 1, final: 8.193, tcCap: 0, tcRatio: 1 },
    body: { style: 'hatch', noseH: 0.86, cowlS: 1.16, cowlH: 1.02, roofFrontS: 2.0, roofRearS: 3.75, rearBaseS: 4.22, rearBaseH: 1.1, tailH: 1.0, tumble: 0.17, eyeS: 2.32, eyeH: 1.25, eyeX: 0.37 },
    colors: [0x2f7f8f, 0xf2f2f0, 0x303438, 0xb0452f],
  },
  {
    id: 'truck',
    name: '小型トラック',
    note: '前輪の真上に座る2t車。曲がり方が独特',
    length: 4.69, width: 1.695, height: 1.99, wheelbase: 2.5, trackF: 1.4, trackR: 1.31,
    frontOverhang: 1.07, clearance: 0.17,
    mass: 2500, frontWeight: 0.6, cgHeight: 0.78,
    tireRadius: 0.36, tireWidth: 0.2, mu: 0.86,
    suspHzF: 1.6, suspHzR: 2.0, arbF: 34000, arbR: 16000,
    minTurnRadius: 5.0, lockToLock: 4.2, cdA: 1.75, brakeBiasF: 0.66, drive: 'FR',
    engine: { kind: 'diesel', idle: 650, redline: 3600, cylinders: 4, inertia: 0.32,
      curve: [[550, 200], [1000, 290], [1350, 375], [2800, 375], [3400, 310], [3700, 180], [4000, 40]] },
    trans: { kind: 'at', ratios: [3.74, 2.0, 1.34, 1.0, 0.77, 0.63], reverse: 3.54, final: 4.1, tcCap: 0.0066, tcRatio: 1.85 },
    body: { style: 'truck', noseH: 0.98, cowlS: 0.16, cowlH: 1.12, roofFrontS: 0.42, roofRearS: 1.62, rearBaseS: 1.68, rearBaseH: 1.12, tailH: 1.12, tumble: 0.07, eyeS: 1.02, eyeH: 1.6, eyeX: 0.38 },
    colors: [0xf5f5f2, 0x3566a3, 0xd9d2bd],
  },
];

export const carById = (id: string): CarSpec => CARS.find((c) => c.id === id) ?? CARS[0];

/** 後輪軸中心の旋回半径と、前輪（左右平均）の最大切れ角 */
export function steeringLimits(spec: CarSpec) {
  const rear = Math.sqrt(spec.minTurnRadius ** 2 - spec.wheelbase ** 2) - spec.trackF / 2;
  const maxRoadAngle = Math.atan(spec.wheelbase / rear);
  const maxWheelAngle = spec.lockToLock * Math.PI;
  return { rearRadius: rear, maxRoadAngle, maxWheelAngle, ratio: maxWheelAngle / maxRoadAngle };
}

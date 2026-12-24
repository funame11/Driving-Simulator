/** 何をどの視点に映すかを分ける番号 */
export const LAYER = {
  world: 0,
  /** 自分の車の外側（ミラーや外からの視点に映る） */
  exterior: 1,
  /** 運転席から見える車内 */
  interior: 2,
  /** バックモニターだけに出すガイド線 */
  guide: 3,
} as const;

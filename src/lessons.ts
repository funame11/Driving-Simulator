/** 1つの練習。各場所の出発位置（World.spawns）と同じ順に並べる */
export interface Lesson {
  /** 出発位置の名前（World.spawns と対応しているかをテストで確かめる） */
  spot: string;
  name: string;
  icon: keyof typeof SIGNS;
  tips: [string, string];
  /** 枠に止める練習。止め終えたら、ふりかえりを出す */
  park?: true;
}

/** 標識の絵。40×40 のひし形の中に線で描く */
export const SIGNS = {
  start: 'M20 27V13M15 18l5-5 5 5',
  s: 'M16 28c0-5 8-4 8-8s-8-3-8-8',
  crank: 'M15 28v-7h10v-9',
  slope: 'M11 25h18V15Z',
  parallel: 'M14 10v6M14 24v6M27 20H16M20 16l-4 4 4 4',
  reverse: 'M26 27V17h-9M20 13l-4 4 4 4',
  rail: 'M14 14l12 12M26 14 14 26',
  signal: 'M9.5 15.5h21v9h-21ZM14.5 20h.1M20 20h.1M25.5 20h.1',
  bay: 'M17 28V13h4a4 4 0 0 1 0 8h-4',
  narrow: 'M13 13v14M27 13v14M20 27v-9M17 21l3-3 3 3',
  diagonal: 'M12 27l4-14M19 27l4-14M26 27l4-14',
  lane: 'M14 28V12M26 28V12M20 26v-3M20 18v-3',
  house: 'M13 20l7-7 7 7v7H13Z',
  stop: 'M13 14h14l-7 13Z',
  merge: 'M22 28V12M14 27c0-6 8-5 8-10',
  shoulder: 'M24 28V12M16 27v-6',
  curve: 'M14 28v-5c0-6 12-3 12-11',
  field: 'M12 24c4-6 8 2 16-6M12 28h16',
};

export const PLACES = [
  { id: 'school', name: '教習所' },
  { id: 'parking', name: '駐車場' },
  { id: 'city', name: '市街地' },
  { id: 'ginza', name: '銀座' },
  { id: 'suburb', name: '郊外・高速' },
];

export const LESSONS: Record<string, Lesson[]> = {
  school: [
    { spot: '発着所', name: '発進と停止', icon: 'start', tips: ['シートベルトから発進までの手順を、通しでやってみる', '止まるときは、最後にブレーキを少しゆるめる'] },
    { spot: 'S字の手前', name: 'S字', icon: 's', tips: ['アクセルは踏まず、ブレーキだけで速さを決める', 'うしろの内側のタイヤが、縁石に寄らないようにする'] },
    { spot: 'クランクの手前', name: 'クランク', icon: 'crank', tips: ['曲がる前に、角の外側へ寄っておく', '車の角が出ていないか、曲がりながら左右を見る'] },
    { spot: '坂道の手前', name: '坂道発進', icon: 'slope', tips: ['パーキングブレーキをかけたまま、アクセルを踏む', '車が前へ出ようとしてから、ブレーキを解除する'] },
    { spot: '縦列駐車の手前', name: '縦列駐車', icon: 'parallel', park: true, tips: ['うしろを見て、安全を確かめてから下がる', '縁石に近づいたら、ドアミラーで間を見る'] },
    { spot: '方向変換の手前', name: '方向変換', icon: 'reverse', park: true, tips: ['うしろの内側の角を、ドアミラーで見つづける', '車がまっすぐになったら、ハンドルを戻す'] },
    { spot: '踏切の手前', name: '踏切', icon: 'rail', tips: ['手前で必ず止まり、左右を確かめる', '向こう側に車1台分の場所が空いてから渡る'] },
    { spot: '信号のある交差点', name: '信号のある交差点', icon: 'signal', tips: ['30 m手前でウインカーを出す', '曲がる前に、巻き込みがないか左右を見る'] },
  ],
  parking: [
    { spot: '入口', name: '駐車場に入る', icon: 'start', park: true, tips: ['通路は、すぐ止まれる速さで走る', '出てくる車がいないか、左右を見ながら進む'] },
    { spot: '空いている列（練習しやすい）', name: '空いている列でバック', icon: 'bay', park: true, tips: ['バックモニターだけでなく、左右のミラーも見る', '傾きがなくなったら、ハンドルを中央に戻す'] },
    { spot: '1台分だけ空いた枠', name: '1台分の枠でバック', icon: 'narrow', park: true, tips: ['となりの車の角と、自分の車の間を見る', 'せまいと感じたら、一度前に出てやり直す'] },
    { spot: '縦列駐車', name: '縦列駐車', icon: 'parallel', park: true, tips: ['前の車と横に並んでから、下がりはじめる', '車の前が、前の車に当たらないか確かめる'] },
    { spot: '斜めの枠', name: '斜めの枠', icon: 'diagonal', park: true, tips: ['枠の角度に、車の向きを先に合わせる', '入ったら、左右のすき間を見くらべる'] },
  ],
  city: [
    { spot: '大通り（片側2車線）', name: '大通りを走る', icon: 'lane', tips: ['車線を変える前に、ミラーと目視で確かめる', '前の車との間を、2秒以上あける'] },
    { spot: '住宅街の道', name: '住宅街', icon: 'house', tips: ['見えない角の手前で、速さを落とす', '道の左側を、車と間をあけて走る'] },
    { spot: '信号のある交差点の手前', name: '信号で曲がる', icon: 'signal', tips: ['30 m手前でウインカーを出す', '右折は、対向車が途切れるまで待つ'] },
    { spot: '一時停止の手前', name: '一時停止', icon: 'stop', tips: ['停止線の手前で、タイヤを完全に止める', '見えなければ、少しずつ前に出てもう一度見る'] },
  ],
  ginza: [
    { spot: '中央通り（四丁目の手前）', name: '中央通り', icon: 'lane', tips: ['車線を変える前に、ミラーと目視で確かめる', '四丁目は広いので、向こう側の空きを見てから入る'] },
    { spot: '晴海通り（数寄屋橋へ）', name: '晴海通り', icon: 'signal', tips: ['片側3車線。曲がる方向の車線へ、早めに移る', '信号が続くので、2つ先の信号も見る'] },
    { spot: '並木通り（一方通行）', name: '並木通り', icon: 'narrow', tips: ['一方通行の標識を見て、入れる道をえらぶ', '交差する道が見えないので、角ごとに速さを落とす'] },
    { spot: 'みゆき通り（信号のない交差点）', name: 'みゆき通り', icon: 'stop', tips: ['細い道の車が出てくるつもりで走る', '大通りに出る前に、信号と歩道を確かめる'] },
    { spot: '外堀通り（高速道路の下）', name: '外堀通り', icon: 'curve', tips: ['ゆるいカーブに沿って、車線の真ん中を保つ', '数寄屋橋の交差点は広いので、曲がる先を先に見る'] },
  ],
  suburb: [
    { spot: '高速道路の入口の手前', name: '高速道路の入口', icon: 'merge', tips: ['入口の看板を見て、早めにウインカーを出す', 'ランプに入る前に、速さを落とす'] },
    { spot: '入口ランプ（合流の練習）', name: '合流', icon: 'merge', tips: ['加速車線で、本線の車と同じ速さまで上げる', '入る場所をミラーで決めて、最後に目視する'] },
    { spot: '高速道路の路肩', name: '路肩から戻る', icon: 'shoulder', tips: ['路肩で十分に速さを上げてから、本線に入る', 'うしろの車が遠いことを、ミラーで確かめる'] },
    { spot: '峠道', name: '峠道', icon: 'curve', tips: ['カーブの手前で、ブレーキを終える', 'カーブの出口のほうへ目を向ける'] },
    { spot: '田舎道', name: '田舎道', icon: 'field', tips: ['一定の速さで走りつづける', 'センターラインとの間を、同じ幅に保つ'] },
  ],
};

export const lessonAt = (place: string, i: number): Lesson => (LESSONS[place] ?? LESSONS.school)[i] ?? (LESSONS[place] ?? LESSONS.school)[0];

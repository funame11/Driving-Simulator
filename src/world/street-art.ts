/** 店の中・小物・汚れの絵。どれも、ここで1枚に描いてから使い回す */
type G = CanvasRenderingContext2D;
type R = () => number;
const FONT = '"Hiragino Sans","Noto Sans CJK JP","Noto Sans JP","Yu Gothic","IPAGothic",sans-serif';
const of = <T>(r: R, a: readonly T[]) => a[(r() * a.length) | 0];
const rect = (g: G, c: string, x: number, y: number, w: number, h: number) => { g.fillStyle = c; g.fillRect(x, y, w, h); };
const text = (g: G, t: string, x: number, y: number, size: number, c: string, weight = 800) => {
  g.fillStyle = c;
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  g.font = `${weight} ${size}px ${FONT}`;
  g.fillText(t, x, y);
};
/** 縦書き */
const down = (g: G, t: string, x: number, y: number, size: number, c: string) => [...t].forEach((q, i) => {
  g.save();
  g.translate(x, y + i * size * 1.02);
  if (q === 'ー') g.rotate(Math.PI / 2);
  text(g, q, 0, 0, size, c, 900);
  g.restore();
});
const blob = (g: G, x: number, y: number, rx: number, ry: number, c: string) => { g.fillStyle = c; g.beginPath(); g.ellipse(x, y, rx, ry, 0, 0, 7); g.fill(); };
const speckle = (g: G, r: R, x: number, y: number, w: number, h: number, n: number, a: number) => {
  for (let i = 0; i < n; i++) rect(g, r() < 0.5 ? `rgba(0,0,0,${r() * a})` : `rgba(255,255,255,${r() * a})`, x + r() * w, y + r() * h, 1 + r() * 3, 1 + r() * 3);
};

/** 店の中の種類（絵の番号） */
export const ROOM = { conv: 0, super: 1, drug: 2, diner: 3, fast: 4, cafe: 5, izakaya: 6, bank: 7, clinic: 8, retail: 9, phone: 10, salon: 11, bakery: 12, florist: 13, office: 14, school: 15 } as const;

const W = 512;
const H = 256;
const GOODS = ['#a8483f', '#c9a34e', '#5a7f9f', '#6d8f66', '#dcd8cc', '#7f5a42', '#bd8550', '#cbc8c1', '#8d4a5e', '#e4e1d8', '#45597a', '#d8bca9', '#b9b5aa', '#efece4'];

/** 1 m = 100 点。1つの絵は、幅 5.12 m、高さ 2.56 m */
export function drawRooms(g: G, r: R) {
  const shelf = (x: number, w: number, top: number, rows: number, colors: readonly string[], back: string, tall = 26) => {
    rect(g, back, x, top, w, 256 - top);
    const step = (244 - top) / rows;
    for (let j = 0; j < rows; j++) {
      const y = top + (j + 1) * step;
      rect(g, 'rgba(0,0,0,.22)', x, y - step, w, step * 0.22);
      for (let u = x + 2; u < x + w - 6;) {
        const c = of(r, colors);
        const bw = 5 + r() * 11;
        const bh = Math.min(step * 0.86, tall * (0.55 + r() * 0.5));
        const n = 1 + ((r() * 4) | 0);
        for (let i = 0; i < n && u < x + w - bw; i++, u += bw + 1) {
          rect(g, c, u, y - bh, bw, bh);
          rect(g, 'rgba(255,255,255,.35)', u + 1, y - bh * 0.7, bw - 3, bh * 0.22);
        }
      }
      rect(g, '#e9e9e4', x, y, w, 3);
      rect(g, '#f3d15a', x, y + 3, w, 3);
    }
  };
  const planks = (c: string, y0 = 0) => { rect(g, c, 0, y0, W, H - y0); for (let x = 0; x < W; x += 14) rect(g, `rgba(0,0,0,${0.1 + r() * 0.2})`, x, y0, 2, H); };
  const person = (x: number, y: number, s: number, c: string) => { blob(g, x, y - 58 * s, 10 * s, 12 * s, '#2a211c'); blob(g, x, y - 54 * s, 8 * s, 10 * s, '#c79a78'); g.fillStyle = c; g.beginPath(); g.roundRect(x - 17 * s, y - 43 * s, 34 * s, 60 * s, 9 * s); g.fill(); };
  const menus = (x: number, y: number, n: number, w: number, h: number, c = '#efe3c4') => { for (let i = 0; i < n; i++) { rect(g, c, x + i * (w + 5), y, w, h); for (let k = 0; k < 5; k++) rect(g, k ? '#3a2a20' : '#a3271f', x + i * (w + 5) + w * 0.3, y + 6 + k * h * 0.17, w * 0.4, h * 0.1); } };
  const table = (x: number, w: number, top: number, c: string) => { rect(g, c, x, top, w, 8); rect(g, '#2a2320', x + w / 2 - 4, top + 8, 8, 256 - top); rect(g, '#1d1815', x + w * 0.2, 248, w * 0.6, 8); };
  const chair = (x: number, c: string) => { rect(g, c, x, 168, 30, 34); rect(g, c, x, 204, 32, 7); for (const o of [0, 26]) rect(g, '#2b2622', x + o, 211, 4, 45); };
  const back: (() => void)[] = [
    // コンビニ：冷蔵の棚
    () => { rect(g, '#eef1ee', 0, 0, W, H); rect(g, '#2f7d4f', 0, 28, W, 12); for (let i = 0; i < 6; i++) { shelf(4 + i * 85, 80, 48, 5, GOODS, '#dfe9ec', 30); rect(g, '#aeb7ba', i * 85, 44, 4, 212); } },
    // スーパー：高い棚と売り場の札
    () => { rect(g, '#f1efe6', 0, 0, W, H); ['野菜', '鮮魚', '日用品'].forEach((t, i) => { rect(g, ['#3f8a4a', '#2c6ca8', '#c0592b'][i], 26 + i * 165, 14, 130, 34); text(g, t, 91 + i * 165, 32, 24, '#fff'); }); shelf(0, W, 66, 5, GOODS, '#cfd2cc', 28); },
    // 薬局：白い棚
    () => { rect(g, '#fafbf8', 0, 0, W, H); for (let i = 0; i < 4; i++) shelf(6 + i * 128, 116, 40, 6, ['#fff', '#e8f0f4', '#7ab0d0', '#e79a9a', '#8ac0a0', '#f2d98a', '#d06a8a'], '#f2f4f2', 24); rect(g, '#2c8a6a', 0, 14, W, 16); },
    // 食事の店：板壁と品書き
    () => { planks('#8a6440'); rect(g, '#d9c7a2', 0, 0, W, 120); menus(30, 34, 8, 26, 70); rect(g, '#5a3a24', 0, 116, W, 10); for (let i = 0; i < 4; i++) { blob(g, 330 + i * 46, 62, 17, 13, '#ffd994'); } rect(g, '#4a2f1e', 300, 150, 212, 106); },
    // 早い食事の店：注文の台と光る写真
    () => { rect(g, '#e9dfcb', 0, 0, W, H); rect(g, '#c0392b', 0, 0, W, 14); for (let i = 0; i < 5; i++) { rect(g, '#fff6dc', 10 + i * 100, 24, 92, 56); blob(g, 56 + i * 100, 50, 28, 17, of(r, ['#a5642c', '#c98a3a', '#7a3a20'])); blob(g, 56 + i * 100, 45, 17, 8, of(r, ['#e8c25a', '#d8553a', '#6a9a4a'])); } rect(g, '#cfcfca', 0, 96, W, 66); rect(g, '#9a2f22', 0, 162, W, 94); rect(g, '#efe8da', 0, 158, W, 8); person(130, 150, 0.9, '#a3271f'); person(350, 150, 0.9, '#a3271f'); },
    // 喫茶店：黒板の品書きと瓶
    () => { planks('#5e4632'); rect(g, '#25292a', 40, 22, 200, 82); for (let i = 0; i < 6; i++) rect(g, 'rgba(240,238,225,.75)', 56 + (i % 2) * 92, 36 + ((i / 2) | 0) * 20, 40 + r() * 34, 6); shelf(270, 220, 26, 2, ['#e8e2d0', '#6a3d22', '#c79a62', '#2f4a3a', '#fff'], '#46301f', 30); rect(g, '#3a281b', 0, 150, W, 106); rect(g, '#d9c5a2', 0, 146, W, 7); for (let i = 0; i < 5; i++) blob(g, 50 + i * 100, 14, 14, 11, '#ffe0a0'); },
    // 居酒屋：酒の瓶と短冊、赤ちょうちん
    () => { planks('#4a2c1a'); shelf(16, 250, 22, 3, ['#2f5a3a', '#5a3018', '#e9e2cc', '#1f2c4a', '#7a2a1f'], '#2c1a10', 38); menus(284, 26, 9, 18, 62, '#f3ead0'); for (let i = 0; i < 4; i++) blob(g, 300 + i * 56, 118, 15, 20, '#d8412c'); rect(g, '#2a180e', 0, 160, W, 96); rect(g, '#a5713e', 0, 154, W, 9); },
    // 銀行：機械の並ぶ壁
    () => { rect(g, '#e6e9e8', 0, 0, W, H); rect(g, '#2a5a9a', 0, 20, W, 34); for (let i = 0; i < 5; i++) { rect(g, '#c9cfd0', 14 + i * 100, 70, 84, 186); rect(g, '#2b3a48', 28 + i * 100, 98, 56, 40); rect(g, '#7ab8e0', 32 + i * 100, 102, 48, 32); rect(g, '#8f989b', 24 + i * 100, 150, 64, 20); } },
    // 医院：受付
    () => { rect(g, '#f1eee6', 0, 0, W, H); rect(g, '#cfe0dc', 0, 0, W, 40); rect(g, '#d9c4a0', 150, 140, 250, 116); rect(g, '#f6f4ee', 146, 134, 258, 9); person(220, 136, 0.8, '#eef4f4'); person(320, 136, 0.8, '#e9d0d6'); rect(g, '#8ab0a0', 36, 60, 70, 100); rect(g, '#fff', 430, 60, 56, 74); },
    // 物を売る店
    () => { rect(g, '#e9e4da', 0, 0, W, H); shelf(8, 160, 46, 4, GOODS, '#cdbfa6', 32); shelf(344, 160, 46, 4, GOODS, '#cdbfa6', 32); for (let i = 0; i < 9; i++) { const c = of(r, GOODS); g.fillStyle = c; g.beginPath(); g.roundRect(182 + i * 17, 74, 15, 74 + r() * 24, 4); g.fill(); } rect(g, '#8a8f90', 178, 68, 160, 4); rect(g, '#b59a74', 190, 190, 140, 66); },
    // 電話や電器の店
    () => { rect(g, '#f6f7f6', 0, 0, W, H); for (let i = 0; i < 5; i++) { rect(g, of(r, ['#d8322a', '#1d62b0', '#e4692c', '#f0c23a', '#fff']), 10 + i * 101, 20, 90, 78); rect(g, '#1b1f24', 38 + i * 101, 34, 30, 52); rect(g, '#8cc4e8', 41 + i * 101, 38, 24, 42); } rect(g, '#dfe2e2', 0, 150, W, 10); rect(g, '#c4c9ca', 0, 160, W, 96); for (let i = 0; i < 14; i++) rect(g, '#23282e', 14 + i * 36, 134, 14, 16); },
    // 美容室：鏡と椅子
    () => { rect(g, '#ece5d9', 0, 0, W, H); for (let i = 0; i < 4; i++) { rect(g, '#6a4a34', 22 + i * 126, 36, 84, 134); rect(g, '#b9c9cf', 29 + i * 126, 43, 70, 120); g.fillStyle = 'rgba(255,255,255,.4)'; g.fillRect(36 + i * 126, 50, 18, 100); rect(g, '#3a2c24', 14 + i * 126, 176, 100, 8); blob(g, 64 + i * 126, 26, 10, 7, '#fff0c8'); } },
    // パン屋・菓子の店
    () => { rect(g, '#efe2c8', 0, 0, W, H); for (let j = 0; j < 4; j++) { const y = 70 + j * 46; rect(g, '#9a6a3c', 0, y + 16, W, 6); for (let i = 0; i < 24; i++) blob(g, 12 + i * 21 + r() * 5, y + 8, 9 + r() * 3, 8, of(r, ['#c98a42', '#a9672c', '#dba95e', '#8a4f22', '#f1d9a0'])); } rect(g, '#7a4a2a', 0, 0, W, 34); for (let i = 0; i < 6; i++) blob(g, 42 + i * 86, 42, 12, 9, '#ffe4a4'); },
    // 花屋
    () => { rect(g, '#dfe4d6', 0, 0, W, H); for (let i = 0; i < 420; i++) blob(g, r() * W, 60 + r() * 150, 5 + r() * 9, 5 + r() * 9, of(r, ['#3f7a3a', '#5a9a4a', '#2f5f30', '#e05a7a', '#f2c23a', '#f4f0ea', '#a85ac0', '#e8703a'])); for (let i = 0; i < 10; i++) rect(g, '#8f9a9a', 10 + i * 52, 210, 36, 46); },
    // 事務所：白い壁と棚
    () => { rect(g, '#ece9e2', 0, 0, W, H); rect(g, '#b9bfc0', 20, 84, 130, 172); for (let i = 0; i < 3; i++) rect(g, '#8d9496', 20, 126 + i * 42, 130, 3); for (let i = 0; i < 6; i++) rect(g, of(r, ['#fff', '#dfe9d8', '#f0e0c8']), 180 + (i % 3) * 58, 40 + ((i / 3) | 0) * 56, 48, 44); rect(g, '#c9b28a', 390, 60, 90, 196); person(300, 200, 1, '#3a4450'); },
    // 学習塾
    () => { rect(g, '#eef0ee', 0, 0, W, H); rect(g, '#1b3f8a', 0, 12, W, 28); for (let i = 0; i < 4; i++) { rect(g, '#d8c39a', 12 + i * 126, 120, 110, 136); rect(g, '#b99e70', 12 + i * 126, 116, 110, 6); person(66 + i * 126, 180, 0.8, of(r, ['#2a3550', '#7a8a94', '#efece4'])); } for (let i = 0; i < 9; i++) rect(g, of(r, ['#fff', '#f8e27a', '#f2b0b0']), 14 + i * 56, 52, 44, 52); },
  ];
  /** 手前に置く物。何も描かないところは、奥が見える */
  const fore: (() => void)[] = [
    () => { shelf(20, 200, 132, 3, GOODS, '#d9dcda', 26); shelf(290, 200, 132, 3, GOODS, '#d9dcda', 26); person(255, 190, 1, '#4a6a8a'); },
    () => { shelf(10, 150, 150, 2, ['#5e9c56', '#c8443a', '#e0b23a', '#d98a3d'], '#7a8a5a', 24); shelf(340, 160, 150, 2, ['#c8443a', '#e0b23a', '#f0ede4'], '#8a8f90', 24); person(240, 190, 1, '#8a4a5a'); },
    () => { shelf(30, 180, 142, 3, ['#fff', '#7ab0d0', '#e79a9a', '#f2d98a'], '#eceeec', 24); shelf(300, 180, 142, 3, ['#fff', '#8ac0a0', '#d06a8a'], '#eceeec', 24); },
    () => { for (const x of [40, 210, 380]) { table(x, 92, 184, '#8a5a34'); chair(x - 24, '#6a3a24'); chair(x + 84, '#6a3a24'); } person(66, 200, 1, '#55606a'); person(420, 200, 1, '#a5938a'); },
    () => { for (const x of [30, 200, 370]) { table(x, 100, 188, '#d9d2c2'); chair(x + 90, '#b8412f'); } person(240, 202, 1, '#3a4a5a'); },
    () => { for (const x of [30, 200, 370]) { table(x, 84, 190, '#6a4a30'); chair(x - 26, '#4a3626'); chair(x + 80, '#4a3626'); } person(228, 206, 1, '#8a6a5a'); blob(g, 470, 150, 30, 46, '#3a6a3a'); rect(g, '#a5846a', 456, 192, 30, 64); },
    () => { for (const x of [20, 190, 360]) { table(x, 110, 188, '#7a4a28'); } person(60, 200, 1, '#2f3640'); person(105, 200, 1, '#6a5a50'); person(400, 200, 1, '#efece4'); },
    () => { rect(g, '#5a7a9a', 210, 170, 90, 86); blob(g, 440, 140, 28, 50, '#3f6f3f'); rect(g, '#d9d6cc', 424, 186, 34, 70); },
    () => { rect(g, '#6fa39a', 40, 200, 180, 22); rect(g, '#5a8a82', 40, 168, 180, 30); blob(g, 300, 140, 26, 52, '#457a42'); rect(g, '#eee', 284, 186, 32, 70); },
    () => { rect(g, '#a98a60', 60, 196, 150, 60); for (let i = 0; i < 9; i++) rect(g, of(r, GOODS), 64 + i * 16, 182, 14, 14); rect(g, '#b8b2a4', 330, 100, 6, 156); blob(g, 334, 90, 10, 12, '#e6dccc'); g.fillStyle = of(r, GOODS); g.beginPath(); g.roundRect(308, 104, 52, 92, 12); g.fill(); },
    () => { rect(g, '#f4f5f5', 40, 176, 150, 80); rect(g, '#d8322a', 40, 200, 150, 10); rect(g, '#f4f5f5', 310, 176, 150, 80); rect(g, '#1d62b0', 310, 200, 150, 10); for (let i = 0; i < 6; i++) { rect(g, '#20242a', 50 + i * 23, 160, 11, 16); rect(g, '#20242a', 320 + i * 23, 160, 11, 16); } },
    () => { for (const x of [64, 190, 316, 442]) { g.fillStyle = '#26221f'; g.beginPath(); g.roundRect(x - 24, 144, 48, 58, 10); g.fill(); rect(g, '#1c1917', x - 28, 200, 56, 14); rect(g, '#9aa0a2', x - 4, 214, 8, 42); } person(190, 184, 0.9, '#f0ece6'); },
    () => { rect(g, '#8a5a34', 30, 190, 190, 66); rect(g, '#8a5a34', 300, 190, 180, 66); for (let i = 0; i < 18; i++) blob(g, (i < 9 ? 42 : 224) + i * 20, 184, 10, 8, of(r, ['#c98a42', '#dba95e', '#a9672c'])); person(260, 196, 1, '#f4efe4'); },
    () => { for (let i = 0; i < 260; i++) blob(g, r() * W, 170 + r() * 50, 4 + r() * 8, 4 + r() * 8, of(r, ['#3f7a3a', '#4f8a40', '#e05a7a', '#f2c23a', '#f4f0ea', '#a85ac0'])); for (let i = 0; i < 9; i++) rect(g, '#77827f', 12 + i * 57, 214, 40, 42); },
    () => { rect(g, '#d9d2c4', 60, 186, 170, 10); rect(g, '#b9b2a4', 70, 196, 150, 60); chair(110, '#3a4a6a'); chair(300, '#3a4a6a'); rect(g, '#dfe2e2', 380, 160, 70, 6); rect(g, '#23282e', 390, 128, 48, 32); rect(g, '#b9b2a4', 384, 166, 62, 90); },
    () => { for (const x of [40, 210, 380]) { rect(g, '#cdb68a', x, 150, 104, 106); rect(g, '#b49a6a', x, 146, 104, 6); } },
  ];
  for (let k = 0; k < 16; k++) for (const [layer, list] of [back, fore].entries()) {
    g.save();
    g.translate((k % 4) * W, ((k >> 2) + layer * 4) * H);
    g.beginPath();
    g.rect(0, 0, W, H);
    g.clip();
    list[k]();
    g.restore();
  }
}

/** 小物の絵の置き場所 [x, y, 幅, 高さ]（1024 点四方の中） */
export const PROP = {
  noren0: [0, 0, 256, 96], noren1: [256, 0, 256, 96], noren2: [512, 0, 256, 96], noren3: [768, 0, 256, 96],
  list0: [0, 96, 192, 160], list1: [192, 96, 192, 160], poster0: [384, 96, 96, 128], poster1: [480, 96, 96, 128], poster2: [576, 96, 96, 128], poster3: [672, 96, 96, 128], poster4: [768, 96, 96, 128], poster5: [864, 96, 96, 128],
  menu0: [0, 256, 96, 160], menu1: [96, 256, 96, 160], menu2: [192, 256, 96, 160], menu3: [288, 256, 96, 160], menu4: [384, 256, 96, 160],
  flag0: [480, 224, 64, 224], flag1: [544, 224, 64, 224], flag2: [608, 224, 64, 224], flag3: [672, 224, 64, 224], flag4: [736, 224, 64, 224], flag5: [800, 224, 64, 224],
  lamp0: [864, 224, 80, 112], lamp1: [944, 224, 80, 112], pole: [864, 336, 48, 112], ashtray: [912, 336, 112, 112],
  bars: [0, 416, 128, 128], glass: [128, 416, 128, 128], split: [256, 416, 96, 160], lattice: [352, 448, 160, 160], meters: [512, 448, 128, 96], post: [640, 448, 192, 96], vent: [832, 448, 96, 96], fan: [928, 448, 96, 96],
  wash0: [0, 576, 256, 112], wash1: [256, 608, 256, 112], bike0: [512, 544, 256, 144], bike1: [768, 544, 256, 144],
  plant0: [0, 688, 256, 112], plant1: [256, 720, 256, 112], crates: [512, 688, 128, 128], rack: [640, 688, 256, 128], bins: [896, 688, 128, 128],
  band0: [0, 832, 512, 64], band1: [0, 896, 512, 64], band2: [512, 832, 512, 64], band3: [512, 896, 512, 64], blinds: [0, 960, 256, 64], tactile: [256, 960, 64, 64],
} satisfies Record<string, [number, number, number, number]>;
export type PropName = keyof typeof PROP;

export function drawProps(g: G, r: R) {
  const at = (n: PropName, fn: (w: number, h: number) => void) => {
    const [x, y, w, h] = PROP[n];
    g.save();
    g.translate(x, y);
    g.beginPath();
    g.rect(0, 0, w, h);
    g.clip();
    fn(w, h);
    g.restore();
  };
  // のれん
  ([['noren0', '#1f3560', '#f2eee2', '酒処'], ['noren1', '#a3271f', '#fff4dc', 'めん'], ['noren2', '#efe6cf', '#2b2320', '旬菜'], ['noren3', '#2f4a3a', '#f2eee2', '定食']] as const).forEach(([n, bg, fg, t]) => at(n, (w, h) => {
    rect(g, '#6a4a2c', 0, 0, w, 6);
    for (let i = 0; i < 4; i++) { rect(g, bg, i * 64 + 1, 5, 61, h - 6 - (i % 2) * 2); for (let k = 0; k < 3; k++) rect(g, 'rgba(0,0,0,.13)', i * 64 + 8 + k * 20, 5, 5, h); }
    text(g, t[0], 64, 50, 54, fg, 900);
    text(g, t[1], 192, 50, 54, fg, 900);
  }));
  // 不動産の、間取りの紙
  for (const n of ['list0', 'list1'] as const) at(n, (w, h) => {
    for (let j = 0; j < 3; j++) for (let i = 0; i < 4; i++) {
      const [x, y] = [i * 48 + 2, j * 53 + 2];
      rect(g, '#fbfbf6', x, y, 44, 49);
      rect(g, of(r, ['#c0392b', '#1d62b0', '#2f7d4f', '#e0851f']), x, y, 44, 9);
      g.strokeStyle = '#444'; g.lineWidth = 1.5; g.strokeRect(x + 4, y + 13, 22, 20); g.strokeRect(x + 4, y + 13, 11, 12);
      rect(g, '#c0392b', x + 28, y + 15, 13, 5);
      for (let k = 0; k < 4; k++) rect(g, '#8a8a86', x + 4 + (k % 2) * 20, y + 37 + (k >> 1) * 5, 15, 2);
    }
    void [w, h];
  });
  // 貼り紙
  ([['新生活', '#d8322a', '#fff'], ['セール', '#f2c230', '#b8322a'], ['募集中', '#fff', '#1d62b0'], ['営業中', '#2f7d4f', '#fff'], ['お得', '#e4692c', '#fff'], ['相談', '#cfe4ee', '#1d4f7a']] as const).forEach(([t, bg, fg], i) => at(`poster${i}` as PropName, (w, h) => {
    rect(g, bg, 1, 1, w - 2, h - 2);
    text(g, t, w / 2, 26, 88 / t.length, fg, 900);
    rect(g, 'rgba(255,255,255,.85)', 10, 48, w - 20, 44);
    blob(g, w / 2, 70, 24, 15, of(r, GOODS)); blob(g, w / 2 - 8, 64, 10, 7, of(r, GOODS));
    for (let k = 0; k < 3; k++) rect(g, fg, 12, 100 + k * 8, 50 + r() * 22, 3);
  }));
  // 立て看板
  (['ランチ', '本日の', 'おすすめ', '珈琲', '営業中'] as const).forEach((t, i) => at(`menu${i}` as PropName, (w, h) => {
    const dark = i < 2 || i === 3;
    rect(g, i % 2 ? '#7a5230' : '#3a2a1e', 0, 0, w, h);
    rect(g, dark ? '#20261f' : '#f8f3e4', 6, 6, w - 12, h - 26);
    text(g, t, w / 2, 26, Math.min(24, 80 / t.length), dark ? '#f8e08a' : '#b8322a', 900);
    for (let k = 0; k < 7; k++) { rect(g, dark ? 'rgba(245,242,230,.8)' : '#5a4a3e', 14, 46 + k * 12, 26 + r() * 18, 4); rect(g, dark ? '#f2b0a0' : '#c0392b', 66, 46 + k * 12, 15, 4); }
    g.clearRect(12, h - 14, w - 24, 14);
  }));
  // のぼり
  ([['営業中', '#d8322a', '#fff'], ['大特価', '#f2c230', '#c0271f'], ['らーめん', '#c0271f', '#ffe23f'], ['生ビール', '#f2b21f', '#5a2a10'], ['受付中', '#1d62b0', '#fff'], ['新発売', '#2f9a5a', '#fff']] as const).forEach(([t, bg, fg], i) => at(`flag${i}` as PropName, (w, h) => {
    rect(g, bg, 3, 2, w - 5, h - 4);
    rect(g, 'rgba(255,255,255,.25)', 3, 2, w - 5, 12);
    down(g, t, w / 2, 34, Math.min(46, 176 / t.length), fg);
  }));
  // 赤ちょうちんと白ちょうちん
  ([['lamp0', '#d2301f', '#1b1210', 'もつ焼'], ['lamp1', '#f3ead2', '#1b1210', '酒処']] as const).forEach(([n, bg, fg, t]) => at(n, (w, h) => {
    const gr = g.createLinearGradient(0, 0, w, 0);
    gr.addColorStop(0, 'rgba(0,0,0,.5)'); gr.addColorStop(0.5, 'rgba(255,230,170,.25)'); gr.addColorStop(1, 'rgba(0,0,0,.5)');
    blob(g, w / 2, h / 2, w * 0.44, h * 0.44, bg);
    g.save(); g.beginPath(); g.ellipse(w / 2, h / 2, w * 0.44, h * 0.44, 0, 0, 7); g.clip(); g.fillStyle = gr; g.fillRect(0, 0, w, h);
    for (let y = 10; y < h; y += 8) rect(g, 'rgba(0,0,0,.16)', 0, y, w, 1.5);
    g.restore();
    rect(g, '#1c1815', w * 0.28, 2, w * 0.44, 9); rect(g, '#1c1815', w * 0.28, h - 11, w * 0.44, 9);
    down(g, t, w / 2, h / 2 - (t.length - 1) * 11, 22, fg);
  }));
  // 理髪店の回る看板
  at('pole', (w, h) => {
    rect(g, '#f4f4f0', 4, 0, w - 8, h);
    g.save(); g.beginPath(); g.rect(6, 14, w - 12, h - 28); g.clip();
    for (let i = -3; i < 10; i++) { g.fillStyle = i % 2 ? '#c8322a' : '#2a4fa0'; g.beginPath(); g.moveTo(0, i * 22); g.lineTo(w, i * 22 - 26); g.lineTo(w, i * 22 - 17); g.lineTo(0, i * 22 + 9); g.fill(); }
    g.restore();
    rect(g, '#b9bdbf', 2, 0, w - 4, 13); rect(g, '#b9bdbf', 2, h - 13, w - 4, 13);
  });
  // 傘立て
  at('ashtray', (w, h) => { for (let i = 0; i < 7; i++) rect(g, of(r, ['#2b2f3a', '#7a2a3a', '#dfe4e8', '#2f5a7a']), 14 + i * 13, 6 + r() * 16, 5, h * 0.6); rect(g, '#80868a', 8, h * 0.48, w - 16, 6); rect(g, '#80868a', 8, h - 12, w - 16, 10); for (const x of [8, w - 14]) rect(g, '#80868a', x, h * 0.48, 6, h * 0.5); });
  // 手すりの縦の棒。棒の間は透ける
  at('bars', (w, h) => { for (let i = 0; i < 8; i++) { rect(g, '#d2d4d2', i * 16 + 5, 0, 6, h); rect(g, '#9a9d9c', i * 16 + 9, 0, 2, h); } rect(g, '#dcdedc', 0, 0, w, 10); rect(g, '#c4c7c5', 0, h - 9, w, 9); });
  // 曇りガラスの手すり
  at('glass', (w, h) => { const gr = g.createLinearGradient(0, 0, w * 0.6, h); gr.addColorStop(0, '#c9d6d6'); gr.addColorStop(0.5, '#a9baba'); gr.addColorStop(1, '#b9c8c6'); g.fillStyle = gr; g.fillRect(0, 0, w, h); speckle(g, r, 0, 0, w, h, 260, 0.05); rect(g, '#d9dcda', 0, 0, w, 9); rect(g, '#c9ccca', 0, h - 8, w, 8); rect(g, '#b4b8b6', 0, 0, 6, h); rect(g, '#d0d3d1', w - 5, 0, 5, h); });
  // ベランダの、となりとの仕切り板
  at('split', (w, h) => { rect(g, '#d6d5ce', 0, 0, w, h); g.strokeStyle = '#aaa9a2'; g.lineWidth = 5; g.strokeRect(2, 2, w - 4, h - 4); rect(g, '#ecebe4', 36, 62, 24, 14); rect(g, '#b85a50', 39, 65, 18, 2); for (let k = 0; k < 2; k++) rect(g, '#8a8a86', 39, 69 + k * 3, 15, 1); });
  // 和風の引き戸
  at('lattice', (w, h) => { rect(g, '#3a2415', 0, 0, w, h); for (let s = 0; s < 2; s++) { rect(g, '#e9d9ae', 6 + s * 78, 8, 70, 104); for (let i = 0; i < 9; i++) rect(g, '#4f321d', 6 + s * 78 + i * 8.4, 8, 4, 104); for (let j = 0; j < 4; j++) rect(g, '#4f321d', 6 + s * 78, 8 + j * 34, 70, 4); rect(g, '#5a3a22', 6 + s * 78, 114, 70, 42); } rect(g, '#1c120b', 72, 74, 5, 20); rect(g, '#1c120b', 84, 74, 5, 20); });
  // 電気とガスのメーター
  at('meters', (w, h) => { for (let i = 0; i < 3; i++) { rect(g, '#d9dad6', 4 + i * 42, 6, 34, 50); blob(g, 21 + i * 42, 26, 13, 13, '#7c8a90'); blob(g, 21 + i * 42, 26, 9, 9, '#e9ecea'); rect(g, '#4a4e50', 10 + i * 42, 44, 22, 5); rect(g, '#9a9d9b', 18 + i * 42, 56, 6, 40); } void [w, h]; });
  // 郵便受け
  at('post', (w, h) => { rect(g, '#aeb2b2', 0, 0, w, h); for (let j = 0; j < 4; j++) for (let i = 0; i < 6; i++) { rect(g, '#cfd3d3', i * 32 + 2, j * 24 + 2, 28, 20); rect(g, '#33383a', i * 32 + 6, j * 24 + 5, 20, 3); rect(g, '#f6f6f2', i * 32 + 6, j * 24 + 12, 10, 5); } });
  at('vent', (w, h) => { rect(g, '#b5b8b6', 4, 4, w - 8, h - 8); for (let y = 12; y < h - 10; y += 9) { rect(g, '#5a5e5f', 10, y, w - 20, 4); rect(g, '#dadcda', 10, y + 4, w - 20, 2); } });
  at('fan', (w, h) => { rect(g, '#dcddd8', 0, 0, w, h); blob(g, w / 2, h / 2, 42, 42, '#33373a'); g.strokeStyle = '#c5c7c3'; g.lineWidth = 2; for (let i = 6; i < 44; i += 6) { g.beginPath(); g.arc(w / 2, h / 2, i, 0, 7); g.stroke(); } });
  // 洗濯物
  for (const n of ['wash0', 'wash1'] as const) at(n, (w, h) => {
    rect(g, '#cfd3d3', 0, 3, w, 5);
    for (let x = 8; x < w - 34;) {
      const c = of(r, ['#f4f4f0', '#dfe8ee', '#8aa8c4', '#e9c9c4', '#3c4a62', '#d6cfae', '#f4f4f0', '#9ab59a']);
      const v = r();
      const s = 26 + r() * 22;
      if (v < 0.45) { rect(g, c, x, 9, s, 62 + r() * 30); rect(g, 'rgba(0,0,0,.08)', x + s * 0.6, 9, s * 0.15, 80); } else if (v < 0.8) { g.fillStyle = c; g.beginPath(); g.moveTo(x, 18); g.lineTo(x + s * 0.3, 10); g.lineTo(x + s * 0.7, 10); g.lineTo(x + s, 18); g.lineTo(x + s * 0.96, 38); g.lineTo(x + s * 0.8, 32); g.lineTo(x + s * 0.8, 72); g.lineTo(x + s * 0.2, 72); g.lineTo(x + s * 0.2, 32); g.lineTo(x + s * 0.04, 38); g.fill(); } else { rect(g, c, x, 10, s * 0.36, 66); rect(g, c, x + s * 0.44, 10, s * 0.36, 66); rect(g, c, x, 10, s * 0.8, 20); }
      x += s + 6 + r() * 16;
    }
    void h;
  });
  // 自転車
  for (const [n, c] of [['bike0', '#2f5a8a'], ['bike1', '#8a2f2a']] as const) at(n, (w, h) => {
    const [a, b, y, q] = [56, 200, h - 42, 40];
    g.lineWidth = 6; g.strokeStyle = '#1d1f21';
    for (const x of [a, b]) { g.beginPath(); g.arc(x, y, q - 3, 0, 7); g.stroke(); }
    g.lineWidth = 2; g.strokeStyle = '#9aa0a2';
    for (const x of [a, b]) for (let i = 0; i < 6; i++) { g.beginPath(); g.moveTo(x, y); g.lineTo(x + Math.cos(i * 1.047) * q, y + Math.sin(i * 1.047) * q); g.stroke(); }
    g.lineWidth = 7; g.strokeStyle = c; g.lineJoin = 'round';
    g.beginPath(); g.moveTo(a, y); g.lineTo(112, y + 4); g.lineTo(92, 40); g.moveTo(112, y + 4); g.lineTo(176, 46); g.lineTo(b, y); g.moveTo(176, 46); g.lineTo(170, 20); g.stroke();
    g.strokeStyle = '#2a2a2a'; g.beginPath(); g.moveTo(160, 20); g.lineTo(184, 16); g.stroke();
    rect(g, '#1c1c1c', 74, 34, 38, 9); g.strokeStyle = '#7a7d7e'; g.lineWidth = 3; g.strokeRect(190, 26, 44, 30); for (let i = 1; i < 5; i++) rect(g, '#7a7d7e', 190 + i * 9, 26, 2, 30);
    rect(g, '#8d9294', 26, y - 48, 58, 5); void w;
  });
  // 植木鉢
  for (const n of ['plant0', 'plant1'] as const) at(n, (_, h) => {
    for (let i = 0; i < 900; i++) { const u = (r() + r()) / 2; const c = (i % 4) * 62 + 35; blob(g, c + (u - 0.5) * 74, 66 - Math.sqrt(1 - (2 * u - 1) ** 2) * 50 * (r() * 1.2 - 0.3) + 4, 2 + r() * 3.4, 1.4 + r() * 2.6, i < 760 || n === 'plant1' ? of(r, ['#26421f', '#33582b', '#426b36', '#1f361c', '#547a42']) : of(r, ['#b8607a', '#c9ad5a', '#d8d2c6'])); }
    for (let i = 0; i < 4; i++) { const c = of(r, ['#80503a', '#7c807d', '#b9b4a6', '#54402f']); g.fillStyle = c; g.beginPath(); g.moveTo(8 + i * 62, h - 46); g.lineTo(62 + i * 62, h - 46); g.lineTo(55 + i * 62, h); g.lineTo(15 + i * 62, h); g.fill(); rect(g, 'rgba(0,0,0,.18)', 8 + i * 62, h - 40, 54, 4); }
  });
  at('crates', (w, h) => { for (let j = 0; j < 4; j++) { const c = of(r, ['#d8a21f', '#c0392b', '#2f6db5', '#d8a21f']); rect(g, c, 4, j * 32 + 1, w - 8, 30); for (let i = 0; i < 6; i++) rect(g, 'rgba(0,0,0,.35)', 10 + i * 19, j * 32 + 8, 12, 14); rect(g, 'rgba(255,255,255,.3)', 4, j * 32 + 1, w - 8, 3); } void h; });
  at('rack', (w, h) => { for (let j = 0; j < 3; j++) { const y = 34 + j * 38; for (let x = 6; x < w - 14;) { const bw = 12 + r() * 14; const bh = 16 + r() * 14; rect(g, of(r, GOODS), x, y - bh, bw, bh); x += bw + 2; } rect(g, '#e8e8e2', 0, y, w, 8); for (let i = 0; i < 6; i++) rect(g, '#f2d13a', 10 + i * 42, y, 22, 8); } for (const x of [0, w - 6]) rect(g, '#7c8284', x, 6, 6, h); });
  at('bins', (w, h) => { ['#2f6db5', '#4f9a5a', '#d8a21f'].forEach((c, i) => { rect(g, '#d9dbd9', 2 + i * 42, 14, 38, h - 14); rect(g, c, 2 + i * 42, 14, 38, 26); blob(g, 21 + i * 42, 27, 11, 8, '#1d2022'); }); void w; });
  // 日よけの布
  ([['band0', '#b8322a', '#f4efe4'], ['band1', '#2f6a4a', '#f4efe4'], ['band2', '#23406e', '#e9e6dc'], ['band3', '#8a5a2c', '#f0e4c8']] as const).forEach(([n, a, b]) => at(n, (w, h) => { for (let i = 0; i < 16; i++) rect(g, i % 2 ? a : b, i * 32, 0, 32, h); speckle(g, r, 0, 0, w, h, 300, 0.06); rect(g, 'rgba(0,0,0,.2)', 0, h - 12, w, 2); }));
  at('blinds', (w, h) => { rect(g, '#c9ccc9', 0, 0, w, h); for (let y = 0; y < h; y += 5) rect(g, 'rgba(0,0,0,.2)', 0, y, w, 1.5); });
  at('tactile', (w, h) => { rect(g, '#cfa52c', 0, 0, w, h); for (let i = 0; i < 4; i++) rect(g, '#e6c04a', 6 + i * 15, 5, 8, h - 10); });
}

/** 汚れの絵の置き場所（1024 点四方を、256 点ずつの 4×4 に分ける） */
export const GRIME = { drip0: 0, drip1: 1, drip2: 2, rust: 3, crack0: 4, crack1: 5, crack2: 6, patch: 7, manhole: 8, oil: 9, stain0: 10, stain1: 11, moss: 12, tyre: 13, drain: 14, gum: 15 } as const;

export function drawGrime(g: G, r: R) {
  const at = (i: number, fn: () => void) => { g.save(); g.translate((i % 4) * 256, (i >> 2) * 256); g.beginPath(); g.rect(0, 0, 256, 256); g.clip(); fn(); g.restore(); };
  /** 上から垂れる雨だれ。上のふちは濃く、下へ消える */
  const drip = (c: string, n: number, a: number) => {
    for (let i = 0; i < n; i++) {
      const [x, w, l] = [14 + r() * 228, 3 + r() * 16, 70 + r() * 180];
      const k = Math.min(1, x / 50, (256 - x) / 50) * a * (0.4 + r() * 0.6);
      const v = g.createLinearGradient(0, 0, 0, l);
      v.addColorStop(0, `rgba(${c},${k})`); v.addColorStop(0.35, `rgba(${c},${k * 0.55})`); v.addColorStop(1, `rgba(${c},0)`);
      g.fillStyle = v;
      g.fillRect(x, 0, w, l);
      g.fillRect(x + w * 0.25, 0, w * 0.5, l);
    }
  };
  const fork = (x: number, y: number, a: number, l: number, w: number) => {
    g.lineWidth = w; g.strokeStyle = 'rgba(16,16,17,.75)'; g.beginPath(); g.moveTo(x, y);
    for (let i = 0; i < l; i++) { a += (r() - 0.5) * 1.1; x += Math.cos(a) * 9; y += Math.sin(a) * 9; g.lineTo(x, y); if (r() < 0.13 && w > 1.4) { g.stroke(); fork(x, y, a + (r() < 0.5 ? 1 : -1), l * 0.4, w * 0.6); g.lineWidth = w; g.beginPath(); g.moveTo(x, y); } }
    g.stroke();
  };
  const smudge = (c: string, n: number, a: number, s: number) => { for (let i = 0; i < n; i++) { const [x, y] = [128 + (r() + r() - 1) * 84, 128 + (r() + r() - 1) * 84]; const q = s * (0.4 + r()); const v = g.createRadialGradient(x, y, 0, x, y, q); v.addColorStop(0, `rgba(${c},${a * r()})`); v.addColorStop(1, `rgba(${c},0)`); g.fillStyle = v; g.fillRect(x - q, y - q, q * 2, q * 2); } };
  at(0, () => drip('38,34,28', 26, 0.4));
  at(1, () => drip('30,29,27', 44, 0.28));
  at(2, () => drip('46,42,30', 14, 0.55));
  at(3, () => drip('104,52,20', 12, 0.5));
  at(4, () => { fork(4, 120, 0, 34, 3); fork(120, 128, 1.4, 16, 2); });
  at(5, () => { for (let i = 0; i < 7; i++) fork(40 + r() * 176, 40 + r() * 176, r() * 6, 12, 2.2); });
  at(6, () => { fork(128, 2, 1.57, 30, 2.6); });
  at(7, () => { rect(g, 'rgba(20,20,21,.34)', 5, 5, 246, 246); speckle(g, r, 5, 5, 246, 246, 900, 0.16); g.strokeStyle = 'rgba(8,8,9,.6)'; g.lineWidth = 5; g.strokeRect(5, 5, 246, 246); });
  at(8, () => { blob(g, 128, 128, 124, 124, '#3d3c3a'); blob(g, 128, 128, 112, 112, '#5f5d59'); for (let j = -5; j < 6; j++) for (let i = -5; i < 6; i++) if (i * i + j * j < 22) rect(g, (i + j) % 2 ? '#45443f' : '#74726c', 121 + i * 20, 121 + j * 20, 14, 14); blob(g, 128, 128, 22, 22, '#55534f'); });
  at(9, () => { smudge('10,10,11', 26, 0.42, 42); });
  at(10, () => { smudge('30,28,24', 40, 0.22, 70); });
  at(11, () => { smudge('225,222,212', 30, 0.2, 60); });
  at(12, () => { for (let i = 0; i < 300; i++) { const y = 256 - r() * r() * 130; blob(g, r() * 256, y, 3 + r() * 9, 2 + r() * 5, `rgba(${40 + r() * 20},${52 + r() * 24},26,${0.16 * (y / 256)})`); } });
  at(13, () => { for (const x of [36, 188]) for (let i = 0; i < 7; i++) { const v = g.createLinearGradient(0, 0, 0, 256); v.addColorStop(0, 'rgba(12,12,13,0)'); v.addColorStop(0.5, 'rgba(12,12,13,.3)'); v.addColorStop(1, 'rgba(12,12,13,0)'); g.fillStyle = v; g.fillRect(x + i * 5, 0, 3.4, 256); } });
  at(14, () => { rect(g, '#8a8984', 0, 0, 256, 256); rect(g, '#2a2b2b', 14, 14, 228, 228); for (let i = 0; i < 14; i++) rect(g, '#6c6f70', 18 + i * 16, 14, 8, 228); });
  at(15, () => { for (let i = 0; i < 46; i++) blob(g, 12 + r() * 232, 12 + r() * 232, 1.5 + r() * 3.5, 1.5 + r() * 3, `rgba(26,25,24,${0.2 + r() * 0.35})`); });
}

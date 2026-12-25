/** 押すと何かが起こる部品。クリックを消さないよう、ここでは止めない */
const CONTROL = 'button, a, input, select, label, summary';

/**
 * ダブルタップや、2本の指での画面の拡大を止める。ハンドルとペダルを同時に触るので、運転中に拡大されると戻せなくなる。
 * touch-action（style.css）だけでは止まらない端末があるため、タップの終わりでも止める。
 * driving：運転中。このときの部品は押した瞬間に働くので、小さい地図のほかは、指を離したあとの動作がいらない
 */
export function blockZoom(driving: () => boolean) {
  let last = 0;
  // 運転中に触れ始めた指。「中断」を押した指が、下から出てきた「つづける」まで押してしまわないよう、離すまで覚えておく
  const held = new Set<number>();
  // pointerdown は touchstart より先に届き、「中断」はそこで働く。だから、押された瞬間に運転中だったかを見ておく
  let drive = false;
  addEventListener('pointerdown', (e) => { if (e.pointerType === 'touch') drive = driving(); }, true);
  document.addEventListener('touchstart', (e) => {
    if (drive || driving()) for (const t of e.changedTouches) held.add(t.identifier);
    drive = false;
  }, { capture: true, passive: true });
  document.addEventListener('touchend', (e) => {
    const quick = e.timeStamp - last < 400;
    last = e.timeStamp;
    const on = e.target instanceof Element ? e.target : null;
    const drove = [...e.changedTouches].filter((t) => held.delete(t.identifier)).length > 0;
    if (e.cancelable && (drove ? !on?.closest('.mini') : quick && !on?.closest(CONTROL))) e.preventDefault();
  }, { passive: false });
  document.addEventListener('touchcancel', (e) => { for (const t of e.changedTouches) held.delete(t.identifier); });
  // Safari だけにある、2本の指で広げる動き。地図の拡大は、別に数えているので止まらない
  for (const n of ['gesturestart', 'gesturechange']) document.addEventListener(n, (e) => e.preventDefault(), { passive: false });
  document.addEventListener('dblclick', (e) => e.preventDefault());
}

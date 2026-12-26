import './style.css';
import { loadAssets } from './assets';
import { Sound } from './audio';
import { forgetSkins } from './car/shape';
import { Controls, type Action } from './input/controls';
import { blockZoom } from './input/zoom';
import type { Gear } from './physics/powertrain';
import { LESSONS, lessonAt } from './lessons';
import { Navigator } from './nav/navigator';
import { onRoad } from './nav/town';
import { AutoQuality, guessQuality } from './quality';
import { DriveLog, makeReview, Records } from './review';
import { Session, type Panel } from './session';
import { applySecret } from './secret';
import { DEFAULTS, escapeCrash, heavy, loadSettings, markTrial, risky, saveSettings } from './settings';
import { Chart } from './ui/chart';
import { h } from './ui/dom';
import { Hud, type Step } from './ui/hud';
import type { Change } from './ui/form';
import { MapScreen } from './ui/map';
import { Menu } from './ui/menu';
import { Pause } from './ui/pause';
import { Result } from './ui/result';
import { TouchPad } from './ui/touch';
import { Voice } from './voice';
import { Adviser, type StallPose } from './world/stall';

const canvas = document.querySelector<HTMLCanvasElement>('#view')!;
const ui = document.querySelector<HTMLElement>('#ui')!;
const coarse = matchMedia('(pointer: coarse)').matches;

function begin() {
  const s = loadSettings();
  const escaped = escapeCrash(s);
  const controls = new Controls(s);
  const sound = new Sound();
  const session = new Session(canvas);
  const guess = guessQuality(session.renderer.getContext());
  /** スマホは重さが場面で大きく変わるので、画質を選んだときも、解像度だけは加減する */
  const pick = () => (s.quality === 'auto' ? new AutoQuality(guess, 'all') : new AutoQuality(s.quality, coarse ? 'ratio' : 'none'));
  let quality = pick();

  let running = false; // 運転中
  let stage: 'start' | 'drive' | 'pause' | 'result' | 'map' = 'start';
  let guided = false; // 発進までの案内が終わった
  let log = new DriveLog();
  let aim: StallPose | null = null; // バックで入れようとしている枠
  const adviser = new Adviser();
  let parkedT = 0;
  let reviewed = false; // いま止めている枠のふりかえりを、もう見せた
  let shownAt: StallPose | null = null;
  const records = new Records();
  let looked = { left: false, right: false };
  let clock = 0;
  let still = 0;
  let nag = 0;
  let reverseBeep = 0;
  let touch = coarse;
  let mirrorsOn = s.sideMirrors;
  let limit: number | null = null;
  let hudT = 0;
  // 地図とナビ。地図のある場所でだけ使う
  const voice = new Voice();
  let nav: Navigator | null = null;
  let chart: Chart | null = null;
  let mapFrom: 'start' | 'drive' = 'drive';
  let road = '';
  let [city, town] = ['', ''];
  let miniT = 0;
  let roadT = 0;
  controls.device = coarse ? 'touch' : 'key';

  const hud = new Hud(controls, (id) => act(id as Action));
  const pad = new TouchPad(controls, () => session.vehicle);
  const menu = new Menu(s, { change, start, fullscreen, closeSettings, map: openMap, done: (p, spot) => !!records.get(p, spot) }, coarse);
  const paused = new Pause(s, { change, resume, restart, lessons, settings });
  const result = new Result({ again: restart, next: nextLesson, lessons, resume });
  const atlas = new MapScreen({
    close: closeMap,
    begin: (p) => { voice.wake(); nav!.begin(p); goal(); closeMap(); },
    stop: () => { nav!.stop(); voice.stop(); goal(); },
  });
  if (escaped) menu.notice(escaped);
  /** 向きを変えたときに、画面を一瞬暗くする */
  const dip = h('div', { class: 'dip' });
  const loading = h('div', { class: 'loading first', role: 'status' }, '読み込んでいます');
  ui.replaceChildren(dip, hud.root, pad.root, menu.root, paused.root, result.root, atlas.root, loading);
  document.body.dataset.off = '';

  // ---- 読み込み ----
  let queue = Promise.resolve();
  /** 重い処理の前に「読み込んでいます」を画面に出してから実行する */
  function busy(work: () => void | Promise<void>) {
    queue = queue.then(async () => {
      loading.hidden = false;
      await new Promise((r) => requestAnimationFrame(() => setTimeout(r, 0)));
      await work();
      layout();
      quality.pause();
      last = 0;
      loading.hidden = true;
      loading.classList.remove('first');
    });
    return queue;
  }

  /** 場所を作る。街のデータを読み込めなかったら、教習所に切り替える */
  async function world(keep = false) {
    if (risky(s)) markTrial('try');
    try {
      await session.loadWorld(s, keep);
      survey(keep);
    } catch (e) {
      await fallback(e);
    }
  }

  async function fallback(e: unknown) {
    const { place } = s;
    if (!heavy(place)) throw e;
    console.error(e);
    s.place = DEFAULTS.place;
    s.spawn = 0;
    saveSettings(s);
    await session.loadWorld(s);
    survey();
    cold();
    go('start');
    menu.notice(place === 'route' ? '関東の街のデータを取り寄せられませんでした。通信できる場所で、もう一度選んでください。' : 'この端末では銀座を読み込めませんでした。教習所に切り替えました。');
  }

  /** 場所を作ったら、地図とナビをその街のものにする。keep なら、目的地はそのまま */
  function survey(keep = false) {
    const { map, lanes } = session.world;
    const place = keep ? nav?.place : null;
    nav = map && lanes ? new Navigator(lanes, map) : null;
    chart = map ? new Chart(map) : null;
    hud.mini.chart = chart;
    session.carMap = chart && ((g, w, hh) => hud.mini.copy(g, w, hh, marks()));
    road = city = town = '';
    if (nav && place) {
      const { x, z, yaw } = session.here;
      nav.begin(nav.preview(place, x, z, yaw));
    }
    goal();
  }

  /** 目的地が変わったことを、画面に伝える */
  function goal() {
    menu.setGoal(!!nav, nav?.place?.name);
    hud.mini.show(!!nav, !s.miniMap);
    hud.setNav(null, touch);
  }

  const marks = () => ({ me: session.here, path: nav?.path, at: nav?.at, goal: nav?.place });

  function openMap() {
    if (!nav || !chart || (stage !== 'start' && stage !== 'drive')) return;
    mapFrom = stage;
    go('map');
    atlas.show(nav, chart, session.here, session.env.night > 0.5, mapFrom === 'drive');
  }

  function closeMap() {
    atlas.hide();
    go(mapFrom);
  }

  /** 道順にそって案内する */
  function guide(dt: number, quiet: boolean) {
    if (!nav) return;
    const { x, z, yaw } = session.here;
    const v = session.vehicle;
    for (const n of nav.update(dt, x, z, yaw, v.speed, controls.blinker)) {
      if (n.kind === 'arrive') {
        hud.say('目的地に着きました', 4);
        goal();
      } else if (n.kind === 'reroute') hud.say('新しい道順で案内します');
      if (n.voice && s.voice) {
        sound.guide();
        voice.say(n.voice);
      }
    }
    hud.setNav(quiet ? null : nav.now, touch);
    miniT -= dt;
    roadT -= dt;
    if (roadT <= 0) {
      roadT = 1;
      const at = session.world.place?.(x, z);
      road = (at?.road || onRoad(nav.map, x, z, 14, true)?.road.name) ?? session.world.name;
      if (at) town = at.city + at.town;
      if (at?.city && at.city !== city) {
        if (city) hud.say(`${at.city}に入りました`, 3, true);
        city = at.city;
      }
    }
    if (miniT <= 0) {
      miniT = 0.1;
      hud.mini.draw(marks(), v.kmh, nav.now, road, session.env.night > 0.5, town);
    }
  }

  /** 出発位置へ移る。走りながら読み込む場所では、そのまわりの街がそろうのを待ってから移る */
  function atSpawn(move: () => void) {
    if (!session.world.load) return move();
    void busy(async () => {
      try {
        await session.prepare(s);
        move();
      } catch (e) {
        await fallback(e);
      }
    });
  }

  function cold() {
    // 車を降りた状態に戻す
    guided = false;
    log = new DriveLog();
    aim = null;
    adviser.clear();
    nav?.reset();
    reviewed = false;
    looked = { left: false, right: false };
    controls.belt = s.ready;
    controls.blinker = 0;
    controls.hazard = false;
    controls.lights = s.ready && session.env.night > 0.3 ? 2 : 0;
    controls.wiper = s.ready && session.env.wet ? 2 : 0;
    const v = session.vehicle;
    v.input.parkingBrake = true;
    if (s.ready) v.power.startEngine();
    v.autoCenter = s.autoCenter;
    v.electronicAids = s.aids;
    sound.setCar(v.spec);
  }

  function change(kind: Change) {
    saveSettings(s);
    if (kind === 'place') {
      if (s.quality === 'auto') {
        quality = pick();
        session.setQuality(quality.level);
      }
      void busy(async () => { await world(); cold(); });
    }
    else if (kind === 'quality') {
      quality = pick();
      void busy(() => { session.setQuality(quality.level); return world(true); });
    } else if (kind === 'car') { session.loadCar(s); cold(); layout(); }
    else if (kind === 'spawn') atSpawn(() => { session.loadCar(s); cold(); layout(); });
    else if (kind === 'mood') session.loadMood(s);
    else if (kind === 'traffic') session.loadTraffic(s);
    else if (kind === 'mirror') session.applyMirrors(s);
    session.fov = s.fov;
    sound.setVolume(s.volume);
    voice.volume = s.volume;
    voice.on = s.voice;
    hud.mini.show(!!nav, !s.miniMap);
    session.vehicle.autoCenter = s.autoCenter;
    session.vehicle.electronicAids = s.aids;
    mirrorsOn = s.sideMirrors;
  }

  // ---- 画面の切り替え ----
  const lesson = () => lessonAt(s.place, s.spawn);

  /** 練習をえらぶ画面・運転・中断・ふりかえりのどれか1つを出す */
  function go(to: typeof stage) {
    const was = stage;
    stage = to;
    running = to === 'drive';
    controls.enabled = running;
    if (!running) {
      controls.releaseAll();
      voice.stop();
      pad.release();
    }
    sound.mute(!running);
    session.mode = to === 'start' || (to === 'map' && mapFrom === 'start') ? 'menu' : to === 'result' ? 'result' : view;
    if (running) delete document.body.dataset.off;
    else document.body.dataset.off = '';
    hud.toggleTools(false);
    if (to !== 'start' || was !== 'start') menu.show(to === 'start');
    paused.show(to === 'pause', lesson().name, realHere());
    if (to !== 'result') result.hide();
    layout();
    if (running) {
      canvas.tabIndex = -1;
      canvas.focus({ preventScroll: true });
    }
  }

  /** いまいる場所を、道から見た写真のページ */
  const realHere = () => {
    const { x, z, yaw } = session.here;
    return session.world.real?.(x, z, yaw) ?? null;
  };

  function start() {
    sound.start(s.volume);
    sound.setCar(session.vehicle.spec);
    cold();
    go('drive');
  }

  function resume() {
    if (stage === 'result') {
      log = new DriveLog();
      session.contacts = 0;
    }
    go('drive');
  }

  function pause() {
    if (!running) return;
    go('pause');
    saveSettings(s);
  }

  function restart() {
    atSpawn(() => {
      session.loadCar(s);
      start();
    });
  }

  /** いまの運転を終えて、練習をえらぶ画面へ */
  function lessons() {
    atSpawn(() => {
      session.loadCar(s);
      cold();
      go('start');
    });
  }

  function nextLesson() {
    s.spawn++;
    saveSettings(s);
    restart();
  }

  function settings() {
    paused.show(false);
    menu.settings();
    layout();
  }

  function closeSettings() {
    menu.show(false);
    paused.show(true, lesson().name, realHere());
    layout();
  }

  /** 枠に止め終えたときの、ふりかえり */
  function review(p: StallPose) {
    const l = lesson();
    const r = makeReview(log, p, session.contacts, records.get(s.place, l.spot), touch);
    records.set(s.place, l.spot, r.past);
    reviewed = true;
    shownAt = p;
    session.focus = { stall: p.stall, yaw: p.stall.yaw + (p.flip < 0 ? Math.PI : 0), span: 12 };
    const after = LESSONS[s.place][s.spawn + 1];
    result.show(l, after?.park ? after : null, r, p);
    go('result');
  }

  /** 運転を続けたまま、出発位置に戻る */
  const backToStart = () => atSpawn(respawn);
  function respawn() {
    session.respawn(s);
    const p = session.vehicle.power;
    p.selectGear('P');
    session.vehicle.input.parkingBrake = true;
    controls.blinker = 0;
    log = new DriveLog();
    aim = null;
    adviser.clear();
    nav?.reset();
    reviewed = false;
    hud.say('出発位置に戻りました');
  }

  function fullscreen() {
    const d = document;
    const go = d.fullscreenElement ? d.exitFullscreen() : d.documentElement.requestFullscreen?.();
    Promise.resolve(go).then(() => (screen.orientation as unknown as { lock?: (o: string) => Promise<void> }).lock?.('landscape')).catch(() => {});
  }

  // ---- 操作 ----
  let view: 'cockpit' | 'chase' | 'top' = 'cockpit';
  function act(a: Action) {
    if (a === 'menu') {
      if (stage === 'map') closeMap();
      else if (running) pause();
      else if (menu.back()) return;
      else if (stage === 'pause' || stage === 'result') resume();
      return;
    }
    if (!running) return;
    const v = session.vehicle;
    const p = v.power;
    switch (a) {
      case 'belt':
        controls.belt = !controls.belt;
        sound.latch();
        break;
      case 'engine':
        if (p.engine === 'off') {
          if (p.gear !== 'P' && p.gear !== 'N') hud.say('シフトをPにしてから始動してください');
          else if (v.input.brake < 0.08) hud.say('ブレーキを踏みながら始動してください');
          else p.startEngine();
        } else if (Math.abs(v.kmh) > 1) hud.say('止まってからエンジンを切ってください');
        else if (p.gear !== 'P') hud.say('シフトをPに入れてからエンジンを切ってください');
        else p.stopEngine();
        sound.click();
        break;
      case 'parking':
        v.input.parkingBrake = !v.input.parkingBrake;
        sound.ratchet();
        break;
      case 'light': controls.lights = (controls.lights + 1) % 4; sound.click(); break;
      case 'high':
        controls.lights = controls.lights === 3 ? 2 : 3;
        sound.click();
        break;
      case 'wiper':
        controls.wiper = (controls.wiper + 1) % 4;
        if (p.engine === 'off') hud.say('ワイパーはエンジンをかけると動きます');
        sound.click();
        break;
      case 'hazard': controls.hazard = !controls.hazard; sound.click(); break;
      case 'blinkL': controls.setBlinker(-1); sound.click(); break;
      case 'blinkR': controls.setBlinker(1); sound.click(); break;
      case 'view':
        view = view === 'cockpit' ? 'chase' : view === 'chase' ? 'top' : 'cockpit';
        session.mode = view;
        hud.say({ cockpit: '運転席からの視点', chase: '車のうしろからの視点', top: '真上からの視点' }[view], 1.4);
        layout();
        break;
      case 'mirrors':
        mirrorsOn = s.sideMirrors = !mirrorsOn;
        saveSettings(s);
        layout();
        break;
      case 'reset': backToStart(); break;
      case 'tools': hud.toggleTools(); break;
      case 'map': openMap(); break;
      default: {
        const why = v.tryShift(a as Gear);
        if (why) {
          hud.say(why);
          sound.warn();
        } else {
          sound.click();
          layout();
        }
      }
    }
  }
  controls.onAction = act;

  // 景色をドラッグして見回す
  let drag: { id: number; x: number; y: number } | null = null;
  canvas.addEventListener('pointerdown', (e) => {
    if (!running) return;
    e.preventDefault();
    hud.toggleTools(false);
    canvas.setPointerCapture(e.pointerId);
    drag = { id: e.pointerId, x: e.clientX, y: e.clientY };
  });
  canvas.addEventListener('pointermove', (e) => {
    if (drag?.id !== e.pointerId) return;
    const k = 2.4 / Math.min(innerWidth, 900);
    session.freeYaw = Math.max(-2.7, Math.min(2.7, session.freeYaw + (e.clientX - drag.x) * k * 1.6));
    session.freePitch = Math.max(-0.7, Math.min(0.5, session.freePitch + (e.clientY - drag.y) * k));
    drag.x = e.clientX;
    drag.y = e.clientY;
  });
  const drop = (e: PointerEvent) => { if (drag?.id === e.pointerId) drag = null; };
  canvas.addEventListener('pointerup', drop);
  canvas.addEventListener('pointercancel', drop);
  blockZoom(() => running);
  ui.addEventListener('contextmenu', (e) => e.preventDefault());
  canvas.addEventListener('contextmenu', (e) => e.preventDefault());
  addEventListener('pointerdown', (e) => { if (e.pointerType === 'touch') controls.device = 'touch'; }, true);
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) pause();
    if (risky(s)) markTrial(document.hidden ? 'ok' : 'try');
  });
  addEventListener('pagehide', () => { if (risky(s)) markTrial('ok'); });
  // 写真は GPU へ送ったあと手放しているので、描画の仕組みが作り直されたら場所ごと読み直す
  canvas.addEventListener('webglcontextrestored', () => void busy(() => { forgetSkins(); return world(true); }));

  session.onImpact = (label, speed) => {
    sound.bump(speed);
    hud.say(`${label}に接触しました（時速${Math.max(1, Math.round(speed * 3.6))} km）`, 3.2);
  };
  session.onBlink = (on) => sound.tick(on);
  session.onTurnBack = () => {
    dip.animate([{ opacity: 1 }, { opacity: 1, offset: 0.25 }, { opacity: 0 }], 900);
    hud.say('この先の街は、まだありません。向きを変えました', 4);
  };

  // ---- 画面の配置 ----
  const probe = h('div', { style: 'position:fixed;visibility:hidden;padding:env(safe-area-inset-top,0px) env(safe-area-inset-right,0px) 0 env(safe-area-inset-left,0px)' });
  document.body.append(probe);
  function layout() {
    const W = Math.max(1, canvas.clientWidth);
    const H = Math.max(1, canvas.clientHeight);
    touch = controls.device === 'touch';
    document.body.dataset.device = controls.device;
    session.resize(W, H, quality.ratio);
    session.eased = quality.eased;
    const tall = H > W;
    session.menuShift = clear(W, H);
    if (stage === 'result' && session.focus) {
      // 枠と車が、隠れていない高さの中におさまるようにする
      const top = result.side.getBoundingClientRect().top;
      session.focus.span = Math.max(session.focus.stall.length, session.vehicle.spec.length) * Math.max(2.3, (1.8 * H) / (top || H));
    }
    session.raise = touch ? (tall ? 0.13 : 0.07) : 0;
    const cs = getComputedStyle(probe);
    const [st, sr, sl] = [cs.paddingTop, cs.paddingRight, cs.paddingLeft].map(parseFloat);
    const panels: Panel[] = [];
    let bottom = 0;
    const live = running || stage === 'pause';
    if (live && view === 'cockpit' && mirrorsOn) {
      const truck = session.vehicle.spec.body.style === 'truck';
      const m = touch ? 8 : 12;
      let w = touch ? (tall ? W * 0.31 : Math.min(170, W * 0.19, H * 0.36)) : Math.max(150, Math.min(290, W * 0.19));
      let hh = (w * 172) / 256;
      if (truck) {
        hh = Math.min(H * 0.36, w * 1.25);
        w = (hh * 130) / 256;
      }
      panels.push({ key: 'left', x: m + sl, y: m + st, w, h: hh }, { key: 'right', x: W - m - sr - w, y: m + st, w, h: hh });
      bottom = m + hh;
    }
    let bk = 0;
    if (live && session.vehicle.power.gear === 'R' && session.vehicle.power.engine !== 'off' && (touch || view !== 'cockpit' || W < 1000 || H < 600)) {
      const w = touch ? (tall ? W * 0.62 : Math.min(260, W * 0.31, H * 0.6)) : Math.min(380, W * 0.3);
      const hh = (w * 187) / 320;
      const y = st + (touch ? (tall ? Math.max(bottom + 10, 104) : 60) : 12);
      panels.push({ key: 'back', x: (W - w) / 2, y, w, h: hh });
      bk = y + hh + 8 - st;
    }
    session.panels = panels;
    session.fitMirrors();
    hud.place(panels);
    const css = document.body.style;
    css.setProperty('--mh', `${bottom}px`);
    css.setProperty('--mw', `${panels[0]?.key === 'left' ? panels[0].x - sl + panels[0].w : 0}px`);
    css.setProperty('--bk', `${bk + st}px`);
    hud.root.querySelector<HTMLElement>('.top')!.style.top = bk ? `${bk + st}px` : '';
  }
  /** 画面の部品に隠れない所の中心へ、景色を寄せる量（画面に対する割合） */
  function clear(W: number, H: number): [number, number] {
    const side = stage === 'result' ? result.side : menu.side;
    if (stage === 'drive' || stage === 'pause') return [0, 0];
    const b = side.getBoundingClientRect();
    if (!b.width) return [0, 0];
    if (b.width > W * 0.9) {
      const top = stage === 'start' ? menu.board.getBoundingClientRect().bottom : 0;
      return [0, 0.5 - (top + b.top) / 2 / H];
    }
    return [0.5 - (b.left > W / 2 ? b.left / 2 : (b.right + W) / 2) / W, 0];
  }
  new ResizeObserver(layout).observe(canvas);

  // ---- 発進までの案内 ----
  function nextStep(): Step | null {
    const v = session.vehicle;
    const p = v.power;
    if (!s.guide || guided) return null;
    const ev = p.isEv;
    const k = Math.abs(v.kmh);
    const foot = controls.brake > 0.08 ? 'ブレーキは踏んだままです。' : '先にブレーキを踏みます。';
    const tap = touch && controls.brake > 0.08 ? 'ここを押しても動かせます。' : '';
    const steps: [boolean, string, string, string, Step['tool']?][] = [
      [controls.belt, 'シートベルトを締める', touch ? 'ここを押すと締まります。' : 'エンジンをかける前に締めておきます。', 'B', 'belt'],
      [p.engine === 'on' || controls.brake > 0.08, 'ブレーキを踏む', touch ? '右下の広いペダルを、押したままにします。' : '踏んでいないと、始動できません。', 'S', 'brake'],
      [p.engine === 'on', `${ev ? 'システム' : 'エンジン'}を始動する`, `${foot}${tap}`, 'I', 'engine'],
    ];
    if (session.env.night > 0.3) steps.push([controls.lights >= 2, 'ヘッドライトをローにする', `自分が見えるだけでなく、相手からも見えるようになります。`, 'L', 'light']);
    if (session.env.wet) steps.push([controls.wiper > 0, 'ワイパーを動かす', '前が見えるようにしてから出発します。', 'O', 'wiper']);
    steps.push(
      [p.gear === 'D' || p.gear === 'R', 'シフトを D に入れる', `${foot}${tap}`, '4', 'D'],
      [!v.input.parkingBrake, 'パーキングブレーキを解除する', `${foot}${tap}`, 'Space', 'parking'],
      [k > 4 || (looked.left && looked.right), '左右を確かめる', touch ? '左右のミラーを押すと、そちらを見ます。' : 'ミラーに映らない場所があるので、首を動かして見ます。', 'Z C', 'look'],
      [k > 4 || controls.blinker !== 0, '出る方向へウインカーを出す', 'これから動くことを、まわりの車に知らせます。', 'Q E', 'blink'],
      [k > 4, 'ゆっくり発進する', touch ? 'ブレーキを離して、アクセルを軽く踏みます。' : 'ブレーキを離すと、車がゆっくり動きだします。', 'W'],
    );
    const i = steps.findIndex((x) => !x[0]);
    if (i < 0) {
      guided = true;
      return null;
    }
    return { text: steps[i][1], why: steps[i][2], key: steps[i][3], tool: steps[i][4], n: i + 1, of: steps.length };
  }

  /** バックで枠に入れるときの助言 */
  function parkStep(): Step | null {
    if (!aim || !s.guide) return null;
    const say = (text: string, why = ''): Step => ({ text, why: touch ? '' : why, key: '', n: 0, of: 0 });
    // 縦列駐車は、前の車との間も見ながら決めるので、確かめる場所だけを伝える
    if (aim.stall.kind === 'parallel') {
      if (aim.inside && Math.abs(aim.tilt) < 6) return say('枠に入りました', '止まって、シフトを P に入れます。');
      return say('右前の角を見ながら下がる', '車の前が大きく外へふくらみます。');
    }
    const advice = adviser.now;
    if (!advice) return null;
    if (advice.state === 'done') return say(touch ? '止まって P に入れる' : 'ブレーキを踏んで止まる', '枠に入りました。止まったら、シフトを P に入れます。');
    if (advice.state === 'retry') return say('一度前に出て、やり直す', 'このまま下がると、枠からはみ出します。');
    if (!advice.turn) return Math.abs(session.vehicle.steerAngle) > 0.6 ? say('ハンドルを中央に戻す', '戻しながら、ゆっくり下がります。') : say('まっすぐ下がる', '左右のミラーで、となりとの間を見ます。');
    const dir = advice.turn > 0 ? '左' : '右';
    return say(`ハンドルを${dir}${advice.full ? 'いっぱいに' : 'へ半回転'}回す`, '回したら、そのままゆっくり下がります。');
  }

  /** うっかりを知らせる */
  function watch(dt: number) {
    const v = session.vehicle;
    const p = v.power;
    nag -= dt;
    const k = Math.abs(v.kmh);
    if (nag <= 0) {
      const push = controls.throttle > 0.12;
      let msg = '';
      if (push && p.engine === 'off') msg = 'エンジンがかかっていません';
      else if (push && v.input.parkingBrake && (p.gear === 'D' || p.gear === 'R')) msg = 'パーキングブレーキがかかったままです';
      else if (push && p.engine === 'on' && p.gear === 'P') msg = 'シフトがPに入っています';
      else if (push && p.engine === 'on' && p.gear === 'N') msg = 'シフトがNに入っています';
      else if (k > 8 && !controls.belt) msg = 'シートベルトを締めてください';
      else if (k > 8 && session.env.night > 0.6 && controls.lights < 2) msg = 'ヘッドライトがついていません';
      if (msg && !(nextStep() && !k && p.engine === 'off')) {
        hud.say(msg, 2.2);
        sound.chime();
        nag = 3.5;
      }
    }
    if (p.gear === 'R' && p.engine === 'on') {
      reverseBeep -= dt;
      if (reverseBeep <= 0) {
        sound.reverse();
        reverseBeep = 0.85;
      }
    } else reverseBeep = 0;
  }

  // ---- 毎コマの処理 ----
  let last = 0;
  /** 何も描かずに、画面が書きかわる間隔を測っているところ */
  let beat: number[] | null = null;
  const began = { day: 10 * 60 + 8, evening: 17 * 60 + 32, night: 20 * 60 + 45 };
  let stepT = 0;
  function frame(now: number) {
    requestAnimationFrame(frame);
    if (!session.world || !loading.hidden) return;
    // 大きい地図を見ているあいだは、景色が隠れているので描かない
    if (stage === 'map') {
      last = 0;
      return;
    }
    if (last && !beat && quality.hold(now - last)) return;
    const raw = last ? (now - last) / 1000 : 1 / 60;
    last = now;
    if (beat) {
      beat.push(raw * 1000);
      if (beat.length < 9) return;
      quality.setBeat(beat.sort((a, b) => a - b)[2]);
      beat = null;
      layout();
    }
    const change = quality.sample(raw, running);
    if (change === 'probe') beat = [];
    else if (change === 'ratio') layout();
    else if (change === 'level') {
      session.setQuality(quality.level);
      void busy(() => world(true));
      return;
    }
    tick(Math.min(raw, 0.06));
    session.render();
  }

  function tick(dt: number) {
    const v = session.vehicle;
    if (running) {
      clock += dt;
      controls.update(dt, v);
      const look = controls.look;
      const free = session.freeYaw;
      const seen = look !== 'none' ? look : Math.abs(free) > 2 ? 'back' : free > 0.8 ? 'left' : free < -0.8 ? 'right' : 'none';
      if (seen === 'left' || seen === 'right') looked[seen] = true;
      log.update(dt, v.speed, v.power.gear === 'R', seen);
    }
    if (!drag) {
      const k = Math.exp(-dt * 7);
      session.freeYaw *= k;
      session.freePitch *= k;
    }
    const m = Math.floor(began[s.time] + clock / 60);
    session.update(dt, running, {
      lights: controls.lights, blinker: controls.blinker, hazard: controls.hazard, wiper: controls.wiper, belt: controls.belt, look: running ? controls.look : 'none',
    }, `${Math.floor(m / 60) % 24}:${String(m % 60).padStart(2, '0')}`);
    if (stage === 'result' && shownAt) result.place(shownAt, v.spec.length, (x, z) => session.project(x, z));
    if (!running) return;
    if (session.waiting) hud.say('この先の街を読み込んでいます', 0.5, true);
    sound.update(v, { horn: controls.honking, rain: session.env.wet, inside: view === 'cockpit' });
    if ((controls.device === 'touch') !== touch) layout();
    watch(dt);
    pad.update(v.steerAngle);
    hudT -= dt;
    stepT += dt;
    if (hudT <= 0) {
      hudT = 0.05;
      limit = session.limit();
      hud.update(stepT, session, limit);
      aim = v.power.gear === 'R' && v.power.engine !== 'off' ? session.aimStall() : null;
      if (aim) adviser.update(stepT, aim, v.spec, v.steerAngle, v.limits.ratio, v.limits.maxWheelAngle);
      else adviser.clear();
      if (aim && log.moved > 1) guided = true;
      const step = nextStep() ?? parkStep();
      hud.setStep(step, touch, looked);
      guide(stepT, !!step);
      hud.setPark(aim, session);
      still = Math.abs(v.kmh) < 0.3 ? still + stepT : 0;
      const parked = still > 0.6 && (v.power.gear === 'P' || v.power.gear === 'R' || v.input.parkingBrake || controls.brake > 0.1);
      const at = parked && log.moved > 2 ? session.measureStall() : null;
      hud.setStall(aim ? null : at, !!lesson().park && !reviewed);
      if (!still) reviewed = false;
      parkedT = at?.inside && v.power.gear === 'P' ? parkedT + stepT : 0;
      stepT = 0;
      if (at && parkedT > 0.7 && lesson().park && !reviewed) review(at);
    }
  }

  if (import.meta.env.DEV) Object.assign(window, { sim: { sound, session, controls, s, hud, act, start, pause, restart, change, quality: () => quality, tick, layout, get nav() { return nav; }, atlas, get running() { return running; } } });

  session.setQuality(quality.level);
  session.fov = s.fov;
  voice.volume = s.volume;
  voice.on = s.voice;
  void busy(async () => {
    if (!session.world) await world();
    cold();
  }).then(() => requestAnimationFrame(frame));
}

try {
  await applySecret();
  await loadAssets();
  begin();
} catch (e) {
  console.error(e);
  ui.replaceChildren(h('div', { class: 'fail' }, h('p', {}, 'この端末では3D表示を始められませんでした。'), h('p', {}, 'ブラウザを新しくするか、別のブラウザで開いてください。')));
}

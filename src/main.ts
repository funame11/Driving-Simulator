import './style.css';
import { loadAssets } from './assets';
import { Sound } from './audio';
import { Controls, type Action } from './input/controls';
import type { Gear } from './physics/powertrain';
import { AutoQuality, guessQuality } from './quality';
import { Session, type Panel } from './session';
import { loadSettings, saveSettings } from './settings';
import { h } from './ui/dom';
import { Hud, type Step } from './ui/hud';
import { Menu, type Change } from './ui/menu';
import { TouchPad } from './ui/touch';

const canvas = document.querySelector<HTMLCanvasElement>('#view')!;
const ui = document.querySelector<HTMLElement>('#ui')!;
const coarse = matchMedia('(pointer: coarse)').matches;

function begin() {
  const s = loadSettings();
  const controls = new Controls(s);
  const sound = new Sound();
  const session = new Session(canvas);
  const guess = guessQuality(session.renderer.getContext());
  let quality = new AutoQuality(s.quality === 'auto' ? guess : s.quality, s.quality === 'auto');

  let running = false; // 運転中
  let started = false; // 一度でも運転をはじめた
  let guided = false; // 発進までの案内が終わった
  let looked = { left: false, right: false };
  let clock = 0;
  let still = 0;
  let nag = 0;
  let reverseBeep = 0;
  let touch = coarse;
  let mirrorsOn = s.sideMirrors;
  let limit: number | null = null;
  let hudT = 0;
  controls.device = coarse ? 'touch' : 'key';

  const hud = new Hud(controls, (id) => act(id as Action));
  const pad = new TouchPad(controls, () => session.vehicle);
  const menu = new Menu(s, { change, start, restart, fullscreen }, coarse);
  const loading = h('div', { class: 'loading first', role: 'status' }, '読み込んでいます');
  ui.append(hud.root, pad.root, menu.root, loading);
  document.body.dataset.off = '';

  // ---- 読み込み ----
  let queue = Promise.resolve();
  /** 重い処理の前に「読み込んでいます」を画面に出してから実行する */
  function busy(work: () => void) {
    queue = queue.then(async () => {
      loading.hidden = false;
      await new Promise((r) => requestAnimationFrame(() => setTimeout(r, 0)));
      work();
      layout();
      quality.pause();
      last = 0;
      loading.hidden = true;
      loading.classList.remove('first');
    });
    return queue;
  }

  function cold() {
    // 車を降りた状態に戻す
    started = false;
    guided = false;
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
    menu.setSpawns(session.world.spawns);
    menu.show(!running, false);
  }

  function change(kind: Change) {
    saveSettings(s);
    if (kind === 'place') void busy(() => { session.loadWorld(s); cold(); });
    else if (kind === 'quality') {
      quality = new AutoQuality(s.quality === 'auto' ? guess : s.quality, s.quality === 'auto');
      void busy(() => { session.setQuality(quality.level); session.loadWorld(s, true); });
    } else if (kind === 'car') { session.loadCar(s); cold(); layout(); }
    else if (kind === 'spawn') { session.loadCar(s); cold(); }
    else if (kind === 'mood') session.loadMood(s);
    else if (kind === 'traffic') session.loadTraffic(s);
    else if (kind === 'mirror') session.applyMirrors(s);
    session.fov = s.fov;
    sound.setVolume(s.volume);
    session.vehicle.autoCenter = s.autoCenter;
    session.vehicle.electronicAids = s.aids;
    mirrorsOn = s.sideMirrors;
  }

  // ---- 運転の開始と中断 ----
  function start() {
    sound.start(s.volume);
    sound.setCar(session.vehicle.spec);
    sound.mute(false);
    if (!started) cold();
    started = running = true;
    session.mode = view;
    controls.enabled = true;
    delete document.body.dataset.off;
    menu.show(false, false);
    layout();
    canvas.tabIndex = -1;
    canvas.focus({ preventScroll: true });
  }

  function pause() {
    if (!running) return;
    running = false;
    controls.enabled = false;
    controls.releaseAll();
    pad.release();
    sound.mute(true);
    session.mode = 'menu';
    document.body.dataset.off = '';
    menu.show(true, true);
    layout();
    saveSettings(s);
  }

  function restart() {
    session.loadCar(s);
    cold();
    start();
  }

  /** 運転を続けたまま、出発位置に戻る */
  function backToStart() {
    session.respawn(s);
    const p = session.vehicle.power;
    p.selectGear('P');
    session.vehicle.input.parkingBrake = true;
    controls.blinker = 0;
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
      if (running) pause();
      else if (started) start();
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
  ui.addEventListener('contextmenu', (e) => e.preventDefault());
  canvas.addEventListener('contextmenu', (e) => e.preventDefault());
  addEventListener('pointerdown', (e) => { if (e.pointerType === 'touch') controls.device = 'touch'; }, true);
  document.addEventListener('visibilitychange', () => { if (document.hidden) pause(); });

  session.onImpact = (label, speed) => {
    sound.bump(speed);
    hud.say(`${label}に接触しました（時速${Math.max(1, Math.round(speed * 3.6))} km）`, 3.2);
  };
  session.onBlink = (on) => sound.tick(on);

  // ---- 画面の配置 ----
  const probe = h('div', { style: 'position:fixed;visibility:hidden;padding:env(safe-area-inset-top,0px) env(safe-area-inset-right,0px) 0 env(safe-area-inset-left,0px)' });
  document.body.append(probe);
  function layout() {
    const W = Math.max(1, canvas.clientWidth);
    const H = Math.max(1, canvas.clientHeight);
    touch = controls.device === 'touch';
    document.body.dataset.device = controls.device;
    session.resize(W, H, quality.ratio);
    const tall = H > W;
    const wide = matchMedia('(max-width: 560px) and (orientation: portrait)').matches;
    session.menuShift = wide ? [0, 0.33] : [-Math.min(0.32, 240 / W), 0];
    session.raise = touch ? (tall ? 0.13 : 0.07) : 0;
    const cs = getComputedStyle(probe);
    const [st, sr, sl] = [cs.paddingTop, cs.paddingRight, cs.paddingLeft].map(parseFloat);
    const panels: Panel[] = [];
    let bottom = 0;
    if (running && view === 'cockpit' && mirrorsOn) {
      const truck = session.vehicle.spec.body.style === 'truck';
      const m = touch ? 8 : 12;
      let w = touch ? (tall ? W * 0.31 : Math.min(170, W * 0.19)) : Math.max(150, Math.min(290, W * 0.19));
      let hh = (w * 172) / 256;
      if (truck) {
        hh = Math.min(H * 0.36, w * 1.25);
        w = (hh * 130) / 256;
      }
      panels.push({ key: 'left', x: m + sl, y: m + st, w, h: hh }, { key: 'right', x: W - m - sr - w, y: m + st, w, h: hh });
      bottom = m + hh;
    }
    let bk = 0;
    if (running && session.vehicle.power.gear === 'R' && session.vehicle.power.engine !== 'off' && (touch || view !== 'cockpit' || W < 1000 || H < 600)) {
      const w = touch ? (tall ? W * 0.62 : Math.min(260, W * 0.31)) : Math.min(380, W * 0.3);
      const hh = (w * 187) / 320;
      const y = st + (touch ? (tall ? Math.max(bottom + 66, 74) : 60) : 12);
      panels.push({ key: 'back', x: (W - w) / 2, y, w, h: hh });
      // 横向きのスマホでは下に余白がないので、案内は映像の上端（空の部分）に重ねる
      bk = touch && !tall ? y + 4 - st : y + hh + 8 - st;
    }
    session.panels = panels;
    hud.place(panels);
    document.body.style.setProperty('--mh', `${bottom}px`);
    hud.root.querySelector<HTMLElement>('.top')!.style.top = bk ? `${bk + st}px` : '';
  }
  new ResizeObserver(layout).observe(canvas);

  // ---- 発進までの案内 ----
  function nextStep(): Step | null {
    const v = session.vehicle;
    const p = v.power;
    if (!s.guide || guided) return null;
    const ev = p.isEv;
    const k = Math.abs(v.kmh);
    const steps: [boolean, string, string, Step['tool']?][] = [
      [controls.belt, 'シートベルトを締める', 'B', 'belt'],
      [p.engine === 'on' || controls.brake > 0.08, 'ブレーキを踏む', 'S', 'brake'],
      [p.engine === 'on', `ブレーキを踏んだまま、${ev ? 'システム' : 'エンジン'}を始動する`, 'I', 'engine'],
    ];
    if (session.env.night > 0.3) steps.push([controls.lights >= 2, 'ヘッドライトをローにする', 'L', 'light']);
    if (session.env.wet) steps.push([controls.wiper > 0, 'ワイパーを動かす', 'O', 'wiper']);
    steps.push(
      [p.gear === 'D' || p.gear === 'R', 'ブレーキを踏んだまま、シフトをDに入れる', '4', 'D'],
      [!v.input.parkingBrake, 'パーキングブレーキを解除する', 'Space', 'parking'],
      [k > 4 || (looked.left && looked.right), '左右と後方を確認する', 'Z C', 'look'],
      [k > 4 || controls.blinker !== 0, '出る方向へウインカーを出す', 'Q E', 'blinkR'],
      [k > 4, 'ブレーキをゆるめて、ゆっくり発進する', 'W'],
    );
    const i = steps.findIndex((x) => !x[0]);
    if (i < 0) {
      guided = true;
      return null;
    }
    return { text: steps[i][1], key: steps[i][2], tool: steps[i][3], n: i + 1, of: steps.length };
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
  const began = { day: 10 * 60 + 8, evening: 17 * 60 + 32, night: 20 * 60 + 45 };
  let stepT = 0;
  function frame(now: number) {
    requestAnimationFrame(frame);
    if (!session.world || !loading.hidden) return;
    const raw = last ? (now - last) / 1000 : 1 / 60;
    last = now;
    const change = quality.sample(raw);
    if (change === 'ratio') layout();
    else if (change === 'level') {
      session.setQuality(quality.level);
      void busy(() => session.loadWorld(s, true));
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
      if (look === 'left' || session.freeYaw > 0.8) looked.left = true;
      if (look === 'right' || session.freeYaw < -0.8) looked.right = true;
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
    if (!running) return;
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
      hud.setStep(nextStep(), touch);
      still = Math.abs(v.kmh) < 0.3 ? still + stepT : 0;
      const parked = still > 0.6 && (v.power.gear === 'P' || v.power.gear === 'R' || v.input.parkingBrake || controls.brake > 0.1);
      hud.setStall(parked && guided ? session.measureStall() : null);
      stepT = 0;
    }
  }

  if (import.meta.env.DEV) Object.assign(window, { sim: { sound, session, controls, s, hud, act, start, pause, restart, change, quality: () => quality, tick, layout, get running() { return running; } } });

  session.setQuality(quality.level);
  session.fov = s.fov;
  void busy(() => {
    if (!session.world) session.loadWorld(s);
    cold();
  }).then(() => requestAnimationFrame(frame));
}

try {
  await loadAssets();
  begin();
} catch (e) {
  console.error(e);
  ui.replaceChildren(h('div', { class: 'fail' }, h('p', {}, 'この端末では3D表示を始められませんでした。'), h('p', {}, 'ブラウザを新しくするか、別のブラウザで開いてください。')));
}

import type { CarSpec } from './physics/specs';
import type { Vehicle } from './physics/vehicle';

/** 音はすべてその場で合成する */
export class Sound {
  private ctx: AudioContext | null = null;
  private master!: GainNode;
  private noise!: AudioBuffer;
  private osc: OscillatorNode[] = [];
  private gains: GainNode[] = [];
  private engineOut!: GainNode;
  private engineLp!: BiquadFilterNode;
  private channel: Record<string, { gain: GainNode; filter: BiquadFilterNode }> = {};
  private hornGain!: GainNode;
  private volume = 0.7;
  private ev = false;
  private cyl = 4;

  /** 画面を触った・キーを押したときに呼ぶ（それまで音は出せない） */
  start(volume: number) {
    this.volume = volume;
    if (this.ctx) {
      void this.ctx.resume().catch(() => {});
      return;
    }
    try {
      this.ctx = new AudioContext();
    } catch {
      return;
    }
    const c = this.ctx;
    this.master = c.createGain();
    this.master.gain.value = volume;
    const comp = c.createDynamicsCompressor();
    this.master.connect(comp).connect(c.destination);

    this.noise = c.createBuffer(1, c.sampleRate * 2, c.sampleRate);
    const d = this.noise.getChannelData(0);
    for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;

    // エンジン：点火の周期とその倍音
    this.engineOut = c.createGain();
    this.engineOut.gain.value = 0;
    this.engineLp = c.createBiquadFilter();
    this.engineLp.type = 'lowpass';
    this.engineLp.frequency.value = 400;
    this.engineLp.Q.value = 0.8;
    this.engineLp.connect(this.engineOut).connect(this.master);
    for (const type of ['sawtooth', 'square', 'triangle', 'sine'] as OscillatorType[]) {
      const o = c.createOscillator();
      const g = c.createGain();
      o.type = type;
      g.gain.value = 0;
      o.connect(g).connect(this.engineLp);
      o.start();
      this.osc.push(o);
      this.gains.push(g);
    }
    const loop = (name: string, type: BiquadFilterType, freq: number, q: number) => {
      const s = c.createBufferSource();
      s.buffer = this.noise;
      s.loop = true;
      const f = c.createBiquadFilter();
      f.type = type;
      f.frequency.value = freq;
      f.Q.value = q;
      const g = c.createGain();
      g.gain.value = 0;
      s.connect(f).connect(g).connect(this.master);
      s.start(0, Math.random());
      this.channel[name] = { gain: g, filter: f };
    };
    loop('road', 'lowpass', 260, 0.5);
    loop('wind', 'bandpass', 700, 0.4);
    loop('skid', 'bandpass', 1050, 5);
    loop('rain', 'highpass', 2600, 0.3);
    loop('intake', 'bandpass', 420, 1.2);
    loop('dirt', 'lowpass', 130, 1.4);
    this.hornGain = c.createGain();
    this.hornGain.gain.value = 0;
    const hf = c.createBiquadFilter();
    hf.type = 'lowpass';
    hf.frequency.value = 2200;
    hf.connect(this.hornGain).connect(this.master);
    for (const f of [415, 523]) {
      const o = c.createOscillator();
      o.type = 'sawtooth';
      o.frequency.value = f;
      o.connect(hf);
      o.start();
    }
  }

  setCar(spec: CarSpec) {
    this.ev = spec.engine.kind === 'ev';
    this.cyl = spec.engine.cylinders || 4;
  }

  setVolume(v: number) {
    this.volume = v;
    if (this.ctx) this.master.gain.setTargetAtTime(v, this.ctx.currentTime, 0.05);
  }

  mute(on: boolean) {
    if (this.ctx) this.master.gain.setTargetAtTime(on ? 0 : this.volume, this.ctx.currentTime, 0.08);
  }

  update(v: Vehicle, o: { horn: boolean; rain: boolean; inside: boolean }) {
    const c = this.ctx;
    if (!c) return;
    const t = c.currentTime;
    const set = (p: AudioParam, x: number, k = 0.04) => p.setTargetAtTime(x, t, k);
    const p = v.power;
    const speed = Math.abs(v.speed);
    const muffle = o.inside ? 1 : 1.6;
    if (this.ev) {
      // モーター：回転に比例した高い音。低速では接近を知らせる音
      const f = Math.max(40, p.rpm / 60) * 8;
      set(this.osc[3].frequency, Math.min(f, 4200));
      set(this.osc[2].frequency, Math.min(f * 0.5, 2400));
      set(this.gains[0].gain, 0);
      set(this.gains[1].gain, 0);
      set(this.gains[2].gain, 0.05 * p.load);
      set(this.gains[3].gain, 0.03 + 0.05 * p.load);
      set(this.engineLp.frequency, 5000);
      set(this.engineOut.gain, p.engine === 'on' && speed > 0.3 ? 0.22 * Math.min(1, speed / 6) * muffle : 0);
      set(this.channel.intake.gain.gain, 0);
    } else {
      const fire = Math.max(12, (p.rpm / 60) * (this.cyl / 2));
      const crank = p.engine === 'cranking';
      set(this.osc[0].frequency, fire, 0.02);
      set(this.osc[1].frequency, fire / 2, 0.02);
      set(this.osc[2].frequency, fire * 2, 0.02);
      set(this.osc[3].frequency, fire, 0.02);
      const k = p.engine === 'on' ? 1 : crank ? 0.7 : 0;
      const rev = Math.min(1, p.rpm / v.spec.engine.redline);
      const diesel = v.spec.engine.kind === 'diesel' ? 1.5 : 1;
      set(this.gains[0].gain, 0.2 * diesel);
      set(this.gains[1].gain, 0.1 * (this.cyl === 3 ? 1.5 : 1) * diesel);
      set(this.gains[2].gain, 0.05 + 0.08 * rev);
      set(this.gains[3].gain, 0.42);
      set(this.engineLp.frequency, (300 + 850 * rev + 900 * p.load * (0.3 + rev)) * (o.inside ? 1 : 2.2) * (v.spec.id === 'sports' ? 1.5 : 1));
      set(this.engineOut.gain, k * (0.2 + 0.14 * rev + 0.24 * p.load * (0.4 + rev)) * muffle, 0.06);
      set(this.channel.intake.gain.gain, k * p.load * rev * 0.16);
      set(this.channel.intake.filter.frequency, 260 + 900 * rev);
      if (crank) set(this.engineLp.frequency, 700 + 350 * Math.sin(t * 38), 0.005);
    }
    const dirt = v.wheels.some((w) => w.surface.kind === 'grass') ? 1 : 0;
    set(this.channel.road.gain.gain, Math.min(0.5, speed * 0.0125) * (o.inside ? 0.8 : 1.1), 0.1);
    set(this.channel.road.filter.frequency, 140 + speed * 13);
    set(this.channel.dirt.gain.gain, dirt * Math.min(0.9, speed * 0.09), 0.08);
    set(this.channel.wind.gain.gain, Math.min(0.3, (speed / 42) ** 2 * 0.34), 0.15);
    set(this.channel.wind.filter.frequency, 420 + speed * 16);
    let slip = 0;
    for (const w of v.wheels) if (w.surface.kind === 'road' && w.fz > 300) slip = Math.max(slip, (w.res.slip - 1.9) * Math.min(1, speed / 3 + (w.driven && Math.abs(w.w) > 6 ? 1 : 0)));
    set(this.channel.skid.gain.gain, Math.min(0.85, Math.max(0, slip) * 0.4) * v.wet, 0.05);
    set(this.channel.skid.filter.frequency, 820 + Math.min(500, speed * 14));
    set(this.channel.rain.gain.gain, o.rain ? 0.09 : 0, 0.2);
    set(this.hornGain.gain, o.horn ? 0.2 : 0, 0.012);
  }

  private blip(freq: number, dur: number, vol: number, type: OscillatorType = 'sine', when = 0) {
    const c = this.ctx;
    if (!c) return;
    const o = c.createOscillator();
    const g = c.createGain();
    const t = c.currentTime + when;
    o.type = type;
    o.frequency.value = freq;
    g.gain.setValueAtTime(0, t);
    g.gain.linearRampToValueAtTime(vol, t + 0.004);
    g.gain.exponentialRampToValueAtTime(0.0008, t + dur);
    o.connect(g).connect(this.master);
    o.start(t);
    o.stop(t + dur + 0.02);
  }

  private burst(freq: number, dur: number, vol: number, q = 1) {
    const c = this.ctx;
    if (!c) return;
    const s = c.createBufferSource();
    s.buffer = this.noise;
    const f = c.createBiquadFilter();
    f.type = 'bandpass';
    f.frequency.value = freq;
    f.Q.value = q;
    const g = c.createGain();
    const t = c.currentTime;
    g.gain.setValueAtTime(vol, t);
    g.gain.exponentialRampToValueAtTime(0.0008, t + dur);
    s.connect(f).connect(g).connect(this.master);
    s.start(t, Math.random(), dur + 0.05);
  }

  tick(on: boolean) { this.burst(on ? 2600 : 1900, 0.035, 0.34, 3); }
  click() { this.burst(1500, 0.05, 0.4, 1.5); }
  latch() { this.burst(900, 0.07, 0.6, 1.2); this.burst(2800, 0.04, 0.3, 2); }
  chime() { this.blip(880, 0.5, 0.1); this.blip(1320, 0.4, 0.05); }
  /** ナビが話す前の合図 */
  guide() { this.blip(784, 0.35, 0.05); this.blip(1047, 0.5, 0.05, 'sine', 0.12); }
  warn() { this.blip(620, 0.16, 0.13, 'triangle'); this.blip(620, 0.16, 0.13, 'triangle', 0.2); }
  reverse() { this.blip(1180, 0.26, 0.055); }
  bump(speed: number) { this.burst(150, 0.32, Math.min(1.6, 0.3 + speed * 0.28), 0.7); this.burst(900, 0.14, Math.min(0.8, speed * 0.16), 0.8); }
  ratchet() { for (let i = 0; i < 5; i++) setTimeout(() => this.burst(1900, 0.025, 0.24, 3), i * 42); }
}

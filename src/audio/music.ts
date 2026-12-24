import type { FactionId } from '../data/types';
import type { Mixer } from './mixer';

/** Each opponent bends the score: its own mode, key and pace. */
const FLAVOR: Record<FactionId, { scale: number[]; key: number; bpm: number }> = {
  system_defense: { scale: [0, 2, 3, 5, 7, 8, 10], key: 0, bpm: 112 },
  virulence: { scale: [0, 1, 3, 5, 7, 8, 10], key: -2, bpm: 122 },
  lockdown: { scale: [0, 2, 3, 5, 7, 8, 11], key: -1, bpm: 104 },
  phantom: { scale: [0, 1, 4, 5, 7, 8, 10], key: 1, bpm: 110 },
  zero_day: { scale: [0, 2, 3, 6, 7, 8, 11], key: -3, bpm: 118 },
};

/** [start sixteenth, length in sixteenths, scale degree], one list per bar. */
type Bar = [number, number, number][];
interface Section {
  /** Scale degree of the chord in each of the eight bars. */
  chords: number[];
  melody: Bar[];
  /** Bass riff in sixteenths: scale steps above the chord root, . for rest. */
  riff: string;
  kick: string; snare: string;
  /** Raises the floor of the arrangement, so quiet play still has shape. */
  lift: number;
}
const THEME: Section = {
  chords: [0, 5, 2, 6, 0, 5, 3, 4], lift: 0.06,
  melody: [
    [[0, 3, 4], [3, 3, 7], [6, 2, 8], [8, 8, 9]], [[0, 3, 9], [3, 3, 8], [6, 2, 7], [8, 6, 9], [14, 2, 8]], [[0, 6, 11], [6, 6, 9], [12, 4, 8]], [[0, 12, 8], [12, 4, 6]],
    [[0, 3, 4], [3, 3, 7], [6, 2, 8], [8, 8, 9]], [[0, 6, 12], [6, 6, 11], [12, 4, 9]], [[0, 6, 10], [6, 2, 9], [8, 4, 10], [12, 4, 7]], [[0, 8, 8], [8, 4, 6], [12, 4, 4]],
  ],
  riff: '0..00.0.0..04.7.', kick: 'x..x..x.x..x....', snare: '....x.......x...',
};
const RIFF: Section = {
  chords: [0, 0, 5, 6, 0, 0, 3, 4], lift: 0.2,
  melody: [
    [[0, 2, 7], [3, 2, 7], [6, 3, 9], [10, 2, 8], [12, 4, 7]], [[6, 2, 4], [8, 2, 6], [10, 6, 7]], [[0, 2, 9], [3, 2, 9], [6, 3, 12], [10, 2, 11], [12, 4, 9]], [[0, 6, 10], [6, 10, 8]],
    [[0, 2, 7], [3, 2, 7], [6, 3, 9], [10, 2, 8], [12, 4, 7]], [[6, 2, 9], [8, 2, 10], [10, 6, 11]], [[0, 4, 10], [4, 4, 9], [8, 4, 7], [12, 4, 5]], [[0, 10, 6], [10, 6, 8]],
  ],
  riff: '00.00.7.00.02.4.', kick: 'x...x...x...x.x.', snare: '....x.......x..x',
};
const BRIDGE: Section = {
  chords: [5, 6, 0, 0, 5, 6, 2, 4], lift: 0,
  melody: [
    [[0, 8, 9], [8, 8, 7]], [[0, 12, 8], [12, 4, 10]], [[0, 16, 9]], [[8, 4, 7], [12, 4, 8]], [[0, 8, 9], [8, 8, 12]], [[0, 12, 10], [12, 4, 8]], [[0, 8, 11], [8, 8, 9]], [[0, 16, 8]],
  ],
  riff: '0.....0...0.....', kick: 'x.........x.....', snare: '........x.......',
};
const MARCH: Section = {
  chords: [0, 6, 5, 4, 0, 6, 5, 4], lift: 0.14,
  melody: [
    [[0, 6, 7], [6, 2, 9], [8, 8, 11]], [[0, 6, 10], [6, 2, 9], [8, 8, 8]], [[0, 6, 9], [6, 2, 8], [8, 4, 7], [12, 4, 5]], [[0, 16, 8]],
    [[0, 4, 7], [4, 4, 9], [8, 4, 11], [12, 4, 14]], [[0, 8, 13], [8, 8, 10]], [[0, 6, 12], [6, 2, 11], [8, 8, 9]], [[0, 6, 8], [6, 2, 6], [8, 8, 8]],
  ],
  riff: '0.000.000.004.2.', kick: 'x.x...x.x.x...x.', snare: '....x..x....x...',
};
const ORDER = [THEME, RIFF, THEME, BRIDGE, MARCH, RIFF, BRIDGE, THEME, MARCH];
/** Overall loudness of the score before the music slider. */
const LEVEL = 0.68;
const HATS = 'x.x.x.xxx.x.x.xx', ACCENT = [1, 0.45, 0.6, 0.95, 0.45, 0.6, 0.95, 0.5], STRINGS = [0, 2, 4, 7, 4, 2, 4, 2];

/** Layer level for a given intensity: silent below `from`, full at `to`. */
const layer = (i: number, from: number, to: number): number => Math.max(0, Math.min(1, (i - from) / (to - from)));

type Drum = 'kick' | 'snare' | 'clap' | 'hat' | 'open' | 'tom' | 'taiko' | 'crash';
const kits = new WeakMap<BaseAudioContext, Record<Drum, AudioBuffer>>();

/** Drum one-shots, synthesized once per audio context. */
function drumKit(c: BaseAudioContext): Record<Drum, AudioBuffer> {
  const have = kits.get(c);
  if (have) return have;
  const R = c.sampleRate, TAU = Math.PI * 2;
  let seed = 4242;
  const rnd = (): number => { seed = (Math.imul(seed, 1103515245) + 12345) & 0x7fffffff; return seed / 0x3fffffff - 1; };
  const make = (seconds: number, f: (t: number, n: number) => number): AudioBuffer => {
    const b = c.createBuffer(1, Math.ceil(seconds * R), R), d = b.getChannelData(0);
    for (let i = 0; i < d.length; i++) d[i] = f(i / R, rnd()) * Math.min(1, (d.length - i) / 200);
    return b;
  };
  /** Phase of a tone falling from f0+drop to f0. */
  const fall = (t: number, f0: number, drop: number, speed: number): number => TAU * (f0 * t + (drop / speed) * (1 - Math.exp(-speed * t)));
  let hp = 0, last = 0;
  const high = (n: number, k: number): number => { hp = k * (hp + n - last); last = n; return hp; };
  const kit: Record<Drum, AudioBuffer> = {
    kick: make(0.42, (t, n) => Math.tanh(2.6 * Math.sin(fall(t, 47, 190, 34)) * Math.exp(-t * 9)) * 0.95 + n * Math.exp(-t * 420) * 0.35),
    snare: make(0.34, (t, n) => Math.tanh(1.8 * (Math.sin(fall(t, 182, 130, 60)) * Math.exp(-t * 26) * 0.8 + high(n, 0.72) * (Math.exp(-t * 17) * 0.75 + Math.exp(-t * 90) * 0.5)))),
    clap: make(0.3, (t, n) => { let e = Math.exp(-Math.max(0, t - 0.03) * 22) * (t > 0.03 ? 1 : 0); for (const at of [0, 0.011, 0.021]) if (t >= at) e = Math.max(e, Math.exp(-(t - at) * 260)); return high(n, 0.6) * e * 0.9; }),
    hat: make(0.07, (t, n) => high(n, 0.25) * Math.exp(-t * 75) * 1.5),
    open: make(0.32, (t, n) => high(n, 0.28) * Math.exp(-t * 13) * 1.2),
    tom: make(0.5, (t, n) => Math.tanh(1.9 * Math.sin(fall(t, 98, 90, 22)) * Math.exp(-t * 8)) * 0.8 + n * Math.exp(-t * 160) * 0.2),
    taiko: make(1.1, (t, n) => Math.tanh(2.2 * (Math.sin(fall(t, 56, 48, 18)) * Math.exp(-t * 4.6) + 0.35 * Math.sin(fall(t, 131, 40, 20)) * Math.exp(-t * 11))) * 0.9 + n * Math.exp(-t * 120) * 0.28),
    crash: make(2.4, (t, n) => high(n, 0.4) * Math.exp(-t * 2.1) * (0.7 + 0.3 * Math.sin(t * 5210) * Math.sin(t * 3370))),
  };
  kits.set(c, kit);
  return kit;
}

/**
 * The score: four eight-bar sections around one theme. Intensity adds players rather than volume alone:
 * bells and soft strings while building, drums and bass on contact, brass and full percussion in battle.
 */
export class Music {
  /** 0 calm building, ~0.5 contact, 1 full battle. */
  intensity = 0;
  private level = 0;
  private step = 0;
  private next = 0;
  private playing = false;
  private readonly kit: Record<Drum, AudioBuffer>;
  private readonly out: GainNode;
  /** Dips with every kick, so the low end punches instead of blurring. */
  private readonly pump: GainNode;
  private readonly drive: AudioNode;
  private readonly hall: GainNode;
  private readonly echo: GainNode;
  private readonly flavor: { scale: number[]; key: number; bpm: number };
  private readonly dur: number;

  constructor(private readonly m: Mixer, faction: FactionId = 'system_defense') {
    const c = m.ctx, gain = (v: number): GainNode => { const g = c.createGain(); g.gain.value = v; return g; };
    this.flavor = FLAVOR[faction]; this.dur = 60 / this.flavor.bpm / 4;
    this.kit = drumKit(c);
    this.out = gain(LEVEL);
    // A gentle tilt: clears the low mids and lets strings and brass speak on small speakers.
    const mud = c.createBiquadFilter(), air = c.createBiquadFilter(), low = c.createBiquadFilter();
    low.type = 'lowshelf'; low.frequency.value = 95; low.gain.value = -5;
    mud.type = 'peaking'; mud.frequency.value = 230; mud.Q.value = 0.8; mud.gain.value = -4;
    air.type = 'highshelf'; air.frequency.value = 1500; air.gain.value = 6;
    this.out.connect(low).connect(mud).connect(air).connect(m.music);
    this.pump = gain(1); this.pump.connect(this.out);

    const shaper = c.createWaveShaper(), curve = new Float32Array(1025), pre = gain(1), cab = c.createBiquadFilter(), post = gain(0.5);
    for (let i = 0; i < 1025; i++) { const x = i / 512 - 1; curve[i] = Math.tanh(x * 5) * 0.85 + Math.tanh(x * 1.5) * 0.15; }
    shaper.curve = curve; cab.type = 'lowpass'; cab.frequency.value = 3400;
    pre.connect(shaper).connect(cab).connect(post).connect(this.pump);
    this.drive = pre;

    const verb = c.createConvolver(), len = Math.floor(c.sampleRate * 2.6), ir = c.createBuffer(2, len, c.sampleRate), noise = m.noise.getChannelData(0);
    for (let ch = 0; ch < 2; ch++) {
      const d = ir.getChannelData(ch);
      let lp = 0;
      for (let i = 0; i < len; i++) { const t = i / len; lp += (noise[(i * 5 + ch * 30011) % noise.length] - lp) * (0.5 - 0.4 * t); d[i] = lp * Math.exp(-t * 5.5) * Math.min(1, i / 900); }
    }
    verb.buffer = ir;
    this.hall = gain(1); this.hall.connect(verb).connect(this.out);

    // Ping-pong echo on dotted eighths.
    this.echo = gain(1);
    const l = c.createDelay(1), r = c.createDelay(1), back = gain(0.36), tone = c.createBiquadFilter(), pl = c.createStereoPanner(), pr = c.createStereoPanner(), wet = gain(0.5);
    l.delayTime.value = r.delayTime.value = this.dur * 3; tone.type = 'lowpass'; tone.frequency.value = 2600; pl.pan.value = -0.7; pr.pan.value = 0.7;
    this.echo.connect(l); l.connect(r); r.connect(back).connect(tone).connect(l); l.connect(pl).connect(wet); r.connect(pr).connect(wet); wet.connect(this.out);
  }

  start(at = this.m.ctx.currentTime + 0.05): void { this.next = at; this.step = 0; this.level = this.intensity; this.playing = true; }
  /** Fades out; a stopped score is not started again. */
  stop(): void {
    this.playing = false;
    const t = this.m.ctx.currentTime;
    this.out.gain.setTargetAtTime(0, t, 0.25);
    setTimeout(() => this.out.disconnect(), 1800);
  }

  /** Schedules everything due before `until`. Call often with a short look-ahead. */
  schedule(until: number): void {
    if (!this.playing) return;
    // A tab that slept skips ahead instead of cramming in the missed bars.
    if (this.next < this.m.ctx.currentTime - 0.3) this.next = this.m.ctx.currentTime + 0.05;
    while (this.next < until) { this.playStep(this.next, this.step++); this.next += this.dur; }
  }

  private hz(degree: number, octave: number, raise = false): number {
    const s = this.flavor.scale, n = s.length, d = ((degree % n) + n) % n;
    return 73.42 * 2 ** (octave + Math.floor(degree / n) + ((raise && d === 6 ? 11 : s[d]) + this.flavor.key) / 12);
  }

  private playStep(t: number, step: number): void {
    const pass = Math.floor(step / 128), sec = ORDER[pass % ORDER.length], bar = Math.floor(step / 16) % 8, s = step % 16, D = this.dur;
    if (s === 0) this.level += (this.intensity - this.level) * (this.intensity > this.level ? 0.75 : 0.35);
    const I = Math.min(1, this.level + sec.lift * (1 - this.level)), chord = sec.chords[bar];
    // The dominant gets its leading tone, which pulls every phrase home.
    const V = chord === 4, hz = (d: number, o: number): number => this.hz(d, o, V);
    const full = layer(I, 0.55, 0.9), mid = layer(I, 0.18, 0.62), fill = bar === 7 && s >= 8;
    if (s === 0) this.out.gain.setTargetAtTime(LEVEL * (0.8 + 0.4 * I), t, 0.4);
    if (s % 2) t += D * 0.05;

    // Pads: root, fifth and third spread across the stereo field.
    if (s === 0) for (const [d, o, pan] of [[0, 0, 0], [4, 0, -0.85], [2, 1, 0.85], [7, 1, -0.6]] as const) this.pad(hz(chord + d, o), t, D * 16.6, 0.036 + 0.012 * mid, 620 + 900 * mid + 1300 * full, pan);

    // Bass: a round pulse when calm, the driven riff once there is contact.
    const r = sec.riff[s];
    if (r !== '.') {
      const f = hz(chord + +r, -1) * (chord + +r > 6 ? 0.5 : 1) * (this.flavor.key < -1 ? 2 : 1);
      if (mid > 0) this.bass(f, t, D * 1.5, 0.17 * (0.35 + 0.65 * mid), 520 + 900 * mid + 1500 * full);
      if (mid < 1) this.pluck('triangle', f * 2, t, D * 2.4, 0.15 * (1 - mid * 0.6), 640, 0, this.pump);
    }

    // Strings: the engine of the piece. Eighths when calm, sixteenths under fire.
    if (s % 2 === 0 || mid > 0.35) {
      const v = (0.085 + 0.055 * mid) * ACCENT[s % 8];
      this.pluck('sawtooth', hz(chord + STRINGS[s % 8], 1), t, D * 1.25, v, 1300 + 1500 * mid + 1400 * full, s % 4 < 2 ? 0.8 : -0.8, this.pump, 0.35, 0.18);
      if (full > 0.2 && s % 2 === 0) this.pluck('sawtooth', hz(chord + STRINGS[s % 8], 2), t, D * 1.1, v * 0.5 * full, 4200, s % 4 ? -0.7 : 0.7, this.pump, 0.4);
    }

    // Melody: glass bells give way to brass.
    for (const [at, len, deg] of sec.melody[bar]) if (at === s) {
      const bell = 1 - layer(I, 0.35, 0.6), brass = layer(I, 0.3, 0.6);
      if (bell > 0) this.bell(hz(deg, 1), t, Math.max(0.9, D * len * 1.6), 0.17 * bell);
      if (brass > 0) { this.brass(hz(deg, 1), t, D * len * 0.96, (0.1 + 0.05 * full) * brass, 900 + 1900 * full); if (full > 0) this.brass(hz(deg, 0), t, D * len * 0.96, 0.07 * full, 1500); }
    }
    if (full > 0.3 && (s === 0 || s === 6) && bar % 2 === 0) for (const d of [0, 2, 4]) this.brass(hz(chord + d, 1), t, D * 1.6, 0.04 * full, 2600);

    // Drums.
    const beat = 0.34 + 0.66 * mid;
    if (sec.kick[s] === 'x' && (mid > 0.3 || s % 8 === 0)) { this.drum('kick', t, 0.5 * beat); this.duck(t, 0.2 + 0.32 * mid); }
    if (sec.snare[s] === 'x' && mid > 0 && !fill) { this.drum('snare', t, (0.34 + 0.12 * full) * mid, 1, 0, 0.16); if (full > 0) this.drum('clap', t, 0.26 * full, 1, 0, 0.2); }
    if (HATS[s] === 'x') this.drum('hat', t, (0.05 + 0.1 * mid) * (s % 4 === 0 ? 1.2 : 0.75), 1, s % 4 === 2 ? 0.3 : -0.2);
    if (full > 0 && s % 4 === 2) this.drum('open', t, 0.1 * full, 1, 0.25);
    if (s === 0 && bar % 2 === 0) this.drum('taiko', t, 0.26 + 0.2 * mid, 1, 0, 0.3);
    if (full > 0.2 && (s === 6 || s === 11)) this.drum('taiko', t, 0.24 * full, 1.35, s === 6 ? -0.4 : 0.4, 0.25);
    if (fill && mid > 0.2) this.drum(s < 12 ? 'snare' : 'tom', t, (0.2 + (s - 8) * 0.03) * mid, s < 12 ? 1 : 1.5 - (s - 12) * 0.14, (s - 11) * 0.12, 0.2);
    if (step % 128 === 0 && step > 0) this.drum('crash', t, 0.1 + 0.16 * mid, 1, 0.2, 0.2);
    else if (full > 0.3 && s === 0 && bar === 4) this.drum('crash', t, 0.16 * full, 1.15, -0.3, 0.2);
  }

  // ------------------------------------------------------------------ instruments
  private duck(t: number, depth: number): void {
    const g = this.pump.gain;
    g.setValueAtTime(1 - depth, t); g.linearRampToValueAtTime(1, t + this.dur * 2.2);
  }
  private drum(id: Drum, t: number, v: number, rate = 1, pan = 0, room = 0): void {
    const c = this.m.ctx, s = c.createBufferSource(), g = c.createGain();
    s.buffer = this.kit[id]; s.playbackRate.value = rate; g.gain.value = v;
    let tail: AudioNode = s.connect(g);
    if (pan) { const p = c.createStereoPanner(); p.pan.value = pan; tail = tail.connect(p); }
    tail.connect(this.out);
    if (room) this.send(g, this.hall, room);
    s.start(t);
  }
  private send(from: AudioNode, to: AudioNode, v: number): void { const g = this.m.ctx.createGain(); g.gain.value = v; from.connect(g).connect(to); }
  private osc(type: OscillatorType, f: number, detune: number, t: number, end: number, to: AudioNode): OscillatorNode {
    const o = this.m.ctx.createOscillator();
    o.type = type; o.frequency.value = f; o.detune.value = detune; o.connect(to); o.start(t); o.stop(end);
    return o;
  }

  private pad(f: number, t: number, dur: number, v: number, cut: number, pan: number): void {
    const c = this.m.ctx, lp = c.createBiquadFilter(), g = c.createGain(), p = c.createStereoPanner(), end = t + dur + 0.5;
    lp.type = 'lowpass'; lp.Q.value = 0.7; lp.frequency.setValueAtTime(cut * 0.6, t); lp.frequency.linearRampToValueAtTime(cut, t + dur * 0.6);
    g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(v, t + 0.35); g.gain.setValueAtTime(v, t + dur - 0.1); g.gain.linearRampToValueAtTime(0, end);
    p.pan.value = pan;
    for (const d of [-9, 9]) this.osc('sawtooth', f, d, t, end, lp);
    lp.connect(g).connect(p).connect(this.pump); this.send(p, this.hall, 0.45);
  }
  private bass(f: number, t: number, dur: number, v: number, cut: number): void {
    const c = this.m.ctx, lp = c.createBiquadFilter(), g = c.createGain(), sub = c.createGain(), end = t + dur + 0.05;
    lp.type = 'lowpass'; lp.Q.value = 4; lp.frequency.setValueAtTime(cut * 1.8, t); lp.frequency.exponentialRampToValueAtTime(cut * 0.55, t + dur);
    for (const x of [g, sub]) { x.gain.setValueAtTime(0, t); x.gain.linearRampToValueAtTime(x === g ? v : v * 0.7, t + 0.004); x.gain.setValueAtTime(x === g ? v : v * 0.7, t + dur * 0.6); x.gain.linearRampToValueAtTime(0, end); }
    this.osc('sawtooth', f * 2, -7, t, end, lp); this.osc('sawtooth', f * 2, 7, t, end, lp); this.osc('square', f, 0, t, end, lp);
    lp.connect(g).connect(this.drive);
    this.osc('sine', f, 0, t, end, sub); sub.connect(this.pump);
  }
  private pluck(type: OscillatorType, f: number, t: number, dur: number, v: number, cut: number, pan: number, to: AudioNode, room = 0, echo = 0): void {
    const c = this.m.ctx, lp = c.createBiquadFilter(), g = c.createGain(), p = c.createStereoPanner(), end = t + dur + 0.02;
    lp.type = 'lowpass'; lp.Q.value = 1; lp.frequency.setValueAtTime(cut * 1.6, t); lp.frequency.exponentialRampToValueAtTime(cut * 0.4, end);
    g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(v, t + 0.006); g.gain.exponentialRampToValueAtTime(0.0005, end);
    p.pan.value = pan;
    this.osc(type, f, -8, t, end, lp); this.osc(type, f, 8, t, end, lp);
    lp.connect(g).connect(p).connect(to);
    if (room) this.send(p, this.hall, room);
    if (echo) this.send(p, this.echo, echo);
  }
  private bell(f: number, t: number, dur: number, v: number): void {
    const c = this.m.ctx, g = c.createGain(), mg = c.createGain(), end = t + dur + 0.05;
    g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(v, t + 0.004); g.gain.exponentialRampToValueAtTime(0.0004, end);
    mg.gain.setValueAtTime(f * 2.2, t); mg.gain.exponentialRampToValueAtTime(f * 0.05, t + dur * 0.5);
    this.osc('sine', f * 3.01, 0, t, end, mg);
    const a = this.osc('sine', f, 0, t, end, g); mg.connect(a.frequency);
    this.osc('triangle', f * 2, 5, t, end, g);
    g.connect(this.out); this.send(g, this.hall, 0.55); this.send(g, this.echo, 0.5);
  }
  private brass(f: number, t: number, dur: number, v: number, cut: number): void {
    const c = this.m.ctx, lp = c.createBiquadFilter(), g = c.createGain(), vib = c.createGain(), end = t + dur + 0.12;
    lp.type = 'lowpass'; lp.Q.value = 1.4; lp.frequency.setValueAtTime(cut * 0.35, t); lp.frequency.linearRampToValueAtTime(cut * 1.35, t + 0.07); lp.frequency.exponentialRampToValueAtTime(cut * 0.8, t + 0.07 + dur);
    g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(v * 1.2, t + 0.035); g.gain.linearRampToValueAtTime(v, t + 0.12); g.gain.setValueAtTime(v, Math.max(t + 0.121, t + dur - 0.03)); g.gain.linearRampToValueAtTime(0, Math.max(t + 0.2, end));
    const stop = Math.max(t + 0.22, end + 0.02);
    vib.gain.setValueAtTime(0, t); vib.gain.linearRampToValueAtTime(dur > 0.5 ? 9 : 0, t + 0.5); this.osc('sine', 5.3, 0, t, stop, vib);
    for (const d of [-9, 0, 9]) vib.connect(this.osc('sawtooth', f, d, t, stop, lp).detune);
    lp.connect(g).connect(this.out); this.send(g, this.hall, 0.4); this.send(g, this.echo, 0.12);
  }
}

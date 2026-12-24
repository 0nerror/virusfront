import type { Mixer } from './mixer';

/** One sounding instance. Recipes layer a transient, a body and a tail on it. */
class Voice {
  end: number;
  constructor(readonly m: Mixer, readonly out: AudioNode, readonly t: number, readonly pitch: number) { this.end = t; }
  private env(start: number, attack: number, peak: number, decay: number): GainNode {
    const g = this.m.ctx.createGain();
    g.gain.setValueAtTime(0, start);
    g.gain.linearRampToValueAtTime(peak, start + attack);
    g.gain.exponentialRampToValueAtTime(0.0001, start + attack + decay);
    this.end = Math.max(this.end, start + attack + decay);
    return g;
  }
  tone(type: OscillatorType, from: number, to: number, peak: number, decay: number, o: { at?: number; attack?: number; glide?: number; fm?: number; fmRatio?: number; lp?: number } = {}): this {
    const c = this.m.ctx, s = this.t + (o.at ?? 0), a = o.attack ?? 0.002, osc = c.createOscillator(), g = this.env(s, a, peak, decay);
    osc.type = type;
    osc.frequency.setValueAtTime(from * this.pitch, s);
    osc.frequency.exponentialRampToValueAtTime(Math.max(10, to * this.pitch), s + (o.glide ?? decay));
    if (o.fm) {
      const mod = c.createOscillator(), mg = c.createGain();
      mod.frequency.value = from * (o.fmRatio ?? 1.41) * this.pitch;
      mg.gain.setValueAtTime(from * o.fm, s); mg.gain.exponentialRampToValueAtTime(0.01, s + a + decay);
      mod.connect(mg).connect(osc.frequency); mod.start(s); mod.stop(s + a + decay + 0.02);
    }
    if (o.lp) { const f = c.createBiquadFilter(); f.type = 'lowpass'; f.frequency.value = o.lp; osc.connect(f).connect(g); } else osc.connect(g);
    g.connect(this.out);
    osc.start(s); osc.stop(s + a + decay + 0.02);
    return this;
  }
  noise(type: BiquadFilterType, from: number, to: number, q: number, peak: number, decay: number, o: { at?: number; attack?: number; crackle?: number } = {}): this {
    const c = this.m.ctx, s = this.t + (o.at ?? 0), a = o.attack ?? 0.001, src = c.createBufferSource(), f = c.createBiquadFilter(), g = this.env(s, a, peak, decay);
    src.buffer = this.m.noise; src.loop = true;
    f.type = type; f.Q.value = q;
    f.frequency.setValueAtTime(from * this.pitch, s); f.frequency.exponentialRampToValueAtTime(Math.max(20, to * this.pitch), s + a + decay);
    let tail: AudioNode = src.connect(f);
    if (o.crackle) {
      // Irregular gating turns hiss into electrical sputter.
      const gate = c.createGain(), n = Math.floor((a + decay) * o.crackle);
      gate.gain.setValueAtTime(1, s);
      for (let i = 0; i < n; i++) gate.gain.setValueAtTime(this.m.noise.getChannelData(0)[(i * 977 + Math.floor(this.pitch * 1e4)) % 80000] > -0.1 ? 1 : 0.05, s + i / o.crackle);
      tail = tail.connect(gate);
    }
    tail.connect(g).connect(this.out);
    src.start(s, (this.pitch * 7.13) % 1.5); src.stop(s + a + decay + 0.02);
    return this;
  }
}

type Recipe = (v: Voice) => void;
interface CueDef { play: Recipe; gain: number; /** Simultaneous copies. */ voices: number; /** Minimum seconds between starts. */ gap: number; room: number; priority: number; ui?: boolean }
const cue = (gain: number, voices: number, gap: number, room: number, priority: number, play: Recipe, ui = false): CueDef => ({ play, gain, voices, gap, room, priority, ui });

export const CUES = {
  // ---- weapons
  burst: cue(0.5, 6, 0.035, 0.12, 2, (v) => { for (const at of [0, 0.045, 0.09]) v.tone('square', 1500, 300, 0.32, 0.05, { at, lp: 4200 }).noise('bandpass', 3800, 1600, 1.2, 0.5, 0.035, { at }); v.tone('sine', 190, 70, 0.7, 0.09); }),
  arc: cue(0.62, 5, 0.05, 0.25, 3, (v) => v.noise('highpass', 6000, 2500, 0.7, 0.6, 0.012).noise('bandpass', 2600, 700, 2.5, 0.9, 0.24, { crackle: 85 }).tone('sawtooth', 118, 62, 0.42, 0.26, { fm: 3, fmRatio: 7.3, lp: 2400 }).tone('sine', 85, 45, 0.7, 0.16)),
  cannon: cue(0.95, 4, 0.07, 0.4, 5, (v) => v.noise('highpass', 3000, 900, 0.5, 0.9, 0.02).tone('sine', 165, 36, 1.2, 0.5, { glide: 0.14 }).tone('triangle', 78, 30, 0.7, 0.42).noise('lowpass', 1500, 110, 0.8, 1, 0.38).noise('lowpass', 320, 70, 0.6, 0.5, 0.75, { at: 0.05 })),
  thrust: cue(0.5, 4, 0.05, 0.2, 2, (v) => v.noise('bandpass', 500, 3400, 1.4, 0.8, 0.2, { attack: 0.03 }).tone('sawtooth', 240, 720, 0.25, 0.16, { attack: 0.02, lp: 1800 }).tone('sine', 130, 60, 0.5, 0.14)),
  beam: cue(0.45, 4, 0.05, 0.22, 2, (v) => v.tone('sawtooth', 880, 420, 0.3, 0.2, { fm: 1.2, fmRatio: 2.01, lp: 3200 }).tone('sine', 1760, 840, 0.25, 0.16).tone('sine', 140, 70, 0.4, 0.14)),
  claw: cue(0.5, 5, 0.04, 0.08, 2, (v) => v.noise('bandpass', 4200, 900, 1.8, 0.8, 0.06).noise('bandpass', 2600, 500, 2.2, 0.6, 0.07, { at: 0.035 }).tone('triangle', 210, 75, 0.6, 0.08)),
  lock: cue(0.6, 4, 0.05, 0.25, 3, (v) => v.tone('square', 330, 330, 0.3, 0.06, { lp: 1600 }).tone('square', 220, 215, 0.35, 0.12, { at: 0.07, lp: 1400 }).noise('bandpass', 1900, 1500, 7, 0.7, 0.05, { at: 0.07 }).tone('sine', 98, 50, 0.9, 0.2, { at: 0.07 })),
  rail: cue(0.7, 4, 0.06, 0.35, 4, (v) => v.noise('highpass', 7000, 4000, 0.7, 0.8, 0.015).tone('sawtooth', 2400, 130, 0.45, 0.16, { glide: 0.08, lp: 6000 }).tone('sine', 140, 42, 1, 0.26).noise('bandpass', 5200, 1800, 3, 0.35, 0.35, { at: 0.02 })),
  spore: cue(0.55, 5, 0.05, 0.2, 2, (v) => v.tone('sine', 420, 95, 0.7, 0.14, { fm: 1.6, fmRatio: 0.5 }).noise('lowpass', 1500, 280, 5, 0.8, 0.16).tone('sine', 260, 560, 0.25, 0.08, { at: 0.06 })),
  // ---- impacts and destruction
  hit_light: cue(0.36, 5, 0.03, 0.08, 1, (v) => v.noise('bandpass', 3000, 1100, 1.4, 0.8, 0.045).tone('triangle', 340, 120, 0.5, 0.05)),
  hit_heavy: cue(0.85, 4, 0.06, 0.4, 4, (v) => v.noise('lowpass', 3800, 160, 0.7, 1, 0.32).tone('sine', 120, 32, 1.2, 0.42).noise('bandpass', 2400, 800, 2, 0.4, 0.3, { at: 0.04, crackle: 55 })),
  absorb: cue(0.4, 3, 0.06, 0.4, 2, (v) => v.tone('sine', 1250, 620, 0.5, 0.2, { fm: 0.8, fmRatio: 1.5 }).tone('sine', 310, 200, 0.4, 0.2)),
  death_unit: cue(0.68, 5, 0.05, 0.3, 3, (v) => { v.noise('lowpass', 5200, 260, 0.8, 0.9, 0.24).tone('sine', 175, 42, 0.95, 0.24); [980, 610, 740, 330, 190].forEach((f, i) => v.tone('square', f, f * 0.7, 0.2, 0.045, { at: 0.03 + i * 0.045, lp: 3000 })); }),
  death_building: cue(1.05, 2, 0.15, 0.55, 8, (v) => { v.noise('highpass', 2500, 800, 0.5, 0.9, 0.03).tone('sine', 110, 24, 1.4, 1.1, { glide: 0.5 }).noise('lowpass', 2600, 70, 0.7, 1.1, 1.3).noise('bandpass', 1900, 400, 1.5, 0.55, 1.1, { at: 0.15, crackle: 42 }); for (let i = 0; i < 9; i++) v.tone('square', 900 / (1 + i * 0.45), 60, 0.14, 0.09, { at: 0.18 + i * 0.09, lp: 2200 }); }),
  // ---- abilities
  scan: cue(0.6, 2, 0.15, 0.7, 5, (v) => v.tone('sine', 520, 1900, 0.5, 0.55, { attack: 0.02, glide: 0.45 }).tone('sine', 1040, 1050, 0.35, 0.8, { at: 0.42 }).tone('sine', 1560, 1565, 0.18, 0.7, { at: 0.6 }).noise('bandpass', 900, 5200, 6, 0.35, 0.5, { attack: 0.05 })),
  shield: cue(0.65, 3, 0.1, 0.5, 5, (v) => v.tone('sawtooth', 90, 180, 0.35, 0.5, { attack: 0.08, lp: 900 }).tone('sine', 360, 540, 0.5, 0.6, { attack: 0.05, fm: 0.4, fmRatio: 1.01 }).noise('bandpass', 700, 2600, 3, 0.4, 0.4, { attack: 0.1 })),
  repair: cue(0.4, 3, 0.18, 0.2, 2, (v) => { for (const at of [0, 0.09, 0.15]) v.noise('bandpass', 5200, 3000, 4, 0.7, 0.05, { at, crackle: 160 }); v.tone('sine', 660, 880, 0.3, 0.14, { at: 0.1 }); }),
  contain: cue(0.65, 3, 0.1, 0.5, 5, (v) => v.tone('sawtooth', 700, 90, 0.4, 0.4, { lp: 2600 }).tone('sine', 1400, 180, 0.4, 0.35).noise('bandpass', 3200, 300, 4, 0.5, 0.4).tone('square', 110, 108, 0.25, 0.4, { at: 0.2, lp: 700 })),
  telegraph: cue(0.75, 2, 0.4, 0.4, 7, (v) => { for (let i = 0; i < 4; i++) v.tone('square', 392 + i * 52, 392 + i * 52, 0.3, 0.12, { at: i * 0.2, lp: 1900 }).tone('sine', 98, 90, 0.5, 0.14, { at: i * 0.2 }); }),
  locked: cue(0.85, 2, 0.2, 0.5, 7, (v) => v.noise('bandpass', 1500, 900, 5, 0.9, 0.08).tone('sine', 82, 40, 1.1, 0.5).tone('square', 233, 116, 0.35, 0.45, { at: 0.06, lp: 1200 }).noise('bandpass', 2600, 1900, 8, 0.6, 0.06, { at: 0.16 })),
  infest: cue(0.6, 2, 0.15, 0.4, 4, (v) => v.tone('sine', 130, 55, 0.8, 0.6, { fm: 3, fmRatio: 0.31 }).noise('lowpass', 700, 200, 7, 0.8, 0.6, { attack: 0.06, crackle: 26 })),
  cloak: cue(0.5, 2, 0.15, 0.7, 3, (v) => v.tone('sine', 900, 160, 0.4, 0.6, { attack: 0.08 }).noise('bandpass', 4200, 500, 5, 0.5, 0.6, { attack: 0.12 })),
  // ---- base and interface
  place: cue(0.55, 2, 0.08, 0.25, 4, (v) => v.tone('sine', 150, 62, 1, 0.18).noise('bandpass', 1500, 700, 3, 0.6, 0.06).tone('triangle', 440, 440, 0.25, 0.08, { at: 0.07 }), true),
  complete: cue(0.55, 2, 0.2, 0.45, 6, (v) => { [392, 587, 784].forEach((f, i) => v.tone('triangle', f, f, 0.45, 0.32, { at: i * 0.09 }).tone('sine', f * 2, f * 2, 0.14, 0.24, { at: i * 0.09 })); }, true),
  trained: cue(0.38, 2, 0.12, 0.2, 3, (v) => v.tone('triangle', 523, 523, 0.45, 0.1).tone('triangle', 698, 698, 0.45, 0.16, { at: 0.08 }), true),
  researched: cue(0.6, 1, 0.3, 0.6, 6, (v) => { [294, 440, 587, 880, 1175].forEach((f, i) => v.tone('sine', f, f, 0.42, 0.5, { at: i * 0.075, fm: 0.35, fmRatio: 2 })); }, true),
  deposit: cue(0.13, 2, 0.12, 0.05, 0, (v) => v.tone('sine', 1320, 1760, 0.6, 0.05).tone('sine', 1980, 1980, 0.3, 0.05, { at: 0.04 })),
  alert: cue(0.72, 1, 1.2, 0.3, 9, (v) => { for (const at of [0, 0.24]) v.tone('sawtooth', 587, 466, 0.4, 0.18, { at, lp: 2100 }).tone('sine', 146, 116, 0.6, 0.18, { at }); }, true),
  notice: cue(0.42, 1, 0.5, 0.3, 4, (v) => v.tone('triangle', 660, 660, 0.5, 0.12).tone('triangle', 494, 494, 0.5, 0.2, { at: 0.12 }), true),
  objective: cue(0.6, 1, 0.5, 0.6, 7, (v) => { [440, 554, 659, 880].forEach((f, i) => v.tone('triangle', f, f, 0.4, 0.4, { at: i * 0.11 })); v.tone('sine', 110, 110, 0.5, 0.7); }, true),
  wave: cue(0.9, 1, 1, 0.7, 9, (v) => v.tone('sawtooth', 73, 110, 0.6, 1.3, { attack: 0.35, lp: 700 }).tone('sawtooth', 77.8, 116, 0.5, 1.2, { attack: 0.4, lp: 800 }).tone('sine', 55, 36, 0.9, 1), true),
  click: cue(0.3, 2, 0.02, 0, 3, (v) => v.noise('bandpass', 2800, 2200, 4, 0.7, 0.014).tone('sine', 820, 620, 0.4, 0.03), true),
  denied: cue(0.42, 1, 0.12, 0.05, 5, (v) => v.tone('square', 175, 165, 0.45, 0.08, { lp: 1200 }).tone('square', 139, 131, 0.45, 0.13, { at: 0.1, lp: 1100 }), true),
  select: cue(0.3, 1, 0.05, 0.05, 3, (v) => v.tone('triangle', 740, 988, 0.5, 0.05).noise('highpass', 5000, 5000, 0.7, 0.15, 0.02), true),
  order: cue(0.32, 1, 0.05, 0.08, 3, (v) => v.tone('triangle', 587, 440, 0.5, 0.06).tone('sine', 880, 880, 0.3, 0.05, { at: 0.05 }), true),
  victory: cue(0.9, 1, 1, 0.7, 10, (v) => { [[293.7, 370, 440], [392, 494, 587], [440, 554, 659], [587, 740, 880]].forEach((ch, i) => { for (const f of ch) v.tone('sawtooth', f, f, 0.2, i === 3 ? 2 : 0.5, { at: i * 0.38, attack: 0.02, lp: 2600 }); v.tone('sine', ch[0] / 4, ch[0] / 4, 0.7, 0.6, { at: i * 0.38 }); }); }, true),
  defeat: cue(0.9, 1, 1, 0.8, 10, (v) => { [293.7, 277.2, 220, 146.8].forEach((f, i) => v.tone('sawtooth', f, f * 0.98, 0.35, i === 3 ? 2.4 : 0.7, { at: i * 0.5, attack: 0.03, lp: 1300 }).tone('sine', f / 4, f / 4.2, 0.6, 0.8, { at: i * 0.5 })); v.noise('lowpass', 500, 60, 0.7, 0.5, 2.4, { at: 1.4 }); }, true),
} satisfies Record<string, CueDef>;
export type CueId = keyof typeof CUES;

export interface Placement { pan: number; /** 0 near .. 1 out of earshot. */ distance: number }
const MAX_VOICES = 36;

/** Plays cues with per-cue and global polyphony caps, stealing the least important voice when full. */
export class Sfx {
  private active: { id: CueId; end: number; priority: number; out: GainNode }[] = [];
  private last = new Map<CueId, number>();
  private n = 0;
  constructor(private readonly m: Mixer) {}

  get voices(): number { return this.active.length; }

  play(id: CueId, where?: Placement, at = this.m.ctx.currentTime): boolean {
    const def: CueDef = CUES[id], near = where ? 1 - where.distance : 1;
    if (near <= 0.02) return false;
    this.active = this.active.filter((a) => a.end > at);
    if (at - (this.last.get(id) ?? -1) < def.gap || this.active.filter((a) => a.id === id).length >= def.voices) return false;
    if (this.active.length >= MAX_VOICES) {
      const weakest = this.active.reduce((p, a) => (a.priority < p.priority ? a : p));
      if (weakest.priority >= def.priority) return false;
      weakest.out.gain.setTargetAtTime(0, at, 0.01);
      this.active.splice(this.active.indexOf(weakest), 1);
    }
    this.last.set(id, at);
    // Golden-ratio steps vary pitch and level without audible repeats.
    const r = (++this.n * 0.61803) % 1, r2 = (this.n * 0.75488) % 1;
    const pitch = def.ui ? 1 : 0.93 + r * 0.14, c = this.m.ctx;
    const out = c.createGain();
    out.gain.value = def.gain * near ** 1.5 * (def.ui ? 1 : 0.88 + r2 * 0.24);
    const v = new Voice(this.m, out, at, pitch);
    def.play(v);
    let tail: AudioNode = out;
    if (where) {
      const air = c.createBiquadFilter(); air.type = 'lowpass'; air.frequency.value = 900 + 17000 * near ** 2;
      const pan = c.createStereoPanner(); pan.pan.value = Math.max(-0.85, Math.min(0.85, where.pan));
      tail = out.connect(air).connect(pan);
    }
    tail.connect(this.m.effects);
    if (def.room) { const send = c.createGain(); send.gain.value = def.room * (where ? 0.6 + where.distance * 0.6 : 0.7); tail.connect(send).connect(this.m.room); }
    this.active.push({ id, end: v.end, priority: def.priority, out });
    return true;
  }
}

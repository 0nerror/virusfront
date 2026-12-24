import type { FactionId } from '../data/types';
import type { Mixer } from './mixer';

/** Semitone offsets from the root. Each faction bends the score toward its own mode. */
const SCALES: Record<FactionId, number[]> = {
  system_defense: [0, 2, 3, 5, 7, 9, 10], virulence: [0, 1, 3, 5, 7, 8, 10], lockdown: [0, 2, 3, 5, 7, 8, 11],
  phantom: [0, 1, 4, 5, 7, 8, 10], zero_day: [0, 1, 3, 5, 6, 8, 10],
};
interface Motif { chords: number[]; bass: number[]; arp: number[]; lead: (number | null)[]; drums: { kick: string; snare: string; hat: string } }

/** Scale degrees over four-bar phrases; lead is eighth notes across two bars, null = rest. */
const MOTIFS: Motif[] = [
  { chords: [0, 5, 3, 4], bass: [0, -1, 0, 0, -1, 0, 7, -1], arp: [0, 2, 4, 7, 4, 2, 9, 4], lead: [7, null, null, 6, 4, null, null, null, 5, null, 4, 2, null, null, null, null], drums: { kick: 'x...x...x...x.x.', snare: '....x.......x...', hat: '..x...x...x...xx' } },
  { chords: [0, 0, 5, 6], bass: [0, 0, -1, 0, -1, 0, 0, 4], arp: [0, 4, 7, 4, 8, 4, 7, 2], lead: [4, 5, 7, null, null, null, 9, null, 7, null, null, null, 4, null, 2, null], drums: { kick: 'x..x..x...x..x..', snare: '....x.......x..x', hat: 'x.x.x.x.x.x.x.x.' } },
  { chords: [3, 4, 0, 0], bass: [0, -1, -1, 0, 0, -1, 4, 2], arp: [7, 4, 2, 0, 2, 4, 6, 4], lead: [null, null, 7, 8, 7, null, 4, null, null, null, 5, 6, 5, null, 2, null], drums: { kick: 'x.....x.x...x...', snare: '....x..x....x...', hat: 'x..xx..xx..xx..x' } },
  { chords: [5, 3, 0, 4], bass: [0, 7, -1, 0, 7, -1, 0, -1], arp: [0, 7, 2, 9, 4, 7, 2, 4], lead: [9, null, 7, null, 6, null, 4, null, 7, null, null, null, null, null, null, null], drums: { kick: 'x...x..xx...x...', snare: '....x.......x.x.', hat: '..xx..xx..xx..xx' } },
];
const ORDER = [0, 2, 1, 3, 0, 1, 2, 3, 1, 0, 3, 2];
const BPM = 104, STEP = 60 / BPM / 4, STEPS_PER_MOTIF = 16 * 8;

/** Layer level for a given intensity: silent below `from`, full at `to`. */
const layer = (i: number, from: number, to: number): number => Math.max(0, Math.min(1, (i - from) / (to - from)));

/** Generative score: motifs rotate every eight bars while intensity brings layers in and out on the bar. */
export class Music {
  /** 0 calm building, ~0.5 contact, 1 full battle. */
  intensity = 0;
  private level = 0;
  private step = 0;
  private next = 0;
  private playing = false;
  constructor(private readonly m: Mixer, private readonly faction: FactionId = 'system_defense') {}

  start(at = this.m.ctx.currentTime + 0.05): void { this.next = at; this.step = 0; this.level = this.intensity; this.playing = true; }
  stop(): void { this.playing = false; }

  /** Schedules everything due before `until`. Call often with a short look-ahead. */
  schedule(until: number): void {
    if (!this.playing) return;
    // A tab that slept skips ahead instead of cramming in the missed bars.
    if (this.next < this.m.ctx.currentTime - 0.3) this.next = this.m.ctx.currentTime + 0.05;
    while (this.next < until) { this.playStep(this.next, this.step++); this.next += STEP; }
  }

  private hz(degree: number, octave: number): number {
    const s = SCALES[this.faction], n = s.length, d = ((degree % n) + n) % n;
    return 73.42 * 2 ** (octave + Math.floor(degree / n) + s[d] / 12);
  }

  private playStep(t: number, step: number): void {
    const section = Math.floor(step / STEPS_PER_MOTIF), mo = MOTIFS[ORDER[section % ORDER.length]], prev = section % 2 === 1;
    const s = step % 16, bar = Math.floor(step / 16) % 8, chord = mo.chords[Math.floor(bar / 2) % 4];
    if (s === 0) this.level += (this.intensity - this.level) * (this.intensity > this.level ? 0.7 : 0.3);
    const I = this.level, swing = s % 2 ? STEP * 0.08 : 0;
    t += swing;
    const lift = bar === 7 && s >= 12;

    if (s === 0 && bar % 2 === 0) for (const d of [0, 2, 4, prev ? 6 : 8]) this.note('sawtooth', this.hz(chord + d, 1), t, STEP * 34, 0.05 + 0.02 * I, { attack: 0.9, lp: 480 + 900 * I, detune: 9 });
    if (s % 2 === 0) {
      const b = mo.bass[s / 2], v = 0.1 + 0.2 * layer(I, 0.1, 0.6);
      if (b >= 0) this.note(I > 0.55 ? 'sawtooth' : 'triangle', this.hz(chord + b, 0), t, STEP * 1.8, v, { lp: 260 + 900 * I });
    }
    const arp = 0.05 + 0.055 * layer(I, 0.15, 0.7);
    if (s % 2 === 0 || I > 0.6) this.note('square', this.hz(chord + mo.arp[(s + bar) % 8], 2), t, STEP * 0.9, arp * (s % 4 === 0 ? 1.25 : 0.8), { lp: 900 + 2600 * I, pan: Math.sin(step * 0.4) * 0.5 });
    // The lead speaks in the second half of a section when calm, throughout when things heat up.
    const n = mo.lead[(bar % 2) * 8 + (s >> 1)];
    if (s % 2 === 0 && n !== null && (I > 0.45 ? bar % 4 < 2 || I > 0.75 : bar >= 4 && bar < 6)) this.note('triangle', this.hz(chord + n, 2), t, STEP * 5, 0.09 + 0.05 * I, { attack: 0.02, lp: 2400, detune: 6, room: 0.5 });

    const drums = layer(I, 0.22, 0.6), hat = layer(I, 0.12, 0.5);
    if (drums > 0 && mo.drums.kick[s] === 'x') this.kick(t, 0.6 * drums);
    if (drums > 0 && (mo.drums.snare[s] === 'x' || lift)) this.hit(t, 0.32 * drums * (lift ? 0.6 + (s - 12) * 0.13 : 1), 1700, 0.13);
    if (hat > 0 && mo.drums.hat[s] === 'x') this.hit(t, 0.1 * hat, 8200, 0.035);
    if (I > 0.7 && s === 0 && bar % 4 === 0) this.hit(t, 0.22, 4200, 0.9);
    if (I > 0.65 && s % 4 === 2) this.note('sawtooth', this.hz(chord, 1), t, STEP * 0.7, 0.09, { lp: 1500, detune: 14 });
  }

  private note(type: OscillatorType, f: number, t: number, dur: number, peak: number, o: { attack?: number; lp: number; detune?: number; pan?: number; room?: number }): void {
    const c = this.m.ctx, g = c.createGain(), lp = c.createBiquadFilter(), a = o.attack ?? 0.005;
    g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(peak, t + a);
    g.gain.setValueAtTime(peak, Math.max(t + a, t + dur * 0.55)); g.gain.exponentialRampToValueAtTime(0.0001, t + Math.max(dur, a + 0.03));
    lp.type = 'lowpass'; lp.frequency.value = o.lp; lp.Q.value = 1.2;
    for (const d of o.detune ? [-o.detune, o.detune] : [0]) { const osc = c.createOscillator(); osc.type = type; osc.frequency.value = f; osc.detune.value = d; osc.connect(lp); osc.start(t); osc.stop(t + Math.max(dur, a + 0.03) + 0.02); }
    let out: AudioNode = lp.connect(g);
    if (o.pan) { const p = c.createStereoPanner(); p.pan.value = o.pan; out = out.connect(p); }
    out.connect(this.m.music);
  }
  private kick(t: number, v: number): void {
    const c = this.m.ctx, o = c.createOscillator(), g = c.createGain();
    o.frequency.setValueAtTime(140, t); o.frequency.exponentialRampToValueAtTime(42, t + 0.09);
    g.gain.setValueAtTime(v, t); g.gain.exponentialRampToValueAtTime(0.0001, t + 0.26);
    o.connect(g).connect(this.m.music); o.start(t); o.stop(t + 0.28);
  }
  private hit(t: number, v: number, f: number, decay: number): void {
    const c = this.m.ctx, s = c.createBufferSource(), b = c.createBiquadFilter(), g = c.createGain();
    s.buffer = this.m.noise; b.type = f > 5000 ? 'highpass' : 'bandpass'; b.frequency.value = f; b.Q.value = 0.8;
    g.gain.setValueAtTime(v, t); g.gain.exponentialRampToValueAtTime(0.0001, t + decay);
    s.connect(b).connect(g).connect(this.m.music); s.start(t, (t * 0.37) % 1.2); s.stop(t + decay + 0.02);
  }
}

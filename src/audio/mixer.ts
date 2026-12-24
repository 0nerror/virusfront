export interface Volumes { master: number; effects: number; music: number; ambience: number }
export const DEFAULT_VOLUMES: Volumes = { master: 0.8, effects: 0.9, music: 0.55, ambience: 0.5 };

/** Gain buses into a bus compressor, a limiter and a final soft clip, so stacked effects never exceed full scale. */
export class Mixer {
  readonly effects: GainNode;
  readonly music: GainNode;
  readonly ambience: GainNode;
  /** Short shared room; effects send a little of themselves here. */
  readonly room: GainNode;
  readonly noise: AudioBuffer;
  private readonly master: GainNode;
  private readonly duck: GainNode;

  constructor(readonly ctx: BaseAudioContext, volumes: Volumes = DEFAULT_VOLUMES) {
    const gain = (v = 1): GainNode => { const g = ctx.createGain(); g.gain.value = v; return g; };
    this.effects = gain(); this.music = gain(); this.ambience = gain(); this.duck = gain(); this.master = gain(); this.room = gain(0.9);

    const glue = ctx.createDynamicsCompressor();
    glue.threshold.value = -18; glue.knee.value = 12; glue.ratio.value = 3; glue.attack.value = 0.008; glue.release.value = 0.18;
    const limit = ctx.createDynamicsCompressor();
    limit.threshold.value = -5; limit.knee.value = 0; limit.ratio.value = 20; limit.attack.value = 0.001; limit.release.value = 0.09;
    const clip = ctx.createWaveShaper();
    const curve = new Float32Array(2049);
    for (let i = 0; i < curve.length; i++) { const x = (i / 1024 - 1); curve[i] = Math.abs(x) < 0.7 ? x : Math.sign(x) * (0.7 + 0.27 * Math.tanh((Math.abs(x) - 0.7) / 0.27)); }
    clip.curve = curve;

    this.noise = ctx.createBuffer(1, ctx.sampleRate * 2, ctx.sampleRate);
    const d = this.noise.getChannelData(0);
    let seed = 1234567;
    for (let i = 0; i < d.length; i++) { seed = (Math.imul(seed, 1103515245) + 12345) & 0x7fffffff; d[i] = seed / 0x3fffffff - 1; }

    const verb = ctx.createConvolver();
    const len = Math.floor(ctx.sampleRate * 1.1), ir = ctx.createBuffer(2, len, ctx.sampleRate);
    for (let c = 0; c < 2; c++) {
      const ch = ir.getChannelData(c);
      let lp = 0;
      for (let i = 0; i < len; i++) { const t = i / len; lp += (d[(i * 3 + c * 7919) % d.length] - lp) * (0.55 - 0.45 * t); ch[i] = lp * (1 - t) ** 3; }
    }
    verb.buffer = ir;

    this.effects.connect(glue);
    this.room.connect(verb).connect(this.effects);
    this.music.connect(this.duck).connect(glue);
    this.ambience.connect(this.duck);
    glue.connect(limit).connect(clip).connect(this.master).connect(ctx.destination);
    this.setVolumes(volumes, 0);
  }

  setVolumes(v: Volumes, ramp = 0.05): void {
    const set = (g: GainNode, x: number): void => { g.gain.setTargetAtTime(Math.max(0, Math.min(1, x)) ** 1.6, this.ctx.currentTime, Math.max(0.001, ramp)); };
    set(this.master, v.master); set(this.effects, v.effects); set(this.music, v.music); set(this.ambience, v.ambience);
  }

  /** Dips music and ambience briefly under a big moment. */
  duckFor(t: number, depth: number, hold: number): void {
    const g = this.duck.gain;
    g.cancelScheduledValues(t);
    g.setTargetAtTime(1 - depth, t, 0.03);
    g.setTargetAtTime(1, t + hold, 0.35);
  }
}

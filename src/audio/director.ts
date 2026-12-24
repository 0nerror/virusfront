import type { AbilityId, FactionId } from '../data/types';
import type { SimEvent } from '../sim/state';
import { DEFAULT_VOLUMES, Mixer, type Volumes } from './mixer';
import { Music } from './music';
import { type CueId, type Placement, Sfx } from './sfx';

/** Where the player is looking. `heard` hides sounds the fog of war should not give away. */
export interface Listener { player: number; x: number; z: number; /** World units from center to screen edge. */ reach: number; heard: (x: number, z: number) => boolean }

const ABILITY_CUE: Record<AbilityId, CueId> = {
  overclock: 'thrust', barrier: 'shield', deep_scan: 'scan', afterburner: 'thrust', containment: 'contain', patch_pulse: 'repair', trace: 'scan',
  sandbox_field: 'contain', purge: 'rail', sinkhole: 'shield', infest: 'infest', encrypt: 'locked', sabotage: 'locked', shroud: 'cloak', stomp: 'hit_heavy', phase_dash: 'thrust',
};

/** Music intensity while nothing is happening: a steady groove rather than silence. */
const CALM = 0.28;

/** Turns simulation events into positioned sound and steers the music. Create it from a user gesture. */
export class AudioDirector {
  readonly mixer: Mixer;
  readonly sfx: Sfx;
  music: Music;
  private heat = 0;
  /** Quietest the arrangement gets. The menu raises it so the theme plays out in full. */
  floor = CALM;

  constructor(readonly ctx: BaseAudioContext, enemy: FactionId = 'system_defense', volumes: Volumes = DEFAULT_VOLUMES) {
    this.mixer = new Mixer(ctx, volumes);
    this.sfx = new Sfx(this.mixer);
    this.music = new Music(this.mixer, enemy);
  }

  /** Browsers only allow sound after a click or key press; call this from that handler. */
  static async unlock(enemy?: FactionId, volumes?: Volumes): Promise<AudioDirector> {
    const ctx = new AudioContext({ latencyHint: 'interactive' });
    if (ctx.state !== 'running') await ctx.resume();
    const d = new AudioDirector(ctx, enemy, volumes);
    d.startAmbience(); d.music.start();
    return d;
  }

  /** Starts the score over in the given enemy's mode. */
  score(enemy: FactionId, floor = CALM): void { this.music.stop(); this.heat = 0; this.floor = floor; this.music = new Music(this.mixer, enemy); this.music.start(); }

  /** Call every frame. */
  update(seconds: number, lookAhead = 0.25): void {
    this.heat = Math.max(0, this.heat - seconds * 0.055);
    this.music.intensity = this.floor + (1 - this.floor) * Math.min(1, this.heat);
    this.music.schedule(this.ctx.currentTime + lookAhead);
  }

  /** Cooling fans, mains hum and drifting air: present, never in front. */
  startAmbience(at = this.ctx.currentTime): void {
    const c = this.ctx, bed = c.createGain();
    bed.gain.setValueAtTime(0, at); bed.gain.linearRampToValueAtTime(0.5, at + 2);
    bed.connect(this.mixer.ambience);
    for (const [f, q, g, pan, rate] of [[210, 0.8, 0.5, -0.4, 0.07], [430, 2.5, 0.22, 0.4, 0.11], [1500, 0.6, 0.05, 0, 0.05]] as const) {
      const s = c.createBufferSource(), b = c.createBiquadFilter(), v = c.createGain(), p = c.createStereoPanner(), lfo = c.createOscillator(), d = c.createGain();
      s.buffer = this.mixer.noise; s.loop = true; b.type = 'bandpass'; b.frequency.value = f; b.Q.value = q; v.gain.value = g; p.pan.value = pan;
      lfo.frequency.value = rate; d.gain.value = g * 0.3; lfo.connect(d).connect(v.gain);
      s.connect(b).connect(v).connect(p).connect(bed); s.start(at); lfo.start(at);
    }
    for (const [f, g] of [[60, 0.05], [120, 0.03], [181, 0.01]] as const) { const o = c.createOscillator(), v = c.createGain(); o.frequency.value = f; v.gain.value = g; o.connect(v).connect(bed); o.start(at); }
  }

  handle(events: readonly SimEvent[], l: Listener): void {
    const at = (x: number, z: number): Placement | null => {
      if (!l.heard(x, z)) return null;
      const dx = x - l.x, dz = z - l.z, d = Math.sqrt(dx * dx + dz * dz);
      // Full level across the view, fading to silence at 2.2 screens.
      return { pan: ((dx - dz) * 0.7071) / l.reach, distance: Math.max(0, Math.min(1, (d / l.reach - 0.6) / 1.6)) };
    };
    const play = (id: CueId, x: number, z: number): void => { const p = at(x, z); if (p) this.sfx.play(id, p); };
    const warm = (x: number, z: number, v: number): void => { const p = at(x, z); if (p) this.heat = Math.min(1.25, this.heat + v * (1 - p.distance * 0.7)); };
    for (const e of events) switch (e.type) {
      case 'fire': play(e.sound, e.x, e.z); warm(e.x, e.z, 0.012); break;
      case 'impact': if (e.splash > 0.9) play('hit_heavy', e.x, e.z); else if (e.sound !== 'claw') play('hit_light', e.x, e.z); break;
      case 'absorbed': play('absorb', e.x, e.z); break;
      case 'death': {
        play(e.building ? 'death_building' : 'death_unit', e.x, e.z); warm(e.x, e.z, e.building ? 0.2 : 0.04);
        if (e.building && at(e.x, e.z)) this.mixer.duckFor(this.ctx.currentTime, 0.45, 0.5);
        break;
      }
      case 'ability': play(ABILITY_CUE[e.ability], e.x, e.z); break;
      case 'telegraph': if (e.owner === l.player) this.sfx.play('telegraph'); break;
      case 'placed': if (e.owner === l.player) this.sfx.play('place'); break;
      case 'constructed': case 'upgraded': if (e.owner === l.player) this.sfx.play('complete'); break;
      case 'trained': if (e.owner === l.player) this.sfx.play('trained'); break;
      case 'researched': if (e.owner === l.player) this.sfx.play('researched'); break;
      case 'deposit': if (e.owner === l.player) this.sfx.play('deposit', { pan: 0, distance: 0 }); break;
      case 'alert': if (e.owner === l.player) { this.sfx.play(e.kind === 'supply' || e.kind === 'idle_worker' ? 'notice' : 'alert'); if (e.kind !== 'supply' && e.kind !== 'idle_worker') this.heat = Math.min(1.25, this.heat + 0.25); } break;
      case 'message': if (e.tone === 'warning') this.sfx.play('notice'); break;
      case 'objective': if (e.done) this.sfx.play('objective'); break;
      case 'wave': this.sfx.play('wave'); this.heat = Math.min(1.25, this.heat + 0.35); break;
      case 'sector': this.sfx.play(e.owner === l.player ? 'complete' : e.was === l.player ? 'alert' : 'notice'); this.heat = Math.min(1.25, this.heat + 0.15); break;
      case 'takeover': this.sfx.play(e.owner === l.player ? 'complete' : 'alert'); this.heat = Math.min(1.25, this.heat + 0.15); break;
      case 'rewrite': this.sfx.play('wave'); this.heat = Math.min(1.25, this.heat + 0.5); break;
      case 'outcome': this.music.stop(); if (e.outcome !== 'playing') this.sfx.play(e.outcome); break;
      case 'locked': case 'depleted': break;
    }
  }
}

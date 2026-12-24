import './ui/style.css';
import { AudioDirector } from './audio/director';
import type { FactionId } from './data/types';
import { Assets } from './render/assets';
import { MISSIONS } from './sim/missions';
import { type GameConfig, Simulation } from './sim/simulation';
import { clock, el } from './ui/dom';
import { Hud } from './ui/hud';
import { Input } from './ui/input';
import { Menus } from './ui/menus';
import { Session } from './ui/session';
import { FACTIONS } from './data/factions';
import { getMap } from './data/maps';
import { TICK_RATE } from './data/balance';
import { loadSettings, markMission, putSave, saveSettings, type SaveSlot } from './ui/storage';

const SPEEDS = [0.5, 1, 1.5, 2, 3], AUTOSAVE = 60, MENU_MUSIC = 0.42;
const viewHost = document.getElementById('view')!, ui = document.getElementById('ui')!;
const settings = loadSettings();

const enemyOf = (c: GameConfig): FactionId => (c.mode === 'skirmish' ? c.enemy : c.mode === 'campaign' ? MISSIONS[c.mission].enemy : 'zero_day');
const describe = (c: GameConfig, tick: number): string => `${c.mode === 'campaign' ? MISSIONS[c.mission].name : c.mode === 'skirmish' ? `${FACTIONS[c.enemy].name}, ${getMap(c.map).name}` : `Survival, ${getMap(c.map).name}`} · ${clock(tick / TICK_RATE)}`;

class App {
  private session: Session | null = null;
  private hud: Hud | null = null;
  private input: Input | null = null;
  private audio: AudioDirector | null = null;
  private unlocking = false;
  /** An AI match playing behind the main menu. */
  private demo = false;
  private last = performance.now();
  private savedTick = 0;
  private ended = false;
  private userPaused = false;
  readonly menus: Menus;

  constructor(private readonly assets: Assets) {
    this.menus = new Menus(assets, {
      settings, start: (c) => this.start(c, Simulation.create(c)), load: (s) => this.load(s), save: (n) => this.save(`s${Date.now()}`, n), restart: () => { const c = this.session!.config; this.start(c, Simulation.create(c)); },
      resume: () => { this.menus.close(); }, quit: () => this.home(), click: () => this.audio?.sfx.play('click'), inGame: () => !this.demo,
      apply: (rebuild) => { saveSettings(settings); this.audio?.mixer.setVolumes(settings.volumes); if (this.session) { const st = this.session.view.stage; st.shakeScale = settings.shake ? 1 : 0; st.setScale(settings.resolution); } if (rebuild) this.rebuild(); },
    });
    ui.append(this.menus.root);
    for (const k of ['pointerdown', 'keydown'] as const) addEventListener(k, () => void this.unlock(), { capture: true });
    addEventListener('resize', () => this.session?.view.stage.resize());
    // The canvas must never scroll the page or zoom it.
    addEventListener('wheel', (e) => { if (e.ctrlKey) e.preventDefault(); }, { passive: false });
    this.home();
    requestAnimationFrame((t) => this.frame(t));
  }

  private async unlock(): Promise<void> {
    if (this.audio) { const c = this.audio.ctx as AudioContext; if (c.state === 'suspended') void c.resume(); return; }
    if (this.unlocking) return;
    this.unlocking = true;
    try { this.audio = await AudioDirector.unlock(this.demo || !this.session ? 'system_defense' : enemyOf(this.session.config), settings.volumes); if (this.demo) this.audio.floor = MENU_MUSIC; } catch { /* No audio device: the game stays silent. */ }
    this.unlocking = false;
  }

  private open(c: GameConfig, sim: Simulation): Session {
    this.close();
    const canvas = el('canvas', { attrs: { 'aria-label': 'Battlefield' } });
    viewHost.replaceChildren(canvas);
    this.session = new Session(canvas, this.assets, sim, c, settings, () => (this.demo ? null : this.audio));
    this.savedTick = sim.world.tick; this.ended = sim.world.state.mode.outcome !== 'playing'; this.userPaused = false;
    return this.session;
  }
  private close(): void { this.input?.dispose(); this.hud?.dispose(); this.session?.dispose(); this.input = null; this.hud = null; this.session = null; }

  private home(): void {
    this.demo = true;
    const c: GameConfig = { mode: 'skirmish', map: 'motherboard_basin', enemy: 'virulence', difficulty: 'normal', seed: Math.floor(Math.random() * 1e6), player: { ai: 'normal' } };
    const sim = Simulation.create(c);
    for (let i = 0; i < 20 * 150; i++) sim.tick();
    const s = this.open(c, sim);
    this.shot.until = 0;
    s.view.reveal = true; s.view.stage.span = 21;
    this.audio?.score('system_defense', MENU_MUSIC);
    this.menus.main();
  }

  private start(c: GameConfig, sim: Simulation): void {
    this.demo = false;
    this.menus.close();
    const s = this.open(c, sim);
    this.attach(s);
    this.audio?.score(enemyOf(c));
  }
  private attach(s: Session): void {
    const hud = (this.hud = new Hud(s, this.assets, { edgeScroll: () => settings.edgeScroll, openMenu: () => this.menus.pause(), togglePause: () => this.togglePause(), changeSpeed: (d) => this.changeSpeed(d) }));
    ui.prepend(hud.root);
    s.onNotice = (t) => hud.say(t);
    s.onEvents = (e) => { hud.handle(e); for (const x of e) if (x.type === 'outcome' && x.outcome !== 'playing') this.finish(x.outcome === 'victory'); };
    this.input = new Input(s, {
      settings, hotkey: (k) => hud.hotkey(k), openMenu: () => { if (!this.ended) this.menus.pause(); }, togglePause: () => this.togglePause(), changeSpeed: (d) => this.changeSpeed(d), blocked: () => this.menus.open,
      toggleMinimap: () => hud.root.classList.toggle('big-map'), recentAlert: () => { if (s.lastAlert) s.lookAt(s.lastAlert.x, s.lastAlert.z); else hud.say('No alerts yet'); },
    }, hud.root);
    hud.refresh(true);
  }
  private togglePause(): void { this.userPaused = !this.userPaused; }
  private changeSpeed(d: number): void { const s = this.session!; s.speed = SPEEDS[Math.max(0, Math.min(SPEEDS.length - 1, SPEEDS.indexOf(s.speed) + d))]; }

  private finish(won: boolean): void {
    this.ended = true;
    const s = this.session!;
    if (won && s.config.mode === 'campaign') markMission(s.config.mission);
    // Let the last explosion play before the summary covers it.
    setTimeout(() => { if (this.session === s) this.menus.end(s.world.state); }, 2600);
  }

  private load(slot: SaveSlot): void { const sim = Simulation.load(slot.data); this.start(slot.config, sim); }
  private async save(id: string, name: string): Promise<void> {
    const s = this.session;
    if (!s) return;
    await putSave({ id, name, detail: describe(s.config, s.world.tick), savedAt: Date.now(), config: s.config, data: s.sim.save() });
  }

  /** Graphics quality changes need a new WebGL context; the match itself carries on. */
  private rebuild(): void {
    const s = this.session!, t = s.view.stage.target.clone(), span = s.view.stage.span, groups = s.groups, speed = s.speed, paused = this.userPaused, saved = this.savedTick, ended = this.ended;
    const n = this.open(s.config, s.sim);
    n.groups = groups; n.speed = speed; this.userPaused = paused; this.savedTick = saved; this.ended = ended;
    n.view.stage.target.copy(t); n.view.stage.span = span;
    if (this.demo) n.view.reveal = true; else this.attach(n);
  }

  private shot = { x: 0, z: 0, until: 0 };
  /** Menu camera: glides between armies and bases of the background match. */
  private tour(s: Session, dt: number, now: number): void {
    const t = s.view.stage.target;
    if (now > this.shot.until) {
      const armed = [...s.world.state.units.values()].filter((u) => u.orders.some((o) => o.type === 'attack' || o.type === 'attack_move')), bases = [...s.world.state.buildings.values()];
      const from = armed.length > 5 && Math.random() < 0.6 ? armed : bases, e = from[Math.floor(Math.random() * from.length)];
      if (e) {
        // Shifted so the subject sits to the right of the menu.
        const first = this.shot.until === 0;
        this.shot = { x: e.x - 4, z: e.z + 4, until: now + 14000 };
        if (first) t.set(this.shot.x, 0, this.shot.z);
      }
    }
    const k = 1 - Math.exp(-dt * 0.35);
    t.x += (this.shot.x - t.x) * k; t.z += (this.shot.z - t.z) * k;
  }

  private frame(now: number): void {
    requestAnimationFrame((t) => this.frame(t));
    const dt = Math.max(0, Math.min(0.1, (now - this.last) / 1000)), s = this.session;
    this.last = now;
    if (!s) return;
    if (this.demo) {
      this.tour(s, dt, now);
      if (s.world.state.mode.outcome !== 'playing') { this.home(); return; }
    }
    s.paused = !this.demo && (this.menus.open || this.userPaused);
    this.input?.update(dt);
    s.frame(dt);
    if (this.hud) {
      this.hud.refresh(); this.hud.aim(this.input!.pointer.x, this.input!.pointer.y);
      this.hud.root.classList.toggle('paused', this.userPaused && !this.menus.open);
    }
    this.audio?.update(dt);
    if (!this.demo && !this.ended && !s.paused && s.world.tick - this.savedTick > AUTOSAVE * TICK_RATE) { this.savedTick = s.world.tick; this.save('auto', 'Autosave').catch(() => {}); }
  }
  /** For browser tests: plays `seconds` at once, with the usual event handling. */
  skip(seconds: number): void {
    const s = this.session!, v = s.view;
    for (let i = 0; i < seconds * TICK_RATE && s.world.state.mode.outcome === 'playing'; i++) { v.beforeTick(); const e = s.sim.tick(); v.afterTick(); v.handle(e); s.onEvents(e); }
    this.hud?.refresh(true);
  }
  /** For browser tests. */
  get debug() { return { session: this.session, hud: this.hud, audio: this.audio, settings }; }
}

const loading = el('div', { class: 'loading' }, el('h1', { text: 'SILICON SIEGE' }), el('div', { class: 'bar' }, el('i')), el('p', { text: 'Loading the board' }));
ui.append(loading);
try {
  if (!document.createElement('canvas').getContext('webgl2')) throw new Error('This browser or graphics driver does not support WebGL 2, which the game needs.');
  const assets = await Assets.load((d, t) => { (loading.querySelector('i') as HTMLElement).style.width = `${(d / t) * 100}%`; });
  const app = new App(assets);
  loading.remove();
  (window as unknown as { virusfront: App }).virusfront = app;
  document.body.dataset.ready = '1';
} catch (e) {
  loading.querySelector('p')!.textContent = `Could not start: ${(e as Error).message}`;
  loading.classList.add('failed');
  document.body.dataset.error = String(e);
}

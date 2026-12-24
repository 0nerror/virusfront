import { FACTIONS } from '../data/factions';
import { TICK_RATE } from '../data/balance';
import { getMap } from '../data/maps';
import type { FactionId } from '../data/types';
import type { Assets } from '../render/assets';
import { MISSION_IDS, MISSIONS, type MissionId } from '../sim/missions';
import type { GameConfig } from '../sim/simulation';
import type { Difficulty, GameState } from '../sim/state';
import { clock, el } from './dom';
import { deleteSave, listSaves, missionsDone, type SaveSlot, type Settings } from './storage';

export interface MenuHost {
  settings: Settings;
  start(c: GameConfig): void;
  load(s: SaveSlot): void;
  save(name: string): Promise<void>;
  /** Applies changed settings at once. */
  apply(rebuildView: boolean): void;
  restart(): void; resume(): void; quit(): void;
  click(): void;
  inGame(): boolean;
}
const MAPS = ['motherboard_basin', 'cache_corridor', 'heap_exchange', 'vault_district', 'origin_chamber'];
const ENEMIES: FactionId[] = ['virulence', 'lockdown', 'phantom', 'zero_day'];
const newSeed = (): number => Math.floor(Math.random() * 2 ** 31);

const KEYS: [string, string][] = [
  ['Left click / drag', 'Select one / a box'], ['Double click', 'Select that type on screen'], ['Shift + click', 'Add or remove'], ['Right click', 'Move, attack, mine, build, repair or rally'],
  ['Shift + order', 'Queue it after the current orders'], ['A', 'Attack-move'], ['S / D', 'Stop / hold position'], ['V / R', 'Move / repair'], ['Q W E T F', 'Unit abilities'],
  ['B', 'Build structures'], ['G', 'Next production structure'], ['H', 'Headquarters'], ['I', 'Next idle Data Miner'], ['Space', 'Jump to the latest alert'],
  ['1 to 9', 'Recall a group; again to jump there'], ['Ctrl or Alt + number', 'Set a group (some browsers keep Ctrl for tabs)'], ['Shift + number', 'Add to a group'],
  ['Arrows, screen edge, middle drag', 'Move the view'], ['Wheel', 'Zoom'], ['M', 'Enlarge the minimap'], ['P', 'Pause; orders still work'], ['+ / −', 'Game speed'], ['Esc', 'Cancel, or open the menu'],
];

/** Full-screen dialogs. One is open at a time. */
export class Menus {
  readonly root = el('div', { class: 'menus' });
  private back: (() => void) | null = null;
  constructor(private readonly assets: Assets, private readonly host: MenuHost) {
    this.root.addEventListener('keydown', (e) => { if (e.key === 'Escape' && this.back) { e.stopPropagation(); this.back(); } });
  }
  get open(): boolean { return this.root.childElementCount > 0; }
  close(): void { this.root.replaceChildren(); this.root.className = 'menus'; this.back = null; }

  private show(cls: string, back: (() => void) | null, ...body: (Node | string)[]): void {
    const box = el('div', { class: `dialog panel ${cls}`, attrs: { role: 'dialog', 'aria-modal': 'true', tabindex: '-1' } }, ...body);
    this.root.className = `menus on ${cls}`;
    this.root.replaceChildren(box);
    this.back = back;
    (box.querySelector<HTMLElement>('.primary') ?? box).focus({ preventScroll: true });
  }
  private button(label: string, run: () => void, cls = ''): HTMLButtonElement { return el('button', { class: `btn ${cls}`, text: label, on: { click: () => { this.host.click(); run(); } } }); }
  private title(t: string, sub = ''): HTMLElement { return el('header', {}, el('h1', { text: t }), ...(sub ? [el('p', { text: sub })] : [])); }

  main(): void {
    const continueSlot = el('div');
    this.show('main', null,
      el('header', { class: 'logo' }, el('h1', { text: 'VIRUSFRONT' }), el('p', { text: 'System Under Siege' })),
      el('nav', {}, continueSlot, this.button('Campaign', () => this.campaign(), 'primary'), this.button('Skirmish', () => this.skirmish()), this.button('Survival', () => this.survival()),
        this.button('Load game', () => void this.saves(false, () => this.main())), this.button('Settings', () => this.settings(() => this.main())), this.button('Controls', () => this.help(() => this.main()))));
    void listSaves().then((l) => { if (l[0] && continueSlot.isConnected) continueSlot.replaceWith(this.button(`Continue: ${l[0].detail}`, () => this.host.load(l[0]))); }).catch(() => {});
  }

  private choice<T extends string>(label: string, options: { value: T; label: string; detail?: string; img?: string; color?: string }[], initial: T, change: (v: T) => void): HTMLElement {
    const row = el('div', { class: 'choices', attrs: { role: 'radiogroup', 'aria-label': label } });
    for (const o of options) {
      const b = el('button', { class: 'choice', attrs: { role: 'radio', 'aria-checked': String(o.value === initial) }, on: { click: () => { this.host.click(); for (const c of row.children) c.setAttribute('aria-checked', String(c === b)); change(o.value); } } },
        ...(o.img ? [el('img', { attrs: { src: o.img, alt: '' } })] : []), el('b', { text: o.label }), ...(o.detail ? [el('span', { text: o.detail })] : []));
      if (o.color) b.style.setProperty('--tone', o.color);
      row.append(b);
    }
    return el('section', {}, el('h3', { text: label }), row);
  }
  private difficulty(set: (d: Difficulty) => void, initial: Difficulty = 'normal'): HTMLElement {
    return this.choice<Difficulty>('Difficulty', [{ value: 'easy', label: 'Easy', detail: 'Slow, small attacks' }, { value: 'normal', label: 'Normal', detail: 'Scouts, expands, counters' }, { value: 'hard', label: 'Hard', detail: 'Fast economy, constant pressure' }], initial, set);
  }

  campaign(pick?: MissionId): void {
    const done = missionsDone(), id = pick ?? MISSION_IDS.find((k) => !done.includes(k)) ?? MISSION_IDS[0], m = MISSIONS[id], home = (): void => this.main(), won = done.includes(id);
    let difficulty: Difficulty = won || !m.training ? 'normal' : 'easy', training = m.training && !won;
    this.show('brief', home, this.title(m.name, `Arc ${['I', 'II', 'III', 'IV'][m.arc - 1]} · ${getMap(m.map).name}${won ? ' · Completed' : ''}`),
      this.choice<MissionId>('Mission', MISSION_IDS.map((k) => ({ value: k, label: MISSIONS[k].name, detail: done.includes(k) ? 'Completed' : MISSIONS[k].training ? 'Start here if you are new' : `Against ${FACTIONS[MISSIONS[k].enemy].name}` })), id, (k) => { if (k !== id) { this.campaign(k); this.root.querySelector<HTMLElement>('[aria-checked="true"]')?.focus(); } }),
      el('div', { class: 'briefing' }, el('img', { attrs: { src: this.assets.portrait(FACTIONS[m.enemy].core), alt: FACTIONS[m.enemy].name } }), el('div', {}, el('p', { text: m.briefing }), el('ul', {}, ...m.points.map((t) => el('li', { text: t }))))),
      ...(m.training ? [this.choice<'on' | 'off'>('Guided training', [{ value: 'on', label: 'Teach me', detail: 'Camera, selecting, moving, building and fighting, step by step' }, { value: 'off', label: 'Skip training', detail: 'I have played strategy games before' }], training ? 'on' : 'off', (v) => { training = v === 'on'; })] : []),
      this.difficulty((d) => { difficulty = d; }, difficulty),
      el('footer', {}, this.button('Back', home), this.button('Start mission', () => this.host.start({ mode: 'campaign', mission: id, difficulty, seed: newSeed(), training }), 'primary')));
  }
  skirmish(): void {
    let enemy: FactionId = 'virulence', map = MAPS[0], difficulty: Difficulty = 'normal';
    const home = (): void => this.main();
    this.show('setup', home, this.title('Skirmish', 'You command System Defense. Destroy every enemy core.'),
      this.choice<FactionId>('Opponent', ENEMIES.map((f) => ({ value: f, label: FACTIONS[f].name, detail: FACTIONS[f].tagline, img: this.assets.portrait(FACTIONS[f].core), color: `#${FACTIONS[f].color.toString(16).padStart(6, '0')}` })), enemy, (v) => { enemy = v; }),
      this.choice('Map', MAPS.map((id) => ({ value: id, label: getMap(id).name, detail: getMap(id).description })), map, (v) => { map = v; }),
      this.difficulty((d) => { difficulty = d; }),
      el('footer', {}, this.button('Back', home), this.button('Start', () => this.host.start({ mode: 'skirmish', map, enemy, difficulty, seed: newSeed() }), 'primary')));
  }
  survival(): void {
    let map = MAPS[0];
    const home = (): void => this.main();
    this.show('setup', home, this.title('Survival', 'Waves from every faction, each larger than the last. The first arrives at 2:30.'),
      this.choice('Map', MAPS.map((id) => ({ value: id, label: getMap(id).name, detail: getMap(id).description })), map, (v) => { map = v; }),
      el('footer', {}, this.button('Back', home), this.button('Start', () => this.host.start({ mode: 'survival', map, seed: newSeed() }), 'primary')));
  }

  pause(): void {
    const resume = (): void => this.host.resume(), again = (): void => this.pause();
    this.show('pause', resume, this.title('Paused'), el('nav', {}, this.button('Resume', resume, 'primary'), this.button('Save game', () => void this.saves(true, again)), this.button('Load game', () => void this.saves(false, again)),
      this.button('Settings', () => this.settings(again)), this.button('Controls', () => this.help(again)), this.button('Restart', () => this.confirm('Restart this match?', 'Unsaved progress is lost.', 'Restart', () => this.host.restart(), again)),
      this.button('Quit to main menu', () => this.confirm('Quit to the main menu?', 'Unsaved progress is lost.', 'Quit', () => this.host.quit(), again))));
  }
  private confirm(t: string, sub: string, yes: string, run: () => void, back: () => void): void {
    this.show('pause', back, this.title(t, sub), el('footer', {}, this.button('Cancel', back), this.button(yes, run, 'primary')));
  }

  async saves(saving: boolean, back: () => void): Promise<void> {
    const list = el('div', { class: 'saves' }), problem = el('p', { class: 'problem' });
    const fill = async (): Promise<void> => {
      let slots: SaveSlot[];
      try { slots = await listSaves(); } catch { problem.textContent = 'This browser is blocking storage, so games cannot be saved.'; return; }
      list.replaceChildren(...slots.map((s) => el('div', { class: 'save' }, el('div', {}, el('b', { text: s.name }), el('span', { text: `${s.detail} · ${new Date(s.savedAt).toLocaleString()}` })),
        this.button('Load', () => { try { this.host.load(s); } catch (e) { problem.textContent = (e as Error).message; } }), this.button('Delete', () => void deleteSave(s.id).then(fill)))));
      if (!slots.length) list.append(el('p', { text: 'No saved games yet.' }));
    };
    const name = el('input', { attrs: { type: 'text', maxlength: '40', 'aria-label': 'Save name', value: `Save ${new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}` } });
    const store = (): void => { this.host.save(name.value.trim() || 'Save').then(fill).catch((e: Error) => { problem.textContent = `Could not save: ${e.message}`; }); };
    this.show('setup', back, this.title(saving ? 'Save game' : 'Load game', 'Stored in this browser. A match also saves itself every minute.'), ...(saving ? [el('div', { class: 'save-new' }, name, this.button('Save', store, 'primary'))] : []), problem, list, el('footer', {}, this.button('Back', back)));
    await fill();
  }

  settings(back: () => void): void {
    const s = this.host.settings;
    const slider = (label: string, get: () => number, set: (v: number) => void, max = 1, min = 0): HTMLElement => {
      const out = el('output', { text: `${Math.round(get() * 100)}%` });
      const i = el('input', { attrs: { type: 'range', min: String(min), max: String(max), step: '0.05', value: String(get()) }, on: { input: () => { set(+i.value); out.textContent = `${Math.round(+i.value * 100)}%`; this.host.apply(false); } } });
      return el('label', { class: 'field' }, el('span', { text: label }), i, out);
    };
    const check = (label: string, k: 'edgeScroll' | 'healthBars' | 'shake'): HTMLElement => { const i = el('input', { attrs: { type: 'checkbox' }, on: { change: () => { s[k] = i.checked; this.host.apply(false); } } }); i.checked = s[k]; return el('label', { class: 'field' }, el('span', { text: label }), i); };
    this.show('setup', back, this.title('Settings'),
      el('section', {}, el('h3', { text: 'Sound' }), slider('Master', () => s.volumes.master, (v) => { s.volumes.master = v; }), slider('Effects', () => s.volumes.effects, (v) => { s.volumes.effects = v; }), slider('Music', () => s.volumes.music, (v) => { s.volumes.music = v; }), slider('Ambience', () => s.volumes.ambience, (v) => { s.volumes.ambience = v; })),
      this.choice('Graphics', [{ value: 'low' as const, label: 'Low', detail: 'No shadows or glow' }, { value: 'medium' as const, label: 'Medium', detail: 'Shadows and glow' }, { value: 'high' as const, label: 'High', detail: 'Full resolution' }], s.quality, (v) => { s.quality = v; this.host.apply(true); }),
      slider('Render resolution', () => s.resolution, (v) => { s.resolution = v; }, 1, 0.25),
      el('section', {}, el('h3', { text: 'Play' }), check('Scroll at the screen edge', 'edgeScroll'), slider('Scroll speed', () => s.scrollSpeed, (v) => { s.scrollSpeed = v; }, 2, 0.4), check('Health bars on damaged units', 'healthBars'), check('Screen shake', 'shake')),
      el('footer', {}, this.button('Done', back, 'primary')));
  }
  help(back: () => void): void {
    this.show('setup', back, this.title('Controls'), el('dl', { class: 'keys' }, ...KEYS.flatMap(([k, v]) => [el('dt', {}, el('kbd', { text: k })), el('dd', { text: v })])), el('footer', {}, this.button('Done', back, 'primary')));
  }

  end(state: GameState): void {
    const won = state.mode.outcome === 'victory', p = state.players[0].stats, m = state.mode;
    const next = won && m.id === 'campaign' ? MISSION_IDS[MISSION_IDS.indexOf(m.mission as MissionId) + 1] : undefined;
    const row = (k: string, v: number | string): Node[] => [el('dt', { text: k }), el('dd', { text: String(v) })];
    const sub = m.id === 'survival' ? `The kernel held for ${m.wave} waves.` : won ? (m.id === 'campaign' && !next ? 'The campaign is complete.' : 'The board is clean.') : m.flags.overwrite >= 100 ? 'Phantom has overwritten the heap.' : m.flags.failed ? 'Too few key fragments were left to open the vault.' : m.flags.field ? 'The field squad was lost before it reached the base.' : 'The last kernel has gone dark.';
    this.show(won ? 'pause victory' : 'pause defeat', null, this.title(m.id === 'survival' ? 'Kernel lost' : won ? 'Victory' : 'Defeat', sub),
      ...(won && m.id === 'campaign' ? [el('p', { class: 'epilogue', text: MISSIONS[m.mission as MissionId].ending })] : []),
      el('dl', { class: 'score' }, ...row('Time', clock(m.endedAt / TICK_RATE)), ...row('CPU mined', Math.floor(p.cpuMined)), ...row('DATA mined', Math.floor(p.dataMined)), ...row('Units trained', p.unitsBuilt), ...row('Units lost', p.unitsLost), ...row('Enemies destroyed', p.kills), ...row('Structures built', p.buildingsBuilt), ...row('Structures lost', p.buildingsLost), ...row('Structures razed', p.buildingsRazed)),
      el('footer', {}, this.button('Main menu', () => this.host.quit()), this.button('Play again', () => this.host.restart(), next ? '' : 'primary'), ...(next ? [this.button('Next mission', () => { this.host.quit(); this.campaign(next); }, 'primary')] : [])));
  }
}

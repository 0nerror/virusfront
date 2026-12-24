import { BUILDINGS } from '../data/buildings';
import type { BuildingId } from '../data/types';
import { UNITS } from '../data/units';
import { buildProblem, type Command } from '../sim/commands';
import { LESSONS, type LessonId, practiceTarget } from '../sim/missions';
import type { Unit } from '../sim/state';
import { el, text, toggle } from './dom';
import { ME, type Session } from './session';

type Gesture = 'move' | 'left' | 'right' | 'drag' | 'wheel' | 'none';
interface Point { x: number; z: number; r: number }
/** What the player should do right now. `text` marks keys as [H]. */
interface Now { text: string; gesture?: Gesture; keys?: string; points?: Point[]; /** Label of a command button to highlight. */ button?: string; note?: string }
interface Lesson { title: string; now(t: Tutorial): Now; done(t: Tutorial): boolean }

const isWorker = (u: Unit): boolean => UNITS[u.def].traits.includes('worker');
const at = (list: { x: number; z: number }[], r: number): Point[] => list.map((e) => ({ x: e.x, z: e.z, r }));

/** The same four sub-steps teach every structure: pick a miner, open the list, choose, place. */
function build(t: Tutorial, def: BuildingId, why: string): Now {
  const { s, w } = t, d = BUILDINGS[def], site = [...w.state.buildings.values()].find((b) => b.owner === ME && b.def === def), hasMiner = s.units().some(isWorker);
  const coming = !!site && !site.builders && t.miners().some((u) => u.orders.some((o) => o.type === 'build' && o.building === site.id));
  if (coming) return { text: 'Your miner is walking to the site and will start building when it arrives.', gesture: 'none', points: at([site], d.size * 0.7) };
  if (site) return { text: site.builders ? 'Your miner is building it. To go faster, select more miners and right-click the site.' : 'Nobody is working on it. Select a Data Miner and right-click the site.', gesture: site.builders ? 'none' : 'right', points: at([site], d.size * 0.7), note: `${Math.floor(site.progress * 100)}% complete` };
  if (s.mode.type === 'build' && s.mode.def === def) return { text: 'Move the outline to open ground beside your kernel. Green means it fits. Left-click to place it.', gesture: 'left', note: 'Keep the path between your kernel and the nodes clear.' };
  const short = buildProblem(w, ME, def);
  if (short) return { text: `${why} It costs ${d.cost.cpu} CPU. Your miners are bringing more in.`, gesture: 'none', note: short };
  if (!hasMiner) return { text: `${why} Miners do the building: left-click a Data Miner.`, gesture: 'left', points: at(t.miners(), 0.8) };
  if (!s.buildMenu) return { text: 'Press [B] to open the list of structures, or click the Build button at the bottom right.', keys: 'B', gesture: 'left', button: 'Build' };
  return { text: `Click ${d.name}. Hover over any button to read what it does and what it costs.`, gesture: 'left', button: d.name };
}

const L: Record<LessonId, Lesson> = {
  look: {
    title: 'Look around',
    now: (t) => ({ text: t.edge ? 'You see the board from above. Push the mouse against any edge of the screen, or hold the arrow keys, to move the view.' : 'You see the board from above. Hold the arrow keys to move the view.', gesture: t.edge ? 'move' : 'none', keys: '← ↑ ↓ →' }),
    done: (t) => t.panned > 9,
  },
  zoom: { title: 'Zoom', now: () => ({ text: 'Roll the mouse wheel to zoom in and out. On a trackpad, slide two fingers.', gesture: 'wheel' }), done: (t) => t.zoomed > 0.25 },
  home: {
    title: 'Find your base',
    now: (t) => ({ text: 'Press [H] to jump to your Command Kernel. It is the heart of your base: protect it. The map at the bottom left shows the whole board, and clicking it takes you there.', keys: 'H', points: at(t.w.cores(ME, false), 3.2) }),
    done: (t) => { const c = t.w.cores(ME, false)[0], v = t.s.view.stage.target; return !!c && t.s.selected[0] === c.id && Math.hypot(v.x - c.x, v.z - c.z) < 6; },
  },
  select: {
    title: 'Select one unit',
    now: (t) => ({ text: 'Data Miners are your workers. Left-click one to select it. A bright ring appears under it, and its details show at the bottom.', gesture: 'left', points: at(t.miners(), 0.8) }),
    done: (t) => { const u = t.s.units(); return u.length === 1 && isWorker(u[0]); },
  },
  box: {
    title: 'Select several units',
    now: (t) => ({ text: 'Hold the left mouse button, drag a box across several miners, then let go.', gesture: 'drag', points: at(t.miners(), 0.8), note: 'Also handy: double-click a unit to select all of its type. Shift-click adds or removes one.' }),
    done: (t) => t.s.units().filter(isWorker).length >= 2,
  },
  move: {
    title: 'Move',
    now: (t) => (t.s.units().length ? { text: 'Right-click an empty piece of ground. Everyone you selected walks there.', gesture: 'right', note: 'No right button? On most trackpads, click with two fingers.' } : { text: 'First select some miners again: drag a box over them.', gesture: 'drag', points: at(t.miners(), 0.8) }),
    done: (t) => t.issued('move'),
  },
  gather: {
    title: 'Mine CPU',
    now: (t) => (t.s.units().some(isWorker) ? { text: 'Those miners stopped working to walk. With them selected, right-click a Processor Node. They carry CPU to your kernel on their own, trip after trip.', gesture: 'right', points: at(t.nodes(), 1.5), note: 'CPU pays for everything. Your balance is at the top left.' } : { text: 'Select your miners again, then right-click a Processor Node.', gesture: 'drag', points: at(t.miners(), 0.8) }),
    done: (t) => t.issued('gather'),
  },
  train: {
    title: 'Train a unit',
    now: (t) => { const c = t.w.cores(ME)[0]; return c && t.s.selected[0] === c.id ? { text: 'Click the Data Miner button, or press [Q], to train another worker. More miners mean more CPU.', gesture: 'left', keys: 'Q', button: 'Data Miner', note: 'The letter on each button is its shortcut.' } : { text: 'Structures work the same way as units. Left-click your Command Kernel to select it.', gesture: 'left', points: at(t.w.cores(ME, false), 3.2) }; },
    done: (t) => t.issued('train'),
  },
  factory: { title: 'Build a Packet Factory', now: (t) => build(t, 'packet_factory', 'A Packet Factory trains fighters.'), done: (t) => t.w.ownedBuildings(ME, 'packet_factory').length > 0 },
  relay: { title: 'Build a Network Relay', now: (t) => build(t, 'network_relay', 'Every unit uses Bandwidth, the third number at the top left. A Network Relay raises the limit.'), done: (t) => t.w.ownedBuildings(ME, 'network_relay').length > 0 },
  squad: {
    title: 'Train three fighters',
    now: (t) => {
      const f = t.w.ownedBuildings(ME, 'packet_factory'), n = t.fighters().length, queued = f.reduce((k, b) => k + b.queue.length, 0), note = `${n} of 3 ready${queued ? `, ${queued} in training` : ''}`;
      if (n + queued >= 3) return { text: 'They are on their way. New units appear beside the factory. Right-click the ground with a factory selected to choose where they gather.', gesture: 'none', note };
      return f.some((b) => b.id === t.s.selected[0]) ? { text: 'Press [Q] three times, or click Spam Blocker three times. The factory trains them one after another.', keys: 'Q', gesture: 'left', button: 'Spam Blocker', note } : { text: 'Left-click your Packet Factory, or press [G] to jump to it.', keys: 'G', gesture: 'left', points: at(f, 2.8), note };
    },
    done: (t) => t.fighters().length >= 3,
  },
  group: {
    title: 'Make a group',
    now: (t) => {
      if (t.squadGroup() > 0) return { text: `Group ${t.squadGroup()} is set. Press [${t.squadGroup()}] to select them at any moment, wherever you are looking. Press it twice to jump to them.`, keys: String(t.squadGroup()) };
      return t.s.units().filter((u) => !isWorker(u)).length >= 2 ? { text: 'Hold [Alt] and press [1]. That saves these fighters as group 1.', keys: 'Alt + 1' } : { text: 'Drag a box over your fighters to select them all.', gesture: 'drag', points: at(t.fighters(), 0.8) };
    },
    done: (t) => t.squadGroup() > 0 && t.s.recalls > t.recalls0,
  },
  target: {
    title: 'Attack a target',
    now: (t) => {
      const p = practiceTarget(t.w), points = p ? at([p], 1.8) : [];
      return t.s.units().some((u) => !isWorker(u)) ? { text: 'A corrupted relay stands just outside your base, marked on the map. Right-click it to attack it.', gesture: 'right', points, note: 'Anything outlined in the enemy color can be attacked this way.' } : { text: 'Select your fighters: press [1], or drag a box over them.', keys: '1', gesture: 'drag', points: at(t.fighters(), 0.8) };
    },
    done: (t) => t.staged() && !practiceTarget(t.w),
  },
  defend: {
    title: 'Fight off an attack',
    now: (t) => {
      const foes = [...t.w.state.units.values()].filter((u) => u.owner !== ME && u.tag === 'probe' && t.w.canSee(ME, u)), points = at(foes, 0.9);
      if (t.s.mode.type === 'attack') return { text: 'Now left-click the ground beyond the enemy.', gesture: 'left', points };
      return t.s.units().some((u) => !isWorker(u)) ? { text: 'Worms are crossing the bridge to the east! Press [A], then left-click the ground in front of them. Your fighters advance and shoot everything they meet.', keys: 'A', gesture: 'left', points, button: 'Attack', note: 'A plain right-click on the ground only walks. Use A whenever there may be a fight.' } : { text: 'Worms are coming! Select your fighters: press [1], or drag a box over them.', keys: '1', gesture: 'drag', points: at(t.fighters(), 0.8) };
    },
    done: (t) => t.staged() && ![...t.w.state.units.values()].some((u) => u.tag === 'probe'),
  },
  repair: {
    title: 'Repair the damage',
    now: (t) => {
      const hurt = t.w.ownedBuildings(ME).filter((b) => b.hp < b.maxHp);
      return t.s.units().some(isWorker) ? { text: 'Right-click the damaged structure. The miner repairs it for a little CPU.', gesture: 'right', points: at(hurt, 2.2) } : { text: 'One of your structures is damaged. Left-click a Data Miner to fix it.', gesture: 'left', points: at(t.miners(), 0.8) };
    },
    done: (t) => t.staged() && (t.issued('repair') || !t.w.ownedBuildings(ME).some((b) => b.hp < b.maxHp)),
  },
  finish: {
    title: 'You are ready',
    now: () => ({ text: 'The mission starts now. Your objectives appear here, and an amber ring on the map shows where to go. Keep training miners and fighters while you play.', note: '[Space] jumps to the latest alert. [P] pauses, and orders still work. [S] stops units. Hold Shift to queue orders. Menu, Controls lists every key.' }),
    done: () => false,
  },
};

const GESTURE: Record<Gesture, string> = { move: 'Move to the edge', left: 'Left click', right: 'Right click', drag: 'Hold left and drag', wheel: 'Roll the wheel', none: '' };

/** Coach panel for people new to the genre. It watches what the player does and moves on when a step is really done. */
export class Tutorial {
  readonly root = el('section', { class: 'coach panel', attrs: { 'aria-live': 'polite' } });
  panned = 0; zoomed = 0; recalls0 = 0;
  private index = -1;
  private from = 0;
  private cam = { x: 0, z: 0, span: 0 };
  private doneAt = 0;
  private lit: Element | null = null;
  private shown = '';
  private readonly count = el('small'); private readonly title = el('h2'); private readonly body = el('p'); private readonly note = el('p', { class: 'note' });
  private readonly how = el('div', { class: 'how' }); private readonly mouse = el('div', { class: 'mouse' }, el('i'), el('i'), el('b')); private readonly gesture = el('span'); private readonly keys = el('kbd');
  private readonly bar = el('i'); private readonly skip: HTMLButtonElement; private readonly end: HTMLButtonElement;

  constructor(readonly s: Session, private readonly edgeScroll: () => boolean) {
    const small = (label: string, run: () => void): HTMLButtonElement => el('button', { class: 'small', text: label, on: { click: () => { s.cue('click'); run(); } } });
    this.skip = small('Skip step', () => this.go(this.index + 1)); this.end = small('End training', () => this.go(-1));
    this.how.append(this.mouse, this.gesture, this.keys);
    this.root.append(el('header', {}, el('h3', { text: 'Training' }), this.count), el('div', { class: 'bar' }, this.bar), this.title, this.body, this.how, this.note, el('footer', {}, this.end, this.skip));
    this.begin(this.w.state.mode.flags.lesson);
  }
  get w() { return this.s.world; }
  get edge(): boolean { return this.edgeScroll(); }
  get active(): boolean { return this.w.state.mode.flags.training === 1 && this.index >= 0; }
  miners(): Unit[] { return [...this.w.state.units.values()].filter((u) => u.owner === ME && isWorker(u)); }
  fighters(): Unit[] { return [...this.w.state.units.values()].filter((u) => u.owner === ME && !isWorker(u)); }
  nodes(): { x: number; z: number }[] { const c = this.w.cores(ME, false)[0]; return c ? [...this.w.state.nodes.values()].filter((n) => n.def === 'processor_node' && Math.hypot(n.x - c.x, n.z - c.z) < 14) : []; }
  /** Whether the player has given this order since the step began. */
  issued(type: Command['type']): boolean { return this.s.sim.log.slice(this.from).some((e) => e.owner === ME && e.command.type === type); }
  /** The mission has prepared the scene for this step. */
  staged(): boolean { return this.w.state.mode.flags.staged === this.index; }
  squadGroup(): number { return this.s.groups.findIndex((g) => g.filter((id) => { const u = this.w.state.units.get(id); return u && !isWorker(u); }).length >= Math.min(2, this.fighters().length || 1)); }

  private begin(i: number): void {
    const st = this.s.view.stage;
    this.index = i; this.from = this.s.sim.log.length; this.panned = this.zoomed = 0; this.recalls0 = this.s.recalls; this.doneAt = 0; this.shown = '';
    this.cam = { x: st.target.x, z: st.target.z, span: st.span };
  }
  private go(i: number): void {
    if (i >= LESSONS.length) i = -1;
    this.s.sim.issue(ME, { type: 'training', lesson: i });
    this.begin(i);
    if (i < 0) this.clear();
  }
  private clear(): void { this.s.guide = []; this.lit?.classList.remove('guide'); this.lit = null; }

  update(hud: HTMLElement): void {
    toggle(this.root, 'on', this.active); toggle(hud, 'training', this.active);
    if (!this.active) { if (this.lit) this.clear(); return; }
    const st = this.s.view.stage, dx = st.target.x - this.cam.x, dz = st.target.z - this.cam.z;
    this.panned += Math.min(3, Math.hypot(dx, dz)); this.zoomed += Math.abs(Math.log(st.span / this.cam.span));
    this.cam = { x: st.target.x, z: st.target.z, span: st.span };
    const id = LESSONS[this.index], lesson = L[id], now = performance.now();
    if (!this.doneAt && lesson.done(this)) { this.doneAt = now; this.s.cue('objective'); }
    toggle(this.root, 'done', this.doneAt > 0);
    if (this.doneAt) {
      this.clear();
      if (now - this.doneAt > 1100) this.go(this.index + 1);
      return;
    }
    const n = lesson.now(this), points = n.points ?? [];
    this.s.guide = points;
    const rect = st.canvas.getBoundingClientRect(), onScreen = points.some((p) => { const q = st.project(p.x, 0, p.z); return q.x > rect.left && q.x < rect.right && q.y > rect.top && q.y < rect.bottom; });
    const note = points.length && !onScreen ? 'It is off screen. Click the glowing mark on the map at the bottom left to look there.' : n.note ?? '';
    const key = JSON.stringify([id, n.text, n.gesture, n.keys, note]);
    if (key !== this.shown) {
      this.shown = key;
      text(this.count, `Step ${this.index + 1} of ${LESSONS.length}`); this.bar.style.width = `${(this.index / (LESSONS.length - 1)) * 100}%`;
      text(this.title, lesson.title); rich(this.body, n.text); rich(this.note, note);
      const g = n.gesture ?? 'none';
      this.mouse.dataset.g = g; text(this.gesture, GESTURE[g]); text(this.keys, n.keys ?? '');
      toggle(this.how, 'on', g !== 'none' || !!n.keys); toggle(this.keys, 'on', !!n.keys);
      const last = id === 'finish';
      text(this.skip, last ? 'Start the mission' : 'Skip step'); toggle(this.skip, 'go', last); toggle(this.end, 'off', last);
    }
    const lit = n.button ? [...hud.querySelectorAll('.cmd:not(.empty)')].find((b) => b.getAttribute('aria-label')?.startsWith(n.button!)) ?? null : null;
    if (lit !== this.lit) { this.lit?.classList.remove('guide'); lit?.classList.add('guide'); this.lit = lit; }
  }
}

/** Turns [H] into a key cap. */
function rich(n: HTMLElement, s: string): void { n.replaceChildren(...s.split(/(\[[^\]]+\])/).filter(Boolean).map((p) => (p.startsWith('[') ? el('kbd', { class: 'cap', text: p.slice(1, -1) }) : p))); }

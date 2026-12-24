import { ABILITIES } from '../data/abilities';
import { BUILDINGS } from '../data/buildings';
import { BALANCE, TICK_RATE } from '../data/balance';
import { FACTIONS } from '../data/factions';
import { TECH_IDS, TECHS } from '../data/tech';
import type { AbilityId, BuildingId, Cost, DefId, UnitId } from '../data/types';
import { UNIT_IDS, UNITS } from '../data/units';
import type { Assets } from '../render/assets';
import { buildProblem, researchProblem, trainProblem, upgradeProblem } from '../sim/commands';
import type { SimEvent, Unit } from '../sim/state';
import { clock, el, image, text, toggle } from './dom';
import { Minimap } from './minimap';
import { installations, knowledge, memorySectors, MISSIONS, type MissionId, objectiveSites, sealProgress } from '../sim/missions';
import { RANSOM_SECONDS } from '../sim/commands';
import { immuneTo } from '../sim/learning';
import { SEIZED } from '../sim/world';
import { ME, type Session } from './session';
import { Tutorial } from './tutorial';

interface Cmd {
  key: string; label: string; short?: string; icon: string; tip: string;
  cost?: Cost; supply?: number; problem?: string | null; active?: boolean;
  /** 0..1 of a cooldown still to run. */
  cooling?: number;
  run: () => void;
}
/** Keys for lists, chosen to stay clear of the global H, G, B, M, I and P. */
const GRID = ['q', 'w', 'e', 'r', 't', 'a', 's', 'd', 'f', 'z', 'x', 'c', 'v'];
const SLOTS = 15;
const ABILITY_ICON: Record<AbilityId, string> = {
  overclock: 'cpu', barrier: 'hold', deep_scan: 'scan', afterburner: 'move', containment: 'quarantine', patch_pulse: 'repair', trace: 'scan', sandbox_field: 'quarantine',
  purge: 'attack', sinkhole: 'bandwidth', infest: 'quarantine', encrypt: 'quarantine', sabotage: 'attack', shroud: 'hold', stomp: 'attack', phase_dash: 'move',
};
/** Button captions for names too long for a card slot. Tooltips show the full name. */
const SHORT: Record<string, string> = {
  security_operations_center: 'Security Ops', threat_intelligence_hub: 'Threat Hub', memory_extractor: 'Memory Extract', command_kernel: 'Kernel', encryption_node: 'Encrypt Node', umbrella_interceptor: 'Umbrella', quarantine_drone: 'Q-Drone',
  heuristic_analysis: 'Heuristics', deep_packet_inspection: 'Deep Inspect', behavioral_analysis: 'Behavior Study', polymorphic_detection: 'Poly Detect', kernel_hardening: 'Harden Kernel', quantum_encryption: 'Quantum Encrypt',
  distributed_processing: 'Distrib. Process', zero_trust_architecture: 'Zero Trust', ai_threat_prediction: 'AI Predict', autonomous_response: 'Auto Response', containment: 'Contain',
};
const ARMOR = { light: 'Light', medium: 'Medium', heavy: 'Heavy', air: 'Air', structure: 'Structure' };
export const nameOf = (id: DefId): string => (id in UNITS ? UNITS[id as UnitId].name : id in BUILDINGS ? BUILDINGS[id as BuildingId].name : id === 'processor_node' ? 'Processor Node' : 'Memory Bank');

export interface HudHost { edgeScroll(): boolean; openMenu(): void; togglePause(): void; changeSpeed(by: number): void }

export class Hud {
  readonly root = el('div', { class: 'hud' });
  readonly minimap: Minimap;
  private readonly cpu = el('b'); private readonly data = el('b'); private readonly bw = el('b');
  private readonly cpuRate = el('small'); private readonly dataRate = el('small');
  private readonly time = el('span', { class: 'time' }); private readonly status = el('span', { class: 'status' });
  private readonly speed = el('span', { class: 'speed' });
  private readonly pauseBtn: HTMLButtonElement;
  private readonly idle: HTMLButtonElement; private readonly idleN = el('b');
  private readonly goals = el('ul'); private readonly goalsBox: HTMLElement;
  private readonly heap = el('div', { class: 'heap' }); private readonly tutorial: Tutorial | null;
  private readonly log = el('div', { class: 'log', attrs: { 'aria-live': 'polite' } });
  private readonly comms = el('div', { class: 'comms panel' }); private readonly commsText = el('p');
  private readonly notice = el('div', { class: 'notice', attrs: { role: 'status' } });
  private readonly aimHelp = el('div', { class: 'aim-help' });
  private readonly groups = el('div', { class: 'groups' });
  private readonly info = el('div', { class: 'info panel' });
  private readonly card = el('div', { class: 'card panel' });
  private readonly tip = el('div', { class: 'tip panel' });
  private readonly slots: { btn: HTMLButtonElement; img: HTMLImageElement; key: HTMLElement; label: HTMLElement; cool: HTMLElement }[] = [];
  private cmds: Cmd[] = [];
  private tipSlot = -1;
  private messages: { text: string; tone: string }[] = [];
  private messageUntil = 0;
  private noticeUntil = 0;
  private lastRefresh = 0;
  private lastMap = 0;
  private samples: { tick: number; cpu: number; data: number }[] = [];

  constructor(private readonly s: Session, private readonly assets: Assets, host: HudHost) {
    this.minimap = new Minimap(s);
    const res = (icon: string, title: string, v: HTMLElement, rate?: HTMLElement): HTMLElement => el('div', { class: 'res', title }, el('img', { attrs: { src: assets.icon(icon), alt: '' } }), v, ...(rate ? [rate] : []));
    const small = (label: string, title: string, run: () => void): HTMLButtonElement => el('button', { class: 'small', text: label, title, on: { click: run } });
    this.pauseBtn = small('Pause', 'Pause or resume (P)', () => host.togglePause());
    const top = el('header', { class: 'top' },
      el('div', { class: 'resources panel' }, res('cpu', 'CPU: mined from processor nodes', this.cpu, this.cpuRate), res('data', 'DATA: mined from memory banks', this.data, this.dataRate), res('bandwidth', 'Bandwidth: army size. Network Relays raise the limit.', this.bw)),
      el('div', { class: 'clock panel' }, this.time, this.status),
      el('div', { class: 'system panel' }, small('−', 'Slower (-)', () => host.changeSpeed(-1)), this.speed, small('+', 'Faster (+)', () => host.changeSpeed(1)), this.pauseBtn, small('Menu', 'Menu (Esc)', () => host.openMenu())));
    this.goalsBox = el('section', { class: 'goals panel' }, el('h3', { text: 'Objectives' }), this.goals, this.heap);
    this.tutorial = s.world.state.mode.flags.training ? new Tutorial(s, () => host.edgeScroll()) : null;
    this.comms.append(el('img', { attrs: { src: assets.portrait('port_scanner'), alt: '' } }), el('div', {}, el('h3', { text: 'Kernel log' }), this.commsText));
    this.idle = el('button', { class: 'idle', title: 'Select an idle Data Miner (I)', on: { click: () => s.nextIdleWorker() } }, el('img', { attrs: { src: assets.portrait('data_miner'), alt: 'Idle miners' } }), this.idleN);
    for (let i = 0; i < SLOTS; i++) {
      const img = el('img', { attrs: { alt: '' } }), key = el('kbd'), label = el('span'), cool = el('i');
      const btn = el('button', { class: 'cmd', on: { click: () => this.press(i), pointerenter: () => { this.tipSlot = i; this.showTip(); }, pointerleave: () => { this.tipSlot = -1; this.showTip(); }, focus: () => { this.tipSlot = i; this.showTip(); }, blur: () => { this.tipSlot = -1; this.showTip(); } } }, img, cool, key, label);
      this.slots.push({ btn, img, key, label, cool });
      this.card.append(btn);
    }
    this.root.append(top, el('div', { class: 'left' }, this.goalsBox, ...(this.tutorial ? [this.tutorial.root] : [])), this.comms, this.notice, this.aimHelp,
      el('div', { class: 'map-dock' }, this.log, el('div', { class: 'map-box panel' }, this.minimap.canvas, this.idle)),
      el('div', { class: 'center-dock' }, this.groups, this.info), el('div', { class: 'card-dock' }, this.tip, this.card));
  }

  // ------------------------------------------------------------------ events
  handle(events: SimEvent[]): void {
    const w = this.s.world;
    for (const e of events) switch (e.type) {
      case 'message': this.messages.push({ text: e.text, tone: e.tone }); break;
      case 'alert': {
        if (e.owner !== ME) break;
        const t = { under_attack: 'Units under attack', base_attacked: 'Base under attack', supply: 'Bandwidth limit reached', idle_worker: 'A Data Miner is idle', detected: 'Hidden threat detected' }[e.kind];
        const hot = e.kind !== 'supply' && e.kind !== 'idle_worker';
        this.addLog(t, hot ? 'bad' : 'warn', { x: e.x, z: e.z });
        if (hot) { this.s.lastAlert = { x: e.x, z: e.z }; this.minimap.ping(e.x, e.z); }
        break;
      }
      case 'telegraph': if (e.owner === ME) { const b = w.state.buildings.get(e.target); if (b) { this.addLog(`${ABILITIES[e.ability].name} on ${nameOf(b.def)} in ${e.seconds.toFixed(0)}s. Kill or contain the caster.`, 'bad', b); this.s.lastAlert = { x: b.x, z: b.z }; this.minimap.ping(b.x, b.z, '#ffb347'); } } break;
      case 'locked': { const b = w.state.buildings.get(e.id); if (b?.owner === ME) this.addLog(`${nameOf(b.def)} locked for ${e.seconds.toFixed(0)}s`, 'bad', b); break; }
      case 'constructed': case 'upgraded': if (e.owner === ME) this.addLog(`${nameOf(e.def)} ${e.type === 'constructed' ? 'online' : 'upgraded'}`, 'good', w.state.buildings.get(e.id)); break;
      case 'researched': if (e.owner === ME) this.addLog(`${TECHS[e.tech].name} complete`, 'good'); break;
      case 'depleted': if (w.fog[ME].explored[w.cellAt(e.x, e.z)]) this.addLog('A resource node is empty', 'warn', e); break;
      case 'objective': { const o = w.state.mode.objectives.find((x) => x.id === e.id); if (o && e.done) this.addLog(`Done: ${o.text}`, 'good'); break; }
      case 'sector': this.addLog(e.owner === ME ? `${e.name} captured` : e.was === ME ? `${e.name} lost` : e.owner >= 0 ? `${e.name} taken by ${FACTIONS[w.state.players[e.owner].faction].name}` : `${e.name} is open`, e.owner === ME ? 'good' : e.was === ME || e.owner >= 0 ? 'bad' : 'warn', e); if (e.was === ME || e.owner > 0) { this.s.lastAlert = { x: e.x, z: e.z }; this.minimap.ping(e.x, e.z); } break;
      case 'takeover': {
        const ours = e.owner === ME, name = nameOf(e.def);
        this.addLog(ours ? `${name} recovered` : e.done ? `${name} taken over by Lockdown` : `${name} is being taken over. Send units to it.`, ours ? 'good' : 'bad', e);
        if (!ours) { this.s.lastAlert = { x: e.x, z: e.z }; this.minimap.ping(e.x, e.z); }
        break;
      }
      case 'rewrite': this.addLog(`The Nexus is now immune to ${e.immune} damage`, 'bad', e); this.s.lastAlert = { x: e.x, z: e.z }; this.minimap.ping(e.x, e.z, '#ff74dc'); break;
      case 'wave': this.addLog(`Wave ${e.wave} has breached the board`, 'bad'); break;
      default: break;
    }
  }
  private addLog(t: string, tone: 'good' | 'warn' | 'bad', at?: { x: number; z: number }): void {
    const last = this.log.lastElementChild as HTMLElement | null;
    if (last?.dataset.t === t && performance.now() - +last.dataset.at! < 6000) return;
    const go = at ? { x: at.x, z: at.z } : null;
    const row = el(go ? 'button' : 'div', { class: `row ${tone}`, attrs: { 'data-t': t, 'data-at': String(performance.now()) } }, el('time', { text: clock(this.s.world.tick / TICK_RATE) }), t);
    if (go) row.addEventListener('click', () => this.s.lookAt(go.x, go.z));
    this.log.append(row);
    while (this.log.children.length > 6) this.log.firstElementChild!.remove();
  }
  say(t: string): void { text(this.notice, t); toggle(this.notice, 'on', true); this.noticeUntil = performance.now() + 2200; }

  // ------------------------------------------------------------------ command card
  private commands(): Cmd[] {
    const s = this.s, w = s.world, b = s.building(), a = this.assets, me = s.player;
    if (b) {
      const out: Cmd[] = [], next = (): string => GRID[out.length] ?? '';
      if (!b.built) return [{ key: 'x', label: 'Cancel', icon: a.icon('stop'), tip: `Stop construction and recover ${b.progress === 0 ? 'the full cost' : `${Math.round(BALANCE.constructionRefund * 100)}% of the cost`}.`, run: () => { s.issue({ type: 'cancel_build', building: b.id }); } }];
      for (const id of UNIT_IDS) if (UNITS[id].producedAt.includes(b.def) && FACTIONS[me.faction].units.includes(id)) {
        const u = UNITS[id];
        out.push({ key: next(), label: u.name, short: SHORT[id], icon: a.portrait(id), tip: `${u.description}${u.ability ? `\nAbility: ${ABILITIES[u.ability].name}. ${ABILITIES[u.ability].description}` : ''}\n${u.buildTime}s to train.`, cost: u.cost, supply: u.supply, problem: trainProblem(w, b, id), run: () => { s.issue({ type: 'train', building: b.id, unit: id }); } });
      }
      for (const id of TECH_IDS) if (TECHS[id].at === b.def && !me.techs.includes(id)) {
        const t = TECHS[id];
        out.push({ key: next(), label: t.name, short: SHORT[id], icon: a.icon('research'), tip: `${t.effect}\n${t.time}s to research.`, cost: t.cost, problem: researchProblem(w, b, id), run: () => { s.issue({ type: 'research', building: b.id, tech: id }); } });
      }
      const up = BUILDINGS[b.def].upgrade;
      if (up && b.level < 2) out.push({ key: next(), label: up.name, icon: a.icon('build'), tip: `${Math.round((up.damage - 1) * 100)}% more damage, +${up.range} range, +${up.hp} hit points.\n${up.time}s to install.`, cost: up.cost, problem: upgradeProblem(w, b), run: () => { s.issue({ type: 'upgrade', building: b.id }); } });
      const scan = BUILDINGS[b.def].scan;
      if (scan) { const left = (b.scanReadyAt - w.tick) / TICK_RATE; out.push({ key: next(), label: 'Scan', icon: a.icon('scan'), tip: `Reveals and detects a ${scan.radius}-cell area anywhere for ${scan.duration}s. Also works on the minimap.`, problem: b.lockedUntil > w.tick ? 'Structure is locked' : left > 0 ? `Ready in ${Math.ceil(left)}s` : null, cooling: Math.max(0, left / scan.cooldown), active: s.mode.type === 'scan', run: () => { s.mode = { type: 'scan' }; } }); }
      if (UNIT_IDS.some((id) => UNITS[id].producedAt.includes(b.def) && FACTIONS[me.faction].units.includes(id))) out.push({ key: next(), label: 'Rally', icon: a.icon('rally'), tip: 'New units gather here. Rally Data Miners onto a resource to start them mining. Right-click does the same.', active: s.mode.type === 'rally', run: () => { s.mode = { type: 'rally' }; } });
      return out;
    }
    const units = s.units();
    if (!units.length) return [];
    if (s.buildMenu) {
      const out: Cmd[] = FACTIONS[me.faction].buildings.map((id, i) => ({ key: GRID[i], label: BUILDINGS[id].name, short: SHORT[id], icon: a.portrait(id), tip: `${BUILDINGS[id].description}\n${BUILDINGS[id].buildTime}s with one miner; more miners build faster.`, cost: BUILDINGS[id].cost, problem: buildProblem(w, ME, id), active: s.mode.type === 'build' && s.mode.def === id, run: () => { s.mode = { type: 'build', def: id }; } }));
      out.push({ key: 'x', label: 'Back', icon: a.icon('stop'), tip: 'Close the build list (Esc).', run: () => { s.mode = { type: 'select' }; s.buildMenu = false; } });
      return out;
    }
    const ids = units.map((u) => u.id), has = (f: (u: Unit) => boolean): boolean => units.some(f), out: Cmd[] = [];
    out.push({ key: 'v', label: 'Move', icon: a.icon('move'), tip: 'Move without stopping to fight. Right-click does the same.', active: s.mode.type === 'move', run: () => { s.mode = { type: 'move' }; } });
    if (has((u) => !!UNITS[u.def].weapon)) out.push({ key: 'a', label: 'Attack', icon: a.icon('attack'), tip: 'Click ground to advance and fight everything on the way, or an enemy to focus it.', active: s.mode.type === 'attack', run: () => { s.mode = { type: 'attack' }; } });
    out.push({ key: 's', label: 'Stop', icon: a.icon('stop'), tip: 'Drop all orders.', run: () => { s.issue({ type: 'stop', units: ids }); } });
    out.push({ key: 'd', label: 'Hold', icon: a.icon('hold'), tip: 'Stand still and fire at anything in range.', active: units.every((u) => u.orders[0]?.type === 'hold'), run: () => { s.issue({ type: 'hold', units: ids }); } });
    if (has((u) => !!UNITS[u.def].repair)) out.push({ key: 'r', label: 'Repair', icon: a.icon('repair'), tip: 'Repair a damaged ally or structure. Right-click does the same.', active: s.mode.type === 'repair', run: () => { s.mode = { type: 'repair' }; } });
    if (has((u) => UNITS[u.def].traits.includes('worker'))) {
      out.push({ key: 'b', label: 'Build', icon: a.icon('build'), tip: 'Open the structure list.', run: () => { s.buildMenu = true; } });
      if (has((u) => u.cargo > 0)) out.push({ key: 'c', label: 'Unload', icon: a.icon('data'), tip: 'Return carried resources to the nearest drop-off.', run: () => { s.issue({ type: 'return', units: ids }); } });
    }
    const keys = ['q', 'w', 'e', 't', 'f', 'z', 'x'];
    let k = 0;
    for (const id of UNIT_IDS) {
      const ab = UNITS[id].ability, group = ab ? units.filter((u) => u.def === id) : [];
      if (!ab || !group.length || out.length >= SLOTS - 1) continue;
      const d = ABILITIES[ab], left = Math.max(0, Math.min(...group.map((u) => u.abilityReadyAt - w.tick)) / TICK_RATE);
      out.push({
        key: keys[k++] ?? '', label: d.name, short: SHORT[ab], icon: a.icon(ABILITY_ICON[ab]), tip: `${UNITS[id].name}: ${d.description}\nRecharges in ${d.cooldown}s.`, problem: left > 0 ? `Ready in ${Math.ceil(left)}s` : null, cooling: left / d.cooldown,
        active: s.mode.type === 'ability' && s.mode.ability === ab,
        run: () => { if (d.target === 'self') s.issue({ type: 'ability', units: ids, ability: ab }, true); else s.mode = { type: 'ability', ability: ab }; },
      });
    }
    if (k) { const on = units.filter((u) => UNITS[u.def].ability).every((u) => u.autocast); out.push({ key: 'c', label: on ? 'Auto: on' : 'Auto: off', icon: a.icon('cpu'), tip: 'Let these units use their abilities on their own when it makes sense.', active: on, run: () => { s.issue({ type: 'autocast', units: ids, on: !on }); } }); }
    // Miners in a mixed group already claim C for unloading.
    const seen = new Set<string>();
    for (const c of out) { if (seen.has(c.key)) c.key = ''; seen.add(c.key); }
    return out;
  }
  private press(i: number): void {
    const c = this.cmds[i];
    if (!c) return;
    if (c.problem) { this.s.cue('denied'); this.say(c.problem); return; }
    this.s.cue('click');
    c.run();
    this.refresh(true);
  }
  hotkey(k: string): boolean {
    this.cmds = this.commands();
    const i = this.cmds.findIndex((c) => c.key === k);
    if (i < 0) return false;
    this.press(i);
    return true;
  }
  private showTip(): void {
    const c = this.cmds[this.tipSlot];
    toggle(this.tip, 'on', !!c);
    if (!c) return;
    const cost: Node[] = [];
    if (c.cost) for (const k of ['cpu', 'data'] as const) if (c.cost[k]) cost.push(el('span', { class: this.s.player[k] < c.cost[k] ? 'bad' : '' }, el('img', { attrs: { src: this.assets.icon(k), alt: k } }), String(c.cost[k])));
    if (c.supply) cost.push(el('span', {}, el('img', { attrs: { src: this.assets.icon('bandwidth'), alt: 'Bandwidth' } }), String(c.supply)));
    this.tip.replaceChildren(el('h4', {}, c.label, ...(c.key ? [el('kbd', { text: c.key.toUpperCase() })] : [])), ...(cost.length ? [el('div', { class: 'cost' }, ...cost)] : []), ...c.tip.split('\n').map((t) => el('p', { text: t })), ...(c.problem ? [el('p', { class: 'problem', text: c.problem })] : []));
  }

  // ------------------------------------------------------------------ refresh
  refresh(force = false): void {
    const now = performance.now(), s = this.s, w = s.world;
    if (now > this.noticeUntil) toggle(this.notice, 'on', false);
    if (this.tutorial?.active) this.tutorial.update(this.root); else { this.tutorial?.update(this.root); s.guide = objectiveSites(w); }
    if (now - this.lastMap > 120) { this.lastMap = now; this.minimap.draw(); }
    if (!force && now - this.lastRefresh < 110) return;
    this.lastRefresh = now;
    const p = s.player, used = w.supplyUsed(ME), cap = w.supplyCap(ME);
    text(this.cpu, String(Math.floor(p.cpu))); text(this.data, String(Math.floor(p.data))); text(this.bw, `${used} / ${cap}`);
    toggle(this.bw, 'bad', used >= cap);
    this.income(p.stats.cpuMined, p.stats.dataMined);
    const m = w.state.mode;
    text(this.time, clock(w.tick / TICK_RATE));
    text(this.status, m.id === 'survival' ? `Wave ${m.wave} · next in ${clock(Math.max(0, m.nextWave - w.tick) / TICK_RATE)}` : m.id === 'campaign' ? MISSIONS[m.mission as MissionId].name : w.map.name);
    text(this.speed, `${s.speed}×`); text(this.pauseBtn, s.paused ? 'Resume' : 'Pause');
    const idle = s.idleWorkers().length;
    text(this.idleN, String(idle)); toggle(this.idle, 'on', idle > 0);
    this.drawGoals(); this.drawGroups(); this.drawInfo();

    this.cmds = this.commands();
    toggle(this.card, 'on', this.cmds.length > 0);
    this.slots.forEach((sl, i) => {
      const c = this.cmds[i];
      toggle(sl.btn, 'empty', !c); sl.btn.tabIndex = c ? 0 : -1;
      if (!c) return;
      image(sl.img, c.icon); text(sl.key, c.key.toUpperCase()); text(sl.label, c.short ?? c.label);
      sl.btn.setAttribute('aria-disabled', String(!!c.problem)); sl.btn.setAttribute('aria-label', c.problem ? `${c.label}: ${c.problem}` : c.label);
      toggle(sl.btn, 'active', !!c.active); sl.cool.style.height = `${(c.cooling ?? 0) * 100}%`;
    });
    if (this.tipSlot >= 0) this.showTip();

    if (now > this.messageUntil) {
      const msg = this.messages.shift();
      toggle(this.comms, 'on', !!msg);
      if (msg) { text(this.commsText, msg.text); toggle(this.comms, 'warning', msg.tone === 'warning'); this.messageUntil = now + 3200 + msg.text.length * 42; }
    }
  }
  private income(cpu: number, data: number): void {
    const t = this.s.world.tick, q = this.samples, last = q[q.length - 1];
    if (!last || t - last.tick >= TICK_RATE) q.push({ tick: t, cpu, data });
    while (q.length > 31) q.shift();
    const span = (t - q[0].tick) / TICK_RATE / 60;
    const rate = (v: number): string => (span > 0.08 ? `+${Math.round(v / span)}/min` : '');
    text(this.cpuRate, rate(cpu - q[0].cpu)); text(this.dataRate, rate(data - q[0].data));
  }
  private drawGoals(): void {
    const m = this.s.world.state.mode, list = m.id === 'skirmish' ? [{ text: 'Destroy every enemy core', done: false, goal: 1, progress: 0, hidden: false }] : m.objectives.filter((o) => !o.hidden);
    while (this.goals.children.length < list.length) this.goals.append(el('li'));
    while (this.goals.children.length > list.length) this.goals.lastElementChild!.remove();
    list.forEach((o, i) => { const li = this.goals.children[i] as HTMLElement; text(li, o.goal > 1 && !o.done ? `${o.text} (${Math.floor(o.progress)}/${o.goal})` : o.text); toggle(li, 'done', o.done); });
    this.drawHeap(); this.drawRansom(); this.drawKnowledge();
  }
  /** Memory Wars: who holds each sector, and how far each side has got. */
  private drawHeap(): void {
    const w = this.s.world, sectors = memorySectors(w), f = w.state.mode.flags;
    toggle(this.heap, 'on', sectors.length > 0);
    if (!sectors.length) return;
    if (!this.heap.childElementCount) {
      const meter = (label: string, cls: string): HTMLElement => el('div', { class: `meter ${cls}` }, el('span', { text: label }), el('b'), el('div', { class: 'bar' }, el('i')));
      this.heap.append(el('div', { class: 'sectors' }, ...sectors.map((q) => el('button', { title: `Look at the ${q.name.toLowerCase()}`, on: { click: () => this.s.lookAt(q.x, q.z) } }, el('i'), el('span', { text: q.name.replace(' sector', '') })))), meter('Restored', 'ours'), meter('Overwritten', 'theirs'));
    }
    sectors.forEach((q, i) => {
      const b = this.heap.children[0].children[i] as HTMLElement;
      b.className = q.owner === ME ? 'ours' : q.owner >= 0 ? 'theirs' : '';
      (b.firstElementChild as HTMLElement).style.cssText = `width:${Math.abs(q.hold) * 100}%;background:${q.hold > 0 ? 'var(--cyan)' : 'var(--violet)'}`;
      b.setAttribute('aria-label', `${q.name}: ${q.owner === ME ? 'ours' : q.owner >= 0 ? 'enemy' : 'open'}`);
    });
    [f.restore, f.overwrite].forEach((v, i) => { const m = this.heap.children[i + 1]; text(m.children[1] as HTMLElement, `${Math.floor(v)}%`); (m.querySelector('i') as HTMLElement).style.width = `${v}%`; });
  }
  /** Hostile Takeover: the installations, the time to the next deletion, and the offer to pay for more. */
  private drawRansom(): void {
    const w = this.s.world, sites = installations(w).filter((q) => q.key), f = w.state.mode.flags;
    if (!sites.length) return;
    toggle(this.heap, 'on', true);
    if (!this.heap.childElementCount) {
      this.heap.append(
        el('div', { class: 'sectors sites' }, ...sites.map((q) => el('button', { title: `Look at the ${q.name}`, on: { click: () => this.s.lookAt(q.x, q.z) } }, el('span', { text: q.short })))),
        el('div', { class: 'ransom' }, el('span'), el('b'), el('button', { class: 'small', on: { click: () => { if (this.s.issue({ type: 'ransom' }).ok) this.refresh(true); } } })));
    }
    sites.forEach((q, i) => {
      const b = this.heap.children[0].children[i] as HTMLElement;
      b.className = `${q.state === 'ours' ? 'ours' : q.state === 'lost' ? 'gone' : 'sealed'}${q.next ? ' next' : ''}`;
      b.setAttribute('aria-label', `${q.name}: ${q.state === 'ours' ? 'ours' : q.state === 'lost' ? 'destroyed' : q.next ? 'sealed, next to be deleted' : 'sealed'}`);
    });
    const box = this.heap.children[1] as HTMLElement, next = sites.find((q) => q.next), pay = box.children[2] as HTMLButtonElement, open = f.lockout > w.tick, left = Math.max(0, (open ? f.lockout : f.deadline) - w.tick) / TICK_RATE;
    toggle(box, 'on', f.deadline > 0 || open); toggle(box, 'soon', left < 45); toggle(pay, 'off', open);
    text(box.children[0] as HTMLElement, open ? 'Lockdown locked out' : next ? `Next deletion: ${next.short}` : 'Next notice'); text(box.children[1] as HTMLElement, clock(left));
    const short = this.s.player.cpu < f.price;
    text(pay, `Pay ${f.price} CPU for ${RANSOM_SECONDS}s`); pay.setAttribute('aria-disabled', String(short));
    pay.title = short ? `Needs ${Math.ceil(f.price - this.s.player.cpu)} more CPU` : 'Pushes the deletion back. Lockdown receives the CPU, and the next payment costs 150 more.';
  }
  /** Zero Day: how well it knows each kind of damage, then the patch, then what is left of the Nexus. */
  private drawKnowledge(): void {
    const w = this.s.world, k = knowledge(w);
    if (!k) return;
    toggle(this.heap, 'on', true);
    if (!this.heap.childElementCount) {
      const users = (type: string): string => FACTIONS.system_defense.units.filter((u) => UNITS[u].weapon?.type === type).map((u) => UNITS[u].name).join(', ');
      this.heap.append(
        el('span', { class: 'knows' }),
        el('div', { class: 'sectors types' }, ...k.types.map((t) => el('div', { title: `${t.type} damage: ${users(t.type)}` }, el('i'), el('span', { text: t.type }), el('b')))),
        el('div', { class: 'meter' }, el('span'), el('b'), el('div', { class: 'bar' }, el('i'))));
    }
    const immune = immuneTo(w), nexus = w.state.buildings.get(w.state.mode.flags.boss), half = w.hasTech(ME, 'polymorphic_detection') ? 0.5 : 1;
    text(this.heap.children[0] as HTMLElement, k.act === 'nexus' ? (immune ? 'The Nexus is immune to:' : 'The Nexus has no immunity yet') : 'Zero Day resists:');
    k.types.forEach((t, i) => {
      const n = this.heap.children[1].children[i] as HTMLElement, level = t.level * half, shut = immune === t.type;
      n.className = shut ? 'shut' : t.known ? 'theirs' : '';
      (n.children[0] as HTMLElement).style.width = shut ? '100%' : `${(t.level / w.state.mode.flags.learnCap) * 100}%`;
      text(n.children[2] as HTMLElement, k.act === 'nexus' ? (shut ? 'immune' : 'works') : `${Math.round(level * 100)}%`);
    });
    const m = this.heap.children[2] as HTMLElement, v = k.act === 'nexus' ? (nexus ? nexus.hp / nexus.maxHp : 0) : k.patch / 100;
    toggle(m, 'hidden', k.act === 'samples'); m.classList.toggle('theirs', k.act === 'nexus'); m.classList.toggle('ours', k.act === 'patch');
    text(m.children[0] as HTMLElement, k.act === 'nexus' ? 'Nexus integrity' : k.stalled ? 'Patch stopped: kernel locked' : 'Compiling patch'); text(m.children[1] as HTMLElement, `${Math.ceil(v * 100)}%`);
    (m.querySelector('i') as HTMLElement).style.width = `${v * 100}%`;
  }
  private drawGroups(): void {
    const s = this.s;
    for (let n = 1; n <= 9; n++) {
      let b = this.groups.children[n - 1] as HTMLButtonElement | undefined;
      if (!b) { b = el('button', { title: `Control group ${n}. Click again to jump to it.`, on: { click: () => s.group(n, 'recall') } }, el('b', { text: String(n) }), el('img', { attrs: { alt: '' } }), el('span')); this.groups.append(b); }
      const g = s.groups[n], first = g.length ? s.world.entity(g[0]) : undefined;
      toggle(b, 'on', !!first);
      if (first) { image(b.children[1] as HTMLImageElement, this.assets.portrait(first.def)); text(b.children[2] as HTMLElement, String(g.length)); }
    }
  }

  private infoKey = '';
  private live: (() => void) | null = null;
  private drawInfo(): void {
    const s = this.s, w = s.world, sel = s.selected.map((id) => w.entity(id)).filter((e) => e !== undefined);
    toggle(this.info, 'on', sel.length > 0);
    const b0 = sel.length === 1 && sel[0].kind === 'building' ? sel[0] : null;
    const key = sel.map((e) => { const a = w.apparent(ME, e); return `${e.id}${a.def}`; }).join() + (b0 ? `|${b0.built}${b0.owner}${b0.queue.map((q) => q.unit)}${b0.research.map((r) => r.tech)}${!!b0.upgrading}` : '');
    if (key !== this.infoKey) { this.infoKey = key; this.live = null; this.info.replaceChildren(); if (sel.length === 1) this.single(sel[0].id); else if (sel.length) this.many(sel.map((e) => e.id)); }
    this.live?.();
  }
  private bar(cls: string): [HTMLElement, (k: number) => void] { const i = el('i'), n = el('div', { class: `bar ${cls}` }, i); return [n, (k) => { const v = Math.max(0, Math.min(1, k)); i.style.width = `${v * 100}%`; i.className = v > 0.6 ? '' : v > 0.3 ? 'mid' : 'low'; }]; }

  private single(id: number): void {
    const s = this.s, w = s.world, e = w.entity(id)!, look = w.apparent(ME, e), name = nameOf(look.def);
    const hpText = el('span', { class: 'hp' }), [hp, setHp] = this.bar('health'), stats = el('div', { class: 'stats' }), state = el('div', { class: 'state' });
    const body = el('div', { class: 'body' }, el('h2', { text: name }), hpText, ...(e.kind === 'node' ? [] : [hp]), stats, state);
    this.info.append(el('div', { class: 'portrait' }, el('img', { attrs: { src: this.assets.portrait(look.def), alt: '' } })), body);
    const stat = (k: string, v: string): Node => el('span', {}, `${k} `, el('b', { text: v }));
    if (e.kind === 'node') { this.live = () => { const n = w.state.nodes.get(id); if (n) text(hpText, `${Math.floor(n.amount)} ${n.def === 'processor_node' ? 'CPU' : 'DATA'} left`); }; return; }
    const def = look.def in UNITS ? UNITS[look.def as UnitId] : BUILDINGS[look.def as BuildingId], wp = def.weapon;
    if (wp) stats.append(stat('Damage', `${wp.damage} ${wp.type}`), stat('Every', `${wp.cooldown}s`), stat('Range', `${Math.round(w.range(e, wp) * 10) / 10}`), stat('Hits', wp.ground && wp.air ? 'ground, air' : wp.air ? 'air' : 'ground'));
    stats.append(stat('Armor', `${def.armor} ${ARMOR['armorClass' in def ? def.armorClass : 'structure']}`));
    if ('speed' in def) stats.append(stat('Speed', String(def.speed)));
    const mine = e.owner === ME, rows: (() => void)[] = [];
    if (e.kind === 'building' && mine) {
      const queue = el('div', { class: 'queue' });
      e.queue.forEach((q, i) => {
        const fill = el('i');
        queue.append(el('button', { title: `Cancel ${UNITS[q.unit].name} for a full refund`, on: { click: () => { s.issue({ type: 'cancel_train', building: id, index: i }); this.refresh(true); } } }, el('img', { attrs: { src: this.assets.portrait(q.unit), alt: UNITS[q.unit].name } }), fill));
        if (i === 0) rows.push(() => { fill.style.width = `${(e.queue[0] ? e.queue[0].progress / e.queue[0].total : 0) * 100}%`; });
      });
      e.research.forEach((r, i) => {
        const fill = el('i');
        queue.append(el('button', { class: 'wide', title: `Cancel ${TECHS[r.tech].name} for a full refund`, on: { click: () => { s.issue({ type: 'cancel_research', building: id, index: i }); this.refresh(true); } } }, el('span', { text: TECHS[r.tech].name }), fill));
        if (i === 0) rows.push(() => { fill.style.width = `${(e.research[0] ? e.research[0].progress / e.research[0].total : 0) * 100}%`; });
      });
      if (e.upgrading) { const fill = el('i'); queue.append(el('div', { class: 'wide' }, el('span', { text: BUILDINGS[e.def].upgrade!.name }), fill)); rows.push(() => { fill.style.width = `${(e.upgrading ? e.upgrading.progress / e.upgrading.total : 0) * 100}%`; }); }
      if (queue.children.length) body.append(queue);
    }
    this.live = () => {
      const c = w.combatant(id);
      if (!c) return;
      setHp(c.kind === 'building' && !c.built ? c.progress : c.hp / c.maxHp);
      const shield = Math.floor(c.shield);
      text(hpText, c.kind === 'building' && !c.built ? `Building ${Math.floor(c.progress * 100)}%` : `${Math.ceil(c.hp)} / ${c.maxHp}${shield > 0 ? ` +${shield} shield` : ''}`);
      const t = w.tick, st: string[] = [];
      if (!w.fooled(ME, c)) {
        if (c.kind === 'unit') {
          if (mine) st.push(this.orderText(c));
          if (c.rootedUntil > t) st.push('Contained'); if (c.slowUntil > t) st.push('Slowed'); if (c.tracedUntil > t) st.push('Traced'); if (c.overclockUntil > t) st.push('Overclocked'); if (c.hasteUntil > t) st.push('Boosted');
          if (w.concealed(c)) st.push('Cloaked');
          if (c.cargo > 0) st.push(`Carrying ${Math.floor(c.cargo)} ${c.cargoType.toUpperCase()}`);
          const a = Object.entries(c.adapt).filter(([, v]) => (v ?? 0) > 0.05); if (a.length) st.push(`Resists ${a.map(([k, v]) => `${k} ${Math.round(v! * 100)}%`).join(', ')}`);
        } else if (c.tag === SEIZED) { const k = sealProgress(w, c); st.push(k > 0 ? `Breaking the seal: ${Math.floor(k * 100)}%` : 'Sealed. Clear the guards and guns, then keep units beside it.');
        } else { if (mine && sealProgress(w, c) > 0) st.push(`Being taken over: ${Math.floor(sealProgress(w, c) * 100)}%`); if (c.lockedUntil > t) st.push(`Locked ${Math.ceil((c.lockedUntil - t) / TICK_RATE)}s`); if (c.built && w.encryptionCover(c)) st.push('Encrypted'); if (!c.built && !c.builders && mine) st.push('Needs a Data Miner'); if (c.level > 1) st.push('Upgraded'); if (w.state.mode.flags.boss === c.id && immuneTo(w)) st.push(`Immune to ${immuneTo(w)} damage`); if (w.state.mode.flags.masked === c.id) st.push(w.state.mode.mission === 'memory_wars' ? 'Masked: cannot be harmed until the heap is restored' : w.state.mode.mission === 'zero_day' ? 'Cannot be harmed until the patch is applied' : 'Sealed: cannot be harmed until three installations are recovered'); }
      } else st.push('Mining');
      if (!mine && look.owner >= 0 && look.owner !== ME) st.unshift(FACTIONS[w.state.players[look.owner].faction].name);
      text(state, st.filter(Boolean).join(' · '));
      for (const r of rows) r();
    };
  }
  private orderText(u: Unit): string {
    const o = u.orders[0];
    if (!o) return UNITS[u.def].traits.includes('worker') ? 'Idle' : 'Guarding';
    const n = u.orders.length > 1 ? ` (+${u.orders.length - 1} queued)` : '';
    return { move: 'Moving', attack_move: 'Advancing', attack: 'Attacking', follow: 'Following', gather: 'Mining', return: 'Returning', build: 'Building', repair: 'Repairing', ability: 'Using ability', hold: 'Holding' }[o.type] + n;
  }
  private many(ids: number[]): void {
    const w = this.s.world, grid = el('div', { class: 'many' }), rows: (() => void)[] = [];
    const list = ids.map((id) => w.state.units.get(id)).filter((u): u is Unit => !!u).sort((a, b) => UNIT_IDS.indexOf(b.def) - UNIT_IDS.indexOf(a.def) || a.id - b.id);
    const MAX = 27;
    for (const u of list.slice(0, MAX)) {
      const [bar, set] = this.bar('health');
      grid.append(el('button', { title: `${UNITS[u.def].name}. Click to select, Shift-click to remove.`, on: { click: (e: MouseEvent) => { if (e.shiftKey) this.s.modify([u.id]); else this.s.select([u.id]); this.refresh(true); } } }, el('img', { attrs: { src: this.assets.portrait(u.def), alt: UNITS[u.def].name } }), bar));
      rows.push(() => { const x = w.state.units.get(u.id); set(x ? x.hp / x.maxHp : 0); });
    }
    if (list.length > MAX) grid.append(el('span', { class: 'more', text: `+${list.length - MAX}` }));
    this.info.append(grid);
    this.live = () => { for (const r of rows) r(); };
  }

  /** Text that follows the cursor while aiming. */
  aim(x: number, y: number): void {
    const m = this.s.mode, n = this.aimHelp;
    const t = !this.s.cursorOnBoard ? '' : m.type === 'build' ? this.s.ghostProblem ?? `${BUILDINGS[m.def].name}. Shift places several.` : m.type === 'ability' ? ABILITIES[m.ability].name : m.type === 'select' ? '' : { move: 'Move to', attack: 'Attack', repair: 'Repair', rally: 'Rally at', scan: 'Scan' }[m.type];
    toggle(n, 'on', !!t);
    if (!t) return;
    text(n, t); toggle(n, 'bad', m.type === 'build' && !!this.s.ghostProblem);
    n.style.transform = `translate(${x + 18}px, ${y + 18}px)`;
  }
  dispose(): void { this.root.remove(); }
}

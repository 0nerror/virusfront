import { UNITS } from '../data/units';
import { ME, type Session } from './session';
import type { Settings } from './storage';

export interface InputHost {
  settings: Settings;
  /** Runs the command card button bound to this key. Returns false if there is none. */
  hotkey(key: string): boolean;
  openMenu(): void;
  togglePause(): void;
  toggleMinimap(): void;
  changeSpeed(by: number): void;
  /** True while a dialog covers the board. */
  blocked(): boolean;
  recentAlert(): void;
}

/** Mouse and keyboard on the battlefield. Every listener is removed by dispose. */
export class Input {
  private readonly keys = new Set<string>();
  private readonly off = new AbortController();
  private drag: { x: number; y: number; active: boolean } | null = null;
  private panning: { x: number; y: number } | null = null;
  private mouse = { x: -1, y: -1, inside: false, overUi: false };
  private lastClick = { t: 0, id: 0 };
  private readonly box = document.createElement('div');

  constructor(private readonly s: Session, private readonly host: InputHost, layer: HTMLElement) {
    const c = s.view.stage.canvas, o = { signal: this.off.signal };
    this.box.className = 'drag-box'; layer.append(this.box);
    c.addEventListener('pointerdown', (e) => this.down(e), o);
    addEventListener('pointermove', (e) => this.move(e), o);
    addEventListener('pointerup', (e) => this.up(e), o);
    addEventListener('pointercancel', () => this.release(), o);
    addEventListener('contextmenu', (e) => { if (!(e.target instanceof HTMLInputElement)) e.preventDefault(); }, o);
    c.addEventListener('wheel', (e) => this.wheel(e), { ...o, passive: false });
    addEventListener('keydown', (e) => this.keydown(e), o);
    addEventListener('keyup', (e) => this.keys.delete(e.key), o);
    addEventListener('blur', () => { this.release(); this.mouse.inside = false; }, o);
    document.addEventListener('mouseleave', () => { this.mouse.inside = false; }, o);
  }
  dispose(): void { this.off.abort(); this.box.remove(); }
  private release(): void { this.keys.clear(); this.drag = null; this.panning = null; this.box.style.display = 'none'; }

  private point(e: { clientX: number; clientY: number }): { x: number; z: number } { return this.s.view.stage.pick(e.clientX, e.clientY, this.s.view.terrain.heightAt); }

  private down(e: PointerEvent): void {
    if (this.host.blocked()) return;
    (document.activeElement as HTMLElement | null)?.blur?.();
    this.s.view.stage.canvas.setPointerCapture(e.pointerId);
    const p = this.point(e), t = this.s.pick(e.clientX, e.clientY);
    if (e.button === 1) { e.preventDefault(); this.panning = { x: e.clientX, y: e.clientY }; return; }
    if (e.button === 2) { if (this.s.mode.type !== 'select') this.s.cancelMode(); else this.s.smart(p.x, p.z, t, e.shiftKey); return; }
    if (e.button === 0) {
      if (this.s.confirm(p.x, p.z, t, e.shiftKey)) return;
      this.drag = { x: e.clientX, y: e.clientY, active: false };
    }
  }
  private move(e: PointerEvent): void {
    this.mouse = { x: e.clientX, y: e.clientY, inside: true, overUi: e.target !== this.s.view.stage.canvas };
    if (this.panning) {
      this.s.view.stage.pan(this.panning.x - e.clientX, e.clientY === this.panning.y ? 0 : this.panning.y - e.clientY);
      this.panning = { x: e.clientX, y: e.clientY }; this.s.clampCamera();
    }
    if (this.drag) {
      const d = this.drag, w = Math.abs(e.clientX - d.x), h = Math.abs(e.clientY - d.y);
      if (w + h > 8) d.active = true;
      if (d.active) Object.assign(this.box.style, { display: 'block', left: `${Math.min(d.x, e.clientX)}px`, top: `${Math.min(d.y, e.clientY)}px`, width: `${w}px`, height: `${h}px` });
    }
  }
  private up(e: PointerEvent): void {
    if (e.button === 1) { this.panning = null; return; }
    if (e.button !== 0 || !this.drag) return;
    const d = this.drag, s = this.s;
    this.drag = null; this.box.style.display = 'none';
    if (d.active) {
      const ids = s.inBox(Math.min(d.x, e.clientX), Math.min(d.y, e.clientY), Math.max(d.x, e.clientX), Math.max(d.y, e.clientY));
      if (e.shiftKey) s.modify(ids); else s.select(ids);
      return;
    }
    const t = s.pick(e.clientX, e.clientY), now = performance.now(), u = t ? s.world.state.units.get(t.id) : undefined;
    const twice = !!t && this.lastClick.id === t.id && now - this.lastClick.t < 350;
    this.lastClick = { t: now, id: t?.id ?? 0 };
    if (u && u.owner === ME && (twice || e.ctrlKey)) { const all = s.sameTypeOnScreen(u.def); if (e.shiftKey) s.modify(all); else s.select(all); return; }
    if (e.shiftKey) { if (t) s.modify([t.id]); } else s.select(t ? [t.id] : []);
  }
  private wheel(e: WheelEvent): void {
    e.preventDefault();
    const st = this.s.view.stage, a = this.point(e);
    st.span *= Math.exp(Math.max(-120, Math.min(120, e.deltaMode ? e.deltaY * 30 : e.deltaY)) * 0.0014);
    this.s.clampCamera(); st.refresh();
    // Keep the ground under the cursor where it was.
    const b = this.point(e);
    st.target.x += a.x - b.x; st.target.z += a.z - b.z;
    this.s.clampCamera();
  }

  private keydown(e: KeyboardEvent): void {
    if (e.target instanceof HTMLInputElement || e.target instanceof HTMLSelectElement || e.isComposing) return;
    if (this.host.blocked()) return;
    const s = this.s, k = e.key.length === 1 ? e.key.toLowerCase() : e.key;
    if (k.startsWith('Arrow')) { this.keys.add(k); e.preventDefault(); return; }
    const digit = /^Digit([1-9])$/.exec(e.code);
    if (digit) {
      e.preventDefault();
      // Browsers keep Ctrl+number for their tabs, so Alt+number assigns too.
      s.group(+digit[1], e.ctrlKey || e.altKey || e.metaKey ? 'assign' : e.shiftKey ? 'add' : 'recall');
      return;
    }
    if (e.ctrlKey || e.metaKey || e.altKey || e.repeat) return;
    if (k === 'Escape') { if (!s.cancelMode()) this.host.openMenu(); return; }
    if (k === ' ') { e.preventDefault(); this.host.recentAlert(); return; }
    if (k === 'p' || k === 'Pause') { this.host.togglePause(); return; }
    if (k === '+' || k === '=') { this.host.changeSpeed(1); return; }
    if (k === '-') { this.host.changeSpeed(-1); return; }
    if (k === 'h') { s.headquarters(); return; }
    if (k === 'g') { s.nextFactory(); return; }
    if (k === 'b') { s.builder(); return; }
    if (k === 'm') { this.host.toggleMinimap(); return; }
    if (k === 'i') { s.nextIdleWorker(); return; }
    if (this.host.hotkey(k)) e.preventDefault();
  }

  update(dt: number): void {
    const s = this.s, st = s.view.stage, m = this.mouse;
    if (this.host.blocked()) { s.cursorOnBoard = false; s.hover = 0; return; }
    let dx = 0, dy = 0;
    if (this.keys.has('ArrowLeft')) dx--; if (this.keys.has('ArrowRight')) dx++;
    if (this.keys.has('ArrowUp')) dy--; if (this.keys.has('ArrowDown')) dy++;
    if (this.host.settings.edgeScroll && m.inside && !this.drag && !this.panning && document.hasFocus()) {
      const E = 6;
      if (m.x <= E) dx--; else if (m.x >= innerWidth - E - 1) dx++;
      if (m.y <= E) dy--; else if (m.y >= innerHeight - E - 1) dy++;
    }
    if (dx || dy) { const v = innerHeight * 0.95 * this.host.settings.scrollSpeed * dt; st.pan(dx * v, dy * v); s.clampCamera(); }
    s.cursorOnBoard = m.inside && !m.overUi;
    if (s.cursorOnBoard) { s.cursor = this.point({ clientX: m.x, clientY: m.y }); s.hover = this.drag?.active ? 0 : s.pick(m.x, m.y)?.id ?? 0; } else s.hover = 0;
    const t = s.hover ? s.world.entity(s.hover) : undefined, foe = t && s.world.canTarget(ME, t), armed = s.units().some((u) => UNITS[u.def].weapon);
    const cur = s.mode.type === 'build' ? 'cell' : s.mode.type !== 'select' ? 'crosshair' : foe && armed ? 'crosshair' : t ? 'pointer' : 'default';
    if (st.canvas.style.cursor !== cur) st.canvas.style.cursor = cur;
  }
  get pointer(): { x: number; y: number } { return this.mouse; }
}

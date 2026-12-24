import { FACTIONS } from '../data/factions';
import { memorySectors } from '../sim/missions';
import { ME, type Session } from './session';

/** A diamond aligned with the camera: up on the map is up on the screen. */
export class Minimap {
  readonly canvas = document.createElement('canvas');
  private readonly ctx = this.canvas.getContext('2d')!;
  private readonly base: HTMLCanvasElement;
  private readonly fog: HTMLCanvasElement;
  private readonly fogData: ImageData;
  private readonly fogCtx: CanvasRenderingContext2D;
  private pings: { x: number; z: number; t: number; color: string }[] = [];
  private held = false;

  constructor(private readonly s: Session) {
    const map = s.world.map, S = map.size, make = (): [HTMLCanvasElement, CanvasRenderingContext2D, ImageData] => {
      const c = document.createElement('canvas'); c.width = c.height = S;
      const x = c.getContext('2d')!; return [c, x, x.createImageData(S, S)];
    };
    const [b, bc, bd] = make();
    for (let i = 0; i < S * S; i++) {
      const h = map.height[i], water = map.channel[i] && map.blocked[i], road = map.tiles[i] === 'highway_tile';
      const c = water ? [8, 60, 92] : map.blocked[i] ? [12, 20, 28] : road ? [58, 60, 74] : [30 + h * 26, 52 + h * 30, 64 + h * 30];
      bd.data.set([c[0], c[1], c[2], 255], i * 4);
    }
    bc.putImageData(bd, 0, 0);
    this.base = b;
    [this.fog, this.fogCtx, this.fogData] = make();
    this.canvas.className = 'minimap';
    this.canvas.setAttribute('aria-label', 'Minimap');
    this.canvas.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      const p = this.toWorld(e);
      if (!p) return;
      if (e.button === 2) { if (s.mode.type !== 'select') s.cancelMode(); else s.smart(p.x, p.z, null, e.shiftKey); return; }
      if (e.button !== 0) return;
      if (s.mode.type !== 'select' && s.mode.type !== 'build') { s.confirm(p.x, p.z, null, e.shiftKey); return; }
      this.held = true; this.canvas.setPointerCapture(e.pointerId); s.lookAt(p.x, p.z);
    });
    this.canvas.addEventListener('pointermove', (e) => { if (!this.held) return; const p = this.toWorld(e, true); if (p) s.lookAt(p.x, p.z); });
    for (const k of ['pointerup', 'pointercancel'] as const) this.canvas.addEventListener(k, () => { this.held = false; });
  }

  private toWorld(e: PointerEvent, clamp = false): { x: number; z: number } | null {
    const r = this.canvas.getBoundingClientRect(), S = this.s.world.map.size, k = r.width / (2 * S);
    const a = (e.clientX - r.left - r.width / 2) / k, b = (e.clientY - r.top) / k, x = (a + b) / 2, z = (b - a) / 2;
    if (!clamp && (x < 0 || z < 0 || x >= S || z >= S)) return null;
    return { x: Math.max(0, Math.min(S - 0.01, x)), z: Math.max(0, Math.min(S - 0.01, z)) };
  }
  ping(x: number, z: number, color = '#ff5a48'): void { this.pings.push({ x, z, t: performance.now(), color }); }

  draw(): void {
    const w = this.s.world, S = w.map.size, f = w.fog[ME], d = this.fogData.data, c = this.ctx;
    const px = Math.round(this.canvas.clientWidth * Math.min(2, devicePixelRatio)) || 200;
    if (this.canvas.width !== px) this.canvas.width = this.canvas.height = px;
    for (let i = 0; i < S * S; i++) {
      const rot = w.state.corruption[i];
      if (rot > 0.4 && f.explored[i]) { d[i * 4] = 150; d[i * 4 + 1] = 16; d[i * 4 + 2] = 22; d[i * 4 + 3] = f.visible[i] ? 120 : 170; } else { d[i * 4] = 1; d[i * 4 + 1] = 4; d[i * 4 + 2] = 9; d[i * 4 + 3] = f.visible[i] ? 0 : f.explored[i] ? 135 : 255; }
    }
    this.fogCtx.putImageData(this.fogData, 0, 0);
    const k = px / (2 * S);
    c.setTransform(1, 0, 0, 1, 0, 0); c.clearRect(0, 0, px, px);
    c.setTransform(k, k, -k, k, px / 2, 0); c.imageSmoothingEnabled = false;
    c.drawImage(this.base, 0, 0); c.drawImage(this.fog, 0, 0);
    const dot = (x: number, z: number, r: number, color: string): void => { c.fillStyle = color; c.fillRect(x - r, z - r, r * 2, r * 2); };
    const color = (o: number): string => (o === ME ? '#4fd0ff' : `#${FACTIONS[w.state.players[o].faction].color.toString(16).padStart(6, '0')}`);
    for (const n of w.state.nodes.values()) if (f.explored[w.cellAt(n.x, n.z)]) dot(n.x, n.z, 1, n.def === 'processor_node' ? '#ffb347' : '#5df0c0');
    for (const m of Object.values(w.state.players[ME].memory)) { const b = w.state.buildings.get(m.id); if (!b || !w.canSee(ME, b)) { c.globalAlpha = 0.6; dot(m.x, m.z, m.size / 2, color(m.owner)); c.globalAlpha = 1; } }
    for (const b of w.state.buildings.values()) if (w.canSee(ME, b)) dot(b.x, b.z, b.size / 2 + 0.2, color(b.owner));
    for (const u of w.state.units.values()) if (w.canSee(ME, u)) { const a = w.apparent(ME, u); dot(u.x, u.z, 0.95, a.owner === ME ? (this.s.selected.includes(u.id) ? '#ffffff' : '#8fe6ff') : color(a.owner)); }
    for (const q of memorySectors(w)) {
      c.strokeStyle = q.owner < 0 ? '#dfeaf0' : color(q.owner); c.lineWidth = 1.1; c.beginPath(); c.arc(q.x, q.z, q.r - 1, 0, 7); c.stroke();
      if (q.owner >= 0) { c.globalAlpha = 0.28; c.fillStyle = color(q.owner); c.fill(); c.globalAlpha = 1; }
    }
    const beat = (performance.now() % 1100) / 1100;
    for (const g of this.s.guide.slice(0, 8)) { c.strokeStyle = '#ffb347'; c.lineWidth = 1; c.globalAlpha = 1 - beat * 0.8; c.beginPath(); c.arc(g.x, g.z, 2 + beat * 5, 0, 7); c.stroke(); }
    c.globalAlpha = 1;
    c.strokeStyle = '#2f87ad'; c.lineWidth = 1 / k; c.strokeRect(0, 0, S, S);
    // Camera outline: the screen corners projected onto the board.
    const st = this.s.view.stage, r = st.canvas.getBoundingClientRect();
    c.beginPath();
    for (const [x, y] of [[r.left, r.top], [r.right, r.top], [r.right, r.bottom], [r.left, r.bottom]]) { const p = st.pick(x, y); c.lineTo(p.x, p.z); }
    c.closePath(); c.strokeStyle = '#e8f8ff'; c.lineWidth = 1.2 / k / Math.SQRT2 * (px / 220); c.stroke();
    const now = performance.now();
    this.pings = this.pings.filter((p) => now - p.t < 2400);
    for (const p of this.pings) { const a = ((now - p.t) % 800) / 800; c.strokeStyle = p.color; c.globalAlpha = 1 - a; c.beginPath(); c.arc(p.x, p.z, 2 + a * 9, 0, 7); c.stroke(); }
    c.globalAlpha = 1;
  }
}

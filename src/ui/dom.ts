type Props = { class?: string; text?: string; html?: never; title?: string; on?: Partial<Record<keyof HTMLElementEventMap, (e: never) => void>>; attrs?: Record<string, string> };

export function el<K extends keyof HTMLElementTagNameMap>(tag: K, p: Props = {}, ...children: (Node | string)[]): HTMLElementTagNameMap[K] {
  const n = document.createElement(tag);
  if (p.class) n.className = p.class;
  if (p.text !== undefined) n.textContent = p.text;
  if (p.title) n.title = p.title;
  for (const [k, v] of Object.entries(p.attrs ?? {})) n.setAttribute(k, v);
  for (const [k, f] of Object.entries(p.on ?? {})) n.addEventListener(k, f as unknown as EventListener);
  n.append(...children);
  return n;
}
/** Writes only when the value changed, so refreshes do not dirty the layout. */
export function text(n: HTMLElement, v: string): void { if (n.textContent !== v) n.textContent = v; }
export function toggle(n: HTMLElement, c: string, on: boolean): void { if (n.classList.contains(c) !== on) n.classList.toggle(c, on); }
export function image(n: HTMLImageElement, src: string): void { if (n.dataset.src !== src) { n.dataset.src = src; n.src = src; } }
export const clock = (s: number): string => { s = Math.max(0, Math.floor(s)); return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`; };

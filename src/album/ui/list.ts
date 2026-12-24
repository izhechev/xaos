import './list.css';
import { inside } from '../../screening/ui/panel.ts';
import { BACK } from '../page.ts';
import type { Row } from '../page.ts';
import { spoken, TRACKS, trackUrl } from '../tracks.ts';

/**
 * The part of the wall that can be clicked, tabbed to and read aloud: real links, in a
 * real list, laid over the paint. They have no looks of their own.
 */
export class List {
  readonly element: HTMLElement;
  /** The tracks, then the way back. */
  readonly rows: HTMLAnchorElement[];
  /** The row a pointer rests on, and the one the keyboard is on. -1 for none. */
  over = -1;
  focus = -1;
  private live = false;

  constructor(parent: HTMLElement, onBack: (byKey: boolean) => void) {
    const root = document.createElement('section');
    root.className = 'xaos-album';
    root.setAttribute('aria-label', 'XAOS, the album. Each track opens on Spotify.');
    this.element = root;
    const list = document.createElement('ol');
    this.rows = TRACKS.map((t) => {
      const item = document.createElement('li');
      const a = document.createElement('a');
      a.href = trackUrl(t);
      a.target = '_blank';
      a.rel = 'noopener';
      a.draggable = false;
      a.setAttribute('aria-label', spoken(t));
      item.append(a);
      list.append(item);
      return a;
    });
    const back = inside('#pari', onBack);
    back.setAttribute('aria-label', 'Back to the video');
    this.rows.push(back);
    this.rows.forEach((e, i) => this.watch(e, i));
    root.append(list, back);
    parent.append(root);
  }

  private watch(e: HTMLElement, i: number): void {
    // Fingers are followed by whoever holds the torch: they do not stay on the row they came down on.
    e.addEventListener('pointerenter', (p) => p.pointerType !== 'touch' && (this.over = i));
    e.addEventListener('pointerleave', (p) => p.pointerType !== 'touch' && this.over === i && (this.over = -1));
    e.addEventListener('focus', () => e.matches(':focus-visible') && (this.focus = i));
    e.addEventListener('blur', () => this.focus === i && (this.focus = -1));
    // Up and down, as in any list.
    e.addEventListener('keydown', (k) => {
      const step = k.key === 'ArrowDown' ? 1 : k.key === 'ArrowUp' ? -1 : 0;
      const next = this.rows[i + step];
      if (!step || !next) return;
      k.preventDefault();
      next.focus();
    });
  }

  show(live: boolean): void {
    if (live === this.live) return;
    this.live = live;
    this.element.toggleAttribute('data-live', live);
    if (!live) this.over = this.focus = -1;
  }

  /** Lays the links over their rows. Pixels, from the camera's point of view. */
  cover(rows: readonly Row[], place: (r: Row) => { x: number; y: number; w: number; h: number }): void {
    rows.forEach((r, i) => {
      const e = this.rows[i]!;
      const q = place(r);
      e.style.width = `${q.w.toFixed(1)}px`;
      e.style.height = `${q.h.toFixed(1)}px`;
      e.style.transform = `translate(${q.x.toFixed(1)}px, ${q.y.toFixed(1)}px)`;
    });
  }

  /** Arrived by keyboard: carry on from here. */
  take(): void {
    this.rows[0]!.focus({ preventScroll: true });
  }

  dispose(): void {
    this.element.remove();
  }
}

export { BACK };

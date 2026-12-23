import './enter-control.css';
import { setLine } from '../../garage/ui/glyphs.ts';

const NS = 'http://www.w3.org/2000/svg';

/** The only interface there is: [ ENTER XAOS ]. A real button, set in the alphabet of the place. */
export class EnterControl {
  readonly element: HTMLButtonElement;
  /** 0..1, pointer or keyboard focus resting on it. */
  attention = false;
  private live = false;
  private shown = -1;

  constructor(parent: HTMLElement, onEnter: () => void) {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'xaos-enter';
    b.setAttribute('aria-label', 'Enter XAOS');
    const text = setLine('ENTER XAOS', 58);
    const gap = 84;
    const w = text.width + (gap + 20) * 2;
    const svg = document.createElementNS(NS, 'svg');
    svg.setAttribute('viewBox', `0 -18 ${w} 136`);
    svg.setAttribute('aria-hidden', 'true');
    const group = (cls: string, x: number, paths: { x: number; d: string }[]): void => {
      const outer = document.createElementNS(NS, 'g');
      outer.setAttribute('class', cls);
      const g = document.createElementNS(NS, 'g');
      g.setAttribute('transform', `translate(${x} 0)`);
      for (const p of paths) {
        const e = document.createElementNS(NS, 'path');
        e.setAttribute('d', p.d);
        e.setAttribute('transform', `translate(${p.x} 0)`);
        g.append(e);
      }
      outer.append(g);
      svg.append(outer);
    };
    group('bracket left', 0, setLine('[').glyphs);
    group('text', gap + 20, text.glyphs);
    group('bracket right', w - 20, setLine(']').glyphs);
    b.append(svg);
    b.addEventListener('pointerenter', (e) => {
      if (e.pointerType !== 'touch') this.attention = true;
    });
    b.addEventListener('pointerleave', () => (this.attention = false));
    b.addEventListener('focus', () => (this.attention = b.matches(':focus-visible')));
    b.addEventListener('blur', () => (this.attention = false));
    b.addEventListener('click', () => {
      if (this.live) onEnter();
    });
    parent.append(b);
    this.element = b;
  }

  /** opacity 0..1; the control takes input once it is properly visible. */
  show(opacity: number): void {
    const live = opacity > 0.25;
    if (live !== this.live) {
      this.live = live;
      this.element.toggleAttribute('data-live', live);
      if (!live) this.attention = false;
    }
    if (Math.abs(opacity - this.shown) > 0.002) {
      this.shown = opacity;
      this.element.style.opacity = opacity.toFixed(3);
    }
  }

  dispose(): void {
    this.element.remove();
  }
}

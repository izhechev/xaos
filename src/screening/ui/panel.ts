import './panel.css';
import { setLine } from '../../garage/ui/glyphs.ts';
import { watchUrl } from '../links.ts';
import type { Links } from '../links.ts';

const NS = 'http://www.w3.org/2000/svg';

/** A line in the alphabet of the place. Only seen where the garage cannot be drawn. */
function lettering(text: string, brackets: boolean): SVGSVGElement {
  const line = setLine(text, 58);
  const pad = brackets ? 104 : 4;
  const svg = document.createElementNS(NS, 'svg');
  svg.setAttribute('viewBox', `${-pad} -18 ${line.width + pad * 2} 136`);
  svg.setAttribute('aria-hidden', 'true');
  const draw = (paths: { x: number; d: string }[], x: number): void => {
    for (const p of paths) {
      const e = document.createElementNS(NS, 'path');
      e.setAttribute('d', p.d);
      e.setAttribute('transform', `translate(${x + p.x} 0)`);
      svg.append(e);
    }
  };
  draw(line.glyphs, 0);
  if (brackets) {
    draw(setLine('[').glyphs, -pad);
    draw(setLine(']').glyphs, line.width + pad - 20);
  }
  return svg;
}

/** What is painted on the floor, in this order. */
export const PLACES = [
  { text: 'YOUTUBE', label: 'I$KREN on YouTube', key: 'youtube' },
  { text: 'SPOTIFY', label: 'XAOS on Spotify', key: 'spotify' },
  { text: 'APPLE MUSIC', label: 'I$KREN on Apple Music', key: 'appleMusic' },
  // Brackets, as on everything that happens here and not on another site.
  { text: '[ TRACKS ]', label: 'The tracks of the album', key: null },
] as const;

/** A link to another room. A plain click walks there; anything else is up to the browser. */
export function inside(hash: string, go: (byKey: boolean) => void): HTMLAnchorElement {
  const a = document.createElement('a');
  a.href = hash;
  a.draggable = false;
  a.addEventListener('click', (e) => {
    if (e.metaKey || e.ctrlKey || e.shiftKey || e.button !== 0) return;
    e.preventDefault();
    // A click made with the keyboard has no count.
    go(e.detail === 0);
  });
  return a;
}

export interface Rect {
  x: number;
  y: number;
  w: number;
  h: number;
}

/**
 * The part of the page that can be clicked, tabbed to and read aloud. Real links with
 * real addresses, laid over what the picture shows. They have no looks of their own:
 * the garage answers for them.
 */
export class Panel {
  readonly element: HTMLElement;
  readonly picture: HTMLAnchorElement;
  readonly names: HTMLAnchorElement[];
  /** Pointer or keyboard focus resting on them. */
  readonly attention = { picture: false, names: PLACES.map(() => false) };
  private live = false;

  /** onPlay: return true to take over from the link. onOn: the way to the next room. */
  constructor(parent: HTMLElement, links: Links, onPlay: (e: MouseEvent) => boolean, onOn: (byKey: boolean) => void) {
    const root = document.createElement('section');
    root.className = 'xaos-screening';
    root.setAttribute('aria-label', 'Pari');
    this.element = root;
    this.picture = this.link(watchUrl(links.video), 'Play Pari, the official video', 'PLAY PARI', 'xaos-picture', true, (on) => (this.attention.picture = on));
    this.picture.addEventListener('click', (e) => {
      // A new tab was asked for: that is what the address is there for.
      if (e.metaKey || e.ctrlKey || e.shiftKey || e.button !== 0) return;
      if (onPlay(e)) e.preventDefault();
    });
    const nav = document.createElement('nav');
    nav.setAttribute('aria-label', 'XAOS elsewhere');
    this.names = PLACES.map((p, i) => {
      const attend = (on: boolean): void => void (this.attention.names[i] = on);
      if (p.key) return this.link(links[p.key], p.label, p.text, 'xaos-name', false, attend);
      const a = inside('#tracks', onOn);
      this.dress(a, p.label, p.text, 'xaos-name', false, attend);
      return a;
    });
    nav.append(...this.names);
    root.append(this.picture, nav);
    parent.append(root);
  }

  private link(href: string, label: string, text: string, name: string, brackets: boolean, attend: (on: boolean) => void): HTMLAnchorElement {
    const a = document.createElement('a');
    a.href = href;
    a.target = '_blank';
    a.rel = 'noopener';
    a.draggable = false;
    this.dress(a, label, text, name, brackets, attend);
    return a;
  }

  private dress(a: HTMLElement, label: string, text: string, name: string, brackets: boolean, attend: (on: boolean) => void): void {
    a.className = name;
    a.setAttribute('aria-label', label);
    a.append(lettering(text, brackets));
    let release = 0;
    const set = (on: boolean): void => {
      clearTimeout(release);
      attend(on);
    };
    a.addEventListener('pointerenter', (e) => e.pointerType !== 'touch' && set(true));
    a.addEventListener('pointerleave', (e) => e.pointerType !== 'touch' && set(false));
    // A finger has no hover: light it on touch, and keep it lit until the tap has been seen.
    a.addEventListener('pointerdown', () => set(true));
    for (const n of ['pointerup', 'pointercancel'] as const) {
      a.addEventListener(n, (e) => {
        if (e.pointerType === 'touch') release = window.setTimeout(() => attend(false), n === 'pointerup' ? 700 : 0);
      });
    }
    a.addEventListener('focus', () => a.matches(':focus-visible') && set(true));
    a.addEventListener('blur', () => set(false));
  }

  /** Lets clicks through, or not. */
  show(live: boolean): void {
    if (live === this.live) return;
    this.live = live;
    this.element.toggleAttribute('data-live', live);
    if (!live) {
      this.attention.picture = false;
      this.attention.names.fill(false);
    }
  }

  static place(e: HTMLElement, r: Rect): void {
    e.style.width = `${r.w.toFixed(1)}px`;
    e.style.height = `${r.h.toFixed(1)}px`;
    e.style.transform = `translate(${r.x.toFixed(1)}px, ${r.y.toFixed(1)}px)`;
  }

  dispose(): void {
    this.element.remove();
  }
}

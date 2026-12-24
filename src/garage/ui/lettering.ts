import { setLine } from './glyphs.ts';

const NS = 'http://www.w3.org/2000/svg';

/** A line in the alphabet of the place, as a drawing. For wherever the garage cannot be. */
export function lettering(text: string, o: { brackets?: boolean; tracking?: number } = {}): SVGSVGElement {
  const line = setLine(text, o.tracking ?? 58);
  const pad = o.brackets ? 104 : 4;
  const svg = document.createElementNS(NS, 'svg');
  svg.setAttribute('viewBox', `${-pad} -18 ${line.width + pad * 2} 140`);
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
  if (o.brackets) {
    draw(setLine('[').glyphs, -pad);
    draw(setLine(']').glyphs, line.width + pad - 20);
  }
  return svg;
}

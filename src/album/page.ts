import { clamp } from '../garage/core/random.ts';
import { setLine } from '../garage/ui/glyphs.ts';
import { G } from '../garage/world/layout.ts';
import type { View } from '../screening/shot.ts';
import { CREDIT, TRACKS } from './tracks.ts';

/**
 * The wall behind the sheet, laid out like a page. Sizes are worked out in pixels, so
 * the lettering is equally easy to read everywhere, and then painted on the concrete at
 * whatever size that turns out to be.
 */

export const WALL = { z: G.zMin } as const;
/** The point of the wall the lens is held on. On a phone further right, or neither the lamp nor the old tag would be in the picture. */
const CENTRE = { x: 0, y: 2.5, z: G.zMin };
const CENTRE_TALL = { x: 3.2, y: 2.5, z: G.zMin };
const CENTRE_LOW = { x: 0.75, y: 2.5, z: G.zMin };

/** A line of lettering: left end and top of the capitals, in pixels from the top left of the page. */
export interface Line {
  text: string;
  x: number;
  y: number;
  /** Height of the capitals. */
  cap: number;
  tracking: number;
  /** Width of a stroke in glyph units. */
  weight: number;
  /** Only there while a torch is held on its row. */
  shy?: true;
}

export interface Row {
  /** What belongs to it and can be clicked. */
  x: number;
  y: number;
  w: number;
  h: number;
  lines: Line[];
}

export interface WallShot {
  portrait: boolean;
  aspect: number;
  width: number;
  height: number;
  /** Height of the eye. */
  eye: number;
  /** The point of the wall in the middle of the picture. */
  centre: { readonly x: number; readonly y: number; readonly z: number };
  /** Pixels per metre of wall. */
  scale: number;
  /** Just through the cloth, and standing still. */
  start: View;
  rest: View;
  /** The tracks, then the way back. */
  rows: Row[];
  notes: Line[];
  /** Painted part of the wall, in metres: left, bottom, width, height. */
  region: readonly [number, number, number, number];
}

const TRACKING = 44;
export const BACK = TRACKS.length;

const across = (text: string, cap: number, tracking = TRACKING): number => (setLine(text, tracking).width * cap) / 100;

/** Pixels on the page to metres on the wall. */
export function onWall(s: Pick<WallShot, 'width' | 'height' | 'scale' | 'rest' | 'centre'>, x: number, y: number): [number, number] {
  const mid = (s.height / 2) * (1 - s.rest.middle);
  return [s.centre.x + (x - s.width / 2) / s.scale, s.centre.y + (mid - y) / s.scale];
}

export function composeWall(width: number, height: number): WallShot {
  const aspect = width / height;
  const portrait = aspect < 0.82;
  // A phone on its side has room for six lines, so there are two columns of them.
  const low = !portrait && height < 620;
  const stacked = portrait || low;
  const columns = low ? 2 : 1;
  const per = Math.ceil(TRACKS.length / columns);
  // Rows as high as a fingertip, unless the page is too low for that many of them.
  const most = (height - 34) / (per + (stacked ? 0.95 : 1.55));
  const pitch = Math.min(most, portrait ? clamp(height * 0.066, 44, 66) : low ? clamp(height * 0.13, 40, 70) : clamp(height * 0.0515, 32, 60));

  const small = (stacked ? 0.18 : 0.285) * pitch;
  let cap = (stacked ? 0.29 : 0.5) * pitch;
  const gutter = portrait ? Math.max(20, width * 0.065) : Math.max(28, width * 0.055);
  const digits = across('11', small, 30);
  const lead = digits + cap * (stacked ? 0.95 : 1.25);
  const gap = cap * 1.25;
  const guests = (i: number): string => TRACKS[i]!.guests.join(', ').toUpperCase();
  const wide = (i: number): number => {
    const t = TRACKS[i]!;
    const title = across(t.title, cap);
    const aside = t.aside ? `(${t.aside})` : '';
    const g = guests(i);
    if (stacked) return lead + Math.max(title, across([aside, g].filter(Boolean).join('  '), small));
    return lead + title + (aside ? cap * 1.05 + across(aside, cap) : 0) + (g ? gap + across(g, small) : 0);
  };
  const room = (width - gutter * 2) / columns - (columns > 1 ? cap : 0);
  // The longest line has to fit.
  const widest = Math.max(...TRACKS.map((_, i) => wide(i)));
  if (widest > room) cap *= room / widest;

  const list = per * pitch;
  const foot = pitch * (stacked ? 0.95 : 1.55);
  const top = Math.max(portrait ? 22 : 14, (height - list - foot) * (portrait ? 0.46 : 0.47));
  const block = Math.max(...TRACKS.map((_, i) => wide(i)));
  // Left of the middle: the other side belongs to whoever was here before.
  const left = stacked ? gutter : Math.max(gutter, width * 0.455 - block / 2);

  const rows: Row[] = TRACKS.map((t, i) => {
    const column = Math.floor(i / per);
    const x = left + column * (room + cap * 2);
    const y = top + (i % per) * pitch;
    const number = String(i + 1);
    const lines: Line[] = [];
    const titleX = x + lead;
    const titleY = stacked ? y + pitch * 0.17 : y + (pitch - cap) / 2;
    lines.push({ text: number, x: x + digits - across(number, small, 30), y: titleY + cap - small, cap: small, tracking: 30, weight: 15 });
    lines.push({ text: t.title, x: titleX, y: titleY, cap, tracking: TRACKING, weight: 12 });
    const aside = t.aside ? `(${t.aside})` : '';
    let end: number;
    if (stacked) {
      const under = [aside, guests(i)].filter(Boolean).join('  ');
      if (under) lines.push({ text: under, x: titleX, y: titleY + cap + pitch * 0.13, cap: small, tracking: 50, weight: 14.5 });
      end = titleX + Math.max(across(t.title, cap), across(under || 'I', small, 50));
    } else {
      end = titleX + across(t.title, cap);
      if (aside) {
        lines.push({ text: aside, x: end + cap * 1.05, y: titleY, cap, tracking: TRACKING, weight: 12 });
        end += cap * 1.05 + across(aside, cap);
      }
      const g = guests(i);
      if (g) {
        lines.push({ text: g, x: end + gap, y: titleY + cap - small, cap: small, tracking: 50, weight: 14.5 });
        end += gap + across(g, small, 50);
      }
      // Where a click would lead. Nobody has to know before they ask. Far enough away not to pass for another guest.
      lines.push({ text: 'SPOTIFY', x: end + cap * 3.4, y: titleY + cap - small, cap: small, tracking: 50, weight: 14.5, shy: true });
      end += cap * 3.4 + across('SPOTIFY', small, 50);
    }
    return { x: x - cap * 0.6, y, w: stacked ? room + cap * 1.2 : end - x + cap * 1.4, h: pitch, lines };
  });

  // Under the list: who, when, and the way back.
  const base = top + list + foot - (stacked ? pitch * 0.5 : pitch * 0.72);
  const backCap = stacked ? cap : cap * 0.86;
  const back = '[ BACK ]';
  const backW = across(back, backCap, 58);
  const backX = portrait ? width - gutter - backW : low ? width - gutter - backW : left + lead;
  const backLine: Line = { text: back, x: backX, y: base - backCap / 2, cap: backCap, tracking: 58, weight: 9.5 };
  const from = Math.max(top + list, base - 28);
  rows.push({ x: backX - backCap, y: from, w: backW + backCap * 2, h: Math.min(height, base + 28) - from, lines: [backLine] });
  const credit = CREDIT.by.join(', ');
  const cx = stacked ? left + lead : backX + backW + cap * 3.2;
  const notes: Line[] = [
    { text: credit, x: cx, y: stacked ? base - small * 1.35 : base - small / 2, cap: small, tracking: 50, weight: 14.5 },
    { text: CREDIT.date, x: stacked ? cx : cx + across(credit, small, 50) + gap, y: stacked ? base + small * 0.55 : base - small / 2, cap: small, tracking: 50, weight: 14.5 },
  ];

  /* The wall is five metres high. The list takes most of it and leaves a strip of floor to stand on. */
  const scale = list / (portrait ? 4.1 : low ? 3.2 : 3.55);
  const middle = top + list / 2;
  const height2 = portrait ? 2.68 : low ? 2.7 : 2.56;
  const centre = portrait ? CENTRE_TALL : low ? CENTRE_LOW : CENTRE;
  const ndc = 1 - (2 * (middle + (height2 - centre.y) * scale)) / height;
  const distance = portrait ? 9.9 : 9.7;
  const tan = height / 2 / scale / distance;
  const rest: View = { distance, tan, middle: ndc };
  const start: View = { distance: 10.55, tan, middle: ndc };
  const s = { portrait, aspect, width, height, eye: portrait ? 1.62 : 1.58, centre, scale, start, rest, rows, notes };

  const all = [...rows.flatMap((r) => r.lines), ...notes];
  const pad = cap * 0.8;
  const [x0, y1] = onWall(s, Math.min(...all.map((l) => l.x)) - pad, Math.min(...all.map((l) => l.y)) - pad);
  const [x1, y0] = onWall(s, Math.max(...all.map((l) => l.x + across(l.text, l.cap, l.tracking))) + pad, Math.max(...all.map((l) => l.y + l.cap)) + pad * 1.4);
  return { ...s, region: [x0, y0, x1 - x0, y1 - y0] };
}

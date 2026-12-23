import { clamp } from '../garage/core/random.ts';
import { setLine } from '../garage/ui/glyphs.ts';
import { SCREEN } from '../garage/world/layout.ts';

/**
 * The composition: where the camera stands, how big the picture is, and where on the
 * floor the names have to be painted to be read from there. Everything is worked out
 * backwards from the page, so the lettering has the same size on every screen.
 */

export interface PaintedName {
  text: string;
  /** Middle of the line on the page, in half widths and half heights from the centre, y up. */
  x: number;
  y: number;
  /** One glyph unit, in the same measure. */
  ux: number;
  uy: number;
  /** What belongs to it on the floor: x0, x1, z0, z1. */
  bay: readonly [number, number, number, number];
  /** Where a torch held over it would shine. Same order, a little more generous. */
  pool: readonly [number, number, number, number];
}

/** Where the camera stands and how it looks. */
export interface View {
  /** From the sheet, in metres. */
  distance: number;
  /** Tangent of half the vertical field of view. */
  tan: number;
  /** Where the middle of the picture sits on the page, -1 bottom to 1 top. */
  middle: number;
}

export interface Shot {
  portrait: boolean;
  aspect: number;
  /** Height of the eye. */
  eye: number;
  /** Walking in, waiting, and while the video runs. */
  start: View;
  rest: View;
  /**
   * Further away but with a longer lens: the picture comes towards us and what is painted
   * on the floor stays where it was.
   */
  play: View;
  names: PaintedName[];
  /** Painted part of the floor: x0, z0, width, depth. */
  region: readonly [number, number, number, number];
}

const TRACKING = 58;

/** How far off the vertical middle the lens has to be shifted to put the picture there. */
export const lensShift = (v: View, eye: number): number => (SCREEN.y - eye) / (v.distance * v.tan) - v.middle;

/** How far away the floor is that shows at this height on the page. */
export const floorAt = (v: View, eye: number, y: number): number => -eye / (v.tan * (y + lensShift(v, eye)));

/** The point on the floor that shows at this place on the page: x and z. */
export function onFloor(s: Pick<Shot, 'aspect' | 'eye'>, v: View, x: number, y: number): [number, number] {
  const d = floorAt(v, s.eye, y);
  return [SCREEN.x + x * d * v.tan * s.aspect, SCREEN.z + v.distance - d];
}

/** The lens that makes the picture take this share of the page's width from this far away. */
const lensFor = (share: number, aspect: number, distance: number): number => SCREEN.hw / (share * aspect * distance);

export function composeShot(width: number, height: number, names: readonly string[]): Shot {
  const aspect = width / height;
  const portrait = aspect < 0.82;
  const eye = portrait ? 1.55 : 1.5;
  // Share of the page the picture takes: as wide as it can be in the hand, held back on a desk so there is room around it.
  const share = portrait ? 0.93 : Math.min(0.5 + 0.22 * clamp((1.5 - aspect) / 0.68, 0, 1), (0.5 * 16) / 9 / aspect);
  const grow = portrait ? 1.055 : Math.min(1.4, 0.92 / share);
  const d = portrait ? 11.2 : 8.4;
  const rest: View = { distance: d, tan: lensFor(share, aspect, d), middle: portrait ? 0.2 : 0.13 };
  const start: View = { ...rest, distance: d + (portrait ? 1.5 : 1.2) };
  const back = d + (portrait ? 0.8 : 3.2 * clamp((grow - 1) / 0.35, 0, 1));
  const play: View = { distance: back, tan: lensFor(share * grow, aspect, back), middle: portrait ? 0.21 : 0.13 + 0.09 * clamp((grow - 1) / 0.35, 0, 1) };

  const cap = portrait ? clamp(width * 0.05, 17, 30) : clamp(9 + width * 0.0092, 17, 34);
  const out: PaintedName[] = [];
  const rows = portrait ? [-0.52, -0.675, -0.83] : [-0.8, -0.8, -0.8];
  const widest = Math.max(...names.map((n) => setLine(n, TRACKING).width));
  names.forEach((text, i) => {
    const y = rows[i]!;
    const mid = floorAt(rest, eye, y);
    // Metres across that one pixel covers at this depth.
    const pixel = (2 * mid * rest.tan * aspect) / width;
    const at = (h: number): number => SCREEN.z + d - floorAt(rest, eye, h);
    const third = Math.min(2.35, width * 0.315 * pixel);
    // Pixels per glyph unit: narrower than drawn if the longest name would not fit its bay.
    const unit = portrait ? cap / 100 : Math.min(cap / 100, (third * 0.82) / pixel / widest);
    const cx = portrait ? 0 : (i - 1) * third;
    // Generous to fingers: well over 44 px high.
    const reach = Math.max(cap * 1.55, 33) / height;
    // Rows on a tall page are close together: there the light has to stay in its lane.
    const glow = portrait ? 0.077 : Math.max(0.13, (cap * 4.2) / height);
    const pool = [cx - (portrait ? width * 0.46 * pixel : third / 2), cx + (portrait ? width * 0.46 * pixel : third / 2), at(y + glow), at(Math.max(-0.985, y - glow))] as const;
    const bay = portrait
      ? ([-width * 0.44 * pixel, width * 0.44 * pixel, at(y + reach), at(y - reach)] as const)
      : ([cx - third / 2, cx + third / 2, at(y + reach * 1.25), at(y - reach * 1.25)] as const);
    out.push({ text, x: (cx / pixel / width) * 2, y, ux: (unit / width) * 2, uy: (cap / 100 / height) * 2, bay, pool });
  });
  const x0 = Math.min(...out.map((n) => n.pool[0])) - 0.1;
  const x1 = Math.max(...out.map((n) => n.pool[1])) + 0.1;
  const z0 = Math.min(...out.map((n) => n.pool[2])) - 0.1;
  const z1 = Math.max(...out.map((n) => n.pool[3])) + 0.1;
  return { portrait, aspect, eye, start, rest, play, names: out, region: [x0, z0, x1 - x0, z1 - z0] };
}

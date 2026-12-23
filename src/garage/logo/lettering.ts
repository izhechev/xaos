/**
 * XAOS lettering.
 *
 * The letters are not extruded type. Every letter is a handful of "blades":
 * a centre line with independent left/right half widths and a ridge height,
 * like a forged sword. Blades are melted together with a smooth maximum, which
 * leaves molten webbing where they cross and razor tips where they end. "Cuts"
 * are the same thing subtracted: slits opened in the metal while it was hot.
 *
 * Units: 1 = cap height. y is up. Each letter has its own local origin at the
 * lower-left of its cap box.
 */

/** x, y, half width left of travel, half width right of travel, ridge height */
export type Knot = readonly [number, number, number, number, number];

export interface Blade {
  readonly knots: readonly Knot[];
  readonly cut?: boolean;
}

export interface Letter {
  readonly char: string;
  readonly advance: number;
  readonly blades: readonly Blade[];
  /** Low points where liquid metal gathers. */
  readonly tips: readonly (readonly [number, number])[];
}

/** How the four letters are set. */
export interface Lockup {
  /** Cap height in metres. */
  readonly scale: number;
  readonly letters: readonly Letter[];
  /** Per letter: x, y of its origin in cap heights. */
  readonly place: readonly (readonly [number, number])[];
}

const blade = (...knots: Knot[]): Blade => ({ knots });
/** A slit. Its ends have negative width, so the trench rises to the surface and vanishes. */
const slit = (...path: [number, number][]): Blade => ({
  cut: true,
  knots: path.map(([x, y], i) => {
    const end = i === 0 || i === path.length - 1;
    return [x, y, end ? -0.05 : 0.02, end ? -0.05 : 0.018, 0.05] as const;
  }),
});
/** A short thorn: base x/y, tip x/y, half width at the base, sideways bend. */
const thorn = (x0: number, y0: number, x1: number, y1: number, w: number, bend = 0): Blade => {
  const mx = x0 + (x1 - x0) * 0.42 - (y1 - y0) * bend;
  const my = y0 + (y1 - y0) * 0.42 + (x1 - x0) * bend;
  return { knots: [[x0, y0, w, w, w * 1.3], [mx, my, w * 0.6, w * 0.6, w * 0.85], [x1, y1, 0, 0, 0]] };
};

export const LETTER_X: Letter = {
  char: 'X',
  advance: 0.93,
  tips: [[1.02, -0.3], [-0.12, -0.27]],
  blades: [
    // Heavy diagonal: a hooked beak, a swollen middle, a fang.
    blade(
      [-0.3, 0.78, 0.0, 0.0, 0.0],
      [-0.14, 0.965, 0.03, 0.04, 0.045],
      [0.06, 0.965, 0.075, 0.085, 0.09],
      [0.25, 0.7, 0.115, 0.105, 0.12],
      [0.44, 0.45, 0.13, 0.125, 0.14],
      [0.66, 0.17, 0.11, 0.1, 0.12],
      [0.83, -0.02, 0.055, 0.06, 0.07],
      [1.02, -0.3, 0.0, 0.0, 0.0],
    ),
    // Light diagonal: a scythe sweeping down and out to the left.
    blade(
      [1.0, 1.22, 0.0, 0.0, 0.0],
      [0.88, 0.99, 0.045, 0.035, 0.05],
      [0.7, 0.76, 0.07, 0.07, 0.085],
      [0.46, 0.49, 0.06, 0.065, 0.085],
      [0.2, 0.2, 0.075, 0.07, 0.09],
      [-0.06, -0.01, 0.065, 0.045, 0.065],
      [-0.42, -0.1, 0.028, 0.022, 0.03],
      [-0.86, -0.02, 0.0, 0.0, 0.0],
    ),
    thorn(0.08, 0.93, 0.36, 1.16, 0.042, -0.12),
    thorn(0.78, 0.06, 0.5, -0.2, 0.042, -0.1),
    thorn(0.9, 0.96, 0.7, 1.13, 0.032, 0.12),
    thorn(0.02, 0.03, -0.12, -0.27, 0.035, 0.14),
    thorn(0.3, 0.45, 0.03, 0.5, 0.05, 0.05),
    slit([0.17, 0.86], [0.32, 0.65], [0.47, 0.44], [0.71, 0.13]),
  ],
};

export const LETTER_A: Letter = {
  char: 'A',
  advance: 0.9,
  tips: [[0.79, -0.56], [0.2, -0.2]],
  blades: [
    // Left leg: thin scythe.
    blade(
      [0.54, 1.2, 0.0, 0.0, 0.0],
      [0.44, 0.92, 0.035, 0.035, 0.045],
      [0.32, 0.58, 0.052, 0.05, 0.065],
      [0.18, 0.24, 0.07, 0.06, 0.08],
      [0.03, 0.02, 0.055, 0.045, 0.06],
      [-0.22, -0.14, 0.0, 0.0, 0.0],
    ),
    // Right leg: the sword.
    blade(
      [0.3, 1.58, 0.0, 0.0, 0.0],
      [0.4, 1.17, 0.04, 0.035, 0.045],
      [0.52, 0.8, 0.09, 0.08, 0.1],
      [0.64, 0.43, 0.125, 0.11, 0.135],
      [0.72, 0.12, 0.105, 0.105, 0.12],
      [0.77, -0.12, 0.05, 0.055, 0.065],
      [0.79, -0.56, 0.0, 0.0, 0.0],
    ),
    // Crossbar: a thorn that runs through both legs.
    blade(
      [-0.2, 0.42, 0.0, 0.0, 0.0],
      [0.04, 0.35, 0.02, 0.022, 0.03],
      [0.32, 0.31, 0.038, 0.04, 0.052],
      [0.62, 0.33, 0.035, 0.035, 0.05],
    ),
    thorn(0.44, 0.98, 0.08, 1.14, 0.042, -0.1),
    thorn(0.76, 0.04, 1.02, -0.12, 0.05, 0.16),
    thorn(0.12, 0.13, 0.2, -0.2, 0.034, -0.1),
    slit([0.52, 0.9], [0.65, 0.52], [0.745, 0.06]),
  ],
};

export const LETTER_O: Letter = {
  char: 'O',
  advance: 0.98,
  tips: [[0.12, -0.34], [0.84, -0.26]],
  blades: [
    // Left crescent.
    blade(
      [0.9, 1.36, 0.0, 0.0, 0.0],
      [0.62, 1.08, 0.035, 0.04, 0.05],
      [0.3, 0.87, 0.075, 0.075, 0.09],
      [0.13, 0.52, 0.12, 0.125, 0.14],
      [0.25, 0.17, 0.09, 0.085, 0.105],
      [0.54, -0.03, 0.045, 0.045, 0.055],
      [0.84, -0.26, 0.0, 0.0, 0.0],
    ),
    // Right crescent.
    blade(
      [0.1, 1.2, 0.0, 0.0, 0.0],
      [0.42, 1.0, 0.04, 0.04, 0.05],
      [0.72, 0.84, 0.08, 0.07, 0.09],
      [0.87, 0.5, 0.115, 0.11, 0.13],
      [0.75, 0.16, 0.085, 0.08, 0.1],
      [0.47, -0.05, 0.045, 0.045, 0.055],
      [0.12, -0.34, 0.0, 0.0, 0.0],
    ),
    thorn(0.06, 0.62, -0.13, 0.84, 0.045, -0.1),
    thorn(0.9, 0.66, 1.06, 0.9, 0.04, 0.12),
    slit([0.25, 0.83], [0.112, 0.5], [0.24, 0.17]),
  ],
};

/** The O under the X in the portrait crest: its upper horns are cut short so they stay clear of the fang above. */
export const LETTER_O_CREST: Letter = {
  ...LETTER_O,
  blades: LETTER_O.blades.map((b, i): Blade => {
    if (i === 0) return { knots: [[0.78, 1.2, 0, 0, 0], ...b.knots.slice(1)] };
    if (i === 1) return { knots: [[0.14, 1.13, 0, 0, 0], ...b.knots.slice(1)] };
    return b;
  }),
};

export const LETTER_S: Letter = {
  char: 'S',
  advance: 0.82,
  tips: [[0.76, -0.27]],
  blades: [
    // Spine.
    blade(
      [0.98, 0.64, 0.0, 0.0, 0.0],
      [0.82, 0.88, 0.045, 0.04, 0.055],
      [0.52, 0.965, 0.07, 0.065, 0.08],
      [0.22, 0.84, 0.09, 0.09, 0.105],
      [0.22, 0.61, 0.1, 0.105, 0.12],
      [0.5, 0.43, 0.125, 0.12, 0.14],
      [0.7, 0.2, 0.1, 0.1, 0.115],
      [0.48, 0.0, 0.065, 0.065, 0.08],
      [0.14, 0.05, 0.04, 0.045, 0.055],
      [-0.1, 0.34, 0.0, 0.0, 0.0],
    ),
    // Upper horn.
    blade([0.5, 0.96, 0.04, 0.04, 0.06], [0.84, 1.05, 0.032, 0.03, 0.042], [1.24, 1.26, 0.0, 0.0, 0.0]),
    // Tail that answers the scythe of the X.
    blade(
      [0.36, -0.01, 0.04, 0.04, 0.06],
      [0.7, -0.06, 0.042, 0.038, 0.05],
      [1.08, -0.1, 0.024, 0.022, 0.03],
      [1.62, -0.02, 0.0, 0.0, 0.0],
    ),
    thorn(0.2, 0.9, 0.08, 1.18, 0.04, 0.12),
    thorn(0.62, 0.02, 0.76, -0.27, 0.04, 0.12),
    thorn(0.16, 0.66, -0.04, 0.6, 0.045, 0.08),
    slit([0.22, 0.64], [0.49, 0.44], [0.71, 0.18]),
  ],
};

/** Landscape: one line, scythes reaching out past the pillars. */
export const LOCKUP_LINE: Lockup = {
  scale: 1.8,
  letters: [LETTER_X, LETTER_A, LETTER_O, LETTER_S],
  place: [[0, 0], [1.05, 0], [2.0, 0], [3.1, 0]],
};

/** Portrait: a crest, XA over OS. The sword of the A runs into the S. */
export const LOCKUP_STACK: Lockup = {
  scale: 1.62,
  letters: [LETTER_X, LETTER_A, LETTER_O_CREST, LETTER_S],
  place: [[0, 1.4], [1.02, 1.4], [0.0, 0], [1.1, 0]],
};

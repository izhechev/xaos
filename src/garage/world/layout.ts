import { Vector3 } from 'three';
import { fbm2, noise2 } from '../core/random.ts';

/**
 * The garage, in metres. y is up, the camera looks down -z, the sculpture hangs at the origin.
 * This file is the single source of truth: the meshes, the light baker and the
 * fog volume are all generated from it.
 */
export const G = {
  halfW: 17.5,
  zMin: -49,
  zMax: 21,
  ceil: 5.0,
  slab: 0.42,
  cols: [-13.4, -5.4, 5.4, 13.4] as const,
  row0: -45.5,
  rowStep: 7,
  rows: 10,
  pillar: { x: 0.55, z: 0.62 },
  beam: { half: 0.28, drop: 0.62 },
  girder: { half: 0.42, drop: 0.9 },
} as const;

/** The breach in the slab, directly behind the sculpture. */
export const HOLE = {
  x: 0.55,
  z: -1.95,
  rx: 2.15,
  rz: 1.05,
  segments: 48,
  /** Direction the outside light falls. */
  dir: new Vector3(-0.13, -1, 0.27).normalize(),
} as const;

export const holeRadii: Float32Array = (() => {
  const r = new Float32Array(HOLE.segments);
  for (let i = 0; i < HOLE.segments; i++) {
    const a = (i / HOLE.segments) * Math.PI * 2;
    const cx = Math.cos(a);
    const sy = Math.sin(a);
    // Broken concrete snaps in facets, then crumbles.
    const facet = Math.round((fbm2(cx * 1.4 + 8.2, sy * 1.4 + 3.1, 2) * 0.5 + 0.5) * 7) / 7;
    r[i] = 0.74 + facet * 0.3 + noise2(cx * 5.1, sy * 5.1 + 40) * 0.1 + noise2(cx * 13, sy * 13) * 0.045;
  }
  return r;
})();

export function holeRadiusAt(angle: number): number {
  const n = HOLE.segments;
  const f = (((angle / (Math.PI * 2)) % 1) + 1) % 1;
  const i = Math.floor(f * n);
  const t = f * n - i;
  return holeRadii[i % n]! * (1 - t) + holeRadii[(i + 1) % n]! * t;
}

/**
 * The sheet at the far end that a film is thrown onto, once the power is out. It is
 * only there for shaders compiled with SCREENING, and then it is what lights the place.
 */
export const SCREEN = {
  x: 0,
  y: 2.3,
  z: -38.1,
  /** Half size of the picture, 16:9. */
  hw: 3.2,
  hh: 1.8,
  /** Half size of the cloth around it. */
  cw: 3.47,
  ch: 1.99,
  /** The projector's lens, above and behind whoever is watching. */
  lens: new Vector3(0.45, 3.05, -21.6),
  /** Share of the light that comes out of the back of the cloth. */
  through: 0.5,
} as const;

/** Four independently switched circuits. Every lighting texture stores one circuit per channel. */
export const CIRCUIT = { STRUGGLE: 0, BREACH: 1, EMERGENCY: 2, KEY: 3 } as const;

export interface Tube {
  group: number;
  /** End points of the light as the baker sees it. A row of fittings is one long line. */
  a: Vector3;
  b: Vector3;
  /** Direction the reflector throws light. */
  down: Vector3;
  /** Radiant intensity broadside, whole line. */
  power: number;
  /** The physical fittings along the line. */
  fittings: { a: Vector3; b: Vector3 }[];
}

export interface Bulb {
  group: number;
  p: Vector3;
  /** Outward normal of the surface the lamp is bolted to. */
  n: Vector3;
  power: number;
}

const HALF_TUBE = 0.59;

function tube(group: number, c: [number, number, number], dir: [number, number, number], roll: number, power: number): Tube {
  const d = new Vector3(...dir).normalize();
  const centre = new Vector3(...c);
  const side = new Vector3().crossVectors(d, new Vector3(0, 1, 0)).normalize();
  const down = new Vector3().crossVectors(d, side).normalize();
  if (down.y > 0) down.negate();
  down.multiplyScalar(Math.cos(roll)).addScaledVector(side, Math.sin(roll)).normalize();
  const a = centre.clone().addScaledVector(d, -HALF_TUBE);
  const b = centre.clone().addScaledVector(d, HALF_TUBE);
  return { group, a, b, down, power, fittings: [{ a, b }] };
}

/** A run of fittings along the aisle. */
function row(group: number, x: number, y: number, z0: number, z1: number, n: number, power: number): Tube {
  const step = (z1 - z0) / n;
  const fittings = Array.from({ length: n }, (_, i) => {
    const z = z0 + (i + 0.5) * step;
    return { a: new Vector3(x, y, z - HALF_TUBE), b: new Vector3(x, y, z + HALF_TUBE) };
  });
  return { group, a: new Vector3(x, y, z0), b: new Vector3(x, y, z1), down: new Vector3(0, -1, 0), power, fittings };
}

/** Sorted by circuit: STRUGGLE first, then KEY. The shaders rely on the order. */
export const TUBES: readonly Tube[] = [
  // The one that will not start: behind the sculpture to the left, one chain gone.
  tube(CIRCUIT.STRUGGLE, [-3.35, 3.78, -7.4], [0.93, -0.27, 0.24], 0.25, 13),
  tube(CIRCUIT.STRUGGLE, [-9.3, 4.05, -1.4], [0.06, 0.0, 1], 0.0, 12),
  // Key circuit: two runs over the aisle behind the camera. The chrome sees them, the visitor does not.
  row(CIRCUIT.KEY, -2.55, 4.0, 4.6, 19.6, 8, 40),
  row(CIRCUIT.KEY, 2.75, 4.0, 4.6, 19.6, 8, 40),
  // Behind the S, so the end of the word has something to stand against.
  tube(CIRCUIT.KEY, [7.9, 3.95, -12.6], [1, 0.05, -0.35], 0.1, 17),
  tube(CIRCUIT.KEY, [0.4, 3.95, -28.4], [1, 0.03, 0.05], 0.0, 30),
];

export const N_STRUGGLE = TUBES.filter((t) => t.group === CIRCUIT.STRUGGLE).length;
export const N_KEY = TUBES.length - N_STRUGGLE;

export const BULBS: readonly Bulb[] = [
  { group: CIRCUIT.EMERGENCY, p: new Vector3(2.1, 2.95, -48.7), n: new Vector3(0, 0, 1), power: 13 },
  { group: CIRCUIT.EMERGENCY, p: new Vector3(4.72, 3.0, -17.5), n: new Vector3(-1, 0, 0), power: 3.2 },
  { group: CIRCUIT.EMERGENCY, p: new Vector3(17.36, 2.9, -8.4), n: new Vector3(-1, 0, 0), power: 9 },
  { group: CIRCUIT.EMERGENCY, p: new Vector3(4.72, 2.7, 10.5), n: new Vector3(-1, 0, 0), power: 2.6 },
];

/** The ones still burning when the film runs. As many as above: the shaders count on it. */
export const NIGHT_BULBS: readonly Bulb[] = [
  { group: CIRCUIT.EMERGENCY, p: new Vector3(-9.1, 2.95, -48.7), n: new Vector3(0, 0, 1), power: 9 },
  // Over the sheet, next to the name: the lamp that says something is running.
  { group: CIRCUIT.EMERGENCY, p: new Vector3(1.23, 4.7, -38.1), n: new Vector3(0, 0, 1), power: 1.1 },
  { group: CIRCUIT.EMERGENCY, p: new Vector3(17.36, 2.9, -41.2), n: new Vector3(-1, 0, 0), power: 7 },
  // Beside the list on the end wall, hidden by the sheet from the front.
  { group: CIRCUIT.EMERGENCY, p: new Vector3(4.35, 3.66, -48.7), n: new Vector3(0, 0, 1), power: 2.6 },
];

export type ChartKind = 0 | 1 | 2 | 3 | 4;
export const KIND = { FLOOR: 0, CEILING: 1, WALL: 2, PILLAR: 3, BEAM: 4 } as const;

/** One flat lightmapped rectangle: atlas rect in texels plus its placement in the world. */
export interface Chart {
  kind: ChartKind;
  rect: readonly [number, number, number, number];
  origin: Vector3;
  u: Vector3;
  v: Vector3;
  n: Vector3;
  /** Column / row index, for per-element variation. */
  col: number;
  row: number;
  face: number;
}

export const ATLAS = { w: 1024, h: 704 } as const;

const V = (x: number, y: number, z: number): Vector3 => new Vector3(x, y, z);

export function buildCharts(): Chart[] {
  const out: Chart[] = [];
  const W = G.halfW * 2;
  const L = G.zMax - G.zMin;
  const H = G.ceil;
  const add = (kind: ChartKind, rect: Chart['rect'], origin: Vector3, u: Vector3, v: Vector3, n: Vector3, col = 0, row = 0, face = 0): void => {
    out.push({ kind, rect, origin, u, v, n, col, row, face });
  };
  add(KIND.FLOOR, [0, 0, 256, 512], V(-G.halfW, 0, G.zMin), V(W, 0, 0), V(0, 0, L), V(0, 1, 0));
  add(KIND.CEILING, [256, 0, 256, 512], V(-G.halfW, H, G.zMin), V(W, 0, 0), V(0, 0, L), V(0, -1, 0));
  add(KIND.WALL, [512, 0, 512, 40], V(-G.halfW, 0, G.zMin), V(0, 0, L), V(0, H, 0), V(1, 0, 0), 0, 0, 0);
  add(KIND.WALL, [512, 40, 512, 40], V(G.halfW, 0, G.zMin), V(0, 0, L), V(0, H, 0), V(-1, 0, 0), 0, 0, 1);
  add(KIND.WALL, [512, 80, 256, 40], V(-G.halfW, 0, G.zMin), V(W, 0, 0), V(0, H, 0), V(0, 0, 1), 0, 0, 2);
  add(KIND.WALL, [768, 80, 256, 40], V(-G.halfW, 0, G.zMax), V(W, 0, 0), V(0, H, 0), V(0, 0, -1), 0, 0, 3);
  for (let r = 0; r < G.rows; r++) {
    const z = G.row0 + r * G.rowStep;
    const y = H - G.beam.drop;
    const b = G.beam.half;
    const y0 = 120 + r * 18;
    add(KIND.BEAM, [512, y0, 256, 6], V(-G.halfW, y, z - b), V(W, 0, 0), V(0, 0, 2 * b), V(0, -1, 0), 0, r, 0);
    add(KIND.BEAM, [512, y0 + 6, 256, 6], V(-G.halfW, y, z + b), V(W, 0, 0), V(0, G.beam.drop, 0), V(0, 0, 1), 0, r, 1);
    add(KIND.BEAM, [512, y0 + 12, 256, 6], V(-G.halfW, y, z - b), V(W, 0, 0), V(0, G.beam.drop, 0), V(0, 0, -1), 0, r, 2);
  }
  for (let c = 0; c < 4; c++) {
    const x = G.cols[c]!;
    const y = H - G.girder.drop;
    const g = G.girder.half;
    const y0 = 300 + c * 24;
    add(KIND.BEAM, [512, y0, 512, 8], V(x - g, y, G.zMin), V(0, 0, L), V(2 * g, 0, 0), V(0, -1, 0), c, 0, 3);
    add(KIND.BEAM, [512, y0 + 8, 512, 8], V(x + g, y, G.zMin), V(0, 0, L), V(0, G.girder.drop, 0), V(1, 0, 0), c, 0, 4);
    add(KIND.BEAM, [512, y0 + 16, 512, 8], V(x - g, y, G.zMin), V(0, 0, L), V(0, G.girder.drop, 0), V(-1, 0, 0), c, 0, 5);
  }
  for (let r = 0; r < G.rows; r++) {
    for (let c = 0; c < 4; c++) {
      const i = r * 4 + c;
      const x = G.cols[c]!;
      const z = G.row0 + r * G.rowStep;
      const { x: px, z: pz } = G.pillar;
      const bx = (i % 16) * 64;
      const by = 512 + Math.floor(i / 16) * 64;
      add(KIND.PILLAR, [bx, by, 16, 64], V(x + px, 0, z - pz), V(0, 0, 2 * pz), V(0, H, 0), V(1, 0, 0), c, r, 0);
      add(KIND.PILLAR, [bx + 16, by, 16, 64], V(x - px, 0, z - pz), V(0, 0, 2 * pz), V(0, H, 0), V(-1, 0, 0), c, r, 1);
      add(KIND.PILLAR, [bx + 32, by, 16, 64], V(x - px, 0, z + pz), V(2 * px, 0, 0), V(0, H, 0), V(0, 0, 1), c, r, 2);
      add(KIND.PILLAR, [bx + 48, by, 16, 64], V(x - px, 0, z - pz), V(2 * px, 0, 0), V(0, H, 0), V(0, 0, -1), c, r, 3);
    }
  }
  return out;
}

/** Atlas coordinate of a chart-local position. Half a texel inset, so filtering never leaves the chart. */
export function chartUv(c: Chart, s: number, t: number, scale: number): [number, number] {
  const [x, y, w, h] = c.rect;
  const i = 0.5 / scale;
  return [(x + i + s * (w - 2 * i)) / ATLAS.w, (y + i + t * (h - 2 * i)) / ATLAS.h];
}

const f = (x: number): string => (Number.isInteger(x) ? x.toFixed(1) : String(+x.toFixed(6)));

/** The same numbers for GLSL. */
export const LAYOUT_GLSL = /* glsl */ `
#define SCREEN_C vec3(${f(SCREEN.x)}, ${f(SCREEN.y)}, ${f(SCREEN.z)})
#define SCREEN_H vec2(${f(SCREEN.hw)}, ${f(SCREEN.hh)})
#define SHEET_H vec2(${f(SCREEN.cw)}, ${f(SCREEN.ch)})
#define LENS vec3(${f(SCREEN.lens.x)}, ${f(SCREEN.lens.y)}, ${f(SCREEN.lens.z)})
#define THROUGH ${f(SCREEN.through)}
#define HALF_W ${f(G.halfW)}
#define Z_MIN ${f(G.zMin)}
#define Z_MAX ${f(G.zMax)}
#define Z_LEN ${f(G.zMax - G.zMin)}
#define CEIL ${f(G.ceil)}
#define ROW0 ${f(G.row0)}
#define ROW_STEP ${f(G.rowStep)}
#define ROWS ${G.rows}
#define PILLAR vec2(${f(G.pillar.x)}, ${f(G.pillar.z)})
#define BEAM_HALF ${f(G.beam.half)}
#define BEAM_DROP ${f(G.beam.drop)}
#define GIRDER_HALF ${f(G.girder.half)}
#define GIRDER_DROP ${f(G.girder.drop)}
#define ATLAS vec2(${f(ATLAS.w)}, ${f(ATLAS.h)})
const float COLS[4] = float[4](${G.cols.map(f).join(', ')});
#define HOLE_C vec2(${f(HOLE.x)}, ${f(HOLE.z)})
#define HOLE_R vec2(${f(HOLE.rx)}, ${f(HOLE.rz)})
#define HOLE_DIR vec3(${f(HOLE.dir.x)}, ${f(HOLE.dir.y)}, ${f(HOLE.dir.z)})
#define HOLE_N ${HOLE.segments}
const float HOLE_RAD[${HOLE.segments}] = float[${HOLE.segments}](${[...holeRadii].map(f).join(', ')});
/* Signed distance-ish to the ragged edge of the breach; negative inside. */
float holeSd(vec2 xz) {
  vec2 q = (xz - HOLE_C) / HOLE_R;
  float a = fract(atan(q.y, q.x) / 6.28318530718 + 1.0) * float(HOLE_N);
  int i = int(a);
  float r = mix(HOLE_RAD[i % HOLE_N], HOLE_RAD[(i + 1) % HOLE_N], fract(a));
  return (length(q) - r) * min(HOLE_R.x, HOLE_R.y);
}
`;

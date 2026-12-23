import { Vector3 } from 'three';
import type { BufferGeometry } from 'three';
import { fbm2, noise2, smoothstep } from '../core/random.ts';
import { SurfaceBuilder } from './builder.ts';
import { chartUv, G, KIND } from './layout.ts';
import type { Chart } from './layout.ts';

/** Corners where the cover concrete has blown off and the steel is showing. */
export interface Spall {
  col: number;
  row: number;
  /** Which corner: sign of x and z. */
  sx: 1 | -1;
  sz: 1 | -1;
  y: number;
  height: number;
  size: number;
}

export const SPALLS: readonly Spall[] = [
  { col: 1, row: 6, sx: 1, sz: 1, y: 2.35, height: 1.25, size: 0.4 },
  { col: 2, row: 6, sx: -1, sz: 1, y: 0.75, height: 0.8, size: 0.34 },
  { col: 2, row: 5, sx: -1, sz: 1, y: 3.1, height: 1.0, size: 0.36 },
  { col: 1, row: 4, sx: 1, sz: 1, y: 1.2, height: 0.9, size: 0.34 },
  { col: 1, row: 8, sx: 1, sz: -1, y: 1.8, height: 1.1, size: 0.36 },
];

export function chamferAt(col: number, row: number, sx: number, sz: number, y: number): number {
  const s = col * 7.3 + row * 3.1 + (sx > 0 ? 1.7 : 0) + (sz > 0 ? 0.6 : 0);
  let c = 0.018 + 0.006 * noise2(y * 9, s);
  c += Math.max(0, fbm2(y * 1.7 + s * 3.3, s, 4) - 0.16) * 0.34;
  c += Math.max(0, noise2(y * 6.5, s + 9) - 0.5) * 0.05;
  for (const p of SPALLS) {
    if (p.col !== col || p.row !== row || p.sx !== sx || p.sz !== sz) continue;
    const d = Math.abs(y - p.y) / (p.height * 0.5);
    const edge = 1 + 0.25 * noise2(y * 5.3, s + 31);
    c += p.size * smoothstep(edge, edge * 0.62, d) * (0.86 + 0.2 * noise2(y * 7.7, s + 12));
  }
  return Math.min(c, 0.46);
}

function addPlate(b: SurfaceBuilder, c: Chart, step: number, lm: number): void {
  const lu = c.u.length();
  const lv = c.v.length();
  const nu = Math.max(1, Math.round(lu / step));
  const nv = Math.max(1, Math.round(lv / step));
  const t = c.u.clone().normalize();
  const p = new Vector3();
  const base = b.count;
  for (let j = 0; j <= nv; j++) {
    for (let i = 0; i <= nu; i++) {
      p.copy(c.origin).addScaledVector(c.u, i / nu).addScaledVector(c.v, j / nv);
      b.vertex(p, c.n, t, chartUv(c, i / nu, j / nv, lm), [c.kind, c.col, c.row, c.face]);
    }
  }
  for (let j = 0; j < nv; j++) {
    for (let i = 0; i < nu; i++) {
      const a = base + j * (nu + 1) + i;
      b.quad(a, a + 1, a + nu + 2, a + nu + 1, c.n);
    }
  }
}

/** Pillar with broken arrises: faces end where the chip begins, chips are concave and rough. */
function addPillar(b: SurfaceBuilder, faces: Chart[], lm: number): void {
  const { col, row } = faces[0]!;
  const x0 = G.cols[col]!;
  const z0 = G.row0 + row * G.rowStep;
  const near = z0 > -26 && z0 < 15 && Math.abs(x0) < 8;
  const rows = near ? 90 : 14;
  const { x: hx, z: hz } = G.pillar;
  const byFace = (f: number): Chart => faces.find((c) => c.face === f)!;
  const ys = Array.from({ length: rows + 1 }, (_, i) => (i / rows) * G.ceil);

  for (const c of faces) {
    const alongZ = c.face < 2;
    const w = alongZ ? 2 * hz : 2 * hx;
    const t = c.u.clone().normalize();
    const p = new Vector3();
    const base = b.count;
    for (const y of ys) {
      const signFace = c.face % 2 === 0 ? 1 : -1;
      const a = alongZ ? chamferAt(col, row, signFace, -1, y) : chamferAt(col, row, -1, signFace, y);
      const d = alongZ ? chamferAt(col, row, signFace, 1, y) : chamferAt(col, row, 1, signFace, y);
      for (const s of [a / w, 1 - d / w]) {
        p.copy(c.origin).addScaledVector(c.u, s);
        p.y = y;
        b.vertex(p, c.n, t, chartUv(c, s, y / G.ceil, lm), [KIND.PILLAR, col, row, c.face]);
      }
    }
    for (let j = 0; j < rows; j++) {
      const a = base + j * 2;
      b.quad(a, a + 1, a + 3, a + 2, c.n);
    }
  }

  const cols = near ? 8 : 2;
  for (const sx of [1, -1] as const) {
    for (const sz of [1, -1] as const) {
      const cx = x0 + sx * hx;
      const cz = z0 + sz * hz;
      const seed = col * 5.1 + row * 2.3 + sx + sz * 0.5;
      const at = (s: number, y: number, out: Vector3): Vector3 => {
        const c = chamferAt(col, row, sx, sz, y);
        const bow = 4 * s * (1 - s);
        const rough = near ? fbm2(y * 7 + seed * 9, s * 2.4 + seed, 4) : 0;
        const depth = Math.max(0, c - 0.03) * bow * (0.42 + 0.55 * rough);
        out.set(cx - sx * (c * (1 - s) + depth * 0.7), y, cz - sz * (c * s + depth * 0.7));
        return out;
      };
      const outward = new Vector3(sx, 0, sz).normalize();
      const p = new Vector3();
      const ps = new Vector3();
      const py = new Vector3();
      const n = new Vector3();
      const tangent = new Vector3(-sz, 0, sx).normalize();
      for (const half of [0, 1]) {
        const face = half === 0 ? byFace(sz > 0 ? 2 : 3) : byFace(sx > 0 ? 0 : 1);
        const base = b.count;
        const nc = cols / 2;
        for (const y of ys) {
          const c = chamferAt(col, row, sx, sz, y);
          for (let i = 0; i <= nc; i++) {
            const s = half * 0.5 + (i / nc) * 0.5;
            at(s, y, p);
            const e = 0.02;
            at(Math.min(1, s + e), y, ps).sub(at(Math.max(0, s - e), y, new Vector3()));
            at(s, y + 0.03, py).sub(at(s, y - 0.03, new Vector3()));
            n.crossVectors(ps, py).normalize();
            if (n.dot(outward) < 0) n.negate();
            const edge = half === 0 ? (sx > 0 ? 1 - c / (2 * hx) : c / (2 * hx)) : sz > 0 ? 1 - c / (2 * hz) : c / (2 * hz);
            const wear = smoothstep(0.02, 0.06, c);
            b.vertex(p, n, tangent, chartUv(face, edge, y / G.ceil, lm), [KIND.PILLAR, col, row, face.face], wear);
          }
        }
        for (let j = 0; j < rows; j++) {
          for (let i = 0; i < nc; i++) {
            const a = base + j * (nc + 1) + i;
            b.quad(a, a + 1, a + nc + 2, a + nc + 1, outward);
          }
        }
      }
    }
  }
}

export interface Architecture {
  shell: BufferGeometry;
  floor: BufferGeometry;
}

export function buildArchitecture(charts: Chart[], lm: number): Architecture {
  const shell = new SurfaceBuilder();
  const floor = new SurfaceBuilder();
  const pillars = new Map<string, Chart[]>();
  for (const c of charts) {
    if (c.kind === KIND.FLOOR) addPlate(floor, c, 1.75, lm);
    else if (c.kind === KIND.PILLAR) {
      const k = `${c.col}/${c.row}`;
      const list = pillars.get(k);
      if (list) list.push(c);
      else pillars.set(k, [c]);
    } else addPlate(shell, c, 1.75, lm);
  }
  for (const faces of pillars.values()) addPillar(shell, faces, lm);
  return { shell: shell.build(), floor: floor.build() };
}

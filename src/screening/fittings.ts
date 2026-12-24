import { Quaternion } from 'three';
import type { BufferGeometry } from 'three';
import { buildClutter } from '../album/clutter.ts';
import { mulberry32, noise2, range } from '../garage/core/random.ts';
import { G, NIGHT_BULBS, SCREEN } from '../garage/world/layout.ts';
import { catenary, emergencyLamp, EmitterBuilder, hang, MAT, PropBuilder, V } from '../garage/world/prop-builder.ts';
import type { PropMaterial } from '../garage/world/prop-builder.ts';
import { drape, EYELETS } from './sheet.ts';

const ROPE: PropMaterial = { color: [0.34, 0.31, 0.24], rough: 0.95, metal: 0 };

/** Whatever it took to get a film running down here: rope, a cable, and the lamps that never go out. */
export function buildFittings(): { props: BufferGeometry; emitters: BufferGeometry } {
  const b = new PropBuilder();
  const E = new EmitterBuilder();
  const r = mulberry32(1984);
  const { cw, ch } = SCREEN;
  const row = G.row0 + G.rowStep;
  const face = row + G.beam.half;

  // Along the top: a cord through every eyelet, over a nail in the beam.
  for (let i = 0; i < EYELETS.top; i++) {
    const x = -cw + (i / (EYELETS.top - 1)) * 2 * cw;
    const p = V(...drape(Math.max(-cw + 0.03, Math.min(cw - 0.03, x)), ch - 0.03));
    const nail = V(x * 1.02 + range(r, -0.05, 0.05), 4.58 + range(r, -0.04, 0.08), face + 0.012);
    b.tube(hang([p.clone().add(V(0, 0, -0.012)), p.clone().lerp(nail, 0.5).add(V(range(r, -0.012, 0.012), 0, 0.01)), nail], 8), 0.0052, ROPE, 5);
    b.tube([nail.clone().add(V(0, 0, -0.03)), nail.clone().add(V(0, 0.006, 0.03))], 0.005, MAT.steel, 5);
    // The end that was left over.
    const tail = range(r, 0.05, 0.24);
    b.tube(hang([nail, nail.clone().add(V(0.012, -tail * 0.5, 0.016)), nail.clone().add(V(0.02, -tail, 0.01))], 6), 0.0045, ROPE, 4, (t) => 0.02 * t * t, i);
  }
  // Down the sides: straight to the pillars.
  for (const s of [-1, 1]) {
    for (let i = 0; i < EYELETS.side; i++) {
      const y = -ch + (i / (EYELETS.side - 1)) * 2 * ch;
      const p = V(...drape(s * (cw - 0.03), Math.max(-ch + 0.03, Math.min(ch - 0.03, y))));
      const hook = V(s * (G.cols[2] - G.pillar.x - 0.01), Math.max(0.42, p.y + range(r, -0.1, 0.16)), row + 0.24 + range(r, -0.12, 0.12));
      b.tube(catenary(p, hook, range(r, 0.004, 0.03), 12), 0.0052, ROPE, 5, (t) => 0.004 * Math.sin(t * Math.PI), i * 1.7 + s);
      b.tube([hook.clone().add(V(s * 0.03, 0, 0)), hook.clone().add(V(-s * 0.02, 0.004, 0))], 0.007, MAT.steel, 5);
    }
  }
  // Bricks and rope hold the bottom hem to the floor.
  for (const i of [1, 3, 5]) {
    const x = -cw + (i / (EYELETS.bottom - 1)) * 2 * cw;
    const p = V(...drape(x, -ch + 0.03));
    b.tube(catenary(p, V(x + 0.03, 0.09, SCREEN.z + 0.05), 0.0, 4), 0.0045, ROPE, 4);
    b.rock(V(x + 0.03, 0.055, SCREEN.z + 0.05), 0.105, 60 + i, 0.62, MAT.concrete);
  }

  // Power for the projector: out of a box on the right-hand pillar and past us along the bays.
  const cable = Array.from({ length: 15 }, (_, i) => {
    const t = i / 14;
    return V(4.35 - 0.35 * t + 0.26 * noise2(t * 5.1, 3), 0.012, row + 1.0 + t * 15.5);
  });
  cable.unshift(V(4.82, 0.95, row + 0.35), V(4.78, 0.3, row + 0.42), V(4.62, 0.03, row + 0.62));
  b.tube(hang(cable, 150), 0.0105, MAT.rubber, 6);
  b.box(V(4.83, 1.08, row + 0.3), V(0.045, 0.15, 0.1), new Quaternion(), MAT.steel, 0, 0, 0.8);

  buildClutter(b);
  NIGHT_BULBS.forEach((l, i) => emergencyLamp(b, E, l, i));
  return { props: b.build(), emitters: E.build() };
}

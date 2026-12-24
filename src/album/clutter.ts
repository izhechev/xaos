import { Quaternion } from 'three';
import { mulberry32, noise2, range } from '../garage/core/random.ts';
import { G } from '../garage/world/layout.ts';
import { MAT, V } from '../garage/world/prop-builder.ts';
import type { PropBuilder, PropMaterial } from '../garage/world/prop-builder.ts';

/**
 * What has collected on the far side of the sheet: a heap of bricks and rubble along the
 * wall, and two cords that still hang from the slab. The cords are also known to the
 * light of the torch, which throws their shadows on the list.
 */

const BRICK: PropMaterial = { color: [0.23, 0.082, 0.052], rough: 0.95, metal: 0 };
const BAKELITE: PropMaterial = { color: [0.05, 0.042, 0.036], rough: 0.4, metal: 0 };

/** x, z, height of the lower end, metres it swings at the end, phase. */
export const CORDS = [
  [-2.05, -44.6, 2.32, 0.055, 1.7],
  [3.62, -46.4, 3.05, 0.04, 4.1],
] as const;

/** How far to the side the end of a cord is at this moment. The same three periods as in the props' shader. */
export function swing(i: number, t: number, wind: number): number {
  const [, , , a, k] = CORDS[i]!;
  return (Math.sin(t * 0.71 + k) + 0.6 * Math.sin(t * 1.13 + k * 2.1) + 0.3 * Math.sin(t * 2.37 + k * 3.7)) * a * wind * 0.6;
}

export function buildClutter(b: PropBuilder): void {
  const r = mulberry32(1111);
  const wall = G.zMin;

  CORDS.forEach(([x, z, end, sway, phase]) => {
    const path = Array.from({ length: 26 }, (_, i) => {
      const t = i / 25;
      return V(x + 0.006 * noise2(t * 6, phase), G.ceil - t * (G.ceil - end), z + 0.006 * noise2(t * 6, phase + 5));
    });
    b.tube(path, 0.0085, MAT.rubber, 6, (t) => sway * t * t, phase);
    // An empty socket, screwed to nothing.
    const socket = [0, 0.02, 0.05, 0.095, 0.1].map((d) => V(x, end - d, z));
    const w = [0.012, 0.024, 0.026, 0.021, 0.019];
    b.tube(socket, (t) => w[Math.round(t * 4)]!, BAKELITE, 10, () => sway, phase);
    b.box(V(x, G.ceil - 0.015, z), V(0.05, 0.015, 0.05), new Quaternion(), MAT.enamel, 0, 0, 0.7);
  });

  /* Bricks that were meant to close something. A low pile under the tag, more of them on the way there. */
  const brick = (x: number, y: number, z: number, yaw: number, tip = 0): void => {
    const q = new Quaternion().setFromAxisAngle(V(0, 1, 0), yaw).multiply(new Quaternion().setFromAxisAngle(V(1, 0, 0), tip));
    b.box(V(x, y, z), V(0.125, 0.0325, 0.06), q, BRICK, 0, 0, range(r, 0.6, 1.25));
  };
  // Stacked by somebody, then taken from by everybody: how many are left in every column.
  const left = [1, 3, 4, 4, 2, 3, 1, 1];
  left.forEach((n, i) => {
    for (let layer = 0; layer < n; layer++) {
      const top = layer === n - 1;
      const x = 2.35 + i * 0.262 + (layer % 2) * 0.06;
      brick(x + range(r, -0.02, 0.02), 0.034 + layer * 0.067, wall + 0.2 + range(r, -0.02, 0.03), top ? range(r, -0.5, 0.5) : range(r, -0.07, 0.07));
      if (layer < n - 1) brick(x + range(r, -0.03, 0.03), 0.034 + layer * 0.067, wall + 0.34 + range(r, -0.02, 0.04), range(r, -0.14, 0.14));
    }
  });
  for (let i = 0; i < 17; i++) {
    const x = range(r, -5.2, 5.2);
    const z = wall + 0.2 + 1.5 * r() * r();
    brick(x, 0.034 + (r() < 0.2 ? 0.03 : 0), z, range(r, 0, 3.1), r() < 0.25 ? Math.PI / 2 : range(r, -0.1, 0.1));
  }
  for (let i = 0; i < 64; i++) {
    const s = 0.018 + 0.1 * Math.pow(r(), 3);
    b.rock(V(range(r, -6, 6), s * 0.35, wall + 0.12 + 2.1 * Math.pow(r(), 2.2)), s, 4000 + i, 0.65, r() < 0.4 ? BRICK : MAT.rubble);
  }
}

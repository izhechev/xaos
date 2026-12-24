import { clamp01, lerp, noise1, smoothstep } from '../garage/core/random.ts';

/**
 * How the film gets going. Pure functions of time, like the entrance's, so a test can
 * count the flashes.
 */

/** Seconds from the blackout to the first sound of the motor, and the least it needs to run up. */
export const MOTOR = { start: 0.95, run: 1.25 } as const;
/** The red lamps come up this long before the lamp strikes. */
export const DUSK = 0.9;
/** Seconds after the lamp strikes. */
export const BEAT = { lamp: 0, holds: 0.52, film: 1.7, settled: 2.9, title: 2.75, names: 3.1, live: 2.9, rest: 5.2 } as const;

export interface Strike {
  lamp: number;
  /** 0 open gate, 1 film. */
  film: number;
  /** Frames the picture is off by. */
  slip: number;
  title: number;
  /** Metres the title is out of focus by. */
  soft: number;
  /** Light over the five bays. */
  bays: [number, number, number, number, number];
  /** What the paint gives back by itself. */
  beads: number;
  /** 0..1 along the last steps towards the sheet. */
  walk: number;
}

/** The film finds its place in the gate: slips past, slower and slower, then holds. Frames left to go, t from 0 to 1. */
export const settle = (t: number): number => (t >= 1 ? 0 : -2.35 * Math.pow(1 - t, 2.4) * (1 - smoothstep(0.92, 1, t)));

const ease = (t: number): number => {
  const x = clamp01(t);
  return 1 - Math.pow(1 - x, 3);
};

export function strike(t: number, calm: boolean): Strike {
  if (calm) {
    // Reduced motion: the picture is simply there after a while.
    const b = smoothstep(2.4, 4.2, t);
    return { lamp: smoothstep(0, 3, t), film: 1, slip: 0, title: smoothstep(2, 3.8, t), soft: 0.004, bays: [0, 0, 0, 0, 0], beads: b, walk: 1 };
  }
  // The arc catches once and lets go. The second time it holds, runs hot, then settles.
  let lamp = 0;
  if (t >= BEAT.lamp && t < BEAT.holds) lamp = 0.5 * (t < 0.07 ? smoothstep(0, 0.03, t) : Math.exp(-(t - 0.07) / 0.07));
  if (t >= BEAT.holds) {
    const d = t - BEAT.holds;
    lamp = Math.max(0.5 * Math.exp(-(t - 0.07) / 0.07), smoothstep(0, 0.05, d) * lerp(0.86, 1, smoothstep(0.4, 2, d)) * (1 - 0.05 * Math.max(0, noise1(t * 11, 5)) * (1 - smoothstep(1, 2.6, d))));
  }
  const pulse = (i: number): number => {
    const d = t - BEAT.names - i * 0.28;
    return d < 0 ? 0 : smoothstep(0, 0.07, d) * Math.exp(-Math.max(0, d - 0.1) / 0.42);
  };
  return {
    lamp,
    film: t < BEAT.film ? 0 : 1,
    slip: t < BEAT.film ? 0 : settle((t - BEAT.film) / (BEAT.settled - BEAT.film)),
    title: smoothstep(BEAT.title, BEAT.title + 0.8, t),
    soft: lerp(0.13, 0.0045, ease((t - BEAT.title) / 1.3)),
    bays: [0.8 * pulse(0), 0.8 * pulse(1), 0.8 * pulse(2), 0.8 * pulse(3), 0.8 * pulse(4)],
    beads: smoothstep(BEAT.names, BEAT.names + 1.4, t),
    walk: ease(t / BEAT.rest),
  };
}

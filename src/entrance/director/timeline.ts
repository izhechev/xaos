import { clamp01, lerp, noise1, smoothstep } from '../../garage/core/random.ts';

/**
 * The cut. Pure functions of time, so any moment can be rendered on its own and
 * the flash rate can be checked by a test instead of by a migraine.
 */

export const OPENING = 7;
export const LEAVING = 2.5;
/** Until here there is only dust to see. Time spent loading counts towards it. */
export const DARK = 0.85;
/** Beats of the exit, in seconds after the click. */
export const EXIT = { impact: 0.28, fracture: 0.8, rush: 1.0, dark: 2.5 } as const;

export interface Light {
  /** Struggling circuit, breach, emergency, key. */
  level: [number, number, number, number];
  /** How cleanly the first tube burns, 0..1. */
  strike: number;
  /** Glow of its heated ends. */
  cathode: number;
}

export const easeInOut = (t: number): number => {
  const x = clamp01(t);
  return x * x * x * (x * (x * 6 - 15) + 10);
};
const easeOut = (t: number): number => 1 - Math.pow(1 - clamp01(t), 3);

/** One failed attempt to strike: a hard start, a jittering plateau, a quick death. */
function attempt(t: number, at: number, peak: number, hold: number, decay: number): number {
  if (t < at) return 0;
  const d = t - at;
  if (d < hold) return peak * (0.88 + 0.12 * noise1(t * 60, 4));
  return peak * Math.exp(-(d - hold) / decay);
}

/** Times at which light jumps up in the opening. Never more than three in any second. */
export const STRIKES = [1.08, 1.44, 2.06, 2.56] as const;

export function openingLight(t: number, calm: boolean): Light {
  if (calm) {
    // Reduced motion: the same reveal as one slow dawn, nothing flashes.
    return {
      level: [smoothstep(1, 4.5, t) * 0.95, smoothstep(2.6, 6.8, t), 0.08 + 0.92 * smoothstep(0.4, 6, t), smoothstep(4.2, 7, t)],
      strike: 1,
      cathode: 0,
    };
  }
  let a = attempt(t, STRIKES[0], 0.7, 0.05, 0.05) + attempt(t, STRIKES[1], 1.35, 0.1, 0.07) + attempt(t, STRIKES[2], 1.8, 0.16, 0.12);
  if (t > STRIKES[3]) {
    const d = t - STRIKES[3];
    // It catches, sags as the gas warms, then holds.
    const warm = lerp(1.7, 0.6, smoothstep(0.1, 0.75, d));
    a = Math.max(a, smoothstep(0, 0.05, d) * lerp(warm, 0.96, smoothstep(2.4, 4.0, d)) * (1 - 0.05 * Math.max(0, noise1(t * 13, 9))));
  }
  const key = attempt(t, 5.0, 0.4, 0.06, 0.05) + smoothstep(5.35, 6.9, t);
  return {
    level: [a, 0.26 * smoothstep(2.7, 4.3, t) + 0.74 * smoothstep(4.7, 6.9, t), 0.05 + 0.3 * smoothstep(0.2, 2, t) + 0.65 * smoothstep(4.5, 7, t), Math.min(1, key)],
    strike: t < STRIKES[3] ? 0.25 : smoothstep(0.1, 1.6, t - STRIKES[3]),
    cathode: smoothstep(0.86, 1.02, t) * (1 - smoothstep(2.7, 3.6, t)) * (0.75 + 0.25 * noise1(t * 9, 2)),
  };
}

export interface Sweep {
  x: number;
  intensity: number;
}

/** The narrow light that travels across the chrome between three and five seconds. */
export function openingSweep(t: number): Sweep {
  const k = (t - 2.95) / 2.2;
  if (k <= 0 || k >= 1) return { x: 0, intensity: 0 };
  return { x: lerp(-6.6, 6.6, k * 0.65 + easeInOut(k) * 0.35), intensity: smoothstep(0, 0.12, k) * smoothstep(1, 0.84, k) };
}

/** The metal stays a shape in the dark until the travelling light finds it. */
export const openingPresence = (t: number): number => lerp(0.16, 1, smoothstep(2.9, 3.6, t));

export const openingDust = (t: number): number => smoothstep(-0.2, 0.7, t) * lerp(1, 0.12, smoothstep(1.6, 3.4, t));

/** 0..1 progress of the approach: barely moving at first, heavy to stop. */
export const openingDolly = (t: number): number => {
  const x = clamp01(t / 6.7);
  return easeOut(x) * 0.45 + easeInOut(x) * 0.55;
};

export const openingControl = (t: number): number => smoothstep(5.7, 6.9, t);

export interface Exit {
  /** World clock rate. 0 = frozen. */
  time: number;
  pull: number;
  unrest: number;
  crack: number;
  /** Seconds since the fracture on the fragments' own, bent clock. */
  burst: number;
  broken: boolean;
  /** Camera travel towards and through the opening, 0..1. */
  travel: number;
  rush: number;
  warp: number;
  gravity: number;
  shock: number;
  light: number;
  flash: number;
  fade: number;
  shake: number;
}

export function exitState(t: number, calm: boolean): Exit {
  if (calm) {
    // No impact, no flight: the light drains and the letters come quietly apart.
    const b = Math.max(0, t - 0.5) * 0.16;
    return {
      time: 1 - 0.8 * smoothstep(0, 0.6, t),
      pull: 0.25 * smoothstep(0, 0.8, t),
      unrest: 0,
      crack: smoothstep(0.2, 0.8, t),
      burst: b,
      broken: t > 0.2,
      travel: 0,
      rush: 0,
      warp: 0,
      gravity: 1 - smoothstep(0.3, 1, t),
      shock: 0,
      light: 1 - smoothstep(0.3, 2.1, t),
      flash: 0,
      fade: 1 - smoothstep(1.2, 2.4, t),
      shake: 0,
    };
  }
  const { impact, fracture, rush } = EXIT;
  const f = Math.max(0, t - fracture);
  // A hard kick, a held breath in slow motion, then everything lets go.
  const burst = 0.055 * (1 - Math.exp(-f / 0.03)) + 0.34 * f + 0.55 * Math.pow(Math.max(0, f - 0.3), 2);
  const hit = t - impact;
  const go = clamp01((t - rush) / (2.44 - rush));
  return {
    time: t < impact ? 0 : t < fracture ? 0.25 : 0.7,
    pull: hit <= 0 ? 0 : Math.pow(clamp01(hit / (fracture - impact)), 2.2),
    unrest: hit <= 0 ? 0 : 0.5 + 1.1 * clamp01(hit / 0.4),
    crack: hit <= 0 ? 0 : 0.35 + 0.65 * Math.pow(clamp01(hit / (fracture - impact)), 2),
    burst,
    broken: hit > 0,
    travel: Math.pow(go, 2.7),
    rush: 0.62 * Math.pow(go, 1.7),
    warp: (hit > 0 ? 0.2 * Math.exp(-hit * 7) : 0) + (f > 0 ? 0.32 * Math.exp(-f * 6) : 0) + 0.5 * Math.pow(go, 2),
    gravity: hit <= 0 ? 1 : f <= 0 ? 1 + 2.6 * Math.pow(clamp01(hit / (fracture - impact)), 2) : Math.exp(-f * 14),
    shock: f > 0 ? f : -1,
    light: hit <= 0 ? 0.9 : f <= 0 ? lerp(0.9, 0.42, clamp01(hit / 0.18)) : lerp(1.05, 0, smoothstep(0.75, 1.6, f)),
    flash: f > 0 ? Math.exp(-f / 0.09) : 0,
    fade: 1 - smoothstep(2.12, 2.46, t),
    shake: (hit > 0 ? Math.exp(-hit * 5) : 0) + (f > 0 ? 0.8 * Math.exp(-f * 3.5) : 0),
  };
}

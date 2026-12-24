import { clamp01, lerp, mulberry32, range, smoothstep } from '../core/random.ts';
import type { Rng } from '../core/random.ts';

/**
 * Every sound in the garage, computed sample by sample. No AudioContext in here,
 * so all of it can be rendered ahead of time in a worker.
 */

export const RATE = 44100;
export type Stereo = [Float32Array, Float32Array];

export interface SoundBank {
  impulse: Stereo;
  drone: Stereo;
  air: Stereo;
  buzz: Float32Array[];
  creaks: Float32Array[];
  ticks: Float32Array[];
  drips: Float32Array[];
  arc: Float32Array;
  rumble: Float32Array;
  passing: Stereo;
  impact: Stereo;
  inhale: Stereo;
  shatter: Stereo;
  rush: Stereo;
  /** An old school projector, exactly 96 frames of it, so it loops on the beat. */
  projector: Float32Array;
  /** Its mains switch. */
  knife: Float32Array;
  /** Heavy cotton drawn over the ears. */
  cloth: Float32Array;
  /** The slide switch of a torch. */
  clack: Float32Array;
}

const len = (s: number): number => Math.floor(s * RATE);
const TAU = Math.PI * 2;

const sq = (x: number): number => x * x;
/** One-pole low pass, cutoff in Hz. */
const pole = (hz: number): number => 1 - Math.exp((-TAU * hz) / RATE);

/** Two-pole resonator state: ring it with impulses. */
class Mode {
  private y1 = 0;
  private y2 = 0;
  private readonly a1: number;
  private readonly a2: number;
  private readonly gain: number;
  constructor(hz: number, decay: number, amp: number) {
    const r = Math.exp(-1 / (decay * RATE));
    this.a1 = 2 * r * Math.cos((TAU * hz) / RATE);
    this.a2 = -r * r;
    this.gain = amp * Math.sin((TAU * hz) / RATE);
  }
  tick(x: number): number {
    const y = x * this.gain + this.a1 * this.y1 + this.a2 * this.y2;
    this.y2 = this.y1;
    this.y1 = y;
    return y;
  }
}

function normalise(peak: number, ...ch: Float32Array[]): void {
  let m = 1e-9;
  for (const c of ch) for (let i = 0; i < c.length; i++) m = Math.max(m, Math.abs(c[i]!));
  for (const c of ch) for (let i = 0; i < c.length; i++) c[i] = (c[i]! * peak) / m;
}

/** Cross-fades the tail into the head so the loop has no seam. */
function seamless(a: Float32Array, fade: number): Float32Array {
  const n = a.length - fade;
  const o = a.slice(0, n);
  for (let i = 0; i < fade; i++) {
    const k = i / fade;
    o[i] = a[i]! * Math.sqrt(k) + a[n + i]! * Math.sqrt(1 - k);
  }
  return o;
}

function impulse(r: Rng): Stereo {
  const n = len(5.6);
  const out: Stereo = [new Float32Array(n), new Float32Array(n)];
  for (const c of out) {
    let lp = 0;
    let lp2 = 0;
    for (let i = len(0.018); i < n; i++) {
      const t = i / RATE;
      // Concrete keeps the lows for seconds and eats the highs at once.
      const k = pole(lerp(7200, 420, Math.min(1, Math.pow(t / 2.4, 0.55))));
      lp += k * (r() * 2 - 1 - lp);
      lp2 += k * (lp - lp2);
      const build = 1 - Math.exp(-(t - 0.018) / 0.03);
      c[i] = lp2 * build * (Math.exp(-t / 0.42) * 0.8 + Math.exp(-t / 1.05) * 0.5) * (1 + 1.7 * smoothstep(0, 1.5, t));
    }
    for (let e = 0; e < 22; e++) {
      const at = len(0.006 + 0.11 * Math.pow(r(), 1.4));
      const a = 0.75 * Math.exp(-at / len(0.05)) * (r() < 0.5 ? -1 : 1);
      for (let j = 0; j < 14; j++) c[at + j] = c[at + j]! + a * Math.exp(-j / 4) * 0.5;
    }
  }
  normalise(0.5, ...out);
  return out;
}

function drone(r: Rng): Stereo {
  const secs = 23;
  const n = len(secs + 1);
  const out: Stereo = [new Float32Array(n), new Float32Array(n)];
  const f = [32.7, 41.2, 41.47, 49.1, 61.9, 82.6];
  const ph = f.map(() => r() * TAU);
  const lfo = f.map(() => [range(r, 0.031, 0.12), r() * TAU, range(r, 0.05, 0.19), r() * TAU] as const);
  let b0 = 0;
  let b1 = 0;
  let l0 = 0;
  let l1 = 0;
  const kb = pole(110);
  for (let i = 0; i < n; i++) {
    const t = i / RATE;
    let s = 0;
    f.forEach((hz, k) => {
      const m = lfo[k]!;
      const a = 0.5 + 0.35 * Math.sin(t * TAU * m[0] + m[1]) + 0.25 * Math.sin(t * TAU * m[2] + m[3]);
      ph[k] = ph[k]! + (TAU * hz * (1 + 0.0016 * Math.sin(t * 0.7 + k))) / RATE;
      const x = Math.sin(ph[k]!);
      s += Math.max(0, a) * (x + 0.28 * x * x * x) * [1, 0.62, 0.55, 0.3, 0.2, 0.1][k]!;
    });
    b0 = b0 * 0.9985 + (r() * 2 - 1) * 0.05;
    b1 = b1 * 0.9985 + (r() * 2 - 1) * 0.05;
    l0 += kb * (b0 - l0);
    l1 += kb * (b1 - l1);
    // Drive it a little: small speakers only ever hear the overtones.
    out[0][i] = Math.tanh(s * 0.75) * 0.62 + l0 * 1.5;
    out[1][i] = Math.tanh(s * 0.75) * 0.62 + l1 * 1.5;
  }
  const o: Stereo = [seamless(out[0], len(1)), seamless(out[1], len(1))];
  normalise(0.8, ...o);
  return o;
}

/** Air in a shaft somewhere: slow, hollow, never the same twice in a row. */
function air(r: Rng): Stereo {
  const n = len(17);
  const out: Stereo = [new Float32Array(n), new Float32Array(n)];
  out.forEach((c, k) => {
    const modes = [172, 233, 311, 447, 690].map((hz) => ({ hz: hz * (k ? 1.013 : 1), y1: 0, y2: 0, p: r() * TAU, s: range(r, 0.05, 0.17) }));
    let hp = 0;
    for (let i = 0; i < n; i++) {
      const t = i / RATE;
      const x = r() * 2 - 1;
      let s = 0;
      for (const m of modes) {
        const rr = 0.9972;
        const y = x * 0.004 + 2 * rr * Math.cos((TAU * m.hz) / RATE) * m.y1 - rr * rr * m.y2;
        m.y2 = m.y1;
        m.y1 = y;
        s += y * Math.max(0, 0.45 + 0.55 * Math.sin(t * TAU * m.s + m.p));
      }
      hp += 0.02 * (x - hp);
      c[i] = s + hp * 0.10;
    }
  });
  const o: Stereo = [seamless(out[0], len(1.2)), seamless(out[1], len(1.2))];
  normalise(0.7, ...o);
  return o;
}

/** Ballast hum plus the rattle of a loose lamination: a burst every half cycle of the mains. */
function buzz(r: Rng, seconds: number, rasp: number): Float32Array {
  const n = len(seconds + 0.2);
  const o = new Float32Array(n);
  let lp = 0;
  let level = 1;
  for (let i = 0; i < n; i++) {
    const t = i / RATE;
    const c = (t * 100) % 1;
    if (c < 100 / RATE) level = 0.75 + 0.5 * r();
    const burst = Math.exp(-c * 9) * level;
    const x = (r() * 2 - 1) * burst;
    lp += pole(3600) * (x - lp);
    const w = TAU * 100 * t;
    o[i] = 0.5 * Math.sin(w) + 0.34 * Math.sin(2 * w + 0.4) + 0.12 * Math.sin(3 * w) + 0.2 * Math.sin(5 * w + 1) + 0.12 * Math.sin(7 * w) + 0.08 * Math.sin(11 * w) + (x - lp) * 0.85 * rasp + lp * 2.1 * rasp;
  }
  const s = seamless(o, len(0.2));
  normalise(0.6, s);
  return s;
}

/** Stick and slip: a loaded chain or a hanging slab giving way by millimetres. */
function creak(r: Rng, base: number, seconds: number): Float32Array {
  const n = len(seconds + 1.2);
  const o = new Float32Array(n);
  const modes = [1, 1.47, 2.09, 2.56, 3.39, 4.08, 5.9].map((q, i) => new Mode(base * q * range(r, 0.985, 1.015), range(r, 0.09, 0.4) / (1 + i * 0.25), 1 / (1 + i * 0.6)));
  let next = 0;
  for (let i = 0; i < n; i++) {
    const t = i / RATE;
    const k = t / seconds;
    let x = 0;
    if (k < 1 && t >= next) {
      const rate = lerp(9, 46, Math.sin(Math.PI * Math.pow(k, 0.7))) * range(r, 0.7, 1.35);
      next = t + 1 / rate;
      x = range(r, 0.3, 1) * Math.sin(Math.PI * k);
    }
    let y = 0;
    for (const m of modes) y += m.tick(x);
    o[i] = Math.tanh(y * 1.4);
  }
  normalise(0.7, o);
  return o;
}

/** The starter: a tick, then the glass answers. */
function tick(r: Rng): Float32Array {
  const n = len(0.35);
  const o = new Float32Array(n);
  const modes = [range(r, 1900, 2500), range(r, 3100, 3900), range(r, 5200, 6900), range(r, 840, 1100)].map((hz, i) => new Mode(hz, [0.03, 0.022, 0.012, 0.05][i]!, [0.8, 1, 0.7, 0.4][i]!));
  for (let i = 0; i < n; i++) {
    const t = i / RATE;
    const x = i < 60 ? (r() * 2 - 1) * (1 - i / 60) : 0;
    let y = 0;
    for (const m of modes) y += m.tick(x);
    // A few milliseconds of mains leaking through.
    const g = Math.exp(-t / 0.05) * (((t * 100) % 1) < 0.35 ? 1 : 0.1);
    o[i] = y + (r() * 2 - 1) * 0.12 * g;
  }
  normalise(0.7, o);
  return o;
}

function drip(r: Rng, heavy: boolean): Float32Array {
  const n = len(0.5);
  const o = new Float32Array(n);
  const f0 = heavy ? range(r, 420, 560) : range(r, 780, 1200);
  let p = 0;
  let q = 0;
  for (let i = 0; i < n; i++) {
    const t = i / RATE;
    p += (TAU * f0 * (1 + 1.1 * (1 - Math.exp(-t / 0.03)))) / RATE;
    const t2 = t - 0.055;
    let s = Math.sin(p) * Math.exp(-t / 0.035) * (1 - Math.exp(-t / 0.0015));
    if (t2 > 0) {
      q += (TAU * f0 * 1.7 * (1 + 0.6 * (1 - Math.exp(-t2 / 0.02)))) / RATE;
      s += 0.45 * Math.sin(q) * Math.exp(-t2 / 0.02);
    }
    if (heavy) s += 0.35 * Math.sin(TAU * 2210 * t) * Math.exp(-t / 0.12) + 0.2 * Math.sin(TAU * 3470 * t) * Math.exp(-t / 0.08);
    o[i] = s;
  }
  normalise(0.6, o);
  return o;
}

function arc(r: Rng): Float32Array {
  const n = len(0.5);
  const o = new Float32Array(n);
  let lp = 0;
  let snap = 0;
  for (let i = 0; i < n; i++) {
    const t = i / RATE;
    if (r() < 0.004 * Math.exp(-t / 0.12)) snap = 1;
    snap *= 0.985;
    const mains = ((t * 100) % 1) < 0.3 ? 1 : 0.25;
    const x = (r() * 2 - 1) * (snap + 0.35 * mains * Math.exp(-t / 0.1));
    lp += pole(1300) * (x - lp);
    o[i] = (x - lp) * Math.exp(-t / 0.2);
  }
  normalise(0.7, o);
  return o;
}

function rumble(r: Rng): Float32Array {
  const n = len(4.5);
  const o = new Float32Array(n);
  let b = 0;
  let l = 0;
  let g = 0;
  for (let i = 0; i < n; i++) {
    const t = i / RATE;
    b = b * 0.999 + (r() * 2 - 1) * 0.06;
    l += pole(74) * (b - l);
    // Grit falling after the thud.
    const x = r() < 0.0035 * Math.exp(-Math.max(0, t - 0.5) / 1.1) ? r() * 2 - 1 : 0;
    g = g * 0.93 + x;
    o[i] = l * 3.4 * smoothstep(0, 0.35, t) * Math.exp(-Math.max(0, t - 0.5) / 1.05) + g * 0.035 * smoothstep(0.2, 0.8, t);
  }
  normalise(0.8, o);
  return o;
}

function passing(r: Rng): Stereo {
  const n = len(6);
  const out: Stereo = [new Float32Array(n), new Float32Array(n)];
  let a = 0;
  let b = 0;
  for (let i = 0; i < n; i++) {
    const t = i / RATE;
    const e = Math.exp(-(((t - 2.9) / 1.15) ** 2));
    const k = pole(lerp(120, 520, e));
    const x = r() * 2 - 1;
    a += k * (x - a);
    b += k * (a - b);
    const engine = 0.09 * Math.sin(TAU * (56 - 4 * smoothstep(2.2, 3.6, t)) * t) * e;
    const pan = smoothstep(1.4, 4.4, t);
    out[0][i] = (b + engine) * e * Math.cos(pan * 1.57);
    out[1][i] = (b + engine) * e * Math.sin(pan * 1.57);
  }
  normalise(0.6, ...out);
  return out;
}

/** The hit: a falling sub, a slab of noise and a very large bell. */
function impact(r: Rng): Stereo {
  const n = len(4.2);
  const out: Stereo = [new Float32Array(n), new Float32Array(n)];
  const bells = [57, 91.5, 139, 201, 288, 397, 541, 733];
  const m = out.map((_, c) => bells.map((hz, i) => new Mode(hz * (c ? 1.004 : 0.997), 2.6 / (1 + i * 0.55), 0.8 / (1 + i * 0.45))));
  let ph = 0;
  let lp = 0;
  for (let i = 0; i < n; i++) {
    const t = i / RATE;
    ph += (TAU * (27.5 + 78 * Math.exp(-t / 0.055) + 17 * Math.exp(-t / 0.4))) / RATE;
    const sub = Math.tanh(2.1 * Math.sin(ph) * Math.exp(-t / 1.05)) * (1 - Math.exp(-t / 0.0015));
    const x = r() * 2 - 1;
    lp += pole(240 * Math.exp(-t / 0.1) + 60) * (x - lp);
    const thud = lp * 3.2 * Math.exp(-t / 0.075);
    const crack = x * 0.5 * Math.exp(-t / 0.0035);
    out.forEach((c, k) => {
      let bell = 0;
      const hit = i < 90 ? (r() * 2 - 1) * (1 - i / 90) : 0;
      for (const q of m[k]!) bell += q.tick(hit);
      c[i] = sub * 0.95 + thud + crack + bell * 0.5;
    });
  }
  normalise(0.98, ...out);
  return out;
}

/** Everything loose being drawn in: a breath played backwards. */
function inhale(r: Rng, seconds: number): Stereo {
  const n = len(seconds);
  const out: Stereo = [new Float32Array(n), new Float32Array(n)];
  out.forEach((c, k) => {
    let l = 0;
    let b = 0;
    let p = 0;
    for (let i = 0; i < n; i++) {
      const u = i / n;
      const f = 260 * Math.pow(17, u);
      const g = 2 * Math.sin((Math.PI * Math.min(f, 9000)) / RATE);
      const x = r() * 2 - 1;
      l += g * b;
      const h = x - l - 0.35 * b;
      b += g * h;
      p += (TAU * (140 + 640 * u * u) * (k ? 1.006 : 1)) / RATE;
      c[i] = (b * 0.7 + Math.sin(p) * 0.3 * u) * Math.pow(u, 2.8);
    }
  });
  normalise(0.8, ...out);
  return out;
}

/** Hundreds of pieces of plate metal, struck once each. */
function shatter(r: Rng): Stereo {
  const n = len(4.4);
  const out: Stereo = [new Float32Array(n), new Float32Array(n)];
  const grain = (at: number, f0: number, decay: number, amp: number, pan: number): void => {
    const s = len(at);
    const m = Math.min(n - s, len(decay * 7));
    const l = Math.cos(pan * 1.57) * amp;
    const q = Math.sin(pan * 1.57) * amp;
    for (const [ratio, a, d] of [[1, 1, 1], [range(r, 1.4, 1.7), 0.7, 0.8], [range(r, 2.2, 2.9), 0.5, 0.55], [range(r, 3.6, 4.7), 0.3, 0.35]] as const) {
      const hz = f0 * ratio;
      if (hz > 16000) continue;
      const rr = Math.exp(-1 / (decay * d * RATE));
      const c = 2 * rr * Math.cos((TAU * hz) / RATE);
      let y1 = 0;
      let y2 = -a * Math.sin((TAU * hz) / RATE);
      for (let i = 0; i < m; i++) {
        const y = c * y1 - rr * rr * y2;
        y2 = y1;
        y1 = y;
        out[0][s + i] = out[0][s + i]! + y * l;
        out[1][s + i] = out[1][s + i]! + y * q;
      }
    }
  };
  // The break itself.
  for (let i = 0; i < 26; i++) grain(r() * 0.03, range(r, 260, 1300), range(r, 0.08, 0.5), range(r, 0.4, 1), r());
  // Splinters: dense, then sparse, pitch rising as only the small ones keep flying.
  for (let i = 0; i < 230; i++) {
    const t = Math.pow(r(), 2.1) * 2.1;
    grain(t, range(r, 900, 3800) * (1 + t * 0.5) * (r() < 0.25 ? 1.8 : 1), 0.02 + 0.22 * Math.pow(r(), 2), 0.32 * Math.exp(-t * 0.9) * range(r, 0.3, 1), r());
  }
  // A few big plates landing somewhere behind.
  for (let i = 0; i < 9; i++) grain(range(r, 0.7, 2.9), range(r, 170, 460), range(r, 0.2, 0.7), range(r, 0.12, 0.35), r());
  let lp = 0;
  for (let i = 0; i < len(0.5); i++) {
    const t = i / RATE;
    const x = r() * 2 - 1;
    lp += pole(2400) * (x - lp);
    const c = (x - lp) * Math.exp(-t / 0.05) * 0.9;
    out[0][i] = out[0][i]! + c;
    out[1][i] = out[1][i]! + c;
  }
  normalise(0.9, ...out);
  return out;
}

/** Air tearing past as the camera goes through. */
function rush(r: Rng): Stereo {
  const secs = 2.1;
  const n = len(secs);
  const out: Stereo = [new Float32Array(n), new Float32Array(n)];
  out.forEach((c) => {
    let l = 0;
    let b = 0;
    for (let i = 0; i < n; i++) {
      const t = i / RATE;
      const e = Math.pow(clamp01(t / 1.25), 2.4) * (1 - smoothstep(1.3, 1.95, t));
      const f = lerp(180, 1500, Math.pow(clamp01(t / 1.3), 2)) * (1 - 0.75 * smoothstep(1.25, 1.9, t));
      const g = 2 * Math.sin((Math.PI * f) / RATE);
      const x = r() * 2 - 1;
      l += g * b;
      b += g * (x - l - 0.9 * b);
      c[i] = (b + l * 0.7) * e;
    }
  });
  normalise(0.8, ...out);
  return out;
}

/** Frames a second the projector runs at. */
export const FRAMES = 24;

/**
 * Sixteen millimetres, twenty-four times a second: the claw snaps into a perforation,
 * drags the film down and lets go, the shutter chops the air, and a motor made in 1974
 * keeps all of it going.
 */
function projector(r: Rng): Float32Array {
  const frames = 96;
  const n = len(frames / FRAMES);
  const o = new Float32Array(n);
  // The claw against steel, and the housing it is bolted to.
  const bright = [2140, 3310, 4720, 6900].map((hz, i) => new Mode(hz, [0.0052, 0.0044, 0.0034, 0.0022][i]!, [0.7, 1, 0.75, 0.4][i]!));
  const body = [178, 292, 431, 688, 1040].map((hz, i) => new Mode(hz, [0.021, 0.017, 0.013, 0.009, 0.007][i]!, [1, 0.8, 0.62, 0.42, 0.3][i]!));
  // Eight teeth on the sprocket, no two of them worn the same.
  const teeth = [1, 0.78, 0.9, 0.7, 0.96, 0.82, 0.74, 0.88];
  const hits = new Float32Array(n);
  for (let f = 0; f < frames; f++) {
    for (const [at, a] of [[0.02, 1], [0.31, 0.42], [0.62, 0.2]] as const) {
      const i = Math.floor((((f + at) / FRAMES) + range(r, -0.0006, 0.0006)) * RATE);
      for (let k = 0; k < 26; k++) hits[(i + k + n) % n] = hits[(i + k + n) % n]! + a * teeth[f % 8]! * range(r, 0.92, 1.05) * (r() * 2 - 1) * (1 - k / 26);
    }
  }
  let lp = 0;
  let hp = 0;
  let air = 0;
  // Twice around: the first lap only fills the resonators, so the seam has nothing to hide.
  for (let lap = 0; lap < 2; lap++) {
    for (let i = 0; i < n; i++) {
      const t = i / RATE;
      const u = (t * FRAMES) % 1;
      const x = hits[i]!;
      let s = 0;
      for (const m of bright) s += m.tick(x) * 0.55;
      for (const m of body) s += m.tick(x) * 0.8;
      const w = r() * 2 - 1;
      lp += pole(2300) * (w - lp);
      hp += pole(620) * (lp - hp);
      // Two shutter blades.
      const chop = 0.3 + 0.7 * Math.pow(0.5 + 0.5 * Math.sin(TAU * (u * 2 + 0.2)), 2);
      air += pole(480) * (w - air);
      const motor = 0.030 * Math.sin(TAU * 100 * t) + 0.014 * Math.sin(TAU * 200 * t + 1) + 0.013 * Math.sin(TAU * 312 * t + 0.5 * Math.sin(TAU * 24 * t)) + 0.007 * Math.sin(TAU * 936 * t + 0.8 * Math.sin(TAU * 12 * t));
      if (lap) o[i] = s + (lp - hp) * 0.055 * chop + air * 0.05 + motor;
    }
  }
  normalise(0.7, o);
  return o;
}

/** A knife switch, thrown by somebody who means it. */
function knife(r: Rng): Float32Array {
  const n = len(0.9);
  const o = new Float32Array(n);
  const modes = [84, 131, 412, 905, 1630, 2870, 4300].map((hz, i) => new Mode(hz, [0.13, 0.1, 0.06, 0.045, 0.05, 0.035, 0.02][i]!, [1.3, 1, 0.5, 0.42, 0.4, 0.3, 0.2][i]!));
  for (let i = 0; i < n; i++) {
    const t = i / RATE;
    let x = 0;
    for (const [at, a, w] of [[0, 0.45, 0.0014], [0.042, 1, 0.0021], [0.071, 0.3, 0.001]] as const) if (t >= at && t < at + w * 4) x += (r() * 2 - 1) * a * Math.exp(-(t - at) / w);
    let y = 0;
    for (const m of modes) y += m.tick(x);
    o[i] = Math.tanh(y * 1.3) + (r() * 2 - 1) * 0.05 * Math.exp(-Math.max(0, t - 0.042) / 0.03) * (t > 0.042 ? 1 : 0);
  }
  normalise(0.85, o);
  return o;
}

/** Walking through a sheet: it drags, flaps once or twice and falls back. */
function cloth(r: Rng): Float32Array {
  const n = len(1.1);
  const o = new Float32Array(n);
  let a = 0;
  let b = 0;
  let c = 0;
  let p = 0;
  for (let i = 0; i < n; i++) {
    const t = i / RATE;
    // Loudest where it is right in front of the face.
    const over = t < 0.34 ? Math.pow(t / 0.34, 2.2) : Math.exp(-(t - 0.34) / 0.19);
    const w = r() * 2 - 1;
    a += pole(520 + 1500 * over) * (w - a);
    b += pole(190) * (a - b);
    c += pole(70) * (w - c);
    p += (TAU * (9 + 8 * over)) / RATE;
    const flap = 0.6 + 0.4 * Math.sin(p) * Math.sin(p * 0.37 + 1);
    o[i] = (a - b) * over * flap + c * 1.6 * over + 0.05 * Math.sin(TAU * 58 * t) * Math.exp(-sq((t - 0.36) / 0.09));
  }
  normalise(0.7, o);
  return o;
}

function clack(r: Rng): Float32Array {
  const n = len(0.16);
  const o = new Float32Array(n);
  const modes = [610, 1470, 2680, 4150].map((hz, i) => new Mode(hz, [0.011, 0.009, 0.006, 0.004][i]!, [0.5, 0.9, 1, 0.6][i]!));
  for (let i = 0; i < n; i++) {
    const t = i / RATE;
    let x = 0;
    for (const [at, g] of [[0, 0.4], [0.013, 1]] as const) if (t >= at && t < at + 0.004) x += (r() * 2 - 1) * g * Math.exp(-(t - at) / 0.0008);
    let y = 0;
    for (const m of modes) y += m.tick(x);
    o[i] = y;
  }
  normalise(0.7, o);
  return o;
}

export function renderBank(): SoundBank {
  const r = mulberry32(1989);
  return {
    impulse: impulse(r),
    drone: drone(r),
    air: air(r),
    buzz: [buzz(r, 3.1, 1), buzz(r, 4.7, 0.45)],
    creaks: [creak(r, 118, 1.7), creak(r, 203, 1.1), creak(r, 74, 2.4), creak(r, 331, 0.7)],
    ticks: [tick(r), tick(r), tick(r), tick(r)],
    drips: [drip(r, true), drip(r, false), drip(r, false), drip(r, false)],
    arc: arc(r),
    rumble: rumble(r),
    passing: passing(r),
    impact: impact(r),
    inhale: inhale(r, 0.52),
    shatter: shatter(r),
    rush: rush(r),
    projector: projector(r),
    knife: knife(r),
    cloth: cloth(r),
    clack: clack(r),
  };
}

/** Every buffer in the bank, for transferring out of the worker. */
export function bankBuffers(b: SoundBank): ArrayBuffer[] {
  return Object.values(b)
    .flatMap((v: Float32Array | Float32Array[]) => (Array.isArray(v) ? v : [v]))
    .map((a) => a.buffer as ArrayBuffer);
}

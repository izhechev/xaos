import type { Blade } from './lettering.ts';

/** A blade flattened to line segments, in logo space (metres). */
export interface FlatBlade {
  n: number;
  cut: boolean;
  x: Float32Array;
  y: Float32Array;
  wl: Float32Array;
  wr: Float32Array;
  t: Float32Array;
  minX: number;
  maxX: number;
  minY: number;
  maxY: number;
}

/** Monotone cubic (Fritsch-Carlson) so widths never overshoot below zero near a tip. */
function monotone(ts: number[], vs: number[]): (t: number) => number {
  const n = ts.length;
  const d: number[] = [];
  const m: number[] = new Array<number>(n).fill(0);
  for (let i = 0; i < n - 1; i++) d.push((vs[i + 1]! - vs[i]!) / (ts[i + 1]! - ts[i]!));
  m[0] = d[0]!;
  m[n - 1] = d[n - 2]!;
  for (let i = 1; i < n - 1; i++) m[i] = d[i - 1]! * d[i]! <= 0 ? 0 : (d[i - 1]! + d[i]!) / 2;
  for (let i = 0; i < n - 1; i++) {
    if (d[i] === 0) {
      m[i] = 0;
      m[i + 1] = 0;
      continue;
    }
    const a = m[i]! / d[i]!;
    const b = m[i + 1]! / d[i]!;
    const s = a * a + b * b;
    if (s > 9) {
      const k = 3 / Math.sqrt(s);
      m[i] = k * a * d[i]!;
      m[i + 1] = k * b * d[i]!;
    }
  }
  return (t) => {
    let i = 0;
    while (i < n - 2 && t > ts[i + 1]!) i++;
    const h = ts[i + 1]! - ts[i]!;
    const u = Math.min(1, Math.max(0, (t - ts[i]!) / h));
    const u2 = u * u;
    const u3 = u2 * u;
    return (2 * u3 - 3 * u2 + 1) * vs[i]! + (u3 - 2 * u2 + u) * h * m[i]! + (-2 * u3 + 3 * u2) * vs[i + 1]! + (u3 - u2) * h * m[i + 1]!;
  };
}

/** Natural cubic spline through the knots. */
function spline(ts: number[], vs: number[]): (t: number) => number {
  const n = ts.length;
  const a = new Array<number>(n).fill(0);
  const b = new Array<number>(n).fill(1);
  const c = new Array<number>(n).fill(0);
  const r = new Array<number>(n).fill(0);
  for (let i = 1; i < n - 1; i++) {
    const h0 = ts[i]! - ts[i - 1]!;
    const h1 = ts[i + 1]! - ts[i]!;
    a[i] = h0;
    b[i] = 2 * (h0 + h1);
    c[i] = h1;
    r[i] = 6 * ((vs[i + 1]! - vs[i]!) / h1 - (vs[i]! - vs[i - 1]!) / h0);
  }
  for (let i = 1; i < n; i++) {
    const w = a[i]! / b[i - 1]!;
    b[i] = b[i]! - w * c[i - 1]!;
    r[i] = r[i]! - w * r[i - 1]!;
  }
  const m = new Array<number>(n).fill(0);
  for (let i = n - 1; i >= 0; i--) m[i] = (r[i]! - (i < n - 1 ? c[i]! * m[i + 1]! : 0)) / b[i]!;
  return (t) => {
    let i = 0;
    while (i < n - 2 && t > ts[i + 1]!) i++;
    const h = ts[i + 1]! - ts[i]!;
    const A = (ts[i + 1]! - t) / h;
    const B = 1 - A;
    return A * vs[i]! + B * vs[i + 1]! + (((A * A * A - A) * m[i]! + (B * B * B - B) * m[i + 1]!) * h * h) / 6;
  };
}

export function flattenBlade(blade: Blade, ox: number, oy: number, scale: number, samplesPerUnit = 46): FlatBlade {
  const k = blade.knots;
  const ts = [0];
  for (let i = 1; i < k.length; i++) ts.push(ts[i - 1]! + Math.pow(Math.hypot(k[i]![0] - k[i - 1]![0], k[i]![1] - k[i - 1]![1]), 0.75));
  const L = ts[ts.length - 1]!;
  const curve = k.length > 2 ? spline : monotone;
  const px = curve(ts, k.map((q) => q[0]));
  const py = curve(ts, k.map((q) => q[1]));
  const wl = monotone(ts, k.map((q) => q[2]));
  const wr = monotone(ts, k.map((q) => q[3]));
  const rt = monotone(ts, k.map((q) => q[4]));
  const n = Math.max(10, Math.round(L * samplesPerUnit)) + 1;
  const f: FlatBlade = {
    n,
    cut: blade.cut === true,
    x: new Float32Array(n),
    y: new Float32Array(n),
    wl: new Float32Array(n),
    wr: new Float32Array(n),
    t: new Float32Array(n),
    minX: 1e9,
    maxX: -1e9,
    minY: 1e9,
    maxY: -1e9,
  };
  for (let i = 0; i < n; i++) {
    const t = (i / (n - 1)) * L;
    const x = px(t) * scale + ox;
    const y = py(t) * scale + oy;
    f.x[i] = x;
    f.y[i] = y;
    f.wl[i] = (f.cut ? wl(t) : Math.max(0, wl(t))) * scale;
    f.wr[i] = (f.cut ? wr(t) : Math.max(0, wr(t))) * scale;
    f.t[i] = Math.max(0, rt(t)) * scale;
    const w = Math.max(f.wl[i]!, f.wr[i]!);
    f.minX = Math.min(f.minX, x - w);
    f.maxX = Math.max(f.maxX, x + w);
    f.minY = Math.min(f.minY, y - w);
    f.maxY = Math.max(f.maxY, y + w);
  }
  return f;
}

export interface Field {
  w: number;
  h: number;
  /** World position of sample (0, 0). */
  x0: number;
  y0: number;
  cell: number;
  /** Tent in metres: ridge height at centre lines, 0 on the outline, negative outside. */
  tent: Float32Array;
  /** Finished surface height in metres. */
  height: Float32Array;
  /** Direction the metal was drawn in, as cos/sin of twice the angle would alias; stored as a unit vector. */
  flow: Float32Array;
}

const BLOCK = 8;

/**
 * Evaluates the melted union of all blades. Works in small blocks: segments that
 * cannot be the nearest one anywhere in a block are rejected once for the block.
 */
export function evaluateField(blades: FlatBlade[], x0: number, y0: number, w: number, h: number, cell: number, melt: number): Field {
  const tent = new Float32Array(w * h).fill(-1);
  const height = new Float32Array(w * h);
  const ridge = new Float32Array(w * h);
  const weight = new Float32Array(w * h);
  const flow = new Float32Array(w * h * 2);
  const margin = melt * 1.6 + cell * 4;
  const cand = new Int32Array(512);
  const reach = BLOCK * cell * 0.7072;
  for (const b of blades) {
    const bx0 = Math.max(0, Math.floor((b.minX - margin - x0) / cell / BLOCK));
    const bx1 = Math.min(Math.ceil(w / BLOCK) - 1, Math.floor((b.maxX + margin - x0) / cell / BLOCK));
    const by0 = Math.max(0, Math.floor((b.minY - margin - y0) / cell / BLOCK));
    const by1 = Math.min(Math.ceil(h / BLOCK) - 1, Math.floor((b.maxY + margin - y0) / cell / BLOCK));
    const ns = b.n - 1;
    let maxW = 0;
    for (let i = 0; i < b.n; i++) maxW = Math.max(maxW, b.wl[i]!, b.wr[i]!);
    for (let by = by0; by <= by1; by++) {
      for (let bx = bx0; bx <= bx1; bx++) {
        const cx = x0 + (bx * BLOCK + (BLOCK - 1) / 2) * cell;
        const cy = y0 + (by * BLOCK + (BLOCK - 1) / 2) * cell;
        let nearest = 1e9;
        const ds = distances;
        for (let i = 0; i < ns; i++) {
          const ax = b.x[i]!;
          const ay = b.y[i]!;
          const dx = b.x[i + 1]! - ax;
          const dy = b.y[i + 1]! - ay;
          const px = cx - ax;
          const py = cy - ay;
          let u = (px * dx + py * dy) / (dx * dx + dy * dy);
          u = u < 0 ? 0 : u > 1 ? 1 : u;
          const qx = px - dx * u;
          const qy = py - dy * u;
          const d = Math.sqrt(qx * qx + qy * qy);
          ds[i] = d;
          if (d < nearest) nearest = d;
        }
        if (nearest > maxW + margin + reach) continue;
        let nc = 0;
        for (let i = 0; i < ns; i++) if (ds[i]! <= nearest + 2 * reach) cand[nc++] = i;
        const iy1 = Math.min(h, (by + 1) * BLOCK);
        const ix1 = Math.min(w, (bx + 1) * BLOCK);
        for (let iy = by * BLOCK; iy < iy1; iy++) {
          const y = y0 + iy * cell;
          for (let ix = bx * BLOCK; ix < ix1; ix++) {
            const x = x0 + ix * cell;
            let best = 1e9;
            let bi = 0;
            let bu = 0;
            for (let c = 0; c < nc; c++) {
              const i = cand[c]!;
              const ax = b.x[i]!;
              const ay = b.y[i]!;
              const dx = b.x[i + 1]! - ax;
              const dy = b.y[i + 1]! - ay;
              const px = x - ax;
              const py = y - ay;
              let u = (px * dx + py * dy) / (dx * dx + dy * dy);
              u = u < 0 ? 0 : u > 1 ? 1 : u;
              const qx = px - dx * u;
              const qy = py - dy * u;
              const d = qx * qx + qy * qy;
              if (d < best) {
                best = d;
                bi = i;
                bu = u;
              }
            }
            const d = Math.sqrt(best);
            const ax = b.x[bi]!;
            const ay = b.y[bi]!;
            const sx = b.x[bi + 1]! - ax;
            const sy = b.y[bi + 1]! - ay;
            const W = sx * (y - ay) - sy * (x - ax) > 0 ? b.wl : b.wr;
            const ww = W[bi]! + (W[bi + 1]! - W[bi]!) * bu;
            const t = b.t[bi]! + (b.t[bi + 1]! - b.t[bi]!) * bu;
            const o = iy * w + ix;
            const a = tent[o]!;
            if (b.cut) {
              // Negative widths lift the floor of the trench, so a slit fades out instead of ending in a pit.
              const g = (ww - d) * 1.9;
              const k = melt * 0.45;
              const hh = Math.max(k - Math.abs(a + g), 0) / k;
              tent[o] = Math.min(a, -g) - hh * hh * k * 0.25;
              continue;
            }
            const g = ww > 1e-5 ? (ww - d) * Math.min(t / ww, 3) : -d * 1.2;
            // How tall the metal is meant to stand here, blended where blades melt together.
            const k = Math.exp(g / (melt * 0.45));
            ridge[o] = ridge[o]! + k * t;
            weight[o] = weight[o]! + k;
            if (g > a) {
              const l = Math.hypot(sx, sy) || 1;
              flow[o * 2] = sx / l;
              flow[o * 2 + 1] = sy / l;
            }
            const hh = Math.max(melt - Math.abs(a - g), 0) / melt;
            tent[o] = Math.max(a, g) + hh * hh * melt * 0.25;
          }
        }
      }
    }
  }
  for (let i = 0; i < height.length; i++) if (tent[i]! > 0) height[i] = heightOf(tent[i]!, ridge[i]! / weight[i]!);
  return { w, h, x0, y0, cell, tent, height, flow };
}

const distances = new Float32Array(512);

/**
 * Cross-section of the metal. Thick strokes swell like something poured, so they
 * mirror a wide piece of the room; thin ones and tips keep a ground edge and a spine.
 */
function heightOf(t: number, ridge: number): number {
  const T = Math.max(ridge, t);
  const swell = 0.6 * Math.sqrt(t * (2 * T - t));
  const blade = 0.8 * Math.sqrt(t * (t + 0.05));
  const s = Math.min(1, Math.max(0, (ridge - 0.045) / 0.12));
  const k = s * s * (3 - 2 * s) * 0.86;
  return blade + (swell - blade) * k;
}

/** Exact Euclidean distance transform (Felzenszwalb), signed: negative inside. */
export function signedDistance(inside: Uint8Array, w: number, h: number, cell: number): Float32Array {
  const edt = (seed: (i: number) => boolean): Float32Array => {
    const INF = 1e12;
    const g = new Float32Array(w * h);
    for (let i = 0; i < g.length; i++) g[i] = seed(i) ? 0 : INF;
    const n = Math.max(w, h);
    const f = new Float32Array(n);
    const v = new Int32Array(n);
    const z = new Float32Array(n + 1);
    const pass = (len: number, get: (i: number) => number, put: (i: number, x: number) => void): void => {
      for (let i = 0; i < len; i++) f[i] = get(i);
      let k = 0;
      v[0] = 0;
      z[0] = -INF;
      z[1] = INF;
      for (let q = 1; q < len; q++) {
        let s = (f[q]! + q * q - (f[v[k]!]! + v[k]! * v[k]!)) / (2 * q - 2 * v[k]!);
        while (s <= z[k]!) {
          k--;
          s = (f[q]! + q * q - (f[v[k]!]! + v[k]! * v[k]!)) / (2 * q - 2 * v[k]!);
        }
        k++;
        v[k] = q;
        z[k] = s;
        z[k + 1] = INF;
      }
      k = 0;
      for (let q = 0; q < len; q++) {
        while (z[k + 1]! < q) k++;
        put(q, (q - v[k]!) * (q - v[k]!) + f[v[k]!]!);
      }
    };
    for (let x = 0; x < w; x++) pass(h, (y) => g[y * w + x]!, (y, d) => (g[y * w + x] = d));
    for (let y = 0; y < h; y++) pass(w, (x) => g[y * w + x]!, (x, d) => (g[y * w + x] = d));
    return g;
  };
  const out = edt((i) => inside[i] === 1);
  const inn = edt((i) => inside[i] === 0);
  const r = new Float32Array(w * h);
  for (let i = 0; i < r.length; i++) r[i] = (Math.sqrt(out[i]!) - Math.sqrt(inn[i]!)) * cell;
  return r;
}

import { fbm2, mulberry32, noise2 } from '../core/random.ts';
import { evaluateField, flattenBlade, signedDistance } from './field.ts';
import type { Field, FlatBlade } from './field.ts';
import type { Lockup } from './lettering.ts';

/**
 * Turns the blades into metal: a height field for the shader, a watertight mesh,
 * and the same mesh broken along a warped Voronoi diagram. Pure data in, pure
 * data out, so it runs in a worker.
 */

export interface ForgeInput {
  lockup: Lockup;
  /** World position of the centre of the lettering's cap box. */
  centre: readonly [number, number];
  texels: number;
  meshCell: number;
  shardCell: number;
  pieces: number;
}

export interface ForgeOutput {
  /** min x, min y, width, height in metres */
  box: [number, number, number, number];
  texW: number;
  texH: number;
  /** Surface height in metres, texW x texH. */
  height: Float32Array;
  /** rg: direction the metal was drawn, 0.5 = none */
  flow: Uint8Array;
  flowW: number;
  flowH: number;
  sdf: Float32Array;
  /** Mass of the metal smeared over half a metre: its slope bends the light around the lettering. */
  mass: Float32Array;
  sdfW: number;
  sdfH: number;
  /** x, y, z, side */
  solidPosition: Float32Array;
  solidIndex: Uint32Array;
  shards: ShardData;
  /** x, y of the points metal can drip from. */
  tips: [number, number][];
}

export interface ShardData {
  count: number;
  /** xyz rest position */
  position: Float32Array;
  /** xy wall normal, z side: 1 front, -1 back, 0 cut face */
  face: Float32Array;
  /** xy pivot, z radius, w random */
  piece: Float32Array;
  /** Per piece, for the CPU side: x, y, radius, random */
  table: Float32Array;
}

const MELT = 0.05;

function sample(f: Field, t: Float32Array, x: number, y: number): number {
  const u = Math.min(f.w - 1.001, Math.max(0, (x - f.x0) / f.cell));
  const v = Math.min(f.h - 1.001, Math.max(0, (y - f.y0) / f.cell));
  const i = Math.floor(u);
  const j = Math.floor(v);
  const a = u - i;
  const b = v - j;
  const o = j * f.w + i;
  return (t[o]! * (1 - a) + t[o + 1]! * a) * (1 - b) + (t[o + f.w]! * (1 - a) + t[o + f.w + 1]! * a) * b;
}

interface FlatMesh {
  /** x, y, height */
  v: Float32Array;
  index: Uint32Array;
}

/** Triangulates tent > 0, with vertices placed exactly on the outline. */
function outlineMesh(f: Field, cell: number): FlatMesh {
  const nx = Math.ceil(((f.w - 1) * f.cell) / cell) + 1;
  const ny = Math.ceil(((f.h - 1) * f.cell) / cell) + 1;
  const val = new Float32Array(nx * ny);
  for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) val[j * nx + i] = sample(f, f.tent, f.x0 + i * cell, f.y0 + j * cell);
  const verts: number[] = [];
  const index: number[] = [];
  const grid = new Int32Array(nx * ny).fill(-1);
  const eh = new Int32Array(nx * ny).fill(-1);
  const ev = new Int32Array(nx * ny).fill(-1);
  const ed = new Int32Array(nx * ny).fill(-1);
  const corner = (k: number): number => {
    if (grid[k]! < 0) {
      grid[k] = verts.length / 3;
      const x = f.x0 + (k % nx) * cell;
      const y = f.y0 + Math.floor(k / nx) * cell;
      verts.push(x, y, sample(f, f.height, x, y));
    }
    return grid[k]!;
  };
  const crossing = (a: number, b: number): number => {
    const lo = Math.min(a, b);
    const hi = Math.max(a, b);
    const d = hi - lo;
    const map = d === 1 ? eh : d === nx ? ev : ed;
    // Diagonals run either way through a cell; key them by the cell's lower-left corner.
    const key = d === nx - 1 ? lo - 1 : lo;
    if (map[key]! < 0) {
      const va = val[lo]!;
      const vb = val[hi]!;
      const t = va / (va - vb);
      const ax = f.x0 + (lo % nx) * cell;
      const ay = f.y0 + Math.floor(lo / nx) * cell;
      const bx = f.x0 + (hi % nx) * cell;
      const by = f.y0 + Math.floor(hi / nx) * cell;
      // One refinement against the full-resolution field.
      let u = t;
      const s = sample(f, f.tent, ax + (bx - ax) * u, ay + (by - ay) * u);
      if (va > 0) u = s > 0 ? u + ((1 - u) * s) / (s - vb) : (u * va) / (va - s);
      else u = s > 0 ? (u * va) / (va - s) : u + ((1 - u) * s) / (s - vb);
      u = Math.min(1, Math.max(0, u));
      map[key] = verts.length / 3;
      verts.push(ax + (bx - ax) * u, ay + (by - ay) * u, 0);
    }
    return map[key]!;
  };
  const tri = (a: number, b: number, c: number): void => {
    const ia = val[a]! > 0;
    const ib = val[b]! > 0;
    const ic = val[c]! > 0;
    const n = Number(ia) + Number(ib) + Number(ic);
    if (n === 0) return;
    if (n === 3) {
      index.push(corner(a), corner(b), corner(c));
      return;
    }
    // Rotate so that `a` is the odd one out.
    if ((n === 1 && ib) || (n === 2 && !ib)) return tri(b, c, a);
    if ((n === 1 && ic) || (n === 2 && !ic)) return tri(c, a, b);
    const ab = crossing(a, b);
    const ac = crossing(a, c);
    if (n === 1) index.push(corner(a), ab, ac);
    else index.push(ab, corner(b), corner(c), ab, corner(c), ac);
  };
  for (let j = 0; j < ny - 1; j++) {
    for (let i = 0; i < nx - 1; i++) {
      const a = j * nx + i;
      const b = a + 1;
      const c = a + nx + 1;
      const d = a + nx;
      if (val[a]! <= 0 && val[b]! <= 0 && val[c]! <= 0 && val[d]! <= 0) continue;
      if (Math.abs(val[a]! - val[c]!) < Math.abs(val[b]! - val[d]!)) {
        tri(a, b, c);
        tri(a, c, d);
      } else {
        tri(a, b, d);
        tri(b, c, d);
      }
    }
  }
  return { v: Float32Array.from(verts), index: Uint32Array.from(index) };
}

/** Front and back shells. w holds the side, since z is zero along the shared rim. */
function solid(m: FlatMesh): { position: Float32Array; index: Uint32Array } {
  const n = m.v.length / 3;
  const position = new Float32Array(n * 8);
  for (let i = 0; i < n; i++) {
    const x = m.v[i * 3]!;
    const y = m.v[i * 3 + 1]!;
    const z = m.v[i * 3 + 2]!;
    position.set([x, y, z, 1], i * 4);
    position.set([x, y, -z, -1], (n + i) * 4);
  }
  const k = m.index.length;
  const index = new Uint32Array(k * 2);
  index.set(m.index);
  for (let i = 0; i < k; i += 3) {
    index[k + i] = m.index[i]! + n;
    index[k + i + 1] = m.index[i + 2]! + n;
    index[k + i + 2] = m.index[i + 1]! + n;
  }
  return { position, index };
}

/** Breaks the sheet along a warped Voronoi diagram and closes every piece with cut faces. */
function shatter(m: FlatMesh, pieces: number, centre: readonly [number, number]): ShardData {
  const rnd = mulberry32(4711);
  const nt = m.index.length / 3;
  // Seeds: area weighted, denser towards the point the camera will fly through.
  const cum = new Float32Array(nt);
  let sum = 0;
  for (let t = 0; t < nt; t++) {
    const a = m.index[t * 3]! * 3;
    const b = m.index[t * 3 + 1]! * 3;
    const c = m.index[t * 3 + 2]! * 3;
    const area = Math.abs((m.v[b]! - m.v[a]!) * (m.v[c + 1]! - m.v[a + 1]!) - (m.v[c]! - m.v[a]!) * (m.v[b + 1]! - m.v[a + 1]!));
    const d = Math.hypot((m.v[a]! - centre[0]) * 0.6, m.v[a + 1]! - centre[1]);
    sum += area * (0.55 + 1.6 * Math.exp(-d * 0.75));
    cum[t] = sum;
  }
  const sx = new Float32Array(pieces);
  const sy = new Float32Array(pieces);
  const loose = Math.round(pieces * 0.36);
  for (let i = 0; i < pieces; i++) {
    if (i >= loose) {
      // The rest crowd around earlier seeds: slabs between, splinters where it was hit.
      const c = Math.floor(rnd() * loose * 0.45);
      const a = rnd() * Math.PI * 2;
      const d = 0.02 + 0.13 * Math.pow(rnd(), 0.8);
      sx[i] = sx[c]! + Math.cos(a) * d;
      sy[i] = sy[c]! + Math.sin(a) * d;
      continue;
    }
    const r = rnd() * sum;
    let lo = 0;
    let hi = nt - 1;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (cum[mid]! < r) lo = mid + 1;
      else hi = mid;
    }
    const v = m.index[lo * 3 + Math.floor(rnd() * 3)]! * 3;
    sx[i] = m.v[v]! + (rnd() - 0.5) * 0.05;
    sy[i] = m.v[v + 1]! + (rnd() - 0.5) * 0.05;
  }
  // Fracture lines follow a warped metric, so cuts run crooked like torn metal.
  const nv = m.v.length / 3;
  const wx = new Float32Array(nv);
  const wy = new Float32Array(nv);
  for (let i = 0; i < nv; i++) {
    const x = m.v[i * 3]!;
    const y = m.v[i * 3 + 1]!;
    wx[i] = x + fbm2(x * 3.1, y * 3.1 + 5, 2) * 0.12 + noise2(x * 17, y * 17) * 0.018;
    wy[i] = y + fbm2(x * 3.1 + 9, y * 3.1, 2) * 0.12 + noise2(x * 17 + 7, y * 17 + 3) * 0.018;
  }
  // Bucket the seeds.
  const B = 0.3;
  let bx0 = 1e9;
  let by0 = 1e9;
  let bx1 = -1e9;
  let by1 = -1e9;
  for (let i = 0; i < pieces; i++) {
    bx0 = Math.min(bx0, sx[i]!);
    by0 = Math.min(by0, sy[i]!);
    bx1 = Math.max(bx1, sx[i]!);
    by1 = Math.max(by1, sy[i]!);
  }
  const gw = Math.ceil((bx1 - bx0) / B) + 1;
  const gh = Math.ceil((by1 - by0) / B) + 1;
  const buckets: number[][] = Array.from({ length: gw * gh }, () => []);
  for (let i = 0; i < pieces; i++) buckets[Math.floor((sy[i]! - by0) / B) * gw + Math.floor((sx[i]! - bx0) / B)]!.push(i);
  const near = new Int32Array(5);
  const nearD = new Float32Array(5);
  const nearest = (x: number, y: number): number => {
    let n = 0;
    nearD.fill(1e9);
    for (let r = 1; r < 12; r++) {
      n = 0;
      nearD.fill(1e9);
      const cx = Math.floor((x - bx0) / B);
      const cy = Math.floor((y - by0) / B);
      for (let j = Math.max(0, cy - r); j <= Math.min(gh - 1, cy + r); j++) {
        for (let i = Math.max(0, cx - r); i <= Math.min(gw - 1, cx + r); i++) {
          for (const k of buckets[j * gw + i]!) {
            const d = (sx[k]! - x) ** 2 + (sy[k]! - y) ** 2;
            let q = Math.min(n, 5);
            while (q > 0 && nearD[q - 1]! > d) {
              if (q < 5) {
                nearD[q] = nearD[q - 1]!;
                near[q] = near[q - 1]!;
              }
              q--;
            }
            if (q < 5) {
              nearD[q] = d;
              near[q] = k;
              if (n < 5) n++;
            }
          }
        }
      }
      if (n >= Math.min(5, pieces) && nearD[n - 1]! < (r * B) ** 2) break;
    }
    return n;
  };

  const P: number[] = [];
  const F: number[] = [];
  const ID: number[] = [];
  const vert = (x: number, y: number, z: number, nx: number, ny: number, side: number, id: number): void => {
    P.push(x, y, z);
    F.push(nx, ny, side);
    ID.push(id);
  };
  type Pt = { x: number; y: number; h: number; wx: number; wy: number; cut: boolean };
  for (let t = 0; t < nt; t++) {
    const ia = m.index[t * 3]!;
    const ib = m.index[t * 3 + 1]!;
    const ic = m.index[t * 3 + 2]!;
    const pt = (i: number): Pt => ({ x: m.v[i * 3]!, y: m.v[i * 3 + 1]!, h: m.v[i * 3 + 2]!, wx: wx[i]!, wy: wy[i]!, cut: false });
    const n = nearest((wx[ia]! + wx[ib]! + wx[ic]!) / 3, (wy[ia]! + wy[ib]! + wy[ic]!) / 3);
    const cands = Array.from(near.subarray(0, n));
    const reach = Math.sqrt(nearD[0]!) + 0.09;
    const ds = Array.from(nearD.subarray(0, n));
    for (let c = 0; c < n; c++) {
      if (c > 0 && Math.sqrt(ds[c]!) > reach) break;
      const k = cands[c]!;
      // `cut` marks the edge leaving a point as lying on a fracture.
      let poly: Pt[] = [pt(ia), pt(ib), pt(ic)];
      for (let e = 0; e < n && poly.length; e++) {
        if (e === c) continue;
        const j = cands[e]!;
        const ox = sx[j]! - sx[k]!;
        const oy = sy[j]! - sy[k]!;
        const oc = (sx[j]! ** 2 + sy[j]! ** 2 - sx[k]! ** 2 - sy[k]! ** 2) / 2;
        const g = (p: Pt): number => p.wx * ox + p.wy * oy - oc;
        const next: Pt[] = [];
        for (let q = 0; q < poly.length; q++) {
          const a = poly[q]!;
          const b = poly[(q + 1) % poly.length]!;
          const ga = g(a);
          const gb = g(b);
          if (ga <= 0) next.push(ga <= 0 && gb > 0 ? { ...a } : a);
          if (ga <= 0 !== gb <= 0) {
            const u = ga / (ga - gb);
            const mixed: Pt = {
              x: a.x + (b.x - a.x) * u,
              y: a.y + (b.y - a.y) * u,
              h: a.h + (b.h - a.h) * u,
              wx: a.wx + (b.wx - a.wx) * u,
              wy: a.wy + (b.wy - a.wy) * u,
              // Leaving the half plane: the new edge runs along the fracture.
              cut: ga <= 0 ? true : a.cut,
            };
            next.push(mixed);
          }
        }
        poly = next;
      }
      if (poly.length < 3) continue;
      for (let q = 1; q < poly.length - 1; q++) {
        const a = poly[0]!;
        const b = poly[q]!;
        const d = poly[q + 1]!;
        vert(a.x, a.y, a.h, 0, 0, 1, k);
        vert(b.x, b.y, b.h, 0, 0, 1, k);
        vert(d.x, d.y, d.h, 0, 0, 1, k);
        vert(a.x, a.y, -a.h, 0, 0, -1, k);
        vert(d.x, d.y, -d.h, 0, 0, -1, k);
        vert(b.x, b.y, -b.h, 0, 0, -1, k);
      }
      for (let q = 0; q < poly.length; q++) {
        const a = poly[q]!;
        if (!a.cut) continue;
        const b = poly[(q + 1) % poly.length]!;
        const l = Math.hypot(b.x - a.x, b.y - a.y);
        if (l < 1e-5) continue;
        const nx = (b.y - a.y) / l;
        const ny = -(b.x - a.x) / l;
        vert(a.x, a.y, a.h, nx, ny, 0, k);
        vert(a.x, a.y, -a.h, nx, ny, 0, k);
        vert(b.x, b.y, -b.h, nx, ny, 0, k);
        vert(a.x, a.y, a.h, nx, ny, 0, k);
        vert(b.x, b.y, -b.h, nx, ny, 0, k);
        vert(b.x, b.y, b.h, nx, ny, 0, k);
      }
    }
  }
  // Pivots: centroid of each piece's vertices.
  const table = new Float32Array(pieces * 4);
  const cnt = new Float32Array(pieces);
  for (let i = 0; i < ID.length; i++) {
    const k = ID[i]!;
    table[k * 4] = table[k * 4]! + P[i * 3]!;
    table[k * 4 + 1] = table[k * 4 + 1]! + P[i * 3 + 1]!;
    cnt[k] = cnt[k]! + 1;
  }
  for (let k = 0; k < pieces; k++) {
    const c = Math.max(1, cnt[k]!);
    table[k * 4] = table[k * 4]! / c;
    table[k * 4 + 1] = table[k * 4 + 1]! / c;
    table[k * 4 + 3] = rnd();
  }
  for (let i = 0; i < ID.length; i++) {
    const k = ID[i]!;
    table[k * 4 + 2] = Math.max(table[k * 4 + 2]!, Math.hypot(P[i * 3]! - table[k * 4]!, P[i * 3 + 1]! - table[k * 4 + 1]!));
  }
  const piece = new Float32Array(ID.length * 4);
  for (let i = 0; i < ID.length; i++) piece.set(table.subarray(ID[i]! * 4, ID[i]! * 4 + 4), i * 4);
  return { count: pieces, position: Float32Array.from(P), face: Float32Array.from(F), piece, table };
}

/** Three box blurs: close enough to a Gaussian. */
function blur(a: Float32Array, w: number, h: number, r: number): Float32Array {
  let src: Float32Array = a;
  let dst: Float32Array = new Float32Array(a.length);
  const run = (n: number, stride: number, start: number): void => {
    let sum = 0;
    for (let i = -r; i <= r; i++) sum += i >= 0 && i < n ? src[start + i * stride]! : 0;
    for (let i = 0; i < n; i++) {
      dst[start + i * stride] = sum / (2 * r + 1);
      sum += (i + r + 1 < n ? src[start + (i + r + 1) * stride]! : 0) - (i - r >= 0 ? src[start + (i - r) * stride]! : 0);
    }
  };
  for (let k = 0; k < 3; k++) {
    for (let y = 0; y < h; y++) run(w, 1, y * w);
    [src, dst] = [dst, src];
    for (let x = 0; x < w; x++) run(h, w, x);
    [src, dst] = [dst, src];
  }
  return src;
}

export function forge(input: ForgeInput): ForgeOutput {
  const { lockup } = input;
  const S = lockup.scale;
  // Centre the cap box of the lettering on the requested point.
  let x0 = 1e9;
  let x1 = -1e9;
  let y0 = 1e9;
  let y1 = -1e9;
  lockup.letters.forEach((l, i) => {
    const [px, py] = lockup.place[i]!;
    x0 = Math.min(x0, px);
    x1 = Math.max(x1, px + l.advance);
    y0 = Math.min(y0, py);
    y1 = Math.max(y1, py + 1);
  });
  const ox = input.centre[0] - ((x0 + x1) / 2) * S;
  const oy = input.centre[1] - ((y0 + y1) / 2) * S;
  const blades: FlatBlade[] = [];
  lockup.letters.forEach((l, i) => {
    const [px, py] = lockup.place[i]!;
    for (const b of l.blades) blades.push(flattenBlade(b, px * S + ox, py * S + oy, S));
  });
  // Cuts last, so they open whatever was melted together.
  blades.sort((a, b) => Number(a.cut) - Number(b.cut));
  const pad = 0.14;
  const minX = Math.min(...blades.map((b) => b.minX)) - pad;
  const maxX = Math.max(...blades.map((b) => b.maxX)) + pad;
  const minY = Math.min(...blades.map((b) => b.minY)) - pad;
  const maxY = Math.max(...blades.map((b) => b.maxY)) + pad;
  const wide = maxX - minX > maxY - minY;
  const cell = (wide ? maxX - minX : maxY - minY) / (input.texels - 1);
  const w = wide ? input.texels : Math.ceil((maxX - minX) / cell) + 1;
  const h = wide ? Math.ceil((maxY - minY) / cell) + 1 : input.texels;
  const field = evaluateField(blades, minX, minY, w, h, cell, MELT * S);

  const step = 4;
  const sdfW = Math.ceil(w / step);
  const sdfH = Math.ceil(h / step);
  const inside = new Uint8Array(sdfW * sdfH);
  const flow = new Uint8Array(sdfW * sdfH * 4);
  for (let j = 0; j < sdfH; j++) {
    for (let i = 0; i < sdfW; i++) {
      const o = Math.min(h - 1, j * step) * w + Math.min(w - 1, i * step);
      const k = j * sdfW + i;
      inside[k] = field.tent[o]! > 0 ? 1 : 0;
      flow[k * 4] = Math.round((field.flow[o * 2]! * 0.5 + 0.5) * 255);
      flow[k * 4 + 1] = Math.round((field.flow[o * 2 + 1]! * 0.5 + 0.5) * 255);
      flow[k * 4 + 3] = 255;
    }
  }
  const sdf = signedDistance(inside, sdfW, sdfH, cell * step);
  const mass = blur(Float32Array.from(inside), sdfW, sdfH, Math.round(0.2 / (cell * step)));

  const tips: [number, number][] = [];
  lockup.letters.forEach((l, i) => {
    const [px, py] = lockup.place[i]!;
    for (const [tx, ty] of l.tips) {
      const x = (px + tx) * S + ox;
      const y = (py + ty) * S + oy;
      let clear = true;
      for (let d = 0.12; d < y - minY; d += 0.04) if (sample(field, field.tent, x, y - d) > 0) clear = false;
      if (clear) tips.push([x, y]);
    }
  });

  const mesh = solid(outlineMesh(field, input.meshCell));
  const shards = shatter(outlineMesh(field, input.shardCell), input.pieces, input.centre);
  return {
    box: [minX, minY, (w - 1) * cell, (h - 1) * cell],
    texW: w,
    texH: h,
    height: field.height,
    flow,
    flowW: sdfW,
    flowH: sdfH,
    sdf,
    mass,
    sdfW,
    sdfH,
    solidPosition: mesh.position,
    solidIndex: mesh.index,
    shards,
    tips,
  };
}

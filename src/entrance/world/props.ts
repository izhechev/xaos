import { BufferGeometry, CatmullRomCurve3, Float32BufferAttribute, Matrix4, Quaternion, Vector3 } from 'three';
import { fbm2, hash2, lerp, mulberry32, noise2, range } from '../core/random.ts';
import { chamferAt, SPALLS } from './architecture.ts';
import { BULBS, G, HOLE, holeRadiusAt, TUBES } from './layout.ts';

/**
 * Everything bolted to, hanging from or fallen out of the garage. One merged
 * mesh, lit from the baked light volume.
 */

export interface PropMaterial {
  color: readonly [number, number, number];
  rough: number;
  metal: number;
}

const MAT = {
  steel: { color: [0.16, 0.165, 0.17], rough: 0.5, metal: 0.7 },
  enamel: { color: [0.42, 0.43, 0.4], rough: 0.42, metal: 0 },
  rust: { color: [0.13, 0.062, 0.035], rough: 0.85, metal: 0.25 },
  rubber: { color: [0.022, 0.022, 0.024], rough: 0.55, metal: 0 },
  concrete: { color: [0.29, 0.28, 0.265], rough: 0.95, metal: 0 },
  lagging: { color: [0.24, 0.235, 0.215], rough: 0.7, metal: 0.1 },
  rubble: { color: [0.15, 0.147, 0.14], rough: 0.9, metal: 0 },
} satisfies Record<string, PropMaterial>;

const RUBBLE: PropMaterial = MAT.rubble;

class PropBuilder {
  readonly pos: number[] = [];
  readonly nor: number[] = [];
  readonly col: number[] = [];
  readonly mat: number[] = [];
  readonly idx: number[] = [];

  get count(): number {
    return this.pos.length / 3;
  }

  v(p: Vector3, n: Vector3, m: PropMaterial, sway = 0, phase = 0, shade = 1): number {
    this.pos.push(p.x, p.y, p.z);
    this.nor.push(n.x, n.y, n.z);
    this.col.push(m.color[0] * shade, m.color[1] * shade, m.color[2] * shade);
    this.mat.push(m.rough, m.metal, sway, phase);
    return this.count - 1;
  }

  tri(a: number, b: number, c: number): void {
    this.idx.push(a, b, c);
  }

  /** Swept tube. swayAt gives metres of sway at 0..1 along the path. */
  tube(path: Vector3[], radius: number | ((t: number) => number), m: PropMaterial, sides = 6, swayAt?: (t: number) => number, phase = 0): void {
    const n = path.length;
    const t = new Vector3();
    const u = new Vector3();
    const w = new Vector3();
    const nn = new Vector3();
    const p = new Vector3();
    const base = this.count;
    t.subVectors(path[1]!, path[0]!).normalize();
    u.set(Math.abs(t.y) > 0.8 ? 1 : 0, Math.abs(t.y) > 0.8 ? 0 : 1, 0);
    for (let i = 0; i < n; i++) {
      t.subVectors(path[Math.min(n - 1, i + 1)]!, path[Math.max(0, i - 1)]!).normalize();
      // Parallel transport keeps the tube from twisting.
      u.addScaledVector(t, -u.dot(t)).normalize();
      w.crossVectors(t, u);
      const k = i / (n - 1);
      const r = typeof radius === 'number' ? radius : radius(k);
      for (let s = 0; s < sides; s++) {
        const a = (s / sides) * Math.PI * 2;
        nn.copy(u).multiplyScalar(Math.cos(a)).addScaledVector(w, Math.sin(a));
        p.copy(path[i]!).addScaledVector(nn, r);
        this.v(p, nn, m, swayAt ? swayAt(k) : 0, phase);
      }
    }
    for (let i = 0; i < n - 1; i++) {
      for (let s = 0; s < sides; s++) {
        const a = base + i * sides + s;
        const b = base + i * sides + ((s + 1) % sides);
        this.idx.push(a, b, a + sides, b, b + sides, a + sides);
      }
    }
  }

  box(centre: Vector3, half: Vector3, q: Quaternion, m: PropMaterial, sway = 0, phase = 0, shade = 1): void {
    const n = new Vector3();
    const p = new Vector3();
    const a = new Vector3();
    const b = new Vector3();
    for (const [ax, s] of [[0, 1], [0, -1], [1, 1], [1, -1], [2, 1], [2, -1]] as const) {
      n.set(0, 0, 0).setComponent(ax, s);
      a.set(0, 0, 0).setComponent((ax + 1) % 3, 1);
      b.set(0, 0, 0).setComponent((ax + 2) % 3, 1);
      const base = this.count;
      const wn = n.clone().applyQuaternion(q);
      for (const [i, j] of [[-1, -1], [1, -1], [1, 1], [-1, 1]] as const) {
        p.copy(n).addScaledVector(a, i).addScaledVector(b, j).multiply(half).applyQuaternion(q).add(centre);
        this.v(p, wn, m, sway, phase, shade);
      }
      if (s > 0) this.idx.push(base, base + 1, base + 2, base, base + 2, base + 3);
      else this.idx.push(base, base + 2, base + 1, base, base + 3, base + 2);
    }
  }

  /** Flat-shaded broken lump: a cube cut by random planes, so it reads as fractured, never as a ball. */
  rock(centre: Vector3, r: number, seed: number, squash = 0.7, m: PropMaterial = MAT.concrete): void {
    const rnd = mulberry32(seed);
    const planes: { n: Vector3; d: number }[] = [];
    for (let i = 0; i < 11; i++) {
      const z = range(rnd, -1, 1);
      const a = rnd() * Math.PI * 2;
      const s = Math.sqrt(1 - z * z);
      planes.push({ n: new Vector3(s * Math.cos(a), z, s * Math.sin(a)), d: range(rnd, 0.55, 0.92) });
    }
    const N = r > 0.12 ? 5 : r > 0.05 ? 3 : 2;
    const q = new Quaternion().setFromAxisAngle(new Vector3(rnd() - 0.5, rnd(), rnd() - 0.5).normalize(), rnd() * 6);
    const project = (d: Vector3): Vector3 => {
      let k = 1.25;
      for (const pl of planes) {
        const c = pl.n.dot(d);
        if (c > 1e-3) k = Math.min(k, pl.d / c);
      }
      const rough = 1 + 0.05 * noise2(d.x * 7 + seed, d.y * 7 + d.z * 5);
      return d.clone().multiplyScalar(k * r * rough).applyQuaternion(q).multiply(new Vector3(1, squash, 1)).add(centre);
    };
    for (const [ax, s] of [[0, 1], [0, -1], [1, 1], [1, -1], [2, 1], [2, -1]] as const) {
      const at = (i: number, j: number): Vector3 => {
        const d = new Vector3();
        d.setComponent(ax, s);
        d.setComponent((ax + 1) % 3, (i / N) * 2 - 1);
        d.setComponent((ax + 2) % 3, (j / N) * 2 - 1);
        return project(d.normalize());
      };
      for (let i = 0; i < N; i++) {
        for (let j = 0; j < N; j++) {
          const quad = [at(i, j), at(i + 1, j), at(i + 1, j + 1), at(i, j + 1)];
          for (const [a, b, c] of [[0, 1, 2], [0, 2, 3]] as const) {
            const A = quad[a]!;
            const B = quad[s > 0 ? b : c]!;
            const C = quad[s > 0 ? c : b]!;
            const nn = new Vector3().subVectors(B, A).cross(new Vector3().subVectors(C, A)).normalize();
            const shade = range(rnd, 0.75, 1.2);
            this.tri(this.v(A, nn, m, 0, 0, shade), this.v(B, nn, m, 0, 0, shade), this.v(C, nn, m, 0, 0, shade));
          }
        }
      }
    }
  }

  build(): BufferGeometry {
    const g = new BufferGeometry();
    g.setAttribute('position', new Float32BufferAttribute(this.pos, 3));
    g.setAttribute('normal', new Float32BufferAttribute(this.nor, 3));
    g.setAttribute('aCol', new Float32BufferAttribute(this.col, 3));
    g.setAttribute('aMat', new Float32BufferAttribute(this.mat, 4));
    g.setIndex(this.idx);
    return g;
  }
}

const V = (x: number, y: number, z: number): Vector3 => new Vector3(x, y, z);

function catenary(a: Vector3, b: Vector3, sag: number, n: number): Vector3[] {
  return Array.from({ length: n + 1 }, (_, i) => {
    const t = i / n;
    const p = a.clone().lerp(b, t);
    p.y -= sag * 4 * t * (1 - t);
    return p;
  });
}

const hang = (points: Vector3[], n: number): Vector3[] => new CatmullRomCurve3(points, false, 'centripetal').getPoints(n);

export interface EmitterGeometry {
  /** Tubes and lamps: position, normal, aEmit = (circuit, 0..1 along, kind, seed). */
  geometry: BufferGeometry;
}

/** Contact shadows and marks that props leave on the floor: x, z, radius, darkness. */
export type Footprint = readonly [number, number, number, number];

export interface Props {
  geometry: BufferGeometry;
  emitters: BufferGeometry;
  footprints: Footprint[];
}

export function buildProps(): Props {
  const b = new PropBuilder();
  const rnd = mulberry32(2024);
  const foot: Footprint[] = [];
  const E = { pos: [] as number[], nor: [] as number[], emit: [] as number[], idx: [] as number[] };

  /* ------------------------------------------------------------ light fittings */
  const fittings = TUBES.flatMap((t) => t.fittings.map((f) => ({ ...f, group: t.group, down: t.down })));
  fittings.forEach((t, i) => {
    const axis = new Vector3().subVectors(t.b, t.a).normalize();
    const down = t.down;
    const side = new Vector3().crossVectors(axis, down).normalize();
    const q = new Quaternion().setFromRotationMatrix(new Matrix4().makeBasis(axis, down.clone().negate(), side));
    const c = t.a.clone().add(t.b).multiplyScalar(0.5);
    const up = (d: number): Vector3 => c.clone().addScaledVector(down, -d);
    // Spine, reflector wings, end caps.
    b.box(up(0.075), V(0.66, 0.03, 0.035), q, MAT.enamel, 0, 0, 0.8);
    for (const s of [1, -1]) {
      const w = q.clone().multiply(new Quaternion().setFromAxisAngle(V(1, 0, 0), s * 0.42));
      b.box(up(0.052).addScaledVector(side, s * 0.075), V(0.65, 0.004, 0.06), w, MAT.enamel);
      b.box(c.clone().addScaledVector(axis, s * 0.635).addScaledVector(down, -0.02), V(0.018, 0.045, 0.075), q, MAT.enamel, 0, 0, 0.7);
    }
    // Two bare tubes.
    for (const s of [1, -1]) {
      const base = E.pos.length / 3;
      const R = 0.017;
      const n = 24;
      for (let k = 0; k <= n; k++) {
        for (let j = 0; j < 8; j++) {
          const a = (j / 8) * Math.PI * 2;
          const nn = side.clone().multiplyScalar(Math.cos(a)).addScaledVector(down, Math.sin(a));
          const p = t.a.clone().lerp(t.b, k / n).addScaledVector(side, s * 0.042).addScaledVector(nn, R);
          E.pos.push(p.x, p.y, p.z);
          E.nor.push(nn.x, nn.y, nn.z);
          E.emit.push(t.group, k / n, 0, i + (s > 0 ? 0 : 0.5));
        }
      }
      for (let k = 0; k < n; k++) {
        for (let j = 0; j < 8; j++) {
          const a = base + k * 8 + j;
          const d = base + k * 8 + ((j + 1) % 8);
          E.idx.push(a, d, a + 8, d, d + 8, a + 8);
        }
      }
    }
    // Suspension: chains straight up; the broken one hangs from a single chain and its own cable.
    const ends = [t.a, t.b].map((p) => p.clone().addScaledVector(down, -0.1));
    ends.forEach((p, k) => {
      const ceil = V(p.x + 0.02, G.ceil, p.z);
      if (i === 0 && k === 1) {
        const l = [p, p.clone().add(V(0.14, 0.42, 0.03)), p.clone().add(V(0.05, 0.86, -0.06)), V(p.x - 0.32, G.ceil, p.z + 0.1)];
        b.tube(hang(l, 18), 0.011, MAT.rubber, 5);
      } else if (G.ceil - p.y > 0.05) b.tube([p, ceil], 0.007, MAT.steel, 4);
    });
  });

  /* ------------------------------------------------------------ emergency lamps */
  BULBS.forEach((l, i) => {
    const q = new Quaternion().setFromUnitVectors(V(0, 0, 1), l.n);
    const c = l.p.clone().addScaledVector(l.n, -0.05);
    b.box(c.clone().addScaledVector(l.n, -0.06), V(0.13, 0.085, 0.03), q, MAT.steel, 0, 0, 0.8);
    // Glass dome.
    const base = E.pos.length / 3;
    const nu = 14;
    const nv = 7;
    for (let y = 0; y <= nv; y++) {
      for (let x = 0; x <= nu; x++) {
        const a = (x / nu) * Math.PI * 2;
        const e = (y / nv) * Math.PI * 0.5;
        const d = V(Math.cos(a) * Math.cos(e), Math.sin(a) * Math.cos(e), Math.sin(e));
        const p = d.clone().multiply(V(0.1, 0.06, 0.065)).applyQuaternion(q).add(c).addScaledVector(l.n, -0.03);
        d.applyQuaternion(q);
        E.pos.push(p.x, p.y, p.z);
        E.nor.push(d.x, d.y, d.z);
        E.emit.push(l.group, y / nv, 1, i);
      }
    }
    for (let y = 0; y < nv; y++) {
      for (let x = 0; x < nu; x++) {
        const a = base + y * (nu + 1) + x;
        E.idx.push(a, a + 1, a + nu + 1, a + 1, a + nu + 2, a + nu + 1);
      }
    }
    // Wire cage.
    for (const o of [-0.05, 0, 0.05]) {
      const arc = Array.from({ length: 9 }, (_, k) => {
        const e = (k / 8) * Math.PI;
        return V(o, Math.cos(e) * 0.075, Math.sin(e) * 0.085).applyQuaternion(q).add(c).addScaledVector(l.n, -0.03);
      });
      b.tube(arc, 0.004, MAT.steel, 4);
    }
    b.tube([c.clone().addScaledVector(l.n, -0.06), V(c.x - l.n.x * 0.06, G.ceil, c.z - l.n.z * 0.06)], 0.012, MAT.steel, 5);
  });

  /* ------------------------------------------------------------ the breach */
  const lip: Vector3[][] = [];
  const NS = 96;
  const LAYERS = 6;
  for (let l = 0; l <= LAYERS; l++) {
    const row: Vector3[] = [];
    const k = l / LAYERS;
    for (let s = 0; s < NS; s++) {
      const a = (s / NS) * Math.PI * 2;
      const r = holeRadiusAt(a) + (l === 0 ? 0 : 0.035 * k + fbm2(s * 0.31, k * 3.1 + 4, 3) * 0.10);
      row.push(V(HOLE.x + Math.cos(a) * HOLE.rx * r, G.ceil + k * G.slab, HOLE.z + Math.sin(a) * HOLE.rz * r));
    }
    lip.push(row);
  }
  for (let l = 0; l < LAYERS; l++) {
    for (let s = 0; s < NS; s++) {
      const s1 = (s + 1) % NS;
      const A = lip[l]![s]!;
      const B = lip[l]![s1]!;
      const C = lip[l + 1]![s1]!;
      const D = lip[l + 1]![s]!;
      for (const [p, q, r] of [[A, B, C], [A, C, D]] as const) {
        const n = new Vector3().subVectors(q, p).cross(new Vector3().subVectors(r, p)).normalize();
        const inward = V(HOLE.x - p.x, 0, HOLE.z - p.z);
        if (n.dot(inward) < 0) n.negate();
        const sh = 0.8 + 0.4 * hash2(s, l);
        b.tri(b.v(p, n, RUBBLE, 0, 0, sh), b.v(q, n, RUBBLE, 0, 0, sh), b.v(r, n, RUBBLE, 0, 0, sh));
      }
    }
  }
  // Reinforcement mesh: bars stick out of the break, bent down by what fell through.
  const bars = (alongX: boolean, y: number, spacing: number): void => {
    const span = alongX ? HOLE.rz : HOLE.rx;
    const c = alongX ? HOLE.z : HOLE.x;
    for (let o = -span * 1.1; o <= span * 1.1; o += spacing) {
      // Where does this line leave the concrete?
      const probe = (dir: number): number => {
        for (let e = 0; e < 3.2; e += 0.02) {
          const x = alongX ? e * dir : o;
          const z = alongX ? o : e * dir;
          const a = Math.atan2(z / HOLE.rz, x / HOLE.rx);
          if (Math.hypot(x / HOLE.rx, z / HOLE.rz) > holeRadiusAt(a)) return e;
        }
        return 0;
      };
      for (const dir of [-1, 1]) {
        const e = probe(dir);
        if (e < 0.05) continue;
        const roll = rnd();
        const len = roll < 0.12 ? range(rnd, 1.3, 1.9) : roll < 0.55 ? range(rnd, 0.45, 1.0) : range(rnd, 0.12, 0.4);
        const bend = range(rnd, 0.7, 1.45);
        const twist = range(rnd, -0.6, 0.6);
        const pts: Vector3[] = [];
        const start = e + 0.12;
        const p = alongX ? V(HOLE.x + start * dir, y, c + o) : V(c + o, y, HOLE.z + start * dir);
        const h = alongX ? V(-dir, 0, twist * 0.4) : V(twist * 0.4, 0, -dir);
        pts.push(p.clone());
        const n = 14;
        for (let k = 1; k <= n; k++) {
          const s = k / n;
          const ang = Math.min(1.5, Math.max(0, s - 0.08) * bend * 1.9);
          const step = (len + 0.12) / n;
          p.addScaledVector(h, Math.cos(ang) * step);
          p.y -= Math.sin(ang) * step;
          p.x += noise2(k * 0.6, o * 9 + dir) * 0.006;
          p.z += noise2(k * 0.6 + 9, o * 7 + dir) * 0.006;
          pts.push(p.clone());
        }
        b.tube(pts, 0.0085, MAT.rust, 5);
        if (roll < 0.4 && len > 0.5 && rnd() < 0.18) {
          const at = pts[pts.length - 2]!;
          b.rock(at.clone(), range(rnd, 0.03, 0.065), Math.floor(rnd() * 1e6), 0.8);
        }
      }
    }
  };
  bars(true, G.ceil + 0.07, 0.17);
  bars(false, G.ceil + 0.1, 0.2);

  /* ------------------------------------------------------------ rubble */
  const pile: { x: number; z: number; r: number }[] = [];
  for (let i = 0; i < 420; i++) {
    const g = Math.sqrt(-2 * Math.log(Math.max(1e-4, rnd()))) * 0.5;
    const a = rnd() * Math.PI * 2;
    const x = 0.75 + Math.cos(a) * g * 3.1;
    const z = -2.0 + Math.sin(a) * g * 1.5;
    if (z > -0.5 && Math.abs(x) < 2.6) continue;
    const near = Math.exp(-g * g * 1.1);
    const r = Math.pow(rnd(), 5) * lerp(0.05, 0.2, near) + 0.009;
    pile.push({ x, z, r });
  }
  pile.sort((p, q) => q.r - p.r);
  for (const [i, p] of pile.entries()) {
    // Smaller lumps ride on larger ones that are already there.
    let y = 0;
    for (let j = 0; j < i; j++) {
      const o = pile[j]!;
      const d = Math.hypot(o.x - p.x, o.z - p.z);
      if (d < o.r * 0.8) y = Math.max(y, o.r * 0.8 * Math.sqrt(Math.max(0, 1 - (d / o.r) ** 2)));
    }
    b.rock(V(p.x, y + p.r * 0.3, p.z), p.r, 100 + i, range(rnd, 0.45, 0.75), RUBBLE);
    if (p.r > 0.02) foot.push([p.x - 0.13 * p.r, p.z + 0.3 * p.r, p.r * 1.5, 0.85]);
  }
  for (let i = 0; i < 170; i++) {
    const x = range(rnd, -7, 7);
    const z = range(rnd, -14, 9.4);
    const r = 0.005 + Math.pow(rnd(), 6) * 0.045;
    b.rock(V(x, r * 0.4, z), r, 900 + i, 0.7, RUBBLE);
    if (r > 0.02) foot.push([x, z, r * 1.7, 0.7]);
  }
  // A piece of slab that came down whole, still wearing its steel.
  {
    const q = new Quaternion().setFromAxisAngle(V(0.86, 0.12, 0.5).normalize(), 0.3);
    const c = V(2.05, 0.13, -2.35);
    const n = 26;
    const rim = (k: number, y: number): Vector3 => {
      const a = (k / n) * Math.PI * 2;
      const r = 0.52 * (0.8 + 0.22 * Math.round(2.5 * (0.5 + 0.5 * noise2(Math.cos(a) * 2.2 + 3, Math.sin(a) * 2.2))) / 2.5 + 0.08 * noise2(k * 1.7, y * 30 + 2));
      return V(Math.cos(a) * r * 1.25, y, Math.sin(a) * r * 0.85).applyQuaternion(q).add(c);
    };
    const facet = (p: Vector3, r: Vector3, t: Vector3, shade: number): void => {
      const nn = new Vector3().subVectors(r, p).cross(new Vector3().subVectors(t, p)).normalize();
      b.tri(b.v(p, nn, RUBBLE, 0, 0, shade), b.v(r, nn, RUBBLE, 0, 0, shade), b.v(t, nn, RUBBLE, 0, 0, shade));
    };
    for (let k = 0; k < n; k++) {
      const sh = range(rnd, 0.8, 1.25);
      const A = rim(k, 0.075);
      const B = rim(k + 1, 0.075);
      facet(c.clone().add(V(0, 0.08, 0).applyQuaternion(q)), B, A, 1.05);
      facet(A, B, rim(k + 1, -0.08), sh);
      facet(A, rim(k + 1, -0.08), rim(k, -0.08), sh * 0.9);
    }
    for (let i = 0; i < 7; i++) {
      const s = V(0.42, 0.0, (i - 3) * 0.12).applyQuaternion(q).add(c);
      const e = V(0.9 + 0.3 * hash2(i, 3), 0.08 + 0.34 * hash2(i, 4), (i - 3) * 0.16).applyQuaternion(q).add(c);
      b.tube(hang([s, s.clone().lerp(e, 0.5).add(V(0, 0.06, 0)), e], 8), 0.008, MAT.rust, 5);
    }
    foot.push([1.95, -2.15, 0.8, 0.9]);
  }

  /* ------------------------------------------------------------ steel showing through broken pillars */
  for (const s of SPALLS) {
    const x0 = G.cols[s.col]! + s.sx * G.pillar.x;
    const z0 = G.row0 + s.row * G.rowStep + s.sz * G.pillar.z;
    const y0 = Math.max(0.02, s.y - s.height * 0.72);
    const y1 = s.y + s.height * 0.72;
    const vertical = (dx: number, dz: number, r: number, wob: number): void => {
      const pts = Array.from({ length: 16 }, (_, k) => {
        const t = k / 15;
        const y = lerp(y0, y1, t);
        const bow = Math.sin(t * Math.PI) * wob;
        return V(x0 - s.sx * (dx - bow), y, z0 - s.sz * (dz - bow));
      });
      b.tube(pts, r, MAT.rust, 6);
    };
    vertical(0.085, 0.085, 0.013, 0.03);
    vertical(0.27, 0.075, 0.011, 0.012);
    vertical(0.075, 0.3, 0.011, 0.01);
    for (let y = y0 + 0.08; y < y1; y += 0.19) {
      const c = chamferAt(s.col, s.row, s.sx, s.sz, y);
      if (c < 0.12) continue;
      const d = 0.062;
      const j = 0.02 * noise2(y * 9, s.col);
      b.tube(
        hang([V(x0 - s.sx * 0.44, y, z0 - s.sz * d), V(x0 - s.sx * (d + 0.05), y + j, z0 - s.sz * d), V(x0 - s.sx * d, y + j, z0 - s.sz * (d + 0.05)), V(x0 - s.sx * d, y, z0 - s.sz * 0.44)], 12),
        0.006,
        MAT.rust,
        5,
      );
    }
    // What came off lies at the foot.
    for (let i = 0; i < 14; i++) {
      const r = 0.012 + Math.pow(rnd(), 3.4) * 0.1;
      const x = x0 + s.sx * range(rnd, -0.1, 0.6);
      const z = z0 + s.sz * range(rnd, -0.1, 0.6);
      b.rock(V(x, r * 0.35, z), r, 7000 + s.col * 100 + s.row * 17 + i, 0.65, RUBBLE);
      foot.push([x, z, r * 1.5, 0.8]);
    }
  }

  /* ------------------------------------------------------------ pipes */
  const pipe = (x: number, y: number, r: number, m: PropMaterial, z0: number, z1: number, lag: boolean): void => {
    const n = Math.round((z1 - z0) / 0.35);
    const pts = Array.from({ length: n + 1 }, (_, i) => V(x + 0.012 * noise2(i * 0.3, x * 7), y + 0.015 * noise2(i * 0.23, x * 3 + 5), lerp(z0, z1, i / n)));
    b.tube(pts, lag ? (t) => r * (1 + 0.05 * noise2(t * n * 1.3, x) + 0.05 * Math.max(0, noise2(t * n * 0.37, x + 4))) : r, m, 12);
    for (let z = Math.ceil(z0 / 3.5) * 3.5 + 1.6; z < z1; z += 3.5) {
      if (!lag) b.tube([V(x, y, z - 0.03), V(x, y, z + 0.03)], r * 1.28, MAT.steel, 12);
      b.tube([V(x, y + r, z), V(x, G.ceil, z)], 0.007, MAT.steel, 4);
      const ring = Array.from({ length: 13 }, (_, k) => V(x + Math.cos((k / 12) * Math.PI * 2) * (r + 0.01), y + Math.sin((k / 12) * Math.PI * 2) * (r + 0.01), z));
      b.tube(ring, 0.008, MAT.steel, 4);
    }
  };
  pipe(-6.75, 4.05, 0.13, MAT.lagging, -48, 20, true);
  pipe(-7.12, 4.14, 0.055, MAT.rust, -48, 20, false);
  pipe(-7.32, 4.16, 0.04, MAT.steel, -48, 20, false);
  pipe(6.7, 4.08, 0.09, MAT.rust, -48, 20, false);
  pipe(7.0, 4.14, 0.045, MAT.lagging, -30, 20, true);

  /* ------------------------------------------------------------ cables */
  const beamY = G.ceil - G.beam.drop;
  const zRow = (r: number): number => G.row0 + r * G.rowStep;
  for (let i = 0; i < 26; i++) {
    const r = Math.floor(range(rnd, 1, 9));
    const x = range(rnd, -4.6, 4.6);
    const a = V(x, beamY + 0.02, zRow(r) + 0.3);
    const c = V(x + range(rnd, -1.1, 1.1), beamY + 0.02, zRow(r + (rnd() < 0.8 ? 1 : 0)) - 0.3 + (rnd() < 0.5 ? 0 : 0.1));
    if (Math.abs(a.z - c.z) < 1) c.x = x + range(rnd, 1.5, 4);
    b.tube(catenary(a, c, range(rnd, 0.12, 0.75), 22), range(rnd, 0.006, 0.014), MAT.rubber, 5, (t) => 0.02 * Math.sin(t * Math.PI), rnd() * 6);
  }
  const loose: [number, number, number, number][] = [
    // x, z, length, curl
    [-2.35, -3.15, 1.55, 0.25],
    [-2.2, -3.05, 0.95, -0.2],
    [2.9, -3.1, 1.9, 0.3],
    [3.05, -3.2, 1.2, -0.35],
    [-4.2, -10.2, 2.1, 0.3],
    [1.2, -10.3, 1.4, -0.3],
    [3.9, -10.1, 2.4, 0.2],
    [-1.6, -17.3, 1.8, 0.3],
    [2.2, -17.4, 2.2, -0.3],
    [-4.05, 3.35, 2.35, 0.35],
    [-3.9, 3.45, 1.25, -0.3],
    [4.3, 3.4, 1.75, -0.25],
  ];
  for (const [x, z, len, curl] of loose) {
    const top = V(x, beamY + 0.02, z);
    const seed = x * 3.7 + z;
    const pts = [top];
    for (let k = 1; k <= 5; k++) {
      const s = k / 5;
      pts.push(V(x + curl * 0.34 * s * s + noise2(k, seed) * 0.05, top.y - len * s, z + noise2(k + 9, seed) * 0.06));
    }
    // Frayed end curls up.
    const e = pts[5]!;
    pts.push(V(e.x + curl * 0.22, e.y + 0.05, e.z + 0.03));
    b.tube(hang(pts, 34), 0.0095, MAT.rubber, 5, (t) => 0.085 * t * t * len * 0.5, seed);
    // Bare copper strands.
    for (let s = 0; s < 3; s++) {
      const q = pts[6]!;
      b.tube(hang([q, q.clone().add(V(curl * 0.05, 0.02 + s * 0.012, (s - 1) * 0.02)), q.clone().add(V(curl * 0.11, 0.03 + s * 0.03, (s - 1) * 0.05))], 5), 0.0016, { color: [0.4, 0.17, 0.08], rough: 0.4, metal: 1 }, 3, () => 0.085 * len * 0.5, seed);
    }
  }

  /* ------------------------------------------------------------ boxes on walls and pillars */
  const id = new Quaternion();
  b.box(V(5.4, 1.62, -9.84), V(0.2, 0.29, 0.07), id, MAT.steel, 0, 0, 0.9);
  b.tube([V(5.4, 1.9, -9.84), V(5.4, G.ceil, -9.84)], 0.016, MAT.steel, 6);
  b.tube([V(5.33, 1.9, -9.85), V(5.33, G.ceil, -9.85)], 0.011, MAT.rubber, 6);
  b.box(V(-5.4, 1.95, -2.84), V(0.09, 0.12, 0.045), id, MAT.steel, 0, 0, 0.8);
  b.tube(hang([V(-5.4, 2.06, -2.84), V(-5.38, 3.1, -2.83), V(-5.36, 4.05, -2.84)], 10), 0.011, MAT.rubber, 5);

  const emitters = new BufferGeometry();
  emitters.setAttribute('position', new Float32BufferAttribute(E.pos, 3));
  emitters.setAttribute('normal', new Float32BufferAttribute(E.nor, 3));
  emitters.setAttribute('aEmit', new Float32BufferAttribute(E.emit, 4));
  emitters.setIndex(E.idx);
  return { geometry: b.build(), emitters, footprints: foot };
}

import { BufferGeometry, CatmullRomCurve3, Float32BufferAttribute, Quaternion, Vector3 } from 'three';
import { mulberry32, noise2, range } from '../core/random.ts';
import { G } from './layout.ts';
import type { Bulb } from './layout.ts';

/** Accumulates everything that is not concrete: lit from the baked light volume, one merged mesh. */
export interface PropMaterial {
  color: readonly [number, number, number];
  rough: number;
  metal: number;
}

export const MAT = {
  steel: { color: [0.16, 0.165, 0.17], rough: 0.5, metal: 0.7 },
  enamel: { color: [0.42, 0.43, 0.4], rough: 0.42, metal: 0 },
  rust: { color: [0.13, 0.062, 0.035], rough: 0.85, metal: 0.25 },
  rubber: { color: [0.022, 0.022, 0.024], rough: 0.55, metal: 0 },
  concrete: { color: [0.29, 0.28, 0.265], rough: 0.95, metal: 0 },
  lagging: { color: [0.24, 0.235, 0.215], rough: 0.7, metal: 0.1 },
  rubble: { color: [0.15, 0.147, 0.14], rough: 0.9, metal: 0 },
} satisfies Record<string, PropMaterial>;

export class PropBuilder {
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

export const V = (x: number, y: number, z: number): Vector3 => new Vector3(x, y, z);

export function catenary(a: Vector3, b: Vector3, sag: number, n: number): Vector3[] {
  return Array.from({ length: n + 1 }, (_, i) => {
    const t = i / n;
    const p = a.clone().lerp(b, t);
    p.y -= sag * 4 * t * (1 - t);
    return p;
  });
}

export const hang = (points: Vector3[], n: number): Vector3[] => new CatmullRomCurve3(points, false, 'centripetal').getPoints(n);

/** Glowing parts: position, normal, aEmit = (circuit, 0..1 along, kind, seed). */
export class EmitterBuilder {
  readonly pos: number[] = [];
  readonly nor: number[] = [];
  readonly emit: number[] = [];
  readonly idx: number[] = [];

  build(): BufferGeometry {
    const g = new BufferGeometry();
    g.setAttribute('position', new Float32BufferAttribute(this.pos, 3));
    g.setAttribute('normal', new Float32BufferAttribute(this.nor, 3));
    g.setAttribute('aEmit', new Float32BufferAttribute(this.emit, 4));
    g.setIndex(this.idx);
    return g;
  }
}

/** An emergency lamp: bulkhead, glass dome, wire cage, conduit to the ceiling. */
export function emergencyLamp(b: PropBuilder, E: EmitterBuilder, l: Bulb, i: number): void {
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
}

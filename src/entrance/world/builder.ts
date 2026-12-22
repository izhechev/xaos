import { BufferGeometry, Float32BufferAttribute, Vector3 } from 'three';

/** Accumulates lightmapped architecture. */
export class SurfaceBuilder {
  private readonly pos: number[] = [];
  private readonly nor: number[] = [];
  private readonly tan: number[] = [];
  private readonly lm: number[] = [];
  private readonly info: number[] = [];
  private readonly wear: number[] = [];
  private readonly idx: number[] = [];

  get count(): number {
    return this.pos.length / 3;
  }

  vertex(p: Vector3, n: Vector3, t: Vector3, lm: readonly [number, number], info: readonly [number, number, number, number], wear = 0): number {
    this.pos.push(p.x, p.y, p.z);
    this.nor.push(n.x, n.y, n.z);
    this.tan.push(t.x, t.y, t.z);
    this.lm.push(lm[0], lm[1]);
    this.info.push(info[0], info[1], info[2], info[3]);
    this.wear.push(wear);
    return this.count - 1;
  }

  tri(a: number, b: number, c: number): void {
    this.idx.push(a, b, c);
  }

  /** Quad a-b-c-d wound so that it faces `n`. */
  quad(a: number, b: number, c: number, d: number, n: Vector3): void {
    const p = this.pos;
    const ux = p[b * 3]! - p[a * 3]!;
    const uy = p[b * 3 + 1]! - p[a * 3 + 1]!;
    const uz = p[b * 3 + 2]! - p[a * 3 + 2]!;
    const vx = p[d * 3]! - p[a * 3]!;
    const vy = p[d * 3 + 1]! - p[a * 3 + 1]!;
    const vz = p[d * 3 + 2]! - p[a * 3 + 2]!;
    const dot = (uy * vz - uz * vy) * n.x + (uz * vx - ux * vz) * n.y + (ux * vy - uy * vx) * n.z;
    if (dot >= 0) this.idx.push(a, b, c, a, c, d);
    else this.idx.push(a, c, b, a, d, c);
  }

  build(): BufferGeometry {
    const g = new BufferGeometry();
    g.setAttribute('position', new Float32BufferAttribute(this.pos, 3));
    g.setAttribute('normal', new Float32BufferAttribute(this.nor, 3));
    g.setAttribute('aT', new Float32BufferAttribute(this.tan, 3));
    g.setAttribute('aLm', new Float32BufferAttribute(this.lm, 2));
    g.setAttribute('aInfo', new Float32BufferAttribute(this.info, 4));
    g.setAttribute('aWear', new Float32BufferAttribute(this.wear, 1));
    g.setIndex(this.idx);
    return g;
  }
}

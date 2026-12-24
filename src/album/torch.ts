import type { Vector3 } from 'three';
import { clamp, clamp01, lerp, noise1, smoothstep } from '../garage/core/random.ts';
import type { SharedUniforms } from '../garage/glsl/lit.ts';

const ease = (t: number): number => t * t * (3 - 2 * t);

/**
 * The torch the visitor holds. It follows the pointer with the weight of a hand behind
 * it. Until somebody takes it, it finds its own way down the list.
 */
export class Torch {
  /** Where on the wall it shines, in metres. */
  readonly at: [number, number] = [0, 2.5];
  private power = 0;
  private readonly speed = [0, 0];

  constructor(private readonly shared: SharedUniforms) {}

  /** Point it there without anybody seeing it move. */
  put(x: number, y: number): void {
    this.at[0] = x;
    this.at[1] = y;
    this.speed.fill(0);
  }

  /**
   * lag: seconds the hand is behind. width: radius of the ring on the wall, metres.
   */
  update(dt: number, o: { on: boolean; to: readonly [number, number]; lag: number; width: number; strength: number; t: number; steady: boolean; eye: Vector3; wall: number }): void {
    const { shared } = this;
    // A filament: quick to light, slower to go out.
    const want = o.on ? 1 : 0;
    this.power += (want - this.power) * (1 - Math.exp(-dt / (want > this.power ? 0.035 : 0.09)));
    if (this.power < 0.002 && !o.on) this.power = 0;
    // Critically damped, so it arrives without overshooting and never jerks.
    const w = 2 / Math.max(o.lag, 1e-3);
    for (let left = dt; left > 1e-6; left -= 0.016) {
      const h = Math.min(left, 0.016);
      for (const i of [0, 1] as const) {
        this.speed[i] = (this.speed[i]! + w * w * h * (o.to[i] - this.at[i])) / ((1 + w * h) * (1 + w * h));
        this.at[i] += this.speed[i]! * h;
      }
    }
    const shake = o.steady ? 0 : 1;
    const x = this.at[0] + shake * (0.035 * noise1(o.t * 0.8, 91) + 0.008 * noise1(o.t * 4.7, 92));
    const y = this.at[1] + shake * (0.03 * noise1(o.t * 0.9, 93) + 0.008 * noise1(o.t * 5.3, 94));
    const p = shared.uTorchP.value.copy(o.eye);
    p.x += 0.46 + shake * 0.02 * noise1(o.t * 0.6, 95);
    p.y -= 0.34 + shake * 0.02 * noise1(o.t * 0.7, 96);
    p.z -= 0.2;
    shared.uTorchD.value.set(x - p.x, y - p.y, o.wall - p.z).normalize();
    // The battery is not what it was.
    const sag = o.steady ? 1 : 1 - 0.05 * Math.max(0, noise1(o.t * 1.3, 97)) - 0.12 * smoothstep(0.62, 0.8, noise1(o.t * 0.37, 98)) * (0.5 + 0.5 * noise1(o.t * 17, 99));
    shared.uTorch.value.set(o.strength * this.power * sag, o.width / Math.max(1, p.z - o.wall));
  }

  get lit(): boolean {
    return this.power > 0.5;
  }
}

/** Down the list once, left to right and back like somebody reading. t from 0 to 1. */
export function firstLook(t: number, top: number, bottom: number, left: number, right: number): [number, number] {
  const k = clamp01(t);
  const y = lerp(top, bottom, ease(k));
  const x = lerp(left, right, 0.42 + 0.34 * Math.sin(k * Math.PI * 3.1 - 0.9));
  return [x, y];
}

/** Nobody is holding it still: a slow wander over the wall that never repeats. */
export function wander(t: number, top: number, bottom: number, left: number, right: number): [number, number] {
  const x = 0.5 + 0.62 * noise1(t * 0.083, 101) + 0.12 * noise1(t * 0.31, 102);
  const y = 0.5 + 0.62 * noise1(t * 0.071, 103) + 0.1 * noise1(t * 0.27, 104);
  return [lerp(left, right, clamp(x, -0.05, 1.05)), lerp(bottom, top, clamp(y, -0.02, 1.02))];
}

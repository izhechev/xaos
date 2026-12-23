import type { PerspectiveCamera } from 'three';
import { Vector3 } from 'three';
import { noise1 } from '../garage/core/random.ts';
import { SCREEN } from '../garage/world/layout.ts';
import { lensShift } from './shot.ts';
import type { Shot, View } from './shot.ts';

/**
 * A camera on a tripod with a shift lens: it always looks straight at the sheet and
 * slides the picture into place instead of tilting. So pillars stay upright, and the
 * picture stays one exact rectangle, in the same spot on the page, wherever we stand.
 * The garage moves around it, and a video player can be laid over it to the pixel.
 */
export class Tripod {
  /** Motion since the previous frame, for streaks. */
  readonly velocity = new Vector3();
  private readonly last = new Vector3();
  private fresh = true;

  constructor(readonly camera: PerspectiveCamera) {}

  place(s: Shot, view: View, i: { time: number; drift: number; px: number; py: number }): void {
    const c = this.camera;
    const { time: t, drift: a } = i;
    const x = SCREEN.x + a * (0.16 * noise1(t * 0.061, 1) + 0.04 * noise1(t * 0.19, 2)) + i.px * (s.portrait ? 0.3 : 0.55);
    const y = s.eye + a * (0.05 * noise1(t * 0.073, 3) + 0.014 * noise1(t * 0.27, 4)) + i.py * 0.2;
    const d = view.distance;
    c.position.set(x, y, SCREEN.z + d);
    c.quaternion.identity();
    c.aspect = s.aspect;
    c.fov = (Math.atan(view.tan) * 360) / Math.PI;
    c.updateProjectionMatrix();
    const e = c.projectionMatrix.elements;
    e[8] = (SCREEN.x - x) / (d * view.tan * s.aspect);
    e[9] = lensShift(view, y);
    c.projectionMatrixInverse.copy(c.projectionMatrix).invert();
    c.updateMatrixWorld();
    if (this.fresh) this.last.copy(c.position);
    this.fresh = false;
    this.velocity.subVectors(c.position, this.last);
    this.last.copy(c.position);
  }

  /** Where a point in the garage shows on the page, in shares of its width and height from the top left. */
  onPage(x: number, y: number, z: number): [number, number] {
    const v = new Vector3(x, y, z).project(this.camera);
    return [v.x * 0.5 + 0.5, 0.5 - v.y * 0.5];
  }

  cut(): void {
    this.fresh = true;
  }
}

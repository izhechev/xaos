import type { PerspectiveCamera } from 'three';
import { Vector3 } from 'three';
import { noise1 } from '../garage/core/random.ts';
import { lensShift } from './shot.ts';
import type { View } from './shot.ts';

/** What the camera is squared up to: the sheet, or the wall behind it. */
export interface Plane {
  readonly x: number;
  readonly y: number;
  readonly z: number;
}

export interface Hold {
  time: number;
  /** How much the camera is allowed to float, 0 to 1. */
  drift: number;
  /** Metres to the side and up, where the visitor leans. */
  px: number;
  py: number;
}

/**
 * A camera on a tripod with a shift lens: it always looks straight at a plane and
 * slides the picture into place instead of tilting. So pillars stay upright, and
 * whatever is on that plane stays in the same spot on the page, wherever we stand.
 * The garage moves around it, and a video player can be laid over it to the pixel.
 */
export class Tripod {
  /** Motion since the previous frame, for streaks. */
  readonly velocity = new Vector3();
  private readonly last = new Vector3();
  private fresh = true;

  constructor(readonly camera: PerspectiveCamera) {}

  place(s: { aspect: number; eye: number }, at: Plane, view: View, i: Hold): void {
    const c = this.camera;
    const { time: t, drift: a } = i;
    const x = at.x + a * (0.16 * noise1(t * 0.061, 1) + 0.04 * noise1(t * 0.19, 2)) + i.px;
    const y = s.eye + a * (0.05 * noise1(t * 0.073, 3) + 0.014 * noise1(t * 0.27, 4)) + i.py;
    const d = view.distance;
    c.position.set(x, y, at.z + d);
    c.quaternion.identity();
    c.aspect = s.aspect;
    c.fov = (Math.atan(view.tan) * 360) / Math.PI;
    c.updateProjectionMatrix();
    const e = c.projectionMatrix.elements;
    e[8] = (at.x - x) / (d * view.tan * s.aspect);
    e[9] = lensShift(view, y, at.y);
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

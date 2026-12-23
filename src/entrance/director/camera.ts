import { Vector2, Vector3 } from 'three';
import type { PerspectiveCamera } from 'three';
import { clamp, lerp, noise1 } from '../../garage/core/random.ts';

/** Where the camera ends up, composed separately for wide and tall screens. */
export interface Framing {
  portrait: boolean;
  fov: number;
  eye: Vector3;
  look: Vector3;
  /** Where the approach starts. */
  start: Vector3;
  startLook: Vector3;
}

export const isPortrait = (aspect: number): boolean => aspect < 0.82;

export function frameFor(aspect: number): Framing {
  if (isPortrait(aspect)) {
    // The crest nearly fills the width; the height goes to the breach above and the water below.
    const halfW = 2.02;
    const z = 9.6;
    // Tablets are wider than the crest needs; there the height decides.
    const fov = clamp((2 * Math.atan(halfW / (z * aspect)) * 180) / Math.PI, 44, 62);
    return {
      portrait: true,
      fov,
      eye: new Vector3(-0.12, 0.9, z),
      look: new Vector3(0, 2.0, 0),
      start: new Vector3(0.5, 1.45, 16.4),
      startLook: new Vector3(-0.3, 1.9, 0),
    };
  }
  const halfW = 6.05;
  const z = 11;
  const fov = clamp((2 * Math.atan(halfW / (z * aspect)) * 180) / Math.PI, 36.5, 58);
  return {
    portrait: false,
    fov,
    eye: new Vector3(-0.35, 0.82, z),
    look: new Vector3(0, 1.34, 0),
    start: new Vector3(1.15, 1.35, 17.4),
    startLook: new Vector3(-0.8, 1.7, 0),
  };
}

const tmp = new Vector3();
const eye = new Vector3();
const look = new Vector3();

export interface CameraInput {
  time: number;
  /** 0..1 along the approach. */
  dolly: number;
  /** 0..1 how much handheld drift is allowed. */
  drift: number;
  px: number;
  py: number;
  shake: number;
  /** 0..1 flight through the opening. */
  travel: number;
}

export class CameraRig {
  framing: Framing = frameFor(16 / 9);
  /** Motion since the previous frame, for streaks. */
  readonly velocity = new Vector3();
  readonly vanishing = new Vector2(0.5, 0.5);
  private readonly last = new Vector3();
  private fresh = true;

  constructor(readonly camera: PerspectiveCamera) {}

  resize(aspect: number): void {
    this.framing = frameFor(aspect);
    this.camera.aspect = aspect;
    this.fresh = true;
  }

  update(i: CameraInput): void {
    const f = this.framing;
    const t = i.time;
    const k = i.dolly;
    eye.lerpVectors(f.start, f.eye, k);
    look.lerpVectors(f.startLook, f.look, k);
    // Drift on unrelated slow noises: an operator breathing, not a loop.
    const a = i.drift * (f.portrait ? 0.55 : 1);
    eye.x += a * (0.26 * noise1(t * 0.071, 1) + 0.07 * noise1(t * 0.23, 2));
    eye.y += a * (0.09 * noise1(t * 0.083, 3) + 0.025 * noise1(t * 0.31, 4));
    eye.z += a * 0.22 * noise1(t * 0.057, 5);
    look.x += a * 0.05 * noise1(t * 0.11, 6);
    look.y += a * 0.035 * noise1(t * 0.13, 7);
    // Parallax: the eye moves, the aim barely does.
    eye.x += i.px * (f.portrait ? 0.34 : 0.62) * k;
    eye.y += i.py * 0.26 * k;
    look.x += i.px * 0.09 * k;
    let roll = a * 0.0035 * noise1(t * 0.09, 8) + i.px * -0.004;
    if (i.shake > 0.001) {
      const s = i.shake;
      eye.x += s * 0.035 * noise1(t * 31, 11);
      eye.y += s * 0.045 * noise1(t * 37, 12);
      roll += s * 0.010 * noise1(t * 29, 13);
    }
    if (i.travel > 0) {
      // Through the middle of where the letters were, then on into the dark.
      const mid = f.portrait ? 2.35 : 1.95;
      const p = i.travel;
      eye.x = lerp(eye.x, 0.1, Math.min(1, p * 2.2));
      eye.y = lerp(eye.y, mid, Math.min(1, p * 2.4));
      eye.z = lerp(eye.z, -21, p);
      look.x = lerp(look.x, 0.2, Math.min(1, p * 3));
      look.y = lerp(look.y, mid - 0.05, Math.min(1, p * 3));
      look.z = lerp(0, -60, Math.min(1, p * 1.5));
    }
    const c = this.camera;
    c.position.copy(eye);
    c.up.set(Math.sin(roll), Math.cos(roll), 0);
    c.lookAt(look);
    c.fov = lerp(f.fov, Math.min(96, f.fov + 34), Math.pow(i.travel, 0.7));
    c.updateProjectionMatrix();
    c.updateMatrixWorld();
    if (this.fresh) this.last.copy(eye);
    this.fresh = false;
    this.velocity.subVectors(eye, this.last);
    this.last.copy(eye);
    // The point everything streams out of.
    tmp.set(0.1, eye.y, eye.z - 50).project(c);
    this.vanishing.set(clamp(tmp.x * 0.5 + 0.5, 0.2, 0.8), clamp(tmp.y * 0.5 + 0.5, 0.2, 0.8));
  }

  cut(): void {
    this.fresh = true;
  }
}

import { clamp01, lerp, smoothstep } from '../garage/core/random.ts';
import { SCREEN } from '../garage/world/layout.ts';
import { lensShift } from './shot.ts';
import type { View } from './shot.ts';

/** In front of the sheet, or behind it. */
export type Room = 'film' | 'album';

/** Seconds from standing still to the cloth, and from the cloth to standing still again. */
const TO = 1.5;
const FROM = 1.7;
/** Seconds before the cloth touches us that it can be heard. */
const RUSTLE = 0.34;
/** With reduced motion nobody walks: the lights go out here and come back there. */
const BLINK = 0.45;

/** The way through the cloth, to the wall behind it and back. */
export class Passage {
  /** 0 in front of the sheet, 1 at the wall. The cloth is halfway. */
  at = 0;
  bound: Room = 'film';
  private readonly calm: boolean;

  constructor(calm: boolean) {
    this.calm = calm;
  }

  get behind(): boolean {
    return this.at >= 0.5;
  }

  get moving(): boolean {
    return this.at !== (this.bound === 'album' ? 1 : 0);
  }

  /** Straight there. */
  jump(room: Room): void {
    this.bound = room;
    this.at = room === 'album' ? 1 : 0;
  }

  /** True in the frame that takes us through the cloth. */
  update(dt: number): boolean {
    const was = this.behind;
    const ahead = this.bound === 'album';
    const seconds = this.calm ? BLINK : this.behind === ahead ? FROM : TO;
    const step = (dt / seconds) * 0.5;
    if (this.moving) {
      const next = this.at + (ahead ? step : -step);
      // Never skip the frame at the cloth, however long the last one took.
      this.at = clamp01(was !== next >= 0.5 ? (ahead ? 0.5 : 0.5 - 1e-6) : next);
    }
    return was !== this.behind;
  }

  /** On the way in, and close enough to hear it. */
  get rustling(): boolean {
    return !this.calm && this.moving && this.behind !== (this.bound === 'album') && this.near > 1 - RUSTLE / TO;
  }

  /** 1 light, 0 black. */
  get light(): number {
    return this.calm ? smoothstep(0.02, 0.5, Math.abs(this.at - 0.5)) : 1;
  }

  /** How close we are to the cloth, 0 to 1, on whichever side. */
  get near(): number {
    return this.calm ? 0 : 1 - Math.abs(this.at - 0.5) * 2;
  }
}

/** From where the film is watched to where the cloth touches the lens. */
export function towards(rest: View, eye: number, near: number): View {
  if (near <= 0) return rest;
  const distance = lerp(rest.distance, 0.2, Math.pow(near, 2.3));
  // The lens comes back to the middle on the way: we walk into what is in front of us.
  const shift = lensShift(rest, eye) * (1 - smoothstep(0, 0.9, near));
  return { distance, tan: rest.tan, middle: (SCREEN.y - eye) / (distance * rest.tan) - shift };
}

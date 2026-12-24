import type { House } from '../entrance/entrance.ts';
import type { Room } from './passage.ts';
import { createPlain } from './plain.ts';
import { Screening } from './screening.ts';
import type { Arrival, ScreeningOptions, Stage } from './screening.ts';
import strip from './film/pari.webp';

export { LINKS } from './links.ts';
export type { Arrival, Room, Stage };

/** What the rest of the site gets to hold on to. */
export interface ScreeningHandle {
  /** Resolves when the lamp strikes. */
  readonly ready: Promise<void>;
  readonly stage: Stage;
  /** Was it prepared for this house? */
  fits(house: House | null): boolean;
  /** The screen is black: start here. */
  begin(arrival: Arrival): void;
  /** Same as clicking the picture. Only works inside a gesture. False where the video cannot be embedded. */
  play(): boolean;
  /** Back to the film out of focus. False if nothing was playing. */
  stop(): boolean;
  /** Through the sheet to the album behind it, or back. False if we are there already. */
  go(room: Room, byKey?: boolean): boolean;
  dispose(): void;
}

/**
 * The chapter behind the blackout: "Pari" on a sheet in the garage, and the ways out to
 * YouTube, Spotify and Apple Music. It moves into the house the entrance has built, so
 * it can be created while the entrance is still running and begin the moment it is over.
 * Without a house, or if anything goes wrong, the same words on black.
 */
export function createScreening(container: HTMLElement, house: House | null, options: Omit<ScreeningOptions, 'strip'>): ScreeningHandle {
  if (house) {
    try {
      return new Screening(house, { ...options, strip });
    } catch (e) {
      console.error('XAOS: showing the plain version.', e);
    }
  }
  return createPlain(container, options);
}

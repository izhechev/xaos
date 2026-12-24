import type { Room } from './screening/index.ts';

const HASH: Readonly<Record<Room, string>> = { film: '#pari', album: '#tracks' };
/** Marks an entry in the history that we have put there, so the one before it is ours as well. */
const STEP = { xaos: 'step' } as const;

/**
 * Keeps the address in step with the room, so that a track list can be sent to somebody
 * and the back button of a phone leads back to the film instead of out of the site.
 */
export class Route {
  /** Where the address says we are, or will say in a moment. */
  private now: Room;
  /** The browser has been asked to go back and has not done it yet. */
  private returning = false;

  constructor(go: (room: Room) => void) {
    this.now = Route.read();
    addEventListener('popstate', () => {
      if (this.returning) {
        this.returning = false;
        // Somebody turned round while the browser was still on its way.
        if (this.now !== Route.read()) this.write();
        return;
      }
      this.now = Route.read();
      go(this.now);
    });
  }

  private static read(): Room {
    return location.hash === HASH.album ? 'album' : 'film';
  }

  /** Is there a room in the address at all? */
  static get given(): boolean {
    return location.hash === HASH.album || location.hash === HASH.film;
  }

  get room(): Room {
    return this.now;
  }

  went(room: Room): void {
    if (room === this.now) return;
    this.now = room;
    if (!this.returning) this.write();
  }

  private write(): void {
    try {
      if (this.now === 'album') history.pushState(STEP, '', HASH.album);
      else if ((history.state as typeof STEP | null)?.xaos === STEP.xaos) {
        this.returning = true;
        history.back();
      } else history.replaceState(null, '', HASH.film);
    } catch {
      // Some frames do not let their pages touch the address. The rooms work without.
      this.returning = false;
    }
  }
}

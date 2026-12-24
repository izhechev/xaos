import type { Room } from './screening/index.ts';

const HASH: Readonly<Record<Room, string>> = { film: '#pari', album: '#tracks' };

/**
 * Keeps the address in step with the room, so that a track list can be sent to somebody
 * and the back button of a phone leads back to the film instead of out of the site.
 */
export class Route {
  /** We have put the step to go back by into the history ourselves. */
  private stepped = false;

  constructor(go: (room: Room) => void) {
    addEventListener('popstate', () => {
      this.stepped = false;
      go(this.room);
    });
  }

  /** Where the address says we are. Without a word it is the film. */
  get room(): Room {
    return location.hash === HASH.album ? 'album' : 'film';
  }

  /** Is there a room in the address at all? */
  static get given(): boolean {
    return location.hash === HASH.album || location.hash === HASH.film;
  }

  went(room: Room): void {
    if (room === this.room) return;
    try {
      if (room === 'film' && this.stepped) history.back();
      else if (room === 'film') history.replaceState(null, '', HASH.film);
      else {
        history.pushState(null, '', HASH.album);
        this.stepped = true;
      }
    } catch {
      // Some frames do not let their pages touch the address. The rooms work without.
    }
  }
}

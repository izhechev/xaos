/**
 * The garage asks a lot of a phone's GPU. If it has not reached the film in this long after
 * the door, it never will as far as the visitor is concerned: better the words on black.
 */
export const AFTER_DOOR = 20;
/** For those sent straight to a room, the garage has to be built first. */
export const STRAIGHT_IN = 30;

/** Calls fail once, unless done() is true within the time. Time in a hidden tab does not count. */
export function guard(seconds: number, done: () => boolean, fail: () => void): void {
  let left = seconds * 1000;
  let last = performance.now();
  const timer = setInterval(() => {
    const now = performance.now();
    // A long gap is a sleeping phone, not a slow one.
    if (!document.hidden) left -= Math.min(now - last, 1000);
    last = now;
    if (done()) clearInterval(timer);
    else if (left <= 0) {
      clearInterval(timer);
      fail();
    }
  }, 500);
}

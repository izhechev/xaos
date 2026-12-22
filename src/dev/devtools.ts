import type { Entrance } from '../entrance/entrance.ts';
import type { EntranceHandle } from '../entrance/index.ts';

/** Keyboard shortcuts and a console handle. Never part of a normal visit. */
export function attach(handle: EntranceHandle): void {
  const e = handle as Entrance;
  Object.assign(window, { xaos: e });
  addEventListener('keydown', (k) => {
    if (k.metaKey || k.ctrlKey || k.altKey) return;
    if (k.key === 'r' || k.key === 'R') handle.replay();
    else if (/^[1-7]$/.test(k.key) && 'seek' in e) e.seek(Number(k.key));
  });
}

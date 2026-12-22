import type { Entrance } from '../entrance/entrance.ts';
import type { EntranceHandle } from '../entrance/index.ts';

/** Keyboard shortcuts and a console handle. Never part of a normal visit: R replays, 1-7 jump, F shows frame times. */
export function attach(handle: EntranceHandle): void {
  const e = handle as Entrance;
  Object.assign(window, { xaos: e });
  addEventListener('keydown', (k) => {
    if (k.metaKey || k.ctrlKey || k.altKey) return;
    if (k.key === 'r' || k.key === 'R') handle.replay();
    else if (/^[1-7]$/.test(k.key) && 'seek' in e) e.seek(Number(k.key));
    else if ((k.key === 'f' || k.key === 'F') && 'quality' in e) meter(e);
  });
}

let readout: HTMLElement | null = null;

/** Frame time, resolution and tier in the corner. F toggles it. */
function meter(e: Entrance): void {
  if (readout) {
    readout.remove();
    readout = null;
    return;
  }
  const box = document.createElement('pre');
  box.style.cssText = 'position:fixed;left:12px;top:8px;margin:0;font:12px/1.5 ui-monospace,monospace;color:#9aa;z-index:9;pointer-events:none';
  document.body.append(box);
  readout = box;
  const times: number[] = [];
  let last = performance.now();
  const tick = (now: number): void => {
    if (readout !== box) return;
    requestAnimationFrame(tick);
    times.push(now - last);
    last = now;
    if (times.length < 60) return;
    const sorted = [...times].sort((a, b) => a - b);
    const avg = times.reduce((a, b) => a + b, 0) / times.length;
    const c = document.querySelector('canvas')!;
    box.textContent = `${(1000 / avg).toFixed(0)} fps   avg ${avg.toFixed(1)} ms   worst ${sorted[sorted.length - 1]!.toFixed(1)} ms\n${c.width} x ${c.height}   ${e.quality.tier}   ${e.phase}`;
    times.length = 0;
  };
  requestAnimationFrame(tick);
}

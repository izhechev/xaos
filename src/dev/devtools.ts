import type { Entrance, Phase } from '../entrance/entrance.ts';
import type { EntranceHandle } from '../entrance/index.ts';
import type { ScreeningHandle } from '../screening/index.ts';

const frame = (): Promise<number> => new Promise((r) => requestAnimationFrame(r));
const isEntrance = (h: EntranceHandle): h is Entrance => 'seek' in h;

/** Keyboard shortcuts and a console handle. Never part of a normal visit: R replays, 1-7 jump, F shows frame times. */
export function attach(handle: EntranceHandle, next: () => ScreeningHandle | null = () => null): void {
  Object.assign(window, { xaos: handle, screening: next });
  addEventListener('keydown', (k) => {
    if (k.metaKey || k.ctrlKey || k.altKey) return;
    const key = k.key.toLowerCase();
    // Once the next chapter has moved in there is no way back but the door.
    if (key === 'r') (next()?.stage ?? 'dark') === 'dark' ? handle.replay() : location.reload();
    if (!isEntrance(handle)) return;
    if (/^[1-7]$/.test(key)) handle.seek(Number(key));
    if (key === 'f') meter(handle);
  });
}

function panel(): HTMLPreElement {
  const box = document.createElement('pre');
  box.style.cssText = 'position:fixed;left:16px;top:14px;margin:0;font:12px/1.6 ui-monospace,monospace;color:#b8c0bc;z-index:9;pointer-events:none;white-space:pre-wrap';
  document.body.append(box);
  return box;
}

interface Pace {
  avg: number;
  p95: number;
  worst: number;
  late: number;
}

/** late: frames that missed the screen's own rhythm. */
function pace(times: number[]): Pace {
  const s = [...times].sort((a, b) => a - b);
  const at = (k: number): number => s[Math.min(s.length - 1, Math.floor(k * s.length))] ?? 0;
  return { avg: s.reduce((a, b) => a + b, 0) / Math.max(1, s.length), p95: at(0.95), worst: at(1), late: s.filter((t) => t > at(0.5) * 1.6).length };
}

const image = (e: Entrance): string => {
  const c = document.querySelector('canvas')!;
  return `${c.width} x ${c.height}   ${e.quality.tier}   msaa ${e.quality.msaa}`;
};

let readout: HTMLElement | null = null;

function meter(e: Entrance): void {
  if (readout) {
    readout.remove();
    readout = null;
    return;
  }
  const box = (readout = panel());
  let times: number[] = [];
  let last = performance.now();
  const tick = (now: number): void => {
    if (readout !== box) return;
    requestAnimationFrame(tick);
    times.push(now - last);
    last = now;
    if (times.length < 60) return;
    const p = pace(times);
    box.textContent = `${(1000 / p.avg).toFixed(0)} fps   avg ${p.avg.toFixed(1)} ms   worst ${p.worst.toFixed(1)} ms\n${image(e)}   ${e.phase}`;
    times = [];
  };
  requestAnimationFrame(tick);
}

/**
 * Plays the entrance once in real time and counts the frames, then draws a few
 * moments as fast as the GPU can to see how much room is left. Needs autoplay: false.
 */
export async function bench(handle: EntranceHandle): Promise<void> {
  attach(handle);
  const box = panel();
  if (!isEntrance(handle)) {
    box.textContent = 'No WebGL 2 here: this is the still fallback.';
    return;
  }
  const e = handle;
  const phase = (): Phase => e.phase;
  const gl = document.querySelector('canvas')!.getContext('webgl2')!;
  const info = gl.getExtension('WEBGL_debug_renderer_info');
  const lines = [String(gl.getParameter(info ? info.UNMASKED_RENDERER_WEBGL : gl.RENDERER)), image(e)];
  const say = (...more: string[]): void => void (box.textContent = [...lines, ...more].join('\n'));
  say('building');
  await e.ready;
  const s = (name: string): string => ((performance.getEntriesByName(name)[0]?.startTime ?? NaN) / 1000).toFixed(1);
  lines.push(`forged ${s('xaos forged')} s, lit ${s('xaos lit')} s, ready ${(performance.now() / 1000).toFixed(1)} s`, '');

  const times: Partial<Record<Phase, number[]>> = { opening: [], idle: [], leaving: [] };
  let last = await frame();
  while (phase() !== 'dark') {
    const during = phase();
    const now = await frame();
    times[during]?.push(now - last);
    e.step(Math.min(now - last, 60) / 1000);
    last = now;
    if (during === 'idle' && times.idle!.length > 240) e.enter();
  }
  const cell = (v: number | string, w = 8): string => (typeof v === 'number' ? v.toFixed(1) : v).padStart(w);
  lines.push(`${'on screen, ms'.padEnd(18)}${cell('avg')}${cell('95 %')}${cell('worst')}${cell('late')}`);
  for (const [name, t] of Object.entries(times)) {
    const p = pace(t);
    lines.push(`${name.padEnd(18)}${cell(p.avg)}${cell(p.p95)}${cell(p.worst)}${cell(`${p.late}/${t.length}`)}`);
  }
  say();

  const pixel = new Uint8Array(4);
  const finish = (): void => gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, pixel);
  const cost = (n = 30): number => {
    e.step(1 / 480);
    finish();
    const t = performance.now();
    for (let i = 0; i < n; i++) e.step(1 / 480);
    finish();
    return (performance.now() - t) / n;
  };
  lines.push('', 'unthrottled, ms per frame');
  const probe = async (name: string): Promise<void> => {
    await frame();
    lines.push(`${name.padEnd(18)}${cell(cost())}`);
    say();
  };
  e.replay();
  e.skip(4.3);
  await probe('sweep, 4.3 s');
  while (phase() === 'opening') e.skip(0.05);
  e.skip(1);
  await probe('idle');
  e.enter();
  let at = 0;
  for (const t of [0.9, 1.4, 1.75]) {
    e.skip(t - at);
    await probe(`exit, ${t} s`);
    at = t + 31 / 480;
  }
}

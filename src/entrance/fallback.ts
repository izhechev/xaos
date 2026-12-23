import type { EntranceOptions, Phase } from './entrance.ts';
import type { EntranceHandle } from './index.ts';
import { Speakers } from '../garage/audio/speakers.ts';
import { clamp01, smoothstep } from '../garage/core/random.ts';
import { isPortrait } from './director/camera.ts';
import { forge } from '../garage/logo/forge.ts';
import { LOCKUP_LINE, LOCKUP_STACK } from '../garage/logo/lettering.ts';
import { EnterControl } from './ui/enter-control.ts';

/**
 * For browsers without WebGL 2: the same lettering from the same height field,
 * shaded once on the CPU against a painted room. One still, one button, same callbacks.
 */
export function createFallback(o: EntranceOptions): EntranceHandle {
  const root = document.createElement('div');
  root.className = 'xaos';
  const canvas = document.createElement('canvas');
  canvas.style.objectFit = 'contain';
  root.append(canvas);
  o.container.append(root);
  let phase: Phase = 'forging';
  let timer = 0;
  const control = new EnterControl(root, () => enter());

  const paint = (): void => {
    const w = root.clientWidth || 1280;
    const h = root.clientHeight || 720;
    const tall = isPortrait(w / h);
    const f = forge({ lockup: tall ? LOCKUP_STACK : LOCKUP_LINE, centre: [0, 2], texels: 900, meshCell: 0.2, shardCell: 0.3, pieces: 8 });
    canvas.width = f.texW;
    canvas.height = f.texH;
    const g = canvas.getContext('2d');
    if (!g) return;
    const img = g.createImageData(f.texW, f.texH);
    const cell = f.box[2] / (f.texW - 1);
    const z = f.height;
    for (let y = 1; y < f.texH - 1; y++) {
      for (let x = 1; x < f.texW - 1; x++) {
        const i = y * f.texW + x;
        const k = ((f.texH - 1 - y) * f.texW + x) * 4;
        img.data[k + 3] = 255;
        if (z[i]! <= 0) continue;
        const gx = (z[i + 1]! - z[i - 1]!) / (2 * cell);
        const gy = (z[i + f.texW]! - z[i - f.texW]!) / (2 * cell);
        const n = 1 / Math.hypot(gx, gy, 1);
        const rx = -gx * n * 2 * n;
        const ry = -gy * n * 2 * n;
        const line = (v: number, at: number, width: number): number => smoothstep(width, 0, Math.abs(v - at));
        const c = 0.02 + 0.9 * line(ry, 0.55, 0.05) + 0.35 * smoothstep(-0.35, -0.95, ry) + 0.5 * line(rx, -0.6, 0.06) + 0.25 * line(ry, 0.12, 0.05);
        const red = 0.55 * line(rx, 0.72, 0.1);
        const out = (v: number): number => Math.pow(clamp01(v / (0.6 + v)), 1 / 2.2) * 255;
        img.data[k] = out(c * 0.95 + red);
        img.data[k + 1] = out(c + red * 0.04);
        img.data[k + 2] = out(c * 0.96 + red * 0.05);
      }
    }
    g.putImageData(img, 0, 0);
    canvas.style.transform = tall ? 'translateY(-6%)' : 'translateY(-7%) scale(.82)';
  };
  const reveal = (): void => {
    canvas.style.transition = 'none';
    canvas.style.opacity = '0';
    void canvas.offsetWidth;
    canvas.style.transition = 'opacity 3s ease-in 0.6s';
    canvas.style.opacity = '1';
    phase = 'opening';
    timer = window.setTimeout(() => {
      phase = 'idle';
      control.show(0.9);
      o.onIdle?.();
    }, 3600);
  };
  const enter = (): void => {
    if (phase !== 'idle') return;
    phase = 'leaving';
    control.show(0);
    o.onEnter?.();
    canvas.style.transition = 'opacity 2.2s ease-in';
    canvas.style.opacity = '0';
    timer = window.setTimeout(() => {
      phase = 'dark';
      o.onComplete?.({ audio: null, speakers: new Speakers(), takeHouse: () => null });
    }, 2500);
  };
  if (o.skip) {
    phase = 'dark';
    setTimeout(() => o.onComplete?.({ audio: null, speakers: new Speakers(), takeHouse: () => null }), 0);
  } else {
    paint();
    reveal();
  }
  return {
    ready: Promise.resolve(),
    get phase() {
      return phase;
    },
    house: null,
    enter,
    replay: () => {
      clearTimeout(timer);
      control.show(0);
      reveal();
    },
    dispose: () => {
      clearTimeout(timer);
      control.dispose();
      root.remove();
    },
  };
}

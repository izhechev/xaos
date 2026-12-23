import './ui/enter-control.css';
import { Entrance } from './entrance.ts';
import type { EntranceOptions, Handoff, House, Phase } from './entrance.ts';
import { createFallback } from './fallback.ts';

export type { EntranceOptions, Handoff, House, Phase };

/** What the rest of the site gets to hold on to. */
export interface EntranceHandle {
  /** Resolves when the opening starts. */
  readonly ready: Promise<void>;
  readonly phase: Phase;
  /** What the next chapter can start preparing with. Null until it stands, and where there is no WebGL. */
  readonly house: House | null;
  /** Same as clicking the control. */
  enter(): void;
  /** Back to black, from the top. */
  replay(): void;
  /** Frees the GPU, the workers, the listeners and the DOM. */
  dispose(): void;
}

export const hasWebGL = (): boolean => {
  try {
    const gl = document.createElement('canvas').getContext('webgl2');
    return !!gl && !!(gl.getExtension('EXT_color_buffer_float') ?? gl.getExtension('EXT_color_buffer_half_float'));
  } catch {
    return false;
  }
};

/**
 * Mounts the XAOS entrance.
 *
 *   const entrance = createEntrance({
 *     container: document.getElementById('stage')!,
 *     onComplete: ({ audio, takeHouse }) => startNextChapter(takeHouse(), audio),
 *   });
 */
export function createEntrance(options: EntranceOptions): EntranceHandle {
  if (hasWebGL()) {
    try {
      return new Entrance(options);
    } catch (e) {
      console.error('XAOS: falling back to the still.', e);
    }
  }
  return createFallback(options);
}

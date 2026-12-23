import type { Object3D, WebGLRenderer } from 'three';
import type { LightBaker } from '../bake/lighting.ts';
import { compiled } from './gpu.ts';
import type { Draw } from './gpu.ts';
import type { Variant } from '../glsl/lit.ts';

/** Everything that happens in the dark, so that nothing has to happen in the light. */

export const breathe = (): Promise<void> => new Promise((r) => setTimeout(r, 0));

/** Bakes in slices of about ten milliseconds, so the page stays alive. False if abandoned. */
export async function solve(renderer: WebGLRenderer, baker: LightBaker, stale: () => boolean): Promise<boolean> {
  const gl = renderer.getContext() as WebGL2RenderingContext;
  const flying: { fence: WebGLSync | null; since: number }[] = [];
  let steps = 2;
  let last = 0;
  for (let done = false; !done || flying.length; ) {
    while (!done && flying.length < 2) {
      const since = performance.now();
      for (let i = 0; i < steps && !done; i++) done = baker.step();
      flying.push({ fence: gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0), since });
      gl.flush();
    }
    await breathe();
    if (stale()) return false;
    const { fence, since } = flying[0]!;
    if (fence && gl.clientWaitSync(fence, 0, 0) === gl.TIMEOUT_EXPIRED) continue;
    gl.deleteSync(fence);
    flying.shift();
    const now = performance.now();
    steps = Math.max(1, Math.min(16, Math.round((steps * 10) / Math.max(1, now - Math.max(since, last)))));
    last = now;
  }
  return true;
}

/**
 * Drivers leave the last part of compiling to the first draw, so every mesh is drawn
 * once with everything it will ever wear, one pixel of it, out of sight. False if abandoned.
 */
export async function rehearse(renderer: WebGLRenderer, draws: Draw[], stale: () => boolean, warm: (mesh: Object3D, variant: Variant) => void): Promise<boolean> {
  for (const { mesh, material, variant } of draws) {
    await compiled(renderer, material, stale);
    if (stale()) return false;
    const { material: worn, visible } = mesh;
    mesh.material = material;
    mesh.visible = true;
    warm(mesh, variant);
    mesh.material = worn;
    mesh.visible = visible;
    await breathe();
  }
  return !stale();
}

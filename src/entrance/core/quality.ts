import type { WebGLRenderer } from 'three';

export type Tier = 'high' | 'medium' | 'low';

export interface Quality {
  tier: Tier;
  /** Upper bounds for the internal image. */
  maxDpr: number;
  maxPixels: number;
  texture: number;
  floorMap: number;
  anisotropy: number;
  lightmapScale: number;
  bakePasses: number;
  volume: readonly [number, number, number];
  probe: number;
  /** Height field width, mesh cell and fragment cell of the sculpture. */
  texels: number;
  meshCell: number;
  shardCell: number;
  pieces: number;
  msaa: number;
  reflectionScale: number;
  fogScale: number;
  fogSteps: number;
  rushTaps: number;
  selfSteps: number;
  haze: boolean;
  subsamples: number;
  dust: number;
  debris: number;
}

const TIERS: Record<Tier, Quality> = {
  high: {
    tier: 'high',
    maxDpr: 2,
    maxPixels: 2560 * 1440,
    texture: 1024,
    floorMap: 2048,
    anisotropy: 8,
    lightmapScale: 1,
    bakePasses: 48,
    volume: [80, 20, 160],
    probe: 512,
    texels: 2048,
    meshCell: 0.02,
    shardCell: 0.028,
    pieces: 460,
    msaa: 4,
    reflectionScale: 0.5,
    fogScale: 0.33,
    fogSteps: 26,
    rushTaps: 18,
    selfSteps: 6,
    haze: true,
    subsamples: 4,
    dust: 1500,
    debris: 150,
  },
  medium: {
    tier: 'medium',
    maxDpr: 2,
    maxPixels: 1500 * 900,
    texture: 1024,
    floorMap: 2048,
    anisotropy: 4,
    lightmapScale: 0.5,
    bakePasses: 40,
    volume: [64, 16, 112],
    probe: 384,
    texels: 1536,
    meshCell: 0.026,
    shardCell: 0.034,
    pieces: 360,
    msaa: 4,
    reflectionScale: 0.4,
    fogScale: 0.27,
    fogSteps: 20,
    rushTaps: 11,
    selfSteps: 4,
    haze: true,
    subsamples: 2,
    dust: 900,
    debris: 100,
  },
  low: {
    tier: 'low',
    maxDpr: 1.6,
    maxPixels: 1100 * 620,
    texture: 512,
    floorMap: 1024,
    anisotropy: 2,
    lightmapScale: 0.5,
    bakePasses: 28,
    volume: [48, 12, 80],
    probe: 256,
    texels: 1280,
    meshCell: 0.034,
    shardCell: 0.042,
    pieces: 260,
    msaa: 2,
    reflectionScale: 0.35,
    fogScale: 0.22,
    fogSteps: 15,
    rushTaps: 8,
    selfSteps: 0,
    haze: false,
    subsamples: 1,
    dust: 520,
    debris: 64,
  },
};

export function pickQuality(renderer: WebGLRenderer, wanted: Tier | 'auto'): Quality {
  let tier: Tier = 'high';
  if (wanted !== 'auto') tier = wanted;
  else {
    const gl = renderer.getContext();
    const ext = gl.getExtension('WEBGL_debug_renderer_info');
    const gpu = String(ext ? gl.getParameter(ext.UNMASKED_RENDERER_WEBGL) : gl.getParameter(gl.RENDERER)).toLowerCase();
    const touch = matchMedia('(pointer: coarse)').matches;
    const small = Math.min(screen.width, screen.height) < 700;
    const cores = navigator.hardwareConcurrency || 4;
    const memory = (navigator as Navigator & { deviceMemory?: number }).deviceMemory ?? (touch ? 4 : 8);
    if (/swiftshader|llvmpipe|software|basic render/.test(gpu)) tier = 'low';
    else if (touch || small) tier = /apple gpu|adreno.*(7[3-9]\d|8\d\d)|xclipse|mali-g(71[05]|72\d)|immortalis/.test(gpu) || (cores >= 8 && memory >= 8) ? 'medium' : 'low';
    else if (/(hd|uhd) graphics|iris\(r\) plus|mali|adreno|vega (3|6|8)\b/.test(gpu) || cores <= 4) tier = 'medium';
  }
  const q = { ...TIERS[tier] };
  q.anisotropy = Math.min(q.anisotropy, renderer.capabilities.getMaxAnisotropy());
  // Some phones multisample 8-bit targets only.
  const gl = renderer.getContext() as WebGL2RenderingContext;
  const counts = gl.getInternalformatParameter(gl.RENDERBUFFER, gl.RGBA16F, gl.SAMPLES) as Int32Array | null;
  q.msaa = counts ? Math.max(0, ...[...counts].filter((n) => n <= q.msaa)) : 0;
  return q;
}

/**
 * Keeps the frame rate by giving up pixels, never effects. Drops fast when frames
 * run long, climbs back carefully after a calm stretch, and leaves the picture alone
 * where fewer pixels turn out not to help.
 */
export class Governor {
  scale = 1;
  private readonly min: number;
  private ceiling = 1;
  private sum = 0;
  private n = 0;
  private calm = 0;
  private raised = false;
  /** Frame time and scale before the last big drop, to see whether it was any use. */
  private before: { ms: number; scale: number } | null = null;
  private fixed = false;

  constructor(min: number) {
    this.min = min;
  }

  /**
   * Starts from a measured frame time instead of waiting for frames to run late.
   * 12 of the 16.7 ms, because the flight through the fragments costs a third more.
   */
  aim(ms: number): boolean {
    const s = Math.min(1, Math.max(this.min, Math.sqrt(12 / ms)));
    if (s > 0.96) return false;
    this.scale = s;
    return true;
  }

  /** Returns true when the resolution should change. */
  sample(ms: number): boolean {
    // Tab switches and garbage collection say nothing about the GPU.
    if (ms > 250 || this.fixed) return false;
    this.sum += ms;
    if (++this.n < 45) return false;
    const avg = this.sum / this.n;
    this.sum = 0;
    this.n = 0;
    const { before } = this;
    this.before = null;
    if (before && avg > before.ms * 0.9) {
      // Half the pixels and no faster: the system is holding frames back, as phones do to save power.
      this.scale = before.scale;
      this.fixed = true;
      return true;
    }
    if (avg > 19.5 && this.scale > this.min) {
      const from = this.scale;
      this.scale = Math.max(this.min, from * (avg > 30 ? 0.72 : 0.86));
      if (avg > 30 && this.scale < from * 0.8) this.before = { ms: avg, scale: from };
      // Went up a step too far: this is as good as it gets here.
      if (this.raised) this.ceiling = this.scale;
      this.raised = false;
      this.calm = 0;
      return true;
    }
    if (avg >= 17.4 || this.scale >= this.ceiling) {
      this.calm = 0;
      return false;
    }
    if (++this.calm < 8) return false;
    this.calm = 0;
    this.raised = true;
    this.scale = Math.min(this.ceiling, this.scale * 1.12);
    return true;
  }

  reset(): void {
    this.sum = 0;
    this.n = 0;
    this.before = null;
  }
}

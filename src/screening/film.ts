/**
 * The light of the "Pari" video: ten frames a second, each averaged down to 16 x 9
 * colours. Too coarse to see anything in it, exact enough to light a room with. While
 * the real video plays, this runs in step with it.
 *
 * The strip is a contact sheet, 32 frames to a row. Every other column and row is
 * mirrored, so that neighbours match at the seams and the compression has nothing to smear.
 */
export const STRIP = { columns: 32, w: 16, h: 9, rate: 10, frames: 1767 } as const;

const { columns, w: W, h: H } = STRIP;
const CELLS = W * H;

const LINEAR = Float32Array.from({ length: 256 }, (_, i) => {
  const x = i / 255;
  return x <= 0.04045 ? x / 12.92 : Math.pow((x + 0.055) / 1.055, 2.4);
});

export class Film {
  /** The frame in the gate. Linear RGBA, first row at the bottom, the way a texture wants it. */
  private readonly now = new Float32Array(CELLS * 4).fill(1);
  /** What the sheet shows: a little behind, because it takes its time. */
  readonly shown = new Float32Array(CELLS * 4).fill(1);
  /** Mean colour of the left, middle and right third of that. */
  readonly thirds: [number, number, number][] = [
    [0, 0, 0],
    [0, 0, 0],
    [0, 0, 0],
  ];

  private readonly pixels: Uint8ClampedArray | Uint8Array;

  /** pixels: the decoded strip, RGBA. */
  constructor(pixels: Uint8ClampedArray | Uint8Array) {
    this.pixels = pixels;
  }

  static async load(url: string): Promise<Film> {
    const img = new Image();
    img.src = url;
    await img.decode();
    const c = document.createElement('canvas');
    c.width = img.naturalWidth;
    c.height = img.naturalHeight;
    const g = c.getContext('2d', { willReadFrequently: true })!;
    g.drawImage(img, 0, 0);
    return new Film(g.getImageData(0, 0, c.width, c.height).data);
  }

  get seconds(): number {
    return STRIP.frames / STRIP.rate;
  }

  private frame(k: number, weight: number, add: boolean): void {
    const { pixels: p, now } = this;
    const row = Math.floor(k / columns);
    const col = k % columns;
    const stride = columns * W;
    for (let y = 0; y < H; y++) {
      const sy = row * H + (row & 1 ? H - 1 - y : y);
      for (let x = 0; x < W; x++) {
        const i = (sy * stride + col * W + (col & 1 ? W - 1 - x : x)) * 4;
        const o = ((H - 1 - y) * W + x) * 4;
        for (let c = 0; c < 3; c++) {
          const v = LINEAR[p[i + c]!]! * weight;
          now[o + c] = add ? now[o + c]! + v : v;
        }
      }
    }
  }

  /** Winds to t seconds, dt after the last time. */
  wind(t: number, dt: number, pace: Pace): void {
    const { frames, rate } = STRIP;
    // Every frame was taken a fiftieth of a second into its tenth.
    const f = Math.min(frames - 1, Math.max(0, t * rate - 0.2));
    const a = Math.floor(f);
    const k = f - a;
    this.frame(a, 1 - k, false);
    if (k > 0.001 && a + 1 < frames) this.frame(a + 1, k, true);
    const { now, shown } = this;
    const up = 1 - Math.exp(-dt / pace.up);
    const down = 1 - Math.exp(-dt / pace.down);
    for (let i = 0; i < shown.length; i += 4) {
      // Decided once per colour, not per channel, or it would change hue on the way.
      const brighter = now[i + 1]! + now[i]! * 0.3 > shown[i + 1]! + shown[i]! * 0.3;
      for (let c = 0; c < 3; c++) shown[i + c] = shown[i + c]! + (now[i + c]! - shown[i + c]!) * (brighter ? up : down);
    }
    this.thirds.forEach((v, i) => {
      v[0] = v[1] = v[2] = 0;
      // 16 columns do not divide by three: the shared ones count for both sides.
      for (let x = 0; x < W; x++) {
        const share = Math.max(0, Math.min(x + 1, ((i + 1) * W) / 3) - Math.max(x, (i * W) / 3));
        if (!share) continue;
        for (let y = 0; y < H; y++) {
          const o = (y * W + x) * 4;
          for (let c = 0; c < 3; c++) v[c as 0] = v[c as 0]! + (shown[o + c]! * share) / (H * (W / 3));
        }
      }
    });
  }
}

/** Seconds it takes to get most of the way, up and down. */
export interface Pace {
  up: number;
  down: number;
}

/**
 * How a room takes up light that jumps: quickly when it gets brighter, slowly when it
 * gets darker. It also keeps the cuts of the video from turning into a strobe.
 */
export const FOLLOW = { watch: { up: 0.08, down: 0.35 }, wait: { up: 0.2, down: 0.6 }, calm: { up: 2.5, down: 2.5 } } as const;

export const follow = (now: number, target: number, dt: number, f: Pace): number => now + (target - now) * (1 - Math.exp(-dt / (target > now ? f.up : f.down)));

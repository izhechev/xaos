/** Mouse position, or finger drag with inertia, as one smoothed offset in -1..1. */
export class Pointer {
  x = 0;
  y = 0;
  private tx = 0;
  private ty = 0;
  private touching = false;
  private lastX = 0;
  private lastY = 0;
  private readonly abort = new AbortController();

  constructor(target: HTMLElement) {
    const o = { signal: this.abort.signal, passive: true };
    addEventListener(
      'pointermove',
      (e) => {
        if (e.pointerType === 'touch') {
          if (!this.touching) return;
          // Dragging pushes the camera: the world follows the finger.
          this.tx = Math.max(-1.2, Math.min(1.2, this.tx - ((e.clientX - this.lastX) / innerWidth) * 2.4));
          this.ty = Math.max(-1, Math.min(1, this.ty + ((e.clientY - this.lastY) / innerHeight) * 1.8));
          this.lastX = e.clientX;
          this.lastY = e.clientY;
        } else {
          this.tx = (e.clientX / innerWidth) * 2 - 1;
          this.ty = 1 - (e.clientY / innerHeight) * 2;
        }
      },
      o,
    );
    target.addEventListener(
      'pointerdown',
      (e) => {
        if (e.pointerType !== 'touch') return;
        this.touching = true;
        this.lastX = e.clientX;
        this.lastY = e.clientY;
      },
      o,
    );
    for (const n of ['pointerup', 'pointercancel'] as const) addEventListener(n, () => (this.touching = false), o);
    document.documentElement.addEventListener(
      'pointerleave',
      () => {
        this.tx = 0;
        this.ty = 0;
      },
      o,
    );
  }

  update(dt: number, coarse: boolean): void {
    // A released finger lets the camera settle back slowly.
    if (coarse && !this.touching) {
      const k = Math.exp(-dt * 0.35);
      this.tx *= k;
      this.ty *= k;
    }
    const k = 1 - Math.exp(-dt * 1.9);
    this.x += (this.tx - this.x) * k;
    this.y += (this.ty - this.y) * k;
  }

  dispose(): void {
    this.abort.abort();
  }
}

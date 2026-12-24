import type { SoundBank } from './synth.ts';

/**
 * The one AudioContext of the visit, handed from chapter to chapter. Browsers open it
 * only inside a gesture, and the sounds may still be on their way by then: whoever wants
 * to play something waits here for both.
 */
export class Speakers {
  ctx: AudioContext | null = null;
  bank: SoundBank | null = null;
  private waiting: ((ctx: AudioContext, bank: SoundBank) => void)[] = [];

  load(bank: SoundBank): void {
    this.bank = bank;
    this.tell();
  }

  /** Call it inside a gesture. */
  wake(): void {
    if (!this.ctx) {
      try {
        this.ctx = new AudioContext({ latencyHint: 'interactive' });
      } catch {
        return;
      }
    }
    if (this.ctx.state === 'suspended') void this.ctx.resume();
    this.tell();
  }

  /** Once there is something to play and somewhere to play it. */
  ready(play: (ctx: AudioContext, bank: SoundBank) => void): void {
    this.waiting.push(play);
    this.tell();
  }

  /** Nobody is waiting any more. */
  forget(): void {
    this.waiting = [];
  }

  private tell(): void {
    const { ctx, bank } = this;
    if (!ctx || !bank) return;
    for (const play of this.waiting.splice(0)) {
      try {
        play(ctx, bank);
      } catch (e) {
        // A visit without sound is still a visit. The picture must not stop for it.
        console.error('XAOS: no sound.', e);
      }
    }
  }

  hush(hidden: boolean): void {
    void (hidden ? this.ctx?.suspend() : this.ctx?.resume());
  }

  close(): void {
    this.forget();
    void this.ctx?.close();
    this.ctx = null;
  }
}

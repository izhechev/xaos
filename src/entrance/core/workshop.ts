import { renderBank } from '../audio/synth.ts';
import type { SoundBank } from '../audio/synth.ts';
import { forge } from '../logo/forge.ts';
import type { ForgeInput, ForgeOutput } from '../logo/forge.ts';
import ForgeWorker from './worker.ts?worker&inline';

/** Runs the heavy, DOM-free work off the main thread, or on it where workers are not allowed. */
export class Workshop {
  private worker: Worker | null = null;
  private id = 0;
  private readonly waiting = new Map<number, { ok: (v: unknown) => void; fail: (e: unknown) => void }>();

  constructor() {
    try {
      this.worker = new ForgeWorker();
      this.worker.onmessage = (e: MessageEvent<{ id: number; result: unknown }>) => {
        this.waiting.get(e.data.id)?.ok(e.data.result);
        this.waiting.delete(e.data.id);
      };
      this.worker.onerror = (e) => {
        e.preventDefault();
        this.worker = null;
        this.waiting.forEach((w) => w.fail(e));
        this.waiting.clear();
      };
    } catch {
      this.worker = null;
    }
  }

  private async run<T>(job: Record<string, unknown>, local: () => T): Promise<T> {
    if (!this.worker) {
      // Let the page draw something first.
      await new Promise((r) => setTimeout(r, 0));
      return local();
    }
    const id = ++this.id;
    try {
      return await new Promise<T>((ok, fail) => {
        this.waiting.set(id, { ok: ok as (v: unknown) => void, fail });
        this.worker!.postMessage({ ...job, id });
      });
    } catch {
      return local();
    }
  }

  forge(input: ForgeInput): Promise<ForgeOutput> {
    return this.run({ kind: 'forge', input }, () => forge(input));
  }

  sound(): Promise<SoundBank> {
    return this.run({ kind: 'sound' }, renderBank);
  }

  dispose(): void {
    this.worker?.terminate();
    this.worker = null;
  }
}

import { RATE } from './synth.ts';
import type { SoundBank, Stereo } from './synth.ts';

export interface PlayOptions {
  gain?: number;
  pan?: number;
  rate?: number;
  wet?: number;
  loop?: boolean;
  offset?: number;
}

/** Straight lines between the samples: plenty for the tail of a reverb. */
export function resample(a: Float32Array, from: number, to: number): Float32Array<ArrayBuffer> {
  if (from === to) return a as Float32Array<ArrayBuffer>;
  const out = new Float32Array(Math.floor((a.length * to) / from));
  for (let i = 0; i < out.length; i++) {
    const at = (i * from) / to;
    const j = Math.floor(at);
    out[i] = a[j]! + ((a[j + 1] ?? a[j]!) - a[j]!) * (at - j);
  }
  return out;
}

/**
 * The room every chapter sounds in: one master with a limiter, one reverb. Works on a
 * live or an offline context, so a recording uses exactly the sound a visitor hears.
 */
export class Mixer {
  protected readonly master: GainNode;
  protected readonly wet: GainNode;
  private readonly buffers = new Map<Float32Array, AudioBuffer>();
  private readonly limiter: DynamicsCompressorNode;

  constructor(readonly ctx: BaseAudioContext, protected readonly bank: SoundBank, out: AudioNode = ctx.destination, level = 0.9) {
    const limiter = (this.limiter = ctx.createDynamicsCompressor());
    limiter.threshold.value = -7;
    limiter.knee.value = 5;
    limiter.ratio.value = 14;
    limiter.attack.value = 0.002;
    limiter.release.value = 0.16;
    this.master = ctx.createGain();
    this.master.gain.value = level;
    this.master.connect(limiter).connect(out);
    const verb = ctx.createConvolver();
    verb.normalize = true;
    // A convolver takes only the context's own rate, which on a phone is often 48 kHz. Other buffers are resampled for us.
    const [left, right] = bank.impulse.map((c) => resample(c, RATE, ctx.sampleRate));
    const room = ctx.createBuffer(2, left!.length, ctx.sampleRate);
    room.copyToChannel(left!, 0);
    room.copyToChannel(right!, 1);
    verb.buffer = room;
    this.wet = ctx.createGain();
    this.wet.gain.value = 1;
    this.wet.connect(verb).connect(this.master);
  }

  protected mono(a: Float32Array): AudioBuffer {
    let b = this.buffers.get(a);
    if (!b) {
      b = this.ctx.createBuffer(1, a.length, RATE);
      b.copyToChannel(a as Float32Array<ArrayBuffer>, 0);
      this.buffers.set(a, b);
    }
    return b;
  }

  protected stereo(a: Stereo): AudioBuffer {
    let b = this.buffers.get(a[0]);
    if (!b) {
      b = this.ctx.createBuffer(2, a[0].length, RATE);
      b.copyToChannel(a[0] as Float32Array<ArrayBuffer>, 0);
      b.copyToChannel(a[1] as Float32Array<ArrayBuffer>, 1);
      this.buffers.set(a[0], b);
    }
    return b;
  }

  protected play(sound: Float32Array | Stereo, when: number, bus: AudioNode, o: PlayOptions = {}): AudioBufferSourceNode {
    const { ctx } = this;
    const s = ctx.createBufferSource();
    s.buffer = Array.isArray(sound) ? this.stereo(sound) : this.mono(sound);
    s.loop = o.loop ?? false;
    s.playbackRate.value = o.rate ?? 1;
    const g = ctx.createGain();
    g.gain.value = o.gain ?? 1;
    let tail: AudioNode = s.connect(g);
    if (o.pan !== undefined) {
      const p = ctx.createStereoPanner();
      p.pan.value = o.pan;
      tail = g.connect(p);
    }
    tail.connect(bus);
    if (o.wet) {
      const w = ctx.createGain();
      w.gain.value = o.wet;
      tail.connect(w).connect(this.wet);
    }
    s.start(when, o.offset ?? 0);
    return s;
  }

  /** Fades everything out, e.g. before the next chapter takes over. */
  release(when: number, seconds: number): void {
    const g = this.master.gain;
    g.cancelScheduledValues(when);
    g.setValueAtTime(g.value, when);
    g.linearRampToValueAtTime(0, when + seconds);
  }

  /** Gone for good: a reverb costs something even when nothing goes into it. */
  unplug(): void {
    this.limiter.disconnect();
  }
}

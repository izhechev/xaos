import { mulberry32, range } from '../core/random.ts';
import type { AmbientEvent } from '../director/events.ts';
import { EXIT } from '../director/timeline.ts';
import { RATE } from './synth.ts';
import type { SoundBank, Stereo } from './synth.ts';

export interface AudioFrame {
  /** Level of the failing tube, 0..1. */
  light: number;
  strike: number;
  hover: number;
}

interface PlayOptions {
  gain?: number;
  pan?: number;
  rate?: number;
  wet?: number;
  loop?: boolean;
  offset?: number;
}

/**
 * The mix. Works on a live or an offline context, so the recorded preview uses
 * exactly the sound a visitor hears.
 */
export class EntranceAudio {
  private readonly master: GainNode;
  private readonly ambience: GainNode;
  private readonly wet: GainNode;
  private readonly humNear: GainNode;
  private readonly humFar: GainNode;
  private readonly strain: BiquadFilterNode;
  private readonly rnd = mulberry32(Math.floor(Math.random() * 1e9));
  private readonly buffers = new Map<Float32Array, AudioBuffer>();
  private lastLight = 0;
  private lastTick = -1;
  private left = false;
  private loops: AudioBufferSourceNode[] = [];

  constructor(readonly ctx: BaseAudioContext, private readonly bank: SoundBank, out: AudioNode = ctx.destination) {
    const limiter = ctx.createDynamicsCompressor();
    limiter.threshold.value = -7;
    limiter.knee.value = 5;
    limiter.ratio.value = 14;
    limiter.attack.value = 0.002;
    limiter.release.value = 0.16;
    this.master = ctx.createGain();
    this.master.gain.value = 0.9;
    this.master.connect(limiter).connect(out);
    const verb = ctx.createConvolver();
    verb.normalize = true;
    verb.buffer = this.stereo(bank.impulse);
    this.wet = ctx.createGain();
    this.wet.gain.value = 1;
    this.wet.connect(verb).connect(this.master);
    this.ambience = ctx.createGain();
    this.ambience.gain.value = 0;
    this.strain = ctx.createBiquadFilter();
    this.strain.type = 'lowshelf';
    this.strain.frequency.value = 130;
    this.ambience.connect(this.strain).connect(this.master);
    this.humNear = ctx.createGain();
    this.humFar = ctx.createGain();
    this.humNear.gain.value = this.humFar.gain.value = 0;
  }

  private mono(a: Float32Array): AudioBuffer {
    let b = this.buffers.get(a);
    if (!b) {
      b = this.ctx.createBuffer(1, a.length, RATE);
      b.copyToChannel(a as Float32Array<ArrayBuffer>, 0);
      this.buffers.set(a, b);
    }
    return b;
  }

  private stereo(a: Stereo): AudioBuffer {
    let b = this.buffers.get(a[0]);
    if (!b) {
      b = this.ctx.createBuffer(2, a[0].length, RATE);
      b.copyToChannel(a[0] as Float32Array<ArrayBuffer>, 0);
      b.copyToChannel(a[1] as Float32Array<ArrayBuffer>, 1);
      this.buffers.set(a[0], b);
    }
    return b;
  }

  private play(sound: Float32Array | Stereo, when: number, bus: AudioNode, o: PlayOptions = {}): AudioBufferSourceNode {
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

  /** Fades the room up. */
  start(when: number, fade = 3): void {
    const g = this.ambience.gain;
    g.setValueAtTime(0, when);
    g.linearRampToValueAtTime(1, when + fade);
    const near = this.ctx.createStereoPanner();
    near.pan.value = -0.35;
    this.humNear.connect(near).connect(this.ambience);
    this.humFar.connect(this.wet);
    this.run(when);
  }

  /** The bed. Loop lengths share no common period, so it never lines up with itself. */
  private run(when: number): void {
    const { bank } = this;
    this.loops = [
      this.play(bank.drone, when, this.ambience, { gain: 0.4, loop: true, offset: this.rnd() * 9 }),
      this.play(bank.air, when, this.ambience, { gain: 0.21, loop: true, wet: 0.1, offset: this.rnd() * 9 }),
      this.play(bank.buzz[0]!, when, this.humNear, { loop: true }),
      this.play(bank.buzz[1]!, when, this.humFar, { loop: true, rate: 0.997 }),
    ];
  }

  /** Called every frame: electricity follows the light. */
  frame(f: AudioFrame, now: number): void {
    if (this.left) return;
    const e = 0.02;
    const rough = 1 + (1 - f.strike) * 1.6;
    this.humNear.gain.setTargetAtTime(0.075 * f.light * rough * (1 + 1.2 * f.hover), now, e);
    this.humFar.gain.setTargetAtTime(0.05 + 0.03 * f.hover, now, 0.2);
    this.strain.gain.setTargetAtTime(5 * f.hover, now, 0.35);
    // Any jump in the light is a contact opening or closing. Let it be heard.
    const jump = f.light - this.lastLight;
    if (Math.abs(jump) > 0.14 && now - this.lastTick > 0.07) {
      this.tick(now, Math.min(1, Math.abs(jump) * 1.4));
      this.lastTick = now;
    }
    this.lastLight = f.light;
  }

  tick(when: number, force: number): void {
    const t = this.bank.ticks[Math.floor(this.rnd() * this.bank.ticks.length)]!;
    this.play(t, when, this.ambience, { gain: 0.11 * force, pan: -0.35, rate: range(this.rnd, 0.9, 1.12), wet: 0.16 * force });
  }

  event(e: AmbientEvent, when: number): void {
    if (this.left) return;
    const { bank, ambience: bus, rnd } = this;
    const pick = (a: Float32Array[]): Float32Array => a[Math.floor(e.seed * a.length) % a.length]!;
    switch (e.kind) {
      case 'creak':
        this.play(pick(bank.creaks), when, bus, { gain: 0.055 + 0.075 * e.force, pan: range(rnd, -0.8, 0.8), rate: range(rnd, 0.62, 1.05), wet: 0.42 });
        break;
      case 'drip':
        this.play(bank.drips[0]!, when, bus, { gain: 0.13, pan: 0.05, rate: range(rnd, 0.85, 1.1), wet: 0.36 });
        break;
      case 'waterdrop':
        this.play(bank.drips[1 + Math.floor(e.seed * 3)]!, when, bus, { gain: 0.035 + 0.045 * e.force, pan: range(rnd, -0.9, 0.9), rate: range(rnd, 0.8, 1.3), wet: 0.3 });
        break;
      case 'dustfall':
        this.play(bank.rumble, when, bus, { gain: 0.32 + 0.2 * e.force, rate: range(rnd, 0.85, 1.05), wet: 0.12 });
        break;
      case 'passing':
        this.play(bank.passing, when, bus, { gain: 0.10 + 0.08 * e.force, rate: range(rnd, 0.85, 1.05), wet: 0.14 });
        break;
      case 'arc':
        this.play(bank.arc, when, bus, { gain: 0.13 + 0.1 * e.force, pan: -0.2, wet: 0.22 });
        break;
      case 'keydip':
        this.tick(when, 0.6);
        break;
      default:
        break;
    }
  }

  /** The exit, scheduled in one go so it stays locked to the picture. */
  leave(when: number, calm: boolean): void {
    if (this.left) return;
    this.left = true;
    const { bank, master } = this;
    const g = this.ambience.gain;
    g.cancelScheduledValues(when);
    g.setValueAtTime(Math.max(g.value, 1e-4), when);
    this.humFar.gain.cancelScheduledValues(when);
    this.humFar.gain.setTargetAtTime(0, when, 0.03);
    // Faded out long before that. Nothing keeps running into the next chapter.
    for (const s of this.loops.splice(0)) s.stop(when + 3);
    if (calm) {
      g.linearRampToValueAtTime(0, when + 2.4);
      this.play(bank.creaks[2]!, when + 0.2, master, { gain: 0.08, rate: 0.7, wet: 0.5 });
      return;
    }
    // Silence first. The hit needs somewhere to land.
    g.linearRampToValueAtTime(0.0001, when + 0.035);
    this.play(bank.impact, when + EXIT.impact, master, { gain: 0.95, wet: 0.2 });
    this.play(bank.inhale, when + EXIT.impact, master, { gain: 0.24, wet: 0.1 });
    this.play(bank.shatter, when + EXIT.fracture, master, { gain: 0.85, wet: 0.5 });
    this.play(bank.impact, when + EXIT.fracture, master, { gain: 0.42, rate: 1.32, wet: 0.24 });
    this.play(bank.rush, when + EXIT.rush, master, { gain: 0.42, wet: 0.16 });
    // What is left after the picture has gone.
    this.play(bank.creaks[2]!, when + 2.7, master, { gain: 0.02, rate: 0.42, wet: 0.5 });
  }

  /** Fades everything out, e.g. before the next chapter takes over. */
  release(when: number, seconds: number): void {
    const g = this.master.gain;
    g.cancelScheduledValues(when);
    g.setValueAtTime(g.value, when);
    g.linearRampToValueAtTime(0, when + seconds);
  }

  /** Back to the start of the scene. */
  reset(when: number): void {
    this.left = false;
    this.lastLight = 0;
    const g = this.ambience.gain;
    g.cancelScheduledValues(when);
    g.setValueAtTime(0, when);
    g.linearRampToValueAtTime(1, when + 3);
    const m = this.master.gain;
    m.cancelScheduledValues(when);
    m.setValueAtTime(0.9, when);
    if (!this.loops.length) this.run(when);
  }
}

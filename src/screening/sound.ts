import { Mixer } from '../garage/audio/mixer.ts';
import type { SoundBank } from '../garage/audio/synth.ts';
import { mulberry32, range } from '../garage/core/random.ts';
import { BEAT, MOTOR } from './timeline.ts';

/**
 * The projector stands behind us, so it is dull, and mostly heard from the walls. It
 * runs whenever the film does and is gone the moment the video has a sound of its own.
 */
export class ScreeningAudio extends Mixer {
  private readonly room: GainNode;
  private readonly motor: GainNode;
  private readonly behind: BiquadFilterNode;
  private readonly torch: GainNode;
  private readonly rnd = mulberry32(Math.floor(Math.random() * 1e9));
  private claw: AudioBufferSourceNode | null = null;
  private running = false;
  private hover = 0;
  private lit: boolean[] = [];
  private veiled = false;

  constructor(ctx: BaseAudioContext, bank: SoundBank, out: AudioNode = ctx.destination) {
    super(ctx, bank, out);
    this.room = ctx.createGain();
    this.room.gain.value = 0;
    this.room.connect(this.master);
    this.behind = ctx.createBiquadFilter();
    this.behind.type = 'lowpass';
    this.behind.frequency.value = 3400;
    this.behind.Q.value = 0.4;
    this.motor = ctx.createGain();
    this.motor.gain.value = 0;
    this.motor.connect(this.behind);
    this.behind.connect(this.master);
    const walls = ctx.createGain();
    walls.gain.value = 0.55;
    this.behind.connect(walls).connect(this.wet);
    this.torch = ctx.createGain();
    this.torch.gain.value = 0;
    this.torch.connect(this.master);
  }

  /** The bed under everything: the same air as at the door, further down. */
  settle(when: number): void {
    const { bank, room } = this;
    room.gain.setValueAtTime(0, when);
    room.gain.linearRampToValueAtTime(1, when + 4);
    this.play(bank.drone, when, room, { gain: 0.21, loop: true, rate: 0.89, offset: this.rnd() * 9 });
    this.play(bank.air, when, room, { gain: 0.12, loop: true, wet: 0.1, offset: this.rnd() * 9 });
    this.play(bank.buzz[1]!, when, this.torch, { loop: true, rate: 1.006 });
  }

  /** Somebody throws the switch and the motor drags the film up to speed. */
  start(when: number): void {
    if (this.running) return;
    this.running = true;
    this.play(this.bank.knife, when, this.master, { gain: 0.3, wet: 0.5 });
    this.spin(when + 0.09, MOTOR.run, 0.12);
  }

  private spin(when: number, seconds: number, from: number): void {
    const s = (this.claw = this.play(this.bank.projector, when, this.motor, { loop: true }));
    s.playbackRate.cancelScheduledValues(when);
    s.playbackRate.setValueAtTime(from, when);
    s.playbackRate.exponentialRampToValueAtTime(1, when + seconds);
    const g = this.motor.gain;
    g.cancelScheduledValues(when);
    g.setValueAtTime(0.02, when);
    g.linearRampToValueAtTime(0.17, when + seconds * 0.8);
  }

  /** The lamp: catches, lets go, holds. Then the film slips until it finds its place. */
  strike(when: number, calm: boolean): void {
    const { bank } = this;
    if (calm) return;
    this.play(bank.arc, when, this.master, { gain: 0.17, wet: 0.35 });
    this.play(bank.arc, when + BEAT.holds, this.master, { gain: 0.26, rate: 0.82, wet: 0.45 });
    this.play(bank.ticks[1]!, when + BEAT.holds + 0.02, this.master, { gain: 0.16, rate: 0.7, wet: 0.4 });
    const r = this.claw?.playbackRate;
    if (!r) return;
    // The claw misses its holes: a rattle that slows down as it catches them again.
    const at = when + BEAT.film;
    for (let k = 0; k < 7; k++) {
      const t = at + ((BEAT.settled - BEAT.film) * Math.pow(k / 7, 1.4));
      this.play(bank.ticks[k % 4]!, t, this.motor, { gain: 0.8 - k * 0.08, rate: range(this.rnd, 0.5, 0.8) });
      r.setValueAtTime(range(this.rnd, 1.02, 1.12) - k * 0.012, t);
    }
    r.setValueAtTime(1, when + BEAT.settled);
  }

  /** Attention on the picture: the motor pulls a little harder. */
  lean(when: number, amount: number): void {
    if (Math.abs(amount - this.hover) < 0.01) return;
    this.hover = amount;
    if (this.veiled) return;
    this.claw?.playbackRate.setTargetAtTime(1 + 0.045 * amount, when, 0.18);
    this.behind.frequency.setTargetAtTime(3400 + 2600 * amount, when, 0.2);
  }

  /** A torch clicks on over one of the names. */
  point(when: number, bays: readonly boolean[]): void {
    bays.forEach((on, i) => {
      if (on === (this.lit[i] ?? false)) return;
      this.lit[i] = on;
      this.play(this.bank.ticks[i % this.bank.ticks.length]!, when, this.master, { gain: on ? 0.15 : 0.05, pan: (i - (bays.length - 1) / 2) * 0.4, rate: on ? 1.15 : 0.95, wet: on ? 0.2 : 0.06 });
    });
    this.torch.gain.setTargetAtTime(bays.some(Boolean) ? 0.022 : 0, when, 0.05);
  }

  /** Through the cloth. Behind it the projector is somewhere else, and duller. */
  pass(when: number, behind: boolean, calm: boolean): void {
    this.veiled = behind;
    this.behind.frequency.setTargetAtTime(behind ? 620 : 3400, when, 0.12);
    this.motor.gain.setTargetAtTime(this.running ? (behind ? 0.12 : 0.17) : 0, when, 0.2);
    if (calm) return;
    // Heavy cotton over the ears.
    this.play(this.bank.inhale, when, this.master, { gain: 0.05, rate: 2.6, wet: 0.2, offset: 0.4 });
    this.play(this.bank.ticks[2]!, when, this.master, { gain: 0.05, rate: 0.4, wet: 0.5 });
  }

  /** The switch of the torch in the visitor's hand. */
  torchSwitch(when: number, on: boolean): void {
    this.play(this.bank.ticks[on ? 1 : 3]!, when, this.master, { gain: on ? 0.2 : 0.09, pan: 0.25, rate: on ? 1.45 : 1.2, wet: 0.35 });
  }

  /** The light finds another line of the list. */
  row(when: number, i: number, of: number): void {
    this.play(this.bank.ticks[i % this.bank.ticks.length]!, when, this.master, { gain: 0.055, pan: -0.25, rate: 1.5 - (0.5 * i) / of, wet: 0.3 });
  }

  drop(when: number, x: number, force: number): void {
    this.play(this.bank.drips[1 + Math.floor(this.rnd() * 3)]!, when, this.room, { gain: 0.04 + 0.05 * force, pan: Math.max(-0.9, Math.min(0.9, x / 3)), rate: range(this.rnd, 0.8, 1.25), wet: 0.3 });
  }

  /** The video has a sound of its own: everything here holds its breath. */
  hush(when: number, seconds = 0.9): void {
    this.running = false;
    for (const g of [this.motor.gain, this.room.gain, this.torch.gain]) {
      g.cancelScheduledValues(when);
      g.setValueAtTime(g.value, when);
      g.linearRampToValueAtTime(0, when + seconds);
    }
    this.claw?.stop(when + seconds + 0.1);
    this.claw = null;
  }

  /** And back, without the switch: the motor had only been idling. */
  resume(when: number): void {
    if (this.running) return;
    this.running = true;
    this.room.gain.cancelScheduledValues(when);
    this.room.gain.setValueAtTime(this.room.gain.value, when);
    this.room.gain.linearRampToValueAtTime(1, when + 3);
    this.spin(when + 0.1, 0.9, 0.35);
  }
}

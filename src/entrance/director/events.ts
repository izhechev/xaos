import type { Rng } from '../../garage/core/random.ts';
import { range } from '../../garage/core/random.ts';

/**
 * Small things that happen in the garage when nobody asked. Each kind has its own
 * rough interval and its own cooldown; order and timing are drawn fresh every visit.
 */
export type EventKind = 'falter' | 'outage' | 'drip' | 'waterdrop' | 'dustfall' | 'passing' | 'arc' | 'keydip' | 'gust' | 'creak';

export interface AmbientEvent {
  kind: EventKind;
  /** 0..1, how strong this one is. */
  force: number;
  seed: number;
}

interface Schedule {
  kind: EventKind;
  every: [number, number];
  first: [number, number];
  /** Skipped when reduced motion is on: it flashes or shakes. */
  harsh?: boolean;
}

const SCHEDULE: readonly Schedule[] = [
  { kind: 'falter', every: [5, 17], first: [2, 6], harsh: true },
  { kind: 'outage', every: [38, 95], first: [22, 50], harsh: true },
  { kind: 'drip', every: [9, 26], first: [3, 9] },
  { kind: 'waterdrop', every: [3.5, 13], first: [1, 5] },
  { kind: 'dustfall', every: [28, 75], first: [11, 30] },
  { kind: 'passing', every: [34, 90], first: [16, 40] },
  { kind: 'arc', every: [30, 85], first: [13, 36], harsh: true },
  { kind: 'keydip', every: [14, 40], first: [7, 20], harsh: true },
  { kind: 'gust', every: [16, 44], first: [5, 18] },
  { kind: 'creak', every: [11, 34], first: [4, 14] },
];

export class EventClock {
  private next: number[] = [];

  constructor(private readonly rnd: Rng, private readonly calm: boolean) {
    this.reset(0);
  }

  reset(now: number): void {
    this.next = SCHEDULE.map((s) => now + range(this.rnd, s.first[0], s.first[1]));
  }

  poll(now: number, emit: (e: AmbientEvent) => void): void {
    SCHEDULE.forEach((s, i) => {
      if (now < this.next[i]!) return;
      this.next[i] = now + range(this.rnd, s.every[0], s.every[1]);
      if (this.calm && s.harsh) return;
      emit({ kind: s.kind, force: this.rnd(), seed: this.rnd() });
    });
  }
}

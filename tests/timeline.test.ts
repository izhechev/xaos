import assert from 'node:assert/strict';
import { test } from 'node:test';
import { exitState, LEAVING, OPENING, openingControl, openingDolly, openingLight, openingSweep } from '../src/entrance/director/timeline.ts';

const STEP = 1 / 120;

/** Relative brightness of the frame, near enough to count flashes with. */
const brightness = (t: number, calm: boolean): number => {
  const l = openingLight(t, calm).level;
  const s = openingSweep(t);
  return Math.min(1, 0.3 * l[0] + 0.3 * l[1] + 0.05 * l[2] + 0.35 * l[3] + 0.5 * s.intensity);
};

/** WCAG 2.3.1: a flash is a rise and a fall of 10 % or more. Returns the times of the rises that count. */
function flashes(f: (t: number) => number, from: number, to: number): number[] {
  const out: number[] = [];
  let low = f(from);
  let high = low;
  let rising = false;
  for (let t = from; t <= to; t += STEP) {
    const v = f(t);
    if (rising) {
      if (v > high) high = v;
      else if (high - v >= 0.1) {
        rising = false;
        low = v;
      }
    } else if (v < low) low = v;
    else if (v - low >= 0.1) {
      rising = true;
      high = v;
      out.push(t);
    }
  }
  return out;
}

test('the opening never flashes more than three times in any second', () => {
  const f = flashes((t) => brightness(t, false), 0, OPENING + 1);
  assert.ok(f.length >= 3, 'the tube should visibly struggle');
  for (let i = 3; i < f.length; i++) assert.ok(f[i]! - f[i - 3]! > 1, `four flashes within a second at ${f[i]!.toFixed(2)} s`);
});

test('reduced motion has no flashes at all', () => {
  const f = flashes((t) => brightness(t, true) - 0.5 * openingSweep(t).intensity, 0, OPENING + 1);
  assert.ok(f.length <= 1, 'one slow dawn');
});

test('the first second is dark and the control waits for the composition', () => {
  assert.ok(brightness(0.9, false) < 0.02);
  assert.equal(openingControl(4.9), 0);
  assert.equal(openingControl(OPENING), 1);
  assert.equal(openingDolly(0), 0);
  assert.equal(openingDolly(OPENING), 1);
});

test('the exit freezes, breaks, flies and ends in black', () => {
  assert.equal(exitState(0.1, false).time, 0);
  assert.equal(exitState(0.1, false).broken, false);
  assert.equal(exitState(LEAVING, false).fade, 0);
  assert.equal(exitState(LEAVING, true).fade, 0);
  assert.equal(exitState(LEAVING, true).travel, 0, 'no flight with reduced motion');
  let burst = 0;
  let travel = 0;
  for (let t = 0; t <= LEAVING; t += STEP) {
    const x = exitState(t, false);
    assert.ok(x.burst >= burst && x.travel >= travel, 'nothing runs backwards');
    burst = x.burst;
    travel = x.travel;
  }
  assert.equal(travel, 1);
});

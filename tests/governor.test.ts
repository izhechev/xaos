import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Governor } from '../src/entrance/core/quality.ts';

/** Plays n seconds on a machine whose frames take frameTime(scale) milliseconds. */
function play(g: Governor, seconds: number, frameTime: (scale: number) => number): number[] {
  const scales = [g.scale];
  for (let t = 0; t < seconds * 1000; ) {
    const ms = frameTime(g.scale);
    t += ms;
    if (g.sample(ms)) scales.push(g.scale);
  }
  return scales;
}
const vsync = (hz: number) => (ms: number): number => Math.ceil(ms / (1000 / hz) - 1e-6) * (1000 / hz);
const at60 = vsync(60);

test('a fast GPU keeps every pixel', () => {
  assert.deepEqual(play(new Governor(0.5), 60, () => at60(8)), [1]);
});

test('a slow GPU starts at a resolution it can hold and stays there', () => {
  const g = new Governor(0.5);
  g.aim(40);
  assert.ok(Math.abs(g.scale - Math.sqrt(14 / 40)) < 1e-9);
  const scales = play(g, 60, (s) => at60(40 * s * s));
  assert.ok(at60(40 * g.scale * g.scale) < 17, 'holds 60 in the end');
  assert.ok(scales.length <= 4, `does not keep changing its mind: ${scales.map((s) => s.toFixed(2)).join(' ')}`);
});

test('without a measurement it still settles within a few seconds', () => {
  const g = new Governor(0.5);
  play(g, 6, (s) => at60(45 * s * s));
  assert.ok(at60(45 * g.scale * g.scale) < 17);
});

test('a pessimistic start is corrected', () => {
  const g = new Governor(0.5);
  g.aim(30);
  play(g, 60, () => at60(9));
  assert.equal(g.scale, 1);
});

test('a phone saving power at 30 fps keeps its resolution', () => {
  const g = new Governor(0.6);
  play(g, 30, () => 1000 / 30);
  assert.equal(g.scale, 1);
});

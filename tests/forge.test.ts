import assert from 'node:assert/strict';
import { test } from 'node:test';
import { forge } from '../src/entrance/logo/forge.ts';
import { LOCKUP_LINE, LOCKUP_STACK } from '../src/entrance/logo/lettering.ts';

for (const [name, lockup] of [['line', LOCKUP_LINE], ['crest', LOCKUP_STACK]] as const) {
  const f = forge({ lockup, centre: [0, 2], texels: 1024, meshCell: 0.034, shardCell: 0.04, pieces: 240 });
  const p = f.solidPosition;

  test(`${name}: the sculpture is one closed surface`, () => {
    const key = (i: number): string => `${p[i * 4]!.toFixed(5)},${p[i * 4 + 1]!.toFixed(5)},${p[i * 4 + 2]!.toFixed(5)}`;
    const edges = new Map<string, number>();
    for (let t = 0; t < f.solidIndex.length; t += 3) {
      for (let e = 0; e < 3; e++) {
        const a = key(f.solidIndex[t + e]!);
        const b = key(f.solidIndex[t + ((e + 1) % 3)]!);
        if (a === b) continue;
        const k = a < b ? `${a}|${b}` : `${b}|${a}`;
        edges.set(k, (edges.get(k) ?? 0) + (a < b ? 1 : -1));
      }
    }
    const open = [...edges.values()].filter((v) => v !== 0).length;
    assert.ok(open / edges.size < 0.002, `${open} of ${edges.size} edges are open`);
  });

  test(`${name}: the fragments add up to the whole`, () => {
    let whole = 0;
    for (let t = 0; t < f.solidIndex.length; t += 3) {
      const [a, b, c] = [f.solidIndex[t]! * 4, f.solidIndex[t + 1]! * 4, f.solidIndex[t + 2]! * 4];
      whole += tetra(p, a, b, c);
    }
    const s = f.shards.position;
    let parts = 0;
    for (let t = 0; t < s.length; t += 9) parts += tetra(s, t, t + 3, t + 6);
    assert.ok(whole > 0.3, `volume ${whole.toFixed(3)} m3`);
    assert.ok(Math.abs(parts / whole - 1) < 0.02, `fragments hold ${((parts / whole) * 100).toFixed(1)} % of the metal`);
  });

  test(`${name}: every number is finite and some tips can drip`, () => {
    for (const a of [f.height, f.sdf, f.mass, p, f.shards.position, f.shards.piece]) assert.ok(a.every(Number.isFinite));
    assert.ok(f.tips.length > 0);
  });
}

function tetra(p: Float32Array, a: number, b: number, c: number): number {
  const [ax, ay, az, bx, by, bz, cx, cy, cz] = [p[a]!, p[a + 1]!, p[a + 2]!, p[b]!, p[b + 1]!, p[b + 2]!, p[c]!, p[c + 1]!, p[c + 2]!];
  return (ax * (by * cz - bz * cy) - ay * (bx * cz - bz * cx) + az * (bx * cy - by * cx)) / 6;
}

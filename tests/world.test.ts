import assert from 'node:assert/strict';
import { test } from 'node:test';
import { renderBank } from '../src/entrance/audio/synth.ts';
import { GLYPHS, setLine } from '../src/entrance/ui/glyphs.ts';
import { ATLAS, buildCharts, chartUv } from '../src/entrance/world/layout.ts';

test('lightmap charts fill the atlas without touching each other', () => {
  const used = new Uint8Array(ATLAS.w * ATLAS.h);
  for (const c of buildCharts()) {
    const [x, y, w, h] = c.rect;
    assert.ok(x >= 0 && y >= 0 && x + w <= ATLAS.w && y + h <= ATLAS.h);
    for (let j = y; j < y + h; j++) {
      for (let i = x; i < x + w; i++) {
        assert.equal(used[j * ATLAS.w + i], 0, `overlap at ${i},${j}`);
        used[j * ATLAS.w + i] = 1;
      }
    }
    for (const lm of [1, 0.5]) {
      const [u, v] = chartUv(c, 1, 1, lm);
      assert.ok(u * ATLAS.w < x + w && v * ATLAS.h < y + h);
    }
  }
});

test('the alphabet covers everything that is written', () => {
  for (const s of ['ENTER XAOS', '[', ']', 'СКРИВАЛИЩЕ', 'ИЗХОД →', 'НЕ ПАРКИРАЙ', 'БЛ. 47 ВХ. Б', 'ХАОС', 'НЯМА ИЗХОД', 'НИКОЙ НЕ СПИ', '-2']) assert.ok(setLine(s).width > 0);
  assert.ok(Object.values(GLYPHS).every((g) => g.w > 0));
});

test('every sound is finite and inside full scale', () => {
  for (const v of Object.values(renderBank()) as (Float32Array | Float32Array[])[]) {
    for (const a of Array.isArray(v) ? v : [v]) {
      assert.ok(a.length > 1000);
      assert.ok(a.every((x) => Number.isFinite(x) && Math.abs(x) <= 1));
    }
  }
});

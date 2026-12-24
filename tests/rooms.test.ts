import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { BACK, composeWall, onWall } from '../src/album/page.ts';
import { CREDIT, spoken, TRACKS, trackUrl } from '../src/album/tracks.ts';
import { setLine } from '../src/garage/ui/glyphs.ts';
import { G, SCREEN } from '../src/garage/world/layout.ts';
import { FOLLOW, follow } from '../src/screening/film.ts';
import { LINKS, watchUrl } from '../src/screening/links.ts';
import { Passage, towards } from '../src/screening/passage.ts';
import { composeShot, floorAt } from '../src/screening/shot.ts';
import { BEAT, strike } from '../src/screening/timeline.ts';

const PAGES = [
  [320, 568],
  [360, 740],
  [390, 844],
  [430, 932],
  [820, 1180],
  [667, 375],
  [844, 390],
  [1024, 768],
  [1280, 720],
  [1440, 900],
  [1920, 1080],
  [2560, 1080],
] as const;
const NAMES = ['[ TRACKS ]', 'YOUTUBE', 'SPOTIFY', 'APPLE MUSIC', '[ PLAY PARI ]'];

/** WCAG 2.3.1: a flash is a rise and a fall of 10 % or more. Returns the times of the rises. */
function flashes(v: readonly number[], step: number): number[] {
  const out: number[] = [];
  let low = v[0]!;
  let high = low;
  let rising = false;
  v.forEach((x, i) => {
    if (rising) {
      if (x > high) high = x;
      else if (high - x >= 0.1) {
        rising = false;
        low = x;
      }
    } else if (x < low) low = x;
    else if (x - low >= 0.1) {
      rising = true;
      high = x;
      out.push(i * step);
    }
  });
  return out;
}
const calmEnough = (f: number[], what: string): void => {
  for (let i = 3; i < f.length; i++) assert.ok(f[i]! - f[i - 3]! > 1, `${what}: four flashes within a second at ${f[i]!.toFixed(2)} s`);
};

test('eleven tracks, each with a link of its own', () => {
  assert.equal(TRACKS.length, 11);
  assert.equal(new Set(TRACKS.map((t) => t.id)).size, 11);
  for (const t of TRACKS) assert.match(trackUrl(t), /^https:\/\/open\.spotify\.com\/track\/[A-Za-z0-9]{22}$/);
  assert.equal(spoken(TRACKS[1]!), 'DOBUR KREDIT (VRUSHTAI KESHA), with Secta');
  assert.equal(spoken(TRACKS[3]!), 'BRICKS, with kabybrayan and Yung Stoney');
  assert.equal(spoken(TRACKS[0]!), 'XAOS');
});

test('every address is a full one', () => {
  for (const [k, v] of Object.entries(LINKS)) assert.equal(new URL(k === 'video' ? watchUrl(v) : v).protocol, 'https:');
});

test('the alphabet has every letter that has to be painted', () => {
  for (const t of TRACKS) for (const s of [t.title, t.aside ? `(${t.aside})` : '', t.guests.join(', ').toUpperCase()]) assert.doesNotThrow(() => setLine(s));
  assert.doesNotThrow(() => setLine(`${CREDIT.by.join(', ')} ${CREDIT.date} [ BACK ]`));
});

test('the list fits on every page and on the wall', () => {
  for (const [w, h] of PAGES) {
    const s = composeWall(w, h);
    const at = `${w} x ${h}`;
    assert.equal(s.rows.length, BACK + 1, at);
    for (const l of [...s.rows.flatMap((r) => r.lines), ...s.notes]) {
      const end = l.x + (setLine(l.text, l.tracking).width * l.cap) / 100;
      assert.ok(l.x >= 4 && l.y >= 4 && l.y + l.cap <= h - 4, `${at}: ${l.text} starts at ${l.x.toFixed(0)}, ${l.y.toFixed(0)}`);
      // What only shows on hover may run out of a page nobody can hover on.
      if (!l.shy || w > 1000) assert.ok(end <= w - 4, `${at}: ${l.text} ends at ${end.toFixed(0)}`);
      assert.ok(l.cap >= 7, `${at}: ${l.text} is ${l.cap.toFixed(1)} px high`);
    }
    s.rows.forEach((r, i) => {
      assert.ok(r.h >= 24, `${at}: row ${i} is ${r.h.toFixed(0)} px high`);
      for (const q of s.rows.slice(i + 1)) assert.ok(r.x + r.w <= q.x + 0.5 || q.x + q.w <= r.x + 0.5 || r.y + r.h <= q.y + 0.5 || q.y + q.h <= r.y + 0.5, `${at}: rows overlap`);
    });
    const [x, y, rw, rh] = s.region;
    assert.ok(y > 0.02 && y + rh < G.ceil - 0.02 && x > -G.halfW && x + rw < G.halfW, `${at}: paint from ${y.toFixed(2)} to ${(y + rh).toFixed(2)} m`);
    // Pixels go to the wall and the lens brings them back.
    const [mx, my] = onWall(s, w / 2, (h / 2) * (1 - s.rest.middle));
    assert.ok(Math.abs(mx - s.centre.x) < 1e-9 && Math.abs(my - s.centre.y) < 1e-9);
    assert.ok(Math.abs(s.rest.distance * s.rest.tan * 2 * s.scale - h) < 1e-6, at);
  }
});

test('the names fit on every page, next to each other or one below the other', () => {
  for (const [w, h] of PAGES) {
    const s = composeShot(w, h, NAMES);
    const at = `${w} x ${h}`;
    const box = s.names.map((n) => {
      const half = (setLine(n.text, 58).width * n.ux) / 2;
      return [n.x - half, n.x + half, n.y - 50 * n.uy, n.y + 50 * n.uy] as const;
    });
    const under = s.rest.middle - SCREEN.hh / (s.rest.distance * s.rest.tan);
    box.forEach((b, i) => {
      assert.ok(b[0] > -0.985 && b[1] < 0.985 && b[2] > -0.97 && b[3] < under, `${at}: ${s.names[i]!.text}`);
      for (const c of box.slice(i + 1)) assert.ok(b[1] < c[0] || c[1] < b[0] || b[3] < c[2] || c[3] < b[2], `${at}: names overlap`);
    });
    // And on the floor, in front of the camera.
    for (const n of s.names) assert.ok(floorAt(s.rest, s.eye, n.y) > 0.5 && n.bay[2] < n.bay[3], at);
  }
});

test('the way through the sheet passes it exactly once, however slow the frames', () => {
  for (const calm of [false, true]) {
    for (const dt of [1 / 120, 1 / 30, 0.1, 0.9]) {
      const p = new Passage(calm);
      for (const room of ['album', 'film'] as const) {
        p.bound = room;
        let crossed = 0;
        let near = 0;
        let guard = 0;
        while (p.moving && guard++ < 5000) {
          if (p.update(dt)) crossed++;
          near = Math.max(near, p.near);
        }
        assert.equal(crossed, 1, `${room}, ${dt}`);
        assert.equal(p.behind, room === 'album');
        assert.ok(!p.moving);
        // The cloth fills the view in the frame it is passed in, or the cut would show.
        if (!calm) assert.ok(near > 0.999, `closest ${near}`);
      }
      assert.equal(p.at, 0);
    }
  }
});

test('walking up to the sheet never goes backwards and ends in front of it', () => {
  const s = composeShot(1440, 900, NAMES);
  let last = Infinity;
  for (let k = 0; k <= 1.0001; k += 0.01) {
    const v = towards(s.rest, s.eye, Math.min(1, k));
    assert.ok(v.distance <= last && v.distance > 0.1);
    last = v.distance;
  }
  // By then the picture is wider than the page.
  assert.ok(SCREEN.hw / (last * s.rest.tan * s.aspect) > 3);
});

test('the lamp strikes without a strobe', () => {
  const step = 1 / 120;
  const lamp = Array.from({ length: 6 / step }, (_, i) => strike(i * step, false).lamp);
  const f = flashes(lamp, step);
  assert.ok(f.length >= 2, 'it should catch, let go and catch again');
  calmEnough(f, 'strike');
  assert.equal(flashes(Array.from({ length: 6 / step }, (_, i) => strike(i * step, true).lamp), step).length, 1, 'with reduced motion it only fades in');
  assert.equal(strike(BEAT.rest, false).walk, 1);
});

test('the room does not turn the cuts of the video into a strobe', () => {
  const film = JSON.parse(readFileSync(new URL('./data/pari-brightness.json', import.meta.url), 'utf8')) as number[];
  const seconds = 176.7;
  const step = 1 / 60;
  for (const pace of [FOLLOW.watch, FOLLOW.wait]) {
    let v = film[0]!;
    const light: number[] = [];
    for (let t = 0; t < seconds; t += step) {
      v = follow(v, film[Math.min(film.length - 1, Math.floor((t / seconds) * film.length))]!, step, pace);
      light.push(v);
    }
    calmEnough(flashes(light, step), 'light of the film');
  }
});

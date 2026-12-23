#!/usr/bin/env node
/**
 * Renders the entrance frame by frame in headless Chrome, so the result does not
 * depend on how fast this machine is.
 *
 *   node tools/capture.mjs stills --size 1920x1080 --at 1,3,5,7,idle:9,exit:0.5 --out shots
 *   node tools/capture.mjs record --size 1280x720 --fps 30 --idle 7 --out docs/media/preview.mp4
 *
 * record takes --cues drip:1.5,arc:4.6 to place idle events by hand (seconds into
 * the idle phase); without it they fall wherever the seed puts them.
 *
 * --resume <frames dir> carries on a recording that was interrupted.
 *
 * Moments: a number is seconds into the opening, idle:n is n seconds after it has
 * finished, hover:n is n seconds of pointing at the control, exit:n is n seconds
 * after the click. They must be given in that order.
 */
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import puppeteer from 'puppeteer-core';
import { createServer } from 'vite';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const [mode, ...rest] = process.argv.slice(2);
const opt = {};
for (let i = 0; i < rest.length; i++) if (rest[i].startsWith('--')) opt[rest[i].slice(2)] = rest[i + 1]?.startsWith('--') || rest[i + 1] === undefined ? true : rest[++i];
const [w, h] = String(opt.size ?? '1280x720').split('x').map(Number);
const dpr = Number(opt.dpr ?? 1);
const chrome = opt.chrome ?? process.env.CHROME_BIN ?? ['/usr/bin/google-chrome', '/usr/bin/chromium', '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', 'C:/Program Files/Google/Chrome/Application/chrome.exe'].find(existsSync);
if (!['stills', 'record'].includes(mode) || !chrome) {
  console.error(chrome ? 'Usage: capture.mjs stills|record [--size WxH] [--dpr n] [--at list] [--fps n] [--idle s] [--out path]' : 'Chrome not found. Pass --chrome /path/to/chrome.');
  process.exit(1);
}

let url = opt.url;
let server;
if (!url) {
  server = await createServer({ root, server: { port: 0 }, logLevel: 'error' });
  await server.listen();
  url = server.resolvedUrls.local[0];
}
const query = new URLSearchParams({ capture: '1', quality: String(opt.quality ?? 'high'), seed: String(opt.seed ?? 7) });
if (opt.calm) query.set('calm', '1');

const browser = await puppeteer.launch({
  executablePath: chrome,
  headless: true,
  protocolTimeout: 1_800_000,
  args: ['--no-sandbox', '--use-angle=vulkan', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist', '--hide-scrollbars'],
});
const fail = async (m) => {
  console.error(m);
  await browser.close();
  await server?.close();
  process.exit(2);
};
const page = await browser.newPage();
await page.setViewport({ width: w, height: h, deviceScaleFactor: dpr, isMobile: Boolean(opt.touch), hasTouch: Boolean(opt.touch) });
page.on('pageerror', (e) => fail(`page error: ${e.stack ?? e}`));
page.on('console', (m) => {
  const t = m.text();
  if (/error|invalid/i.test(t) && !/GL Driver|404/.test(t)) console.log('[page]', t.slice(0, 1800));
});
const t0 = Date.now();
await page.goto(`${url}?${query}`, { waitUntil: 'domcontentloaded' });
await page.waitForFunction('window.xaos', { timeout: 600_000 });
await page.evaluate(() => window.xaos.ready);
console.log(`forged in ${((Date.now() - t0) / 1000).toFixed(1)} s`);

const shot = (path) => page.screenshot({ path, type: path.endsWith('.png') ? 'png' : 'jpeg', ...(path.endsWith('.png') ? {} : { quality: Number(opt.jpeg ?? 92) }) });
const hover = (on) => page.evaluate((v) => (window.xaos.control.attention = v), on);

if (mode === 'stills') {
  const out = resolve(String(opt.out ?? 'shots'));
  mkdirSync(out, { recursive: true });
  let at = { opening: 0, idle: 0, hover: 0, exit: 0 };
  for (const m of String(opt.at ?? '1,3,5,7').split(',')) {
    const [a, b] = m.split(':');
    const kind = b === undefined ? 'opening' : a;
    const time = Number(b ?? a);
    await page.evaluate(
      ({ kind, time, at }) => {
        const x = window.xaos;
        if (kind !== 'opening' && x.phase === 'opening') x.skip(7.02 - x.t);
        if (kind === 'hover') x.control.attention = true;
        if (kind === 'exit' && x.phase !== 'leaving') x.enter();
        const d = time - at[kind];
        x.skip(Math.max(0, d - 1 / 60));
        x.step(1 / 60);
      },
      { kind, time, at },
    );
    at[kind] = time;
    const name = `${String(opt.name ?? '')}${kind}-${time.toFixed(2).replace(/\.?0+$/, '')}.${opt.png ? 'png' : 'jpg'}`;
    await shot(join(out, name));
    console.log(name);
  }
} else {
  const fps = Number(opt.fps ?? 30);
  const idle = Number(opt.idle ?? 7);
  const out = resolve(String(opt.out ?? 'preview.mp4'));
  mkdirSync(dirname(out), { recursive: true });
  const dir = opt.resume ? resolve(String(opt.resume)) : mkdtempSync(join(tmpdir(), 'xaos-'));
  // The last frame may have been cut short along with the run, so that one is taken again.
  const have = opt.resume ? readdirSync(dir).filter((f) => f.endsWith('.jpg')).length - 1 : 0;
  console.log(`frames in ${dir}`);
  const tail = Number(opt.tail ?? 3.4);
  let n = 0;
  const frame = async () => {
    if (n < have) {
      await page.evaluate((dt) => window.xaos.skip(dt, dt), 1 / fps);
      n++;
      return;
    }
    await page.evaluate((dt) => window.xaos.step(dt), 1 / fps);
    await shot(join(dir, `f${String(n++).padStart(5, '0')}.jpg`));
    if (n % 30 === 0) console.log(`${(n / fps).toFixed(1)} s, ${((Date.now() - t0) / 1000 / 60).toFixed(1)} min elapsed`);
  };
  const cues = String(opt.cues ?? '').split(',').filter(Boolean).map((c) => [c.split(':')[0], Math.round((7 + Number(c.split(':')[1])) * fps)]);
  if (cues.length) await page.evaluate(() => (window.xaos.events.poll = () => {}));
  for (let i = 0; i < Math.round((7 + idle) * fps); i++) {
    if (i === Math.round((7 + idle - 2.4) * fps)) await hover(true);
    for (const [kind, at] of cues) if (at === i) await page.evaluate((k) => window.xaos.happen({ kind: k, force: 0.7, seed: 0.2 }), kind);
    await frame();
  }
  await page.evaluate(() => window.xaos.enter());
  for (let i = 0; i < Math.ceil(2.5 * fps) + 1; i++) await frame();
  for (let i = 0; i < Math.round(tail * fps); i++) await shot(join(dir, `f${String(n++).padStart(5, '0')}.jpg`));

  // The same mixer, run offline against the cues this run produced.
  const wav = await page.evaluate(async (seconds) => (await import('/src/dev/mixdown.ts')).mixdown(window.xaos, seconds), n / fps);
  writeFileSync(join(dir, 'mix.wav'), Buffer.from(wav, 'base64'));
  const r = spawnSync('ffmpeg', ['-y', '-loglevel', 'error', '-framerate', String(fps), '-i', join(dir, 'f%05d.jpg'), '-i', join(dir, 'mix.wav'), '-c:v', 'libx264', '-preset', 'slow', '-crf', String(opt.crf ?? 17), '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-b:a', '256k', '-movflags', '+faststart', '-shortest', out], { stdio: 'inherit' });
  if (r.status !== 0) console.error(`ffmpeg failed; frames are in ${dir}`);
  else {
    if (!opt.keep) rmSync(dir, { recursive: true, force: true });
    console.log(`${out}  ${(n / fps).toFixed(1)} s`);
  }
}
await browser.close();
await server?.close();
process.exit(0);

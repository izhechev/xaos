import { EntranceAudio } from '../entrance/audio/engine.ts';
import { RATE, renderBank } from '../garage/audio/synth.ts';
import type { Entrance } from '../entrance/entrance.ts';
import type { Screening } from '../screening/screening.ts';
import { ScreeningAudio } from '../screening/sound.ts';

/** Renders the sound of a captured run of the entrance through the real mixer, let go of at that second. Returns a WAV as base64. */
export async function mixdown(e: Entrance, seconds: number, release?: number): Promise<string> {
  const ctx = new OfflineAudioContext(2, Math.ceil(seconds * RATE), RATE);
  const audio = new EntranceAudio(ctx, renderBank());
  audio.start(0, 2.5);
  for (const f of e.lightLog) audio.frame(f, f.t);
  for (const c of e.cues) {
    if (c.leave) audio.leave(c.t, false);
    else if (c.event) audio.event(c.event, c.t);
  }
  if (release !== undefined) audio.release(release, 1.6);
  return wav(await ctx.startRendering());
}

/** The same for the screening, from the blackout on. */
export async function mixdownScreening(s: Screening, seconds: number): Promise<string> {
  const ctx = new OfflineAudioContext(2, Math.ceil(seconds * RATE), RATE);
  const audio = new ScreeningAudio(ctx, renderBank());
  audio.settle(0);
  for (const c of s.cues) c.make(audio, c.t);
  return wav(await ctx.startRendering());
}

function wav(b: AudioBuffer): string {
  const n = b.length;
  const d = new DataView(new ArrayBuffer(44 + n * 4));
  const str = (o: number, s: string): void => [...s].forEach((c, i) => d.setUint8(o + i, c.charCodeAt(0)));
  str(0, 'RIFF');
  d.setUint32(4, 36 + n * 4, true);
  str(8, 'WAVEfmt ');
  d.setUint32(16, 16, true);
  d.setUint16(20, 1, true);
  d.setUint16(22, 2, true);
  d.setUint32(24, RATE, true);
  d.setUint32(28, RATE * 4, true);
  d.setUint16(32, 4, true);
  d.setUint16(34, 16, true);
  str(36, 'data');
  d.setUint32(40, n * 4, true);
  const l = b.getChannelData(0);
  const r = b.getChannelData(1);
  for (let i = 0; i < n; i++) {
    d.setInt16(44 + i * 4, Math.max(-1, Math.min(1, l[i]!)) * 32767, true);
    d.setInt16(46 + i * 4, Math.max(-1, Math.min(1, r[i]!)) * 32767, true);
  }
  const u = new Uint8Array(d.buffer);
  let s = '';
  for (let i = 0; i < u.length; i += 0x8000) s += String.fromCharCode(...u.subarray(i, i + 0x8000));
  return btoa(s);
}

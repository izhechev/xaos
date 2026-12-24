import { BufferGeometry, Data3DTexture, DataTexture, PerspectiveCamera, Scene, Vector2, Vector4 } from 'three';
import type { Material, Mesh, Vector3 } from 'three';
import { Album } from '../album/album.ts';
import { CORDS, swing } from '../album/clutter.ts';
import { WALL } from '../album/page.ts';
import { TRACKS } from '../album/tracks.ts';
import type { EntranceAudio } from '../entrance/audio/engine.ts';
import type { House } from '../entrance/entrance.ts';
import { Dust } from '../garage/atmosphere/dust.ts';
import type { Speakers } from '../garage/audio/speakers.ts';
import type { SoundBank } from '../garage/audio/synth.ts';
import { LightBaker } from '../garage/bake/lighting.ts';
import { breathe, rehearse, solve } from '../garage/core/backstage.ts';
import { compiled, startCompiling } from '../garage/core/gpu.ts';
import type { Draw, Uniforms } from '../garage/core/gpu.ts';
import { Pointer } from '../garage/core/pointer.ts';
import { clamp, clamp01, lerp, mulberry32, noise1, range, smoothstep } from '../garage/core/random.ts';
import type { Rng } from '../garage/core/random.ts';
import { createSharedUniforms } from '../garage/glsl/lit.ts';
import { defaultGrade, Pipeline } from '../garage/post/pipeline.ts';
import { floorUniforms, nameUniforms, RIPPLES } from '../garage/world/floor.material.ts';
import { ahead, Garage, without } from '../garage/world/garage.ts';
import { SCREEN } from '../garage/world/layout.ts';
import { createEmitterMaterial, createPropMaterial, propUniforms } from '../garage/world/props.material.ts';
import { under } from '../garage/world/lights.glsl.ts';
import { Tripod } from './camera.ts';
import { Film, FOLLOW, follow } from './film.ts';
import { buildFittings } from './fittings.ts';
import { paintGround } from './ground.ts';
import type { Ground } from './ground.ts';
import type { Links } from './links.ts';
import { Passage, towards } from './passage.ts';
import type { Room } from './passage.ts';
import { Picture, SHOULDER } from './picture.ts';
import { canEmbed, Player } from './player.ts';
import type { Playing } from './player.ts';
import { createRemainsMaterials, strew } from './remains.ts';
import { Sheet } from './sheet.ts';
import { ScreeningAudio } from './sound.ts';
import { composeShot } from './shot.ts';
import { watchSteps } from './steps.ts';
import type { Shot, View } from './shot.ts';
import { DUSK, MOTOR, strike } from './timeline.ts';
import { Panel, PLACES } from './ui/panel.ts';
import type { Rect } from './ui/panel.ts';

/**
 * dark: getting ready. striking: the lamp catches. waiting: the film runs, out of focus.
 * watching: the video plays. crossing: on the way through the sheet. reading: at the wall behind it.
 */
export type Stage = 'dark' | 'striking' | 'waiting' | 'watching' | 'crossing' | 'reading';

export interface ScreeningOptions {
  links: Links;
  /** Address of the light strip of the film. */
  strip: string;
  /** Defaults to the visitor's system setting. */
  reducedMotion?: boolean;
  /** Fixes the random events. */
  seed?: number;
  /** false: nothing runs by itself, call step(). For recording and tests. */
  autoplay?: boolean;
  /** The visitor is on the way to the other room. */
  onRoom?: (room: Room) => void;
}

export interface Arrival {
  audio: EntranceAudio | null;
  speakers: Speakers;
  /** The house as it is now: the fragments may have been forged again since this was prepared. */
  house: House | null;
  /** Where to start: in front of the sheet unless told otherwise. */
  room?: Room;
}

const LAMP_RED = [1.0, 0.018, 0.028] as const;
/** What the film's black and white look like once light has gone through it. Same numbers as in picture.ts. */
const BLACK = [0.012, 0.0125, 0.011] as const;
const WHITE = [1.0, 0.985, 0.94] as const;
const GATE = [0.92 * 0.34, 0.8 * 0.34, 0.6 * 0.34] as const;
/** Vignette of the projector, averaged over the sheet. */
const FALLOFF = 0.95;
/** The garage gets more of the light than it is owed: next to a bright picture it would sink into black. */
const ROOM = 3.8;
/** At the wall there is only what comes through the cloth, and eyes that have had time. */
const BACKLIGHT = 10.5;
/** Nobody can see what is behind the camera. */
const BEHIND = -23.5;
/** A lamp of the old circuit, on the end wall. It would hang in the middle of the list. */
const OLD_LAMP = [[1.7, 2.6, -49.1], [2.5, 5.1, -48.3]] as const;

const between = (a: View, b: View, k: number): View => {
  // The size of the picture changes evenly, whatever the lens has to do for it.
  const distance = lerp(a.distance, b.distance, k);
  const size = lerp(1 / (a.distance * a.tan), 1 / (b.distance * b.tan), k);
  return { distance, tan: 1 / (size * distance), middle: lerp(a.middle, b.middle, k) };
};

export class Screening {
  stage: Stage = 'dark';
  /** Resolves when the lamp strikes. */
  readonly ready: Promise<void>;
  private strikeNow!: () => void;
  private readonly calm: boolean;
  private readonly rnd: Rng;
  private readonly scene = new Scene();
  private readonly camera = new PerspectiveCamera(40, 16 / 9, 0.08, 60);
  private readonly tripod = new Tripod(this.camera);
  private readonly shared = createSharedUniforms();
  private readonly names: Uniforms = nameUniforms;
  private readonly picture: Picture;
  private readonly sheet: Sheet;
  private readonly garage: Garage;
  /** The mesh the fragments are in. */
  private readonly remains: Mesh;
  private readonly dust: Dust;
  private readonly pipeline: Pipeline;
  private readonly baker: LightBaker;
  private readonly cut: BufferGeometry[];
  private uncompiled: Material[];
  private readonly blank = { volume: new Data3DTexture(new Uint8Array(4), 1, 1, 1), map: new DataTexture(new Uint8Array(4), 1, 1) };
  private readonly grade = defaultGrade();
  private readonly vanishing = new Vector2(0.5, 0.5);
  private readonly panel: Panel;
  private readonly album: Album;
  private readonly passage: Passage;
  /** The last way through the sheet was taken with the keyboard. */
  private byKey = false;
  private rustled = false;
  private pending = 0;
  private pointer: Pointer | null = null;
  private readonly abort = new AbortController();
  private ground: Ground | null = null;
  private shot!: Shot;
  private film: Film | null = null;
  private player: Player | null = null;
  /** On its way out. */
  private leaving: Player | null = null;
  private arrival: Arrival | null = null;
  audio: ScreeningAudio | null = null;
  /** Everything that made a sound, for the offline mix of a recording. */
  readonly cues: { t: number; make: (a: ScreeningAudio, when: number) => void }[] = [];
  private motor = false;

  /** Wall clock, seconds since the blackout. */
  private clock = 0;
  /** World clock: slower when motion is reduced. */
  private t = 0;
  /** Seconds since the red lamps started to come up, and since the lamp struck. */
  private dusk = -1;
  private struck = 0;
  /** Seconds of film gone through the gate while nobody is watching. */
  private reel = 0;
  /** 0 waiting, 1 watching: how far the lens has come in. */
  private close = 0;
  private drift = 1;
  private hover = 0;
  private readonly over = PLACES.map(() => 0);
  /** What the sound was told last. */
  private readonly heard = { hover: 0, names: PLACES.map(() => false) };
  private readonly light = [
    [0, 0, 0],
    [0, 0, 0],
    [0, 0, 0],
  ];
  private gain = 0.6;
  private iris = 1;
  private breath = 0;
  private built = false;
  private lost = false;
  private disposed = false;
  private raf = 0;
  private last = 0;
  private due = 0;
  private repaint = 0;
  private rippleIndex = 0;
  private nextDrop = 4;

  constructor(private house: House, private readonly o: ScreeningOptions) {
    const { renderer: r, quality: q, textures, set, metal, charts, root } = house;
    this.calm = o.reducedMotion ?? matchMedia('(prefers-reduced-motion: reduce)').matches;
    this.passage = new Passage(this.calm);
    this.rnd = mulberry32(o.seed ?? Math.floor(Math.random() * 2 ** 31));
    this.ready = new Promise((ok) => (this.strikeNow = ok));
    const { shared } = this;
    shared.tNoise.value = textures.noise;
    this.blank.volume.needsUpdate = this.blank.map.needsUpdate = true;
    shared.tVolume.value = this.blank.volume;
    shared.tLightmap.value = this.blank.map;
    this.picture = new Picture(textures.noise);
    shared.tPicture.value = this.picture.texture;

    const wind = { uWind: propUniforms.uWind };
    this.sheet = new Sheet(shared, 'PLAY PARI', wind);
    this.cut = [ahead(set.shell, BEHIND), ahead(set.floor, BEHIND), without(ahead(set.props, BEHIND), ...OLD_LAMP), without(ahead(set.emitters, BEHIND), ...OLD_LAMP)];
    const [shell, floor, props, emitters] = this.cut as [BufferGeometry, BufferGeometry, BufferGeometry, BufferGeometry];
    this.garage = new Garage(shared, textures, { ...set, shell, floor, props, emitters, decals: set.nightDecals }, { rig: 'SCREEN', floor: this.names });
    const extra = buildFittings();
    this.cut.push(extra.props, extra.emitters);
    const pair = <T>(make: (v: 'BEAUTY' | 'REFLECTION') => T): { BEAUTY: T; REFLECTION: T } => ({ BEAUTY: make('BEAUTY'), REFLECTION: make('REFLECTION') });
    this.garage.add(extra.props, pair((v) => under('SCREEN', createPropMaterial(shared, v))), 0);
    this.garage.add(extra.emitters, pair((v) => under('SCREEN', createEmitterMaterial(shared, v))), 0);
    this.garage.add(this.sheet.geometry, this.sheet.materials, 0);
    this.remains = this.garage.add(new BufferGeometry(), createRemainsMaterials(shared, metal), 0);
    this.panel = new Panel(root, o.links, () => this.play(), (byKey) => this.go('album', byKey));
    this.album = new Album(house, shared, this.garage, root, (byKey) => this.go('film', byKey), (what, row) =>
      this.sound((a, when) => (what === 'row' ? a.row(when, row, TRACKS.length) : a.torchSwitch(when, what === 'on'))),
    );
    this.dust = new Dust(shared, metal, wind, Math.round(q.dust * 0.6), 'SCREEN');
    this.scene.add(this.garage.root, this.dust.mesh);
    this.pipeline = new Pipeline(r, shared, metal, textures.noise, q, 'SCREEN');
    this.baker = new LightBaker(r, charts, { rig: 'SCREEN', scale: q.lightmapScale, passes: q.bakePasses, volume: q.volume });
    // The solver first: everything else waits for the light.
    this.uncompiled = [...this.baker.materials, ...this.draws.map((d) => d.material), ...this.pipeline.materials, ...this.picture.materials];
    void this.trickle();

    void Film.load(o.strip).then(
      (f) => (this.film = f),
      () => undefined,
    );
  }

  /** The entrance is still on screen: one shader at a time, so that nobody notices. */
  private async trickle(): Promise<void> {
    await breathe();
    while (this.uncompiled.length && !this.arrival && !this.disposed) {
      startCompiling(this.house.renderer, this.uncompiled.splice(0, 1));
      await new Promise((r) => setTimeout(r, 40));
    }
  }

  private get draws(): Draw[] {
    return [...this.garage.draws, { mesh: this.dust.mesh, variant: 'BEAUTY', material: this.dust.material }];
  }

  /** Was this prepared for that house? Not if the GPU has been lost in between and everything was built again. */
  fits(house: House | null): boolean {
    return house?.set === this.house.set && house.textures === this.house.textures;
  }

  /** The entrance has gone black. From here on the garage is ours. */
  begin(arrival: Arrival): void {
    this.arrival = arrival;
    this.house = arrival.house ?? this.house;
    const { renderer: r, root } = this.house;
    this.pointer = new Pointer(root);
    const { signal } = this.abort;
    addEventListener('resize', () => this.resize(true), { signal });
    document.addEventListener('visibilitychange', () => this.visibility(), { signal });
    addEventListener('keydown', (e) => e.key === 'Escape' && (this.stop() || this.go('film', true)), { signal });
    watchSteps((to, byKey) => {
      if (to > 0 && this.stage === 'waiting') this.go('album', byKey);
      if (to < 0 && this.stage === 'reading') this.go('film', byKey);
    }, signal);
    for (const n of ['pointerdown', 'keydown', 'touchend'] as const) addEventListener(n, () => this.o.autoplay !== false && arrival.speakers.wake(), { signal, passive: true });
    root.toggleAttribute('data-inside', true);
    // Whoever leaves for another site has something else to listen to.
    this.panel.element.addEventListener('click', (e) => (e.target as Element).closest('.xaos-name[target]') && this.player?.pause(), { signal });
    r.domElement.addEventListener(
      'webglcontextlost',
      (e) => {
        e.preventDefault();
        this.lost = true;
        this.built = false;
      },
      { signal },
    );
    r.domElement.addEventListener(
      'webglcontextrestored',
      () => {
        this.lost = false;
        void this.build();
      },
      { signal },
    );
    startCompiling(r, this.uncompiled.splice(0));
    arrival.speakers.ready((ctx, bank) => this.listen(ctx, bank));
    if (arrival.room === 'album') this.passage.jump('album');
    this.resize(false);
    this.lay();
    void this.build();
    if (this.o.autoplay !== false) {
      this.last = performance.now();
      this.raf = requestAnimationFrame(this.loop);
    }
  }

  /** There is sound now, wherever we are in the evening. */
  private listen(ctx: AudioContext, bank: SoundBank): void {
    if (this.disposed) return;
    const a = (this.audio = new ScreeningAudio(ctx, bank));
    const now = ctx.currentTime + 0.02;
    a.settle(now);
    if (this.stage === 'watching') a.hush(now, 0.05);
    else if (this.motor) a.start(now);
    if (this.passage.behind) a.pass(now, true);
    // The door has been ringing out all this time. Let it, then pull its plug.
    const last = this.arrival?.audio;
    if (!last) return;
    last.release(now + 5.2, 1.6);
    window.setTimeout(() => last.unplug(), 7200);
  }

  private sound(make: (a: ScreeningAudio, when: number) => void): void {
    if (this.o.autoplay === false) this.cues.push({ t: this.clock, make });
    if (this.audio) make(this.audio, this.audio.ctx.currentTime + 0.01);
  }

  /** Solves the light of the sheet and gets every shader through its first draw, in the dark. */
  private async build(): Promise<void> {
    const { renderer: r } = this.house;
    const stale = (): boolean => this.disposed || this.lost;
    for (const m of this.baker.materials) await compiled(r, m, stale);
    if (stale()) return;
    this.baker.begin(null);
    const [solved, rehearsed] = await Promise.all([
      solve(r, this.baker, stale),
      rehearse(r, this.draws, stale, (mesh, v) => this.pipeline.warm(mesh, this.camera, v as 'BEAUTY' | 'REFLECTION')),
    ]);
    for (const m of this.pipeline.materials) await compiled(r, m, stale);
    if (!solved || !rehearsed || stale()) return;
    this.shared.tVolume.value = this.baker.volume.texture;
    this.shared.tLightmap.value = this.baker.lightmap;
    this.built = true;
    performance.mark('xaos screening ready');
  }

  /** Paints the floor and strews the fragments for the shape the page has now. */
  private lay(): void {
    const { quality: q, shards } = this.house;
    const { geometry, footprints } = strew(shards, this.shot, q.tier === 'high' ? 90 : q.tier === 'medium' ? 64 : 40, q.tier === 'low' ? 9 : 16);
    this.remains.geometry.dispose();
    this.remains.geometry = geometry;
    this.ground?.dispose();
    this.ground = paintGround(this.shot, footprints, { size: q.tier === 'low' ? 1024 : 2048, anisotropy: q.anisotropy });
    this.names['tNames']!.value = this.ground.names;
    const [x, z, w, d] = this.shot.region;
    (this.names['uNames']!.value as Vector4).set(x, z, 1 / w, 1 / d);
    this.garage.setFloorMap(this.ground.marks);
    this.album.lay();
  }

  /* -------------------------------------------------------------- running */

  private readonly loop = (now: number): void => {
    this.raf = requestAnimationFrame(this.loop);
    const ms = now - this.last;
    if (ms < 9.5) return;
    this.last = now;
    // While the video runs, it gets the GPU and the garage makes do with every other frame. Behind a full-screen video, with none.
    const watching = this.stage === 'watching' && this.close > 0.999;
    if (watching && document.fullscreenElement) return;
    this.due += ms;
    if (watching && this.due < 28) return;
    if ((this.stage === 'waiting' || this.stage === 'reading') && this.house.governor.sample(ms)) this.resize(false);
    this.step(Math.min(this.due, 100) / 1000);
    this.due = 0;
  };

  /** Advances the scene by dt seconds and draws it. */
  step(dt: number): void {
    if (this.disposed) return;
    this.advance(dt);
    if (this.dusk >= 0 && !this.lost) this.draw();
  }

  /** Runs the clock without drawing. */
  skip(seconds: number, dt = 1 / 60): void {
    for (let s = 0; s < seconds - 1e-6; s += dt) this.advance(Math.min(dt, seconds - s));
  }

  private advance(dt: number): void {
    const { shared, grade, calm } = this;
    this.clock += dt;
    this.t += dt * (calm ? 0.4 : 1);
    const { clock, t } = this;

    /* What happens next? */
    if (!this.motor && clock >= MOTOR.start) {
      this.motor = true;
      this.sound((a, when) => a.start(when));
    }
    if (this.stage === 'dark') {
      if (this.dusk < 0 && this.built && this.film && clock > MOTOR.start + MOTOR.run - DUSK) this.dusk = 0;
      else if (this.dusk >= 0) this.dusk += dt;
      if (this.dusk >= DUSK) {
        this.stage = 'striking';
        this.struck = 0;
        this.sound((a, when) => a.strike(when, calm));
        this.strikeNow();
      }
    } else {
      this.dusk += dt;
      this.struck += dt;
    }
    const s = this.struck > 0 || this.stage !== 'dark' ? strike(this.struck, calm) : null;
    const { passage } = this;
    if (this.stage === 'striking' && s && s.title > 0.4) this.stage = 'crossing';
    if (passage.update(this.stage === 'crossing' ? dt : 0)) {
      this.tripod.cut();
      this.sound((a, when) => a.pass(when, passage.behind));
      // Out of the dark and into the light of the projector: the eye is quicker than the camera here.
      if (!passage.behind) this.iris = Math.min(this.iris, 0.9);
    }
    if (passage.rustling !== this.rustled && (this.rustled = passage.rustling)) this.sound((a, when) => a.brush(when, passage.behind));
    if (this.stage === 'crossing' && !passage.moving) this.arrive();
    const { behind } = passage;
    const watching = this.stage === 'watching';
    const running = watching && this.player?.state === 'playing';

    /* Attention. */
    const { attention } = this.panel;
    this.hover = follow(this.hover, attention.picture && !watching ? 1 : 0, dt, { up: 0.28, down: 0.5 });
    const bay = this.names['uBay']!.value as { setComponent(i: number, v: number): void };
    this.over.forEach((v, i) => {
      this.over[i] = follow(v, attention.names[i] ? 1 : 0, dt, { up: 0.07, down: 0.35 });
      const buzz = calm ? 1 : 1 - 0.07 * Math.max(0, noise1(clock * 13, 60 + i));
      bay.setComponent(i, Math.max(this.over[i]! * buzz, s?.bays[i] ?? 0));
    });
    if (!watching) {
      const { hover } = this;
      const pointed = [...attention.names];
      if (!behind && Math.abs(hover - this.heard.hover) > 0.05 || (hover < 0.01 && this.heard.hover > 0)) this.sound((a, when) => a.lean(when, (this.heard.hover = hover)));
      if (pointed.some((on, i) => on !== this.heard.names[i])) {
        this.heard.names = pointed;
        this.sound((a, when) => a.point(when, pointed));
      }
    }

    /* The film. */
    const lens = watching ? 1 : 0;
    this.close = calm ? lens : clamp01(this.close + (lens > this.close ? dt / 2.6 : -dt / 2.2));
    const film = this.film;
    const pace = calm ? FOLLOW.calm : watching ? FOLLOW.watch : FOLLOW.wait;
    if (film) {
      // Until the video has really started, the projector keeps going.
      if (watching && this.player?.rolling) film.wind(this.player.time(), dt, pace);
      else {
        if (s?.film) this.reel = (this.reel + dt * (calm ? 0.25 : 1)) % film.seconds;
        film.wind(this.reel, dt, s?.film ? pace : { up: 0.001, down: 0.001 });
      }
    }
    // Nobody is watching the film yet, so it may be shown brighter than it is where it is dark.
    const plain = film ? film.thirds.reduce((a, v) => a + 0.2126 * v[0] + 0.7152 * v[1] + 0.0722 * v[2], 0) / 3 : 0.2;
    const lift = clamp(0.15 / (plain + 0.03), 0.34, 2.4) * (1 + 0.3 * this.hover * smoothstep(0.3, 0.06, plain));
    this.gain = follow(this.gain, watching ? 1 : lift, dt, watching ? { up: 0.5, down: 0.5 } : { up: 1.8, down: 0.14 });
    const lamp = (s?.lamp ?? 0) * (1 + 0.06 * this.hover);
    // With a video to look at, the garage steps back.
    const room = behind ? BACKLIGHT : ROOM * lerp(1, 0.62, this.close);
    let mean = 0;
    this.light.forEach((v, i) => {
      for (let c = 0; c < 3; c++) {
        const f = lerp(BLACK[c]!, WHITE[c]!, film?.thirds[i]?.[c as 0] ?? 0.2) * this.gain;
        v[c] = s?.film ? f / (1 + SHOULDER * f) : GATE[c]!;
      }
      const g = shared.uGroup.value[[0, 1, 3][i]!]!;
      g.set(v[0]!, v[1]!, v[2]!).multiplyScalar(lamp * FALLOFF * room);
      mean += (0.2126 * v[0]! + 0.7152 * v[1]! + 0.0722 * v[2]!) / 3;
    });
    shared.uThrow.value = lamp > 0.001 ? 1 : 0;
    const red = smoothstep(0, DUSK * 0.9, this.dusk) * (0.9 + 0.1 * noise1(clock * 0.5, 43));
    shared.uGroup.value[2]!.set(...LAMP_RED).multiplyScalar(red);
    /* Eyes get used to the dark, and back. */
    const near = smoothstep(0.1, 1, passage.near);
    const wide = behind ? lerp(1.9, 0.6, near) : lerp(clamp(Math.pow(0.13 / (mean * lamp + 0.012), 0.45), watching ? 0.5 : 0.75, 2.1), 0.6, near);
    this.iris = this.stage === 'dark' ? 1.7 : follow(this.iris, wide, dt, { up: 1.6, down: watching ? 0.7 : 0.3 });

    /* The sheet. */
    const u = this.sheet.uniforms;
    const fr = Math.floor(clock * 24);
    const loose = calm || watching ? 0 : 1;
    this.breath = follow(this.breath, noise1(clock * 0.21, 71) > 0.35 ? 1 : 0, dt, { up: 0.8, down: 0.5 });
    u['uClock']!.value = calm ? 0 : clock;
    u['uTitle']!.value = watching ? follow(u['uTitle']!.value as number, 0, dt, { up: 0.1, down: 0.12 }) : follow(u['uTitle']!.value as number, s?.title ?? 0, dt, { up: 0.12, down: 0.12 });
    u['uSoft']!.value = Math.max(0.0012, (s?.soft ?? 0.1) * (1 - this.hover) + loose * 0.011 * this.breath * (1 - this.hover));
    u['uOpen']!.value = 0.17 * this.hover;
    // The words have to stand out from a white frame too, even one that comes while the eye is wide open.
    u['uVeil']!.value = 0.023 / this.iris;
    u['uClean']!.value = follow(u['uClean']!.value as number, watching ? 1 : 0, dt, { up: 0.3, down: 0.5 });
    (u['uWeave']!.value as Vector2).set(loose * 0.0026 * noise1(fr * 0.7, 81), loose * 0.0034 * noise1(fr * 0.83, 82));

    /* Air and water. */
    propUniforms.uWind.value = (calm ? 0.25 : 1) * (0.7 + 0.4 * noise1(t * 0.05, 14)) * (1 - 0.8 * this.close);
    shared.uFog.value = 0.010;
    CORDS.forEach(([x, z, end], i) => shared.uCord.value[i]!.set(x, z, end, swing(i, t + 90, propUniforms.uWind.value)));
    shared.uTime.value = t + 90;
    this.dust.uniforms['uGlow']!.value = 0;
    if (this.stage !== 'dark' && !calm && clock > this.nextDrop) {
      const x = range(this.rnd, -2.6, 2.6);
      const force = this.rnd();
      this.ripple(x, behind ? range(this.rnd, WALL.z + 0.6, WALL.z + 3.4) : range(this.rnd, SCREEN.z + 2.2, SCREEN.z + 4.6), 0.35 + 0.4 * force);
      if (!watching) this.sound((a, when) => a.drop(when, x, force));
      this.nextDrop = clock + range(this.rnd, 3, 9);
    }
    this.house.metal['uFlowTime']!.value = (this.house.metal['uFlowTime']!.value as number) + dt * (calm ? 0.2 : 0.5);
    this.house.metal['uUnrest']!.value = 0;

    /* Camera. */
    this.pointer?.update(dt, matchMedia('(pointer: coarse)').matches);
    this.drift = follow(this.drift, watching || calm ? 0 : 1, dt, { up: 1.5, down: 0.9 });
    const { shot, album } = this;
    const k = this.close;
    const front = k > 0 ? between(shot.rest, shot.play, k * k * (3 - 2 * k)) : between(shot.start, shot.rest, s?.walk ?? 0);
    const view = behind ? album.view(1 - passage.near) : towards(front, shot.eye, passage.near);
    // Close to something, every step to the side counts double: hold still there.
    const loosely = this.drift * (1 - near);
    const lean = shot.portrait ? 0.3 : 0.55;
    const hold = { time: t, drift: loosely, px: (this.pointer?.x ?? 0) * lean * loosely, py: (this.pointer?.y ?? 0) * 0.2 * loosely };
    if (behind) this.tripod.place(album.shot, album.shot.centre, view, hold);
    else this.tripod.place(shot, SCREEN, view, hold);
    album.update(dt, { t, inside: behind && this.stage !== 'dark' && this.struck > 0.9, still: this.stage === 'reading', calm, iris: this.iris, camera: this.camera });
    (this.dust.uniforms['uCamVel']!.value as Vector3).copy(this.tripod.velocity).multiplyScalar(dt > 0 ? Math.min(1, 0.011 / dt) : 0);
    this.dust.uniforms['uFocus']!.value = view.distance;

    /* Print. */
    grade.exposure = 3.5 * this.iris;
    grade.fade = (this.stage === 'dark' ? smoothstep(0, 0.4, this.dusk) : 1) * passage.light;
    grade.barrel = 0;
    grade.vignette = 0.6;
    grade.contrast = 0.62;
    grade.gravity = 0;
    grade.bloom = 0.8 + 0.15 * this.hover;
    grade.grain = running ? 0.6 : 1;
    // The names keep their brightness whatever the eye does.
    this.names['uBeads']!.value = (0.17 * (s?.beads ?? 0)) / this.iris;

    if (film) this.picture.render(this.house.renderer, film.shown, { clock: calm ? 0 : clock, gain: this.gain, film: s?.film ?? 0, slip: s?.slip ?? 0, lamp, wear: calm || watching ? 0 : 1 });
    this.panel.show(this.stage === 'waiting' || watching);
    this.overlay();
  }

  private ripple(x: number, z: number, strength: number): void {
    (floorUniforms.uRipple.value[this.rippleIndex] as Vector4).set(x, z, this.shared.uTime.value, strength);
    this.rippleIndex = (this.rippleIndex + 1) % RIPPLES;
  }

  private draw(): void {
    this.dust.uniforms['uPixel']!.value = [1 / this.pipeline.width, 1 / this.pipeline.height];
    this.pipeline.render(
      this.scene,
      this.camera,
      {
        setPass: (v) => {
          this.garage.setPass(v);
          this.dust.mesh.visible = v === 'BEAUTY';
        },
      },
      this.garage.root,
      this.grade,
      this.vanishing,
    );
  }

  /* -------------------------------------------------------------- the page on top */

  private rect(x0: number, y0: number, z0: number, x1: number, y1: number, z1: number): Rect {
    const { root } = this.house;
    const w = root.clientWidth;
    const h = root.clientHeight;
    const a = this.tripod.onPage(x0, y0, z0);
    const b = this.tripod.onPage(x1, y1, z1);
    const x = Math.min(a[0], b[0]) * w;
    const y = Math.min(a[1], b[1]) * h;
    return { x, y, w: Math.abs(b[0] - a[0]) * w, h: Math.abs(b[1] - a[1]) * h };
  }

  private overlay(): void {
    const { x, y, z, hw, hh } = SCREEN;
    const picture = this.rect(x - hw, y + hh, z, x + hw, y - hh, z);
    Panel.place(this.panel.picture, picture);
    this.shot.names.forEach((n, i) => {
      const [x0, x1, z0, z1] = n.bay;
      const mid = (z0 + z1) / 2;
      const across = this.rect(x0, 0, mid, x1, 0, mid);
      const deep = this.rect(0, 0, z0, 0, 0, z1);
      // Never smaller than a fingertip.
      const h = Math.max(deep.h, 56);
      Panel.place(this.panel.names[i]!, { x: across.x, y: deep.y + deep.h / 2 - h / 2, w: across.w, h });
    });
    this.player?.cover(picture);
    this.leaving?.cover(picture);
    if (this.passage.behind) this.album.overlay(this.tripod, this.house.root.clientWidth, this.house.root.clientHeight);
  }

  /** As large as the picture will be once the lens has come in. */
  private fit(p: Player): void {
    const { play: v, aspect } = this.shot;
    const w = Math.round((SCREEN.hw / (v.distance * v.tan * aspect)) * this.house.root.clientWidth);
    p.size(w, Math.round((w * 9) / 16));
  }

  /** Inside the click. False: let the link do its work. */
  play(): boolean {
    if (this.stage !== 'waiting' || !canEmbed()) return false;
    this.stage = 'watching';
    this.panel.element.toggleAttribute('data-playing', true);
    const p = new Player(this.panel.element, this.o.links.video, 'Pari, the official video', {
      onState: (state) => this.follow(p, state),
      onRefused: () => this.stop(),
    });
    this.fit(p);
    this.player = p;
    this.sound((a, when) => a.hush(when));
    // If it has not started by then, it wants something from the visitor. Let them see what.
    window.setTimeout(() => this.player === p && p.reveal(), 2600);
    return true;
  }

  private follow(p: Player, state: Playing): void {
    if (this.player !== p) return;
    if (state === 'playing') p.reveal();
    if (state === 'ended') this.stop();
  }

  /** Through the sheet to the album, or back to the film. False if we are there already. */
  go(room: Room, byKey = false): boolean {
    const { passage } = this;
    if (this.disposed || passage.bound === room) return false;
    if (this.stage === 'dark' || this.stage === 'striking') {
      // Not lit yet: start there instead.
      passage.jump(room);
      return true;
    }
    this.stop();
    passage.bound = room;
    this.stage = 'crossing';
    this.byKey = byKey;
    this.o.onRoom?.(room);
    return true;
  }

  /** Standing still again, on whichever side. */
  private arrive(): void {
    const { bound } = this.passage;
    this.stage = bound === 'album' ? 'reading' : 'waiting';
    if (!this.byKey) return;
    // Whoever came with the keyboard goes on with the keyboard.
    this.byKey = false;
    this.pending = window.setTimeout(() => (bound === 'album' ? this.album.list.take() : this.panel.names[PLACES.length - 1]!.focus({ preventScroll: true })), 0);
  }

  /** The video is over, or enough. The projector takes over again where it had stopped. False if nothing was playing. */
  stop(): boolean {
    const p = this.player;
    if (!p) return false;
    const focused = document.activeElement === p.frame;
    this.player = null;
    this.stage = 'waiting';
    this.panel.element.toggleAttribute('data-playing', false);
    p.frame.toggleAttribute('data-on', false);
    this.sound((a, when) => a.resume(when));
    this.leaving?.dispose();
    this.leaving = p;
    window.setTimeout(() => {
      p.dispose();
      if (this.leaving === p) this.leaving = null;
    }, 700);
    if (focused) this.panel.picture.focus({ preventScroll: true });
    return true;
  }

  /* -------------------------------------------------------------- housekeeping */

  private visibility(): void {
    // The video goes on in the background if it has to; the garage does not.
    if (!this.player) this.arrival?.speakers.hush(document.hidden);
    if (!document.hidden) {
      this.last = performance.now();
      this.house.governor.reset();
    }
  }

  /** later: the page may still be changing, so do not paint the floor for every step of it. */
  resize(later: boolean): void {
    const { root, renderer, quality: q, governor } = this.house;
    const w = Math.max(1, root.clientWidth);
    const h = Math.max(1, root.clientHeight);
    const dpr = Math.min(devicePixelRatio || 1, q.maxDpr);
    const k = Math.min(1, Math.sqrt(q.maxPixels / (w * h * dpr * dpr))) * governor.scale;
    const pw = Math.round(w * dpr * k);
    const ph = Math.round(h * dpr * k);
    renderer.setSize(pw, ph, false);
    this.pipeline.setSize(pw, ph);
    const before = this.shot;
    this.shot = composeShot(w, h, PLACES.map((p) => p.text));
    this.album.compose(w, h);
    this.tripod.cut();
    if (this.player) this.fit(this.player);
    if (later && before && (before.aspect !== this.shot.aspect || before.names[0]!.uy !== this.shot.names[0]!.uy)) {
      clearTimeout(this.repaint);
      this.repaint = window.setTimeout(() => !this.disposed && this.lay(), 160);
    }
    if (later && this.dusk >= 0 && !this.lost) this.step(0);
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    cancelAnimationFrame(this.raf);
    clearTimeout(this.repaint);
    clearTimeout(this.pending);
    this.abort.abort();
    this.pointer?.dispose();
    this.album.dispose();
    this.player?.dispose();
    this.leaving?.dispose();
    this.panel.dispose();
    this.ground?.dispose();
    [this.garage, this.dust, this.pipeline, this.baker, this.picture, this.sheet, this.remains.geometry, ...this.cut].forEach((d) => d.dispose());
    this.audio?.unplug();
    if (this.arrival) {
      this.arrival.speakers.close();
      this.house.dispose();
    }
  }
}

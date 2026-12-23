import { Data3DTexture, DataTexture, Group, LinearSRGBColorSpace, PerspectiveCamera, Scene, Vector3, Vector4, WebGLRenderer } from 'three';
import { Dust } from '../garage/atmosphere/dust.ts';
import { Sparks } from '../garage/atmosphere/sparks.ts';
import { EntranceAudio } from './audio/engine.ts';
import { Speakers } from '../garage/audio/speakers.ts';
import { LightBaker } from '../garage/bake/lighting.ts';
import { breathe, rehearse, solve } from '../garage/core/backstage.ts';
import { compiled, startCompiling } from '../garage/core/gpu.ts';
import type { Draw, Uniforms } from '../garage/core/gpu.ts';
import { Pointer } from '../garage/core/pointer.ts';
import { Governor, pickQuality } from '../garage/core/quality.ts';
import type { Quality, Tier } from '../garage/core/quality.ts';
import { clamp01, lerp, mulberry32, noise1, range, smoothstep } from '../garage/core/random.ts';
import type { Rng } from '../garage/core/random.ts';
import { Workshop } from '../garage/core/workshop.ts';
import { CameraRig, isPortrait } from './director/camera.ts';
import { EventClock } from './director/events.ts';
import type { AmbientEvent } from './director/events.ts';
import { DARK, exitState, LEAVING, OPENING, openingControl, openingDolly, openingDust, openingLight, openingPresence, openingSweep } from './director/timeline.ts';
import type { Exit, Light } from './director/timeline.ts';
import { createSharedUniforms } from '../garage/glsl/lit.ts';
import { Debris } from '../garage/logo/debris.ts';
import { LOCKUP_LINE, LOCKUP_STACK } from '../garage/logo/lettering.ts';
import type { ShardData } from '../garage/logo/forge.ts';
import { createSculptureUniforms, Sculpture } from '../garage/logo/sculpture.ts';
import { defaultGrade, Pipeline } from '../garage/post/pipeline.ts';
import { EnterControl } from './ui/enter-control.ts';
import { floorUniforms, RIPPLES } from '../garage/world/floor.material.ts';
import { buildSet, disposeSet, Garage } from '../garage/world/garage.ts';
import type { GarageSet } from '../garage/world/garage.ts';
import { buildCharts } from '../garage/world/layout.ts';
import type { Chart } from '../garage/world/layout.ts';
import { propUniforms } from '../garage/world/props.material.ts';
import { bakeWorldTextures } from '../garage/world/textures.ts';
import type { WorldTextures } from '../garage/world/textures.ts';

export type Phase = 'forging' | 'opening' | 'idle' | 'leaving' | 'dark';

export interface EntranceOptions {
  /** Element the scene fills. */
  container: HTMLElement;
  /** The visitor has clicked; the 2.5 s exit is starting. */
  onEnter?: () => void;
  /** The screen is completely black. Start the next chapter here. */
  onComplete?: (handoff: Handoff) => void;
  /** The opening has finished and the control is live. */
  onIdle?: () => void;
  quality?: Tier | 'auto';
  /** Defaults to the visitor's system setting. */
  reducedMotion?: boolean;
  /** Fixes the random events. Leave out so that no two visits are alike. */
  seed?: number;
  /** Nothing to see here: builds only what the next chapter moves into, and completes. */
  skip?: boolean;
  /** false: nothing runs by itself, call step(). For recording and tests. */
  autoplay?: boolean;
}

export interface Handoff {
  /** Still ringing out when the picture ends. Fade it with release(). Null if the visitor never allowed sound. */
  audio: EntranceAudio | null;
  /** Belongs to whoever comes next. */
  speakers: Speakers;
  /**
   * Moves the next chapter in: the entrance lets go of everything only it needed and is over
   * for good. Without this call it stays as it is and can be replayed. Null where there is
   * nothing to take, because the entrance ran without WebGL or has just lost it.
   */
  takeHouse(): House | null;
}

/** The garage as the entrance leaves it: dark, but standing. Whoever takes it also disposes of it. */
export interface House {
  /** The full-screen layer, with the canvas in it. */
  root: HTMLElement;
  renderer: WebGLRenderer;
  quality: Quality;
  governor: Governor;
  textures: WorldTextures;
  charts: Chart[];
  set: GarageSet;
  /** The relief of the metal, and what it broke into. */
  metal: Uniforms;
  shards: ShardData;
  dispose(): void;
}

/** Light colours, linear. Cheap office tubes, cold street light, old signal glass. */
const COLOUR = [new Vector3(0.80, 1.0, 0.875), new Vector3(0.62, 0.80, 1.0), new Vector3(1.0, 0.018, 0.028), new Vector3(0.80, 0.97, 0.89)] as const;
/** Working level of each circuit at 1. */
const POWER = [1.0, 1.0, 0.95, 0.72] as const;

/** Made once: none of it depends on which way up the screen is. */
interface World {
  charts: Chart[];
  set: GarageSet;
  garage: Garage;
  sculpture: Sculpture;
  debris: Debris;
  baker: LightBaker;
  /** Sculpture and debris, so they can step out while the empty garage is photographed. */
  metal: Group;
}

export class Entrance {
  phase: Phase = 'forging';
  readonly ready: Promise<void>;
  readonly quality: Quality;
  private readonly renderer: WebGLRenderer;
  private readonly scene = new Scene();
  private readonly camera = new PerspectiveCamera(38, 16 / 9, 0.08, 140);
  private readonly rig: CameraRig;
  private readonly shared = createSharedUniforms();
  private readonly metal: Uniforms = createSculptureUniforms();
  private textures!: WorldTextures;
  private pipeline!: Pipeline;
  private dust!: Dust;
  private sparks!: Sparks;
  private readonly control: EnterControl;
  private readonly pointer: Pointer;
  private readonly workshop = new Workshop();
  private readonly governor: Governor;
  private readonly grade = defaultGrade();
  private readonly rnd: Rng;
  private readonly events: EventClock;
  private readonly calm: boolean;
  private readonly root: HTMLElement;
  private readonly abort = new AbortController();
  private world: World | null = null;
  /** Which way up the lettering was, or is being, forged. */
  private portrait: boolean | null = null;
  /** Counts builds, so that one overtaken by a newer one can tell. */
  private builds = 0;
  /** Every shader has been compiled and drawn with once. */
  private warm = false;
  /** Stand-ins until the light has been solved. */
  private readonly unlit = { volume: new Data3DTexture(new Uint8Array(4), 1, 1, 1), map: new DataTexture(new Uint8Array(4), 1, 1) };

  /** Seconds since the opening began, stops when the world freezes. */
  private t = 0;
  /** Seconds since the click, never stops. */
  private exit = 0;
  private idle = 0;
  private hover = 0;
  private light: Light = { level: [0, 0, 0, 0], strike: 0, cathode: 0 };
  private outage = { at: -99, length: 0 };
  private falter: number[] = [];
  private keydip = -99;
  private sweepAt = -99;
  private sweepDir = 1;
  private arcAt = -99;
  private gust = -99;
  private rippleIndex = 0;
  private drop: { at: number; tip: Vector3; from: Vector3; size: number } | null = null;
  private relight = -1;
  /** Further reduction of the resolution while everything moves. */
  private thin = 1;
  /** Seconds since the garage was allowed to show. */
  private shown = 0;
  private raf = 0;
  private last = 0;
  private disposed = false;
  private lost = false;
  private readonly speakers = new Speakers();
  audio: EntranceAudio | null = null;
  /** Everything that made a sound, for the offline mix of the preview. */
  readonly cues: { t: number; event?: AmbientEvent; leave?: boolean }[] = [];
  readonly lightLog: { t: number; light: number; strike: number; hover: number }[] = [];
  private clock = 0;

  constructor(private readonly o: EntranceOptions) {
    this.calm = o.reducedMotion ?? matchMedia('(prefers-reduced-motion: reduce)').matches;
    this.rnd = mulberry32(o.seed ?? Math.floor(Math.random() * 2 ** 31));
    this.events = new EventClock(this.rnd, this.calm);

    this.root = document.createElement('div');
    this.root.className = 'xaos';
    o.container.append(this.root);
    const r = new WebGLRenderer({ antialias: false, alpha: false, depth: false, stencil: false, powerPreference: 'high-performance', preserveDrawingBuffer: o.autoplay === false });
    this.renderer = r;
    r.outputColorSpace = LinearSRGBColorSpace;
    r.autoClear = false;
    r.setPixelRatio(1);
    r.domElement.setAttribute('aria-hidden', 'true');
    this.root.append(r.domElement);
    this.quality = pickQuality(r, o.quality ?? 'auto');
    this.governor = new Governor(this.quality.tier === 'high' ? 0.5 : 0.6);
    this.rig = new CameraRig(this.camera);
    this.equip();
    performance.mark('xaos equipped');

    this.control = new EnterControl(this.root, () => this.enter());
    this.pointer = new Pointer(this.root);
    this.resize();
    addEventListener(
      'resize',
      () => {
        this.resize();
        if (this.phase !== 'dark' && !this.lost) this.draw();
      },
      { signal: this.abort.signal },
    );
    document.addEventListener('visibilitychange', () => this.visibility(), { signal: this.abort.signal });
    // Browsers allow sound only after a gesture: the first one anywhere wakes the room.
    for (const n of ['pointerdown', 'keydown', 'touchend'] as const) addEventListener(n, () => this.wake(), { signal: this.abort.signal, passive: true });
    r.domElement.addEventListener('webglcontextlost', (e) => this.lose(e), { signal: this.abort.signal });
    r.domElement.addEventListener('webglcontextrestored', () => this.recover(), { signal: this.abort.signal });

    this.ready = this.attempt();
    // Second in the worker's queue: nobody can hear it before they have clicked.
    void this.workshop.sound().then((b) => this.speakers.load(b));
    this.speakers.ready((ctx, bank) => {
      if (this.disposed || o.skip) return;
      this.audio = new EntranceAudio(ctx, bank);
      this.audio.start(ctx.currentTime + 0.02);
    });
    if (o.autoplay !== false) {
      this.last = performance.now();
      this.raf = requestAnimationFrame(this.loop);
    }
  }

  /* -------------------------------------------------------------- building */

  /** Enough of the scene to show dust in the dark while the rest is being forged. */
  private equip(): void {
    const { shared, quality: q, renderer: r } = this;
    this.textures = bakeWorldTextures(r, q.texture, q.anisotropy);
    shared.tNoise.value = this.textures.noise;
    this.unlit.volume.needsUpdate = this.unlit.map.needsUpdate = true;
    shared.tVolume.value = this.unlit.volume;
    shared.tLightmap.value = this.unlit.map;
    this.pipeline = new Pipeline(r, shared, this.metal, this.textures.noise, q);
    this.dust = new Dust(shared, this.metal, { uWind: propUniforms.uWind }, q.dust);
    this.sparks = new Sparks(shared);
    this.scene.add(this.dust.mesh, this.sparks.mesh);
  }

  /** The rest of the scene, still in the dark. */
  private furnish(): World {
    const { renderer: r, quality: q, shared } = this;
    const charts = buildCharts();
    const set = buildSet(charts, { lightmapScale: q.lightmapScale, floorMap: q.floorMap, anisotropy: q.anisotropy });
    const garage = new Garage(shared, this.textures, set);
    const sculpture = new Sculpture(r, shared, this.metal, { probeSize: q.probe, selfSteps: q.selfSteps, haze: q.haze, subsamples: q.subsamples });
    const debris = new Debris(shared, this.metal, q.debris);
    const baker = new LightBaker(r, charts, { scale: q.lightmapScale, passes: q.bakePasses, volume: q.volume });
    const metal = new Group();
    metal.add(sculpture.mesh, sculpture.shards, debris.group);
    garage.root.add(metal);
    return { charts, set, garage, sculpture, debris, baker, metal };
  }

  /** Everything that lives on the GPU. */
  private strip(): void {
    const w = this.world;
    if (w) {
      this.scene.remove(w.garage.root);
      [w.garage, w.sculpture, w.debris, w.baker].forEach((d) => d.dispose());
      disposeSet(w.set);
      this.world = null;
    }
    this.warm = false;
    this.scene.remove(this.dust.mesh, this.sparks.mesh);
    [this.dust, this.sparks, this.pipeline, this.textures].forEach((d) => d.dispose());
  }

  /** Phones take the GPU away from pages in the background, and everything on it. */
  private lose(e: Event): void {
    e.preventDefault();
    this.lost = true;
    this.builds++;
    if (this.phase === 'leaving') this.finish();
    this.strip();
  }

  private recover(): void {
    this.lost = false;
    this.equip();
    this.resize();
    // After the exit there is nothing to show; replay() will find that it has to forge again.
    if (this.phase === 'dark') this.portrait = null;
    else this.rebuild();
  }

  /** Lights out, forge again, lights on. Without the approach if the visitor has already had it. */
  private rebuild(): void {
    if (this.world) this.scene.remove(this.world.garage.root);
    if (this.phase === 'idle') this.relight = 0;
    this.phase = 'forging';
    this.idle = 0;
    this.t = 0;
    void this.attempt();
  }

  /** Whatever happens to the picture, the way in has to appear. */
  private async attempt(): Promise<void> {
    try {
      await this.build();
    } catch (e) {
      if (this.disposed) return;
      console.error('XAOS: could not build the garage.', e);
      this.builds++;
      if (this.world) this.scene.remove(this.world.garage.root);
      this.world = null;
      this.start();
    }
  }

  /**
   * Forges the lettering, solves the light and gets every shader through its first
   * draw, while there is only dust to see. Whatever can overlap does: the metal is
   * forged in a worker while the driver compiles on its own threads.
   */
  private async build(): Promise<void> {
    const { renderer: r, quality: q, shared, camera } = this;
    const run = ++this.builds;
    const stale = (): boolean => this.disposed || run !== this.builds;
    const portrait = (this.portrait = isPortrait(camera.aspect));
    const centre: [number, number] = [0, portrait ? 2.5 : 2.05];
    const forging = this.workshop.forge({
      lockup: portrait ? LOCKUP_STACK : LOCKUP_LINE,
      centre,
      texels: q.texels,
      meshCell: q.meshCell,
      shardCell: q.shardCell,
      pieces: q.pieces,
    });
    await breathe();
    if (stale()) return;
    const w = (this.world ??= this.furnish());
    const { garage, sculpture, debris, baker } = w;
    if (this.o.skip) {
      const data = await forging;
      if (stale()) return;
      sculpture.pour(r, data);
      this.finish();
      return;
    }
    const draws: Draw[] = [
      ...garage.draws,
      ...sculpture.draws,
      ...debris.draws,
      { mesh: this.dust.mesh, variant: 'BEAUTY', material: this.dust.material },
      { mesh: this.sparks.mesh, variant: 'BEAUTY', material: this.sparks.material },
    ];
    // The solver first: everything else waits for the light.
    if (!this.warm) startCompiling(r, baker.materials);
    const data = await forging;
    for (const m of baker.materials) await compiled(r, m, stale);
    if (stale()) return;
    performance.mark('xaos forged');
    sculpture.pour(r, data);
    debris.scatter(data);
    if (!this.warm) startCompiling(r, [...draws.map((d) => d.material), ...this.pipeline.materials]);
    const mask = Sculpture.mask(data);
    baker.begin(mask);
    const [solved, rehearsed] = await Promise.all([this.lighten(baker, stale), this.warm || this.rehearse(draws, stale)]);
    mask.texture.dispose();
    if (!solved || !rehearsed || stale()) return;
    shared.tVolume.value = baker.volume.texture;
    shared.tLightmap.value = baker.lightmap;

    // Photograph the empty garage for the chrome.
    garage.setPass('PROBE');
    w.metal.visible = false;
    garage.root.updateMatrixWorld(true);
    sculpture.captureProbe(r, garage.root, shared, new Vector3(centre[0], centre[1], 0.5));
    w.metal.visible = true;
    (this.metal['uBlast']!.value as Vector3).set(0.15, centre[1] - 0.1, -0.75);
    sculpture.setBroken(false);
    this.scene.add(garage.root);
    if (!this.warm && this.o.autoplay !== false) this.calibrate();
    this.warm = true;
    performance.mark('xaos ready');
    this.start();
  }

  private async lighten(baker: LightBaker, stale: () => boolean): Promise<boolean> {
    const done = await solve(this.renderer, baker, stale);
    performance.mark('xaos lit');
    return done;
  }

  private async rehearse(draws: Draw[], stale: () => boolean): Promise<boolean> {
    const { renderer: r, camera } = this;
    const done = await rehearse(r, draws, stale, (mesh, variant) => {
      if (variant === 'PROBE') {
        r.setRenderTarget(this.world!.sculpture.probe, 0);
        r.render(mesh, camera);
      } else this.pipeline.warm(mesh, camera, variant);
    });
    for (const m of this.pipeline.materials) await compiled(r, m, stale);
    performance.mark('xaos compiled');
    return done && !stale();
  }

  /** Times a few whole frames in the dark, so the opening starts at a resolution this GPU can hold. */
  private calibrate(): void {
    const gl = this.renderer.getContext();
    const pixel = new Uint8Array(4);
    const time = (frames: number): number => {
      const t = performance.now();
      for (let i = 0; i < frames; i++) this.pipeline.render(this.scene, this.camera, { setPass: (v) => this.setPass(v) }, this.world!.garage.root, this.grade, this.rig.vanishing);
      gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, pixel);
      return (performance.now() - t) / frames;
    };
    // The first one still finds something to do for the first time.
    time(1);
    const t = performance.now();
    let best = Infinity;
    // A GPU that has been idling needs a moment to wake up: take the best of a few.
    do best = Math.min(best, time(3));
    while (performance.now() - t < 160);
    if (this.governor.aim(best)) this.resize();
  }

  private start(): void {
    // The dark beginning has been playing since the page opened.
    this.phase = 'opening';
    this.shown = 0;
    this.governor.reset();
    if (this.relight >= 0) {
      // Rebuilt after the screen was turned: skip the approach, just bring the lights back.
      this.t = OPENING;
      this.phase = 'idle';
      this.relight = 0;
    }
  }

  private setPass(v: 'BEAUTY' | 'REFLECTION'): void {
    const w = this.world;
    if (!w) return;
    w.garage.setPass(v);
    w.sculpture.setVariant(v);
    w.debris.setVariant(v);
    this.dust.mesh.visible = v === 'BEAUTY';
  }

  /* -------------------------------------------------------------- running */

  private readonly loop = (now: number): void => {
    this.raf = requestAnimationFrame(this.loop);
    const ms = now - this.last;
    // Every other frame on a 120 Hz screen: a steady 60 looks better than whatever is left of 120.
    if (ms < 9.5) return;
    this.last = now;
    // After a hiccup, carry on where we were. Except during the exit, which has to keep up with its sound.
    // Resizing wipes the canvas, so it has to come before the frame is drawn.
    if (this.phase !== 'forging' && this.governor.sample(ms)) this.resize();
    this.step(Math.min(ms, this.phase === 'leaving' ? 500 : 60) / 1000);
  };

  /** Advances the scene by dt seconds and draws it. */
  step(dt: number): void {
    if (this.disposed) return;
    this.advance(dt);
    if (this.phase !== 'dark' && !this.lost) this.draw();
  }

  /** Runs the clock without drawing. */
  skip(seconds: number, dt = 1 / 60): void {
    for (let s = 0; s < seconds - 1e-6; s += dt) this.advance(Math.min(dt, seconds - s));
  }

  private advance(dt: number): void {
    const { shared, metal, grade, rig } = this;
    this.clock += dt;
    let x: Exit | null = null;
    if (this.phase === 'leaving') {
      this.exit += dt;
      x = exitState(this.exit, this.calm);
    }
    const rate = x ? x.time : this.calm ? 0.45 : 1;
    const step = dt * rate;
    // The opening runs on the wall clock even when motion is reduced.
    const wasOpening = this.phase === 'opening';
    this.t += wasOpening ? dt : step;
    if (this.phase === 'forging') this.t = Math.min(this.t, DARK);
    else this.shown += dt;
    if (this.phase === 'idle') this.idle += dt;
    if (wasOpening && this.t >= OPENING) {
      this.phase = 'idle';
      this.idle = 0;
      this.events.reset(0);
      this.o.onIdle?.();
    }
    if (this.phase === 'idle') this.events.poll(this.idle, (e) => this.happen(e));
    const t = this.t;

    /* Attention on the control unsettles the metal. */
    const want = this.control.attention && (this.phase === 'idle' || wasOpening) ? 1 : 0;
    this.hover += (want - this.hover) * (1 - Math.exp(-dt * (want ? 2.6 : 1.5)));
    const h = this.hover;

    this.light = this.lights(t, x);
    const l = this.light;
    const dim = 1 - 0.3 * h - (this.calm ? 0 : 0.07 * h * Math.max(0, noise1(this.clock * 11, 21)));
    for (let i = 0; i < 4; i++) shared.uGroup.value[i]!.copy(COLOUR[i]!).multiplyScalar(l.level[i]! * POWER[i]! * dim);
    propUniforms.uStrike.value = l.strike;
    propUniforms.uCathode.value = l.cathode;

    /* The travelling light: once in the opening, now and then afterwards. */
    const s = openingSweep(t);
    let sx = s.x;
    let si = s.intensity * 330;
    const since = this.idle - this.sweepAt;
    if (this.phase === 'idle' && since < 5.2) {
      const k = since / 5.2;
      sx = this.sweepDir * lerp(-8, 8, k);
      si = 150 * smoothstep(0, 0.3, k) * smoothstep(1, 0.7, k);
    }
    shared.uSweep.value = this.calm && this.phase === 'idle' ? 0 : si * (x ? x.light : 1);
    shared.uSweepPos.value.set(sx, 2.35, 14.8);
    shared.uSweepDir.value.set(sx * 0.012, 0, -1).normalize();

    const arc = this.idle - this.arcAt;
    shared.uArc.value = this.phase === 'idle' && arc < 0.42 ? 9 * Math.exp(-arc / 0.09) * (0.6 + 0.4 * noise1(this.clock * 50, 3)) + (arc > 0.17 && arc < 0.23 ? 5 : 0) : 0;
    this.sparks.update(step);

    /* Air. */
    const gust = this.idle - this.gust;
    propUniforms.uWind.value = 0.8 + 0.5 * noise1(t * 0.05, 14) + 2.2 * (gust < 9 ? Math.exp(-(((gust - 2.5) / 2) ** 2)) : 0);
    shared.uFog.value = 0.0235 * (1 + 0.16 * noise1(t * 0.031, 15)) * lerp(1.25, 1, smoothstep(0, 6, t));
    shared.uTime.value = t + 40;
    const fall = this.dust.uniforms['uFall']!;
    if ((fall.value as number) >= 0) fall.value = (fall.value as number) + step;
    if ((fall.value as number) > 12) fall.value = -1;
    this.pipeline.fog.fall.value = fall.value as number;
    this.dust.uniforms['uGlow']!.value = this.phase === 'forging' ? smoothstep(0.1, 1.4, this.clock) : openingDust(t) * (x ? x.light : 1);

    this.dripping(step);

    /* Metal. */
    metal['uFlowTime']!.value = (metal['uFlowTime']!.value as number) + step * (1 + 2.2 * h + (x ? 2 * x.unrest : 0));
    metal['uUnrest']!.value = x ? Math.max(h * 0.8, x.unrest) : h * 0.8;
    metal['uPull']!.value = x ? Math.max(x.pull, 0.2 * h * (1 - x.pull)) : 0.2 * h;
    metal['uPresence']!.value = openingPresence(t);
    metal['uCrack']!.value = x?.crack ?? 0;
    metal['uBurst']!.value = x?.burst ?? 0;
    metal['uSculptureShadow']!.value = x ? Math.max(0, 1 - x.burst * 5) : 1;
    const w = this.world;
    if (w) {
      w.sculpture.setBroken(x?.broken ?? false);
      // Enormous and heavy: it turns by a degree or two and takes its time.
      const calm = this.calm ? 0.3 : 1;
      for (const m of [w.sculpture.mesh, w.sculpture.shards]) {
        m.rotation.set(calm * 0.010 * noise1(t * 0.061, 31), calm * (0.034 * noise1(t * 0.047, 32) + 0.05 * this.pointer.x), calm * 0.006 * noise1(t * 0.053, 33));
        m.position.set(0, calm * 0.028 * noise1(t * 0.089, 34), 0);
        const squeeze = 1 - 0.045 * (x && x.burst === 0 ? x.pull : 0) + 0.004 * h * noise1(t * 2.3, 35);
        m.scale.setScalar(squeeze);
        // Scale about the middle of the lettering, not the floor.
        m.position.y += (1 - squeeze) * 2.05;
      }
    }

    /* Camera. */
    this.pointer.update(dt, matchMedia('(pointer: coarse)').matches);
    const live = this.calm ? 0 : smoothstep(3.5, OPENING, t);
    rig.update({
      time: t,
      dolly: this.phase === 'forging' ? 0 : this.calm ? 1 : openingDolly(t),
      drift: this.calm ? 0 : lerp(0.35, 1, live),
      px: this.calm || x ? this.pointer.x * (this.calm ? 0 : 1 - (x?.travel ?? 0)) : this.pointer.x,
      py: this.calm ? 0 : this.pointer.y,
      shake: (x?.shake ?? 0) + (this.phase === 'idle' && !this.calm ? this.tremor() : 0),
      travel: x?.travel ?? 0,
    });
    (this.dust.uniforms['uCamVel']!.value as Vector3).copy(rig.velocity).multiplyScalar(dt > 0 ? Math.min(1, 0.011 / dt) : 0);
    this.dust.uniforms['uFocus']!.value = Math.max(2, this.camera.position.z);

    /* Print. */
    grade.exposure = 3.3 * lerp(1.1, 1, smoothstep(2, 6, t));
    grade.fade = x?.fade ?? 1;
    grade.rush = x?.rush ?? 0;
    grade.warp = (x?.warp ?? 0) + 0.012 * h * (1 + noise1(this.clock * 3, 22));
    grade.gravity = (x ? x.gravity : 1) * (1 + 1.6 * h) * smoothstep(1, 4, t);
    grade.shock = x && x.shock >= 0 ? x.shock : -1;
    grade.bloom = 1 + (x ? x.flash : 0);

    this.control.show((this.phase === 'idle' || wasOpening ? openingControl(t) : 0) * lerp(0.62, 0.95, clamp01(l.level[0] * 0.5 + l.level[3] * 0.5)) * (this.relight >= 0 ? smoothstep(1.2, 2.4, this.idle) : 1));

    const a: { light: number; strike: number; hover: number } = { light: l.level[0], strike: l.strike, hover: h };
    if (this.audio) this.audio.frame(a, this.audio.ctx.currentTime);
    if (this.o.autoplay === false) this.lightLog.push({ t: this.clock, ...a });

    if (x && this.exit >= LEAVING) this.finish();
  }

  private lights(t: number, x: Exit | null): Light {
    const l = openingLight(t, this.calm);
    if (this.phase === 'idle' || x) {
      const i = this.idle;
      let a = 0.97 + 0.03 * noise1(this.clock * 7, 41);
      let strike = 1;
      let cathode = 0;
      // Short stutters.
      for (const f of this.falter) {
        const d = i - f;
        if (d >= 0 && d < 0.3) a *= d < 0.045 ? 0.12 : d < 0.12 ? 0.7 : lerp(0.45, 1, (d - 0.12) / 0.18);
      }
      // A real failure: dark, then the starter has to try again.
      const d = i - this.outage.at;
      if (d >= 0 && d < this.outage.length + 1.6) {
        const e = d - this.outage.length;
        if (e < 0) {
          a = 0.03 * Math.exp(-d / 0.25);
          cathode = smoothstep(this.outage.length - 1.3, this.outage.length - 0.7, d) * (0.7 + 0.3 * noise1(this.clock * 9, 2));
          const k = this.outage.length - d;
          if (k < 0.62 && k > 0.52) a = 0.5;
          strike = 0.2;
        } else {
          a = lerp(0.5, 1, smoothstep(0.1, 1.5, e));
          strike = smoothstep(0, 1.4, e);
          cathode = 1 - smoothstep(0, 0.8, e);
        }
      }
      l.level[0] = a * 0.96;
      l.strike = strike;
      l.cathode = cathode;
      const k = i - this.keydip;
      l.level[3] = k >= 0 && k < 0.8 ? (k < 0.06 ? 0.3 : k < 0.15 ? 0.75 : k < 0.2 ? 0.4 : lerp(0.7, 1, (k - 0.2) / 0.6)) : 1;
      l.level[2] = 0.86 + 0.14 * noise1(this.clock * 0.6, 43);
      l.level[1] = 1 + 0.12 * noise1(this.clock * 0.11, 44);
    }
    // Nothing snaps into view when a build finishes.
    const k = this.relight >= 0 ? smoothstep(0.2, 2.6, this.idle) : smoothstep(0, 0.5, this.shown);
    if (k < 1) l.level = [l.level[0] * k, l.level[1] * k, l.level[2] * k, l.level[3] * k];
    if (x) {
      const f = 1 + 1.3 * x.flash;
      l.level = [l.level[0] * x.light * f, l.level[1] * x.light, l.level[2] * Math.min(1, x.light * 1.3), l.level[3] * x.light * f];
    }
    return l;
  }

  private tremor(): number {
    const f = this.dust.uniforms['uFall']!.value as number;
    return f >= 0 && f < 3 ? 0.16 * smoothstep(0, 0.2, f) * Math.exp(-f / 0.8) : 0;
  }

  private happen(e: AmbientEvent): void {
    const i = this.idle;
    const { rnd } = this;
    switch (e.kind) {
      case 'falter': {
        const n = e.force > 0.7 ? 3 : e.force > 0.35 ? 2 : 1;
        this.falter = [i];
        // At least 0.35 s apart: never more than three dips a second.
        for (let k = 1; k < n; k++) this.falter.push(this.falter[k - 1]! + range(rnd, 0.35, 0.7));
        break;
      }
      case 'outage':
        this.outage = { at: i, length: 1.5 + 2.2 * e.force };
        break;
      case 'keydip':
        this.keydip = i;
        break;
      case 'passing':
        this.sweepAt = i + 0.6;
        this.sweepDir = e.seed > 0.5 ? 1 : -1;
        break;
      case 'arc': {
        // The bare end of one of the cables by the breach.
        const p = e.seed > 0.5 ? new Vector3(-2.35 + 0.1, 2.88, -3.15) : new Vector3(2.95, 2.5, -3.1);
        this.sparks.fire(p, this.shared);
        this.arcAt = i;
        break;
      }
      case 'gust':
        this.gust = i;
        break;
      case 'dustfall':
        this.dust.uniforms['uFall']!.value = 0;
        break;
      case 'waterdrop':
        this.ripple(range(rnd, -3.4, 3.4), range(rnd, 2.6, 9), 0.35 + 0.4 * e.force);
        break;
      case 'drip': {
        const tips = this.world?.sculpture.tips ?? [];
        if (tips.length && !this.drop) this.drop = { at: 0, tip: tips[Math.floor(e.seed * tips.length)]!, from: new Vector3(), size: 0.012 + 0.008 * e.force };
        // The sound belongs to the landing, not the forming.
        return;
      }
      default:
        break;
    }
    this.sound(e);
  }

  private sound(e: AmbientEvent): void {
    this.cues.push({ t: this.clock, event: e });
    if (this.audio) this.audio.event(e, this.audio.ctx.currentTime + 0.01);
  }

  /** A bead gathers at a tip, lets go, falls, and the water answers. */
  private dripping(dt: number): void {
    const d = this.drop;
    const w = this.world;
    if (!d || !w) return;
    d.at += dt;
    const grow = 2.4;
    if (d.at < grow) d.from.copy(d.tip).applyMatrix4(w.sculpture.mesh.matrix);
    const p = d.from.clone();
    if (d.at < grow) {
      const k = smoothstep(0, grow, d.at);
      p.y -= d.size * (0.4 + 0.9 * k * k);
      w.debris.setDrop(p, d.size * (0.25 + 0.75 * k), 1 + 0.5 * k * k);
      return;
    }
    const f = d.at - grow;
    p.y -= d.size * 1.3 + 4.9 * f * f;
    if (p.y > 0.01) {
      w.debris.setDrop(p, d.size, 1 + Math.min(1.2, f * 2.2));
      return;
    }
    w.debris.setDrop(null);
    this.ripple(p.x, p.z, 1);
    this.sound({ kind: 'drip', force: 0.6, seed: 0 });
    this.drop = null;
  }

  private ripple(x: number, z: number, strength: number): void {
    (floorUniforms.uRipple.value[this.rippleIndex] as Vector4).set(x, z, this.shared.uTime.value, strength);
    this.rippleIndex = (this.rippleIndex + 1) % RIPPLES;
  }

  private draw(): void {
    const pixel = [1 / this.pipeline.width, 1 / this.pipeline.height];
    this.dust.uniforms['uPixel']!.value = pixel;
    this.sparks.uniforms['uPixel']!.value = pixel;
    if (this.world && this.phase !== 'forging') this.pipeline.render(this.scene, this.camera, { setPass: (v) => this.setPass(v) }, this.world.garage.root, this.grade, this.rig.vanishing);
    else this.pipeline.renderBare(this.scene, this.camera, this.grade);
  }

  /* -------------------------------------------------------------- leaving */

  enter(): void {
    if (this.phase !== 'idle' && !(this.phase === 'opening' && openingControl(this.t) > 0.2)) return;
    this.wake();
    if (this.phase === 'opening') this.idle = 0;
    this.phase = 'leaving';
    this.exit = 0;
    this.drop = null;
    this.world?.debris.setDrop(null);
    this.control.show(0);
    this.cues.push({ t: this.clock, leave: true });
    if (this.o.autoplay !== false && !this.calm) {
      // The flight costs a third more per pixel, and nobody counts pixels in a blur.
      this.thin = 0.85;
      this.resize();
      this.draw();
    }
    if (this.audio) this.audio.leave(this.audio.ctx.currentTime + 0.01, this.calm);
    this.o.onEnter?.();
  }

  private finish(): void {
    this.phase = 'dark';
    const r = this.renderer;
    r.setRenderTarget(null);
    r.setClearColor(0x000000, 1);
    r.clear();
    this.o.onComplete?.({ audio: this.audio, speakers: this.speakers, takeHouse: () => this.moveOut() });
  }

  /** What the next chapter could already start preparing with. It still belongs to the entrance. */
  get house(): House | null {
    const w = this.world;
    const shards = w?.sculpture.pieces;
    if (!w || !shards || this.lost || this.disposed) return null;
    const { root, renderer, quality, governor, textures, metal } = this;
    const { charts, set, sculpture } = w;
    return {
      root,
      renderer,
      quality,
      governor,
      textures,
      charts,
      set,
      metal,
      shards,
      dispose: () => {
        [sculpture.relief, textures].forEach((d) => d.dispose());
        disposeSet(set);
        renderer.dispose();
        root.remove();
      },
    };
  }

  private moveOut(): House | null {
    const { house, world: w } = this;
    if (!house || !w) return null;
    this.leave();
    this.scene.clear();
    [w.garage, w.debris, w.baker, this.dust, this.sparks, this.pipeline].forEach((d) => d.dispose());
    w.sculpture.retire();
    this.world = null;
    return house;
  }

  /** Back to black, from the top. For development, or for a visitor who returns. */
  replay(): void {
    if (this.phase === 'forging') return;
    this.phase = 'opening';
    this.thin = 1;
    this.resize();
    this.t = 0;
    this.exit = 0;
    this.idle = 0;
    this.hover = 0;
    this.relight = -1;
    this.falter = [];
    this.outage.at = this.keydip = this.sweepAt = this.arcAt = this.gust = -99;
    this.dust.uniforms['uFall']!.value = -1;
    this.rig.cut();
    this.world?.sculpture.setBroken(false);
    if (this.audio) this.audio.reset(this.audio.ctx.currentTime);
    // Turned since the lettering was forged.
    if (this.portrait !== isPortrait(this.camera.aspect)) this.rebuild();
  }

  /** Jumps to a moment of the opening. Development only. */
  seek(t: number): void {
    this.replay();
    this.t = t;
    this.shown = 9;
    this.rig.cut();
  }

  /* -------------------------------------------------------------- housekeeping */

  /** Any gesture. */
  private wake(): void {
    if (this.o.autoplay !== false) this.speakers.wake();
  }

  private visibility(): void {
    this.speakers.hush(document.hidden);
    if (!document.hidden) {
      this.last = performance.now();
      this.governor.reset();
    }
  }

  resize(): void {
    const w = Math.max(1, this.root.clientWidth);
    const h = Math.max(1, this.root.clientHeight);
    const q = this.quality;
    const dpr = Math.min(devicePixelRatio || 1, q.maxDpr);
    const k = Math.min(1, Math.sqrt(q.maxPixels / (w * h * dpr * dpr))) * this.governor.scale * this.thin;
    const pw = Math.round(w * dpr * k);
    const ph = Math.round(h * dpr * k);
    this.renderer.setSize(pw, ph, false);
    this.pipeline.setSize(pw, ph);
    this.rig.resize(w / h);
    // The phone was turned: the lettering has to be recast for the new shape.
    if (this.portrait !== null && this.portrait !== isPortrait(w / h) && this.phase !== 'leaving' && this.phase !== 'dark') this.rebuild();
  }

  /** Stops listening and running. The GPU is somebody else's business. */
  private leave(): void {
    this.disposed = true;
    cancelAnimationFrame(this.raf);
    this.abort.abort();
    this.control.dispose();
    this.pointer.dispose();
    this.workshop.dispose();
  }

  dispose(): void {
    if (this.disposed) return;
    this.leave();
    this.strip();
    this.renderer.dispose();
    this.root.remove();
    // Once the screen has gone black, the sound belongs to the next chapter.
    if (this.phase !== 'dark') this.speakers.close();
  }
}

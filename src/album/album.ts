import type { CanvasTexture, Mesh, PerspectiveCamera } from 'three';
import { BufferGeometry, DataTexture } from 'three';
import type { House } from '../entrance/entrance.ts';
import type { Uniforms } from '../garage/core/gpu.ts';
import { lerp, smoothstep } from '../garage/core/random.ts';
import type { SharedUniforms } from '../garage/glsl/lit.ts';
import type { Garage } from '../garage/world/garage.ts';
import type { Tripod } from '../screening/camera.ts';
import { follow } from '../screening/film.ts';
import type { View } from '../screening/shot.ts';
import { composeWall, onWall, WALL } from './page.ts';
import type { Row, WallShot } from './page.ts';
import { firstLook, Torch, wander } from './torch.ts';
import { List } from './ui/list.ts';
import { createWallMaterials, paintWall, ROWS, wallGeometry } from './wall.ts';

/** Seconds after the cloth: the torch comes on, and has been down the whole list. */
export const TORCH_ON = 0.62;
const LOOK = 3.4;
/** Candela, more or less. */
const STRENGTH = 78;
/** What the paint gives back of its own accord. */
const REST = 0.225;

export interface AlbumFrame {
  /** Seconds, slower with reduced motion. */
  t: number;
  /** We are behind the cloth. */
  inside: boolean;
  /** And have stopped walking. */
  still: boolean;
  calm: boolean;
  iris: number;
  camera: PerspectiveCamera;
}

/**
 * The wall behind the sheet with the album on it: eleven tracks in stencilled paint, a
 * torch to read them by, and a link to Spotify on every one.
 */
export class Album {
  shot: WallShot;
  readonly list: List;
  readonly torch: Torch;
  private readonly uniforms: Uniforms;
  private readonly mesh: Mesh;
  private readonly blank = new DataTexture(new Uint8Array([0, 0, 0, 0]), 1, 1);
  private paint: CanvasTexture | null = null;
  private readonly abort = new AbortController();
  /** Where the pointer is, in pixels, once it has moved in here. When a finger last said so. */
  private pointer: [number, number] | null = null;
  private listening = false;
  private touched = -1e3;
  private finger = false;
  private down = false;
  private clock = 0;
  /** Seconds in here, this time. */
  private since = 0;
  /** The list has been looked at before. */
  private known = false;
  private wasOn = false;
  private spoken = -1;

  constructor(
    private readonly house: House,
    shared: SharedUniforms,
    garage: Garage,
    root: HTMLElement,
    onBack: (byKey: boolean) => void,
    /** The torch was switched, or found another row. */
    private readonly onSound: (what: 'on' | 'off' | 'row', row: number) => void,
  ) {
    this.blank.needsUpdate = true;
    this.uniforms = {
      tWall: { value: this.blank },
      uRow: { value: new Array<number>(ROWS).fill(0) },
      uSeen: { value: new Array<number>(ROWS).fill(0) },
      uRest: { value: 0 },
    };
    this.torch = new Torch(shared);
    this.shot = composeWall(Math.max(1, root.clientWidth), Math.max(1, root.clientHeight));
    this.mesh = garage.add(new BufferGeometry(), createWallMaterials(shared, house.textures, this.uniforms), 3);
    this.list = new List(root, onBack);
    const { signal } = this.abort;
    const move = (e: PointerEvent): void => {
      this.finger = e.pointerType === 'touch';
      if (this.finger) this.down = e.type !== 'pointerup' && e.type !== 'pointercancel';
      if (!this.listening) return;
      const box = root.getBoundingClientRect();
      this.point(e.clientX - box.left, e.clientY - box.top);
    };
    for (const n of ['pointermove', 'pointerdown', 'pointerup', 'pointercancel'] as const) addEventListener(n, move, { signal, passive: true });
    document.documentElement.addEventListener('pointerleave', () => (this.pointer = null), { signal, passive: true });
  }

  compose(width: number, height: number): void {
    this.shot = composeWall(width, height);
  }

  /** Somebody takes the torch and points it there. Pixels. */
  point(x: number, y: number): void {
    this.pointer = [x, y];
    this.touched = this.clock;
  }

  /** Paints the wall for the shape the page has now. */
  lay(): void {
    const { quality: q, charts } = this.house;
    this.paint?.dispose();
    this.paint = paintWall(this.shot, q.tier === 'low' ? 1024 : 2048, Math.max(4, q.anisotropy));
    this.uniforms['tWall']!.value = this.paint;
    this.mesh.geometry.dispose();
    this.mesh.geometry = wallGeometry(this.shot, charts, q.lightmapScale);
  }

  /** From the cloth to where we stop. */
  view(k: number): View {
    const { start, rest } = this.shot;
    const e = 1 - Math.pow(1 - k, 3);
    return { ...rest, distance: lerp(start.distance, rest.distance, e) };
  }

  private middleOf(r: Row): [number, number] {
    // The light goes on the title, not on the middle of an empty line.
    const title = r.lines[Math.min(1, r.lines.length - 1)]!;
    return onWall(this.shot, title.x + Math.min(r.w * 0.3, title.cap * 5), title.y + title.cap / 2);
  }

  update(dt: number, f: AlbumFrame): void {
    this.clock += dt;
    const { shot, list, torch, uniforms } = this;
    this.since = f.inside ? this.since + dt : 0;
    // The click that led here says nothing about where to look. The next movement does.
    this.listening = f.still;
    if (!f.still) this.pointer = null;
    const on = f.inside && this.since > (f.calm ? 0.05 : TORCH_ON);
    if (on !== this.wasOn) {
      this.wasOn = on;
      this.onSound(on ? 'on' : 'off', -1);
      if (!on && this.since === 0) this.known = true;
    }

    /* Where is it pointing? */
    const tracks = shot.rows.slice(0, -1);
    const [x0, y1] = onWall(shot, Math.min(...tracks.map((r) => r.lines[0]!.x)), tracks[0]!.y + tracks[0]!.h / 2);
    const [x1, y0] = onWall(shot, Math.max(...tracks.map((r) => r.x + r.w * 0.82)), tracks[tracks.length - 1]!.y + tracks[0]!.h / 2);
    // The row under the finger, and for a moment after it has been lifted.
    if (this.finger && this.pointer) {
      const [px, py] = this.pointer;
      const held = this.down || this.clock - this.touched < 0.7;
      list.over = held ? shot.rows.findIndex((r) => px >= r.x && px <= r.x + r.w && py >= r.y && py < r.y + r.h) : -1;
    }
    const row = list.focus >= 0 ? list.focus : list.over;
    const looking = !this.known && this.since < TORCH_ON + LOOK;
    let to: readonly [number, number];
    let lag = 0.16;
    if (list.focus >= 0) to = this.middleOf(shot.rows[list.focus]!);
    else if (this.pointer && (!this.finger || this.clock - this.touched < 3.5)) {
      to = onWall(shot, ...this.pointer);
      lag = this.finger ? 0.24 : 0.13;
    } else if (f.calm) to = [lerp(x0, x1, 0.42), lerp(y0, y1, 0.55)];
    else if (looking) {
      to = firstLook((this.since - TORCH_ON) / LOOK, y1, y0, x0, x1);
      lag = 0.1;
    } else {
      to = wander(f.t, y1, y0, x0, x1);
      lag = 1.6;
    }
    if (!f.inside) torch.put(lerp(x0, x1, 0.2), y1 + 0.2);
    const width = shot.portrait ? 0.9 : 1.12;
    torch.update(f.inside ? dt : 1, { on, to, lag, width, strength: STRENGTH, t: f.t, steady: f.calm, eye: f.camera.position, wall: WALL.z });

    /* What has it found? */
    const seen = uniforms['uSeen']!.value as number[];
    const lit = uniforms['uRow']!.value as number[];
    shot.rows.forEach((r, i) => {
      const [, y] = onWall(shot, 0, r.y + r.h / 2);
      const found = this.known || (torch.lit && (Math.abs(y - torch.at[1]) < width * 0.55 || this.since > TORCH_ON + LOOK));
      seen[i] = follow(seen[i]!, found || (f.calm && f.inside) ? 1 : seen[i]! > 0.5 ? 1 : 0, dt, { up: 0.3, down: 0.3 });
      lit[i] = follow(lit[i]!, i === row && torch.lit ? 1 : 0, dt, { up: 0.07, down: 0.3 });
    });
    if (row !== this.spoken) {
      this.spoken = row;
      if (row >= 0) this.onSound('row', row);
    }
    // The eye gets used to the dark, the lettering should not notice.
    uniforms['uRest']!.value = f.inside ? (REST * smoothstep(0, 0.4, this.since)) / f.iris : 0;
    list.show(f.inside && f.still);
  }

  /** Keeps the links on top of the paint. */
  overlay(tripod: Tripod, width: number, height: number): void {
    const { shot } = this;
    this.list.cover(shot.rows, (r) => {
      const a = tripod.onPage(...onWall(shot, r.x, r.y), WALL.z);
      const b = tripod.onPage(...onWall(shot, r.x + r.w, r.y + r.h), WALL.z);
      return { x: a[0] * width, y: a[1] * height, w: (b[0] - a[0]) * width, h: (b[1] - a[1]) * height };
    });
  }

  dispose(): void {
    this.abort.abort();
    this.list.dispose();
    this.paint?.dispose();
    this.blank.dispose();
    this.mesh.geometry.dispose();
  }
}

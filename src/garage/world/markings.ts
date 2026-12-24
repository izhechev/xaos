import { CanvasTexture, CustomBlending, LinearFilter, LinearMipmapLinearFilter, NoColorSpace, OneFactor, OneMinusSrcAlphaFactor, SrcAlphaFactor, Vector3, ZeroFactor } from 'three';
import type { BufferGeometry, RawShaderMaterial } from 'three';
import { mulberry32, range } from '../core/random.ts';
import type { Rng } from '../core/random.ts';
import { rawMaterial } from '../core/gpu.ts';
import { LIT_FRAG, passUniform } from '../glsl/lit.ts';
import type { SharedUniforms, Variant } from '../glsl/lit.ts';
import { setLine } from '../ui/glyphs.ts';
import { SurfaceBuilder } from './builder.ts';
import { SURFACE_VERT } from './concrete.material.ts';
import { chartUv, G, KIND } from './layout.ts';
import type { Chart } from './layout.ts';
import { lightUniforms } from './lights.glsl.ts';
import type { Footprint } from './props.ts';
import type { WorldTextures } from './textures.ts';

type Point = [number, number];

/** Flattens the small path dialect used by the glyphs (M L H V Q Z, absolute) to polylines. */
export function flattenPath(d: string): Point[][] {
  const out: Point[][] = [];
  let cur: Point[] = [];
  let x = 0;
  let y = 0;
  const tokens = d.match(/[MLHVQZ]|-?\d+(?:\.\d+)?/g) ?? [];
  let i = 0;
  let cmd = '';
  const num = (): number => Number(tokens[i++]);
  while (i < tokens.length) {
    if (/[A-Z]/.test(tokens[i]!)) cmd = tokens[i++]!;
    if (cmd === 'Z') {
      if (cur.length) cur.push([...cur[0]!]);
      cmd = '';
      continue;
    }
    if (cmd === 'M') {
      if (cur.length > 1) out.push(cur);
      x = num();
      y = num();
      cur = [[x, y]];
      cmd = 'L';
    } else if (cmd === 'L') {
      x = num();
      y = num();
      cur.push([x, y]);
    } else if (cmd === 'H') {
      x = num();
      cur.push([x, y]);
    } else if (cmd === 'V') {
      y = num();
      cur.push([x, y]);
    } else if (cmd === 'Q') {
      const cx = num();
      const cy = num();
      const ex = num();
      const ey = num();
      const n = 10;
      for (let k = 1; k <= n; k++) {
        const t = k / n;
        cur.push([(1 - t) ** 2 * x + 2 * (1 - t) * t * cx + t * t * ex, (1 - t) ** 2 * y + 2 * (1 - t) * t * cy + t * t * ey]);
      }
      x = ex;
      y = ey;
    } else i++;
  }
  if (cur.length > 1) out.push(cur);
  return out;
}

type Ctx = CanvasRenderingContext2D;

function stencil(g: Ctx, text: string, x: number, y: number, cap: number, ink = '#fff', weight = 15): number {
  const line = setLine(text, 30);
  const k = cap / 100;
  g.save();
  g.translate(x, y);
  g.scale(k, k);
  g.strokeStyle = ink;
  g.lineWidth = weight;
  g.lineCap = 'butt';
  g.lineJoin = 'miter';
  for (const q of line.glyphs) {
    g.save();
    g.translate(q.x, 0);
    g.stroke(new Path2D(q.d));
    g.restore();
  }
  g.restore();
  // Bridges that hold the plate together.
  g.save();
  g.globalCompositeOperation = 'destination-out';
  g.translate(x, y);
  g.scale(k, k);
  for (const q of line.glyphs) g.fillRect(q.x + 27, -10, 6, 130);
  g.restore();
  return line.width * k;
}

function spray(g: Ctx, text: string, x: number, y: number, cap: number, r: Rng, drip = 0.35, tracking = 12): number {
  const line = setLine(text, tracking);
  const k = cap / 100;
  const pts: Point[] = [];
  g.save();
  g.lineCap = 'round';
  g.lineJoin = 'round';
  for (const q of line.glyphs) {
    const rot = range(r, -0.1, 0.1);
    const sc = range(r, 0.88, 1.16);
    const lift = range(r, -9, 9);
    const slant = -0.16;
    for (const poly of flattenPath(q.d)) {
      const m = poly.map(([px, py]): Point => {
        const u = (px - 30) * sc;
        const v = (py - 100) * sc;
        return [x + (q.x + 30 + u * Math.cos(rot) - v * Math.sin(rot) - v * slant + range(r, -1.4, 1.4)) * k, y + (100 + lift + u * Math.sin(rot) + v * Math.cos(rot) + range(r, -1.4, 1.4)) * k];
      });
      for (const [w, a, blur] of [[30, 0.07, 14], [19, 0.22, 7], [12, 0.75, 2.5]] as const) {
        g.beginPath();
        m.forEach(([px, py], i) => (i ? g.lineTo(px, py) : g.moveTo(px, py)));
        g.strokeStyle = `rgba(255,255,255,${a})`;
        g.lineWidth = w * k * range(r, 0.9, 1.1);
        g.shadowColor = `rgba(255,255,255,${a})`;
        g.shadowBlur = blur * k;
        g.stroke();
      }
      g.shadowBlur = 0;
      pts.push(...m);
      // Can held still at the start of the stroke: paint pools and runs.
      if (r() < drip) {
        const [dx, dy] = m[Math.floor(r() * m.length)]!;
        const len = range(r, 25, 120) * k;
        const grad = g.createLinearGradient(0, dy, 0, dy + len);
        grad.addColorStop(0, 'rgba(255,255,255,.8)');
        grad.addColorStop(1, 'rgba(255,255,255,.45)');
        g.strokeStyle = grad;
        g.lineWidth = range(r, 2, 4) * k;
        g.beginPath();
        g.moveTo(dx, dy);
        g.lineTo(dx + range(r, -1, 1), dy + len);
        g.stroke();
      }
    }
  }
  // Overspray.
  g.fillStyle = '#fff';
  for (let i = 0; i < 900; i++) {
    const p = pts[Math.floor(r() * pts.length)]!;
    const a = r() * Math.PI * 2;
    const d = (6 + 34 * r() * r()) * k;
    g.globalAlpha = 0.25 * r();
    g.fillRect(p[0] + Math.cos(a) * d, p[1] + Math.sin(a) * d, 1.2 * k + 0.4, 1.2 * k + 0.4);
  }
  g.restore();
  return line.width * k;
}

interface Sprite {
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface Markings {
  atlas: CanvasTexture;
  geometry: BufferGeometry;
  /** What is painted at the far end, around the sheet. */
  night: BufferGeometry;
  floor: CanvasTexture;
}

function texture(c: HTMLCanvasElement, anisotropy: number): CanvasTexture {
  const t = new CanvasTexture(c);
  t.colorSpace = NoColorSpace;
  t.flipY = false;
  t.minFilter = LinearMipmapLinearFilter;
  t.magFilter = LinearFilter;
  t.anisotropy = anisotropy;
  t.premultiplyAlpha = false;
  return t;
}

const FLOOR_X = -17.5;
const FLOOR_Z = -19;
const FLOOR_SIZE = 35;

function paintFloor(footprints: Footprint[], size: number, anisotropy: number): CanvasTexture {
  const c = document.createElement('canvas');
  c.width = c.height = size;
  const g = c.getContext('2d')!;
  const k = size / FLOOR_SIZE;
  const r = mulberry32(5);
  g.fillStyle = '#000';
  g.fillRect(0, 0, size, size);
  g.globalCompositeOperation = 'lighter';
  g.setTransform(k, 0, 0, k, -FLOOR_X * k, -FLOOR_Z * k);

  // Bays either side of the aisle.
  g.strokeStyle = 'rgb(255,0,0)';
  g.lineWidth = 0.1;
  for (const s of [-1, 1]) {
    for (let z = -18.8; z < 15; z += 2.42) {
      g.beginPath();
      g.moveTo(s * 6.15, z);
      g.lineTo(s * 11.6, z + s * 0.35);
      g.stroke();
    }
    g.beginPath();
    g.moveTo(s * 4.4, -19);
    g.lineTo(s * 4.4, 16);
    g.setLineDash([1.6, 1.1]);
    g.stroke();
    g.setLineDash([]);
  }
  const floorText = (t: string, x: number, z: number, cap: number, rot: number): void => {
    // Painted to be read by somebody driving in.
    const o = document.createElement('canvas');
    o.width = 512;
    o.height = 256;
    const h = o.getContext('2d')!;
    const w = stencil(h, t, 20, 40, 170, 'rgb(255,0,0)', 17);
    g.save();
    g.translate(x, z);
    g.rotate(rot);
    const m = cap / 170;
    g.drawImage(o, (-w / 2 - 20) * m, -125 * m * 1.6, 512 * m, 256 * m * 1.6);
    g.restore();
  };
  ['11', '12', '13', '14', '15', '16'].forEach((n, i) => floorText(n, -7.1, -17.4 + i * 4.84, 0.7, Math.PI / 2));
  ['27', '28', '29', '30', '31', '32'].forEach((n, i) => floorText(n, 7.1, -17.2 + i * 4.84, 0.7, -Math.PI / 2));
  // Direction arrow in the aisle, half drowned.
  g.fillStyle = 'rgb(255,0,0)';
  g.beginPath();
  for (const [x, z] of [[1.62, 8.6], [1.62, 5.7], [1.14, 5.7], [1.8, 4.0], [2.46, 5.7], [1.98, 5.7], [1.98, 8.6]] as Point[]) g.lineTo(x, z);
  g.fill();

  // Tyres.
  g.lineCap = 'round';
  for (let i = 0; i < 9; i++) {
    const x = range(r, -3.6, 3.6);
    const bend = range(r, -2.4, 2.4);
    for (const o of [0, 1.45]) {
      g.strokeStyle = `rgba(0,255,0,${range(r, 0.08, 0.3).toFixed(3)})`;
      g.lineWidth = range(r, 0.13, 0.19);
      g.beginPath();
      g.moveTo(x + o, 16);
      g.bezierCurveTo(x + o, 7, x + o + bend, 1, x + o + bend * 1.4, -19);
      g.stroke();
    }
  }
  // Oil.
  for (let i = 0; i < 34; i++) {
    const x = range(r, -11, 11);
    const z = range(r, -17, 14);
    const R = range(r, 0.08, 0.42);
    const q = g.createRadialGradient(x, z, 0, x, z, R);
    q.addColorStop(0, `rgba(0,255,0,${range(r, 0.35, 0.8).toFixed(3)})`);
    q.addColorStop(0.6, 'rgba(0,255,0,.3)');
    q.addColorStop(1, 'rgba(0,255,0,0)');
    g.fillStyle = q;
    g.fillRect(x - R, z - R, R * 2, R * 2);
  }
  // Contact shadows.
  for (const [x, z, R, a] of footprints) {
    const q = g.createRadialGradient(x, z, R * 0.25, x, z, R);
    q.addColorStop(0, `rgba(0,0,255,${a})`);
    q.addColorStop(1, 'rgba(0,0,255,0)');
    g.fillStyle = q;
    g.fillRect(x - R, z - R, R * 2, R * 2);
  }
  return texture(c, anisotropy);
}

export function buildMarkings(charts: Chart[], footprints: Footprint[], lm: number, size: number, anisotropy: number): Markings {
  const c = document.createElement('canvas');
  c.width = 2048;
  c.height = 1024;
  const g = c.getContext('2d')!;
  const r = mulberry32(31);
  const sprites: Record<string, Sprite> = {};
  let sx = 0;
  let sy = 0;
  let sh = 0;
  const slot = (name: string, w: number, h: number, draw: (x: number, y: number) => void): void => {
    if (sx + w > c.width) {
      sx = 0;
      sy += sh;
      sh = 0;
    }
    if (sy + h > c.height) throw new Error(`Decal atlas is full at ${name}`);
    g.save();
    g.beginPath();
    g.rect(sx, sy, w, h);
    g.clip();
    draw(sx, sy);
    g.restore();
    sprites[name] = { x: sx, y: sy, w, h };
    sx += w;
    sh = Math.max(sh, h);
  };
  slot('shelter', 700, 150, (x, y) => void stencil(g, 'СКРИВАЛИЩЕ', x + 20, y + 24, 86));
  slot('exit', 620, 150, (x, y) => void stencil(g, 'ИЗХОД →', x + 20, y + 28, 92));
  slot('level', 260, 210, (x, y) => void stencil(g, '-2', x + 24, y + 24, 160, '#fff', 19));
  slot('nopark', 720, 130, (x, y) => void stencil(g, 'НЕ ПАРКИРАЙ', x + 16, y + 22, 78));
  slot('block', 560, 130, (x, y) => void stencil(g, 'БЛ. 47 ВХ. Б', x + 16, y + 22, 74));
  slot('chaos', 760, 330, (x, y) => void spray(g, 'ХАОС', x + 60, y + 50, 205, r, 0.6));
  slot('noway', 980, 230, (x, y) => void spray(g, 'НЯМА ИЗХОД', x + 40, y + 45, 128, r, 0.3));
  slot('sleep', 900, 210, (x, y) => void spray(g, 'НИКОЙ НЕ СПИ', x + 36, y + 42, 104, r, 0.25));
  slot('pillarA', 250, 190, (x, y) => void stencil(g, 'Б6', x + 24, y + 24, 140, '#fff', 18));
  slot('pillarB', 250, 190, (x, y) => void stencil(g, 'Г6', x + 24, y + 24, 140, '#fff', 18));
  slot('pillarC', 250, 190, (x, y) => void stencil(g, 'Б5', x + 24, y + 24, 140, '#fff', 18));
  slot('pillarD', 250, 190, (x, y) => void stencil(g, 'Г5', x + 24, y + 24, 140, '#fff', 18));
  slot('tag', 420, 250, (x, y) => {
    // A signature nobody can read.
    g.strokeStyle = 'rgba(255,255,255,.85)';
    g.lineWidth = 9;
    g.lineCap = 'round';
    g.lineJoin = 'round';
    g.shadowColor = '#fff';
    g.shadowBlur = 5;
    g.beginPath();
    g.moveTo(x + 40, y + 170);
    g.bezierCurveTo(x + 80, y + 10, x + 110, y + 40, x + 90, y + 190);
    g.bezierCurveTo(x + 130, y + 40, x + 190, y + 60, x + 150, y + 170);
    g.bezierCurveTo(x + 190, y + 90, x + 250, y + 90, x + 230, y + 150);
    g.bezierCurveTo(x + 215, y + 200, x + 180, y + 160, x + 260, y + 120);
    g.lineTo(x + 380, y + 60);
    g.moveTo(x + 60, y + 214);
    g.quadraticCurveTo(x + 220, y + 190, x + 370, y + 206);
    g.stroke();
  });
  // The one who owns the place.
  slot('name', 600, 246, (x, y) => void spray(g, 'I$KREN', x + 44, y + 52, 124, mulberry32(12), 0.5, 24));
  // Hazard stripes, in two halves so that each can have its colour. They fill the gap at the end of the first row.
  for (const half of [0, 1]) {
    const s = { x: 1590 + half * 226, y: 4, w: 216, h: 200 };
    sprites[half ? 'stripeB' : 'stripeA'] = s;
    g.save();
    g.beginPath();
    g.rect(s.x, s.y, s.w, s.h);
    g.clip();
    g.fillStyle = '#fff';
    for (let k = -4; k < 8; k++) {
      const u = s.x + (k * 2 + half) * 54;
      g.beginPath();
      g.moveTo(u, s.y + s.h);
      g.lineTo(u + 54, s.y + s.h);
      g.lineTo(u + 54 + 120, s.y);
      g.lineTo(u + 120, s.y);
      g.fill();
    }
    g.restore();
  }

  let b = new SurfaceBuilder();
  const face = (col: number, row: number, f: number): Chart => charts.find((q) => q.kind === KIND.PILLAR && q.col === col && q.row === row && q.face === f)!;
  const wall = (f: number): Chart => charts.find((q) => q.kind === KIND.WALL && q.face === f)!;
  /** Places a sprite on a chart: centre in metres along u, height of its middle, width in metres. */
  const place = (chart: Chart, name: string, u: number, y: number, width: number, colour: number, opacity: number, flip = false): void => {
    const s = sprites[name]!;
    const w = width;
    const h = (width * s.h) / s.w;
    const lu = chart.u.length();
    const t = chart.u.clone().normalize();
    // Text must read left to right when seen from the front.
    const right = new Vector3().crossVectors(new Vector3(0, 1, 0), chart.n);
    const dir = right.dot(t) > 0 !== flip ? 1 : -1;
    const nu = 6;
    const nv = 3;
    const base = b.count;
    const p = new Vector3();
    for (let j = 0; j <= nv; j++) {
      for (let i = 0; i <= nu; i++) {
        const a = i / nu;
        const e = j / nv;
        const du = u + (a - 0.5) * w * dir;
        const yy = y + (e - 0.5) * h;
        p.copy(chart.origin).addScaledVector(t, du).addScaledVector(chart.n, 0.004);
        p.y = yy;
        const tv = (yy - chart.origin.y) / chart.v.length();
        // aInfo carries atlas uv, colour index and opacity for decals.
        b.vertex(p, chart.n, t, chartUv(chart, du / lu, tv, lm), [(s.x + a * s.w) / c.width, (s.y + (1 - e) * s.h) / c.height, colour, opacity]);
      }
    }
    for (let j = 0; j < nv; j++) {
      for (let i = 0; i < nu; i++) {
        const q = base + j * (nu + 1) + i;
        b.quad(q, q + 1, q + nu + 2, q + nu + 1, chart.n);
      }
    }
  };
  const WHITE = 0;
  const BLACK = 1;
  const RED = 2;
  const P = G.pillar;
  // Row 6 stands just behind the sculpture; 5, 4 and 3 recede.
  place(face(1, 6, 2), 'pillarA', P.x, 3.35, 0.72, WHITE, 0.8);
  place(face(2, 6, 2), 'pillarB', P.x, 3.35, 0.72, WHITE, 0.8);
  place(face(1, 5, 2), 'pillarC', P.x, 3.3, 0.72, WHITE, 0.75);
  place(face(2, 5, 2), 'pillarD', P.x, 3.3, 0.72, WHITE, 0.75);
  place(face(2, 6, 2), 'level', P.x, 2.25, 0.86, BLACK, 0.75);
  place(face(1, 6, 0), 'tag', P.z, 1.9, 0.95, BLACK, 0.75);
  place(face(0, 6, 2), 'shelter', P.x, 2.7, 1.02, WHITE, 0.7);
  place(face(3, 6, 2), 'exit', P.x, 2.7, 1.0, RED, 0.8);
  place(face(1, 5, 0), 'chaos', P.z, 2.35, 1.2, RED, 0.9);
  place(face(2, 5, 1), 'tag', P.z, 2.1, 1.0, WHITE, 0.6);
  place(face(1, 7, 2), 'tag', P.x, 2.0, 0.9, BLACK, 0.6);
  // Stencils along the beam over the sculpture, half washed off by the leak.
  const beam = (row: number): Chart => charts.find((q) => q.kind === KIND.BEAM && q.row === row && q.face === 1)!;
  const bx = (x: number): number => x + G.halfW;
  place(beam(6), 'shelter', bx(-3.05), 4.7, 2.15, WHITE, 0.62);
  place(beam(6), 'exit', bx(3.35), 4.7, 1.75, RED, 0.7);
  place(beam(5), 'nopark', bx(1.6), 4.7, 2.5, WHITE, 0.55);
  // Side walls, only half visible through the fog.
  const z = (w: number): number => w - G.zMin;
  place(wall(0), 'chaos', z(-6.2), 2.1, 4.6, RED, 0.5);
  place(wall(0), 'nopark', z(-14.6), 2.3, 3.6, WHITE, 0.45);
  place(wall(0), 'block', z(-1.6), 3.1, 2.4, WHITE, 0.45);
  place(wall(1), 'noway', z(-4.4), 2.2, 5.0, BLACK, 0.6);
  place(wall(1), 'shelter', z(-13.8), 2.6, 3.6, WHITE, 0.45);
  place(wall(1), 'sleep', z(3.4), 2.0, 4.4, RED, 0.5);
  place(wall(3), 'sleep', 13, 2.3, 5.0, WHITE, 0.5);
  place(wall(3), 'exit', 22, 3.0, 2.6, RED, 0.6);
  const geometry = b.build();

  // The far end: row 1 is where the sheet is tied.
  b = new SurfaceBuilder();
  for (const col of [1, 2]) {
    const inner = col === 1 ? 0 : 1;
    for (const [f, w] of [[2, P.x * 2], [inner, P.z * 2]] as const) {
      place(face(col, 1, f), 'stripeA', w / 2, 0.52, w, RED, 0.95);
      place(face(col, 1, f), 'stripeB', w / 2, 0.52, w, WHITE, 0.8);
    }
  }
  place(face(1, 1, 2), 'pillarC', P.x, 3.3, 0.72, WHITE, 0.75);
  place(face(2, 1, 2), 'pillarD', P.x, 3.3, 0.72, WHITE, 0.75);
  place(beam(1), 'nopark', bx(-2.55), 4.69, 2.0, WHITE, 0.55);
  place(beam(1), 'shelter', bx(2.6), 4.69, 2.0, WHITE, 0.5);
  // Opacity 2: fresh paint.
  place(beam(1), 'name', bx(0.02), 4.68, 1.66, WHITE, 2);
  place(wall(2), 'noway', 9.4, 2.2, 5.2, RED, 0.6);
  // Whoever wrote this was here before the list was.
  place(wall(2), 'chaos', bx(3.75), 1.45, 2.6, RED, 0.95);
  return { atlas: texture(c, anisotropy), geometry, night: b.build(), floor: paintFloor(footprints, size, anisotropy) };
}

const DECAL_FRAG = /* glsl */ `
${LIT_FRAG}
in vec3 vP;
in vec3 vN;
in vec3 vT;
in vec2 vLm;
in vec4 vDecal;
uniform sampler2D tAtlas;
uniform sampler2D tConcrete;
void main() {
  float a = texture(tAtlas, vDecal.xy).a;
  vec3 N = normalize(vN), T = normalize(vT), B = cross(N, T);
  vec2 m = vec2(dot(vP, T), dot(vP, B));
  vec4 con = texture(tConcrete, m / 2.4);
  float n = texture(tNoise, m * 0.55).x, n2 = texture(tNoise, m * 2.6 + 0.3).y;
  /* Paint survives in the smooth skin and is gone from the pits and runs. */
  float wear = smoothstep(0.36, 0.60, n * 0.75 + (con.z - 0.32) * 0.7 + (n2 - 0.5) * 0.6 + 0.12);
  a *= mix(wear, 1.0, step(1.5, vDecal.w)) * min(vDecal.w, 1.0);
  if (a < 0.004) discard;
  vec3 c = vDecal.z < 0.5 ? vec3(0.78, 0.76, 0.68) : vDecal.z < 1.5 ? vec3(0.014, 0.014, 0.016) : vec3(0.26, 0.016, 0.012);
  c *= con.z * 2.0;
  vec4 e = texture(tLightmap, vLm);
  emit(vP, c, e, loose(vP, N) * c / PI, vec4(0.0));
  outColor.a = a;
}`;

export function createDecalMaterial(shared: SharedUniforms, tex: WorldTextures, atlas: CanvasTexture, variant: Variant): RawShaderMaterial {
  return rawMaterial({
    vertexShader: SURFACE_VERT.replace('flat out vec4 vInfo;', 'out vec4 vDecal;').replace('vInfo = aInfo;', 'vDecal = aInfo;'),
    fragmentShader: DECAL_FRAG,
    transparent: true,
    depthWrite: false,
    polygonOffset: true,
    polygonOffsetFactor: -2,
    polygonOffsetUnits: -2,
    blending: CustomBlending,
    blendSrc: SrcAlphaFactor,
    blendDst: OneMinusSrcAlphaFactor,
    blendSrcAlpha: ZeroFactor,
    blendDstAlpha: OneFactor,
    uniforms: { ...passUniform(variant), ...shared, ...lightUniforms, tAtlas: { value: atlas }, tConcrete: { value: tex.concrete } },
  });
}

import { CanvasTexture, LinearFilter, LinearMipmapLinearFilter, NoColorSpace } from 'three';
import { mulberry32, range } from '../garage/core/random.ts';
import { setLine } from '../garage/ui/glyphs.ts';
import { FLOOR_MAP } from '../garage/world/floor.material.ts';
import { flattenPath } from '../garage/world/markings.ts';
import { SCREEN } from '../garage/world/layout.ts';
import type { Footprint } from '../garage/world/props.ts';
import { onFloor } from './shot.ts';
import type { Shot } from './shot.ts';

/** What is on the floor in front of the sheet. Painted again whenever the page changes shape. */
export interface Ground {
  /** r paint, g which bay in steps of a fifth, b the pool of light over it. */
  names: CanvasTexture;
  /** r bay lines, g rubber and oil, b shade under things. */
  marks: CanvasTexture;
  dispose(): void;
}

const TRACKING = 58;
/** Half the width of a stroke, in glyph units. */
const WEIGHT = 4.8;

function sheetOf(w: number, h: number): [HTMLCanvasElement, CanvasRenderingContext2D] {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  const g = c.getContext('2d')!;
  g.fillStyle = '#000';
  g.fillRect(0, 0, w, h);
  g.globalCompositeOperation = 'lighter';
  return [c, g];
}

function texture(c: HTMLCanvasElement, anisotropy: number): CanvasTexture {
  const t = new CanvasTexture(c);
  t.colorSpace = NoColorSpace;
  t.flipY = false;
  t.minFilter = LinearMipmapLinearFilter;
  t.magFilter = LinearFilter;
  t.anisotropy = anisotropy;
  return t;
}

/** Letters as they are painted on roads: far too long up close, upright and even from where they are read. */
function paintNames(s: Shot, size: number, anisotropy: number): CanvasTexture {
  const [x0, z0, w, d] = s.region;
  const [c, g] = sheetOf(size, s.portrait ? size : size / 2);
  const kx = c.width / w;
  const kz = c.height / d;
  s.names.forEach((n, i) => {
    const [a, b, e, f] = n.pool;
    g.setTransform(kx, 0, 0, kz, -x0 * kx, -z0 * kz);
    // Which bay is it? Read where the pool of light is not zero, so soft edges do not matter.
    g.fillStyle = `rgb(0,${(i + 1) * 51},0)`;
    g.fillRect(a, e, b - a, f - e);
    // The pool of a torch: centred on the letters, which are nearer to its far edge than to its near one.
    const mid = onFloor(s, s.rest, 0, n.y)[1];
    for (const [z, d] of [[e, mid - e], [mid, f - mid]] as const) {
      g.save();
      g.beginPath();
      g.rect(a, z, b - a, d);
      g.clip();
      g.translate((a + b) / 2, mid);
      g.scale((b - a) / 2, d);
      const q = g.createRadialGradient(0, 0, 0, 0, 0, 1);
      for (let k = 0; k <= 14; k++) q.addColorStop(k / 14, `rgb(0,0,${Math.round(255 * Math.pow(Math.cos((k / 14) * Math.PI * 0.5), 1.25))})`);
      g.fillStyle = q;
      g.fillRect(-1, -1, 2, 2);
      g.restore();
    }
    // The name, stroke by stroke: laid out on the page and thrown onto the floor from where the visitor stands.
    g.setTransform(1, 0, 0, 1, 0, 0);
    g.fillStyle = 'rgb(255,0,0)';
    const line = setLine(n.text, TRACKING);
    const throwDown = (u: number, v: number): [number, number] => {
      const [x, z] = onFloor(s, s.rest, n.x + (u - line.width / 2) * n.ux, n.y - (v - 50) * n.uy);
      return [(x - x0) * kx, (z - z0) * kz];
    };
    for (const p of line.glyphs) {
      for (const stroke of flattenPath(p.d)) {
        for (let k = 1; k < stroke.length; k++) {
          const [ax, ay] = stroke[k - 1]!;
          const [bx, by] = stroke[k]!;
          const l = Math.hypot(bx - ax, by - ay);
          if (l < 1e-6) continue;
          const tx = ((bx - ax) / l) * WEIGHT;
          const ty = ((by - ay) / l) * WEIGHT;
          // Corners are filled by running every stroke on by half its width, except where it ends.
          const i0 = k > 1 ? 1 : 0;
          const i1 = k < stroke.length - 1 ? 1 : 0;
          const quad = [
            [ax - tx * i0 - ty, ay - ty * i0 + tx],
            [ax - tx * i0 + ty, ay - ty * i0 - tx],
            [bx + tx * i1 + ty, by + ty * i1 - tx],
            [bx + tx * i1 - ty, by + ty * i1 + tx],
          ] as const;
          g.beginPath();
          for (const [u, v] of quad) g.lineTo(...throwDown(p.x + u, v));
          g.fill();
        }
      }
    }
  });
  return texture(c, anisotropy);
}

function paintMarks(s: Shot, footprints: readonly Footprint[], size: number, anisotropy: number): CanvasTexture {
  const [x0, z0, w, d] = FLOOR_MAP.SCREEN;
  const [c, g] = sheetOf(size, size);
  const k = size / w;
  g.setTransform(k, 0, 0, (size / d), -x0 * k, (-z0 * size) / d);
  const r = mulberry32(47);
  const end = z0 + d;

  // Lines between the bays, running towards the sheet. On a tall page only the two outer ones, as a lane.
  g.strokeStyle = 'rgb(255,0,0)';
  g.lineWidth = 0.085;
  g.lineCap = 'butt';
  const bays = s.names.map((n) => n.bay);
  const inRow = bays.slice(1, -1);
  const edges = s.portrait ? [-1.62, 1.62] : [...inRow.map((b) => b[0]), inRow[inRow.length - 1]![1]];
  for (const x of edges) {
    g.beginPath();
    g.moveTo(x, SCREEN.z + 1.35);
    g.lineTo(x, end);
    g.stroke();
  }
  // Where the bays end: a line across, just short of the sheet.
  g.beginPath();
  g.moveTo(edges[0]! - 0.04, SCREEN.z + 1.35);
  g.lineTo(edges[edges.length - 1]! + 0.04, SCREEN.z + 1.35);
  g.stroke();
  // Hatching at the foot of the two pillars.
  for (const side of [-1, 1]) {
    for (let i = 0; i < 9; i++) {
      const z = SCREEN.z + 0.7 + i * 0.42;
      g.beginPath();
      g.moveTo(side * 4.55, z);
      g.lineTo(side * 5.7, z + 0.62);
      g.stroke();
    }
    g.beginPath();
    g.moveTo(side * 4.55, SCREEN.z + 0.5);
    g.lineTo(side * 4.55, SCREEN.z + 4.6);
    g.stroke();
  }

  // Cars came in here, once.
  g.lineCap = 'round';
  for (let i = 0; i < 7; i++) {
    const x = range(r, -4, 3);
    const bend = range(r, -1.2, 1.2);
    for (const o of [0, 1.5]) {
      g.strokeStyle = `rgba(0,255,0,${range(r, 0.08, 0.3).toFixed(3)})`;
      g.lineWidth = range(r, 0.13, 0.2);
      g.beginPath();
      g.moveTo(x + o, end + 1);
      g.bezierCurveTo(x + o, end - 6, x + o + bend, end - 10, x + o + bend * range(r, 0.9, 1.1), SCREEN.z + range(r, 1.2, 3.4));
      g.stroke();
    }
  }
  for (let i = 0; i < 26; i++) {
    const x = range(r, -6, 6);
    const z = range(r, SCREEN.z + 0.6, end - 3);
    const R = range(r, 0.06, 0.36);
    const q = g.createRadialGradient(x, z, 0, x, z, R);
    q.addColorStop(0, `rgba(0,255,0,${range(r, 0.35, 0.8).toFixed(3)})`);
    q.addColorStop(0.6, 'rgba(0,255,0,.3)');
    q.addColorStop(1, 'rgba(0,255,0,0)');
    g.fillStyle = q;
    g.fillRect(x - R, z - R, R * 2, R * 2);
  }
  for (const [x, z, R, a] of footprints) {
    const q = g.createRadialGradient(x, z, R * 0.3, x, z, R);
    q.addColorStop(0, `rgba(0,0,255,${a})`);
    q.addColorStop(1, 'rgba(0,0,255,0)');
    g.fillStyle = q;
    g.fillRect(x - R, z - R, R * 2, R * 2);
  }
  return texture(c, anisotropy);
}

export function paintGround(s: Shot, footprints: readonly Footprint[], o: { size: number; anisotropy: number }): Ground {
  const names = paintNames(s, o.size, Math.max(4, o.anisotropy));
  const marks = paintMarks(s, footprints, Math.min(2048, o.size), o.anisotropy);
  return {
    names,
    marks,
    dispose: () => {
      names.dispose();
      marks.dispose();
    },
  };
}

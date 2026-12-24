import { BufferAttribute, BufferGeometry, CanvasTexture, DoubleSide, LinearFilter, LinearMipmapLinearFilter, NoColorSpace, Vector2, Vector4 } from 'three';
import type { RawShaderMaterial } from 'three';
import { rawMaterial } from '../garage/core/gpu.ts';
import type { Uniforms } from '../garage/core/gpu.ts';
import { fbm2, noise2, smoothstep } from '../garage/core/random.ts';
import { LIT_FRAG, LIT_VERT, passUniform } from '../garage/glsl/lit.ts';
import type { SharedUniforms } from '../garage/glsl/lit.ts';
import { setLine } from '../garage/ui/glyphs.ts';
import { SCREEN } from '../garage/world/layout.ts';
import { lightUniforms, under } from '../garage/world/lights.glsl.ts';

/**
 * A bed sheet, more or less: eyelets along the edges, a rope through every one of them,
 * and the creases of the cupboard it came out of. The film lands on the middle of it.
 */

/** Eyelets along the top, a side and the bottom. */
export const EYELETS = { top: 9, side: 5, bottom: 7 } as const;

/** Cloth coordinates, metres from the middle, to where that bit of cloth hangs. */
export function drape(x: number, y: number): [number, number, number] {
  const { cw, ch } = SCREEN;
  const top = ch - y;
  const bottom = y + ch;
  const side = cw - Math.abs(x);
  const scallop = (t: number, n: number): number => Math.pow(Math.abs(Math.sin(Math.PI * t * (n - 1))), 1.25);
  const u = (x + cw) / (2 * cw);
  const v = (y + ch) / (2 * ch);
  const a = scallop(u, EYELETS.top);
  const b = scallop(u, EYELETS.bottom);
  const c = scallop(v, EYELETS.side);
  const dy = -0.05 * a * Math.exp(-top / 0.3) + 0.055 * b * Math.exp(-bottom / 0.32);
  const dx = -Math.sign(x) * 0.042 * c * Math.exp(-side / 0.28);
  // Slack between the eyelets falls into folds that die out towards the middle.
  const fold = 0.035 * (a - 0.5) * Math.exp(-top / 0.42) + 0.03 * (c - 0.5) * Math.exp(-side / 0.4) + 0.05 * (b - 0.4) * Math.exp(-bottom / 0.35);
  const belly = 0.045 * (1 - (x / cw) ** 2) * (1 - (y / ch) ** 2) + 0.02 * fbm2(x * 0.7 + 3, y * 0.9 + 8, 2);
  return [SCREEN.x + x + dx, SCREEN.y + y + dy, SCREEN.z + fold + belly + 0.012 * noise2(x * 3.1, y * 2.6)];
}

function clothGeometry(nx: number, ny: number): BufferGeometry {
  const { cw, ch } = SCREEN;
  const n = (nx + 1) * (ny + 1);
  const pos = new Float32Array(n * 3);
  const nor = new Float32Array(n * 3);
  const cloth = new Float32Array(n * 2);
  const idx: number[] = [];
  const e = 0.01;
  for (let j = 0; j <= ny; j++) {
    for (let i = 0; i <= nx; i++) {
      const k = j * (nx + 1) + i;
      const x = -cw + (i / nx) * 2 * cw;
      const y = -ch + (j / ny) * 2 * ch;
      const p = drape(x, y);
      const zx = (drape(x + e, y)[2] - drape(x - e, y)[2]) / (2 * e);
      const zy = (drape(x, y + e)[2] - drape(x, y - e)[2]) / (2 * e);
      const l = Math.hypot(zx, zy, 1);
      pos.set(p, k * 3);
      nor.set([-zx / l, -zy / l, 1 / l], k * 3);
      cloth.set([x, y], k * 2);
      if (i < nx && j < ny) idx.push(k, k + 1, k + nx + 2, k, k + nx + 2, k + nx + 1);
    }
  }
  const g = new BufferGeometry();
  g.setAttribute('position', new BufferAttribute(pos, 3));
  g.setAttribute('normal', new BufferAttribute(nor, 3));
  g.setAttribute('aCloth', new BufferAttribute(cloth, 2));
  g.setIndex(idx);
  return g;
}

/** Half the size of the strip the title is drawn on, in metres on the sheet. */
const TITLE = { hw: 1.92, hh: 0.24 } as const;
const CAP = 0.215;

/** [ PLAY PARI ]: the same brackets as at the door. They stand for something that can be done. */
function titleTexture(text: string): { map: CanvasTexture; hinge: number } {
  const c = document.createElement('canvas');
  c.width = 2048;
  c.height = 256;
  const g = c.getContext('2d')!;
  g.fillStyle = '#000';
  g.fillRect(0, 0, c.width, c.height);
  const k = (CAP / 100) * (c.width / (2 * TITLE.hw));
  const line = setLine(text, 58);
  const gap = 84;
  const draw = (paths: { x: number; d: string }[], x: number): void => {
    for (const p of paths) {
      g.save();
      g.translate(c.width / 2, c.height / 2);
      g.scale(k, k);
      g.translate(x + p.x, -50);
      g.stroke(new Path2D(p.d));
      g.restore();
    }
  };
  g.strokeStyle = '#fff';
  g.lineWidth = 7.6;
  g.lineJoin = 'miter';
  draw(line.glyphs, -line.width / 2);
  draw(setLine('[').glyphs, -line.width / 2 - gap - 20);
  draw(setLine(']').glyphs, line.width / 2 + gap);
  const map = new CanvasTexture(c);
  map.colorSpace = NoColorSpace;
  map.minFilter = LinearMipmapLinearFilter;
  map.magFilter = LinearFilter;
  map.anisotropy = 4;
  // Beyond this the brackets move, short of it nothing does.
  return { map, hinge: ((line.width / 2 + gap / 2) * CAP) / 100 };
}

const VERT = /* glsl */ `
${LIT_VERT}
in vec3 position;
in vec3 normal;
in vec2 aCloth;
uniform float uWind;
out vec3 vP;
out vec3 vN;
out vec2 vCloth;
void main() {
  vec3 p = position;
  float t = uTime, loose = 0.25 + 0.75 * smoothstep(SHEET_H.y, -SHEET_H.y, aCloth.y);
  p.z += uWind * loose * (0.011 * sin(t * 0.83 + aCloth.x * 1.1) + 0.008 * sin(t * 1.37 - aCloth.x * 1.9 + aCloth.y * 1.3) + 0.004 * sin(t * 2.9 + aCloth.y * 3.1));
  vec4 w = modelMatrix * vec4(p, 1.0);
  vP = vec3(w.x, w.y * uMirrorY, w.z);
  vN = normal; vCloth = aCloth;
  gl_Position = projectionMatrix * viewMatrix * w;
}`;

const FRAG = /* glsl */ `
${LIT_FRAG}
in vec3 vP;
in vec3 vN;
in vec2 vCloth;
uniform sampler2D tTitle;
uniform float uTitle;      /* how much of it is there */
uniform float uSoft;       /* metres it is out of focus by */
uniform float uOpen;       /* metres the brackets have moved apart */
uniform float uHinge;
uniform float uVeil;       /* the most light the film lets through around the title */
uniform float uClean;      /* 1: nothing but the picture, edge to edge */
uniform float uClock;
uniform vec2 uWeave;       /* metres the film has wandered in the gate */
#define TITLE_H vec2(${TITLE.hw.toFixed(3)}, ${TITLE.hh.toFixed(3)})

float titleAt(vec2 p, float lod) {
  /* The strip is cut at the hinges and pulled apart. */
  float ax = abs(p.x);
  if (ax > uHinge && ax < uHinge + uOpen) return 0.0;
  if (ax >= uHinge) p.x -= sign(p.x) * uOpen;
  vec2 q = p / TITLE_H;
  return max(abs(q.x), abs(q.y)) < 1.0 ? textureLod(tTitle, q * 0.5 + 0.5, lod).r : 0.0;
}

void main() {
  /* The cloth: woven, washed often, folded in the same places for years. */
  vec2 m = vCloth;
  float n0 = texture(tNoise, m * 0.13 + 0.4).x, n1 = texture(tNoise, m * 0.7).y, n2 = texture(tNoise, m * vec2(3.7, 3.1)).x;
  vec2 cell = m / vec2(SHEET_H.x * 0.5, SHEET_H.y * 0.6667);
  vec2 line = vec2(fract(cell.x + 0.5) - 0.5, fract(cell.y) - 0.5) * vec2(SHEET_H.x * 0.5, SHEET_H.y * 0.6667);
  vec2 crease = line * exp(-line * line / 0.0009) * 26.0;
  vec3 N = normalize(vN + vec3(crease * vec2(1.5, 1.3) + (vec2(n1, n2) - 0.5) * 0.10, 0.0));
  float alb = 0.90 + 0.10 * n0 + 0.05 * (n1 - 0.5) - 0.07 * (exp(-line.x * line.x / 0.00005) + exp(-line.y * line.y / 0.00005));
  float stain = smoothstep(0.62, 0.80, texture(tNoise, m * 0.11 + 0.71).x);
  vec3 cloth = vec3(alb) * mix(vec3(1.0), vec3(0.95, 0.90, 0.80), stain * 0.5);
  /* Hem, and the shade under it. */
  vec2 edge = SHEET_H - abs(m);
  float hem = min(edge.x, edge.y);
  cloth *= mix(0.80, 1.0, smoothstep(0.0, 0.05, hem)) * (1.0 - 0.18 * smoothstep(0.006, 0.0, abs(hem - 0.055)));

  /* The gate: rounded corners, fluff along the edges, one hair that has been there since 1983. */
  vec2 g = m + uWeave;
  vec2 h = SCREEN_H - 0.012;
  float fluff = (texture(tNoise, g * 0.9 + 0.13).x - 0.5) * 0.012 + (texture(tNoise, g * 5.3).y - 0.5) * 0.008;
  vec2 c = abs(g) - h + 0.11;
  float gate = length(max(c, 0.0)) + min(max(c.x, c.y), 0.0) - 0.11 + fluff * (1.0 - uClean);
  float open = smoothstep(0.010, -0.016, gate);
  vec2 k = g - vec2(1.92, -1.80);
  float hair = smoothstep(0.009, 0.002, abs(length(k - vec2(0.03 * sin(uClock * 31.0), 0.0)) - 0.21 - 0.02 * sin(atan(k.y, k.x) * 5.0))) * step(0.0, k.y) * step(k.x, 0.13);
  open *= 1.0 - 0.8 * hair * (1.0 - uClean);

  vec2 q = m / SCREEN_H;
  vec3 pic = textureLod(tPicture, clamp(q * 0.5 + 0.5, 0.0, 1.0), 0.0).rgb;
  if (uTitle > 0.0) {
    float t = 0.0;
    float lod = clamp(log2(uSoft * 0.5 * 2048.0 / (2.0 * TITLE_H.x) + 1.0), 0.0, 5.0);
    for (int i = 0; i < 12; i++) {
      float a = float(i) * 2.399963, r = sqrt((float(i) + 0.5) / 12.0) * uSoft;
      t += titleAt(g + vec2(cos(a), sin(a)) * r, lod);
    }
    t = t / 12.0 * uTitle;
    /* Letters scratched out of the film: nothing left to hold the light back. Around them the film is denser, just enough to read them by. */
    float dense = (1.0 - smoothstep(0.55, 1.75, length(g / vec2(1.8, 0.46)))) * uTitle;
    pic *= mix(1.0, min(1.0, uVeil / (luma(pic) + 1e-4)), dense);
    pic += vec3(1.0, 0.985, 0.94) * t * 1.15 * uThrow;
  }
  /* Scratches: two that stay, and specks that live for one frame. */
  float fr = floor(uClock * 24.0);
  float scr = smoothstep(0.004, 0.0, abs(g.x - 1.13 - 0.004 * sin(fr))) * 0.10 + smoothstep(0.003, 0.0, abs(g.x + 2.31 + 0.006 * sin(fr * 1.7))) * 0.07;
  pic *= 1.0 + scr * (1.0 - uClean) * step(0.35, texture(tNoise, vec2(g.y * 0.21 + fr * 0.37, 0.7)).x);
  vec3 s = hash33(vec3(fr, 3.0, 8.0));
  vec2 speck = g - (s.xy * 2.0 - 1.0) * SCREEN_H * 0.95;
  pic *= 1.0 - 0.75 * (1.0 - uClean) * step(0.72, s.z) * smoothstep(0.022, 0.008, length(speck * vec2(1.0, 0.7 + s.z * 0.6)));

  vec3 L = normalize(LENS - vP);
  float nl = max(dot(N, L), 0.0) / max(L.z, 0.2);
  /* Between the film and the hem the cloth only has what the garage gives back. */
  vec3 room = (uGroup[0] + uGroup[1] + uGroup[3]) * 0.012 + mixGroups(vec4(0.0, 0.0, volumeAt(vP + vec3(0.0, 0.0, 0.3)).z, 0.0));
  vec3 spill = textureLod(tPicture, clamp(q * 0.45 + 0.5, 0.0, 1.0), 4.0).rgb * uThrow * (0.10 * exp(-max(gate, 0.0) * 9.0) + 0.05) * (1.0 - open);
  emit(vP, vec3(0.0), vec4(0.0), cloth * (pic * open * nl + room + spill), vec4(0.0));
}`;

export class Sheet {
  readonly geometry = clothGeometry(96, 60);
  readonly uniforms: Uniforms;
  readonly materials: { BEAUTY: RawShaderMaterial; REFLECTION: RawShaderMaterial };
  private readonly title: CanvasTexture;

  constructor(shared: SharedUniforms, title: string, wind: Uniforms) {
    const t = titleTexture(title);
    this.title = t.map;
    this.uniforms = {
      tTitle: { value: t.map },
      uTitle: { value: 0 },
      uSoft: { value: 0 },
      uOpen: { value: 0 },
      uHinge: { value: t.hinge },
      uVeil: { value: 0.03 },
      uClean: { value: 0 },
      uClock: { value: 0 },
      uWeave: { value: new Vector2() },
    };
    const make = (v: 'BEAUTY' | 'REFLECTION'): RawShaderMaterial =>
      under('SCREEN', rawMaterial({ vertexShader: VERT, fragmentShader: FRAG, side: DoubleSide, uniforms: { ...passUniform(v), ...shared, ...lightUniforms, ...wind, ...this.uniforms } }));
    this.materials = { BEAUTY: make('BEAUTY'), REFLECTION: make('REFLECTION') };
  }

  dispose(): void {
    [this.geometry, this.materials.BEAUTY, this.materials.REFLECTION, this.title].forEach((d) => d.dispose());
  }
}

/** Where the title and its brackets reach to on the sheet, for whoever has to click on it: half width, half height. */
export const titleReach = new Vector4(TITLE.hw, TITLE.hh, 0, 0);

/** The film finds its place in the gate: slips past, slower and slower, then holds. Frames left to go, t from 0 to 1. */
export const settle = (t: number): number => (t >= 1 ? 0 : -2.35 * Math.pow(1 - t, 2.4) * (1 - smoothstep(0.92, 1, t)));

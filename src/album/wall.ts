import { BufferAttribute, BufferGeometry, CanvasTexture, CustomBlending, LinearFilter, LinearMipmapLinearFilter, NoColorSpace, OneFactor, OneMinusSrcAlphaFactor, SrcAlphaFactor, ZeroFactor } from 'three';
import type { RawShaderMaterial } from 'three';
import { rawMaterial } from '../garage/core/gpu.ts';
import type { Uniforms } from '../garage/core/gpu.ts';
import { LIT_FRAG, LIT_VERT, passUniform } from '../garage/glsl/lit.ts';
import type { SharedUniforms } from '../garage/glsl/lit.ts';
import { setLine } from '../garage/ui/glyphs.ts';
import { chartUv, G, KIND } from '../garage/world/layout.ts';
import type { Chart } from '../garage/world/layout.ts';
import { lightUniforms, under } from '../garage/world/lights.glsl.ts';
import type { WorldTextures } from '../garage/world/textures.ts';
import { onWall } from './page.ts';
import type { Line, WallShot } from './page.ts';

/** Rows the shader keeps apart: the tracks and the way back. */
export const ROWS = 12;
/** Step of the green channel from one row to the next. */
const STEP = 20;

/**
 * The list as somebody with a stencil and a can would leave it.
 * r paint, g which row, b paint that only shows while its row is lit.
 */
export function paintWall(s: WallShot, size: number, anisotropy: number): CanvasTexture {
  const [x0, y0, w, h] = s.region;
  const c = document.createElement('canvas');
  const k = Math.min(size / w, size / h);
  c.width = Math.round(w * k);
  c.height = Math.round(h * k);
  const g = c.getContext('2d')!;
  g.fillStyle = '#000';
  g.fillRect(0, 0, c.width, c.height);
  // Canvas pixels per page pixel, and where the page starts on the canvas.
  const z = k / s.scale;
  const [ox, oy] = onWall(s, 0, 0);
  const left = (ox - x0) * k;
  const top = (y0 + h - oy) * k;
  g.setTransform(z, 0, 0, z, left, top);
  s.rows.forEach((r, i) => {
    g.fillStyle = `rgb(0,${(i + 1) * STEP},0)`;
    g.fillRect(r.x, r.y, r.w, r.h);
  });
  g.globalCompositeOperation = 'lighter';
  g.lineJoin = 'miter';
  g.lineCap = 'butt';
  const write = (l: Line): void => {
    const line = setLine(l.text, l.tracking);
    const u = l.cap / 100;
    const ink = l.shy ? '0,0,255' : '255,0,0';
    g.save();
    g.setTransform(z * u, 0, 0, z * u, left + l.x * z, top + l.y * z);
    // The bridges that hold the plate together: everything is sprayed except those.
    const open = new Path2D();
    let from = -60;
    for (const q of line.glyphs) {
      open.rect(from, -60, q.x + 27.5 - from, 240);
      from = q.x + 32.5;
    }
    open.rect(from, -60, line.width + 80 - from, 240);
    g.clip(open);
    for (const q of line.glyphs) {
      g.save();
      g.translate(q.x, 0);
      const p = new Path2D(q.d);
      // A breath of paint gets under the plate.
      for (const [more, a] of [[15, 0.05], [7, 0.1]] as const) {
        g.strokeStyle = `rgba(${ink},${a})`;
        g.lineWidth = l.weight + more;
        g.stroke(p);
      }
      g.strokeStyle = `rgb(${ink})`;
      g.lineWidth = l.weight;
      g.stroke(p);
      g.restore();
    }
    g.restore();
  };
  [...s.rows.flatMap((r) => r.lines), ...s.notes].forEach(write);
  const t = new CanvasTexture(c);
  t.colorSpace = NoColorSpace;
  t.flipY = false;
  t.minFilter = LinearMipmapLinearFilter;
  t.magFilter = LinearFilter;
  t.anisotropy = anisotropy;
  return t;
}

/** One rectangle, a hair in front of the concrete, with the light of the concrete. */
export function wallGeometry(s: WallShot, charts: readonly Chart[], lightmapScale: number): BufferGeometry {
  const chart = charts.find((c) => c.kind === KIND.WALL && c.face === 2)!;
  const [x0, y0, w, h] = s.region;
  const pos: number[] = [];
  const lm: number[] = [];
  const uv: number[] = [];
  for (const [a, b] of [[0, 0], [1, 0], [1, 1], [0, 1]] as const) {
    const x = x0 + a * w;
    const y = y0 + b * h;
    pos.push(x, y, G.zMin + 0.005);
    lm.push(...chartUv(chart, (x + G.halfW) / (2 * G.halfW), y / G.ceil, lightmapScale));
    uv.push(a, 1 - b);
  }
  const g = new BufferGeometry();
  g.setAttribute('position', new BufferAttribute(new Float32Array(pos), 3));
  g.setAttribute('aLm', new BufferAttribute(new Float32Array(lm), 2));
  g.setAttribute('aUv', new BufferAttribute(new Float32Array(uv), 2));
  g.setIndex([0, 1, 2, 0, 2, 3]);
  return g;
}

const VERT = /* glsl */ `
${LIT_VERT}
in vec3 position;
in vec2 aLm;
in vec2 aUv;
out vec3 vP;
out vec2 vLm;
out vec2 vUv;
void main() {
  vec4 w = modelMatrix * vec4(position, 1.0);
  vP = vec3(w.x, w.y * uMirrorY, w.z);
  vLm = aLm; vUv = aUv;
  gl_Position = projectionMatrix * viewMatrix * w;
}`;

const FRAG = /* glsl */ `
${LIT_FRAG}
in vec3 vP;
in vec2 vLm;
in vec2 vUv;
uniform sampler2D tWall;
uniform sampler2D tConcrete;
uniform float uRow[${ROWS}];    /* a torch held on it by whoever points at it */
uniform float uSeen[${ROWS}];   /* found yet? */
uniform float uRest;            /* what the paint gives back without anybody pointing */
void main() {
  vec4 t = texture(tWall, vUv);
  int i = int(t.g * 255.0 / ${STEP.toFixed(1)} + 0.5) - 1;
  float lit = i >= 0 ? uRow[min(i, ${ROWS - 1})] : 0.0;
  float seen = i >= 0 ? uSeen[min(i, ${ROWS - 1})] : uSeen[${ROWS - 1}];
  vec2 m = vP.xy;
  vec4 con = texture(tConcrete, m / 2.4);
  float n = texture(tNoise, m * 0.55).x, n2 = texture(tNoise, m * 2.6 + 0.3).y;
  /* Thin where the concrete is rough, never so thin that a letter goes missing. */
  float wear = smoothstep(0.26, 0.52, n * 0.75 + (con.z - 0.32) * 0.7 + (n2 - 0.5) * 0.7 + 0.12);
  float a = max(t.r, t.b * smoothstep(0.1, 0.9, lit)) * mix(0.5, 1.0, wear);
  if (a < 0.004) discard;
  vec3 N = vec3(0.0, 0.0, 1.0);
  vec3 c = vec3(0.78, 0.76, 0.68) * con.z * 2.0;
  vec4 e = texture(tLightmap, vLm);
  /* Glass beads in the paint: they send a torch straight back to whoever holds it. */
  vec3 back = TORCH_C * (torchAt(vP) * 0.42 * seen + uRest * seen + 0.30 * lit);
  emit(vP, c, e, loose(vP, N) * c / PI + back * (0.7 + 0.6 * con.z), vec4(0.0));
  outColor.a = a;
}`;

export function createWallMaterials(shared: SharedUniforms, tex: WorldTextures, uniforms: Uniforms): { BEAUTY: RawShaderMaterial; REFLECTION: RawShaderMaterial } {
  const make = (v: 'BEAUTY' | 'REFLECTION'): RawShaderMaterial =>
    under(
      'SCREEN',
      rawMaterial({
        vertexShader: VERT,
        fragmentShader: FRAG,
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
        uniforms: { ...passUniform(v), ...shared, ...lightUniforms, tConcrete: { value: tex.concrete }, ...uniforms },
      }),
    );
  return { BEAUTY: make('BEAUTY'), REFLECTION: make('REFLECTION') };
}

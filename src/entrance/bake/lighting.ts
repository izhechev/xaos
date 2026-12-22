import {
  BufferAttribute,
  BufferGeometry,
  Camera,
  DoubleSide,
  HalfFloatType,
  LinearFilter,
  Mesh,
  RGBAFormat,
  Vector3,
  Vector4,
  WebGL3DRenderTarget,
} from 'three';
import type { RawShaderMaterial, Texture, WebGLRenderer, WebGLRenderTarget } from 'three';
import { COMMON, PRECISION } from '../glsl/common.ts';
import { FullscreenPass, makeTarget, rawMaterial } from '../core/gpu.ts';
import { ATLAS, G } from '../world/layout.ts';
import type { Chart } from '../world/layout.ts';
import { LIGHTS_GLSL, lightUniforms } from '../world/lights.glsl.ts';
import { SCENE_GLSL } from './scene.glsl.ts';

/**
 * Global illumination, solved on the GPU while the visitor is still in the dark.
 *
 * Every texel stores irradiance for four light circuits (one per channel) at
 * unit intensity. At run time the scene is relit by a dot product, so tubes can
 * fail and flicker with correct soft shadows and bounce light for the price of a
 * texture fetch.
 */

/** Irradiance inside the beam that falls through the breach. */
export const BEAM_POWER = 9;

const DIRECT = /* glsl */ `
#define BEAM_POWER ${BEAM_POWER.toFixed(1)}
/* Light reaching p from every circuit. n = vec3(0) returns fluence instead of irradiance. */
float facing(vec3 n, vec3 l) { return dot(n, n) < 0.5 ? 1.0 : max(dot(n, l), 0.0); }

float tubeLight(int i, vec3 p, vec3 n, float xi) {
  vec3 q = mix(uTubeA[i].xyz, uTubeB[i].xyz, xi);
  vec3 l = q - p;
  float d2 = dot(l, l), d = sqrt(d2);
  l /= d;
  float c = facing(n, l);
  if (c <= 0.0) return 0.0;
  vec3 ax = normalize(uTubeB[i].xyz - uTubeA[i].xyz);
  float broadside = sqrt(max(0.0, 1.0 - sq(dot(ax, l))));
  float housing = mix(0.05, 1.0, smoothstep(-0.12, 0.3, -dot(l, uTubeN[i].xyz)));
  float e = uTubeB[i].w * c * broadside * housing / (d2 + 0.03);
  if (e < 1e-4 || blocked(p, l, d)) return 0.0;
  return e;
}

float bulbLight(int i, vec3 p, vec3 n, vec3 xi) {
  vec3 l = uBulbP[i].xyz + (xi - 0.5) * 0.16 - p;
  float d2 = dot(l, l), d = sqrt(d2);
  l /= d;
  float c = facing(n, l) * smoothstep(-0.05, 0.35, -dot(l, uBulbN[i].xyz));
  float e = uBulbN[i].w * c / (d2 + 0.03);
  if (e < 1e-4 || blocked(p, l, d)) return 0.0;
  return e;
}

float breachLight(vec3 p, vec3 n, vec3 xi) {
  float e = 0.0;
#ifndef VOLUME
  /* The beam itself: nearly parallel, a few degrees of softness. */
  float a = xi.x * TAU, r = sqrt(xi.y) * 0.05;
  vec3 l = normalize(-HOLE_DIR + vec3(cos(a) * r, 0.0, sin(a) * r));
  float c = facing(n, l), t = (CEIL - p.y) / l.y;
  if (c > 0.0 && holeSd((p + l * t).xz) < 0.0 && !blocked(p, l, t)) e += BEAM_POWER * c;
#endif
  /* Skylight: the opening as an area source. */
  vec2 h = HOLE_C + (xi.yz * 2.0 - 1.0) * HOLE_R * 1.12;
  if (holeSd(h) < 0.0) {
    vec3 v = vec3(h.x, CEIL, h.y) - p;
    float d2 = dot(v, v), d = sqrt(d2);
    v /= d;
    float k = facing(n, v) * max(v.y, 0.0) * 4.0 * HOLE_R.x * HOLE_R.y * 1.25 / (d2 + 0.2);
    if (k > 1e-4 && !blocked(p, v, d)) e += 0.55 * k;
  }
  return e;
}

vec4 directLight(vec3 p, vec3 n, vec3 xi, int m) {
  return vec4(
    tubeLight(m % N_STRUGGLE, p, n, xi.x) * float(N_STRUGGLE),
    breachLight(p, n, xi),
    bulbLight(m % NB, p, n, xi) * float(NB),
    tubeLight(N_STRUGGLE + m % N_KEY, p, n, xi.x) * float(N_KEY)
  );
}
const vec3 R3 = vec3(0.8191725134, 0.6710436067, 0.5497004779);
`;

const LIGHTMAP_VERT = /* glsl */ `
in vec3 position;
in vec3 aP;
in vec3 aN;
in vec4 aRect;
out vec3 vP;
flat out vec3 vN;
flat out vec4 vRect;
void main() { vP = aP; vN = aN; vRect = aRect; gl_Position = vec4(position.xy * 2.0 - 1.0, 0.0, 1.0); }`;

const LIGHTMAP_FRAG = /* glsl */ `
${PRECISION}
${COMMON}
${SCENE_GLSL}
${LIGHTS_GLSL}
${DIRECT}
in vec3 vP;
flat in vec3 vN;
flat in vec4 vRect;
out vec4 o;
uniform sampler2D tPrev;
uniform int uPass;
uniform float uBlend;
const int SPP = 2;
void main() {
  vec3 p = clamp(vP, vec3(-HALF_W + 0.02, 0.0, Z_MIN + 0.02), vec3(HALF_W - 0.02, CEIL, Z_MAX - 0.02)) + vN * 0.012;
  vec3 r0 = hash33(vec3(gl_FragCoord.xy, 1.0)), r1 = hash33(vec3(gl_FragCoord.xy, 2.0));
  vec3 T = normalize(abs(vN.y) > 0.5 ? cross(vN, vec3(0, 0, 1)) : cross(vN, vec3(0, 1, 0)));
  vec3 B = cross(vN, T);
  vec4 s = vec4(0.0);
  for (int j = 0; j < SPP; j++) {
    int m = uPass * SPP + j;
    vec3 xi = fract(r0 + float(m + 1) * R3), xj = fract(r1 + float(m + 1) * R3.yzx);
    s += directLight(p, vN, xi, m);
    float a = xj.x * TAU, r = sqrt(xj.y);
    vec3 d = normalize(T * (cos(a) * r) + B * (sin(a) * r) + vN * sqrt(1.0 - xj.y));
    vec2 uv; float alb;
    traceSurface(p, d, uv, alb);
    if (alb > 0.0) s += alb * textureLod(tPrev, uv, 0.0);
  }
  o = mix(texelFetch(tPrev, ivec2(gl_FragCoord.xy), 0), s / float(SPP), uBlend);
}`;

/** Edge-aware clean-up that also grows light into texels hidden inside other solids. */
const DENOISE_FRAG = /* glsl */ `
${PRECISION}
${COMMON}
${SCENE_GLSL}
in vec3 vP;
flat in vec3 vN;
flat in vec4 vRect;
out vec4 o;
uniform sampler2D tPrev;
uniform float uStep;
uniform float uSharp;
void main() {
  ivec2 c = ivec2(gl_FragCoord.xy), lo = ivec2(vRect.xy), hi = ivec2(vRect.xy + vRect.zw) - 1;
  vec3 dx = dFdx(vP), dy = dFdy(vP);
  bool self = buried(vP + vN * 0.02);
  vec4 mid = texelFetch(tPrev, c, 0), s = vec4(0.0), w = vec4(0.0);
  for (int y = -2; y <= 2; y++) for (int x = -2; x <= 2; x++) {
    ivec2 q = clamp(c + ivec2(x, y) * int(uStep), lo, hi);
    vec2 d = vec2(q - c);
    if (buried(vP + vN * 0.02 + dx * d.x + dy * d.y)) continue;
    vec4 v = texelFetch(tPrev, q, 0);
    float g = exp(-0.35 * float(x * x + y * y));
    vec4 k = self ? vec4(g) : g * exp(-uSharp * abs(v - mid) / (0.5 * (v + mid) + 0.002));
    s += v * k; w += k;
  }
  o = w.x + w.y > 0.0 ? s / max(w, 1e-5) : mid;
}`;

const VOLUME_FRAG = /* glsl */ `
#define VOLUME
${PRECISION}
${COMMON}
${SCENE_GLSL}
${LIGHTS_GLSL}
${DIRECT}
in vec2 vUv;
out vec4 o;
uniform sampler2D tPrev;
uniform float uSlice;
uniform vec3 uCell;
const int SPP = 24;
void main() {
  vec3 c = vec3(vUv, uSlice);
  vec3 lo = vec3(-HALF_W, 0.0, Z_MIN), size = vec3(2.0 * HALF_W, CEIL, Z_LEN);
  vec3 r0 = hash33(vec3(gl_FragCoord.xy, uSlice * 997.0)), r1 = hash33(vec3(gl_FragCoord.xy, uSlice * 997.0 + 400.0));
  vec4 s = vec4(0.0);
  float n = 0.0;
  for (int m = 0; m < SPP; m++) {
    vec3 xi = fract(r0 + float(m + 1) * R3), xj = fract(r1 + float(m + 1) * R3.yzx);
    vec3 p = lo + clamp(c + (xj.zxy - 0.5) * uCell * 0.9, vec3(0.004), vec3(0.996)) * size;
    if (buried(p)) continue;
    s += directLight(p, vec3(0.0), xi, m) / (4.0 * PI);
    float z = 1.0 - 2.0 * xj.x, a = xj.y * TAU, r = sqrt(max(0.0, 1.0 - z * z));
    vec2 uv; float alb;
    traceSurface(p, vec3(r * cos(a), z, r * sin(a)), uv, alb);
    if (alb > 0.0) s += alb / PI * textureLod(tPrev, uv, 0.0);
    n += 1.0;
  }
  o = n > 0.0 ? s / n : vec4(0.0);
}`;

export interface BakeOptions {
  /** 1 = full atlas, 0.5 = quarter the texels. */
  scale: number;
  passes: number;
  volume: readonly [number, number, number];
}

export interface SculptureMask {
  texture: Texture;
  /** min x, min y, 1/width, 1/height in world space. */
  box: Vector4;
}

function chartQuads(charts: Chart[], scale: number): BufferGeometry {
  const n = charts.length * 6;
  const pos = new Float32Array(n * 3);
  const wp = new Float32Array(n * 3);
  const wn = new Float32Array(n * 3);
  const rect = new Float32Array(n * 4);
  const p = new Vector3();
  let k = 0;
  for (const c of charts) {
    const [x, y, w, h] = c.rect;
    // Extrapolate half a texel so texel centres land exactly on chart-local 0..1.
    const es = 0.5 / (w * scale - 1);
    const et = 0.5 / (h * scale - 1);
    for (const [a, b] of [[0, 0], [1, 0], [1, 1], [0, 0], [1, 1], [0, 1]] as const) {
      pos.set([(x + a * w) / ATLAS.w, (y + b * h) / ATLAS.h, 0], k * 3);
      const s = a ? 1 + es : -es;
      const t = b ? 1 + et : -et;
      p.copy(c.origin).addScaledVector(c.u, s).addScaledVector(c.v, t);
      wp.set([p.x, p.y, p.z], k * 3);
      wn.set([c.n.x, c.n.y, c.n.z], k * 3);
      rect.set([x * scale, y * scale, w * scale, h * scale], k * 4);
      k++;
    }
  }
  const g = new BufferGeometry();
  g.setAttribute('position', new BufferAttribute(pos, 3));
  g.setAttribute('aP', new BufferAttribute(wp, 3));
  g.setAttribute('aN', new BufferAttribute(wn, 3));
  g.setAttribute('aRect', new BufferAttribute(rect, 4));
  return g;
}

export class LightBaker {
  readonly volume: WebGL3DRenderTarget;
  private a: WebGLRenderTarget;
  private b: WebGLRenderTarget;
  private readonly mesh: Mesh;
  private readonly gather: RawShaderMaterial;
  private readonly denoise: RawShaderMaterial;
  private readonly slice: FullscreenPass;
  private readonly camera = new Camera();
  private pass = 0;
  private z = 0;
  private denoised = 0;

  constructor(
    private readonly renderer: WebGLRenderer,
    charts: Chart[],
    private readonly o: BakeOptions,
    mask: SculptureMask | null,
  ) {
    const w = ATLAS.w * o.scale;
    const h = ATLAS.h * o.scale;
    this.a = makeTarget(w, h);
    this.b = makeTarget(w, h);
    const scene = {
      ...lightUniforms,
      tSculpture: { value: mask?.texture ?? null },
      uSculptureBox: { value: mask?.box ?? new Vector4() },
      uHasSculpture: { value: mask ? 1 : 0 },
      uInset: { value: 0.5 / o.scale },
    };
    this.gather = rawMaterial({
      vertexShader: LIGHTMAP_VERT,
      fragmentShader: LIGHTMAP_FRAG,
      uniforms: { ...scene, tPrev: { value: null }, uPass: { value: 0 }, uBlend: { value: 1 } },
      depthTest: false,
      depthWrite: false,
      side: DoubleSide,
    });
    this.denoise = rawMaterial({
      vertexShader: LIGHTMAP_VERT,
      fragmentShader: DENOISE_FRAG,
      uniforms: { ...scene, tPrev: { value: null }, uStep: { value: 1 }, uSharp: { value: 1.2 } },
      depthTest: false,
      depthWrite: false,
      side: DoubleSide,
    });
    this.mesh = new Mesh(chartQuads(charts, o.scale), this.gather);
    this.mesh.frustumCulled = false;

    const [vx, vy, vz] = o.volume;
    this.volume = new WebGL3DRenderTarget(vx, vy, vz, {
      type: HalfFloatType,
      format: RGBAFormat,
      minFilter: LinearFilter,
      magFilter: LinearFilter,
      depthBuffer: false,
    });
    // The beam through the breach and the sculpture's shadows are far finer than a
    // voxel; the fog adds both analytically, so the volume leaves them out.
    this.slice = new FullscreenPass(VOLUME_FRAG, {
      ...scene,
      uHasSculpture: { value: 0 },
      tPrev: { value: null },
      uSlice: { value: 0 },
      uCell: { value: new Vector3(1 / vx, 1 / vy, 1 / vz) },
    });
    for (const t of [this.a, this.b]) {
      renderer.setRenderTarget(t);
      renderer.setClearColor(0x000000, 0);
      renderer.clear();
    }
  }

  get lightmap(): Texture {
    return this.a.texture;
  }

  get progress(): number {
    const slices = this.o.volume[2];
    return (this.pass + this.denoised + (this.z / slices) * 8) / (this.o.passes + 2 + 8);
  }

  /** Runs one small slice of work. Returns true when everything is solved. */
  step(): boolean {
    const r = this.renderer;
    if (this.pass < this.o.passes) {
      this.gather.uniforms['tPrev']!.value = this.a.texture;
      this.gather.uniforms['uPass']!.value = this.pass;
      // The first passes only establish the bounces; forget them once they have settled.
      const settle = 6;
      const k = this.pass < settle ? this.pass : this.pass - settle + 1;
      this.gather.uniforms['uBlend']!.value = 1 / (k + 1);
      this.mesh.material = this.gather;
      r.setRenderTarget(this.b);
      r.render(this.mesh, this.camera);
      this.swap();
      this.pass++;
      return false;
    }
    if (this.denoised < 2) {
      this.denoise.uniforms['tPrev']!.value = this.a.texture;
      this.denoise.uniforms['uStep']!.value = this.denoised === 0 ? 1 : 2;
      this.mesh.material = this.denoise;
      r.setRenderTarget(this.b);
      r.render(this.mesh, this.camera);
      this.swap();
      this.denoised++;
      return false;
    }
    const slices = this.o.volume[2];
    if (this.z < slices) {
      this.slice.u['tPrev']!.value = this.a.texture;
      const end = Math.min(slices, this.z + 8);
      for (; this.z < end; this.z++) {
        this.slice.u['uSlice']!.value = (this.z + 0.5) / slices;
        this.slice.render(r, this.volume, this.z);
      }
      return false;
    }
    r.setRenderTarget(null);
    return true;
  }

  private swap(): void {
    const t = this.a;
    this.a = this.b;
    this.b = t;
  }

  /** Frees everything only the baker needed. */
  finish(): void {
    this.b.dispose();
    this.gather.dispose();
    this.denoise.dispose();
    this.slice.dispose();
    this.mesh.geometry.dispose();
  }

  dispose(): void {
    this.a.dispose();
    this.volume.dispose();
  }
}

export const VOLUME_BOX = {
  min: new Vector3(-G.halfW, 0, G.zMin),
  size: new Vector3(G.halfW * 2, G.ceil, G.zMax - G.zMin),
};

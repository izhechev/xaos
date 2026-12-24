import { Data3DTexture, LinearFilter, Matrix4, RedFormat, RepeatWrapping, UnsignedByteType, Vector2 } from 'three';
import type { Material, Texture, WebGLRenderer, WebGLRenderTarget } from 'three';
import { FullscreenPass, makeTarget } from '../core/gpu.ts';
import { mulberry32 } from '../core/random.ts';
import { COMMON, PRECISION } from '../glsl/common.ts';
import { SWEEP_GLSL, VOLUME_GLSL } from '../glsl/lit.ts';
import type { SharedUniforms } from '../glsl/lit.ts';
import { LAYOUT_GLSL, N_STRUGGLE, TUBES } from '../world/layout.ts';
import { under } from '../world/lights.glsl.ts';
import type { Rig } from '../world/lights.glsl.ts';

/** Tiling 3D value noise for drifting fog. */
export function makeFogNoise(n = 40): Data3DTexture {
  const rnd = mulberry32(77);
  const lattice = (m: number): Float32Array => Float32Array.from({ length: m * m * m }, () => rnd());
  const layers: [number, Float32Array, number][] = [[5, lattice(5), 0.55], [10, lattice(10), 0.3], [20, lattice(20), 0.15]];
  const data = new Uint8Array(n * n * n);
  const s = (t: number): number => t * t * (3 - 2 * t);
  let k = 0;
  for (let z = 0; z < n; z++) {
    for (let y = 0; y < n; y++) {
      for (let x = 0; x < n; x++) {
        let v = 0;
        for (const [m, l, a] of layers) {
          const fx = (x / n) * m;
          const fy = (y / n) * m;
          const fz = (z / n) * m;
          const ix = Math.floor(fx);
          const iy = Math.floor(fy);
          const iz = Math.floor(fz);
          const u = s(fx - ix);
          const w = s(fy - iy);
          const q = s(fz - iz);
          const g = (i: number, j: number, o: number): number => l[((iz + o) % m) * m * m + ((iy + j) % m) * m + ((ix + i) % m)]!;
          const e = (o: number): number => {
            const a0 = g(0, 0, o) + (g(1, 0, o) - g(0, 0, o)) * u;
            const a1 = g(0, 1, o) + (g(1, 1, o) - g(0, 1, o)) * u;
            return a0 + (a1 - a0) * w;
          };
          v += a * (e(0) + (e(1) - e(0)) * q);
        }
        data[k++] = Math.max(0, Math.min(255, Math.round(((v - 0.5) * 1.7 + 0.5) * 255)));
      }
    }
  }
  const t = new Data3DTexture(data, n, n, n);
  t.format = RedFormat;
  t.type = UnsignedByteType;
  t.minFilter = LinearFilter;
  t.magFilter = LinearFilter;
  t.wrapS = t.wrapT = t.wrapR = RepeatWrapping;
  t.unpackAlignment = 1;
  t.needsUpdate = true;
  return t;
}

const mid = (i: number): string => {
  const t = TUBES[i]!.fittings[0]!;
  const c = t.a.clone().add(t.b).multiplyScalar(0.5);
  return `vec3(${c.x.toFixed(3)}, ${c.y.toFixed(3)}, ${c.z.toFixed(3)})`;
};

/** Soft shadow of the sculpture, straight from its distance field. */
export const SCULPTURE_SHADOW_GLSL = /* glsl */ `
uniform sampler2D tSdf;          /* r: signed distance in metres, positive outside */
uniform vec4 uSculptureBox;      /* xy min, zw 1 / size */
uniform float uSculptureShadow;
#define STRUGGLE_POS ${mid(0)}
#define KEY_POS ${mid(N_STRUGGLE)}
float sdfShadow(vec2 xy, float pen) {
  vec2 uv = (xy - uSculptureBox.xy) * uSculptureBox.zw;
  vec2 o = max(abs(uv - 0.5) - 0.5, 0.0) / uSculptureBox.zw;
  float d = textureLod(tSdf, clamp(uv, 0.002, 0.998), 0.0).r + length(o);
  return mix(1.0, smoothstep(-pen, pen, d), uSculptureShadow);
}
float shadowFrom(vec3 p, vec3 l, float size) {
  if (p.z * l.z >= 0.0) return 1.0;
  float t = p.z / (p.z - l.z);
  return sdfShadow(mix(p.xy, l.xy, t), 0.02 + size * t / max(1.0 - t, 0.05));
}
float shadowBeam(vec3 p) {
  if (p.z <= 0.0) return 1.0;
  float t = p.z / HOLE_DIR.z;
  return sdfShadow(p.xy - HOLE_DIR.xy * t, 0.03 + 0.05 * t);
}
`;

const FOG_FRAG = /* glsl */ `
${PRECISION}
precision highp sampler3D;
${COMMON}
${LAYOUT_GLSL}
${VOLUME_GLSL}
${SWEEP_GLSL}
#ifndef SCREENING
${SCULPTURE_SHADOW_GLSL}
#endif
in vec2 vUv;
out vec4 o;
uniform sampler2D tDepth;
uniform sampler3D tFogNoise;
uniform mat4 uInvViewProj;
uniform vec3 uEye;
uniform vec3 uGroup[4];
uniform float uFog;
uniform float uTime;
uniform float uFrame;
uniform float uFall;
uniform int uSteps;

float hg(float c, float g) { float g2 = g * g; return (1.0 - g2) / pow(1.0 + g2 - 2.0 * g * c, 1.5); }

void main() {
  float z = textureLod(tDepth, vUv, 0.0).r;
  vec4 h = uInvViewProj * vec4(vUv * 2.0 - 1.0, z * 2.0 - 1.0, 1.0);
  vec3 d = h.xyz / h.w - uEye;
  float len = length(d);
  d /= len;
  len = min(len, 66.0);
  float j = ign(gl_FragCoord.xy + 5.588238 * mod(uFrame, 32.0));
  vec3 L = vec3(0.0);
  float T = 1.0, prev = 0.0;
#ifndef SCREENING
  float phase1 = mix(1.0, hg(dot(d, -HOLE_DIR), 0.45), 0.7);
#endif
  for (int i = 0; i < uSteps; i++) {
    float x = (float(i) + j) / float(uSteps), x1 = (float(i) + 1.0) / float(uSteps);
    float t = len * x * (0.45 + 0.55 * x), e = len * x1 * (0.45 + 0.55 * x1);
    float dt = e - prev;
    prev = e;
    vec3 p = uEye + d * t;
    vec3 q = p * vec3(0.10, 0.16, 0.10) + vec3(uTime * 0.012, -uTime * 0.004, uTime * 0.018);
    float n = textureLod(tFogNoise, q, 0.0).r;
    float n2 = textureLod(tFogNoise, q * 2.7 + 0.37, 0.0).r;
    float dens = uFog * (0.35 + 1.0 * n * (0.55 + 0.9 * n2)) * (1.0 + 1.3 * exp(-p.y * 1.5));
#ifdef SCREENING
    vec4 v = volumeAt(p);
    /* The sheet is in front of us and fog scatters forwards, so it wears a glow. */
    v.xyw *= mix(1.0, hg(dot(d, normalize(SCREEN_C - p)), 0.55), 0.6);
    vec3 s = v.x * uGroup[0] + v.y * uGroup[1] + v.z * uGroup[2] + v.w * uGroup[3];
    /* The film on its way over our heads: thin, because little of it comes back, and combed by the dust on the lens. */
    vec3 way = throwAt(p, 1.5, 0.0);
    if (way.x + way.y + way.z > 0.0) {
      vec2 fan = (p.xy - LENS.xy) / (p.z - LENS.z);
      float comb = textureLod(tFogNoise, vec3(fan * 7.0, uTime * 0.05), 0.0).r * textureLod(tFogNoise, vec3(fan.yx * 23.0, 0.4 + uTime * 0.03), 0.0).r;
      s += way * (0.25 + 2.6 * comb) * (0.35 + 1.3 * n2) * 0.55;
    }
    /* The torch shines away from us, so little of it comes back. */
    s += TORCH_C * torchAt(p) * (0.25 + 1.1 * n2) * 0.15;
#else
    if (uFall >= 0.0) {
      /* A curtain of grit coming down through the breach, tearing as it falls. */
      float front = CEIL + 0.4 - 1.5 * uFall - 0.22 * uFall * uFall;
      float body = breachBeam(p) * smoothstep(front - 0.5, front + 0.9, p.y + (n2 - 0.5) * 2.2);
      dens += uFog * 7.0 * body * smoothstep(0.35, 0.75, textureLod(tFogNoise, vec3(q.x * 4.0, q.y * 1.4 + uFall * 0.35, q.z * 4.0), 0.0).r) * exp(-uFall * 0.5);
    }
    vec4 v = volumeAt(p);
    v.x *= mix(1.0, shadowFrom(p, STRUGGLE_POS, 0.10), 0.85) * mix(1.0, hg(dot(d, normalize(STRUGGLE_POS - p)), 0.5), 0.55);
    v.y *= mix(1.0, shadowBeam(p), 0.9) * phase1;
    /* The key hangs behind the camera, and fog scatters very little back the way light came. */
    v.w *= mix(1.0, shadowFrom(p, KEY_POS, 0.10), 0.85) * mix(1.0, min(hg(dot(d, normalize(vec3(0.0, 3.6, max(p.z + 4.0, 9.0)) - p)), 0.55), 1.6), 0.85);
    vec3 s = v.x * uGroup[0] + v.y * uGroup[1] + v.z * uGroup[2] + v.w * uGroup[3];
    float sw = sweepAt(p);
    if (sw > 0.0) s += vec3(0.92, 0.97, 1.0) * sw / (4.0 * PI) * mix(1.0, shadowFrom(p, uSweepPos, 0.06), 0.9);
#endif
    float a = exp(-dens * dt);
    L += T * (1.0 - a) * s;
    T *= a;
  }
  o = vec4(L, T);
}`;

/** Depth-aware blur that hides the march's dither. */
const BLUR_FRAG = /* glsl */ `
${PRECISION}
in vec2 vUv;
out vec4 o;
uniform sampler2D tFog;
uniform sampler2D tDepth;
uniform vec2 uDir;
uniform vec2 uClip;
float lin(float z) { return uClip.x * uClip.y / (uClip.y - z * (uClip.y - uClip.x)); }
void main() {
  float c = lin(textureLod(tDepth, vUv, 0.0).r);
  vec4 s = vec4(0.0);
  float w = 0.0;
  for (int i = -3; i <= 3; i++) {
    vec2 uv = vUv + uDir * float(i);
    float d = lin(textureLod(tDepth, uv, 0.0).r);
    float k = exp(-0.18 * float(i * i)) * exp(-abs(d - c) * 1.6 / (0.3 + c * 0.12));
    s += textureLod(tFog, uv, 0.0) * k;
    w += k;
  }
  o = s / w;
}`;

export class FogPass {
  private a: WebGLRenderTarget;
  private b: WebGLRenderTarget;
  private readonly march: FullscreenPass;
  private readonly blur: FullscreenPass;
  readonly noise = makeFogNoise();
  /** Seconds since dust was shaken loose, < 0 for none. */
  readonly fall = { value: -1 };
  readonly invViewProj = new Matrix4();

  constructor(shared: SharedUniforms, sculpture: Record<string, { value: unknown }>, steps: number, private scale: number, rig: Rig = 'TUBES') {
    this.a = makeTarget(4, 4);
    this.b = makeTarget(4, 4);
    this.march = new FullscreenPass(
      FOG_FRAG,
      {
        ...shared,
        ...sculpture,
        tDepth: { value: null },
        tFogNoise: { value: this.noise },
        uInvViewProj: { value: this.invViewProj },
        uFrame: { value: 0 },
        uFall: this.fall,
        uSteps: { value: steps },
      },
    );
    under(rig, this.march.material);
    this.blur = new FullscreenPass(BLUR_FRAG, { tFog: { value: null }, tDepth: { value: null }, uDir: { value: new Vector2() }, uClip: { value: new Vector2(0.1, 100) } });
  }

  get texture(): Texture {
    return this.a.texture;
  }

  get materials(): Material[] {
    return [this.march.material, this.blur.material];
  }

  setSize(w: number, h: number): void {
    this.a.setSize(Math.max(1, Math.round(w * this.scale)), Math.max(1, Math.round(h * this.scale)));
    this.b.setSize(this.a.width, this.a.height);
  }

  render(renderer: WebGLRenderer, depth: Texture, near: number, far: number, frame: number): void {
    this.march.u['tDepth']!.value = depth;
    this.march.u['uFrame']!.value = frame;
    this.march.render(renderer, this.a);
    const u = this.blur.u;
    u['tDepth']!.value = depth;
    (u['uClip']!.value as Vector2).set(near, far);
    u['tFog']!.value = this.a.texture;
    (u['uDir']!.value as Vector2).set(1 / this.a.width, 0);
    this.blur.render(renderer, this.b);
    u['tFog']!.value = this.b.texture;
    (u['uDir']!.value as Vector2).set(0, 1 / this.a.height);
    this.blur.render(renderer, this.a);
  }

  dispose(): void {
    this.a.dispose();
    this.b.dispose();
    this.noise.dispose();
    this.march.dispose();
    this.blur.dispose();
  }
}

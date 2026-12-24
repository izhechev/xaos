import { Vector2, Vector4 } from 'three';
import type { RawShaderMaterial } from 'three';
import { rawMaterial } from '../core/gpu.ts';
import type { Uniforms } from '../core/gpu.ts';
import { LIT_FRAG, passUniform } from '../glsl/lit.ts';
import type { SharedUniforms } from '../glsl/lit.ts';
import { SURFACE_VERT } from './concrete.material.ts';
import { lightUniforms } from './lights.glsl.ts';
import { TILE } from './textures.ts';
import type { WorldTextures } from './textures.ts';

export const RIPPLES = 4;

/** x0, z0, width, depth covered by the floor map: under the sculpture, and in front of the sheet. */
export const FLOOR_MAP = { TUBES: [-17.5, -19, 35, 35], SCREEN: [-9, -39.5, 18, 18] } as const;

export const floorUniforms = {
  tReflection: { value: null as unknown },
  uResolution: { value: new Vector2(1, 1) },
  uReflectionLods: { value: 8 },
  /** xz centre, start time, strength */
  uRipple: { value: Array.from({ length: RIPPLES }, () => new Vector4(0, 0, -100, 0)) },
};

/** What is painted in front of the sheet. */
export const nameUniforms = {
  /** r paint, g which bay in steps of a fifth, b pool of light over the bay, which is also where the floor stays dry */
  tNames: { value: null as unknown },
  /** x0, z0, 1 / width, 1 / depth */
  uNames: { value: new Vector4(0, 0, 1, 1) },
  /** Light over each bay, 0..1. */
  uBay: { value: new Vector4(0, 0, 0, 0) },
  /** Light that comes back out of the glass beads in the paint. */
  uBeads: { value: 0 },
};

const mapGlsl = (m: readonly number[]): string => `vec4(${m.map((v) => v.toFixed(1)).join(', ')})`;

const FLOOR_FRAG = /* glsl */ `
${LIT_FRAG}
in vec3 vP;
in vec3 vN;
in vec3 vT;
in vec2 vLm;
flat in vec4 vInfo;
in float vWear;
in vec3 vL0;
in vec3 vL1;
in vec3 vL2;
in vec3 vL3;
uniform sampler2D tConcrete;
uniform sampler2D tCrack;
uniform sampler2D tFloor;
uniform sampler2D tReflection;
uniform vec2 uResolution;
uniform float uReflectionLods;
uniform vec4 uRipple[${RIPPLES}];
uniform mat4 viewMatrix;
#ifdef SCREENING
uniform sampler2D tNames;
uniform vec4 uNames;
uniform vec4 uBay;
uniform float uBeads;
#define FLOOR_MAP ${mapGlsl(FLOOR_MAP.SCREEN)}
#else
#define FLOOR_MAP ${mapGlsl(FLOOR_MAP.TUBES)}
#endif

#define T_CON ${TILE.concrete.toFixed(2)}
#define T_CRK ${TILE.crack.toFixed(2)}

/* Standing water: the slab was never level. */
float waterLevel(vec2 xz, float dry, out float damp) {
  float n = texture(tNoise, xz * 0.034 + vec2(0.13, 0.41)).x;
  float d = texture(tNoise, xz * 0.15 + 0.3).x;
  /* The aisle sags in front of the sculpture, so that is where it all collects. */
#ifdef SCREENING
  /* Closer to the sheet than two metres the water would only show the gap under it. */
  float pool = smoothstep(6.0, 2.4, abs(xz.x)) * smoothstep(1.0, 2.1, xz.y - SCREEN_C.z) * 0.9;
  /* Behind it everything runs towards the end wall. */
  pool += smoothstep(8.5, 4.0, abs(xz.x + 0.6)) * smoothstep(-2.0, -5.5, xz.y - SCREEN_C.z) * 0.95;
#else
  vec2 q = (xz - vec2(0.0, 5.8)) * vec2(0.125, 0.15);
  float pool = exp(-dot(q, q) * 1.3);
#endif
  float fine = texture(tNoise, xz * 0.9).x;
  float h = n * 0.9 + (d - 0.5) * 0.42 + (fine - 0.5) * 0.05 + pool * 0.29;
  h -= dry * 0.42;
  damp = smoothstep(0.34, 0.54, h);
  return smoothstep(0.555, 0.59, h);
}

vec2 rippleSlope(vec2 xz) {
  vec2 s = vec2(0.0);
  for (int i = 0; i < ${RIPPLES}; i++) {
    vec4 r = uRipple[i];
    float t = uTime - r.z;
    if (t < 0.0 || t > 6.0 || r.w <= 0.0) continue;
    vec2 d = xz - r.xy;
    float l = length(d) + 1e-4;
    float front = t * 0.62;
    float env = exp(-sq((l - front) / (0.10 + t * 0.10))) * exp(-t * 0.75) / (0.5 + l * 1.3);
    s += d / l * sin((l - front) * 46.0 / (1.0 + t * 0.35)) * env * r.w;
  }
  return s;
}

void main() {
  vec3 N = vec3(0.0, 1.0, 0.0);
  vec2 xz = vP.xz;
#ifdef SCREENING
  vec2 nuv = (xz - uNames.xy) * uNames.zw;
  vec2 inside = step(abs(nuv - 0.5), vec2(0.5));
  vec4 names = texture(tNames, nuv) * inside.x * inside.y;
  /* The slab stands a finger higher where the names are, and no edge of a puddle was ever an oval. */
  float shore = (texture(tNoise, xz * 0.31).y - 0.5) * 0.55 + (texture(tNoise, xz * 1.3 + 0.2).x - 0.5) * 0.30;
  float dry = smoothstep(0.26, 0.66, names.b + shore * smoothstep(0.02, 0.25, names.b));
#else
  const float dry = 0.0;
#endif
  float damp, pool = waterLevel(xz, dry, damp);
  vec4 lo = texture(tNoise, xz * 0.05);
  vec4 mid = texture(tNoise, xz * 0.23);
  vec4 con = texture(tConcrete, xz / T_CON);
  vec4 con2 = texture(tConcrete, xz.yx / (T_CON * 2.7) + 0.37);
  vec4 crk = texture(tCrack, xz / T_CRK);
  vec4 paint = texture(tFloor, (xz - FLOOR_MAP.xy) / FLOOR_MAP.zw);

  vec2 nxy = (con.xy * 2.0 - 1.0) * 0.8 + (con2.xy * 2.0 - 1.0) * 0.6 + (crk.xy * 2.0 - 1.0) * 1.3;
  float alb = con.z * 2.0 * mix(1.0, con2.z * 2.0, 0.6) * (0.55 + 0.9 * lo.x);
  alb *= 1.0 - 0.8 * crk.z;
  alb *= 1.0 - 0.3 * crk.w;
  vec3 col = vec3(0.225, 0.22, 0.21) * alb;

  /* Bay markings, worn to ghosts, plus tyre rubber and oil. */
  float wear = smoothstep(0.36, 0.62, mid.x + (con.z - 0.5) * 0.9 + (lo.y - 0.5) * 0.4);
  col = mix(col, vec3(0.42, 0.41, 0.36) * (0.6 + 0.5 * mid.y), paint.r * wear * 0.62);
  col *= 1.0 - 0.62 * paint.g;
  col *= 1.0 - 0.8 * paint.b;

#ifdef SCREENING
  /* The names: road paint, chipped where the slab is rough, never enough to lose a letter. */
  float chip = smoothstep(0.30, 0.50, mid.x * 0.6 + con.z * 0.62 + (lo.y - 0.5) * 0.3);
  float name = names.r * mix(0.45, 1.0, chip);
  col = mix(col, vec3(0.60, 0.60, 0.55) * (0.75 + 0.5 * con.z), name);
#endif

  /* Water darkens the pores first, then fills them. */
  float rough = mix(0.62 + 0.25 * con.w, 0.30 + 0.14 * mid.x, damp);
  col *= mix(1.0, 0.42, damp);
  rough = mix(rough, 0.03, pool);
  nxy *= mix(mix(1.0, 0.45, damp), 0.0, pool);

  vec2 rip = rippleSlope(xz) * pool;
  /* A breath of air keeps the pools from being perfect mirrors. Unrelated wavelengths, so it never repeats. */
  vec2 air = vec2(0.0);
  air += vec2(0.80, 0.60) * cos(dot(xz, vec2(0.80, 0.60)) * 5.1 + uTime * 0.83);
  air += vec2(-0.42, 0.91) * cos(dot(xz, vec2(-0.42, 0.91)) * 7.7 + uTime * 1.07 + 1.3);
  air += vec2(0.97, -0.24) * cos(dot(xz, vec2(0.97, -0.24)) * 12.3 - uTime * 1.31 + 4.1) * 0.6;
  air += vec2(0.21, 0.98) * cos(dot(xz, vec2(0.21, 0.98)) * 17.9 + uTime * 1.73 + 2.2) * 0.4;
  vec2 water = air * 0.0024 * (0.35 + 1.3 * mid.x) * pool + rip * 0.30;

  vec3 Nm = normalize(vec3(nxy.x + water.x, 1.0, nxy.y + water.y));
  vec4 e = texture(tLightmap, vLm);
  vec3 l0 = normalize(vL0), l1 = normalize(vL1), l2 = normalize(vL2), l3 = normalize(vL3);
  vec4 bump = vec4(tilt(Nm, N, l0), tilt(Nm, N, l1), tilt(Nm, N, l2), tilt(Nm, N, l3));

  if (PROBE) {
    /* The chrome sees the floor from above: mostly diffuse, water a touch darker. */
    emit(vP, col, e * bump, vec3(0.0), vec4(0.0));
    return;
  }
  vec3 V = normalize(uEye - vP);
  float nv = max(dot(Nm, V), 0.02);
  float F0 = 0.025;
  float F = F0 + (1.0 - F0) * pow(1.0 - nv, mix(5.0, 4.0, pool));
  F *= mix(1.0, 0.55, smoothstep(0.1, 0.6, rough));

  /* Mirror image, displaced by the bumps and blurred by roughness and distance. */
  float dist = length(uEye - vP);
  vec2 suv = gl_FragCoord.xy / uResolution;
  vec3 nv3 = (viewMatrix * vec4(Nm - N, 0.0)).xyz;
  vec2 off = vec2(nv3.x, nv3.y + nv3.z * 0.35) * mix(0.10, 0.55, pool) ;
  float lod = clamp(log2(1.0 + rough * 95.0), 0.0, uReflectionLods);
  lod = mix(lod, 0.35, pool);
  vec3 refl = vec3(0.0);
  float wsum = 0.0;
  /* Rough wet concrete smears reflections towards the viewer. */
  float smear = rough * 0.20 * (1.0 - pool);
  float j = ign(gl_FragCoord.xy) - 0.5;
  for (int i = 0; i < 5; i++) {
    float k = (float(i) - 2.0 + j) / 2.5;
    float w = exp(-k * k * 1.6);
    refl += textureLod(tReflection, clamp(suv + off + vec2(0.0, k * smear), 0.002, 0.998), lod).rgb * w;
    wsum += w;
  }
  refl /= wsum;

  vec3 extra = refl * F + loose(vP, Nm) * col / PI;
#ifdef SCREENING
  /* Somebody holds a torch over a bay: the slab takes some of it, the beads in the paint send it straight back. */
  int bay = int(names.g * 5.0 + 0.5) - 1;
  float lit = bay >= 0 ? uBay[bay] : 0.0;
  const vec3 TORCH = vec3(0.98, 1.0, 0.93);
  extra += TORCH * names.b * lit * (col * 0.42 + 0.10 * glint(Nm, V, normalize(vec3(0.15, 1.0, 0.35)), max(rough, 0.18)));
  extra += TORCH * name * (uBeads + 0.62 * lit);
#endif
  emit(vP, col * (1.0 - F), e * bump, extra, vec4(0.0));
}`;

export function createFloorMaterial(shared: SharedUniforms, tex: WorldTextures, floorMap: unknown, variant: 'BEAUTY' | 'PROBE', extra: Uniforms = {}): RawShaderMaterial {
  return rawMaterial({
    vertexShader: SURFACE_VERT,
    fragmentShader: FLOOR_FRAG,
    uniforms: {
      ...passUniform(variant),
      ...shared,
      ...lightUniforms,
      ...floorUniforms,
      tConcrete: { value: tex.concrete },
      tCrack: { value: tex.crack },
      tFloor: { value: floorMap },
      ...extra,
    },
  });
}

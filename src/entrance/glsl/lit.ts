import { Vector3 } from 'three';
import type { IUniform } from 'three';
import { BEAM_POWER, VOLUME_BOX } from '../bake/lighting.ts';
import { LIGHTS_GLSL } from '../world/lights.glsl.ts';
import { LAYOUT_GLSL } from '../world/layout.ts';
import { COMMON, PRECISION } from './common.ts';

/**
 * Lighting shared by every surface in the garage. The same shader serves three
 * passes, told apart by a uniform: compiling is what the visitor waits for, and
 * three copies would mean waiting three times. The two that fill the screen, concrete
 * and chrome, are worth a copy of their own (fixedPass): it saves a quarter of a frame.
 *   BEAUTY      fog is added later in screen space
 *   REFLECTION  mirrored under the wet floor, fogs itself with a few steps
 *   PROBE       writes one light circuit per channel for the chrome's cube map
 */
export type Variant = 'BEAUTY' | 'REFLECTION' | 'PROBE';
const VARIANTS: readonly Variant[] = ['BEAUTY', 'REFLECTION', 'PROBE'];
export const passUniform = (v: Variant): { uVariant: IUniform<number> } => ({ uVariant: { value: VARIANTS.indexOf(v) } });
export const fixedPass = (v: Variant): { VARIANT: number } => ({ VARIANT: VARIANTS.indexOf(v) });

export interface SharedUniforms {
  [name: string]: IUniform;
  uGroup: IUniform<Vector3[]>;
  uEye: IUniform<Vector3>;
  uTime: IUniform<number>;
  tVolume: IUniform;
  tLightmap: IUniform;
  tNoise: IUniform;
  uFog: IUniform<number>;
  uMirrorY: IUniform<number>;
  uSweepPos: IUniform<Vector3>;
  uSweepDir: IUniform<Vector3>;
  uSweep: IUniform<number>;
  uArcPos: IUniform<Vector3>;
  uArc: IUniform<number>;
}

export function createSharedUniforms(): SharedUniforms {
  return {
    uGroup: { value: [new Vector3(1, 1, 1), new Vector3(1, 1, 1), new Vector3(1, 0, 0), new Vector3(1, 1, 1)] },
    uEye: { value: new Vector3() },
    uTime: { value: 0 },
    tVolume: { value: null },
    tLightmap: { value: null },
    tNoise: { value: null },
    uFog: { value: 0.03 },
    uMirrorY: { value: 1 },
    uSweepPos: { value: new Vector3(0, 2.6, 9) },
    uSweepDir: { value: new Vector3(0, 0, -1) },
    uSweep: { value: 0 },
    uArcPos: { value: new Vector3() },
    uArc: { value: 0 },
  };
}

const f = (n: number): string => n.toFixed(4);
const v3 = (v: Vector3): string => `vec3(${f(v.x)}, ${f(v.y)}, ${f(v.z)})`;

export const SWEEP_GLSL = /* glsl */ `
uniform vec3 uSweepPos;
uniform vec3 uSweepDir;
uniform float uSweep;
/* The travelling blade of light: a few degrees wide, very tall. Returns intensity / d^2. */
float sweepAt(vec3 p) {
  vec3 d = p - uSweepPos;
  float along = dot(d, uSweepDir);
  if (along <= 0.05 || uSweep <= 0.0) return 0.0;
  vec3 side = normalize(cross(uSweepDir, vec3(0, 1, 0)));
  float ax = dot(d, side) / along, ay = d.y / along;
  float w = smoothstep(0.062, 0.018, abs(ax)) + 0.07 * smoothstep(0.30, 0.0, abs(ax));
  return uSweep * w * smoothstep(0.62, 0.12, abs(ay)) / dot(d, d);
}
`;

/** Light that is too crisp for the baked volume: the beam falling through the breach. */
export const VOLUME_GLSL = /* glsl */ `
uniform sampler3D tVolume;
#define VOL_MIN ${v3(VOLUME_BOX.min)}
#define VOL_SIZE ${v3(VOLUME_BOX.size)}
#define BEAM_POWER ${BEAM_POWER.toFixed(1)}
float breachBeam(vec3 p) {
  float t = (CEIL - p.y) / -HOLE_DIR.y;
  vec2 c = (p - HOLE_DIR * t).xz;
  vec2 q = abs(c - HOLE_C) - HOLE_R * 1.3;
  if (max(q.x, q.y) > 0.4) return 0.0;
  float soft = 0.03 + t * 0.055;
  return smoothstep(soft, -soft, holeSd(c));
}
vec4 volumeAt(vec3 p) {
  vec4 v = textureLod(tVolume, (p - VOL_MIN) / VOL_SIZE, 0.0);
  v.y += breachBeam(p) * BEAM_POWER / (4.0 * PI);
  return v;
}
`;

export const LIT_VERT = /* glsl */ `
${PRECISION}
${COMMON}
${LAYOUT_GLSL}
${LIGHTS_GLSL}
uniform mat4 modelMatrix;
uniform mat4 viewMatrix;
uniform mat4 projectionMatrix;
uniform float uMirrorY;
uniform float uTime;
`;

export const LIT_FRAG = /* glsl */ `
${PRECISION}
${COMMON}
${LAYOUT_GLSL}
${SWEEP_GLSL}
/* A short circuit: small, violent, blue-white. */
uniform vec3 uArcPos;
uniform float uArc;
#define ARC_COLOR vec3(0.62, 0.80, 1.0)
#ifdef VARIANT
const int uVariant = VARIANT;
#else
uniform int uVariant;
#endif
#define BEAUTY (uVariant == 0)
#define REFLECTION (uVariant == 1)
#define PROBE (uVariant == 2)
uniform vec3 uGroup[4];
uniform vec3 uEye;
uniform float uTime;
uniform float uFog;
uniform sampler2D tLightmap;
uniform sampler2D tNoise;
layout(location = 0) out vec4 outColor;

${VOLUME_GLSL}
vec3 mixGroups(vec4 g) { return g.x * uGroup[0] + g.y * uGroup[1] + g.z * uGroup[2] + g.w * uGroup[3]; }

/* Scattering between the eye and p: xyzw per circuit, plus transmittance. */
vec4 fogSteps(vec3 p, out float T) {
  /* No dither: these images are magnified by the water and the chrome. */
  int n = PROBE ? 28 : 9;
  vec3 d = p - uEye;
  float len = length(d);
  float dt = len / float(n);
  const float j = 0.5;
  vec4 s = vec4(0.0);
  T = 1.0;
  float a = exp(-uFog * dt);
  for (int i = 0; i < n; i++) {
    s += T * (1.0 - a) * volumeAt(uEye + d * ((float(i) + j) / float(n)));
    T *= a;
  }
  return s;
}

/*
 * albedo: linear colour, e: irradiance per circuit, extra: light that is not
 * tied to a circuit, glow: emitted radiance per circuit.
 */
void emit(vec3 p, vec3 albedo, vec4 e, vec3 extra, vec4 glow) {
  float T = 1.0;
  vec4 s = BEAUTY ? vec4(0.0) : fogSteps(p, T);
  if (PROBE) {
    outColor = (e * luma(albedo) / PI + glow) * T + s;
    return;
  }
  outColor = vec4((albedo / PI * mixGroups(e) + extra + mixGroups(glow)) * T + mixGroups(s), 1.0);
}

/* Lightmaps know nothing about bumps: tilt each circuit's light by how the bump faces its source. */
float tilt(vec3 n, vec3 g, vec3 l) {
  return clamp((dot(n, l) + 0.35) / (dot(g, l) + 0.35), 0.0, 2.2);
}

/* Light that belongs to no circuit: the travelling blade and the arc. */
vec3 loose(vec3 p, vec3 n) {
  vec3 e = vec3(0.0);
  float sw = sweepAt(p);
  if (sw > 0.0) e += vec3(0.92, 0.97, 1.0) * sw * max(dot(n, normalize(uSweepPos - p)), 0.0);
  if (uArc > 0.0) {
    vec3 l = uArcPos - p;
    float d2 = dot(l, l) + 0.01;
    e += ARC_COLOR * uArc * max(dot(n, l) / sqrt(d2), 0.0) / d2;
  }
  return e;
}

/* GGX with a widened lobe for tube lights. */
float glint(vec3 n, vec3 v, vec3 l, float rough) {
  vec3 h = normalize(v + l);
  float a = rough * rough, a2 = a * a;
  float nh = max(dot(n, h), 0.0), nl = max(dot(n, l), 0.0), nv = max(dot(n, v), 0.05), vh = max(dot(v, h), 0.0);
  float d = a2 / (PI * sq(nh * nh * (a2 - 1.0) + 1.0));
  float k = a * 0.5;
  float g = 1.0 / ((nl * (1.0 - k) + k) * (nv * (1.0 - k) + k));
  float f = 0.04 + 0.96 * pow(1.0 - vh, 5.0);
  return d * g * f * 0.25 * nl;
}
`;

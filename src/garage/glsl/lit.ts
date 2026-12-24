import { Vector2, Vector3, Vector4 } from 'three';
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
  /** The film, for shaders compiled with SCREENING: its picture right now, and the lamp behind it. */
  tPicture: IUniform;
  uThrow: IUniform<number>;
  /** And the visitor's torch: where it is held, where it points, how strong it is (cd) and how wide (tangent of the half angle). */
  uTorchP: IUniform<Vector3>;
  uTorchD: IUniform<Vector3>;
  uTorch: IUniform<Vector2>;
  /** Cords that hang in its way: x, z, lower end, metres that end has swung to the side. */
  uCord: IUniform<Vector4[]>;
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
    tPicture: { value: null },
    uThrow: { value: 0 },
    uTorchP: { value: new Vector3() },
    uTorchD: { value: new Vector3(0, 0, -1) },
    uTorch: { value: new Vector2(0, 0.1) },
    uCord: { value: [new Vector4(0, 0, 9, 0), new Vector4(0, 0, 9, 0)] },
  };
}

const f = (n: number): string => n.toFixed(4);
const v3 = (v: Vector3): string => `vec3(${f(v.x)}, ${f(v.y)}, ${f(v.z)})`;

export const SWEEP_GLSL = /* glsl */ `
#ifdef SCREENING
float sweepAt(vec3 p) { return 0.0; }
#else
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
#endif
`;

/** Light that is too crisp for the baked volume: the beam falling through the breach, or the film on its way to the sheet. */
export const VOLUME_GLSL = /* glsl */ `
uniform sampler3D tVolume;
#define VOL_MIN ${v3(VOLUME_BOX.min)}
#define VOL_SIZE ${v3(VOLUME_BOX.size)}
#define BEAM_POWER ${BEAM_POWER.toFixed(1)}
#ifdef SCREENING
uniform sampler2D tPicture;   /* radiance of the picture as it leaves the sheet, with mips */
uniform float uThrow;         /* 1 while the lamp burns */
/*
 * Irradiance from the lens at p. The cloth returns 78 % of what hits it, hence the 4.
 * An old lens also spills: a few per cent of everything lands around the picture.
 */
vec3 throwAt(vec3 p, float lod, float spill) {
  if (uThrow <= 0.0 || p.z > LENS.z - 0.6 || p.z < SCREEN_C.z - 0.5) return vec3(0.0);
  float t = (SCREEN_C.z - LENS.z) / (p.z - LENS.z);
  vec2 q = (LENS.xy + (p.xy - LENS.xy) * t - SCREEN_C.xy) / SCREEN_H, a = abs(q);
  vec2 w = smoothstep(1.03, 0.97, a);
  vec3 c = textureLod(tPicture, q * 0.5 + 0.5, lod).rgb * w.x * w.y;
  if (spill > 0.0) {
    float d = length(max(a - 1.0, 0.0) * SCREEN_H);
    c += textureLod(tPicture, clamp(q * 0.35 + 0.5, 0.0, 1.0), 6.0).rgb * spill * (exp(-d * 1.5) + 0.6 * exp(-d * 0.22)) * (1.0 - w.x * w.y);
  }
  return c * (t * t * uThrow * 4.0);
}
vec4 volumeAt(vec3 p) { return textureLod(tVolume, (p - VOL_MIN) / VOL_SIZE, 0.0); }

uniform vec3 uTorchP;
uniform vec3 uTorchD;
uniform vec2 uTorch;
uniform vec4 uCord[2];
#define TORCH_C vec3(1.0, 0.945, 0.84)
/* What a cord with an empty socket at its end leaves of the light, seen from the torch. */
float pastCord(vec3 p, vec4 c) {
  if (p.z > c.y) return 1.0;
  float s = (c.y - uTorchP.z) / (p.z - uTorchP.z);
  vec3 q = mix(uTorchP, p, s);
  float k = (CEIL - q.y) / (CEIL - c.z), blur = 0.004 + 0.022 * (1.0 - s);
  float r = k > 1.0 ? 0.024 * step(q.y, c.z) * step(c.z - 0.1, q.y) : 0.0085;
  return smoothstep(r - blur, r + blur, abs(q.x - c.x - c.w * min(k * k, 1.0)) + (r > 0.0 ? 0.0 : 1.0));
}
/* An old torch: a hot middle, the ring where its reflector ends, a little spill. Irradiance, before the cosine. */
float torchAt(vec3 p) {
  if (uTorch.x <= 0.0) return 0.0;
  vec3 d = p - uTorchP;
  float along = dot(d, uTorchD);
  if (along < 0.05) return 0.0;
  float r = length(d - uTorchD * along) / (along * uTorch.y);
  float w = exp(-r * r * 3.4) + 0.34 * smoothstep(1.06, 0.88, r) * (0.82 + 0.18 * cos(r * 17.0)) + 0.07 * exp(-r * 0.9);
  return uTorch.x * w / dot(d, d) * pastCord(p, uCord[0]) * pastCord(p, uCord[1]);
}
#else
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
#endif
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

/* Light that belongs to no circuit: the travelling blade and the arc, or the film passing by. */
vec3 loose(vec3 p, vec3 n) {
#ifdef SCREENING
  vec3 e = throwAt(p, 2.0, 0.5) * max(dot(n, normalize(LENS - p)), 0.0);
  float by = torchAt(p);
  /* A light in the hand flattens everything it falls on. This one is held further out than an arm would reach. */
  if (by > 0.0) e += TORCH_C * by * max(dot(n, normalize((uTorchP - p) * vec3(3.2, 3.2, 1.0))), 0.0);
  return e;
#else
  vec3 e = vec3(0.0);
  float sw = sweepAt(p);
  if (sw > 0.0) e += vec3(0.92, 0.97, 1.0) * sw * max(dot(n, normalize(uSweepPos - p)), 0.0);
  if (uArc > 0.0) {
    vec3 l = uArcPos - p;
    float d2 = dot(l, l) + 0.01;
    e += ARC_COLOR * uArc * max(dot(n, l) / sqrt(d2), 0.0) / d2;
  }
  return e;
#endif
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

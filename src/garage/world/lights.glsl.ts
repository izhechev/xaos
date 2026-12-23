import { Vector4 } from 'three';
import type { RawShaderMaterial } from 'three';
import { BULBS, N_KEY, N_STRUGGLE, NIGHT_BULBS, TUBES } from './layout.ts';
import type { Bulb } from './layout.ts';

export const NT = TUBES.length;
export const NB = BULBS.length;

/**
 * The garage can be lit in two ways, and a shader is compiled for one of them.
 *   TUBES    the entrance: struggling tube, breach, emergency lamps, key light
 *   SCREEN   the screening: left, middle, emergency lamps, right third of the picture
 * Either way there are four circuits, one per channel, so everything downstream is the same.
 */
export type Rig = 'TUBES' | 'SCREEN';

const bulbs = (list: readonly Bulb[]): { uBulbP: { value: Vector4[] }; uBulbN: { value: Vector4[] } } => ({
  uBulbP: { value: list.map((b) => new Vector4(b.p.x, b.p.y, b.p.z, b.group)) },
  uBulbN: { value: list.map((b) => new Vector4(b.n.x, b.n.y, b.n.z, b.power)) },
});

const night = bulbs(NIGHT_BULBS);

/** Prepares a material for the rig it will be drawn under. Before it is first compiled. */
export function under<M extends RawShaderMaterial>(rig: Rig, m: M): M {
  if (rig === 'SCREEN') {
    m.defines = { ...m.defines, SCREENING: 1 };
    Object.assign(m.uniforms, night);
  }
  return m;
}

/** Light list uniforms, constant for the life of the page. */
export const lightUniforms = {
  uTubeA: { value: TUBES.map((t) => new Vector4(t.a.x, t.a.y, t.a.z, t.group)) },
  uTubeB: { value: TUBES.map((t) => new Vector4(t.b.x, t.b.y, t.b.z, t.power)) },
  uTubeN: { value: TUBES.map((t) => new Vector4(t.down.x, t.down.y, t.down.z, t.fittings.length)) },
  ...bulbs(BULBS),
};

export const LIGHTS_GLSL = /* glsl */ `
#define NT ${NT}
#define NB ${NB}
#define N_STRUGGLE ${N_STRUGGLE}
#define N_KEY ${N_KEY}
uniform vec4 uTubeA[NT];
uniform vec4 uTubeB[NT];
uniform vec4 uTubeN[NT];
uniform vec4 uBulbP[NB];
uniform vec4 uBulbN[NB];

/* Dominant direction towards each circuit, weighted by what actually reaches the point. */
#ifdef SCREENING
/* Towards the k-th third of the picture: its nearest point, eased towards its middle. */
vec3 thirdDir(vec3 p, float k) {
  vec3 c = SCREEN_C + vec3((k - 1.0) * SCREEN_H.x * 0.6667, 0.0, 0.0);
  vec2 h = vec2(SCREEN_H.x / 3.0, SCREEN_H.y);
  return vec3(mix(clamp(p.xy, c.xy - h, c.xy + h), c.xy, 0.6), c.z) - p;
}
#endif
void circuitDirs(vec3 p, out vec3 d0, out vec3 d1, out vec3 d2, out vec3 d3) {
#ifdef SCREENING
  d0 = normalize(thirdDir(p, 0.0) + 1e-6);
  d1 = normalize(thirdDir(p, 1.0) + 1e-6);
  d3 = normalize(thirdDir(p, 2.0) + 1e-6);
#else
  vec3 s0 = vec3(0.0), s3 = vec3(0.0);
  for (int i = 0; i < NT; i++) {
    /* Nearest point on the line, eased towards its middle. */
    vec3 ab = uTubeB[i].xyz - uTubeA[i].xyz;
    float s = clamp(dot(p - uTubeA[i].xyz, ab) / dot(ab, ab), 0.0, 1.0);
    vec3 l = uTubeA[i].xyz + ab * mix(s, 0.5, 0.35) - p;
    float r2 = dot(l, l) + 0.05;
    vec3 v = l * (uTubeB[i].w / (r2 * sqrt(r2)));
    if (uTubeA[i].w < 0.5) s0 += v; else s3 += v;
  }
  d0 = normalize(s0 + 1e-6);
  d3 = normalize(s3 + 1e-6);
  d1 = -HOLE_DIR;
#endif
  vec3 s2 = vec3(0.0);
  for (int i = 0; i < NB; i++) {
    vec3 l = uBulbP[i].xyz - p;
    float r2 = dot(l, l) + 0.05;
    float face = max(dot(uBulbN[i].xyz, -l) / sqrt(r2), 0.02);
    s2 += l * (uBulbN[i].w * face / (r2 * sqrt(r2)));
  }
  d2 = normalize(s2 + 1e-6);
}
`;

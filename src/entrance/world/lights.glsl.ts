import { Vector4 } from 'three';
import { BULBS, N_KEY, N_STRUGGLE, TUBES } from './layout.ts';

export const NT = TUBES.length;
export const NB = BULBS.length;

/** Light list uniforms, constant for the life of the page. */
export const lightUniforms = {
  uTubeA: { value: TUBES.map((t) => new Vector4(t.a.x, t.a.y, t.a.z, t.group)) },
  uTubeB: { value: TUBES.map((t) => new Vector4(t.b.x, t.b.y, t.b.z, t.power)) },
  uTubeN: { value: TUBES.map((t) => new Vector4(t.down.x, t.down.y, t.down.z, t.fittings.length)) },
  uBulbP: { value: BULBS.map((b) => new Vector4(b.p.x, b.p.y, b.p.z, b.group)) },
  uBulbN: { value: BULBS.map((b) => new Vector4(b.n.x, b.n.y, b.n.z, b.power)) },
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
void circuitDirs(vec3 p, out vec3 d0, out vec3 d1, out vec3 d2, out vec3 d3) {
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
  vec3 s2 = vec3(0.0);
  for (int i = 0; i < NB; i++) {
    vec3 l = uBulbP[i].xyz - p;
    float r2 = dot(l, l) + 0.05;
    float face = max(dot(uBulbN[i].xyz, -l) / sqrt(r2), 0.02);
    s2 += l * (uBulbN[i].w * face / (r2 * sqrt(r2)));
  }
  d0 = normalize(s0 + 1e-6);
  d3 = normalize(s3 + 1e-6);
  d2 = normalize(s2 + 1e-6);
  d1 = -HOLE_DIR;
}
`;

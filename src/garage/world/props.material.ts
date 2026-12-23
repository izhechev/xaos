import { DoubleSide } from 'three';
import type { RawShaderMaterial } from 'three';
import { rawMaterial } from '../core/gpu.ts';
import { LIT_FRAG, LIT_VERT, passUniform } from '../glsl/lit.ts';
import type { SharedUniforms, Variant } from '../glsl/lit.ts';
import { lightUniforms } from './lights.glsl.ts';

export const propUniforms = {
  /** Air movement, 0..1+; events push it. */
  uWind: { value: 1 },
  /** Per circuit: how far the discharge has filled the tube (1 = burning clean). */
  uStrike: { value: 1 },
  uCathode: { value: 0 },
};

const PROP_VERT = /* glsl */ `
${LIT_VERT}
in vec3 position;
in vec3 normal;
in vec3 aCol;
in vec4 aMat;
uniform float uWind;
out vec3 vP;
out vec3 vN;
out vec3 vCol;
out vec2 vMat;
out vec3 vL0;
out vec3 vL1;
out vec3 vL2;
out vec3 vL3;
void main() {
  vec3 p = position;
  float t = uTime, k = aMat.w;
  /* Three unrelated periods: the pattern never comes back. */
  vec2 s = vec2(sin(t * 0.71 + k) + 0.6 * sin(t * 1.13 + k * 2.1) + 0.3 * sin(t * 2.37 + k * 3.7),
                sin(t * 0.59 + k * 1.7) + 0.6 * sin(t * 1.31 + k * 0.7));
  p.xz += s * aMat.z * uWind * 0.6;
  vec4 w = modelMatrix * vec4(p, 1.0);
  vP = vec3(w.x, w.y * uMirrorY, w.z);
  vN = normal; vCol = aCol; vMat = aMat.xy;
  circuitDirs(vP, vL0, vL1, vL2, vL3);
  gl_Position = projectionMatrix * viewMatrix * w;
}`;

const PROP_FRAG = /* glsl */ `
${LIT_FRAG}
in vec3 vP;
in vec3 vN;
in vec3 vCol;
in vec2 vMat;
in vec3 vL0;
in vec3 vL1;
in vec3 vL2;
in vec3 vL3;
void main() {
#ifdef SCREENING
  /* Somebody has tied the cables up, out of the picture. */
  if (vP.z > SCREEN_C.z + 0.3 && abs(vP.x) < 4.75 && vP.y > 0.4 && vP.y < CEIL - 0.45) discard;
#endif
  vec3 N = normalize(vN), V = normalize(uEye - vP);
  if (dot(N, V) < 0.0) N = -N;
  float grain = texture(tNoise, vP.xy * 1.9 + vP.z).y;
  float fine = texture(tNoise, vP.zy * 5.3 + vP.x * 3.0).x;
  vec3 c = vCol * (0.55 + 0.6 * grain + 0.35 * fine);
  float rough = clamp(vMat.x + (fine - 0.5) * 0.25, 0.12, 1.0);
  /* The volume stores mean radiance; undo the 4 pi and let the normal pick its share. */
  vec4 f = volumeAt(vP) * 4.0 * PI;
  vec4 nl = max(vec4(dot(N, normalize(vL0)), dot(N, normalize(vL1)), dot(N, normalize(vL2)), dot(N, normalize(vL3))), 0.0);
  vec4 e = f * (0.10 + 0.9 * nl);
  /* Things on the floor sit in their own shade. */
  float ao = mix(0.32, 1.0, smoothstep(0.0, 0.16, vP.y));
  e *= ao;
  vec3 extra = vec3(0.0);
  if (!PROBE) {
    vec4 g = vec4(glint(N, V, normalize(vL0), rough), glint(N, V, normalize(vL1), rough), glint(N, V, normalize(vL2), rough), glint(N, V, normalize(vL3), rough));
    extra = mixGroups(f * g * ao) * mix(vec3(1.0), vCol * 9.0, vMat.y);
    extra += loose(vP, N) * c / PI;
  }
  emit(vP, c, e, extra, vec4(0.0));
}`;

export function createPropMaterial(shared: SharedUniforms, variant: Variant): RawShaderMaterial {
  return rawMaterial({
    vertexShader: PROP_VERT,
    fragmentShader: PROP_FRAG,
    side: DoubleSide,
    uniforms: { ...passUniform(variant), ...shared, ...lightUniforms, ...propUniforms },
  });
}

const EMITTER_VERT = /* glsl */ `
${LIT_VERT}
in vec3 position;
in vec3 normal;
in vec4 aEmit;
out vec3 vP;
out vec3 vN;
out vec4 vEmit;
void main() {
  vec4 w = modelMatrix * vec4(position, 1.0);
  vP = vec3(w.x, w.y * uMirrorY, w.z);
  vN = normal; vEmit = aEmit;
  gl_Position = projectionMatrix * viewMatrix * w;
}`;

const EMITTER_FRAG = /* glsl */ `
${LIT_FRAG}
in vec3 vP;
in vec3 vN;
in vec4 vEmit;
uniform float uStrike;
uniform float uCathode;
void main() {
  int g = int(vEmit.x + 0.5);
  float u = vEmit.y, e = min(u, 1.0 - u);
  vec3 V = normalize(uEye - vP);
  float nv = abs(dot(normalize(vN), V));
  vec3 c;
#ifdef SCREENING
  if (vEmit.z < 0.5) c = mixGroups(volumeAt(vP)) * (0.25 + 0.5 * nv);   /* the power is out */
  else
#endif
  if (vEmit.z < 0.5) {
    /* Fluorescent: blackened ends, and while striking a column of plasma that does not reach across. */
    float body = smoothstep(0.012, 0.05, e) * (0.45 + 0.55 * smoothstep(0.02, 0.22, e));
    float struggle = g == 0 ? 1.0 - uStrike : 0.0;
    float n = texture(tNoise, vec2(u * 0.9 - uTime * 1.9, uTime * 0.37 + vEmit.w)).x;
    float band = 0.5 + 0.5 * sin(u * 70.0 - uTime * 23.0 + n * 9.0);
    body *= mix(1.0, smoothstep(0.35, 0.7, n) * (0.35 + 0.65 * band), struggle);
    /* The second lamp in the broken fitting died years ago. */
    float dead = (g == 0 && fract(vEmit.w) > 0.4 && vEmit.w < 1.0) ? 0.05 : 1.0;
    c = uGroup[g] * 34.0 * body * dead * (0.7 + 0.3 * nv) + vec3(0.004);
    if (g == 0) c += vec3(1.0, 0.36, 0.10) * uCathode * 9.0 * exp(-sq((e - 0.03) / 0.022));
  } else {
    float hot = pow(nv, 3.0);
    c = uGroup[g] * (5.0 + 26.0 * hot) + vec3(0.012, 0.0, 0.0);
  }
  if (REFLECTION) {
    float T;
    vec4 s = fogSteps(vP, T);
    c = c * T + mixGroups(s);
  }
  outColor = vec4(c, 1.0);
}`;

export function createEmitterMaterial(shared: SharedUniforms, variant: Variant): RawShaderMaterial {
  return rawMaterial({
    vertexShader: EMITTER_VERT,
    fragmentShader: EMITTER_FRAG,
    uniforms: { ...passUniform(variant), ...shared, ...lightUniforms, ...propUniforms },
  });
}

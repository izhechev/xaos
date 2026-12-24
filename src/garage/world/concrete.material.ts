import { DoubleSide } from 'three';
import type { RawShaderMaterial } from 'three';
import { rawMaterial } from '../core/gpu.ts';
import { fixedPass, LIT_FRAG, LIT_VERT, passUniform } from '../glsl/lit.ts';
import type { SharedUniforms, Variant } from '../glsl/lit.ts';
import { lightUniforms } from './lights.glsl.ts';
import { TILE } from './textures.ts';
import type { WorldTextures } from './textures.ts';

/* Attributes: aT tangent, aLm lightmap uv, aInfo (kind, col, row, face), aWear 0..1 broken edge. */
export const SURFACE_VERT = /* glsl */ `
${LIT_VERT}
in vec3 position;
in vec3 normal;
in vec3 aT;
in vec2 aLm;
in vec4 aInfo;
in float aWear;
out vec3 vP;
out vec3 vN;
out vec3 vT;
out vec2 vLm;
flat out vec4 vInfo;
out float vWear;
out vec3 vL0;
out vec3 vL1;
out vec3 vL2;
out vec3 vL3;
void main() {
  vec4 w = modelMatrix * vec4(position, 1.0);
  vP = vec3(w.x, w.y * uMirrorY, w.z);
  vN = normal; vT = aT; vLm = aLm; vInfo = aInfo; vWear = aWear;
  circuitDirs(vP + normal * 0.05, vL0, vL1, vL2, vL3);
  gl_Position = projectionMatrix * viewMatrix * w;
}`;

const CONCRETE_FRAG = /* glsl */ `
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
uniform sampler2D tBoard;
uniform sampler2D tCrack;

#define T_CON ${TILE.concrete.toFixed(2)}
#define T_BRD ${TILE.board.toFixed(2)}
#define T_CRK ${TILE.crack.toFixed(2)}

void main() {
  float kind = vInfo.x;
  if (kind == 1.0 && holeSd(vP.xz) < 0.0) {
    if (!PROBE) discard;
    emit(vP, vec3(0.0), vec4(0.0), vec3(0.0), vec4(0.0, 0.9, 0.0, 0.0));
    return;
  }
  vec3 N = normalize(vN), T = normalize(vT), B = normalize(cross(N, T));
  if (abs(N.y) < 0.5 && B.y < 0.0) B = -B;
  vec2 m = vec2(dot(vP, T), dot(vP, B));
  float seed = fract(vInfo.y * 0.371 + vInfo.z * 0.213 + vInfo.w * 0.137 + kind * 0.29);
  vec2 ofs = vec2(seed * 7.3, seed * 3.1);

  vec4 lo = texture(tNoise, m * 0.045 + ofs);
  vec4 mid = texture(tNoise, m * 0.21 + ofs * 1.7);
  vec4 con = texture(tConcrete, m / T_CON + ofs);
  vec4 crk = texture(tCrack, m / T_CRK + ofs * 2.3);
  vec2 nxy = con.xy * 2.0 - 1.0;
  float alb = con.z * 2.0;
  float rough = con.w;
  float wet = 0.0;
  vec3 tint = vec3(1.0, 0.985, 0.95);

  if (kind == 3.0) {
    /* Pillars: board-marked. */
    vec4 brd = texture(tBoard, m / T_BRD + vec2(ofs.x, ofs.y));
    nxy = nxy * 0.35 + (brd.xy * 2.0 - 1.0);
    alb = mix(alb, 1.0, 0.65) * brd.z * 2.0;
    rough = brd.w;
    /* Lift joints of the pour. */
    float jy = abs(fract((m.y - 0.18) / 1.62 + 0.5) - 0.5) * 1.62;
    alb *= 1.0 - 0.35 * smoothstep(0.012, 0.002, jy);
    nxy.y += 0.8 * smoothstep(0.03, 0.0, jy) * sign(fract((m.y - 0.18) / 1.62 + 0.5) - 0.5);
  } else if (kind == 1.0 || kind == 2.0) {
    /* Formwork sheets with tie holes. */
    vec2 pan = kind == 1.0 ? vec2(2.5, 1.25) : vec2(2.5, 1.35);
    vec2 c = abs(fract(m / pan + 0.5) - 0.5) * pan;
    float s = min(c.x, c.y);
    float seam = smoothstep(0.012, 0.003, s);
    alb *= 1.0 - 0.4 * seam;
    vec2 cell = floor(m / pan);
    alb *= 0.86 + 0.28 * hash21(cell + seed * 91.0);
    nxy += (c.x < c.y ? vec2(1, 0) : vec2(0, 1)) * 0.6 * smoothstep(0.03, 0.0, s) * sign(fract(m / pan + 0.5) - 0.5);
    vec2 th = (fract(m / pan * vec2(2.0, 1.0) + vec2(0.5, 0.5)) - 0.5) * pan * vec2(0.5, 1.0) + vec2(0.0);
    float hole = smoothstep(0.022, 0.016, length(th));
    alb *= 1.0 - 0.75 * hole;
  } else if (kind == 4.0) {
    float px = abs(fract(m.x / 2.5 + 0.5) - 0.5) * 2.5;
    alb *= 1.0 - 0.35 * smoothstep(0.012, 0.003, px);
  }

  /* Cracks and the damp that follows them. */
  float cr = crk.z * (kind == 3.0 ? 0.75 : 1.0);
  nxy += (crk.xy * 2.0 - 1.0) * 1.2;
  alb *= 1.0 - 0.8 * cr;
  float halo = crk.w;
  alb *= 1.0 - 0.28 * halo;

  /* Water: runs down from the slab, creeps up from the floor. */
  float hgt = vP.y;
  if (abs(N.y) < 0.5) {
    float run = texture(tNoise, vec2(m.x * 0.42, m.y * 0.018) + ofs).x;
    float run2 = texture(tNoise, vec2(m.x * 1.7, m.y * 0.05) + ofs * 3.0).y;
    float streak = smoothstep(0.56, 0.74, run + (run2 - 0.5) * 0.35) * smoothstep(0.4, 5.2, hgt + (lo.x - 0.5) * 3.0);
    float foot = smoothstep(0.85, 0.0, hgt + (mid.x - 0.5) * 1.1);
    wet = sat(streak * 0.95 + foot * 0.9);
    /* Lime bloom on the edges of the runs. */
    float lime = smoothstep(0.50, 0.56, run + (run2 - 0.5) * 0.35) * smoothstep(0.66, 0.57, run + (run2 - 0.5) * 0.35) * smoothstep(1.5, 5.0, hgt);
    alb *= 1.0 + 0.55 * lime * mid.y;
    alb *= 1.0 - 0.5 * smoothstep(0.32, 0.0, hgt + (mid.y - 0.5) * 0.35);
  } else if (kind == 1.0) {
    wet = smoothstep(0.55, 0.75, lo.x + halo * 0.25);
    float sd = holeSd(vP.xz);
    /* Fresh break around the breach. */
    float lip = smoothstep(0.34, 0.0, sd + (mid.x - 0.5) * 0.3);
    alb *= mix(1.0, 1.25 * (0.6 + 0.8 * con.w), lip);
    nxy += (mid.xy - 0.5) * lip * 1.6;
  }
  alb *= 0.66 + 0.7 * lo.x;
  alb *= mix(1.0, 0.55, wet);
  rough = mix(rough, 0.36, wet);

  vec3 col = tint * 0.36 * alb;

  /* Oil paint to elbow height, the way every stairwell and basement was done. */
  if ((kind == 3.0 || kind == 2.0)) {
    float line = 1.46 + (mid.x - 0.5) * 0.012;
    float cover = smoothstep(line + 0.004, line - 0.004, hgt);
    float peel = texture(tNoise, m * 0.55 + ofs * 5.0).x + (texture(tNoise, m * 2.3 + ofs).y - 0.5) * 0.55 + (con.z - 0.5) * 0.5;
    float keep = smoothstep(0.42, 0.46, peel + 0.10 * smoothstep(0.1, 1.2, hgt) - 0.25 * halo - cr);
    float paint = cover * keep;
    vec3 pc = mix(vec3(0.075, 0.115, 0.098), vec3(0.105, 0.135, 0.11), mid.y) * (0.65 + 0.55 * lo.x);
    float trim = smoothstep(0.022, 0.018, abs(hgt - line)) * keep;
    pc = mix(pc, vec3(0.045, 0.05, 0.05), trim);
    /* The film has thickness: a lit lip where it has flaked. */
    float lip = smoothstep(0.40, 0.44, peel + 0.10 * smoothstep(0.1, 1.2, hgt)) - keep;
    col = mix(col, pc * (1.0 - 0.45 * wet), paint * 0.94);
    col *= 1.0 - 0.5 * lip * cover;
    rough = mix(rough, 0.34, paint * 0.8);
    nxy = mix(nxy, nxy * 0.45, paint);
  }

  /* Broken arrises. */
  col = mix(col, vec3(0.27, 0.26, 0.245) * (0.5 + con.w * 0.7), vWear * 0.8);
  rough = mix(rough, 0.9, vWear);

  vec3 Nm = normalize(N + T * nxy.x + B * nxy.y);
  vec3 l0 = normalize(vL0), l1 = normalize(vL1), l2 = normalize(vL2), l3 = normalize(vL3);
  vec4 e = texture(tLightmap, vLm);
  vec4 bump = vec4(tilt(Nm, N, l0), tilt(Nm, N, l1), tilt(Nm, N, l2), tilt(Nm, N, l3));
  vec3 extra = vec3(0.0);
  if (!PROBE) {
    vec3 V = normalize(uEye - vP);
    vec4 g = vec4(glint(Nm, V, l0, rough), 0.0, glint(Nm, V, l2, rough), glint(Nm, V, l3, rough));
    extra += mixGroups(e * g) * mix(0.35, 1.0, wet);
    extra += loose(vP, Nm) * col / PI;
#ifdef SCREENING
    float by = torchAt(vP);
    if (by > 0.0) extra += TORCH_C * by * glint(Nm, V, normalize(uTorchP - vP), max(rough, 0.3));
#else
    float sw = sweepAt(vP);
    if (sw > 0.0) extra += vec3(0.92, 0.97, 1.0) * sw * glint(Nm, V, normalize(uSweepPos - vP), rough);
#endif
  }
  emit(vP, col, e * bump, extra, vec4(0.0));
}`;

export function createConcreteMaterial(shared: SharedUniforms, tex: WorldTextures, variant: Variant): RawShaderMaterial {
  return rawMaterial({
    vertexShader: SURFACE_VERT,
    fragmentShader: CONCRETE_FRAG,
    defines: variant === 'BEAUTY' ? fixedPass(variant) : {},
    side: DoubleSide,
    uniforms: {
      ...passUniform(variant),
      ...shared,
      ...lightUniforms,
      tConcrete: { value: tex.concrete },
      tBoard: { value: tex.board },
      tCrack: { value: tex.crack },
    },
  });
}

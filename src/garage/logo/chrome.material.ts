import { DoubleSide } from 'three';
import type { RawShaderMaterial } from 'three';
import { rawMaterial } from '../core/gpu.ts';
import type { Uniforms } from '../core/gpu.ts';
import { fixedPass, LIT_FRAG, LIT_VERT, passUniform } from '../glsl/lit.ts';
import type { SharedUniforms } from '../glsl/lit.ts';
import { LIGHTS_GLSL, lightUniforms } from '../world/lights.glsl.ts';

/**
 * Two metals in one shader. Underneath: forged, scratched, slightly dull chrome.
 * On top: a liquid film with a rounded front that crawls along the direction the
 * letters were drawn in. Reflections come from the probe, which stores one light
 * circuit per channel, so a failing tube fails in the chrome as well.
 */

/** Blast kinematics shared by the fragments, the loose shards and the dust. */
export const BLAST_GLSL = /* glsl */ `
uniform float uBurst;    /* seconds since the fracture, slow motion included */
uniform float uPull;     /* 0..1 how far loose matter has been drawn in */
uniform vec3 uBlast;     /* centre of the blast */
mat3 turn(vec3 a, float r) {
  float c = cos(r), s = sin(r);
  vec3 t = (1.0 - c) * a;
  return mat3(t.x * a + vec3(c, s * a.z, -s * a.y), t.y * a + vec3(-s * a.z, c, s * a.x), t.z * a + vec3(s * a.y, -s * a.x, c));
}
/* Distance covered after t seconds with linear drag. */
float coast(float t, float k) { return (1.0 - exp(-k * t)) / k; }
`;

const SOLID_VERT = /* glsl */ `
${LIT_VERT}
in vec4 position;
uniform sampler2D tLiquid;
uniform float uUnrest;
uniform float uFlowTime;
out vec3 vL;
out vec3 vW;
out float vSide;
void main() {
  vec3 p = position.xyz;
  float side = position.w;
  /* Slow swell of the whole body. */
  float k = smoothstep(0.0, 0.05, abs(p.z));
  float a = textureLod(tLiquid, p.xy * 0.32 + vec2(uFlowTime * 0.013, -uFlowTime * 0.009), 1.0).r;
  float b = textureLod(tLiquid, p.yx * 0.9 - vec2(uFlowTime * 0.021, uFlowTime * 0.017), 1.0).a;
  p.z += side * k * (a * 0.030 + b * 0.012 * (1.0 + 7.0 * uUnrest));
  /* Disturbed, even the outline stops holding still. */
  vec2 shiver = textureLod(tLiquid, p.xy * 0.55 + vec2(-uFlowTime * 0.09, uFlowTime * 0.07), 1.0).ra;
  p.xy += shiver * vec2(0.032, 0.05) * uUnrest;
  vL = vec3(position.xy, p.z);
  vec4 w = modelMatrix * vec4(p, 1.0);
  vW = vec3(w.x, w.y * uMirrorY, w.z);
  vSide = side;
  gl_Position = projectionMatrix * viewMatrix * w;
}`;

const SHARD_VERT = /* glsl */ `
${LIT_VERT}
${BLAST_GLSL}
in vec3 position;
in vec3 aFace;           /* xy: normal of a cut face, z: +1 front, -1 back, 0 cut */
in vec4 aPiece;          /* xy pivot, z radius, w random */
uniform float uCrack;    /* 0..1 how far the pieces have worked loose */
out vec3 vL;
out vec3 vW;
out vec3 vFace;
flat out mat3 vTurn;
void main() {
  vec3 h = hash33(vec3(aPiece.w * 65521.0, 5.0, 1.0)), h2 = hash33(vec3(aPiece.w * 65521.0, 9.0, 2.0));
  vec3 c = vec3(aPiece.xy, 0.0), o = c - uBlast;
  float d = length(o);
  o /= d;
  float heft = clamp(aPiece.z / 0.11, 0.35, 2.6);
  /* Light pieces leave fast and spin fast, heavy ones lumber. */
  float speed = (2.6 + 7.0 * h.x * h.x) * pow(heft, -0.5) * (0.6 + 1.3 * exp(-d * 0.4));
  vec3 v = normalize(o + (h2 - 0.5) * 0.8) * speed;
  /* A third of them come straight at the lens. */
  v.z += h.y > 0.66 ? 5.0 + 11.0 * h2.x : (h.y - 0.2) * 4.0;
  v.xy *= h.y > 0.66 ? 0.42 : 1.0;
  float t = uBurst, s = coast(t, 0.42 / heft);
  vec3 axis = normalize(cross(o, h2 - 0.5) + 1e-4);
  float angle = (1.5 + 10.0 * h.z) / heft * coast(t, 0.3) * (h.x > 0.5 ? 1.0 : -1.0) + uCrack * (h.z - 0.5) * 0.11;
  mat3 R = turn(axis, angle);
  vec3 p = c + R * (position - c) + v * s + o * uCrack * 0.018 * (0.4 + h.x);
  p.y -= 1.6 * t * t;
  vL = position;
  vFace = aFace;
  vTurn = R;
  vec4 w = modelMatrix * vec4(p, 1.0);
  vW = vec3(w.x, w.y * uMirrorY, w.z);
  gl_Position = projectionMatrix * viewMatrix * w;
}`;

/** Everything the sculpture, its fragments and the loose shards share. */
export const CHROME_GLSL = /* glsl */ `
uniform samplerCube tProbe;
uniform vec3 uProbePos;
uniform float uProbeSize;
uniform vec3 uSweepSize;
const vec3 CHROME_F0 = vec3(0.80, 0.815, 0.825);

vec3 roomHit(vec3 p, vec3 r) {
  vec3 inv = 1.0 / (r + vec3(equal(r, vec3(0.0))) * 1e-5);
  vec3 m = max((vec3(-HALF_W, 0.0, Z_MIN) - p) * inv, (vec3(HALF_W, CEIL, Z_MAX) - p) * inv);
  return p + r * min(m.x, min(m.y, m.z));
}

/* Distance between a ray and a glowing line, turned into a soft-edged streak. s: where along the line. */
float streak(vec3 p, vec3 r, vec3 a, vec3 b, float blur, out float s, out float w) {
  vec3 ba = b - a, oa = p - a;
  float bb = dot(ba, ba), br = dot(ba, r), bo = dot(ba, oa), ro = dot(r, oa);
  s = clamp((bo - ro * br) / max(bb - br * br, 1e-4), 0.0, 1.0);
  vec3 c = a + ba * s - p;
  float t = dot(c, r);
  w = 0.05 + max(t, 0.0) * blur;
  if (t <= 0.0) return 0.0;
  float d = length(c - r * t);
  return exp(-d * d / (w * w)) * 0.05 / w;
}

float tubeStreak(int i, vec3 p, vec3 r, float blur) {
  float s, w;
  float k = streak(p, r, uTubeA[i].xyz, uTubeB[i].xyz, blur, s, w);
  float n = uTubeN[i].w;
  if (n > 1.5 && k > 0.0) {
    /* A run of fittings: gaps between them, some tubes tired, one of them nervous. */
    float u = s * n, id = floor(u), gap = abs(fract(u) - 0.5) * 2.0;
    float e = 0.03 + w * 0.9;
    float age = hash21(vec2(id, float(i) * 7.0));
    float life = age < 0.16 ? 0.05 : 0.55 + 0.45 * age;
    if (age > 0.86) life *= 0.55 + 0.45 * step(0.25, fract(sin(floor(uTime * 11.0) * 12.9898 + id) * 43758.5453));
    k *= smoothstep(0.64 + e, 0.64 - e, gap) * life;
  }
  return k;
}

/* A glowing rectangle facing along x: signs and doorways off camera. */
float cardX(vec3 p, vec3 r, vec3 c, vec2 half_, float w) {
  float t = (c.x - p.x) / r.x;
  if (t <= 0.0) return 0.0;
  vec2 q = abs((p + r * t).zy - c.zy) - half_;
  float e = 0.02 + t * w;
  return smoothstep(e, -e, q.x) * smoothstep(e, -e, q.y);
}

/*
 * The strip of ceiling between the two runs, washed by both: the one large soft
 * source in the room, and what gives the metal its body. Looking down, the chrome
 * sees it a second time in the wet floor.
 */
float ceilingWash(vec3 p, vec3 r, float w) {
  float up = CEIL - 0.3;
  float t = r.y > 0.0 ? (up - p.y) / max(r.y, 1e-3) : (up + p.y) / max(-r.y, 1e-3);
  vec2 q = (p + r * t).xz - vec2(0.1, 10.8);
  float e = 0.35 + t * w;
  float k = smoothstep(2.5 + e, 2.5 - e, abs(q.x)) * smoothstep(8.8 + e, 5.6 - e, abs(q.y)) * (0.8 + 0.2 * sin(q.y * 3.35));
  float f = pow(1.0 - abs(r.y), 4.0);
  return k * (r.y > 0.0 ? 1.35 : 0.14 + 0.9 * f);
}

/* Radiance arriving along r. spread: half angle of the reflection cone, in radians. */
vec3 surroundings(vec3 p, vec3 r, float spread) {
  vec3 d = roomHit(p, r) - uProbePos;
  float lod = clamp(log2(max(spread * uProbeSize * 0.6366, 1.0)), 0.0, 7.0);
  vec4 g = textureLod(tProbe, d, lod);
  float w = max(spread * 0.7, 0.0015);
  /* What the probe is too coarse for. The puddles will not tell. */
  if (BEAUTY) {
    for (int i = 0; i < NT - 1; i++) {
      float k = tubeStreak(i, p, r, w);
      if (i < N_STRUGGLE) g.x += 55.0 * k; else g.w += 46.0 * k;
    }
    /* Exit sign, off frame to the right. A steel door left ajar, off frame to the left. */
    g.z += 5.0 * cardX(p, r, vec3(8.6, 2.5, 6.4), vec2(0.6, 0.16), w);
    g.z += 0.5 * cardX(p, r, vec3(8.8, 1.9, 5.4), vec2(1.3, 1.2), w + 0.2);
    g.y += 7.0 * cardX(p, r, vec3(-10.5, 1.25, 4.6), vec2(0.09, 1.25), w);
    g.w += ceilingWash(p, r, w);
    if (r.y > 0.0) {
      /* The sky through the breach: a hard spark when the angle is right. */
      float tb = (CEIL - p.y) / r.y;
      g.y += 26.0 * smoothstep(0.05, -0.05, holeSd((p + r * tb).xz)) * smoothstep(0.10 + w, 0.02, length(r + HOLE_DIR));
    }
  }
  vec3 c = mixGroups(g);
  if (uSweep > 0.0 && r.z * uSweepDir.z < 0.0) {
    /* The travelling light as a tall strip. */
    float t = (uSweepPos.z - p.z) / r.z;
    vec3 q = p + r * t;
    float s = 0.03 + t * w * 1.5;
    float x = smoothstep(uSweepSize.x + s, uSweepSize.x - s, abs(q.x - uSweepPos.x));
    float y = smoothstep(uSweepSize.y + s * 6.0, uSweepSize.y - s * 6.0, abs(q.y - uSweepPos.y));
    vec3 lit = p - uSweepPos;
    c += vec3(0.92, 0.97, 1.0) * sweepAt(p) * dot(lit, lit) * uSweepSize.z * x * y;
  }
  if (uArc > 0.0) {
    vec3 a = uArcPos - p;
    float t = dot(a, r), aw = 0.05 + max(t, 0.0) * w;
    if (t > 0.0) c += ARC_COLOR * uArc * 26.0 * exp(-dot(a - r * t, a - r * t) / (aw * aw)) * sq(0.05 / aw);
  }
  return c;
}

vec3 fresnel(float nv, float rough) {
  return CHROME_F0 + (max(vec3(1.0 - rough), CHROME_F0) - CHROME_F0) * pow(1.0 - nv, 5.0);
}
`;

export const LIQUID_GLSL = /* glsl */ `
uniform sampler2D tLiquid;
uniform sampler2D tScratch;
uniform float uFlowTime;
uniform float uUnrest;

/* value and gradient (per metre) of tiling noise at a given frequency. */
vec3 wave(vec2 p, float freq, vec2 o) {
  vec4 t = texture(tLiquid, p * freq + o);
  return vec3(t.x, t.yz * freq);
}

/*
 * Slope of the metal on top of the forged shape.
 * film: 1 where liquid covers the surface.
 */
vec2 liquid(vec2 p, vec2 dir, out float film) {
  /* Advect along the strokes; two staggered phases hide the resets. */
  float T = 26.0, a = fract(uFlowTime / T), b = fract(uFlowTime / T + 0.5);
  float wa = 1.0 - abs(2.0 * a - 1.0), wb = 1.0 - wa;
  vec2 travel = dir * 1.05 + vec2(0.0, -0.22);
  /* Every pass starts somewhere else in the noise, so no pass looks like the last. */
  vec2 oa = hash32(vec2(floor(uFlowTime / T), 1.0)).xy, ob = hash32(vec2(floor(uFlowTime / T + 0.5), 2.0)).xy;
  vec2 pa = p - travel * (a - 0.5), pb = p - travel * (b - 0.5);
  float warp = texture(tLiquid, p * 0.7 + uFlowTime * 0.004).a * 0.10;
  vec3 na = wave(pa + warp, 0.62, oa), nb = wave(pb + warp, 0.62, ob);
  vec3 n = (na * wa + nb * wb) / sqrt(wa * wa + wb * wb);
  float lo = -0.24 - 0.2 * uUnrest, hi = 0.04;
  film = smoothstep(lo, hi, n.x);
  float edge = 6.0 * film * (1.0 - film) / (hi - lo);
  vec2 g = n.yz * (edge * 0.019 + 0.010 * film);
  /* Ripples live only in the liquid. */
  vec3 r1 = wave(p, 3.1, vec2(uFlowTime * 0.021, -uFlowTime * 0.026));
  vec3 r2 = wave(p.yx, 6.7, vec2(-uFlowTime * 0.05, uFlowTime * 0.033)).xzy;
  float amp = film * (0.0021 + 0.0035 * uUnrest);
  g += r1.yz * amp + r2.yz * amp * 0.22;
  if (uUnrest > 0.0) {
    /* Disturbed, the whole body starts to slosh: long waves, not noise. */
    vec3 r0 = wave(p, 0.62, vec2(-uFlowTime * 0.045, uFlowTime * 0.060)), q0 = wave(p.yx, 1.05, vec2(uFlowTime * 0.071, uFlowTime * 0.052)).xzy;
    g += (r0.yz * 0.042 + q0.yz * 0.024) * uUnrest;
  }
  return g;
}
`;

const CHROME_FRAG = /* glsl */ `
${LIT_FRAG}
${LIGHTS_GLSL}
${CHROME_GLSL}
${LIQUID_GLSL}
in vec3 vL;
in vec3 vW;
#ifdef SHARDS
in vec3 vFace;
flat in mat3 vTurn;
#else
in float vSide;
#endif
uniform mat4 modelMatrix;
uniform sampler2D tForm;     /* r height, gb slope, a squared slope */
uniform sampler2D tFlow;
uniform vec4 uSculptureBox;
uniform float uPresence;
uniform int uSub;                /* reflections per pixel, at most SUBSAMPLES */
uniform int uSelf;               /* steps towards the metal's own reflection, at most SELF_STEPS */

vec2 formUv(vec2 p) { return (p - uSculptureBox.xy) * uSculptureBox.zw; }
#if SUBSAMPLES == 4
const vec2 SUB[4] = vec2[4](vec2(-0.125, -0.375), vec2(0.375, -0.125), vec2(-0.375, 0.125), vec2(0.125, 0.375));
#elif SUBSAMPLES == 2
const vec2 SUB[2] = vec2[2](vec2(-0.25, -0.25), vec2(0.25, 0.25));
#endif

void main() {
#ifdef SHARDS
  float side = vFace.z > 0.5 ? 1.0 : vFace.z < -0.5 ? -1.0 : 0.0;
  mat3 M = mat3(modelMatrix) * vTurn;
#else
  float side = vSide;
  mat3 M = mat3(modelMatrix);
#endif
  vec2 uv = formUv(vL.xy);
  vec4 f = texture(tForm, uv);
  float film = 0.0;
  vec3 nl;
  float torn = 0.0;
#ifdef SHARDS
  if (side == 0.0) {
    /* Freshly torn metal: granular, bright, no film. */
    torn = 1.0;
    vec2 q = vec2(dot(vL.xy, vec2(-vFace.y, vFace.x)), vL.z);
    vec2 b = texture(tNoise, q * 1.7 + vL.xy).xy + texture(tNoise, q * 5.1).yx - 1.0;
    nl = normalize(vec3(vFace.xy, 0.0) + vec3(-vFace.y * b.x, vFace.x * b.x, b.y) * 0.75);
  } else
#endif
  {
    vec2 dir = texture(tFlow, uv).xy * 2.0 - 1.0;
    dir /= max(length(dir), 0.2);
    vec2 lg = liquid(vL.xy + vec2(0.0, side * 3.1), dir, film);
    /* Fade the liquid out towards the rim so the silhouette keeps its edge. */
    vec2 g = f.yz + lg * mix(0.35, 1.0, smoothstep(0.0, 0.075, f.x));
    nl = normalize(vec3(-g, 1.0)) * vec3(1.0, 1.0, side);
  }
  vec3 v = normalize(uEye - vW);
  float rough = torn > 0.5 ? 0.3 : mix(0.20, 0.035, film);

  /*
   * Mirrors alias long before anything else does: at a rim the normal swings through
   * sixty degrees inside two pixels. So the relief is resampled inside the pixel and
   * the reflections, not the normals, are averaged.
   */
  vec2 lift = side == 0.0 ? vec2(0.0) : -nl.xy / max(abs(nl.z), 1e-3) - f.yz;
  vec4 relief[SUBSAMPLES];
  relief[0] = f;
#if SUBSAMPLES > 1
  if (uSub > 1) {
    vec2 ex = dFdx(uv), ey = dFdy(uv);
    relief[0] = texture(tForm, uv + ex * SUB[0].x + ey * SUB[0].y);
    relief[1] = texture(tForm, uv + ex * SUB[1].x + ey * SUB[1].y);
#if SUBSAMPLES > 2
    relief[2] = texture(tForm, uv + ex * SUB[2].x + ey * SUB[2].y);
    relief[3] = texture(tForm, uv + ex * SUB[3].x + ey * SUB[3].y);
#endif
  }
#endif
  /* Curvature seen by this pixel widens the cone. */
  vec3 n = normalize(M * nl), r = reflect(-v, n);
  float nv = max(dot(n, v), 0.02);
  float foot = min(max(length(dFdx(r)), length(dFdy(r))), 0.5);
  float spread = max(foot * 0.45 / float(uSub), rough * rough * 1.2);
  vec3 c = vec3(0.0), F = vec3(0.0);
  for (int i = 0; i < uSub; i++) {
    vec3 m = nl;
    float turnRate = 0.0;
    if (torn < 0.5) {
      vec4 q = relief[i];
      m = normalize(vec3(-(q.yz + lift), 1.0)) * vec3(1.0, 1.0, side);
      turnRate = sqrt(max(q.w - dot(q.yz, q.yz), 0.0)) / (1.0 + dot(q.yz, q.yz));
    }
    vec3 ni = normalize(M * m);
    float d = dot(ni, v);
    if (d < 0.02) { ni = normalize(ni + v * (0.02 - d)); d = 0.02; }
    c += surroundings(vW, reflect(-v, ni), max(spread, turnRate * 1.5));
    F += fresnel(d, rough);
  }
  c /= float(uSub);
  F /= float(uSub);

  if (BEAUTY) {
#if SELF_STEPS > 0
    /* Metal next to metal: follow the reflection across the relief and bounce once. */
    vec3 rl = transpose(M) * r;
    rl.z *= side;
    float s = 0.035;
    for (int i = 0; i < uSelf; i++) {
      vec3 q = vec3(vL.xy, abs(vL.z)) + rl * s;
      vec4 h = textureLod(tForm, formUv(q.xy), 1.0);
      if (h.x > 0.02 && q.z < h.x && q.z > -h.x) {
        vec3 r2 = reflect(rl, normalize(vec3(-h.yz, 1.0)));
        r2.z *= side;
        c = surroundings(vW, normalize(M * r2), spread * 2.5 + 0.02) * CHROME_F0 * 0.9;
        break;
      }
      s *= 1.75;
    }
#endif
    /* Scratches catch light the mirror misses. */
    float scr = max(texture(tScratch, vL.xy * 0.62).r, texture(tScratch, vL.yx * 1.9 + 0.4).r * 0.7) * mix(1.0, 0.25, film) * (1.0 - torn);
#ifdef HAZE
    vec3 haze = surroundings(vW, r, 0.55);
    c = mix(c, haze * 1.35 + c * 0.35, scr * 0.55);
#else
    c *= 1.0 + scr * 0.6;
#endif
    /* Under the film the forged metal is pitted and darker. */
    float pit = texture(tNoise, vL.xy * 1.3).z;
    c *= mix(mix(0.7, 0.95, smoothstep(0.02, 0.25, pit)), 1.0, film);
  }
#ifdef SHARDS
  /* Whatever reaches the lens has left the light: it passes as a dark shape, not as a white sheet. */
  c *= mix(0.05, 1.0, smoothstep(0.6, 3.0, distance(uEye, vW)));
#endif
  outColor = vec4(c * F * uPresence, 0.0);
  if (REFLECTION) {
    float T;
    vec4 sf = fogSteps(vW, T);
    outColor = vec4(outColor.rgb * T + mixGroups(sf), 1.0);
  }
}`;

export interface ChromeOptions {
  variant: 'BEAUTY' | 'REFLECTION';
  shards: boolean;
  selfSteps: number;
  haze: boolean;
  /** 1, 2 or 4 reflections per pixel. */
  subsamples: number;
}

export function createChromeMaterial(shared: SharedUniforms, sculpture: Uniforms, o: ChromeOptions): RawShaderMaterial {
  const defines: Record<string, string | number> = { ...fixedPass(o.variant), SELF_STEPS: o.selfSteps, SUBSAMPLES: o.subsamples };
  if (o.haze) defines['HAZE'] = 1;
  if (o.shards) defines['SHARDS'] = 1;
  return rawMaterial({
    vertexShader: o.shards ? SHARD_VERT : SOLID_VERT,
    fragmentShader: CHROME_FRAG,
    defines,
    side: DoubleSide,
    uniforms: { ...passUniform(o.variant), ...shared, ...lightUniforms, ...sculpture, uSub: { value: o.variant === 'BEAUTY' ? o.subsamples : 1 }, uSelf: { value: o.selfSteps } },
  });
}

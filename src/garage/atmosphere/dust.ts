import { BufferAttribute, CustomBlending, DoubleSide, InstancedBufferAttribute, InstancedBufferGeometry, Mesh, OneFactor, Vector3, ZeroFactor } from 'three';
import type { RawShaderMaterial } from 'three';
import { rawMaterial } from '../core/gpu.ts';
import type { Uniforms } from '../core/gpu.ts';
import { mulberry32 } from '../core/random.ts';
import { SWEEP_GLSL, VOLUME_GLSL } from '../glsl/lit.ts';
import type { SharedUniforms } from '../glsl/lit.ts';
import { COMMON, PRECISION } from '../glsl/common.ts';
import { BLAST_GLSL } from '../logo/chrome.material.ts';
import { LAYOUT_GLSL } from '../world/layout.ts';
import { LIGHTS_GLSL, lightUniforms, under } from '../world/lights.glsl.ts';
import type { Rig } from '../world/lights.glsl.ts';

/**
 * Dust that is only there when light finds it. Every mote looks itself up in the
 * baked light volume, so it flares inside a shaft and vanishes a hand's width
 * outside it. Out-of-focus motes near the lens open up into soft discs, and fast
 * camera moves draw them out into streaks.
 */
const VERT = /* glsl */ `
${PRECISION}
${COMMON}
${LAYOUT_GLSL}
${LIGHTS_GLSL}
${VOLUME_GLSL}
${SWEEP_GLSL}
${BLAST_GLSL}
in vec3 position;
in vec4 aSeed;
uniform mat4 viewMatrix;
uniform mat4 projectionMatrix;
uniform vec3 uEye;
uniform vec3 uGroup[4];
uniform vec3 uArcPos;
uniform float uArc;
uniform float uTime;
uniform float uWind;
uniform float uFocus;
uniform float uGlow;       /* faint light of no particular origin, for the opening */
uniform float uFall;       /* seconds since something shook dust from the slab, < 0 none */
uniform vec3 uCamVel;      /* camera motion during the shutter, metres */
uniform vec2 uPixel;       /* 1 / resolution */
out vec2 vQ;
out vec3 vC;
out float vSoft;
out float vStretch;

vec3 drift(vec3 s, float t, float k) {
  return vec3(sin(t * 0.11 + s.x * 40.0) + 0.5 * sin(t * 0.29 + s.y * 31.0), 0.6 * sin(t * 0.09 + s.z * 37.0) + 0.4 * sin(t * 0.23 + s.x * 23.0), sin(t * 0.07 + s.y * 29.0) + 0.5 * sin(t * 0.31 + s.z * 43.0)) * k;
}

void main() {
  vec3 size = vec3(17.0, 5.0, 24.0);
  float t = uTime;
  vec3 org = vec3(0.0, 0.0, uEye.z - 21.0);
  vec3 p = aSeed.xyz * size + vec3(t * 0.035, -t * 0.011, t * 0.05) * (0.5 + aSeed.w) + drift(aSeed.xyz, t, 0.22 * uWind);
  /* Some of the motes belong to the beam and ride the air falling through the breach. */
#ifdef SCREENING
  const bool beam = false;
#else
  bool beam = aSeed.w > 0.83;
#endif
  if (beam) {
    vec2 c = HOLE_C + (aSeed.xz - 0.5) * HOLE_R * 2.1;
    float y = 1.0 - fract(aSeed.y + t * (0.006 + 0.012 * fract(aSeed.w * 91.0)) + (uFall >= 0.0 ? coast(uFall, 0.45) * 0.24 : 0.0));
    p = vec3(c.x, y * CEIL, c.y) - vec3(HOLE_DIR.x, 0.0, HOLE_DIR.z) * (y - 1.0) * CEIL + drift(aSeed.xyz, t, 0.16);
  } else {
    p.x = mod(p.x + size.x * 0.5, size.x) - size.x * 0.5;
    p.y = mod(p.y, size.y);
    p.z = org.z + mod(p.z - org.z, size.z);
  }

#ifndef SCREENING
  /* Gravity of the thing in the middle. */
  vec3 to = vec3(clamp(p.x, -3.6, 3.6) * 0.86, 2.05 + (fract(aSeed.w * 7.3) - 0.5) * 1.2, 0.0) - p;
  float dist = length(to);
  float reach = clamp(uPull * (1.0 + 2.2 / (1.0 + dist * dist * 0.12)) * (0.55 + 0.7 * fract(aSeed.w * 13.1)), 0.0, 1.0);
  p += to * reach * reach * (3.0 - 2.0 * reach);
  if (uBurst > 0.0) {
    vec3 o = p - uBlast + (hash33(aSeed.xyz * 4096.0) - 0.5) * 1.4;
    p += normalize(o) * coast(uBurst, 1.1) * (3.0 + 9.0 * fract(aSeed.w * 31.7));
  }
#endif

  vec4 v = viewMatrix * vec4(p, 1.0);
  float z = max(-v.z, 0.02);
  float f = projectionMatrix[1][1] * 0.5 / uPixel.y;
  float r0 = 0.0011 + 0.0026 * pow(fract(aSeed.w * 57.0), 7.0);
  float sharp = max(r0 * f / z, 0.55);
  float coc = 0.017 * abs(1.0 / z - 1.0 / uFocus) * f;
  float r = sharp + coc;
  vSoft = clamp(coc / 3.0, 0.0, 1.0);

  /* What light is there? */
  vec4 g = volumeAt(p);
  vec3 dir = normalize(p - uEye);
#ifdef SCREENING
  /* Every mote that drifts through the film carries the colour of the spot it is hiding. */
  vec3 c = g.x * uGroup[0] + g.y * uGroup[1] + g.z * uGroup[2] + g.w * uGroup[3];
  c += throwAt(p, 0.0, 0.0) * 0.30 + TORCH_C * torchAt(p) * 0.02;
#else
  vec3 l0 = normalize(0.5 * (uTubeA[0].xyz + uTubeB[0].xyz) - p);
  g.x *= 1.0 + 5.0 * pow(max(dot(dir, l0), 0.0), 6.0);
  g.y *= 1.6;
  vec3 c = g.x * uGroup[0] + g.y * uGroup[1] + g.z * uGroup[2] + g.w * uGroup[3];
  c += vec3(0.92, 0.97, 1.0) * sweepAt(p) * 0.22;
  vec3 a = uArcPos - p;
  c += vec3(0.62, 0.8, 1.0) * uArc * 0.08 / (dot(a, a) + 0.05);
#endif
  float twinkle = 0.55 + 0.45 * sin(t * (0.7 + 2.0 * fract(aSeed.w * 17.0)) + aSeed.x * 60.0);
  /* In the opening a few motes near the lens are lit before anything else is. */
  c += vec3(0.80, 0.92, 0.95) * uGlow * (2.4 + 4.0 * vSoft) * step(0.62, fract(aSeed.w * 23.0)) * twinkle * smoothstep(12.0, 1.0, z);
  /* Most motes are barely there; a few catch the light. */
  c *= (2.2 + 13.0 * pow(fract(aSeed.w * 71.0), 6.0)) * (0.35 + 0.65 * twinkle);
  if (beam) c *= 0.45 + (uFall >= 0.0 ? 2.2 * exp(-uFall * 0.45) : 0.0);
  /* Same light, larger disc. */
  c *= (sharp * sharp) / (r * r) * mix(1.0, 3.2, vSoft);
  c *= smoothstep(0.15, 0.6, z);

  /* Streak: where was this mote when the shutter opened? */
  vec4 c0 = projectionMatrix * v;
  vec4 c1 = projectionMatrix * (viewMatrix * vec4(p + uCamVel, 1.0));
  vec2 n0 = c0.xy / c0.w, n1 = c1.w > 0.05 ? c1.xy / c1.w : n0;
  vec2 px = (n1 - n0) * 0.5 / uPixel;
  float len = min(length(px), 420.0);
  vec2 ax = len > 0.5 ? px / max(length(px), 1e-4) : vec2(1, 0);
  vec2 q = position.xy;
  vQ = q;
  vStretch = len / r;
  vec2 off = ax * (q.x * r + (q.x > 0.0 ? len : 0.0)) + vec2(-ax.y, ax.x) * q.y * r;
  vC = c / (1.0 + vStretch * 0.35);
  gl_Position = c0.w > 0.0 ? vec4(c0.xy + off * 2.0 * uPixel * c0.w, c0.z, c0.w) : vec4(2.0, 2.0, 2.0, 1.0);
}`;

const FRAG = /* glsl */ `
${PRECISION}
in vec2 vQ;
in vec3 vC;
in float vSoft;
in float vStretch;
layout(location = 0) out vec4 o;
void main() {
  /* Capsule distance: round ends stay round however long the streak is. */
  float w = 1.0 + vStretch * 0.5;
  float x = max(abs(vQ.x) * w - (w - 1.0), 0.0);
  float d = length(vec2(x, vQ.y));
  if (d > 1.0) discard;
  /* In focus: a point. Out of focus: a disc with a slightly brighter rim. */
  float a = mix(exp(-d * d * 3.5), smoothstep(1.0, 0.84, d) * (0.72 + 0.45 * d * d * d), vSoft);
  o = vec4(vC * a, 0.0);
}`;

export class Dust {
  readonly mesh: Mesh;
  readonly uniforms: Uniforms;
  readonly material: RawShaderMaterial;

  constructor(shared: SharedUniforms, sculpture: Uniforms, wind: Uniforms, count: number, rig: Rig = 'TUBES') {
    const g = new InstancedBufferGeometry();
    g.setAttribute('position', new BufferAttribute(new Float32Array([-1, -1, 0, 1, -1, 0, 1, 1, 0, -1, 1, 0]), 3));
    g.setIndex([0, 1, 2, 0, 2, 3]);
    const r = mulberry32(1234);
    g.setAttribute('aSeed', new InstancedBufferAttribute(Float32Array.from({ length: count * 4 }, () => r()), 4));
    g.instanceCount = count;
    this.uniforms = {
      uFocus: { value: 11 },
      uGlow: { value: 0 },
      uFall: { value: -1 },
      uCamVel: { value: new Vector3() },
      uPixel: { value: [1, 1] },
    };
    this.material = under(rig, rawMaterial({
      vertexShader: VERT,
      fragmentShader: FRAG,
      side: DoubleSide,
      transparent: true,
      depthWrite: false,
      blending: CustomBlending,
      blendSrc: OneFactor,
      blendDst: OneFactor,
      blendSrcAlpha: ZeroFactor,
      blendDstAlpha: OneFactor,
      uniforms: { ...shared, ...lightUniforms, ...sculpture, ...wind, ...this.uniforms },
    }));
    this.mesh = new Mesh(g, this.material);
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 10;
  }

  dispose(): void {
    this.mesh.geometry.dispose();
    this.material.dispose();
  }
}

import { BufferAttribute, CustomBlending, DoubleSide, InstancedBufferAttribute, InstancedBufferGeometry, Mesh, OneFactor, Vector3, ZeroFactor } from 'three';
import type { RawShaderMaterial } from 'three';
import { rawMaterial } from '../core/gpu.ts';
import type { Uniforms } from '../core/gpu.ts';
import { mulberry32 } from '../core/random.ts';
import { COMMON, PRECISION } from '../glsl/common.ts';
import type { SharedUniforms } from '../glsl/lit.ts';

/** A handful of sparks from a shorting cable: ballistic, one bounce, cooling as they fly. */
const VERT = /* glsl */ `
${PRECISION}
${COMMON}
in vec3 position;
in vec4 aSeed;
uniform mat4 viewMatrix;
uniform mat4 projectionMatrix;
uniform vec3 uArcPos;
uniform float uSparkTime;
uniform vec2 uPixel;
uniform float uMirrorY;
uniform float uArc;
out vec2 vQ;
out vec3 vC;
vec3 at(float t) {
  vec3 v = vec3((aSeed.x - 0.5) * 2.6, aSeed.y * 1.9 - 0.3, (aSeed.z - 0.5) * 2.6);
  const float G = 9.0;
  float hit = (v.y + sqrt(v.y * v.y + 2.0 * G * uArcPos.y)) / G;
  vec3 p = uArcPos + v * t - vec3(0.0, 0.5 * G * t * t, 0.0);
  if (t > hit) {
    float s = t - hit;
    float up = (G * hit - v.y) * 0.32;
    p = uArcPos + vec3(v.x, 0.0, v.z) * (hit + s * 0.5);
    p.y = max(up * s - 0.5 * G * s * s, 0.004);
  }
  return p;
}
void main() {
  float life = 0.5 + 0.7 * aSeed.w, t = uSparkTime - aSeed.x * 0.06;
  float k = t / life;
  vec3 a = at(max(t, 0.0)), b = at(max(t - 0.022, 0.0));
  a.y *= uMirrorY; b.y *= uMirrorY;
  vec4 ca = projectionMatrix * (viewMatrix * vec4(a, 1.0)), cb = projectionMatrix * (viewMatrix * vec4(b, 1.0));
  vec2 na = ca.xy / ca.w, nb = cb.xy / cb.w;
  vec2 d = (na - nb) / uPixel;
  float l = length(d);
  d = l > 0.01 ? d / l : vec2(1, 0);
  vec2 q = position.xy;
  vQ = q;
  float w = max(0.0035 * projectionMatrix[1][1] * 0.5 / uPixel.y / ca.w, 0.7);
  vec2 off = (d * (q.x * (w + l * 0.62)) + vec2(-d.y, d.x) * q.y * w) * uPixel * 2.0;
  /* White hot, then orange, then gone. */
  if (gl_InstanceID == 0) {
    /* The arc itself: a point too bright to look at, gone in a tenth of a second. */
    vec4 c = projectionMatrix * (viewMatrix * vec4(uArcPos * vec3(1.0, uMirrorY, 1.0), 1.0));
    float r = 0.10 * projectionMatrix[1][1] * 0.5 / uPixel.y / c.w;
    vC = vec3(0.62, 0.80, 1.0) * 60.0 * uArc;
    gl_Position = uArc > 0.02 ? vec4(c.xy + position.xy * r * 2.0 * uPixel * c.w, c.z - 0.02, c.w) : vec4(2.0, 2.0, 2.0, 1.0);
    return;
  }
  vC = mix(vec3(9.0, 7.5, 6.0), vec3(4.5, 1.1, 0.16), smoothstep(0.0, 0.5, k)) * smoothstep(1.0, 0.55, k) * step(0.0, t) * (0.4 + 0.6 * aSeed.w) * 2.2;
  gl_Position = (k < 1.0 && t >= 0.0) ? vec4((mix(nb, na, 0.5) + off) * ca.w, ca.z, ca.w) : vec4(2.0, 2.0, 2.0, 1.0);
}`;

const FRAG = /* glsl */ `
${PRECISION}
in vec2 vQ;
in vec3 vC;
layout(location = 0) out vec4 o;
void main() { o = vec4(vC * max(exp(-dot(vQ, vQ) * 3.6) - 0.027, 0.0), 0.0); }`;

export class Sparks {
  readonly mesh: Mesh;
  readonly uniforms: Uniforms = { uSparkTime: { value: 99 }, uPixel: { value: [1, 1] } };
  private readonly material: RawShaderMaterial;

  constructor(shared: SharedUniforms, count = 34) {
    const g = new InstancedBufferGeometry();
    g.setAttribute('position', new BufferAttribute(new Float32Array([-1, -1, 0, 1, -1, 0, 1, 1, 0, -1, 1, 0]), 3));
    g.setIndex([0, 1, 2, 0, 2, 3]);
    const r = mulberry32(8);
    g.setAttribute('aSeed', new InstancedBufferAttribute(Float32Array.from({ length: count * 4 }, () => r()), 4));
    g.instanceCount = count;
    this.material = rawMaterial({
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
      uniforms: { ...shared, ...this.uniforms },
    });
    this.mesh = new Mesh(g, this.material);
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 11;
    this.mesh.visible = false;
  }

  fire(at: Vector3, shared: SharedUniforms): void {
    shared.uArcPos.value.copy(at);
    this.uniforms['uSparkTime']!.value = 0;
    this.mesh.visible = true;
  }

  update(dt: number): void {
    if (!this.mesh.visible) return;
    const t = (this.uniforms['uSparkTime']!.value as number) + dt;
    this.uniforms['uSparkTime']!.value = t;
    if (t > 1.6) this.mesh.visible = false;
  }

  dispose(): void {
    this.mesh.geometry.dispose();
    this.material.dispose();
  }
}

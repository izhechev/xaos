import { DataTexture, DataUtils, HalfFloatType, LinearFilter, RGBAFormat } from 'three';
import type { Texture, WebGLRenderer, WebGLRenderTarget } from 'three';
import { FullscreenPass, makeTarget } from '../garage/core/gpu.ts';
import { COMMON, PRECISION } from '../garage/glsl/common.ts';
import { STRIP } from './film.ts';

/** How early the brightest parts stop getting brighter. */
export const SHOULDER = 0.35;

/**
 * What the projector throws at this moment: the film, badly out of focus, with
 * everything an old machine adds to it. Small, because nothing in it is sharp. The
 * sheet shows it, the air carries it, the metal and the water reflect it.
 */
const FRAG = /* glsl */ `
${PRECISION}
${COMMON}
in vec2 vUv;
out vec4 o;
uniform sampler2D tFilm;
uniform sampler2D tNoise;
uniform float uClock;
uniform float uGain;      /* brightness of the film */
uniform float uFilm;      /* 0 open gate, 1 film in it */
uniform float uSlip;      /* frames the picture has slipped, vertically */
uniform float uLamp;
uniform float uWear;      /* 0 clean, 1 worn */

/* Cubic B-spline: sixteen by nine colours without a single edge. */
vec3 soft(vec2 uv) {
  vec2 n = vec2(textureSize(tFilm, 0)), p = uv * n - 0.5, i = floor(p), f = p - i;
  vec2 f2 = f * f, f3 = f2 * f;
  vec2 w0 = (1.0 - 3.0 * f + 3.0 * f2 - f3) / 6.0, w1 = (4.0 - 6.0 * f2 + 3.0 * f3) / 6.0, w3 = f3 / 6.0, w2 = 1.0 - w0 - w1 - w3;
  vec2 g0 = w0 + w1, g1 = w2 + w3;
  vec2 a = (i - 0.5 + w1 / g0) / n, b = (i + 1.5 + w3 / g1) / n;
  return (textureLod(tFilm, vec2(a.x, a.y), 0.0).rgb * g0.x + textureLod(tFilm, vec2(b.x, a.y), 0.0).rgb * g1.x) * g0.y
       + (textureLod(tFilm, vec2(a.x, b.y), 0.0).rgb * g0.x + textureLod(tFilm, vec2(b.x, b.y), 0.0).rgb * g1.x) * g1.y;
}

void main() {
  vec2 q = vUv * 2.0 - 1.0;
  float y = vUv.y + uSlip, cell = fract(y);
  /* The bar between two frames, when they slip. */
  float bar = uSlip == 0.0 ? 1.0 : smoothstep(0.0, 0.05, min(cell, 1.0 - cell));
  vec3 film = soft(vec2(vUv.x, uSlip == 0.0 ? vUv.y : cell)) * bar;
  /* Faded where it was grey, louder where it was not. */
  film = max(mix(vec3(luma(film)), film, 1.35), 0.0);
  /* Celluloid is never quite black, and the lamp is never quite white. */
  film = mix(vec3(0.012, 0.0125, 0.011), vec3(1.0, 0.985, 0.94), film) * uGain;
  film /= 1.0 + ${SHOULDER.toFixed(2)} * film;
  vec3 open = vec3(0.92, 0.80, 0.60) * 0.34;
  vec3 c = mix(open, film, uFilm);
  /* Hot in the middle, tired at the corners. */
  float r2 = dot(q * vec2(1.0, 0.7), q * vec2(1.0, 0.7));
  c *= mix(1.10, 0.66, smoothstep(0.0, 1.5, r2));
  /* 24 times a second: shutter, dust, density. */
  float fr = floor(uClock * 24.0);
  vec3 h = hash33(vec3(fr, 11.0, 5.0));
  c *= 1.0 - uWear * (0.045 * h.x + 0.05 * smoothstep(0.35, 0.65, texture(tNoise, vec2(uClock * 0.021, 0.5)).x));
  o = vec4(c * uLamp, 1.0);
}`;

export class Picture {
  private readonly target: WebGLRenderTarget;
  private readonly pass: FullscreenPass;
  private readonly film: DataTexture;
  private readonly half = new Uint16Array(STRIP.w * STRIP.h * 4);

  constructor(noise: Texture) {
    this.target = makeTarget(256, 144, { mips: true });
    this.film = new DataTexture(this.half, STRIP.w, STRIP.h, RGBAFormat, HalfFloatType);
    this.film.minFilter = this.film.magFilter = LinearFilter;
    this.pass = new FullscreenPass(FRAG, {
      tFilm: { value: this.film },
      tNoise: { value: noise },
      uClock: { value: 0 },
      uGain: { value: 1 },
      uFilm: { value: 0 },
      uSlip: { value: 0 },
      uLamp: { value: 0 },
      uWear: { value: 1 },
    });
  }

  get texture(): Texture {
    return this.target.texture;
  }

  get materials(): FullscreenPass['material'][] {
    return [this.pass.material];
  }

  render(r: WebGLRenderer, colours: Float32Array, u: { clock: number; gain: number; film: number; slip: number; lamp: number; wear: number }): void {
    for (let i = 0; i < colours.length; i++) this.half[i] = DataUtils.toHalfFloat(colours[i]!);
    this.film.needsUpdate = true;
    const p = this.pass.u;
    p['uClock']!.value = u.clock;
    p['uGain']!.value = u.gain;
    p['uFilm']!.value = u.film;
    p['uSlip']!.value = u.slip;
    p['uLamp']!.value = u.lamp;
    p['uWear']!.value = u.wear;
    this.pass.render(r, this.target);
  }

  dispose(): void {
    [this.target, this.pass, this.film].forEach((d) => d.dispose());
  }
}

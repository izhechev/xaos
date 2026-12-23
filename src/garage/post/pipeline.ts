import { DepthTexture, HalfFloatType, Matrix4, UnsignedIntType, Vector2, Vector3, WebGLRenderTarget } from 'three';
import type { IUniform, Material, Object3D, PerspectiveCamera, Scene, Texture, WebGLRenderer } from 'three';
import { FogPass } from '../atmosphere/fog.ts';
import { FullscreenPass, makeTarget } from '../core/gpu.ts';
import { COMMON, PRECISION } from '../glsl/common.ts';
import type { SharedUniforms } from '../glsl/lit.ts';
import { floorUniforms } from '../world/floor.material.ts';
import type { Rig } from '../world/lights.glsl.ts';

/** Per-frame creative controls, set by the director. */
export interface Grade {
  exposure: number;
  /** 0 = black, 1 = open. */
  fade: number;
  vignette: number;
  grain: number;
  /** Radial speed blur, fraction of the distance to the vanishing point. */
  rush: number;
  /** Extra lens distortion and colour fringing. */
  warp: number;
  /** Strength of the bend around the sculpture. */
  gravity: number;
  bloom: number;
  /** Seconds since the shock wave left the sculpture, < 0 for none. */
  shock: number;
  /** Barrel distortion of the lens. 0 where something has to line up with the page. */
  barrel: number;
  /** How hard the print is, 0..1. */
  contrast: number;
}

export const defaultGrade = (): Grade => ({ exposure: 1, fade: 1, vignette: 1, grain: 1, rush: 0, warp: 0, gravity: 1, bloom: 1, shock: -1, barrel: 0.045, contrast: 0.34 });

const RESOLVE_FRAG = /* glsl */ `
${PRECISION}
${COMMON}
in vec2 vUv;
out vec4 o;
uniform sampler2D tColor;
uniform sampler2D tDepth;
uniform sampler2D tFog;
uniform sampler2D tSdf;
uniform vec4 uSculptureBox;
uniform mat4 uInvViewProj;
uniform vec3 uEye;
uniform vec2 uClip;
uniform float uGravity;
uniform float uShock;

float lin(float z) { return uClip.x * uClip.y / (uClip.y - z * (uClip.y - uClip.x)); }

/* Low resolution fog, re-weighted by depth so it never bleeds over the chrome. */
vec4 fogAt(vec2 uv) {
  vec2 r = vec2(textureSize(tFog, 0)), p = uv * r - 0.5, i = floor(p), f = p - i;
  float d0 = lin(textureLod(tDepth, uv, 0.0).r);
  vec4 s = vec4(0.0);
  float w = 0.0;
  for (int k = 0; k < 4; k++) {
    vec2 c = vec2(k & 1, k >> 1), q = (i + c + 0.5) / r;
    float d = lin(textureLod(tDepth, q, 0.0).r);
    vec2 b = mix(1.0 - f, f, c);
    float g = b.x * b.y * (exp(-abs(d - d0) / (0.03 * d0 + 0.04)) + 1e-4);
    s += textureLod(tFog, q, 0.0) * g;
    w += g;
  }
  return s / w;
}

float massAt(vec2 xy) {
  return textureLod(tSdf, (xy - uSculptureBox.xy) * uSculptureBox.zw, 0.0).g;
}

void main() {
  vec2 uv = vUv;
  float a = textureLod(tColor, uv, 0.0).a;
  if (a > 0.98 && uGravity > 0.0) {
    /* Where does this pixel's ray cross the plane of the lettering? */
    vec4 h = uInvViewProj * vec4(uv * 2.0 - 1.0, 0.5, 1.0);
    vec3 d = normalize(h.xyz / h.w - uEye);
    float t = -uEye.z / d.z;
    if (t > 0.0) {
      /* Light bends towards the mass, so the background is seen from further out. */
      vec2 q = (uEye + d * t).xy;
      const float E = 0.12;
      vec2 g = vec2(massAt(q + vec2(E, 0)) - massAt(q - vec2(E, 0)), massAt(q + vec2(0, E)) - massAt(q - vec2(0, E))) / (2.0 * E);
      float asp = float(textureSize(tColor, 0).x) / float(textureSize(tColor, 0).y);
      vec2 to = uv - g * uGravity * 0.085 / max(t, 3.0) * vec2(1.0 / asp, 1.0);
      if (textureLod(tColor, to, 0.0).a > 0.98) uv = to;
    }
  }
  if (uShock >= 0.0) {
    /* Pressure front leaving the fracture. */
    float asp = float(textureSize(tColor, 0).x) / float(textureSize(tColor, 0).y);
    vec2 q = (uv - vec2(0.5, 0.56)) * vec2(asp, 1.0);
    float l = length(q) + 1e-4, front = uShock * 2.3 + 0.03;
    uv -= q / l / vec2(asp, 1.0) * 0.045 * exp(-sq((l - front) / (0.05 + uShock * 0.12))) * exp(-uShock * 3.2);
  }
  vec4 f = fogAt(uv);
  vec3 c = textureLod(tColor, uv, 0.0).rgb;
  o = vec4(min(c * f.a + f.rgb, vec3(48.0)), a);
}`;

const DOWN_FRAG = /* glsl */ `
${PRECISION}
in vec2 vUv;
out vec4 o;
uniform sampler2D tSrc;
uniform float uFirst;
vec3 s(vec2 d) { return textureLod(tSrc, vUv + d, 0.0).rgb; }
float w(vec3 c) { return uFirst > 0.5 ? 1.0 / (1.0 + max(c.r, max(c.g, c.b))) : 1.0; }
void main() {
  vec2 p = 1.0 / vec2(textureSize(tSrc, 0));
  vec3 a = s(p * vec2(-1, -1)), b = s(p * vec2(1, -1)), c = s(p * vec2(-1, 1)), d = s(p * vec2(1, 1));
  vec3 e = s(p * vec2(-2, -2)), f = s(p * vec2(0, -2)), g = s(p * vec2(2, -2));
  vec3 h = s(p * vec2(-2, 0)), i = s(vec2(0)), j = s(p * vec2(2, 0));
  vec3 k = s(p * vec2(-2, 2)), l = s(p * vec2(0, 2)), m = s(p * vec2(2, 2));
  vec3 q0 = (a + b + c + d) * 0.25, q1 = (e + f + h + i) * 0.25, q2 = (f + g + i + j) * 0.25, q3 = (h + i + k + l) * 0.25, q4 = (i + j + l + m) * 0.25;
  float w0 = 0.5 * w(q0), w1 = 0.125 * w(q1), w2 = 0.125 * w(q2), w3 = 0.125 * w(q3), w4 = 0.125 * w(q4);
  o = vec4((q0 * w0 + q1 * w1 + q2 * w2 + q3 * w3 + q4 * w4) / (w0 + w1 + w2 + w3 + w4), 1.0);
}`;

const UP_FRAG = /* glsl */ `
${PRECISION}
in vec2 vUv;
out vec4 o;
uniform sampler2D tSrc;
uniform sampler2D tBase;
uniform float uMix;
void main() {
  vec2 p = 1.0 / vec2(textureSize(tSrc, 0));
  vec3 c = textureLod(tSrc, vUv, 0.0).rgb * 4.0;
  c += (textureLod(tSrc, vUv + p * vec2(-1, 0), 0.0).rgb + textureLod(tSrc, vUv + p * vec2(1, 0), 0.0).rgb + textureLod(tSrc, vUv + p * vec2(0, -1), 0.0).rgb + textureLod(tSrc, vUv + p * vec2(0, 1), 0.0).rgb) * 2.0;
  c += textureLod(tSrc, vUv + p * vec2(-1, -1), 0.0).rgb + textureLod(tSrc, vUv + p * vec2(1, -1), 0.0).rgb + textureLod(tSrc, vUv + p * vec2(-1, 1), 0.0).rgb + textureLod(tSrc, vUv + p * vec2(1, 1), 0.0).rgb;
  o = vec4(mix(textureLod(tBase, vUv, 0.0).rgb, c / 16.0, uMix), 1.0);
}`;

const FINAL_FRAG = /* glsl */ `
${PRECISION}
${COMMON}
in vec2 vUv;
out vec4 o;
uniform sampler2D tHdr;
uniform sampler2D tBloom;
uniform sampler2D tWide;
uniform sampler2D tNoise;
uniform vec2 uResolution;
uniform vec2 uCentre;
uniform float uTime;
uniform float uExposure;
uniform float uFade;
uniform float uVignette;
uniform float uGrain;
uniform float uRush;
uniform float uWarp;
uniform float uBarrel;
uniform float uContrast;
uniform float uBloom;
uniform int uTaps;

/* Barrel distortion of an old cinema prime; scaled so the corners stay covered. */
vec2 lens(vec2 uv, float k) {
  float asp = uResolution.x / uResolution.y;
  vec2 c = (uv - 0.5) * vec2(asp, 1.0) / max(asp, 1.0) * 2.0;
  float r2 = dot(c, c), m = dot(vec2(asp, 1.0) / max(asp, 1.0), vec2(asp, 1.0) / max(asp, 1.0));
  return 0.5 + (uv - 0.5) * (1.0 + k * r2 + 0.35 * k * r2 * r2) / (1.0 + k * m + 0.35 * k * m * m);
}

vec3 grab(vec2 uv, float ca) {
  float k = uBarrel + uWarp * 0.35;
  return vec3(textureLod(tHdr, lens(uv, k + ca), 0.0).r, textureLod(tHdr, lens(uv, k), 0.0).g, textureLod(tHdr, lens(uv, k - ca), 0.0).b);
}

/* ACES fit by Stephen Hill. */
vec3 aces(vec3 c) {
  const mat3 A = mat3(0.59719, 0.07600, 0.02840, 0.35458, 0.90834, 0.13383, 0.04823, 0.01566, 0.83777);
  const mat3 B = mat3(1.60475, -0.10208, -0.00327, -0.53108, 1.10813, -0.07276, -0.07367, -0.00605, 1.07602);
  c = A * c;
  c = (c * (c + 0.0245786) - 0.000090537) / (c * (0.983729 * c + 0.4329510) + 0.238081);
  return sat3(B * c);
}

void main() {
  float ca = 0.0023 + uWarp * 0.012;
  vec3 c;
  if (uRush > 0.002) {
    vec2 d = (vUv - uCentre) * uRush;
    float j = hash32(gl_FragCoord.xy + floor(uTime * 60.0) * 17.0).x;
    c = vec3(0.0);
    float w = 0.0;
    for (int i = 0; i < uTaps; i++) {
      float x = (float(i) + j) / float(uTaps);
      float k = 1.0 - 0.6 * x;
      c += grab(vUv - d * x, ca) * k;
      w += k;
    }
    c /= w;
  } else c = grab(vUv, ca);

  vec2 luv = lens(vUv, uBarrel + uWarp * 0.35);
  vec3 bloom = textureLod(tBloom, luv, 0.0).rgb, wide = textureLod(tWide, luv, 0.0).rgb;
  /* Smears and dust on the front element, only visible where light hits the glass. */
  float asp = uResolution.x / uResolution.y;
  vec2 g = (vUv - 0.5) * vec2(asp, 1.0);
  float smear = texture(tNoise, rot(0.5) * g * vec2(0.5, 1.6) + 0.2).x * texture(tNoise, g * 0.9 + 0.7).y;
  float dirt = 0.55 + 2.4 * smoothstep(0.18, 0.5, smear);
  c = mix(c, bloom, 0.055 * uBloom);
  c += wide * vec3(0.030, 0.026, 0.026) * dirt * uBloom;
  /* Halation: light scattering back through the red layer of the stock. */
  c.r += max(bloom.r - 0.3, 0.0) * 0.020 * uBloom;

  float r2 = dot(g, g) / (0.25 * asp * asp + 0.25);
  c *= mix(1.0, sq(1.0 / (1.0 + 0.62 * r2)), uVignette);
  c = aces(c * uExposure);

  /* Print: greenish toe, a touch less colour everywhere except the reds. */
  float l = luma(c);
  float redness = sat((c.r - max(c.g, c.b)) * 6.0);
  c = mix(vec3(l), c, mix(0.86, 1.06, redness));
  c = mix(c * vec3(0.93, 1.02, 0.99), c, smoothstep(0.0, 0.55, l));
  /* Contrast around the lower mids, then a toe that never quite reaches zero. */
  c = mix(c, c * c * (3.0 - 2.0 * c) * 1.06, uContrast);
  c = c + vec3(0.0022, 0.0040, 0.0038) * (1.0 - l);
  c = pow(max(c, 0.0), vec3(1.0 / 2.2));

  /* 24 fps grain, strongest in the lower mids. */
  float fr = floor(uTime * 24.0);
  vec3 h = hash33(vec3(fr, 3.0, 9.0));
  vec2 gp = gl_FragCoord.xy / (1.35 * max(1.0, uResolution.y / 1080.0));
  float n = texture(tNoise, gp / 512.0 + h.xy).a + texture(tNoise, (gp * 0.5) / 512.0 + h.yz).a - 1.0;
  c += n * uGrain * 0.050 * (0.35 + 0.65 * smoothstep(0.0, 0.25, l)) * (1.0 - 0.65 * smoothstep(0.35, 1.0, l));
  c *= uFade;
  o = vec4(c, 1.0);
}`;

const LEVELS = 6;
const CENTRE = new Vector2(0.5, 0.5);

export interface PipelineOptions {
  msaa: number;
  reflectionScale: number;
  fogScale: number;
  fogSteps: number;
  rushTaps: number;
}

export interface Drawable {
  setPass(v: 'BEAUTY' | 'REFLECTION'): void;
}

export class Pipeline {
  readonly fog: FogPass;
  private main: WebGLRenderTarget;
  private reflection: WebGLRenderTarget;
  private hdr: WebGLRenderTarget;
  private readonly down: WebGLRenderTarget[] = [];
  private readonly up: WebGLRenderTarget[] = [];
  private readonly resolve: FullscreenPass;
  private readonly downPass: FullscreenPass;
  private readonly upPass: FullscreenPass;
  private readonly final: FullscreenPass;
  private readonly invViewProj = new Matrix4();
  private frame = 0;
  private w = 1;
  private h = 1;

  constructor(private readonly renderer: WebGLRenderer, private readonly shared: SharedUniforms, sculpture: Record<string, IUniform>, noise: Texture, private readonly o: PipelineOptions, rig: Rig = 'TUBES') {
    this.main = new WebGLRenderTarget(4, 4, { type: HalfFloatType, samples: o.msaa, depthBuffer: true });
    this.main.depthTexture = new DepthTexture(4, 4, UnsignedIntType);
    this.reflection = makeTarget(4, 4, { mips: true, depth: true });
    this.hdr = makeTarget(4, 4);
    for (let i = 0; i < LEVELS; i++) this.down.push(makeTarget(4, 4));
    for (let i = 0; i < LEVELS - 1; i++) this.up.push(makeTarget(4, 4));
    const sdf = { tSdf: sculpture['tSdf']!, uSculptureBox: sculpture['uSculptureBox']! };
    this.fog = new FogPass(shared, { ...sdf, uSculptureShadow: sculpture['uSculptureShadow']! }, o.fogSteps, o.fogScale, rig);
    this.resolve = new FullscreenPass(RESOLVE_FRAG, {
      ...sdf,
      tColor: { value: null },
      tDepth: { value: null },
      tFog: { value: null },
      uInvViewProj: { value: this.invViewProj },
      uEye: shared.uEye,
      uClip: { value: new Vector2() },
      uGravity: { value: 1 },
      uShock: { value: -1 },
    });
    this.downPass = new FullscreenPass(DOWN_FRAG, { tSrc: { value: null }, uFirst: { value: 0 } });
    this.upPass = new FullscreenPass(UP_FRAG, { tSrc: { value: null }, tBase: { value: null }, uMix: { value: 0.6 } });
    this.final = new FullscreenPass(
      FINAL_FRAG,
      {
        tHdr: { value: null },
        tBloom: { value: null },
        tWide: { value: null },
        tNoise: { value: noise },
        uResolution: { value: new Vector2() },
        uCentre: { value: new Vector2(0.5, 0.5) },
        uTime: shared.uTime,
        uExposure: { value: 1 },
        uFade: { value: 1 },
        uVignette: { value: 1 },
        uGrain: { value: 1 },
        uRush: { value: 0 },
        uWarp: { value: 0 },
        uBarrel: { value: 0 },
        uContrast: { value: 0 },
        uBloom: { value: 1 },
        uTaps: { value: o.rushTaps },
      },
    );
  }

  get width(): number {
    return this.w;
  }

  get height(): number {
    return this.h;
  }

  /** Size of the internal image; the canvas may be larger. */
  setSize(w: number, h: number): void {
    this.w = Math.max(2, Math.round(w));
    this.h = Math.max(2, Math.round(h));
    this.main.setSize(this.w, this.h);
    this.hdr.setSize(this.w, this.h);
    this.reflection.setSize(Math.max(2, Math.round(this.w * this.o.reflectionScale)), Math.max(2, Math.round(this.h * this.o.reflectionScale)));
    this.fog.setSize(this.w, this.h);
    let a = this.w;
    let b = this.h;
    for (let i = 0; i < LEVELS; i++) {
      a = Math.max(2, Math.round(a / 2));
      b = Math.max(2, Math.round(b / 2));
      this.down[i]!.setSize(a, b);
      this.up[i]?.setSize(a, b);
    }
    floorUniforms.uResolution.value.set(this.w, this.h);
    floorUniforms.uReflectionLods.value = Math.log2(this.reflection.width);
  }

  render(scene: Scene, camera: PerspectiveCamera, parts: Drawable, root: { scale: Vector3; updateMatrixWorld(force?: boolean): void }, grade: Grade, vanishing: Vector2, target: WebGLRenderTarget | null = null): void {
    const { renderer: r, shared } = this;
    camera.updateMatrixWorld();
    this.invViewProj.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse).invert();
    this.fog.invViewProj.copy(this.invViewProj);

    // The world mirrored under the floor.
    parts.setPass('REFLECTION');
    root.scale.y = -1;
    root.updateMatrixWorld(true);
    shared.uMirrorY.value = -1;
    shared.uEye.value.set(camera.position.x, -camera.position.y, camera.position.z);
    r.setRenderTarget(this.reflection);
    r.setClearColor(0x000000, 1);
    r.clear();
    r.render(scene, camera);

    parts.setPass('BEAUTY');
    root.scale.y = 1;
    root.updateMatrixWorld(true);
    shared.uMirrorY.value = 1;
    shared.uEye.value.copy(camera.position);
    floorUniforms.tReflection.value = this.reflection.texture;
    r.setRenderTarget(this.main);
    r.clear();
    r.render(scene, camera);

    const depth = this.main.depthTexture!;
    this.fog.render(r, depth, camera.near, camera.far, this.frame++);

    const u = this.resolve.u;
    u['tColor']!.value = this.main.texture;
    u['tDepth']!.value = depth;
    u['tFog']!.value = this.fog.texture;
    u['uGravity']!.value = grade.gravity;
    u['uShock']!.value = grade.shock;
    (u['uClip']!.value as Vector2).set(camera.near, camera.far);
    this.resolve.render(r, this.hdr);
    this.print(grade, vanishing, target);
  }

  /** The passes that only run once there is a room to look at. */
  get materials(): Material[] {
    return [...this.fog.materials, this.resolve.material];
  }

  /**
   * Draws one object into the target it will be drawn into later, out of sight and
   * only one pixel of it. Drivers leave the last part of compiling to the first draw.
   */
  warm(object: Object3D, camera: PerspectiveCamera, variant: 'BEAUTY' | 'REFLECTION'): void {
    const t = variant === 'BEAUTY' ? this.main : this.reflection;
    t.scissorTest = true;
    t.scissor.set(0, 0, 1, 1);
    this.renderer.setRenderTarget(t);
    this.renderer.render(object, camera);
    t.scissorTest = false;
    t.scissor.set(0, 0, t.width, t.height);
  }

  /** Only what floats in the air, on black. Used while the garage is still being built. */
  renderBare(scene: Scene, camera: PerspectiveCamera, grade: Grade): void {
    this.renderer.setRenderTarget(this.hdr);
    this.renderer.setClearColor(0x000000, 1);
    this.renderer.clear();
    this.renderer.render(scene, camera);
    this.print(grade, CENTRE, null);
  }

  /** Bloom and the final print. */
  private print(grade: Grade, vanishing: Vector2, target: WebGLRenderTarget | null): void {
    const r = this.renderer;
    let src = this.hdr;
    for (let i = 0; i < LEVELS; i++) {
      this.downPass.u['tSrc']!.value = src.texture;
      this.downPass.u['uFirst']!.value = i === 0 ? 1 : 0;
      this.downPass.render(r, this.down[i]!);
      src = this.down[i]!;
    }
    for (let i = LEVELS - 2; i >= 0; i--) {
      this.upPass.u['tSrc']!.value = src.texture;
      this.upPass.u['tBase']!.value = this.down[i]!.texture;
      this.upPass.render(r, this.up[i]!);
      src = this.up[i]!;
    }

    const u = this.final.u;
    u['tHdr']!.value = this.hdr.texture;
    u['tBloom']!.value = this.up[0]!.texture;
    u['tWide']!.value = this.up[3]!.texture;
    (u['uResolution']!.value as Vector2).set(target?.width ?? r.domElement.width, target?.height ?? r.domElement.height);
    (u['uCentre']!.value as Vector2).copy(vanishing);
    u['uExposure']!.value = grade.exposure;
    u['uFade']!.value = grade.fade;
    u['uVignette']!.value = grade.vignette;
    u['uGrain']!.value = grade.grain;
    u['uRush']!.value = grade.rush;
    u['uWarp']!.value = grade.warp;
    u['uBarrel']!.value = grade.barrel;
    u['uContrast']!.value = grade.contrast;
    u['uBloom']!.value = grade.bloom;
    this.final.render(r, target);
  }

  dispose(): void {
    [this.main, this.reflection, this.hdr, ...this.down, ...this.up].forEach((t) => t.dispose());
    [this.resolve, this.downPass, this.upPass, this.final].forEach((p) => p.dispose());
    this.fog.dispose();
  }
}

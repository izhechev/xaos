import {
  BufferAttribute,
  BufferGeometry,
  CanvasTexture,
  CubeCamera,
  DataTexture,
  FloatType,
  HalfFloatType,
  LinearFilter,
  LinearMipmapLinearFilter,
  Mesh,
  NearestFilter,
  NoColorSpace,
  RedFormat,
  RepeatWrapping,
  RGBAFormat,
  RGFormat,
  DataUtils,
  Vector3,
  Vector4,
  WebGLCubeRenderTarget,
} from 'three';
import type { RawShaderMaterial, Scene, Texture, WebGLRenderer, WebGLRenderTarget } from 'three';
import { FullscreenPass, makeTarget } from '../core/gpu.ts';
import type { Uniforms } from '../core/gpu.ts';
import { mulberry32, range } from '../core/random.ts';
import { COMMON, NOISE, PRECISION } from '../glsl/common.ts';
import type { SharedUniforms } from '../glsl/lit.ts';
import type { SculptureMask } from '../bake/lighting.ts';
import { createChromeMaterial } from './chrome.material.ts';
import type { ForgeOutput } from './forge.ts';

/**
 * Height field to height and slope, lightly smoothed so mirror reflections flow.
 * Alpha carries the squared slope: once mip-mapped, its difference from the mean
 * slope says how much the surface turns inside one pixel.
 */
const FORM_FRAG = /* glsl */ `
${PRECISION}
in vec2 vUv;
out vec4 o;
uniform sampler2D tHeight;
uniform float uCell;
void main() {
  ivec2 c = ivec2(gl_FragCoord.xy), m = textureSize(tHeight, 0) - 1;
  const float S = 2.6;
  float w = 0.0, h = 0.0;
  vec2 g = vec2(0.0);
  for (int y = -5; y <= 5; y++) for (int x = -5; x <= 5; x++) {
    float k = exp(-0.5 * float(x * x + y * y) / (S * S));
    float z = texelFetch(tHeight, clamp(c + ivec2(x, y), ivec2(0), m), 0).r;
    w += k; h += z * k;
    g += z * k * vec2(x, y);
  }
  g /= w * S * S * uCell;
  o = vec4(h / w, g, dot(g, g));
}`;

/** Tiling noise with analytic slope: r value, gb gradient per tile, a second noise. */
const LIQUID_FRAG = /* glsl */ `
${PRECISION}
${COMMON}
${NOISE}
in vec2 vUv;
out vec4 o;
vec3 dnoise(vec2 p, vec2 per, float seed) {
  const float e = 0.01;
  float c = pnoise(p, per, seed);
  return vec3(c, (pnoise(p + vec2(e, 0), per, seed) - c) / e, (pnoise(p + vec2(0, e), per, seed) - c) / e);
}
void main() {
  vec3 s = vec3(0.0);
  float a = 1.0, f = 3.0;
  for (int i = 0; i < 3; i++) {
    vec3 n = dnoise(vUv * f + float(i) * 0.37, vec2(f), 40.0 + float(i));
    s += a * vec3(n.x, n.yz * f);
    a *= 0.36; f *= 2.0;
  }
  o = vec4(s, pfbm(vUv * 4.0, vec2(4.0), 60.0, 3));
}`;

function scratchTexture(size: number): CanvasTexture {
  const c = document.createElement('canvas');
  c.width = c.height = size;
  const g = c.getContext('2d')!;
  g.fillStyle = '#000';
  g.fillRect(0, 0, size, size);
  g.lineCap = 'round';
  const r = mulberry32(99);
  const n = 1500;
  for (let i = 0; i < n; i++) {
    const deep = r() < 0.05;
    const x = r() * size;
    const y = r() * size;
    const a = (r() < 0.6 ? range(r, -0.5, 0.5) : range(r, -Math.PI, Math.PI)) + 0.7;
    const l = size * (deep ? range(r, 0.05, 0.3) : range(r, 0.01, 0.11));
    const bend = range(r, -0.16, 0.16) * l;
    const v = Math.round(deep ? range(r, 130, 235) : range(r, 25, 110));
    g.strokeStyle = `rgb(${v},${v},${v})`;
    g.lineWidth = deep ? range(r, 0.8, 1.5) : range(r, 0.45, 0.8);
    const dx = Math.cos(a) * l;
    const dy = Math.sin(a) * l;
    for (const ox of [-size, 0, size]) {
      for (const oy of [-size, 0, size]) {
        if (x + ox + l < 0 || x + ox - l > size || y + oy + l < 0 || y + oy - l > size) continue;
        g.beginPath();
        g.moveTo(x + ox, y + oy);
        g.quadraticCurveTo(x + ox + dx / 2 - (dy / l) * bend, y + oy + dy / 2 + (dx / l) * bend, x + ox + dx, y + oy + dy);
        g.stroke();
      }
    }
  }
  const t = new CanvasTexture(c);
  t.colorSpace = NoColorSpace;
  t.wrapS = t.wrapT = RepeatWrapping;
  t.minFilter = LinearMipmapLinearFilter;
  t.magFilter = LinearFilter;
  t.anisotropy = 8;
  return t;
}

/** Created once and shared by every material; a sculpture fills in the textures when it is forged. */
export function createSculptureUniforms(): Uniforms {
  const blank = new DataTexture(new Uint8Array([0, 0, 0, 255]), 1, 1);
  blank.needsUpdate = true;
  return {
    tForm: { value: blank },
    tFlow: { value: blank },
    /** r signed distance, g smeared mass */
    tSdf: { value: blank },
    tLiquid: { value: blank },
    tScratch: { value: blank },
    tProbe: { value: null },
    uProbePos: { value: new Vector3() },
    uProbeSize: { value: 256 },
    uSculptureBox: { value: new Vector4(-5, 0, 0.1, 0.2) },
    uSculptureShadow: { value: 0 },
    uSweepSize: { value: new Vector3(0.5, 2.3, 0.05) },
    uFlowTime: { value: 0 },
    uUnrest: { value: 0 },
    uPresence: { value: 1 },
    uCrack: { value: 0 },
    uBurst: { value: 0 },
    uPull: { value: 0 },
    uBlast: { value: new Vector3() },
  };
}

export interface SculptureOptions {
  probeSize: number;
  selfSteps: number;
  haze: boolean;
  subsamples: number;
}

export class Sculpture {
  /** Points on the metal that drops can form on. */
  readonly tips: Vector3[];
  /** The whole object. */
  readonly mesh: Mesh;
  /** The same object, already broken. Only one of the two is ever visible. */
  readonly shards: Mesh;
  readonly probe: WebGLCubeRenderTarget;
  readonly box: Vector4;
  private readonly materials;
  private readonly disposables: { dispose(): void }[] = [];
  private form: WebGLRenderTarget;

  constructor(renderer: WebGLRenderer, shared: SharedUniforms, readonly uniforms: Uniforms, data: ForgeOutput, o: SculptureOptions) {
    const [bx, by, bw, bh] = data.box;
    this.tips = data.tips.map(([x, y]) => new Vector3(x, y, 0));
    this.box = new Vector4(bx, by, 1 / bw, 1 / bh);

    const raw = new DataTexture(data.height as Float32Array<ArrayBuffer>, data.texW, data.texH, RedFormat, FloatType);
    raw.minFilter = raw.magFilter = NearestFilter;
    raw.needsUpdate = true;
    this.form = makeTarget(data.texW, data.texH, { mips: true, anisotropy: 4 });
    const pass = new FullscreenPass(FORM_FRAG, { tHeight: { value: raw }, uCell: { value: bw / (data.texW - 1) } });
    pass.render(renderer, this.form);
    pass.dispose();
    raw.dispose();

    const liquid = makeTarget(512, 512, { mips: true, repeat: true });
    const lp = new FullscreenPass(LIQUID_FRAG, {});
    lp.render(renderer, liquid);
    lp.dispose();

    const flow = new DataTexture(data.flow as Uint8Array<ArrayBuffer>, data.flowW, data.flowH, RGBAFormat);
    flow.minFilter = flow.magFilter = LinearFilter;
    flow.needsUpdate = true;

    const half = new Uint16Array(data.sdf.length * 2);
    for (let i = 0; i < data.sdf.length; i++) {
      half[i * 2] = DataUtils.toHalfFloat(data.sdf[i]!);
      half[i * 2 + 1] = DataUtils.toHalfFloat(data.mass[i]!);
    }
    const sdf = new DataTexture(half, data.sdfW, data.sdfH, RGFormat, HalfFloatType);
    sdf.minFilter = sdf.magFilter = LinearFilter;
    sdf.needsUpdate = true;

    const scratch = scratchTexture(1024);
    this.probe = new WebGLCubeRenderTarget(o.probeSize, {
      type: HalfFloatType,
      format: RGBAFormat,
      generateMipmaps: true,
      minFilter: LinearMipmapLinearFilter,
      magFilter: LinearFilter,
    });
    this.probe.texture.colorSpace = NoColorSpace;
    this.disposables.push(liquid, flow, sdf, scratch, this.probe, this.form);

    const set = (name: string, value: unknown): void => void (uniforms[name]!.value = value);
    set('tForm', this.form.texture);
    set('tFlow', flow);
    set('tSdf', sdf);
    set('tLiquid', liquid.texture);
    set('tScratch', scratch);
    set('tProbe', this.probe.texture);
    set('uProbeSize', o.probeSize);
    set('uSculptureBox', this.box);
    set('uSculptureShadow', 1);
    const g = new BufferGeometry();
    g.setAttribute('position', new BufferAttribute(data.solidPosition, 4));
    g.setIndex(new BufferAttribute(data.solidIndex, 1));
    const make = (variant: 'BEAUTY' | 'REFLECTION', shards: boolean): RawShaderMaterial =>
      createChromeMaterial(shared, this.uniforms, { variant, shards, selfSteps: variant === 'BEAUTY' && !shards ? o.selfSteps : 0, haze: o.haze && variant === 'BEAUTY', subsamples: variant === 'BEAUTY' ? (shards ? Math.min(2, o.subsamples) : o.subsamples) : 1 });
    this.materials = { solid: { BEAUTY: make('BEAUTY', false), REFLECTION: make('REFLECTION', false) }, shards: { BEAUTY: make('BEAUTY', true), REFLECTION: make('REFLECTION', true) } };
    this.mesh = new Mesh(g, this.materials.solid.BEAUTY);
    const sg = new BufferGeometry();
    sg.setAttribute('position', new BufferAttribute(data.shards.position, 3));
    sg.setAttribute('aFace', new BufferAttribute(data.shards.face, 3));
    sg.setAttribute('aPiece', new BufferAttribute(data.shards.piece, 4));
    this.shards = new Mesh(sg, this.materials.shards.BEAUTY);
    this.shards.visible = false;
    this.mesh.frustumCulled = this.shards.frustumCulled = false;
    this.disposables.push(g, sg, ...Object.values(this.materials.solid), ...Object.values(this.materials.shards));
  }

  /** What the light baker needs to cast the lettering's shadow. */
  static mask(data: ForgeOutput): SculptureMask {
    const px = new Uint8Array(data.sdfW * data.sdfH * 4);
    for (let i = 0; i < data.sdfW * data.sdfH; i++) px[i * 4] = Math.max(0, Math.min(255, 128 - data.sdf[i]! * 3000));
    const t = new DataTexture(px, data.sdfW, data.sdfH, RGBAFormat);
    t.minFilter = t.magFilter = LinearFilter;
    t.needsUpdate = true;
    const [bx, by, bw, bh] = data.box;
    return { texture: t as Texture, box: new Vector4(bx, by, 1 / bw, 1 / bh) };
  }

  setVariant(v: 'BEAUTY' | 'REFLECTION'): void {
    this.mesh.material = this.materials.solid[v];
    this.shards.material = this.materials.shards[v];
  }

  /** Swaps the solid for its fragments. At uCrack = uBurst = 0 the two are identical. */
  setBroken(broken: boolean): void {
    this.mesh.visible = !broken;
    this.shards.visible = broken;
  }

  /** Photographs the garage, one light circuit per channel, for the chrome to reflect. */
  captureProbe(renderer: WebGLRenderer, scene: Scene, shared: SharedUniforms, at: Vector3): void {
    const cam = new CubeCamera(0.05, 120, this.probe);
    cam.position.copy(at);
    cam.updateMatrixWorld(true);
    shared.uEye.value.copy(at);
    (this.uniforms['uProbePos']!.value as Vector3).copy(at);
    cam.update(renderer, scene);
  }

  dispose(): void {
    this.disposables.forEach((d) => d.dispose());
  }
}

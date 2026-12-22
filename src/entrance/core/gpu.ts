import {
  BufferAttribute,
  BufferGeometry,
  Camera,
  ClampToEdgeWrapping,
  GLSL3,
  HalfFloatType,
  LinearFilter,
  LinearMipmapLinearFilter,
  Mesh,
  NoBlending,
  RawShaderMaterial,
  RepeatWrapping,
  RGBAFormat,
  UnsignedByteType,
  WebGLRenderTarget,
} from 'three';
import type { IUniform, RenderTarget, ShaderMaterialParameters, WebGLRenderer } from 'three';

export type Uniforms = Record<string, IUniform>;

const FULLSCREEN_VERT = /* glsl */ `
in vec3 position;
out vec2 vUv;
void main() {
  vUv = position.xy * 0.5 + 0.5;
  gl_Position = vec4(position.xy, 0.0, 1.0);
}`;

export function rawMaterial(p: ShaderMaterialParameters): RawShaderMaterial {
  return new RawShaderMaterial({ glslVersion: GLSL3, ...p });
}

/** A single oversized triangle with a fragment shader. */
export class FullscreenPass {
  private static triangle: BufferGeometry | null = null;
  private static readonly camera = new Camera();
  readonly material: RawShaderMaterial;
  private readonly mesh: Mesh;

  constructor(fragmentShader: string, uniforms: Uniforms, extra: ShaderMaterialParameters = {}) {
    if (!FullscreenPass.triangle) {
      const g = new BufferGeometry();
      g.setAttribute('position', new BufferAttribute(new Float32Array([-1, -1, 0, 3, -1, 0, -1, 3, 0]), 3));
      FullscreenPass.triangle = g;
    }
    this.material = rawMaterial({
      vertexShader: FULLSCREEN_VERT,
      fragmentShader,
      uniforms,
      depthTest: false,
      depthWrite: false,
      blending: NoBlending,
      ...extra,
    });
    this.mesh = new Mesh(FullscreenPass.triangle, this.material);
    this.mesh.frustumCulled = false;
  }

  get u(): Uniforms {
    return this.material.uniforms;
  }

  render(renderer: WebGLRenderer, target: RenderTarget | null, layer = 0): void {
    renderer.setRenderTarget(target as WebGLRenderTarget | null, layer);
    renderer.render(this.mesh, FullscreenPass.camera);
  }

  async compile(renderer: WebGLRenderer): Promise<void> {
    await renderer.compileAsync(this.mesh, FullscreenPass.camera);
  }

  dispose(): void {
    this.material.dispose();
  }
}

export interface TargetOptions {
  float?: boolean;
  mips?: boolean;
  repeat?: boolean;
  anisotropy?: number;
  samples?: number;
  depth?: boolean;
}

export function makeTarget(w: number, h: number, o: TargetOptions = {}): WebGLRenderTarget {
  const wrap = o.repeat ? RepeatWrapping : ClampToEdgeWrapping;
  const t = new WebGLRenderTarget(Math.max(1, Math.round(w)), Math.max(1, Math.round(h)), {
    type: o.float === false ? UnsignedByteType : HalfFloatType,
    format: RGBAFormat,
    minFilter: o.mips ? LinearMipmapLinearFilter : LinearFilter,
    magFilter: LinearFilter,
    wrapS: wrap,
    wrapT: wrap,
    generateMipmaps: o.mips ?? false,
    depthBuffer: o.depth ?? false,
    stencilBuffer: false,
    samples: o.samples ?? 0,
  });
  t.texture.anisotropy = o.anisotropy ?? 1;
  return t;
}

import { BufferAttribute, BufferGeometry, DoubleSide, Group, InstancedBufferAttribute, InstancedBufferGeometry, Mesh, Vector3 } from 'three';
import type { RawShaderMaterial } from 'three';
import { rawMaterial } from '../core/gpu.ts';
import type { Draw, Uniforms } from '../core/gpu.ts';
import { mulberry32, range } from '../core/random.ts';
import type { Rng } from '../core/random.ts';
import { LIT_FRAG, LIT_VERT } from '../glsl/lit.ts';
import type { SharedUniforms } from '../glsl/lit.ts';
import { LIGHTS_GLSL, lightUniforms } from '../world/lights.glsl.ts';
import { BLAST_GLSL, CHROME_GLSL } from './chrome.material.ts';
import type { ForgeOutput } from './forge.ts';

/**
 * Splinters and beads of metal that hang around the sculpture. Each tumbles about
 * its own axes with a rate set by its size, bobs on slow unrelated periods, and is
 * bound to the lettering: disturb it and they close in.
 */
const VERT = /* glsl */ `
${LIT_VERT}
${BLAST_GLSL}
in vec3 position;
in vec3 normal;
in vec3 aHome;
in vec3 aScale;
in vec4 aSeed;
uniform float uUnrest;
out vec3 vW;
out vec3 vN;
void main() {
  float t = uTime, heft = clamp(max(aScale.x, max(aScale.y, aScale.z)) / 0.05, 0.3, 3.0);
  /* Free tumble: spin about one axis while that axis slowly precesses. */
  vec3 a1 = normalize(aSeed.xyz - 0.5 + 1e-3), a2 = normalize(aSeed.zxy - 0.5 + 1e-3);
  float w = (0.10 + 0.34 * aSeed.w) / heft;
  float kick = uBurst > 0.0 ? coast(uBurst, 0.3) * (4.0 + 9.0 * aSeed.x) / heft : 0.0;
  mat3 R = turn(a2, t * w * 0.37 + aSeed.x * TAU) * turn(a1, t * w + kick + aSeed.y * TAU);
  float s = 1.0 / sqrt(heft);
  vec3 bob = vec3(sin(t * 0.23 * s + aSeed.x * 50.0) + 0.5 * sin(t * 0.41 * s + aSeed.y * 30.0),
                  sin(t * 0.19 * s + aSeed.y * 44.0) + 0.5 * sin(t * 0.37 * s + aSeed.z * 21.0),
                  sin(t * 0.17 * s + aSeed.z * 47.0) + 0.5 * sin(t * 0.29 * s + aSeed.w * 33.0)) * 0.05;
  bob += (vec3(sin(t * 17.0 + aSeed.x * 90.0), sin(t * 21.0 + aSeed.y * 90.0), sin(t * 19.0 + aSeed.z * 90.0))) * 0.006 * uUnrest;
  float held = step(aSeed.w, -0.5);   /* the falling drop is placed by hand */
  vec3 c = aHome + bob * (1.0 - held);
  /* Towards the nearest part of the lettering, then through it. */
  vec3 to = vec3(aHome.x * 0.9, mix(aHome.y, 2.05, 0.7), 0.0) - c;
  float k = clamp(uPull * (0.7 + 0.6 * aSeed.w), 0.0, 1.0) * (1.0 - held);
  c += to * k * k * (3.0 - 2.0 * k);
  if (uBurst > 0.0 && held < 0.5) {
    vec3 o = normalize(c - uBlast + (aSeed.xyz - 0.5) * 0.9);
    c += o * coast(uBurst, 0.5 / heft) * (5.0 + 9.0 * aSeed.w) / sqrt(heft);
    c.y -= 1.6 * uBurst * uBurst;
  }
  vec4 w4 = modelMatrix * vec4(c + R * (position * aScale), 1.0);
  vW = vec3(w4.x, w4.y * uMirrorY, w4.z);
  vN = R * (normal / aScale);
  gl_Position = projectionMatrix * viewMatrix * w4;
}`;

const FRAG = /* glsl */ `
${LIT_FRAG}
${LIGHTS_GLSL}
${CHROME_GLSL}
in vec3 vW;
in vec3 vN;
uniform float uPresence;
void main() {
  vec3 n = normalize(vN), v = normalize(uEye - vW);
  if (dot(n, v) < 0.0) n = -n;
  n = normalize(n + (texture(tNoise, vW.xy * 1.9 + vW.z).xyz - 0.5) * 0.10);
  vec3 r = reflect(-v, n);
  float foot = min(max(length(dFdx(r)), length(dFdy(r))), 0.5);
  vec3 c = surroundings(vW, r, max(foot * 0.5, 0.03)) * fresnel(max(dot(n, v), 0.02), 0.12);
#if defined(REFLECTION)
  float T;
  vec4 s = fogSteps(vW, T);
  outColor = vec4(c * uPresence * T + mixGroups(s), 1.0);
#else
  outColor = vec4(c * uPresence, 0.0);
#endif
}`;

/** An irregular sliver: two uneven pyramids sharing a crooked waist. Flat shaded. */
function splinter(r: Rng): BufferGeometry {
  const n = 5;
  const ring = Array.from({ length: n }, (_, i) => {
    const a = ((i + range(r, -0.3, 0.3)) / n) * Math.PI * 2;
    const d = range(r, 0.55, 1);
    return new Vector3(Math.cos(a) * d, range(r, -0.3, 0.3), Math.sin(a) * d);
  });
  const top = new Vector3(range(r, -0.3, 0.3), 1, range(r, -0.3, 0.3));
  const bottom = new Vector3(range(r, -0.3, 0.3), -1, range(r, -0.3, 0.3));
  const p: number[] = [];
  const nn: number[] = [];
  const face = (a: Vector3, b: Vector3, c: Vector3): void => {
    const m = new Vector3().subVectors(b, a).cross(new Vector3().subVectors(c, a)).normalize();
    if (m.dot(a) < 0) m.negate();
    for (const q of [a, b, c]) {
      p.push(q.x, q.y, q.z);
      nn.push(m.x, m.y, m.z);
    }
  };
  ring.forEach((a, i) => {
    const b = ring[(i + 1) % n]!;
    face(a, b, top);
    face(b, a, bottom);
  });
  const g = new BufferGeometry();
  g.setAttribute('position', new BufferAttribute(Float32Array.from(p), 3));
  g.setAttribute('normal', new BufferAttribute(Float32Array.from(nn), 3));
  return g;
}

function bead(): BufferGeometry {
  const nu = 14;
  const nv = 9;
  const p: number[] = [];
  const idx: number[] = [];
  for (let j = 0; j <= nv; j++) {
    for (let i = 0; i <= nu; i++) {
      const a = (i / nu) * Math.PI * 2;
      const e = (j / nv) * Math.PI;
      p.push(Math.sin(e) * Math.cos(a), Math.cos(e), Math.sin(e) * Math.sin(a));
    }
  }
  for (let j = 0; j < nv; j++) {
    for (let i = 0; i < nu; i++) {
      const a = j * (nu + 1) + i;
      idx.push(a, a + 1, a + nu + 1, a + 1, a + nu + 2, a + nu + 1);
    }
  }
  const g = new BufferGeometry();
  g.setAttribute('position', new BufferAttribute(Float32Array.from(p), 3));
  g.setAttribute('normal', new BufferAttribute(Float32Array.from(p), 3));
  g.setIndex(idx);
  return g;
}

function instance(base: BufferGeometry, home: number[], scale: number[], seed: number[]): InstancedBufferGeometry {
  const g = new InstancedBufferGeometry();
  g.setAttribute('position', base.getAttribute('position'));
  g.setAttribute('normal', base.getAttribute('normal'));
  if (base.index) g.setIndex(base.index);
  g.setAttribute('aHome', new InstancedBufferAttribute(Float32Array.from(home), 3));
  g.setAttribute('aScale', new InstancedBufferAttribute(Float32Array.from(scale), 3));
  g.setAttribute('aSeed', new InstancedBufferAttribute(Float32Array.from(seed), 4));
  g.instanceCount = home.length / 3;
  return g;
}

export class Debris {
  readonly group = new Group();
  private readonly pieces: Mesh[] = [];
  private readonly beauty: RawShaderMaterial;
  private readonly mirror: RawShaderMaterial;
  /** The single drop that forms and falls. Instance 0 of its own mesh. */
  private readonly drop: Mesh;
  private readonly dropHome: InstancedBufferAttribute;
  private readonly dropScale: InstancedBufferAttribute;
  private readonly ball = bead();

  constructor(shared: SharedUniforms, sculpture: Uniforms, private readonly count: number) {
    const make = (v: 'BEAUTY' | 'REFLECTION'): RawShaderMaterial =>
      rawMaterial({
        vertexShader: VERT,
        fragmentShader: FRAG,
        defines: v === 'REFLECTION' ? { REFLECTION: 1 } : {},
        side: DoubleSide,
        uniforms: { ...shared, ...lightUniforms, ...sculpture },
      });
    this.beauty = make('BEAUTY');
    this.mirror = make('REFLECTION');
    const g = instance(this.ball, [0, -5, 0], [0.01, 0.01, 0.01], [0.5, 0.5, 0.5, -1]);
    this.dropHome = g.getAttribute('aHome') as InstancedBufferAttribute;
    this.dropScale = g.getAttribute('aScale') as InstancedBufferAttribute;
    this.drop = this.mesh(g);
    this.drop.visible = false;
  }

  private mesh(g: InstancedBufferGeometry): Mesh {
    const m = new Mesh(g, this.beauty);
    m.frustumCulled = false;
    this.group.add(m);
    return m;
  }

  get draws(): Draw[] {
    return [
      { mesh: this.drop, variant: 'BEAUTY', material: this.beauty },
      { mesh: this.drop, variant: 'REFLECTION', material: this.mirror },
    ];
  }

  /** Hangs the pieces around a freshly poured sculpture. */
  scatter(data: ForgeOutput): void {
    this.clear();
    const { count } = this;
    const r = mulberry32(606);
    const t = data.shards.table;
    const place = (): Vector3 => {
      // Start on the metal, then step away from it: dense close in, sparse far out.
      const k = Math.floor(r() * data.shards.count) * 4;
      const d = 0.16 + Math.pow(r(), 2.4) * 1.5;
      const a = r() * Math.PI * 2;
      const z = range(r, -0.7, 0.9);
      return new Vector3(t[k]! + Math.cos(a) * d, Math.max(0.35, Math.min(4.5, t[k + 1]! + Math.sin(a) * d * 0.8)), z * (0.35 + d));
    };
    const kinds = 3;
    for (let k = 0; k < kinds; k++) {
      const home: number[] = [];
      const scale: number[] = [];
      const seed: number[] = [];
      for (let i = 0; i < count / kinds; i++) {
        const p = place();
        home.push(p.x, p.y, p.z);
        const s = 0.006 + 0.036 * Math.pow(r(), 3);
        scale.push(s * range(r, 0.35, 0.9), s * range(r, 0.9, 2.3), s * range(r, 0.2, 0.7));
        seed.push(r(), r(), r(), r());
      }
      this.pieces.push(this.mesh(instance(splinter(r), home, scale, seed)));
    }
    const home: number[] = [];
    const scale: number[] = [];
    const seed: number[] = [];
    for (let i = 0; i < count * 0.22; i++) {
      const p = place();
      home.push(p.x, p.y, p.z * 0.7);
      const s = 0.004 + 0.02 * Math.pow(r(), 3);
      scale.push(s, s * range(r, 0.92, 1.12), s);
      seed.push(r(), r(), r(), r());
    }
    this.pieces.push(this.mesh(instance(this.ball, home, scale, seed)));
  }

  private clear(): void {
    for (const m of this.pieces.splice(0)) {
      this.group.remove(m);
      m.geometry.dispose();
    }
  }

  /** null hides it. stretch > 1 elongates. */
  setDrop(p: Vector3 | null, radius = 0.01, stretch = 1): void {
    this.drop.visible = p !== null;
    if (!p) return;
    this.dropHome.setXYZ(0, p.x, p.y, p.z);
    this.dropScale.setXYZ(0, radius / Math.sqrt(stretch), radius * stretch, radius / Math.sqrt(stretch));
    this.dropHome.needsUpdate = this.dropScale.needsUpdate = true;
  }

  setVariant(v: 'BEAUTY' | 'REFLECTION'): void {
    for (const m of [...this.pieces, this.drop]) m.material = v === 'BEAUTY' ? this.beauty : this.mirror;
  }

  dispose(): void {
    this.clear();
    this.drop.geometry.dispose();
    this.beauty.dispose();
    this.mirror.dispose();
  }
}

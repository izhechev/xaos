import { BufferAttribute, BufferGeometry, Group, Mesh } from 'three';
import type { CanvasTexture, Material, RawShaderMaterial, Texture } from 'three';
import type { Draw, Uniforms } from '../core/gpu.ts';
import type { SharedUniforms, Variant } from '../glsl/lit.ts';
import { buildArchitecture } from './architecture.ts';
import { createConcreteMaterial } from './concrete.material.ts';
import { createFloorMaterial } from './floor.material.ts';
import type { Chart } from './layout.ts';
import { under } from './lights.glsl.ts';
import type { Rig } from './lights.glsl.ts';
import { buildMarkings, createDecalMaterial } from './markings.ts';
import { buildProps } from './props.ts';
import { createEmitterMaterial, createPropMaterial } from './props.material.ts';
import type { WorldTextures } from './textures.ts';

interface Part {
  mesh: Mesh;
  /** A missing variant means the part is left out of that pass. */
  materials: Partial<Record<Variant, Material>>;
}

/** What the place is made of. Built once; it does not care how it is lit. */
export interface GarageSet {
  shell: BufferGeometry;
  floor: BufferGeometry;
  props: BufferGeometry;
  emitters: BufferGeometry;
  /** Paint on the concrete around the sculpture, and around the sheet. */
  decals: BufferGeometry;
  nightDecals: BufferGeometry;
  atlas: CanvasTexture;
  floorMap: CanvasTexture;
}

export function buildSet(charts: Chart[], o: { lightmapScale: number; floorMap: number; anisotropy: number }): GarageSet {
  const { shell, floor } = buildArchitecture(charts, o.lightmapScale);
  const { geometry: props, emitters, footprints } = buildProps();
  const marks = buildMarkings(charts, footprints, o.lightmapScale, o.floorMap, o.anisotropy);
  return { shell, floor, props, emitters, decals: marks.geometry, nightDecals: marks.night, atlas: marks.atlas, floorMap: marks.floor };
}

export const disposeSet = (s: GarageSet): void => (Object.values(s) as { dispose(): void }[]).forEach((d) => d.dispose());

/** The same vertices, but only the triangles in front of z. Nobody sees what is behind them. */
export function ahead(g: BufferGeometry, z: number): BufferGeometry {
  const p = g.getAttribute('position');
  const index = g.getIndex()!;
  const keep = new Uint32Array(index.count);
  let n = 0;
  for (let i = 0; i < index.count; i += 3) {
    const a = index.getX(i);
    const b = index.getX(i + 1);
    const c = index.getX(i + 2);
    if (Math.min(p.getZ(a), p.getZ(b), p.getZ(c)) > z) continue;
    keep[n++] = a;
    keep[n++] = b;
    keep[n++] = c;
  }
  const o = new BufferGeometry();
  for (const [name, attribute] of Object.entries(g.attributes)) o.setAttribute(name, attribute);
  o.setIndex(new BufferAttribute(keep.slice(0, n), 1));
  return o;
}

/** The same mesh with a hole in it: triangles go if all their corners are in the box. */
export function without(g: BufferGeometry, min: readonly [number, number, number], max: readonly [number, number, number]): BufferGeometry {
  const p = g.getAttribute('position');
  const index = g.getIndex()!;
  const keep: number[] = [];
  const gone = (i: number): boolean => p.getX(i) > min[0] && p.getX(i) < max[0] && p.getY(i) > min[1] && p.getY(i) < max[1] && p.getZ(i) > min[2] && p.getZ(i) < max[2];
  for (let i = 0; i < index.count; i += 3) {
    const t = [index.getX(i), index.getX(i + 1), index.getX(i + 2)];
    if (!t.every(gone)) keep.push(...t);
  }
  g.setIndex(keep);
  return g;
}

export interface GarageOptions {
  rig?: Rig;
  /** Tyre marks, oil and bay lines, if not the ones under the sculpture. */
  floorMap?: Texture;
  /** Uniforms only this floor has. */
  floor?: Uniforms;
}

/** The static scenery with its materials: concrete, wet floor, fittings, markings. */
export class Garage {
  readonly root = new Group();
  private readonly parts: Part[] = [];

  constructor(shared: SharedUniforms, tex: WorldTextures, set: Omit<GarageSet, 'nightDecals'>, o: GarageOptions = {}) {
    const rig = o.rig ?? 'TUBES';
    const lit = (m: RawShaderMaterial): RawShaderMaterial => under(rig, m);
    const map = o.floorMap ?? set.floorMap;
    // Only the chrome looks at the probe.
    const variants = <T>(make: (v: Variant) => T, ...v: Variant[]): Partial<Record<Variant, T>> => Object.fromEntries(v.filter((x) => x !== 'PROBE' || rig === 'TUBES').map((x) => [x, make(x)]));
    this.add(set.shell, variants((v) => lit(createConcreteMaterial(shared, tex, v)), 'BEAUTY', 'REFLECTION', 'PROBE'), 0);
    this.add(set.floor, variants((v) => lit(createFloorMaterial(shared, tex, map, v as 'BEAUTY' | 'PROBE', o.floor)), 'BEAUTY', 'PROBE'), 1);
    this.add(set.props, variants((v) => lit(createPropMaterial(shared, v)), 'BEAUTY', 'REFLECTION', 'PROBE'), 0);
    this.add(set.decals, variants((v) => lit(createDecalMaterial(shared, tex, set.atlas, v)), 'BEAUTY', 'REFLECTION'), 2);
    this.add(set.emitters, variants((v) => lit(createEmitterMaterial(shared, v)), 'BEAUTY', 'REFLECTION'), 0);
    this.setPass('BEAUTY');
  }

  add(geometry: BufferGeometry, materials: Part['materials'], order: number): Mesh {
    const mesh = new Mesh(geometry);
    mesh.frustumCulled = false;
    mesh.renderOrder = order;
    mesh.matrixAutoUpdate = false;
    this.parts.push({ mesh, materials });
    this.root.add(mesh);
    return mesh;
  }

  /** Other tyre marks, other lines. */
  setFloorMap(map: Texture): void {
    for (const p of this.parts) for (const m of Object.values(p.materials) as RawShaderMaterial[]) if (m.uniforms['tFloor']) m.uniforms['tFloor'].value = map;
  }

  setPass(v: Variant): void {
    for (const p of this.parts) {
      const m = p.materials[v];
      p.mesh.visible = m !== undefined;
      if (m) p.mesh.material = m;
    }
  }

  /** Every mesh with every material it is ever drawn with. */
  get draws(): Draw[] {
    return this.parts.flatMap(({ mesh, materials }) => (Object.entries(materials) as [Variant, Material][]).map(([variant, material]) => ({ mesh, variant, material })));
  }

  /** The materials. What the place is made of may still be needed. */
  dispose(): void {
    for (const p of this.parts) Object.values(p.materials).forEach((m) => m.dispose());
  }
}

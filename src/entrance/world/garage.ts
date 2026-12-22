import { Group, Mesh } from 'three';
import type { BufferGeometry, CanvasTexture, Material } from 'three';
import type { Draw } from '../core/gpu.ts';
import type { SharedUniforms } from '../glsl/lit.ts';
import { buildArchitecture } from './architecture.ts';
import { createConcreteMaterial } from './concrete.material.ts';
import type { Variant } from './concrete.material.ts';
import { createFloorMaterial } from './floor.material.ts';
import type { Chart } from './layout.ts';
import { buildMarkings, createDecalMaterial } from './markings.ts';
import { buildProps } from './props.ts';
import { createEmitterMaterial, createPropMaterial } from './props.material.ts';
import type { WorldTextures } from './textures.ts';

interface Part {
  mesh: Mesh;
  /** A missing variant means the part is left out of that pass. */
  materials: Partial<Record<Variant, Material>>;
}

/** The static set: concrete, wet floor, fittings, markings. */
export class Garage {
  readonly root = new Group();
  private readonly parts: Part[] = [];
  private readonly textures: CanvasTexture[] = [];

  constructor(shared: SharedUniforms, tex: WorldTextures, charts: Chart[], o: { lightmapScale: number; floorMap: number; anisotropy: number }) {
    const arch = buildArchitecture(charts, o.lightmapScale);
    const props = buildProps();
    const marks = buildMarkings(charts, props.footprints, o.lightmapScale, o.floorMap, o.anisotropy);
    this.textures.push(marks.atlas, marks.floor);
    const concrete = (v: Variant): Material => createConcreteMaterial(shared, tex, v);
    this.add(arch.shell, { BEAUTY: concrete('BEAUTY'), REFLECTION: concrete('REFLECTION'), PROBE: concrete('PROBE') }, 0);
    this.add(arch.floor, { BEAUTY: createFloorMaterial(shared, tex, marks.floor, 'BEAUTY'), PROBE: createFloorMaterial(shared, tex, marks.floor, 'PROBE') }, 1);
    this.add(props.geometry, { BEAUTY: createPropMaterial(shared, 'BEAUTY'), REFLECTION: createPropMaterial(shared, 'REFLECTION'), PROBE: createPropMaterial(shared, 'PROBE') }, 0);
    this.add(marks.geometry, { BEAUTY: createDecalMaterial(shared, tex, marks.atlas, false), REFLECTION: createDecalMaterial(shared, tex, marks.atlas, true) }, 2);
    this.add(props.emitters, { BEAUTY: createEmitterMaterial(shared, false), REFLECTION: createEmitterMaterial(shared, true) }, 0);
    this.setPass('BEAUTY');
  }

  private add(geometry: BufferGeometry, materials: Part['materials'], order: number): void {
    const mesh = new Mesh(geometry);
    mesh.frustumCulled = false;
    mesh.renderOrder = order;
    mesh.matrixAutoUpdate = false;
    this.parts.push({ mesh, materials });
    this.root.add(mesh);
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

  dispose(): void {
    for (const p of this.parts) {
      p.mesh.geometry.dispose();
      Object.values(p.materials).forEach((m) => m.dispose());
    }
    this.textures.forEach((t) => t.dispose());
  }
}

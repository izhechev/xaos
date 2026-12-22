/** Scratch page for look development: renders single frames from a JSON description. */
import { LinearSRGBColorSpace, PerspectiveCamera, Scene, Vector2, Vector3, WebGLRenderer } from 'three';
import { LightBaker } from '../entrance/bake/lighting.ts';
import { createSharedUniforms } from '../entrance/glsl/lit.ts';
import { forge } from '../entrance/logo/forge.ts';
import { LOCKUP_LINE, LOCKUP_STACK } from '../entrance/logo/lettering.ts';
import { createSculptureUniforms, Sculpture } from '../entrance/logo/sculpture.ts';
import { defaultGrade, Pipeline } from '../entrance/post/pipeline.ts';
import type { Grade } from '../entrance/post/pipeline.ts';
import { Garage } from '../entrance/world/garage.ts';
import { buildCharts } from '../entrance/world/layout.ts';
import { bakeWorldTextures } from '../entrance/world/textures.ts';

const q = new URLSearchParams(location.search);
const W = Number(q.get('w') ?? 960);
const H = Number(q.get('h') ?? 540);
const renderer = new WebGLRenderer({ antialias: false, preserveDrawingBuffer: true });
renderer.outputColorSpace = LinearSRGBColorSpace;
renderer.autoClear = false;
renderer.setPixelRatio(1);
renderer.setSize(W, H);
document.body.append(renderer.domElement);
const px = new Uint8Array(4);
const sync = (): void => {
  renderer.setRenderTarget(null);
  renderer.getContext().readPixels(0, 0, 1, 1, 6408, 5121, px);
};
const time = <T>(n: string, f: () => T): T => {
  const t = performance.now();
  const r = f();
  sync();
  console.log(n, (performance.now() - t).toFixed(0) + 'ms');
  return r;
};

const shared = createSharedUniforms();
const tex = time('textures', () => bakeWorldTextures(renderer, Number(q.get('tex') ?? 1024), 8));
shared.tNoise.value = tex.noise;
const stack = q.has('stack');
const cy = stack ? 2.75 : 2.05;
const data = time('forge', () => forge({ lockup: stack ? LOCKUP_STACK : LOCKUP_LINE, centre: [0, cy], texels: 2048, meshCell: 0.02, shardCell: 0.028, pieces: 420 }));
const lm = Number(q.get('lm') ?? 1);
const charts = buildCharts();
const baker = new LightBaker(renderer, charts, { scale: lm, passes: Number(q.get('passes') ?? 24), volume: [64, 16, 128] }, Sculpture.mask(data));
time('bake', () => {
  while (!baker.step());
});
shared.tVolume.value = baker.volume.texture;
shared.tLightmap.value = baker.lightmap;
const garage = time('garage', () => new Garage(shared, tex, charts, { lightmapScale: lm, floorMap: 2048, anisotropy: 8 }));
console.log('triangles', garage.triangles);
const scene = new Scene();
scene.add(garage.root);
const metal = createSculptureUniforms();
const sculpture = new Sculpture(renderer, shared, metal, data, { probeSize: Number(q.get('probe') ?? 512), selfSteps: 6, haze: true, subsamples: 4 });
time('probe', () => {
  garage.setPass('PROBE');
  garage.root.updateMatrixWorld(true);
  sculpture.captureProbe(renderer, scene, shared, new Vector3(0, cy, 0.5));
  garage.setPass('BEAUTY');
});
garage.root.add(sculpture.mesh);
const camera = new PerspectiveCamera(37, W / H, 0.1, 120);
const pipeline = new Pipeline(renderer, shared, metal, tex.noise, { msaa: 4, reflectionScale: 0.5, fogScale: 0.33, fogSteps: 28, rushTaps: 10 });
pipeline.setSize(W, H);
const parts = {
  setPass(v: 'BEAUTY' | 'REFLECTION'): void {
    garage.setPass(v);
    sculpture.setVariant(v);
  },
};

interface View {
  eye: number[];
  at: number[];
  fov?: number;
  g: number[][];
  fog?: number;
  t?: number;
  unrest?: number;
  sweep?: number[];
  grade?: Partial<Grade>;
  hide?: boolean;
}
Object.assign(window, {
  shot(v: View): number {
    camera.fov = v.fov ?? 37;
    camera.updateProjectionMatrix();
    camera.position.fromArray(v.eye);
    camera.lookAt(new Vector3().fromArray(v.at));
    v.g.forEach((c, i) => shared.uGroup.value[i]!.fromArray(c));
    shared.uFog.value = v.fog ?? 0.03;
    shared.uTime.value = v.t ?? 0;
    metal['uFlowTime']!.value = v.t ?? 0;
    metal['uUnrest']!.value = v.unrest ?? 0;
    sculpture.mesh.visible = !v.hide;
    shared.uSweep.value = v.sweep ? v.sweep[3]! : 0;
    if (v.sweep) shared.uSweepPos.value.set(v.sweep[0]!, v.sweep[1]!, v.sweep[2]!);
    const t = performance.now();
    pipeline.render(scene, camera, parts, garage.root, { ...defaultGrade(), ...v.grade }, new Vector2(0.5, 0.5));
    sync();
    return performance.now() - t;
  },
  ready: true,
});
console.log('ready');

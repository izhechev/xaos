import { NearestFilter } from 'three';
import type { Texture, WebGLRenderer, WebGLRenderTarget } from 'three';
import { COMMON, NOISE, PRECISION } from '../glsl/common.ts';
import { FullscreenPass, makeTarget } from '../core/gpu.ts';

/** Physical size in metres of one repeat of each tile. */
export const TILE = { concrete: 2.4, board: 1.32, crack: 6.5 } as const;

const HEAD = `${PRECISION}${COMMON}${NOISE}
in vec2 vUv;
out vec4 o;
`;

/** General purpose tiling noise: r fbm, g finer fbm, b cellular, a white. */
const NOISE_FRAG = /* glsl */ `${HEAD}
void main() {
  float a = pfbm(vUv * 6.0, vec2(6.0), 1.0, 6);
  float b = pfbm(vUv * 18.0, vec2(18.0), 2.0, 5);
  vec3 w = worley(vUv * 14.0, vec2(14.0), 3.0);
  o = vec4(a * 0.9 + 0.5, b * 0.9 + 0.5, w.y - w.x, hash21(gl_FragCoord.xy));
}`;

/* Height fields are in metres. r height, g albedo multiplier, b roughness, a cavity. */
const CONCRETE_HEIGHT = /* glsl */ `${HEAD}
void main() {
  vec2 p = vUv;
  float n1 = pfbm(p * 3.0, vec2(3.0), 1.0, 5);
  float n2 = pfbm(p * 22.0, vec2(22.0), 2.0, 4);
  float n3 = pfbm(p * 130.0, vec2(130.0), 3.0, 3);
  float h = n1 * 0.010 + n2 * 0.0024 + n3 * 0.0007;
  /* Blow holes left by trapped air. */
  vec2 q = p + vec2(pnoise(p * 60.0, vec2(60.0), 9.0), pnoise(p * 60.0, vec2(60.0), 10.0)) * 0.004;
  vec3 w = worley(q * 30.0, vec2(30.0), 4.0);
  float r = 0.06 + 0.26 * pow(fract(w.z * 7.31), 5.0);
  float pit = step(0.55, fract(w.z * 13.7)) * smoothstep(r, r * 0.45, w.x);
  vec3 w2 = worley(p * 120.0, vec2(120.0), 5.0);
  float pore = step(0.6, w2.z) * smoothstep(0.26, 0.08, w2.x);
  h -= pit * 0.0045 + pore * 0.0011;
  /* Scoured patches where the skin is gone and the aggregate shows. */
  float scour = smoothstep(0.12, 0.3, pfbm(p * 5.0, vec2(5.0), 21.0, 4));
  vec3 st = worley(p * 74.0, vec2(74.0), 6.0);
  float stone = smoothstep(0.55, 0.15, st.x);
  h += scour * (stone * 0.0028 - 0.003);
  float alb = 1.0 + 0.55 * n1 + 0.4 * n2 + 0.25 * n3 - 0.5 * pit - 0.3 * pore;
  alb *= mix(1.0, 0.72 + 0.5 * stone * (0.5 + st.z), scour);
  float cav = max(pit, pore * 0.6);
  o = vec4(h, alb, 0.80 + 0.25 * n2 + 0.08 * scour, cav);
}`;

const BOARD_HEIGHT = /* glsl */ `${HEAD}
/* Board-marked concrete: the negative of rough planks. */
void main() {
  const float N = 12.0;
  vec2 p = vUv;
  float wob = pnoise(vec2(p.x * 3.0, p.y * 2.0), vec2(3.0, 2.0), 7.0) * 0.012;
  float x = (p.x + wob * 0.12) * N;
  float id = mod(floor(x), N), fx = fract(x);
  vec3 r = hash33(vec3(id, 5.0, 1.0));
  /* Butt joints at a random height on each plank. */
  float jy = abs(fract(p.y - r.y + 0.5) - 0.5);
  float side = step(fract(p.y - r.y), 0.5);
  vec3 r2 = hash33(vec3(id, side, 2.0));
  float grain = pfbm(vec2(p.x * 180.0, p.y * 7.0 + r2.x * 7.0), vec2(180.0, 7.0), 11.0 + id, 4);
  float knot = 0.0;
  vec2 kc = vec2(0.3 + 0.4 * r2.y, r2.z);
  vec2 kd = vec2((fx - kc.x) * 0.11, (fract(p.y - kc.y + 0.5) - 0.5) * 1.32);
  float kr = length(kd * vec2(1.0, 0.55));
  knot = step(0.35, r.z) * smoothstep(0.022, 0.0, kr);
  float rings = sin(kr * 900.0) * smoothstep(0.05, 0.006, kr) * step(0.35, r.z);
  float edge = min(fx, 1.0 - fx) * 0.11;
  float seam = smoothstep(0.0045, 0.0008, edge);
  float fin = seam * (0.5 + 0.9 * pnoise(vec2(id * 3.0, p.y * 40.0), vec2(36.0, 40.0), 13.0));
  float h = (r2.x - 0.5) * 0.0055 + (fx - 0.5) * (r.x - 0.5) * 0.006;
  h += grain * 0.0021 + rings * 0.0006 + knot * 0.0012;
  h += fin * 0.0045 - seam * 0.001;
  h -= smoothstep(0.004, 0.0, jy * 1.32) * 0.003;
  /* Honeycombing: badly compacted spots. */
  float hc = smoothstep(0.2, 0.4, pfbm(p * vec2(4.0, 4.0), vec2(4.0), 31.0, 4));
  vec3 st = worley(p * 60.0, vec2(60.0), 6.0);
  h -= hc * (0.007 - 0.008 * smoothstep(0.6, 0.1, st.x));
  vec3 w = worley(p * 26.0, vec2(26.0), 4.0);
  float pit = step(0.7, fract(w.z * 13.7)) * smoothstep(0.2, 0.08, w.x);
  h -= pit * 0.004;
  float n1 = pfbm(p * 3.0, vec2(3.0), 1.0, 4);
  float alb = 0.96 + (r2.y - 0.5) * 0.26 + 0.35 * n1 + 0.45 * grain - 0.4 * pit - 0.3 * hc * smoothstep(0.2, 0.7, st.x) - 0.12 * seam;
  o = vec4(h, alb, 0.76 + 0.18 * grain, max(pit, hc * 0.6));
}`;

const CRACK_HEIGHT = /* glsl */ `${HEAD}
/* Distance to the nearest Voronoi border of a warped domain. */
float border(vec2 p, vec2 per, float seed) {
  vec2 i = floor(p), f = p - i, mr = vec2(0.0), mg = vec2(0.0);
  float md = 9.0;
  for (int y = -1; y <= 1; y++) for (int x = -1; x <= 1; x++) {
    vec2 g = vec2(x, y);
    vec2 r = g + hash33(vec3(mod(i + g, per), seed)).xy - f;
    float d = dot(r, r);
    if (d < md) { md = d; mr = r; mg = g; }
  }
  md = 9.0;
  for (int y = -2; y <= 2; y++) for (int x = -2; x <= 2; x++) {
    vec2 g = mg + vec2(x, y);
    vec2 r = g + hash33(vec3(mod(i + g, per), seed)).xy - f;
    if (dot(mr - r, mr - r) > 1e-5) md = min(md, dot(0.5 * (mr + r), normalize(r - mr)));
  }
  return md;
}
void main() {
  vec2 p = vUv;
  vec2 w = vec2(pfbm(p * 6.0, vec2(6.0), 1.0, 5), pfbm(p * 6.0, vec2(6.0), 2.0, 5));
  vec2 w2 = vec2(pfbm(p * 30.0, vec2(30.0), 3.0, 3), pfbm(p * 30.0, vec2(30.0), 4.0, 3));
  float big = border(p * 3.0 + w * 0.9 + w2 * 0.08, vec2(3.0), 5.0) / 3.0;
  float fine = border(p * 11.0 + w * 1.6 + w2 * 0.3, vec2(11.0), 6.0) / 11.0;
  float live = smoothstep(-0.02, 0.16, pfbm(p * 2.0, vec2(2.0), 7.0, 3));
  float near = smoothstep(0.09, 0.0, big) * live;
  float wide = (0.0006 + 0.0021 * live * (0.6 + pnoise(p * 14.0, vec2(14.0), 8.0)));
  float c = smoothstep(wide, wide * 0.25, big) * step(0.05, live);
  float f = smoothstep(0.0009, 0.0002, fine) * near * smoothstep(0.0, 0.12, pfbm(p * 5.0, vec2(5.0), 9.0, 2) + 0.05);
  float halo = smoothstep(0.035, 0.0, big + w2.x * 0.02) * live;
  float chip = smoothstep(0.012, 0.0, big + (w2.y - 0.12) * 0.05) * live * smoothstep(0.1, 0.25, pfbm(p * 9.0, vec2(9.0), 10.0, 3));
  o = vec4(-(max(c, f * 0.6)) * 0.007 - chip * 0.006, max(c, f * 0.7), halo, chip);
}`;

/** Packs height into a tangent-space normal, keeping the other channels. */
const NORMAL_PACK = /* glsl */ `
${PRECISION}
in vec2 vUv;
out vec4 o;
uniform sampler2D tH;
uniform vec2 uMetres;
uniform float uCrack;
void main() {
  vec2 px = 1.0 / vec2(textureSize(tH, 0));
  float l = texture(tH, vUv - vec2(px.x, 0)).r, r = texture(tH, vUv + vec2(px.x, 0)).r;
  float d = texture(tH, vUv - vec2(0, px.y)).r, u = texture(tH, vUv + vec2(0, px.y)).r;
  vec4 c = texture(tH, vUv);
  vec2 g = vec2(r - l, u - d) / (2.0 * px * uMetres);
  vec3 n = normalize(vec3(-g, 1.0));
  o = uCrack > 0.5 ? vec4(n.xy * 0.5 + 0.5, c.g, c.b) : vec4(n.xy * 0.5 + 0.5, c.g * 0.5, clamp(c.b, 0.0, 1.0) * (1.0 - 0.5 * c.a));
}`;

export interface WorldTextures {
  noise: Texture;
  /** rg normal, b albedo / 2, a roughness */
  concrete: Texture;
  board: Texture;
  /** rg normal, b crack, a damp halo */
  crack: Texture;
  dispose(): void;
}

export function bakeWorldTextures(renderer: WebGLRenderer, size: number, anisotropy: number): WorldTextures {
  const targets: WebGLRenderTarget[] = [];
  const single = (frag: string, n: number): WebGLRenderTarget => {
    const t = makeTarget(n, n, { float: false, mips: true, repeat: true, anisotropy });
    const pass = new FullscreenPass(frag, {});
    pass.render(renderer, t);
    pass.dispose();
    targets.push(t);
    return t;
  };
  const pack = new FullscreenPass(NORMAL_PACK, { tH: { value: null }, uMetres: { value: [1, 1] }, uCrack: { value: 0 } });
  const surface = (frag: string, n: number, metres: [number, number], crack = false): WebGLRenderTarget => {
    const h = makeTarget(n, n, { repeat: true });
    h.texture.minFilter = h.texture.magFilter = NearestFilter;
    const pass = new FullscreenPass(frag, {});
    pass.render(renderer, h);
    pass.dispose();
    const t = makeTarget(n, n, { float: false, mips: true, repeat: true, anisotropy });
    pack.u['tH']!.value = h.texture;
    pack.u['uMetres']!.value = metres;
    pack.u['uCrack']!.value = crack ? 1 : 0;
    pack.render(renderer, t);
    h.dispose();
    targets.push(t);
    return t;
  };
  const noise = single(NOISE_FRAG, 512);
  const concrete = surface(CONCRETE_HEIGHT, size, [TILE.concrete, TILE.concrete]);
  const board = surface(BOARD_HEIGHT, size, [TILE.board, TILE.board]);
  const crack = surface(CRACK_HEIGHT, size, [TILE.crack, TILE.crack], true);
  pack.dispose();
  renderer.setRenderTarget(null);
  return {
    noise: noise.texture,
    concrete: concrete.texture,
    board: board.texture,
    crack: crack.texture,
    dispose: () => targets.forEach((t) => t.dispose()),
  };
}

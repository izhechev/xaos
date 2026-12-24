import { BufferAttribute, BufferGeometry, DoubleSide, Quaternion, Vector3 } from 'three';
import type { RawShaderMaterial } from 'three';
import { rawMaterial } from '../garage/core/gpu.ts';
import type { Uniforms } from '../garage/core/gpu.ts';
import { lerp, mulberry32, range } from '../garage/core/random.ts';
import type { Rng } from '../garage/core/random.ts';
import { LIT_FRAG, LIT_VERT, passUniform } from '../garage/glsl/lit.ts';
import type { SharedUniforms } from '../garage/glsl/lit.ts';
import { LIQUID_GLSL } from '../garage/logo/chrome.material.ts';
import type { ShardData } from '../garage/logo/forge.ts';
import { setLine } from '../garage/ui/glyphs.ts';
import { G, SCREEN } from '../garage/world/layout.ts';
import { lightUniforms, under } from '../garage/world/lights.glsl.ts';
import type { Footprint } from '../garage/world/props.ts';
import type { PaintedName, Shot } from './shot.ts';

/**
 * What is left of the word. The fragments that flew apart at the door lie where they
 * came to rest: the same pieces, with the same relief, each on the side it is most
 * stable on. The liquid on them has not stopped moving.
 */
const VERT = /* glsl */ `
${LIT_VERT}
in vec3 position;
in vec3 aLocal;          /* where this point was on the lettering */
in vec3 aFace;           /* xy: normal of a cut face, z: +1 front, -1 back, 0 cut */
in vec4 aTurn;           /* quaternion from there to here */
out vec3 vW;
out vec3 vL;
out vec3 vFace;
flat out vec4 vTurn;
void main() {
  vec4 w = modelMatrix * vec4(position, 1.0);
  vW = vec3(w.x, w.y * uMirrorY, w.z);
  vL = aLocal; vFace = aFace; vTurn = aTurn;
  gl_Position = projectionMatrix * viewMatrix * w;
}`;

/** What polished metal sees in a dark garage with one bright sheet in it. */
const SEEN_GLSL = /* glsl */ `
uniform vec4 uBulbP[4];
uniform vec4 uBulbN[4];
/* The picture, mirrored in something whose reflections are spread by so many radians. */
vec3 filmSeen(vec3 p, vec3 r, float spread) {
  float t = (SCREEN_C.z - p.z) / (abs(r.z) < 0.002 ? 0.002 : r.z);
  if (t <= 0.0) return vec3(0.0);
  vec2 q = ((p + r * t).xy - SCREEN_C.xy) / SCREEN_H;
  vec2 e = 0.012 + t * spread / SCREEN_H;
  vec2 w = smoothstep(1.0 + e, 1.0 - e, abs(q));
  float lod = clamp(log2(max(t * spread * 40.0, 1.0)), 0.0, 7.0);
  return textureLod(tPicture, clamp(q * 0.5 + 0.5, 0.0, 1.0), lod).rgb * w.x * w.y * uThrow * (p.z < SCREEN_C.z ? THROUGH : 1.0);
}
vec3 seen(vec3 p, vec3 r, float spread) {
  vec3 c = filmSeen(p, r, spread);
  /* Downwards: the wet floor, which shows the sheet a second time. */
  if (r.y < 0.0) {
    float t = p.y / -r.y;
    vec3 h = p + r * t, m = vec3(r.x, -r.y, r.z);
    c = filmSeen(h, m, spread + 0.10) * (0.06 + 0.75 * pow(1.0 - m.y, 5.0)) + mixGroups(volumeAt(h + m * 0.4)) * 0.10;
  } else c += mixGroups(volumeAt(p + r * 1.6)) * 0.42;
  for (int i = 0; i < 4; i++) {
    vec3 l = uBulbP[i].xyz - p;
    float t = dot(l, r), w = 0.07 + max(t, 0.0) * spread;
    if (t > 0.0) c += uGroup[2] * uBulbN[i].w * 2.2 * exp(-dot(l - r * t, l - r * t) / (w * w)) * sq(0.07 / w);
  }
  /* The torch, straight back into the eye. */
  float by = torchAt(p);
  if (by > 0.0) {
    vec3 l = uTorchP - p;
    float t = dot(l, r), w = 0.10 + max(t, 0.0) * (spread + 0.05);
    if (t > 0.0) c += TORCH_C * by * dot(l, l) * 0.9 * exp(-dot(l - r * t, l - r * t) / (w * w)) * sq(0.10 / w);
    c += TORCH_C * by * 0.02;
  }
  return c;
}
`;

const FRAG = /* glsl */ `
${LIT_FRAG}
${SEEN_GLSL}
${LIQUID_GLSL}
in vec3 vW;
in vec3 vL;
in vec3 vFace;
flat in vec4 vTurn;
uniform sampler2D tForm;
uniform sampler2D tFlow;
uniform vec4 uSculptureBox;
const vec3 CHROME = vec3(0.80, 0.815, 0.825);
vec3 turned(vec4 q, vec3 v) { return v + 2.0 * cross(q.xyz, cross(q.xyz, v) + q.w * v); }
void main() {
  float side = vFace.z > 0.5 ? 1.0 : vFace.z < -0.5 ? -1.0 : 0.0, film = 0.0;
  vec2 uv = (vL.xy - uSculptureBox.xy) * uSculptureBox.zw;
  vec3 nl;
  if (side == 0.0) {
    /* Torn: granular, no film on it. */
    vec2 q = vec2(dot(vL.xy, vec2(-vFace.y, vFace.x)), vL.z);
    vec2 b = texture(tNoise, q * 1.7 + vL.xy).xy + texture(tNoise, q * 5.1).yx - 1.0;
    nl = normalize(vec3(vFace.xy, 0.0) + vec3(-vFace.y * b.x, vFace.x * b.x, b.y) * 0.75);
  } else {
    vec4 f = texture(tForm, uv);
    vec2 dir = texture(tFlow, uv).xy * 2.0 - 1.0;
    dir /= max(length(dir), 0.2);
    vec2 g = f.yz + liquid(vL.xy + vec2(0.0, side * 3.1), dir, film) * mix(0.35, 1.0, smoothstep(0.0, 0.075, f.x));
    nl = normalize(vec3(-g, 1.0)) * vec3(1.0, 1.0, side);
  }
  vec3 n = normalize(turned(vTurn, nl)), v = normalize(uEye - vW);
  float nv = dot(n, v);
  if (nv < 0.03) { n = normalize(n + v * (0.03 - nv)); nv = 0.03; }
  vec3 r = reflect(-v, n);
  float rough = side == 0.0 ? 0.32 : mix(0.20, 0.04, film);
  float foot = min(max(length(dFdx(r)), length(dFdy(r))), 0.6);
  vec3 c = seen(vW, r, max(foot * 0.5, rough * rough * 1.3 + 0.004));
  c *= CHROME + (1.0 - CHROME) * pow(1.0 - nv, 5.0);
  /* Grime from the floor creeps up the lowest centimetres. */
  c *= mix(0.35, 1.0, smoothstep(0.0, 0.035, vW.y));
  outColor = vec4(c, 1.0);
  if (REFLECTION) {
    float T;
    vec4 s = fogSteps(vW, T);
    outColor.rgb = c * T + mixGroups(s);
  }
}`;

interface Piece {
  /** Vertex numbers. */
  v: number[];
  centre: Vector3;
  radius: number;
}

function piecesOf(s: ShardData): Piece[] {
  const byKey = new Map<number, Piece>();
  for (let i = 0; i < s.position.length / 3; i++) {
    const key = s.piece[i * 4 + 3]!;
    let p = byKey.get(key);
    if (!p) byKey.set(key, (p = { v: [], centre: new Vector3(s.piece[i * 4]!, s.piece[i * 4 + 1]!, 0), radius: s.piece[i * 4 + 2]! }));
    p.v.push(i);
  }
  return [...byKey.values()];
}

/** The way down that brings the piece closest to the ground: that is how it ends up lying. */
function lie(s: ShardData, p: Piece, r: Rng): Vector3 {
  const height = (d: Vector3): number => {
    let h = 0;
    for (const i of p.v) h = Math.max(h, (s.position[i * 3]! - p.centre.x) * d.x + (s.position[i * 3 + 1]! - p.centre.y) * d.y + s.position[i * 3 + 2]! * d.z);
    return h;
  };
  const any = (): Vector3 => new Vector3(r() - 0.5, r() - 0.5, r() - 0.5).normalize();
  let best = any();
  let low = height(best);
  // Dropped somehow, then it rolls downhill until it cannot.
  for (let step = 0.6; step > 0.02; step *= 0.86) {
    for (let k = 0; k < 4; k++) {
      const d = best.clone().addScaledVector(any(), step).normalize();
      const h = height(d);
      if (h < low) {
        low = h;
        best = d;
      }
    }
  }
  return best;
}

export interface Remains {
  geometry: BufferGeometry;
  footprints: Footprint[];
}

/** Half the width of a name on the floor, with some air. */
const readable = (n: PaintedName, s: Shot): number => {
  const mid = (n.bay[2] + n.bay[3]) / 2;
  const line = setLine(n.text, 58).width * n.ux;
  return (line / 2) * (SCREEN.z + s.rest.distance - mid) * s.rest.tan * s.aspect + 0.12;
};

/** Strews the fragments over the floor of this shot, clear of the names and of the picture. A few got as far as the end wall. */
export function strew(s: ShardData, shot: Shot, count: number, far: number): Remains {
  const r = mulberry32(1983);
  const all = piecesOf(s).filter((p) => p.radius > 0.05 && p.v.length > 30);
  all.sort((a, b) => b.radius - a.radius);
  const eye = SCREEN.z + shot.rest.distance;
  const placed: { x: number; z: number; r: number }[] = [];
  const footprints: Footprint[] = [];
  const pos: number[] = [];
  const local: number[] = [];
  const face: number[] = [];
  const turn: number[] = [];
  const clear = (x: number, z: number, R: number): boolean => {
    // Nothing on the names, and nothing standing between them and whoever reads them.
    for (const n of shot.names) if (Math.abs(x - (n.bay[0] + n.bay[1]) / 2) < readable(n, shot) + R && z > n.bay[2] - R * 0.5) return false;
    // Side by side they are one line, and the line stays clean.
    if (!shot.portrait && z > shot.names[0]!.bay[2] - R * 0.5 && x > shot.names[0]!.bay[0] && x < shot.names[shot.names.length - 1]!.bay[1]) return false;
    for (const c of G.cols) if (Math.abs(x - c) < G.pillar.x + R && Math.abs(z - (G.row0 + G.rowStep)) < G.pillar.z + R) return false;
    return placed.every((q) => Math.hypot(q.x - x, q.z - z) > (q.r + R) * 0.85);
  };
  const wide = shot.portrait ? 2.6 : 5.2;
  const q = new Quaternion();
  const yaw = new Quaternion();
  const up = new Vector3(0, 1, 0);
  const p = new Vector3();
  for (let i = 0; i < count + far; i++) {
    const beyond = i >= count;
    // Mostly from the big end of the pile.
    const piece = beyond ? all[Math.floor(all.length * (0.12 + 0.5 * ((i - count) / far)))] : all[Math.floor(all.length * Math.pow(i / count, 1.25))];
    if (!piece) break;
    let x = 0;
    let z = 0;
    let ok = false;
    for (let k = 0; k < 60 && !ok; k++) {
      if (beyond) {
        x = range(r, -5.4, 5.4);
        z = G.zMin + piece.radius + 0.15 + 2.6 * Math.pow(r(), 1.6);
        ok = placed.every((q) => Math.hypot(q.x - x, q.z - z) > (q.r + piece.radius) * 0.85);
        continue;
      }
      // Thick in the middle of the way, thin towards the pillars. The large ones never right in front of the lens.
      x = (r() + r() + r() - 1.5) * 0.92 * wide;
      z = lerp(SCREEN.z + 0.55, eye - (piece.radius > 0.16 ? 4.4 : 2.6), Math.pow(r(), 1.15));
      ok = clear(x, z, piece.radius);
    }
    if (!ok) continue;
    placed.push({ x, z, r: piece.radius });
    const down = lie(s, piece, r);
    q.setFromUnitVectors(down, up.clone().negate());
    yaw.setFromAxisAngle(up, range(r, 0, Math.PI * 2));
    q.premultiply(yaw);
    let low = 1e9;
    for (const v of piece.v) {
      p.set(s.position[v * 3]! - piece.centre.x, s.position[v * 3 + 1]! - piece.centre.y, s.position[v * 3 + 2]!).applyQuaternion(q);
      low = Math.min(low, p.y);
    }
    for (const v of piece.v) {
      const lx = s.position[v * 3]!;
      const ly = s.position[v * 3 + 1]!;
      const lz = s.position[v * 3 + 2]!;
      p.set(lx - piece.centre.x, ly - piece.centre.y, lz).applyQuaternion(q);
      pos.push(p.x + x, p.y - low - 0.004, p.z + z);
      local.push(lx, ly, lz);
      face.push(s.face[v * 3]!, s.face[v * 3 + 1]!, s.face[v * 3 + 2]!);
      turn.push(q.x, q.y, q.z, q.w);
    }
    if (!beyond) footprints.push([x, z, piece.radius * 1.35, 0.8]);
  }
  const g = new BufferGeometry();
  g.setAttribute('position', new BufferAttribute(Float32Array.from(pos), 3));
  g.setAttribute('aLocal', new BufferAttribute(Float32Array.from(local), 3));
  g.setAttribute('aFace', new BufferAttribute(Float32Array.from(face), 3));
  g.setAttribute('aTurn', new BufferAttribute(Float32Array.from(turn), 4));
  return { geometry: g, footprints };
}

export function createRemainsMaterials(shared: SharedUniforms, metal: Uniforms): { BEAUTY: RawShaderMaterial; REFLECTION: RawShaderMaterial } {
  const { tForm, tFlow, tLiquid, tScratch, uSculptureBox, uFlowTime, uUnrest } = metal as Record<'tForm' | 'tFlow' | 'tLiquid' | 'tScratch' | 'uSculptureBox' | 'uFlowTime' | 'uUnrest', Uniforms[string]>;
  const make = (v: 'BEAUTY' | 'REFLECTION'): RawShaderMaterial =>
    under('SCREEN', rawMaterial({ vertexShader: VERT, fragmentShader: FRAG, side: DoubleSide, uniforms: { ...passUniform(v), ...shared, ...lightUniforms, tForm, tFlow, tLiquid, tScratch, uSculptureBox, uFlowTime, uUnrest } }));
  return { BEAUTY: make('BEAUTY'), REFLECTION: make('REFLECTION') };
}

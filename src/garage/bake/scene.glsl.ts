import { LAYOUT_GLSL } from '../world/layout.ts';

/**
 * Analytic version of the garage for the light baker. Pillars and beams sit on a
 * regular grid, so rays walk row by row instead of testing every box.
 */
export const SCENE_GLSL = /* glsl */ `
${LAYOUT_GLSL}
uniform sampler2D tSculpture;   /* r: 1 inside the lettering */
uniform vec4 uSculptureBox;     /* xy: min corner, zw: 1 / size */
uniform float uHasSculpture;
uniform int uRowsN;             /* = ROWS, but the compiler must not know */

/* uInset: half a texel of the possibly down-scaled atlas, in full-size texels. */
uniform float uInset;
vec2 rectUv(vec4 r, vec2 st) { return (r.xy + uInset + clamp(st, 0.0, 1.0) * (r.zw - 2.0 * uInset)) / ATLAS; }

float boxT(vec3 ro, vec3 inv, vec3 lo, vec3 hi) {
  vec3 a = (lo - ro) * inv, b = (hi - ro) * inv;
  vec3 mn = min(a, b), mx = max(a, b);
  float t0 = max(max(mn.x, mn.y), mn.z), t1 = min(min(mx.x, mx.y), mx.z);
  return (t1 >= t0 && t0 > 1e-4) ? t0 : 1e9;
}

#ifdef SCREENING
/* The sheet instead of the sculpture. Rays that start or end on it do not count. */
bool sculptureBlocks(vec3 ro, vec3 rd, float tmax) {
  float a = ro.z - SCREEN_C.z, b = a + rd.z * tmax;
  if (a * b >= 0.0 || abs(a) < 0.004 || abs(b) < 0.004) return false;
  vec2 q = abs(ro.xy - rd.xy * (a / rd.z) - SCREEN_C.xy);
  return q.x < SHEET_H.x && q.y < SHEET_H.y;
}
#else
bool sculptureBlocks(vec3 ro, vec3 rd, float tmax) {
  if (uHasSculpture < 0.5 || ro.z * (ro.z + rd.z * tmax) >= 0.0) return false;
  vec3 p = ro - rd * (ro.z / rd.z);
  vec2 uv = (p.xy - uSculptureBox.xy) * uSculptureBox.zw;
  if (any(lessThan(uv, vec2(0.0))) || any(greaterThan(uv, vec2(1.0)))) return false;
  return textureLod(tSculpture, uv, 0.0).r > 0.5;
}
#endif

/* what: 0 none, 1 beam, 2 pillar, 3 girder. */
float traceSolids(vec3 ro, vec3 rd, float tmax, out int what, out int idx) {
  vec3 inv = 1.0 / (rd + vec3(equal(rd, vec3(0.0))) * 1e-6);
  float best = tmax;
  what = 0; idx = 0;
  if (rd.y > 0.0 || ro.y > CEIL - GIRDER_DROP) {
    for (int c = 0; c < 4; c++) {
      float t = boxT(ro, inv, vec3(COLS[c] - GIRDER_HALF, CEIL - GIRDER_DROP, Z_MIN - 1.0), vec3(COLS[c] + GIRDER_HALF, CEIL + 0.5, Z_MAX + 1.0));
      if (t < best) { best = t; what = 3; idx = c; }
    }
  }
  int i = clamp(int(floor((ro.z - (ROW0 - 0.5 * ROW_STEP)) / ROW_STEP)), 0, ROWS - 1);
  int s = rd.z >= 0.0 ? 1 : -1;
  for (int k = 0; k < uRowsN; k++) {
    float zc = ROW0 + float(i) * ROW_STEP;
    bool found = false;
    float t = boxT(ro, inv, vec3(-HALF_W - 1.0, CEIL - BEAM_DROP, zc - BEAM_HALF), vec3(HALF_W + 1.0, CEIL + 0.5, zc + BEAM_HALF));
    if (t < best) { best = t; what = 1; idx = i; found = true; }
    for (int c = 0; c < 4; c++) {
      t = boxT(ro, inv, vec3(COLS[c] - PILLAR.x, -0.5, zc - PILLAR.y), vec3(COLS[c] + PILLAR.x, CEIL + 0.5, zc + PILLAR.y));
      if (t < best) { best = t; what = 2; idx = i * 4 + c; found = true; }
    }
    if (found) break;
    float te = (zc + float(s) * 0.5 * ROW_STEP - ro.z) * inv.z;
    if (te > best) break;
    i += s;
    if (i < 0 || i >= ROWS) break;
  }
  return best;
}

bool blocked(vec3 ro, vec3 rd, float tmax) {
  int w, i;
  traceSolids(ro, rd, tmax - 0.002, w, i);
  return w != 0 || sculptureBlocks(ro, rd, tmax);
}

/* Nearest surface: returns its lightmap coordinate and albedo. Albedo < 0 marks open sky or the sculpture. */
float traceSurface(vec3 ro, vec3 rd, out vec2 uv, out float alb) {
  int w, idx;
  vec3 inv = 1.0 / (rd + vec3(equal(rd, vec3(0.0))) * 1e-6);
  vec3 lo = (vec3(-HALF_W, 0.0, Z_MIN) - ro) * inv, hi = (vec3(HALF_W, CEIL, Z_MAX) - ro) * inv;
  vec3 far = max(lo, hi);
  float tShell = min(far.x, min(far.y, far.z));
  float t = traceSolids(ro, rd, tShell, w, idx);
  vec3 p = ro + rd * t;
  if (sculptureBlocks(ro, rd, t)) { uv = vec2(0.0); alb = -1.0; return t; }
  float zs = (p.z - Z_MIN) / Z_LEN, xs = (p.x + HALF_W) / (2.0 * HALF_W), ys = p.y / CEIL;
  if (w == 0) {
    if (far.y <= far.x && far.y <= far.z) {
      if (rd.y < 0.0) { uv = rectUv(vec4(0, 0, 256, 512), vec2(xs, zs)); alb = 0.13; }
      else { uv = rectUv(vec4(256, 0, 256, 512), vec2(xs, zs)); alb = holeSd(p.xz) < 0.0 ? -1.0 : 0.33; }
    } else if (far.x <= far.z) {
      uv = rectUv(vec4(512, rd.x < 0.0 ? 0.0 : 40.0, 512, 40), vec2(zs, ys)); alb = 0.28;
    } else {
      uv = rectUv(vec4(rd.z < 0.0 ? 512.0 : 768.0, 80, 256, 40), vec2(xs, ys)); alb = 0.28;
    }
    return t;
  }
  alb = 0.33;
  if (w == 1) {
    float zc = ROW0 + float(idx) * ROW_STEP, y0 = 120.0 + float(idx) * 18.0;
    if (abs(p.z - zc) < BEAM_HALF - 1e-3) uv = rectUv(vec4(512, y0, 256, 6), vec2(xs, (p.z - zc + BEAM_HALF) / (2.0 * BEAM_HALF)));
    else uv = rectUv(vec4(512, y0 + (p.z > zc ? 6.0 : 12.0), 256, 6), vec2(xs, (p.y - CEIL + BEAM_DROP) / BEAM_DROP));
  } else if (w == 3) {
    float xc = COLS[idx], y0 = 300.0 + float(idx) * 24.0;
    if (abs(p.x - xc) < GIRDER_HALF - 1e-3) uv = rectUv(vec4(512, y0, 512, 8), vec2(zs, (p.x - xc + GIRDER_HALF) / (2.0 * GIRDER_HALF)));
    else uv = rectUv(vec4(512, y0 + (p.x > xc ? 8.0 : 16.0), 512, 8), vec2(zs, (p.y - CEIL + GIRDER_DROP) / GIRDER_DROP));
  } else {
    int r = idx / 4, c = idx % 4;
    vec2 q = p.xz - vec2(COLS[c], ROW0 + float(r) * ROW_STEP);
    vec2 b = vec2(float(idx % 16) * 64.0, 512.0 + float(idx / 16) * 64.0);
    if (abs(q.x) / PILLAR.x > abs(q.y) / PILLAR.y) uv = rectUv(vec4(b.x + (q.x > 0.0 ? 0.0 : 16.0), b.y, 16, 64), vec2((q.y + PILLAR.y) / (2.0 * PILLAR.y), ys));
    else uv = rectUv(vec4(b.x + (q.y > 0.0 ? 32.0 : 48.0), b.y, 16, 64), vec2((q.x + PILLAR.x) / (2.0 * PILLAR.x), ys));
  }
  return t;
}

/* True where a surface point is buried inside another solid. */
bool buried(vec3 p) {
  float r = clamp(floor((p.z - (ROW0 - 0.5 * ROW_STEP)) / ROW_STEP), 0.0, float(ROWS) - 1.0);
  float dz = abs(p.z - (ROW0 + r * ROW_STEP));
  if (dz < BEAM_HALF && p.y > CEIL - BEAM_DROP) return true;
  for (int c = 0; c < 4; c++) {
    float dx = abs(p.x - COLS[c]);
    if (dx < GIRDER_HALF && p.y > CEIL - GIRDER_DROP) return true;
    if (dx < PILLAR.x && dz < PILLAR.y) return true;
  }
  return false;
}
`;

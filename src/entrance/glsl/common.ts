/** Shared GLSL. Plain strings so every shader stays greppable and needs no build plugin. */

export const PRECISION = /* glsl */ `
precision highp float;
precision highp int;
precision highp sampler2D;
precision highp sampler3D;
precision highp samplerCube;
`;

export const COMMON = /* glsl */ `
#define PI 3.14159265359
#define TAU 6.28318530718
float sat(float x) { return clamp(x, 0.0, 1.0); }
vec3 sat3(vec3 x) { return clamp(x, vec3(0.0), vec3(1.0)); }
float sq(float x) { return x * x; }
float luma(vec3 c) { return dot(c, vec3(0.2126, 0.7152, 0.0722)); }
mat2 rot(float a) { float c = cos(a), s = sin(a); return mat2(c, -s, s, c); }

uvec3 pcg3(uvec3 v) {
  v = v * 1664525u + 1013904223u;
  v.x += v.y * v.z; v.y += v.z * v.x; v.z += v.x * v.y;
  v ^= v >> 16u;
  v.x += v.y * v.z; v.y += v.z * v.x; v.z += v.x * v.y;
  return v;
}
vec3 hash33u(uvec3 v) { return vec3(pcg3(v)) * (1.0 / 4294967296.0); }
vec3 hash32(vec2 p) { return hash33u(uvec3(ivec3(p.x, p.y, 7))); }
float hash21(vec2 p) { return hash32(p).x; }
float hash11(float p) { return hash33u(uvec3(ivec3(int(p), 3, 11))).x; }
vec3 hash33(vec3 p) { return hash33u(uvec3(ivec3(p))); }

/* Interleaved gradient noise: a good dither for ray-march jitter. */
float ign(vec2 p) { return fract(52.9829189 * fract(dot(p, vec2(0.06711056, 0.00583715)))); }
`;

/** Tileable procedural noise used while baking textures. */
export const NOISE = /* glsl */ `
vec2 grad2(vec2 c, float seed) {
  float a = TAU * hash33(vec3(c, seed)).x;
  return vec2(cos(a), sin(a));
}
/* Periodic gradient noise, roughly [-0.7, 0.7]. */
float pnoise(vec2 p, vec2 per, float seed) {
  vec2 i = floor(p), f = p - i;
  vec2 u = f * f * f * (f * (f * 6.0 - 15.0) + 10.0);
  vec2 a = mod(i, per), b = mod(i + 1.0, per);
  float n00 = dot(grad2(a, seed), f);
  float n10 = dot(grad2(vec2(b.x, a.y), seed), f - vec2(1, 0));
  float n01 = dot(grad2(vec2(a.x, b.y), seed), f - vec2(0, 1));
  float n11 = dot(grad2(b, seed), f - vec2(1, 1));
  return mix(mix(n00, n10, u.x), mix(n01, n11, u.x), u.y);
}
float pfbm(vec2 p, vec2 per, float seed, int oct) {
  float s = 0.0, a = 0.5;
  for (int i = 0; i < oct; i++) {
    s += a * pnoise(p, per, seed + float(i) * 13.0);
    p *= 2.0; per *= 2.0; a *= 0.5;
  }
  return s;
}
/* Periodic Worley: x = F1, y = F2, z = id of nearest cell. */
vec3 worley(vec2 p, vec2 per, float seed) {
  vec2 i = floor(p), f = p - i;
  float d1 = 9.0, d2 = 9.0, id = 0.0;
  for (int y = -1; y <= 1; y++) for (int x = -1; x <= 1; x++) {
    vec2 o = vec2(x, y);
    vec3 h = hash33(vec3(mod(i + o, per), seed));
    vec2 r = o + h.xy - f;
    float d = dot(r, r);
    if (d < d1) { d2 = d1; d1 = d; id = h.z; } else if (d < d2) d2 = d;
  }
  return vec3(sqrt(d1), sqrt(d2), id);
}
`;

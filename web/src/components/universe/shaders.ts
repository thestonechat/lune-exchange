/**
 * GLSL for the world (from the launch film). Every pass writes premultiplied colour over a transparent canvas, so the
 * page's own background shows through: light writes alpha = its brightest channel, the moon's disc is opaque.
 */
const HASH = `
float h13(vec3 p) { p = fract(p * 0.1031); p += dot(p, p.zyx + 31.32); return fract((p.x + p.y) * p.z); }
vec3 h33(vec3 p) { p = fract(p * vec3(0.1031, 0.1030, 0.0973)); p += dot(p, p.yxz + 33.33); return fract((p.xxy + p.yxx) * p.zyx); }`;

/**
 * Every pass: the canvas (device px per CSS px, its CSS height) and the horizon, the hero's foot in CSS px from the
 * canvas's top. The world fades out over the 44 px above it, per pixel, as the still is clipped there.
 */
const FRAME = `
uniform vec3 u_frame;
vec2 cssPos() { return vec2(gl_FragCoord.x, u_frame.y * u_frame.x - gl_FragCoord.y) / u_frame.x; }
float clearAt(float y) { return clamp((u_frame.z - y) / 44.0, 0.0, 1.0); }`;

/** Full-screen triangle pair. */
export const VS_QUAD = `#version 300 es
in vec2 a_p; void main() { gl_Position = vec4(a_p, 0.0, 1.0); }`;

/**
 * Bakes the moon's surface once into an equirectangular texture: rgb the bumped normal (object space), a the albedo.
 * Craters at three scales plus fine noise, maria from low noise: the film's surface, so each frame only samples it.
 */
export const FS_BAKE = `#version 300 es
precision highp float;
uniform vec2 u_size; out vec4 o;
${HASH}
float vnoise(vec3 p) {
  vec3 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
  return mix(mix(mix(h13(i), h13(i + vec3(1,0,0)), f.x), mix(h13(i + vec3(0,1,0)), h13(i + vec3(1,1,0)), f.x), f.y),
             mix(mix(h13(i + vec3(0,0,1)), h13(i + vec3(1,0,1)), f.x), mix(h13(i + vec3(0,1,1)), h13(i + vec3(1,1,1)), f.x), f.y), f.z);
}
float fbm(vec3 p) { float a = 0.5, s = 0.0; for (int i = 0; i < 4; i++) { s += a * vnoise(p); p = p * 2.03 + 1.7; a *= 0.5; } return s; }
float craters(vec3 p, float keep) {
  vec3 i = floor(p), f = fract(p); float h = 0.0;
  for (int z = -1; z <= 1; z++) for (int y = -1; y <= 1; y++) for (int x = -1; x <= 1; x++) {
    vec3 g = vec3(x, y, z); vec3 r = h33(i + g + 17.0);
    if (r.z > keep) continue;
    float rad = 0.22 + 0.3 * fract(r.x * 7.13 + r.y * 3.71);
    float d = length(g + 0.25 + 0.5 * r - f) / rad;
    float bowl = d < 1.0 ? (d * d - 1.0) : 0.0;
    float e = (d - 1.0) / 0.2;
    h += (bowl * 0.55 + exp(-e * e) * 0.32) * rad;
  }
  return h;
}
float height(vec3 n) { return craters(n * 3.4, 0.55) + craters(n * 8.5 + 7.0, 0.6) * 0.42 + craters(n * 21.0 + 3.0, 0.7) * 0.16 + (fbm(n * 30.0) - 0.5) * 0.05; }
void main() {
  vec2 uv = gl_FragCoord.xy / u_size;
  float lon = (uv.x - 0.5) * 6.2831853, lat = (0.5 - uv.y) * 3.1415927;
  vec3 n = vec3(cos(lat) * sin(lon), sin(lat), cos(lat) * cos(lon));
  vec3 e = vec3(cos(lon), 0.0, -sin(lon)), nn = cross(n, e);
  float h = height(n), k = 0.002;
  vec3 grad = (e * (height(normalize(n + e * k)) - h) + nn * (height(normalize(n + nn * k)) - h)) / k;
  float maria = smoothstep(0.46, 0.64, fbm(n * 1.7 + 3.1));
  float alb = mix(0.86, 0.5, maria) + (fbm(n * 9.0) - 0.5) * 0.14 + clamp(h * 1.4, -0.05, 0.12);
  o = vec4(normalize(n - 0.055 * grad) * 0.5 + 0.5, clamp(alb, 0.0, 1.0));
}`;

/** Each frame, over the whole canvas: the moon (sampled surface, moonlight, cool rim) and its halo, which ends inside the box. */
export const FS_SKY = `#version 300 es
precision highp float;
uniform float u_spin;
uniform vec3 u_P, u_R, u_U, u_Fw, u_L, u_cam, u_moon; // u_cam: cx, cy, F; u_moon: r px, expo, unit
uniform sampler2D u_surface;
out vec4 o;
const vec3 MOONLIGHT = vec3(0.898, 0.925, 0.965), ACCENT = vec3(0.541, 0.682, 0.878), NIGHT = vec3(0.067, 0.11, 0.184);
${FRAME}
vec3 spin(vec3 v, float a) { float c = cos(a), s = sin(a); return vec3(c * v.x + s * v.z, v.y, -s * v.x + c * v.z); }
vec4 surface(vec3 n) {
  vec2 uv = vec2(atan(n.x, n.z) / 6.2831853 + 0.5, 0.5 - asin(clamp(n.y, -1.0, 1.0)) / 3.1415927);
  // The seam at u = 0|1: take the derivatives of the wrapped coordinate there, or the seam samples the smallest mip.
  float uw = fract(uv.x + 0.5) - 0.5;
  vec2 dx = vec2(dFdx(uv.x), dFdx(uv.y)), dy = vec2(dFdy(uv.x), dFdy(uv.y)), dw = vec2(dFdx(uw), dFdy(uw));
  if (abs(dw.x) + abs(dw.y) < abs(dx.x) + abs(dy.x)) { dx.x = dw.x; dy.x = dw.y; }
  return textureGrad(u_surface, uv, dx, dy);
}
void main() {
  vec2 p = cssPos();
  float show = clearAt(p.y), unit = u_moon.z;
  vec3 rd = normalize(u_R * ((p.x - u_cam.x) / u_cam.z) - u_U * ((p.y - u_cam.y) / u_cam.z) + u_Fw);
  float bq = dot(u_P, rd), c2 = dot(u_P, u_P);
  float miss = sqrt(max(0.0, c2 - bq * bq)), pxu = u_cam.z / sqrt(max(1e-3, c2 - 1.0));
  vec2 ls = normalize(vec2(dot(u_L, u_R), dot(u_L, u_U)) + 1e-5);
  vec2 sd = normalize((p - u_cam.xy) * vec2(1.0, -1.0) + 1e-3);
  float litSide = clamp(dot(sd, ls) * 0.5 + 0.5, 0.0, 1.0), expo = u_moon.y, cov = 0.0;
  if (bq < 0.0) cov = clamp((1.0 - miss) * pxu * u_frame.x + 0.5, 0.0, 1.0);
  vec3 N = normalize(u_P + rd * (-bq - sqrt(max(0.0, bq * bq - c2 + 1.0)))), V = -rd;
  vec4 s = surface(spin(N, -u_spin));
  vec3 Nb = spin(s.xyz * 2.0 - 1.0, u_spin);
  float mu0 = dot(Nb, u_L), mu = max(dot(N, V), 0.05);
  float diff = mix(max(mu0, 0.0), mu0 > 0.0 ? 1.1 * mu0 / (mu0 + mu) : 0.0, 0.45) * smoothstep(-0.04, 0.12, dot(N, u_L));
  float fres = pow(clamp(1.0 - dot(N, V), 0.0, 1.0), 3.0);
  vec3 col = MOONLIGHT * s.a * diff * expo * 1.18 + NIGHT * (0.55 + 0.45 * s.a)
    + ACCENT * fres * (0.25 + 0.75 * (1.0 - litSide)) * (0.35 + 0.65 * clamp(-dot(u_L, V) * 0.5 + 0.5, 0.0, 1.0)) * 0.8
    + MOONLIGHT * fres * max(dot(N, u_L), 0.0) * 0.5 * expo;
  // The halo, in px past the limb; gone one radius out, so it ends inside the box (the moon's centre is 2r from its sides).
  float epx = bq > 0.0 ? 1e4 : max(0.0, miss - 1.0) * pxu;
  float lit = litSide * clamp(dot(u_L, -u_Fw) * 0.5 + 0.5, 0.0, 1.0);
  vec3 sky = mix(ACCENT, MOONLIGHT, lit) * show * (1.0 - smoothstep(0.5, 1.0, epx / u_moon.x))
    * (exp(-epx / (u_moon.x * 0.035 + 2.0 * unit)) * (0.16 + 0.5 * litSide * expo)
    + exp(-epx / (u_moon.x * 0.32 + 10.0 * unit)) * (0.04 + 0.11 * litSide * expo));
  cov *= show;
  // Premultiplied: no channel may exceed alpha, or the compositor fringes it. No dither: the still must compress.
  sky = clamp(sky, 0.0, 1.0);
  float a = max(sky.r, max(sky.g, sky.b));
  o = vec4(mix(sky, min(col, 1.0), cov), mix(a, 1.0, cov));
}`;

/** Orbit lines: strips with a crisp core and a soft glow across them (a_pos CSS px). */
export const VS_RIB = `#version 300 es
uniform vec2 u_view;
in vec2 a_pos; in float a_side; in float a_w; in float a_core; in vec4 a_col;
out float v_d; out float v_core; out float v_w; out vec4 v_col;
void main() {
  v_d = a_side * a_w; v_w = a_w; v_core = a_core; v_col = a_col;
  gl_Position = vec4(a_pos.x / u_view.x * 2.0 - 1.0, 1.0 - a_pos.y / u_view.y * 2.0, 0.0, 1.0);
}`;

export const FS_RIB = `#version 300 es
precision highp float;
in float v_d; in float v_core; in float v_w; in vec4 v_col; out vec4 o;
${FRAME}
void main() {
  float d = abs(v_d), g = d / (v_w * 0.42);
  vec3 c = min(v_col.rgb * v_col.a * (1.0 - smoothstep(v_core - 0.5, v_core + 0.5, d) + exp(-g * g) * 0.3), 1.0);
  o = vec4(c, max(c.r, max(c.g, c.b))) * clearAt(cssPos().y);
}`;

/** Sprites: a soft glow (a_tile < 0) or a chain logo from the atlas, round, with a faint rim. */
export const VS_SPRITE = `#version 300 es
uniform vec2 u_view;
in vec2 a_pos; in vec2 a_uv; in vec4 a_col; in float a_k; in float a_tile;
out vec2 v_uv; out vec4 v_col; out float v_k; flat out float v_tile;
void main() {
  v_uv = a_uv; v_col = a_col; v_k = a_k; v_tile = a_tile;
  gl_Position = vec4(a_pos.x / u_view.x * 2.0 - 1.0, 1.0 - a_pos.y / u_view.y * 2.0, 0.0, 1.0);
}`;

export const FS_SPRITE = `#version 300 es
precision highp float;
uniform sampler2D u_atlas;
in vec2 v_uv; in vec4 v_col; in float v_k; flat in float v_tile; out vec4 o;
${FRAME}
void main() {
  float r2 = dot(v_uv, v_uv), clear = clearAt(cssPos().y);
  if (v_tile < 0.0) {
    vec3 c = min(v_col.rgb * v_col.a * (exp(-r2 * v_k) + 0.25 * exp(-r2 * v_k * 12.0)) * (1.0 - smoothstep(0.7, 1.0, r2)), 1.0);
    o = vec4(c, max(c.r, max(c.g, c.b))) * clear;
    return;
  }
  float r = sqrt(r2), aa = fwidth(r);
  float disc = 1.0 - smoothstep(1.0 - aa * 1.5, 1.0, r);
  vec2 tile = vec2(mod(v_tile, 4.0), floor(v_tile / 4.0));
  vec3 c = texture(u_atlas, (tile + v_uv * 0.46 + 0.5) / 4.0).rgb * v_col.rgb;
  c = mix(c, vec3(0.898, 0.925, 0.965), smoothstep(1.0 - aa * 3.5, 1.0 - aa, r) * 0.3);
  float a = disc * v_col.a * clear;
  o = vec4(c * a, a);
}`;

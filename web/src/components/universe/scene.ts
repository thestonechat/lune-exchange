/**
 * The Lune world (from the launch film, slowed down for the page) as pure functions: the camera, where world points
 * land on screen, the orbits and the chain planets riding them. World units: the moon is a unit sphere at the origin.
 * Screen units are CSS px of the canvas.
 */
export type Vec3 = [number, number, number];

const D = Math.PI / 180;
const dot = (a: Vec3, b: Vec3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a: Vec3, b: Vec3): Vec3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const scale = (a: Vec3, s: number): Vec3 => [a[0] * s, a[1] * s, a[2] * s];
const add = (a: Vec3, b: Vec3): Vec3 => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
const norm = (a: Vec3) => scale(a, 1 / Math.hypot(a[0], a[1], a[2]));

/** The world's box in the page (universe.astro: the still's box, and the canvas's) and how its moon is lit. */
export type Anchor = {
  /** The box's top in the document and left on screen (CSS px). The moon's centre is 2r in from its top and left. */
  top: number;
  left: number;
  r: number;
  /** How the box's size compares with the still's (`--still`): the world's pixel sizes scale with it, as the still does. */
  unit: number;
  /** The CSS turn of its lit side (`--sun`, the sun on +x turned clockwise), and its phase (0 full, 180 new). */
  sun: number;
  phase: number;
  /** How fast it follows the page (1: with it; less: it lags, recedes and dims as the page scrolls on). */
  parallax: number;
  /** The hero's foot in the document: the world fades out over the 44 px above it, and is clipped there. */
  horizon: number;
};

export type View = {
  cx: number;
  cy: number;
  r: number;
  F: number;
  unit: number;
  az: number;
  el: number;
  roll: number;
  phase: number;
  theta: number;
  expo: number;
};

/** How far the moon has fallen behind the page at scroll `s`: the canvas slides this far down its box. */
export const lag = (a: Anchor, s: number) => s * (1 - a.parallax);

/**
 * The view at scroll `s` and world time `t` (s) in a viewport `vh` tall, in the canvas's CSS px. At s = 0 and t = 0
 * it is the still's. The focal length goes with the moon's size, so the whole picture scales with its box.
 */
export function viewAt(a: Anchor, s: number, t: number, vh: number): View {
  const away = Math.min(1, Math.max(0, s / vh)) * (1 - a.parallax);
  return {
    cx: 2 * a.r,
    cy: 2 * a.r,
    r: a.r * (1 - 0.5 * away),
    F: 7 * a.r,
    unit: a.unit,
    az: 18 + 5 * Math.sin((t / 140) * Math.PI * 2),
    el: 17.5 + 14 * away,
    roll: -22,
    phase: a.phase,
    theta: -a.sun,
    expo: 0.85 * (1 - 0.8 * away),
  };
}

export type Camera = { P: Vec3; R: Vec3; U: Vec3; Fw: Vec3; L: Vec3; cx: number; cy: number; F: number; r: number; unit: number; expo: number };

/** The camera looking at the moon so it shows at (cx, cy) with radius r; the light `phase` from the view, on the `theta` side. */
export function camera(v: View): Camera {
  const dist = Math.sqrt(1 + (v.F / v.r) ** 2);
  const az = v.az * D;
  const el = v.el * D;
  const P: Vec3 = [dist * Math.cos(el) * Math.sin(az), dist * Math.sin(el), dist * Math.cos(el) * Math.cos(az)];
  const Fw = norm(scale(P, -1));
  const R0 = norm(cross(Fw, [0, 1, 0]));
  const U0 = cross(R0, Fw);
  const c = Math.cos(v.roll * D);
  const s = Math.sin(v.roll * D);
  const R = add(scale(R0, c), scale(U0, s));
  const U = add(scale(U0, c), scale(R0, -s));
  const ph = v.phase * D;
  const th = v.theta * D;
  const side = add(scale(R, Math.cos(th)), scale(U, Math.sin(th)));
  const L = norm(add(scale(Fw, -Math.cos(ph)), scale(side, Math.sin(ph))));
  return { P, R, U, Fw, L, cx: v.cx, cy: v.cy, F: v.F, r: v.r, unit: v.unit, expo: v.expo };
}

export type Projected = { x: number; y: number; z: number; vis: number; scale: number };

/** A world point on screen; `vis` is 0 where the moon hides it. Writes into `out` (called hundreds of times a frame). */
export function project(c: Camera, X: Vec3, out: Projected): Projected {
  const dx = X[0] - c.P[0];
  const dy = X[1] - c.P[1];
  const dz = X[2] - c.P[2];
  const z = dx * c.Fw[0] + dy * c.Fw[1] + dz * c.Fw[2];
  out.x = c.cx + (c.F * (dx * c.R[0] + dy * c.R[1] + dz * c.R[2])) / z;
  out.y = c.cy - (c.F * (dx * c.U[0] + dy * c.U[1] + dz * c.U[2])) / z;
  out.z = z;
  out.scale = c.F / z;
  // Hidden where the ray from the camera passes within the moon before reaching the point.
  const len = Math.sqrt(dx * dx + dy * dy + dz * dz);
  const tca = -(c.P[0] * dx + c.P[1] * dy + c.P[2] * dz) / len;
  const miss = Math.sqrt(Math.max(0, dot(c.P, c.P) - tca * tca));
  out.vis = len > tca ? Math.min(1, Math.max(0, (miss - 1) / 0.012)) : 1;
  return out;
}

/** Orbits: radius, inclination and node (deg), the planets' angular speed and the travelling light's (rad/s). */
export type Ring = { R: number; inc: number; node: number; w: number; light: number };
export const RINGS: readonly Ring[] = [
  { R: 1.24, inc: 3, node: 30, w: 0.05, light: 0.11 },
  { R: 1.44, inc: -2.5, node: 80, w: 0.04, light: 0.085 },
  { R: 1.66, inc: 4.5, node: -20, w: 0.032, light: 0.065 },
];

export function orbitPoint({ R, inc, node }: Ring, angle: number): Vec3 {
  const ax: Vec3 = [Math.cos(node * D), 0, Math.sin(node * D)];
  const p: Vec3 = [Math.cos(angle) * R, 0, Math.sin(angle) * R];
  const c = Math.cos(inc * D);
  return add(add(scale(p, c), scale(cross(ax, p), Math.sin(inc * D))), scale(ax, dot(ax, p) * (1 - c)));
}

export type Planet = { chain: string; tile: number; ring: Ring; a0: number };

/**
 * The planets, `tile` their place in the logo atlas (chains.webp, 4 × 4 tiles of 96 px): each chain's logo from
 * icons.llamao.fi/icons/chains/rsz_{slug}.jpg?w=96&h=96, the same files the swap form shows. Never NEAR: its name is
 * also a provider's. Spread evenly on their orbits: 4 on the inner one, 5, then 7.
 */
const ORBITS = [
  ["btc", "eth", "sol", "base"],
  ["arb", "op", "bsc", "pol", "avax"],
  ["tron", "ton", "sui", "xrp", "doge", "cardano", "stellar"],
];
export const PLANETS: readonly Planet[] = RINGS.flatMap((ring, k) => {
  const chains = ORBITS[k] ?? [];
  const before = ORBITS.slice(0, k).flat().length;
  return chains.map((chain, i) => ({ chain, tile: before + i, ring, a0: (i / chains.length) * Math.PI * 2 + k * 0.9 }));
});

export const planetAt = ({ ring, a0 }: Planet, t: number): Vec3 => orbitPoint(ring, a0 + ring.w * t);

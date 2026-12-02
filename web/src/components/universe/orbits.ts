/** The orbits, their travelling lights and the chain planets, projected each frame into the world's vertex batches. */
import type { Batch } from "./gl";
import { type Camera, orbitPoint, PLANETS, type Planet, type Projected, planetAt, project, RINGS, type Vec3 } from "./scene";

type Rgb = readonly [number, number, number];
const MOONLIGHT: Rgb = [0.898, 0.925, 0.965];
const ACCENT: Rgb = [0.541, 0.682, 0.878];
/** The rings' resting brightness: quieter than the film's, so they never fight the form. */
const RING_ALPHA = 0.5;
const SEG = 144;
/** Each ring's points in the world (the rings never move; the camera does). */
const RING_POINTS: readonly Vec3[][] = RINGS.map((ring) => Array.from({ length: SEG + 1 }, (_, i) => orbitPoint(ring, (i / SEG) * Math.PI * 2)));
/** The line being drawn, one row per point: x, y, half width, core half width, light (0..1), alpha. */
const LINE = 6;
const line = new Float32Array((SEG + 1) * LINE);
const normals = new Float32Array((SEG + 1) * 2);
const at: Projected = { x: 0, y: 0, z: 0, vis: 0, scale: 0 };
const get = (a: Float32Array, i: number) => a[i] ?? 0;

/** The light on ring k: one per ring, starting a third of a turn apart. */
const lightAngle = (k: number, t: number) => k * 2.1 + (RINGS[k]?.light ?? 0) * t;
const wrap = (a: number) => ((a % (Math.PI * 2)) + Math.PI * 2) % (Math.PI * 2);

/** Strips along the line's visible runs (points with alpha). */
function ribbon(b: Batch, count: number) {
  let first = 0;
  for (let i = 0; i <= count; i++) {
    if (i < count && get(line, i * LINE + 5) > 0.002) continue;
    strip(b, first, i - 1);
    first = i + 1;
  }
}

function strip(b: Batch, first: number, last: number) {
  if (last <= first || !b.fits((last - first) * 6)) return;
  for (let i = first; i <= last; i++) {
    const p = Math.max(first, i - 1) * LINE;
    const q = Math.min(last, i + 1) * LINE;
    const dx = get(line, q) - get(line, p);
    const dy = get(line, q + 1) - get(line, p + 1);
    const l = Math.sqrt(dx * dx + dy * dy) || 1;
    normals[i * 2] = -dy / l;
    normals[i * 2 + 1] = dx / l;
  }
  for (let i = first; i < last; i++) {
    for (const [k, side] of QUAD) corner(b, i + k, side);
  }
}
const QUAD = [
  [0, -1],
  [0, 1],
  [1, -1],
  [0, 1],
  [1, 1],
  [1, -1],
] as const;

function corner(b: Batch, i: number, side: number) {
  const o = i * LINE;
  const w = get(line, o + 2) * side;
  const u = get(line, o + 4);
  b.vertex(
    get(line, o) + get(normals, i * 2) * w,
    get(line, o + 1) + get(normals, i * 2 + 1) * w,
    side,
    get(line, o + 2),
    get(line, o + 3),
    ACCENT[0] + (MOONLIGHT[0] - ACCENT[0]) * u,
    ACCENT[1] + (MOONLIGHT[1] - ACCENT[1]) * u,
    ACCENT[2] + (MOONLIGHT[2] - ACCENT[2]) * u,
    get(line, o + 5),
  );
}

/** A soft round light (or, with `tile`, a chain logo) centred on (x, y). */
function sprite(b: Batch, x: number, y: number, rad: number, rgb: Rgb, a: number, k: number, tile = -1) {
  if (a <= 0.002 || rad <= 0 || !b.fits(6)) return;
  for (const [u, v] of CORNERS) b.vertex(x + u * rad, y + v * rad, u, v, rgb[0], rgb[1], rgb[2], a, k, tile);
}
const CORNERS = [
  [-1, -1],
  [1, -1],
  [-1, 1],
  [-1, 1],
  [1, -1],
  [1, 1],
] as const;

/** The orbit lines with a light travelling each, hidden behind the moon. Pixel sizes scale with the box (`unit`). */
export function drawRings(lines: Batch, lights: Batch, cam: Camera, t: number) {
  const u = cam.unit;
  RING_POINTS.forEach((points, k) => {
    const head = lightAngle(k, t);
    points.forEach((p, i) => {
      project(cam, p, at);
      const glow = Math.exp(-wrap(head - (i / SEG) * Math.PI * 2) / 0.7);
      const a = at.z < 0.06 ? 0 : RING_ALPHA * at.vis * (0.34 + 1.4 * glow);
      const o = i * LINE;
      line[o] = at.x;
      line[o + 1] = at.y;
      line[o + 2] = (6 + 5 * glow) * u;
      line[o + 3] = (0.7 + 0.8 * glow) * u;
      line[o + 4] = glow;
      line[o + 5] = a;
    });
    ribbon(lines, points.length);
    const ring = RINGS[k];
    if (!ring) return;
    project(cam, orbitPoint(ring, head), at);
    if (at.z > 0.06) sprite(lights, at.x, at.y, 34 * u, MOONLIGHT, 0.42 * at.vis, 7);
  });
}

const order: { planet: Planet; x: number; y: number; z: number; vis: number; scale: number }[] = PLANETS.map((planet) => ({
  planet,
  x: 0,
  y: 0,
  z: 0,
  vis: 0,
  scale: 0,
}));

/** The chain planets, far ones first so near ones pass in front. */
export function drawPlanets(sprites: Batch, cam: Camera, t: number) {
  const dist = Math.hypot(cam.P[0], cam.P[1], cam.P[2]);
  for (const o of order) project(cam, planetAt(o.planet, t), o);
  order.sort((a, b) => b.z - a.z);
  for (const o of order) {
    if (o.z < 0.06) continue;
    const size = Math.min(40 * cam.unit, Math.max(14 * cam.unit, 0.11 * o.scale)) / 2;
    const a = o.vis;
    const shade = Math.min(1, Math.max(0.62, 1 - (o.z - dist) * 0.3));
    sprite(sprites, o.x, o.y, size * 2.4, ACCENT, 0.16 * a, 3);
    sprite(sprites, o.x, o.y, size, [shade, shade, shade], 0.92 * a, 0, o.planet.tile);
  }
}

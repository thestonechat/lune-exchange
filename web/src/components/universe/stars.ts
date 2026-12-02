/**
 * The starfield: three tiled layers of soft stars, far to near (dimmer, smaller and denser first), drawn as SVG at build
 * time and laid as the page's fixed background. The same on every device; the live world only drifts the layers apart
 * as the page scrolls (`STAR_DRIFT`), so taking over from the still changes nothing here.
 */

/** How far each layer moves per px of scroll: the parallax between depths. */
export const STAR_DRIFT = [0.04, 0.1, 0.2] as const;

/** One star per cell at most (`keep` of them), jittered inside it; `n` cells a side make a seamless tile. */
const LAYERS = [
  { cell: 46, n: 12, keep: 0.45, size: 0.6, weight: 0.4 },
  { cell: 84, n: 7, keep: 0.5, size: 0.8, weight: 0.55 },
  { cell: 150, n: 4, keep: 0.45, size: 1.05, weight: 0.75 },
];

/** Three deterministic numbers in [0, 1) for a cell (mulberry32 on the cell's index). */
function rand(seed: number): [number, number, number] {
  let a = seed >>> 0;
  const next = () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  return [next(), next(), next()];
}

const n2 = (v: number) => Math.round(v * 100) / 100;

/** The layers as CSS backgrounds: `image` (an SVG data URL) and its tile `size` in px, in `STAR_DRIFT`'s order. */
export const STAR_LAYERS = LAYERS.map(({ cell, n, keep, size, weight }, k) => {
  const stars: string[] = [];
  for (let i = 0; i < n * n; i++) {
    const [x, y, pick] = rand(i * 3 + k * 1013 + 7);
    if (pick > keep) continue;
    const bright = (0.35 + 0.65 * ((x * 11.7 + y * 5.3) % 1)) * weight;
    const cx = ((i % n) + 0.15 + 0.7 * x) * cell;
    const cy = (Math.floor(i / n) + 0.15 + 0.7 * y) * cell;
    stars.push(`<circle cx='${n2(cx)}' cy='${n2(cy)}' r='${n2(size * 2.2)}' opacity='${n2(bright)}'/>`);
  }
  const tile = cell * n;
  // A gaussian-ish dot: about 0.37 of the peak at one `size` from the centre, nothing past 2.2.
  const svg =
    `<svg xmlns='http://www.w3.org/2000/svg' width='${tile}' height='${tile}'><radialGradient id='s'>` +
    `<stop offset='0' stop-color='#dbe6ff'/><stop offset='.45' stop-color='#dbe6ff' stop-opacity='.37'/>` +
    `<stop offset='1' stop-color='#dbe6ff' stop-opacity='0'/></radialGradient><g fill='url(#s)'>${stars.join("")}</g></svg>`;
  return { image: `url("data:image/svg+xml,${encodeURIComponent(svg)}")`, size: tile };
});

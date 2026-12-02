/**
 * Renders the universe's stills (web/src/components/universe/stills): the live world's own first frame (t = 0, page at
 * the top) for each layout, at 1× and 1.5× (the world's top resolution), as AVIF and WebP. Run it after changing the
 * world or its layouts, with the dev server up and avifenc and cwebp installed:
 *
 *   bun web/scripts/universe-stills.ts [base=http://localhost:3200]
 *
 * It drives a GPU-backed Chromium with time frozen at 0 and reads the canvas back, so a still is exactly what the
 * canvas draws before it moves. The horizon is pushed out of the way on the wide layouts (it moves with the page there,
 * and the hero clips the still instead); on phones the world's box ends on it, so its fade is part of the still.
 */
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { chromium } from "playwright";

const BASE = process.argv[2] ?? "http://localhost:3200";
const OUT = join(import.meta.dir, "../src/components/universe/stills");
/** A viewport per layout where the moon has the radius its still is rendered at (universe.astro's --still). */
const LAYOUTS = [
  { name: "phone", width: 390, height: 2000 },
  { name: "tablet", width: 768, height: 1024 },
  { name: "desk", width: 1400, height: 900 },
  { name: "wide", width: 1440, height: 900 },
];
const DENSITIES = [1, 1.5];

const tmp = mkdtempSync(join(tmpdir(), "universe-stills-"));
const browser = await chromium.launch({ args: ["--enable-gpu", "--use-angle=metal", "--ignore-gpu-blocklist"] });
for (const { name, width, height } of LAYOUTS) {
  for (const density of DENSITIES) {
    const page = await browser.newPage({ viewport: { width, height }, deviceScaleFactor: density });
    await page.addInitScript((wide) => {
      if (wide) addEventListener("DOMContentLoaded", () => document.head.append(Object.assign(document.createElement("style"), { textContent: "[data-hero] { padding-bottom: 200vh }" })));
      // Time stands still (every frame at the same instant), and the canvas keeps its pixels to be read back.
      const raf = window.requestAnimationFrame.bind(window);
      window.requestAnimationFrame = (cb) => raf(() => cb(1000));
      const getContext = HTMLCanvasElement.prototype.getContext as (this: HTMLCanvasElement, type: string, options?: object) => RenderingContext | null;
      Object.assign(HTMLCanvasElement.prototype, {
        getContext(this: HTMLCanvasElement, type: string, options?: object) {
          return getContext.call(this, type, type === "webgl2" ? { ...options, preserveDrawingBuffer: true } : options);
        },
      });
    }, name !== "phone");
    await page.goto(BASE, { waitUntil: "load" });
    await page.waitForFunction(() => document.documentElement.dataset.universe === "live", null, { timeout: 30_000 });
    const png = await page.evaluate(() => document.querySelector<HTMLCanvasElement>("canvas[data-universe]")?.toDataURL("image/png") ?? "");
    const file = join(tmp, `${name}@${density}x.png`);
    writeFileSync(file, Buffer.from(png.split(",")[1] ?? "", "base64"));
    const stem = join(OUT, `${name}@${density}x`);
    await Bun.$`avifenc -q 50 --qalpha 50 -y 420 -s 3 ${file} ${stem}.avif`.quiet();
    await Bun.$`cwebp -quiet -q 60 -alpha_q 50 -m 6 -sharp_yuv ${file} -o ${stem}.webp`;
    console.log(`${name}@${density}x`);
    await page.close();
  }
}
await browser.close();

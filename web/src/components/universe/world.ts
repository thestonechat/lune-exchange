/**
 * The live world: the moon, its orbits and the chain planets in one WebGL 2 canvas laid exactly over the still
 * (universe.astro), which it replaces on its first frame. That frame is the still (t = 0), so nothing changes but that it
 * starts to move. It turns at 30 fps while in view; as the page scrolls on, the moon lags (the canvas slides down its
 * box), recedes, dims and sets at the hero's foot, and the stars drift at three depths. It draws nothing while out of
 * view or hidden; if the device can't keep up it drops to 1× pixels, then gives up. Any failure leaves the still.
 */

import { softwareRenderer } from "./capability";
import atlasUrl from "./chains.webp?url";
import { Batch, bakeSurface, drawQuad, loadAtlas, programs, screenQuad } from "./gl";
import { drawPlanets, drawRings } from "./orbits";
import { type Anchor, camera, lag, type View, viewAt } from "./scene";
import { FS_BAKE, FS_RIB, FS_SKY, FS_SPRITE, VS_QUAD, VS_RIB, VS_SPRITE } from "./shaders";
import { STAR_DRIFT } from "./stars";

const MAX_DPR = 1.5;
const IDLE_FRAME_MS = 1000 / 30;
/** Frames slower than this on average (ms): the device can't keep up. One long stall counts as 100 ms at most. */
const SLOW_MS = 45;
/** One turn of the moon (s). */
const SPIN = 480;

/** The world's box in the page and its light, from its custom properties (null while it's hidden). */
function readAnchor(box: HTMLElement, hero: HTMLElement): Anchor | null {
  const rect = box.getBoundingClientRect();
  if (!rect.width) return null;
  const css = getComputedStyle(box);
  const num = (name: string, fallback: number) => {
    const v = Number.parseFloat(css.getPropertyValue(name));
    return Number.isFinite(v) ? v : fallback;
  };
  const r = rect.width / 4;
  return {
    top: rect.top + scrollY,
    left: rect.left,
    r,
    unit: r / num("--still", r),
    sun: num("--sun", -38),
    phase: num("--phase", 95),
    parallax: num("--parallax", 0.5),
    horizon: hero.getBoundingClientRect().bottom + scrollY,
  };
}

function rendererOf(gl: WebGL2RenderingContext): string {
  const masked = String(gl.getParameter(gl.RENDERER));
  if (!/webkit|mozilla/i.test(masked)) return masked;
  const info = gl.getExtension("WEBGL_debug_renderer_info");
  return info ? String(gl.getParameter(info.UNMASKED_RENDERER_WEBGL)) : masked;
}

/** Whether any of the moon, its halo or its orbits is on screen at scroll `s`: only then does time run. */
function inView(a: Anchor, v: View, s: number) {
  const x = a.left + v.cx;
  const y = a.top - s + lag(a, s) + v.cy;
  return y - v.r * 1.6 < Math.min(innerHeight, a.horizon - s) && y + v.r * 1.4 > 0 && x - v.r * 2.4 < innerWidth && x + v.r * 2.4 > 0;
}

export async function startWorld(canvas: HTMLCanvasElement) {
  const box = canvas.parentElement;
  const hero = canvas.closest<HTMLElement>("[data-hero]");
  const stars = document.querySelector<HTMLElement>("[data-stars]");
  const gl = canvas.getContext("webgl2", {
    alpha: true,
    premultipliedAlpha: true,
    antialias: false,
    depth: false,
    stencil: false,
    powerPreference: "low-power",
    failIfMajorPerformanceCaveat: true,
  });
  if (!gl) return;
  const release = () => gl.getExtension("WEBGL_lose_context")?.loseContext();
  if (!box || !hero || !stars || softwareRenderer(rendererOf(gl))) return release();

  const motion = matchMedia("(prefers-reduced-motion: reduce)");
  const atlasLoad = loadAtlas(gl, atlasUrl);
  const [bake, sky, ribbons, sprites] = await programs(gl, [
    [VS_QUAD, FS_BAKE],
    [VS_QUAD, FS_SKY],
    [VS_RIB, FS_RIB],
    [VS_SPRITE, FS_SPRITE],
  ]);
  if (gl.isContextLost()) return;
  const quad = screenQuad(gl);
  const surface = await bakeSurface(gl, bake, quad);
  // The planets are in the still: without their logos the world can't take over.
  const atlas = await atlasLoad;
  if (gl.isContextLost()) return;
  if (!atlas || motion.matches) return release();
  const lines = new Batch(
    gl,
    [
      ["a_pos", 2],
      ["a_side", 1],
      ["a_w", 1],
      ["a_core", 1],
      ["a_col", 4],
    ],
    3 * 144 * 6,
  );
  const lights = new Batch(
    gl,
    [
      ["a_pos", 2],
      ["a_uv", 2],
      ["a_col", 4],
      ["a_k", 1],
      ["a_tile", 1],
    ],
    64 * 6,
  );

  const root = document.documentElement;
  /** The stars drift from where they lie when the world takes over, so that frame moves nothing. */
  const starsFrom = scrollY;
  const starfield = stars.style;
  let maxDpr = MAX_DPR;
  let anchor: Anchor | null = null;
  let dirty = true;
  let shown = true;
  let alive = true;
  let live = false;
  let frame = 0;
  let clock = 0;
  let last = 0;
  let drawnAt = 0;
  let drawnScroll = Number.NaN;
  let driftScroll = Number.NaN;
  let pace = 1000 / 60;

  const layout = () => {
    dirty = false;
    const dpr = Math.min(maxDpr, devicePixelRatio || 1);
    const w = Math.round(canvas.clientWidth * dpr);
    const h = Math.round(canvas.clientHeight * dpr);
    if (canvas.width !== w || canvas.height !== h) [canvas.width, canvas.height] = [w, h];
    anchor = readAnchor(box, hero);
  };

  const draw = (view: View, horizon: number) => {
    const cam = camera(view);
    const frameSize: [number, number, number] = [gl.drawingBufferWidth / canvas.clientWidth, canvas.clientHeight, horizon];
    gl.viewport(0, 0, gl.drawingBufferWidth, gl.drawingBufferHeight);
    gl.disable(gl.BLEND);
    sky.use();
    gl.uniform3f(sky.uniform("u_frame"), ...frameSize);
    gl.uniform1f(sky.uniform("u_spin"), (clock / SPIN) * Math.PI * 2);
    for (const k of ["P", "R", "U", "Fw", "L"] as const) gl.uniform3fv(sky.uniform(`u_${k}`), cam[k]);
    gl.uniform3f(sky.uniform("u_cam"), cam.cx, cam.cy, cam.F);
    gl.uniform3f(sky.uniform("u_moon"), cam.r, cam.expo, cam.unit);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, surface);
    drawQuad(gl, sky, quad);

    gl.enable(gl.BLEND);
    gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
    drawRings(lines, lights, cam, clock);
    drawPlanets(lights, cam, clock);
    for (const p of [ribbons, sprites]) {
      p.use();
      gl.uniform2f(p.uniform("u_view"), canvas.clientWidth, canvas.clientHeight);
      gl.uniform3f(p.uniform("u_frame"), ...frameSize);
    }
    lines.draw(ribbons);
    gl.bindTexture(gl.TEXTURE_2D, atlas);
    lights.draw(sprites);
  };

  function tick(now: number) {
    frame = 0;
    const s = scrollY;
    if (live && s !== driftScroll) {
      driftScroll = s;
      starfield.backgroundPosition = STAR_DRIFT.map((k) => `0 ${(starsFrom - s) * k}px`).join(", ");
    }
    if (dirty) layout();
    if (!shown || !anchor || !canvas.clientWidth) {
      last = 0;
      return;
    }
    const view = viewAt(anchor, s, clock, innerHeight);
    const animating = inView(anchor, view, s);
    const moved = s !== drawnScroll;
    if (last && live) {
      const dt = Math.min(100, now - last);
      clock += animating ? dt / 1000 : 0;
      pace += (dt - pace) * 0.05;
    }
    last = now;
    if (!live || moved || (animating && now - drawnAt >= IDLE_FRAME_MS - 4)) {
      const lagged = lag(anchor, s);
      draw(view, anchor.horizon - anchor.top - lagged);
      // In the same frame as the drawing: the canvas's place, and (once) the still's hand-over.
      canvas.style.translate = lagged ? `0 ${lagged}px` : "";
      drawnAt = now;
      drawnScroll = s;
      if (!live) root.dataset.universe = "live";
      live = true;
    }
    if (pace > SLOW_MS) slowDown();
    if (animating || moved) schedule();
    else last = 0;
  }

  function slowDown() {
    if (maxDpr <= 1) return stop();
    maxDpr = 1;
    pace = 1000 / 60;
    relayout();
  }

  function schedule() {
    if (!frame && alive && !document.hidden) frame = requestAnimationFrame(tick);
  }
  function relayout() {
    dirty = true;
    drawnScroll = Number.NaN;
    schedule();
  }
  const wake = () => {
    last = 0;
    relayout();
  };

  const visibility = new IntersectionObserver(([entry]) => {
    shown = entry?.isIntersecting ?? false;
    wake();
  });
  const resize = new ResizeObserver(relayout);

  /** Back to the still, for good. */
  function stop() {
    alive = false;
    cancelAnimationFrame(frame);
    visibility.disconnect();
    resize.disconnect();
    removeEventListener("scroll", schedule);
    removeEventListener("resize", relayout);
    document.removeEventListener("visibilitychange", wake);
    motion.removeEventListener("change", stop);
    canvas.removeEventListener("webglcontextlost", stop);
    delete root.dataset.universe;
    canvas.style.translate = "";
    starfield.backgroundPosition = "";
    release();
  }

  // The hero, not the canvas: the canvas slides out of it as the page scrolls and must still hear when to come back.
  visibility.observe(hero);
  resize.observe(hero);
  addEventListener("scroll", schedule, { passive: true });
  addEventListener("resize", relayout);
  document.addEventListener("visibilitychange", wake);
  motion.addEventListener("change", stop);
  canvas.addEventListener("webglcontextlost", stop);
  schedule();
}

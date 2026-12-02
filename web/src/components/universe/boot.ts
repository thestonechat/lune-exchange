/**
 * Loads the live world as soon as the page has loaded (at its first idle moment), on devices that can run it, and only
 * while its canvas is shown (a swap's own page hides it until the user goes back home). Until then, and on every other
 * device, the still stays: the same picture, so the hand-over can come at any time. Kept tiny: it is the only part of
 * the world in the first view's JavaScript.
 */
import { canAnimate, readDevice } from "./capability";

export function bootUniverse() {
  const canvas = document.querySelector<HTMLCanvasElement>("canvas[data-universe]");
  if (!canvas || !canAnimate(readDevice())) return;
  const shown = new IntersectionObserver(([entry]) => {
    if (!entry?.isIntersecting) return;
    shown.disconnect();
    void import("./world").then(({ startWorld }) => startWorld(canvas)).catch(() => undefined);
  });
  const start = () => shown.observe(canvas);
  const idle = () => ("requestIdleCallback" in window ? requestIdleCallback(start, { timeout: 500 }) : setTimeout(start, 200));
  if (document.readyState === "complete") idle();
  else addEventListener("load", idle, { once: true });
}

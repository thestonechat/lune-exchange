import { describe, expect, test } from "bun:test";
import { type Anchor, camera, lag, project, viewAt } from "./scene";
import { STAR_LAYERS } from "./stars";

const desk: Anchor = { top: -200, left: -286, r: 300, unit: 1, sun: -44, phase: 95, parallax: 0.5, horizon: 900 };

describe("the world's first frame is its still", () => {
  test("at the top of the page it sits in its box, unmoved", () => {
    const v = viewAt(desk, 0, 0, 900);
    expect([v.cx, v.cy, v.r]).toEqual([600, 600, 300]);
    expect(lag(desk, 0)).toBe(0);
  });

  test("a smaller box draws the same picture, scaled (the still is scaled to fit it)", () => {
    const small = { ...desk, r: 240, unit: 0.8 };
    const point: [number, number, number] = [1.4, 0.1, -0.6];
    const at = (a: Anchor) => project(camera(viewAt(a, 0, 0, 900)), point, { x: 0, y: 0, z: 0, vis: 0, scale: 0 });
    const [big, little] = [at(desk), at(small)];
    expect(little.x).toBeCloseTo(big.x * 0.8, 6);
    expect(little.y).toBeCloseTo(big.y * 0.8, 6);
  });

  test("the viewport's height doesn't change it", () => {
    expect(viewAt(desk, 0, 0, 700)).toEqual(viewAt(desk, 0, 0, 1200));
  });

  test("a phone's moon follows the page: no lag, no recession", () => {
    const phone = { ...desk, parallax: 1 };
    expect(lag(phone, 500)).toBe(0);
    expect(viewAt(phone, 500, 0, 844).r).toBe(300);
  });
});

describe("stars", () => {
  test("every star lies inside its tile, so the tiles repeat seamlessly", () => {
    for (const { image, size } of STAR_LAYERS) {
      const svg = decodeURIComponent(image.slice('url("data:image/svg+xml,'.length, -2));
      const centres = [...svg.matchAll(/cx='([\d.]+)' cy='([\d.]+)' r='([\d.]+)'/g)];
      expect(centres.length).toBeGreaterThan(3);
      for (const [, x, y, r] of centres) {
        for (const v of [Number(x), Number(y)]) {
          expect(v - Number(r)).toBeGreaterThanOrEqual(0);
          expect(v + Number(r)).toBeLessThanOrEqual(size);
        }
      }
    }
  });
});

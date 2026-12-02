import { describe, expect, test } from "bun:test";
import { canAnimate, type Device, softwareRenderer } from "./capability";

const able: Device = { webgl2: true, reducedMotion: false, saveData: false, cores: 8, memory: 8 };

describe("canAnimate", () => {
  test("a capable device gets the live world", () => {
    expect(canAnimate(able)).toBe(true);
  });

  test("hints the browser doesn't give don't count against it (Safari, Firefox)", () => {
    expect(canAnimate({ ...able, cores: undefined, memory: undefined })).toBe(true);
  });

  test("keeps the static moon without WebGL 2, with reduced motion or Save-Data", () => {
    expect(canAnimate({ ...able, webgl2: false })).toBe(false);
    expect(canAnimate({ ...able, reducedMotion: true })).toBe(false);
    expect(canAnimate({ ...able, saveData: true })).toBe(false);
  });

  test("keeps the static moon on small devices", () => {
    expect(canAnimate({ ...able, cores: 2 })).toBe(false);
    expect(canAnimate({ ...able, memory: 2 })).toBe(false);
    expect(canAnimate({ ...able, cores: 4, memory: 4 })).toBe(true);
  });
});

describe("softwareRenderer", () => {
  test("spots software GPUs", () => {
    expect(softwareRenderer("ANGLE (Google, Vulkan 1.3.0 (SwiftShader Device (Subzero)), SwiftShader driver)")).toBe(true);
    expect(softwareRenderer("llvmpipe (LLVM 15.0.7, 256 bits)")).toBe(true);
    expect(softwareRenderer("Microsoft Basic Render Driver")).toBe(true);
  });

  test("passes hardware GPUs", () => {
    expect(softwareRenderer("Apple GPU")).toBe(false);
    expect(softwareRenderer("ANGLE (Apple, ANGLE Metal Renderer: Apple M1 Pro, Unspecified Version)")).toBe(false);
    expect(softwareRenderer("Adreno (TM) 740")).toBe(false);
  });
});

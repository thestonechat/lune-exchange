/**
 * Whether this device gets the live 3D world or keeps the static moon: no WebGL 2, reduced motion, Save-Data, or a
 * small device (under 4 cores or 4 GB, where the browser says) keep the moon drawn in the page.
 */
export type Device = {
  webgl2: boolean;
  reducedMotion: boolean;
  saveData: boolean;
  /** `navigator.hardwareConcurrency`, where the browser tells. */
  cores?: number;
  /** `navigator.deviceMemory` in GB (Chromium only). */
  memory?: number;
};

export function canAnimate({ webgl2, reducedMotion, saveData, cores, memory }: Device): boolean {
  if (!webgl2 || reducedMotion || saveData) return false;
  return (cores === undefined || cores >= 4) && (memory === undefined || memory >= 4);
}

type NavigatorHints = Navigator & { deviceMemory?: number; connection?: { saveData?: boolean } };

export function readDevice(): Device {
  const nav: NavigatorHints = navigator;
  return {
    webgl2: "WebGL2RenderingContext" in window,
    reducedMotion: matchMedia("(prefers-reduced-motion: reduce)").matches,
    saveData: nav.connection?.saveData === true,
    cores: nav.hardwareConcurrency || undefined,
    memory: nav.deviceMemory,
  };
}

/** A GPU drawn in software (headless browsers, VMs, blocklisted drivers): too slow for a full-screen shader. */
export function softwareRenderer(renderer: string): boolean {
  return /swiftshader|llvmpipe|softpipe|software|basic render/i.test(renderer);
}

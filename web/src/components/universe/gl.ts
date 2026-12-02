/** Small WebGL 2 helpers for the world: programs, vertex batches, the baked moon surface and the logo atlas. */

export type Program = {
  program: WebGLProgram;
  /** Makes it the current program. */
  use: () => void;
  uniform: (name: string) => WebGLUniformLocation | null;
  attribute: (name: string) => number;
};

/**
 * Compiles and links programs without stalling the page: the driver compiles in parallel and, where the browser offers
 * KHR_parallel_shader_compile, this waits for it between frames instead of blocking on the first status query.
 */
export async function programs<const T extends readonly (readonly [vs: string, fs: string])[]>(
  gl: WebGL2RenderingContext,
  sources: T,
): Promise<{ [K in keyof T]: Program }> {
  const list = sources.map(([vs, fs]) => {
    const p = gl.createProgram();
    for (const [type, source] of [
      [gl.VERTEX_SHADER, vs],
      [gl.FRAGMENT_SHADER, fs],
    ] as const) {
      const shader = gl.createShader(type);
      if (!shader) throw new Error("universe: no shader");
      gl.shaderSource(shader, source);
      gl.compileShader(shader);
      gl.attachShader(p, shader);
      gl.deleteShader(shader);
    }
    gl.linkProgram(p);
    return p;
  });
  const parallel = gl.getExtension("KHR_parallel_shader_compile");
  while (parallel && !list.every((p) => gl.getProgramParameter(p, parallel.COMPLETION_STATUS_KHR))) {
    await new Promise((resolve) => setTimeout(resolve, 16));
  }
  return list.map((p) => {
    if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw new Error(`universe: ${gl.getProgramInfoLog(p)}`);
    const uniforms = new Map<string, WebGLUniformLocation | null>();
    return {
      program: p,
      use: () => gl.useProgram(p),
      uniform: (name: string) => {
        if (!uniforms.has(name)) uniforms.set(name, gl.getUniformLocation(p, name));
        return uniforms.get(name) ?? null;
      },
      attribute: (name: string) => gl.getAttribLocation(p, name),
    };
  }) as { [K in keyof T]: Program };
}

/** Interleaved float vertices refilled every frame into one fixed GPU buffer. */
export class Batch {
  readonly data: Float32Array;
  /** Floats per vertex. */
  readonly stride: number;
  length = 0;
  private readonly buffer: WebGLBuffer;

  constructor(
    private readonly gl: WebGL2RenderingContext,
    private readonly layout: readonly (readonly [string, number])[],
    vertices: number,
  ) {
    this.stride = layout.reduce((sum, [, size]) => sum + size, 0);
    this.data = new Float32Array(this.stride * vertices);
    this.buffer = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, this.buffer);
    gl.bufferData(gl.ARRAY_BUFFER, this.data.byteLength, gl.DYNAMIC_DRAW);
  }

  /** Room for `vertices` more. */
  fits(vertices: number) {
    return this.length + vertices * this.stride <= this.data.length;
  }

  vertex(...values: number[]) {
    for (const v of values) this.data[this.length++] = v;
  }

  draw(p: Program) {
    const { gl } = this;
    if (!this.length) return;
    p.use();
    gl.bindBuffer(gl.ARRAY_BUFFER, this.buffer);
    gl.bufferSubData(gl.ARRAY_BUFFER, 0, this.data, 0, this.length);
    const stride = this.stride * 4;
    let offset = 0;
    for (const [name, size] of this.layout) {
      const at = p.attribute(name);
      gl.enableVertexAttribArray(at);
      gl.vertexAttribPointer(at, size, gl.FLOAT, false, stride, offset);
      offset += size * 4;
    }
    gl.drawArrays(gl.TRIANGLES, 0, this.length / this.stride);
    this.length = 0;
  }
}

/** A buffer holding the two triangles that cover the screen. */
export function screenQuad(gl: WebGL2RenderingContext): WebGLBuffer {
  const quad = gl.createBuffer();
  gl.bindBuffer(gl.ARRAY_BUFFER, quad);
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, -1, 1, 1, -1, 1, 1]), gl.STATIC_DRAW);
  return quad;
}

export function drawQuad(gl: WebGL2RenderingContext, p: Program, quad: WebGLBuffer) {
  const at = p.attribute("a_p");
  gl.bindBuffer(gl.ARRAY_BUFFER, quad);
  gl.enableVertexAttribArray(at);
  gl.vertexAttribPointer(at, 2, gl.FLOAT, false, 8, 0);
  gl.drawArrays(gl.TRIANGLES, 0, 6);
}

function texture(gl: WebGL2RenderingContext, wrapS: number): WebGLTexture {
  const tex = gl.createTexture();
  gl.bindTexture(gl.TEXTURE_2D, tex);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, wrapS);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
  return tex;
}

/**
 * The moon's surface, drawn once by `bake` (2048 × 1024, mipmapped; the program is deleted after): every frame then
 * only samples it. Drawn in bands, one per frame, so the GPU never stalls the page for long.
 */
export async function bakeSurface(gl: WebGL2RenderingContext, bake: Program, quad: WebGLBuffer): Promise<WebGLTexture> {
  const [w, h, band] = [2048, 1024, 128];
  const tex = texture(gl, gl.REPEAT);
  gl.texStorage2D(gl.TEXTURE_2D, Math.log2(w) + 1, gl.RGBA8, w, h);
  const fbo = gl.createFramebuffer();
  gl.bindFramebuffer(gl.FRAMEBUFFER, fbo);
  gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, tex, 0);
  bake.use();
  gl.uniform2f(bake.uniform("u_size"), w, h);
  gl.viewport(0, 0, w, h);
  gl.disable(gl.BLEND);
  gl.enable(gl.SCISSOR_TEST);
  for (let y = 0; y < h; y += band) {
    gl.scissor(0, y, w, band);
    drawQuad(gl, bake, quad);
    await new Promise(requestAnimationFrame);
  }
  gl.disable(gl.SCISSOR_TEST);
  gl.bindFramebuffer(gl.FRAMEBUFFER, null);
  gl.deleteFramebuffer(fbo);
  gl.deleteProgram(bake.program);
  gl.bindTexture(gl.TEXTURE_2D, tex);
  gl.generateMipmap(gl.TEXTURE_2D);
  return tex;
}

/** The chain logo atlas, once it has loaded and decoded (null if it can't). */
export async function loadAtlas(gl: WebGL2RenderingContext, url: string): Promise<WebGLTexture | null> {
  const img = new Image();
  img.src = url;
  try {
    await img.decode();
  } catch {
    return null;
  }
  if (gl.isContextLost()) return null;
  const tex = texture(gl, gl.CLAMP_TO_EDGE);
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, img);
  gl.generateMipmap(gl.TEXTURE_2D);
  return tex;
}

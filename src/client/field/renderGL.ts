import { FRAGMENT, UNIFORMS, VERTEX } from './shader';

/**
 * The field on WebGL2: one draw per requested size. Returns null where WebGL2 is missing or the
 * shader fails, so the caller falls back to the CPU renderer. `dispose()` frees the GPU objects
 * and gives the context back to the browser.
 */
export class GLField {
  private gl: WebGL2RenderingContext;
  private program: WebGLProgram | null = null;
  private shaders: WebGLShader[] = [];
  private buffer: WebGLBuffer | null = null;
  private disposed = false;

  private constructor(gl: WebGL2RenderingContext) {
    this.gl = gl;
  }

  static create(canvas: HTMLCanvasElement): GLField | null {
    let gl: WebGL2RenderingContext | null;
    try {
      // preserveDrawingBuffer: the frame is copied out with drawImage after the draw.
      gl = canvas.getContext('webgl2', { preserveDrawingBuffer: true, antialias: false, alpha: false });
    } catch {
      gl = null;
    }
    if (!gl) return null;
    const f = new GLField(gl);
    if (f.init()) return f;
    f.dispose();
    return null;
  }

  /** The canvas this context draws into (to copy frames out of). */
  get canvas(): HTMLCanvasElement {
    return this.gl.canvas as HTMLCanvasElement;
  }

  private init(): boolean {
    const gl = this.gl;
    const compile = (type: number, src: string): WebGLShader | null => {
      const s = gl.createShader(type);
      if (!s) return null;
      this.shaders.push(s);
      gl.shaderSource(s, src);
      gl.compileShader(s);
      if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) {
        console.error('field shader:', gl.getShaderInfoLog(s));
        return null;
      }
      return s;
    };
    const vs = compile(gl.VERTEX_SHADER, VERTEX);
    const fs = compile(gl.FRAGMENT_SHADER, FRAGMENT);
    const pr = gl.createProgram();
    if (!pr) return false;
    this.program = pr;
    if (!vs || !fs) return false;
    gl.attachShader(pr, vs);
    gl.attachShader(pr, fs);
    gl.linkProgram(pr);
    if (!gl.getProgramParameter(pr, gl.LINK_STATUS)) {
      console.error('field program:', gl.getProgramInfoLog(pr));
      return false;
    }
    gl.useProgram(pr);
    this.buffer = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, this.buffer);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);
    const loc = gl.getAttribLocation(pr, 'p');
    gl.enableVertexAttribArray(loc);
    gl.vertexAttribPointer(loc, 2, gl.FLOAT, false, 0, 0);
    for (const [name, v] of Object.entries(UNIFORMS)) gl.uniform1f(gl.getUniformLocation(pr, name), v);
    return true;
  }

  /** Rebuilds the program after a `webglcontextrestored` (the old GPU objects died with the context). */
  restore(): boolean {
    if (this.disposed) return false;
    this.program = null;
    this.buffer = null;
    this.shaders = [];
    return this.init();
  }

  get lost(): boolean {
    return this.disposed || this.gl.isContextLost();
  }

  /** Draws the field into a `w` × `h` device-pixel buffer. False when nothing could be drawn. */
  render(w: number, h: number): boolean {
    const gl = this.gl;
    if (this.disposed || !this.program || gl.isContextLost()) return false;
    const c = gl.canvas as HTMLCanvasElement;
    if (c.width !== w) c.width = w;
    if (c.height !== h) c.height = h;
    gl.viewport(0, 0, w, h);
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
    return true;
  }

  /** Deletes the program, shaders and buffer, then releases the context itself. Idempotent. */
  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    const gl = this.gl;
    if (!gl.isContextLost()) {
      if (this.program) gl.deleteProgram(this.program);
      for (const s of this.shaders) gl.deleteShader(s);
      if (this.buffer) gl.deleteBuffer(this.buffer);
    }
    this.program = null;
    this.shaders = [];
    this.buffer = null;
    gl.getExtension('WEBGL_lose_context')?.loseContext();
  }
}

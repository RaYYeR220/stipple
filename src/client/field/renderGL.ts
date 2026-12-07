import { FRAGMENT, UNIFORMS, VERTEX } from './shader';

/**
 * The game's full-resolution field: one WebGL2 draw per resize. Returns null where WebGL2 is
 * missing or the shader fails, so the caller falls back to the CPU renderer.
 */
export class GLField {
  private gl: WebGL2RenderingContext;
  private program: WebGLProgram | null = null;

  private constructor(gl: WebGL2RenderingContext) {
    this.gl = gl;
  }

  static create(canvas: HTMLCanvasElement): GLField | null {
    let gl: WebGL2RenderingContext | null;
    try {
      // preserveDrawingBuffer: the field is drawn once and must survive compositing and screenshots.
      gl = canvas.getContext('webgl2', { preserveDrawingBuffer: true, antialias: false, alpha: false });
    } catch {
      gl = null;
    }
    if (!gl) return null;
    const f = new GLField(gl);
    return f.init() ? f : null;
  }

  private init(): boolean {
    const gl = this.gl;
    const compile = (type: number, src: string): WebGLShader | null => {
      const s = gl.createShader(type);
      if (!s) return null;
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
    if (!vs || !fs || !pr) return false;
    gl.attachShader(pr, vs);
    gl.attachShader(pr, fs);
    gl.linkProgram(pr);
    if (!gl.getProgramParameter(pr, gl.LINK_STATUS)) {
      console.error('field program:', gl.getProgramInfoLog(pr));
      return false;
    }
    gl.useProgram(pr);
    const buf = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, buf);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);
    const loc = gl.getAttribLocation(pr, 'p');
    gl.enableVertexAttribArray(loc);
    gl.vertexAttribPointer(loc, 2, gl.FLOAT, false, 0, 0);
    for (const [name, v] of Object.entries(UNIFORMS)) gl.uniform1f(gl.getUniformLocation(pr, name), v);
    this.program = pr;
    return true;
  }

  /** Rebuilds the program after a `webglcontextrestored`. */
  restore(): boolean {
    this.program = null;
    return this.init();
  }

  get lost(): boolean {
    return this.gl.isContextLost();
  }

  /** Draws the field into a `w` × `h` device-pixel buffer. */
  render(w: number, h: number): void {
    const gl = this.gl;
    if (!this.program || gl.isContextLost()) return;
    const c = gl.canvas as HTMLCanvasElement;
    if (c.width !== w) c.width = w;
    if (c.height !== h) c.height = h;
    gl.viewport(0, 0, w, h);
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
  }
}

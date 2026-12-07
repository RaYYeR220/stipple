import { afterEach, describe, expect, it, vi } from 'vitest';
import { GLField } from './renderGL';
import { paintField, releaseFieldRenderer } from './paint';

/** A WebGL2 context stand-in: records calls, every object is a fresh token. */
function fakeGl() {
  const loseContext = vi.fn();
  let lost = false;
  const canvas = { width: 0, height: 0 } as { width: number; height: number; getContext?: unknown };
  const gl = {
    canvas,
    VERTEX_SHADER: 1,
    FRAGMENT_SHADER: 2,
    COMPILE_STATUS: 3,
    LINK_STATUS: 4,
    ARRAY_BUFFER: 5,
    STATIC_DRAW: 6,
    FLOAT: 7,
    TRIANGLE_STRIP: 8,
    createShader: vi.fn(() => ({})),
    shaderSource: vi.fn(),
    compileShader: vi.fn(),
    getShaderParameter: vi.fn(() => true),
    getShaderInfoLog: vi.fn(() => ''),
    createProgram: vi.fn(() => ({})),
    attachShader: vi.fn(),
    linkProgram: vi.fn(),
    getProgramParameter: vi.fn(() => true),
    getProgramInfoLog: vi.fn(() => ''),
    useProgram: vi.fn(),
    createBuffer: vi.fn(() => ({})),
    bindBuffer: vi.fn(),
    bufferData: vi.fn(),
    getAttribLocation: vi.fn(() => 0),
    enableVertexAttribArray: vi.fn(),
    vertexAttribPointer: vi.fn(),
    getUniformLocation: vi.fn(() => ({})),
    uniform1f: vi.fn(),
    viewport: vi.fn(),
    drawArrays: vi.fn(),
    deleteProgram: vi.fn(),
    deleteShader: vi.fn(),
    deleteBuffer: vi.fn(),
    isContextLost: vi.fn(() => lost),
    getExtension: vi.fn((name: string) => (name === 'WEBGL_lose_context' ? { loseContext: () => ((lost = true), loseContext()) } : null)),
  };
  canvas.getContext = vi.fn((kind: string) => (kind === 'webgl2' ? gl : null));
  return { gl, canvas: canvas as unknown as HTMLCanvasElement, loseContext };
}

describe('GLField.dispose', () => {
  it('deletes the program, both shaders and the buffer, then loses the context', () => {
    const { gl, canvas, loseContext } = fakeGl();
    const f = GLField.create(canvas);
    expect(f).not.toBeNull();
    expect(f!.render(10, 10)).toBe(true);
    f!.dispose();
    expect(gl.deleteProgram).toHaveBeenCalledTimes(1);
    expect(gl.deleteShader).toHaveBeenCalledTimes(2);
    expect(gl.deleteBuffer).toHaveBeenCalledTimes(1);
    expect(loseContext).toHaveBeenCalledTimes(1);
    expect(f!.lost).toBe(true);
    expect(f!.render(10, 10)).toBe(false);
  });

  it('is idempotent', () => {
    const { gl, canvas, loseContext } = fakeGl();
    const f = GLField.create(canvas)!;
    f.dispose();
    f.dispose();
    expect(gl.deleteProgram).toHaveBeenCalledTimes(1);
    expect(loseContext).toHaveBeenCalledTimes(1);
  });

  it('releases the context when the shader fails to compile', () => {
    const { gl, canvas, loseContext } = fakeGl();
    gl.getShaderParameter.mockReturnValue(false);
    vi.spyOn(console, 'error').mockImplementation(() => {});
    expect(GLField.create(canvas)).toBeNull();
    expect(loseContext).toHaveBeenCalledTimes(1);
    expect(gl.deleteShader).toHaveBeenCalled();
  });
});

describe('paintField', () => {
  afterEach(() => {
    releaseFieldRenderer();
    vi.unstubAllGlobals();
  });

  it('renders every field through one shared context and copies it into plain 2D canvases', () => {
    const gls: ReturnType<typeof fakeGl>[] = [];
    vi.stubGlobal('document', {
      createElement: vi.fn(() => {
        const g = fakeGl();
        gls.push(g);
        return Object.assign(g.canvas, { addEventListener: vi.fn() });
      }),
    });
    const targets = Array.from({ length: 12 }, () => {
      const ctx = { drawImage: vi.fn() };
      return { t: { width: 0, height: 0, getContext: vi.fn(() => ctx) } as unknown as HTMLCanvasElement, ctx };
    });
    // Twelve mounts (a day of rounds plus result and atlas): still a single WebGL context.
    for (const { t } of targets) paintField(t, 300, 400, 2);
    expect(gls).toHaveLength(1);
    for (const { t, ctx } of targets) {
      expect(ctx.drawImage).toHaveBeenCalledWith(gls[0]!.canvas, 0, 0);
      expect([t.width, t.height]).toEqual([600, 800]);
    }
    releaseFieldRenderer();
    expect(gls[0]!.loseContext).toHaveBeenCalledTimes(1);
  });
});

import hideUnfilterableNorm16 from './hideUnfilterableNorm16';

const R16_EXT = 0x822a;
const R16_SNORM_EXT = 0x8f98;

/**
 * A WebGL2 probe context. `red` is what a LINEAR-filtered norm16 texture reads
 * back as: one value for both formats, or one per format (R16_SNORM, then R16).
 */
function probe({ norm16 = true, red = 128, compiles = true } = {}) {
  const loseContext = jest.fn();
  const reds = [].concat(red);
  let draws = 0;
  const gl = {
    VERTEX_SHADER: 1,
    FRAGMENT_SHADER: 2,
    COMPILE_STATUS: 3,
    LINK_STATUS: 4,
    TEXTURE_2D: 5,
    RED: 6,
    SHORT: 7,
    UNSIGNED_SHORT: 8,
    TEXTURE_MIN_FILTER: 9,
    TEXTURE_MAG_FILTER: 10,
    LINEAR: 11,
    POINTS: 12,
    RGBA: 13,
    UNSIGNED_BYTE: 14,
    getExtension: name =>
      name === 'WEBGL_lose_context'
        ? { loseContext }
        : name === 'EXT_texture_norm16' && norm16
          ? { R16_EXT, R16_SNORM_EXT }
          : null,
    createProgram: () => ({}),
    createShader: () => ({}),
    shaderSource: () => undefined,
    compileShader: () => undefined,
    getShaderParameter: () => compiles,
    attachShader: () => undefined,
    linkProgram: () => undefined,
    getProgramParameter: () => true,
    useProgram: () => undefined,
    createTexture: () => ({}),
    bindTexture: () => undefined,
    texImage2D: jest.fn(),
    texParameteri: () => undefined,
    drawArrays: () => draws++,
    readPixels: (x, y, w, h, format, type, pixel) => {
      const value = reds[Math.min(draws - 1, reds.length - 1)];
      pixel.set([value, value, value, 255]);
    },
  };
  const canvas = { getContext: jest.fn(() => gl) };
  return { gl, canvas, loseContext, createCanvas: () => canvas };
}

/** Stands in for WebGL2RenderingContext.prototype. */
function contextPrototype() {
  return {
    getExtension(name) {
      return { name, context: this };
    },
    getSupportedExtensions: () => ['EXT_texture_norm16', 'OES_texture_float_linear'],
  };
}

describe('hideUnfilterableNorm16', () => {
  it('hides norm16 where its textures read back as 0 (Firefox 159+)', () => {
    const { createCanvas, loseContext } = probe({ red: 0 });
    const prototype = contextPrototype();
    expect(hideUnfilterableNorm16(createCanvas, prototype)).toBe(true);

    const context = Object.create(prototype);
    expect(context.getExtension('EXT_texture_norm16')).toBeNull();
    expect(context.getExtension('ext_TEXTURE_norm16')).toBeNull();
    expect(context.getExtension('OES_texture_float_linear')).toEqual({
      name: 'OES_texture_float_linear',
      context,
    });
    expect(context.getSupportedExtensions()).toEqual(['OES_texture_float_linear']);
    expect(loseContext).toHaveBeenCalledTimes(1);
  });

  it('leaves norm16 alone where it filters (Chrome), probing as vtk.js asks', () => {
    const { createCanvas, canvas, gl, loseContext } = probe({ red: 128 });
    const prototype = contextPrototype();
    const { getExtension } = prototype;
    expect(hideUnfilterableNorm16(createCanvas, prototype)).toBe(false);
    expect(prototype.getExtension).toBe(getExtension);
    expect(canvas.getContext).toHaveBeenCalledWith(
      'webgl2',
      expect.objectContaining({ powerPreference: 'high-performance' })
    );
    expect(gl.texImage2D.mock.calls.map(call => call[2])).toEqual([R16_SNORM_EXT, R16_EXT]);
    expect(loseContext).toHaveBeenCalledTimes(1);
  });

  it('hides it where one format reads back a texel instead of the blend', () => {
    const { createCanvas } = probe({ red: [128, 255] }); // R16 filtered NEAREST
    expect(hideUnfilterableNorm16(createCanvas, contextPrototype())).toBe(true);
  });

  it('hides it where the probe cannot confirm filtering', () => {
    const { createCanvas } = probe({ compiles: false });
    expect(hideUnfilterableNorm16(createCanvas, contextPrototype())).toBe(true);
  });

  it('leaves a browser without norm16, or without WebGL2, alone', () => {
    const prototype = contextPrototype();
    const { getExtension } = prototype;
    expect(hideUnfilterableNorm16(probe({ norm16: false }).createCanvas, prototype)).toBe(false);
    const noWebGL2 = () => ({ getContext: () => null });
    expect(hideUnfilterableNorm16(noWebGL2, prototype)).toBe(false);
    const blocked = () => ({
      getContext: () => {
        throw new Error('blocked');
      },
    });
    expect(hideUnfilterableNorm16(blocked, prototype)).toBe(false);
    expect(hideUnfilterableNorm16(probe({ red: 0 }).createCanvas, undefined)).toBe(false);
    expect(prototype.getExtension).toBe(getExtension);
  });

  it('wraps the prototype once', () => {
    const prototype = contextPrototype();
    hideUnfilterableNorm16(probe({ red: 0 }).createCanvas, prototype);
    const wrapped = prototype.getExtension;
    hideUnfilterableNorm16(probe({ red: 0 }).createCanvas, prototype);
    expect(prototype.getExtension).toBe(wrapped);
  });
});

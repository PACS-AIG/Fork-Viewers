import needsHalfFloatTextures from './needsHalfFloatTextures';

function canvasWith(extensions, loseContext = jest.fn()) {
  const gl = extensions && {
    getExtension: name =>
      name === 'WEBGL_lose_context' ? { loseContext } : extensions.includes(name) ? {} : null,
  };
  return { loseContext, createCanvas: () => ({ getContext: () => gl }) };
}

describe('needsHalfFloatTextures', () => {
  it('asks for half floats where 32-bit floats cannot be filtered', () => {
    const { createCanvas, loseContext } = canvasWith([]);
    expect(needsHalfFloatTextures(createCanvas)).toBe(true);
    expect(loseContext).toHaveBeenCalledTimes(1);
  });

  it('leaves a browser with OES_texture_float_linear alone', () => {
    const { createCanvas, loseContext } = canvasWith(['OES_texture_float_linear']);
    expect(needsHalfFloatTextures(createCanvas)).toBe(false);
    expect(loseContext).toHaveBeenCalledTimes(1);
  });

  it('leaves a browser without WebGL2 alone', () => {
    const { createCanvas } = canvasWith(null);
    expect(needsHalfFloatTextures(createCanvas)).toBe(false);
  });

  it('treats a probe that throws as nothing to change', () => {
    const createCanvas = () => ({
      getContext: () => {
        throw new Error('blocked');
      },
    });
    expect(needsHalfFloatTextures(createCanvas)).toBe(false);
  });
});

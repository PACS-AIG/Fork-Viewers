/**
 * Hide EXT_texture_norm16 where its textures cannot be linearly filtered.
 *
 * Firefox 159 turned EXT_texture_norm16 on by default, but there its 16-bit
 * normalized formats are not texture-filterable (Mozilla bug 1735401, fix
 * tracked in bug 2086168): a LINEAR-filtered norm16 texture is incomplete and
 * samples as (0, 0, 0, 1). vtk.js 32.1.1 uploads every 16-bit image as norm16
 * whenever the extension is offered, so in Firefox 159+ every CT drew as one
 * flat grey (0 HU through the window). vtk.js 32.9 checks for this itself
 * (supportsNorm16Linear), but only `yarn dev:fast` (rsbuild) runs it, as
 * Cornerstone's own nested copy: the production webpack build searches the
 * root node_modules first (.webpack/webpack.base.js resolve.modules), so every
 * import of @kitware/vtk.js, Cornerstone's included, gets the root 32.1.1.
 *
 * The probe draws the middle of a two-texel texture of each norm16 format with
 * LINEAR filtering and reads it back. Unless both come back as the blend of
 * their texels, getExtension answers null for EXT_texture_norm16 from then on
 * (and getSupportedExtensions leaves it out). vtk.js then uploads 16-bit images
 * as float textures, which it filters through OES_texture_float_linear (or as
 * half floats, see needsHalfFloatTextures). Hiding costs only texture memory,
 * so a probe that cannot confirm filtering hides too.
 *
 * The probe context is released at once: browsers cap live WebGL contexts.
 */

type Norm16Extension = { R16_EXT: number; R16_SNORM_EXT: number };

const NORM16 = 'ext_texture_norm16';
const isNorm16 = (name: unknown) => typeof name === 'string' && name.toLowerCase() === NORM16;

const VERTEX_SHADER = `#version 300 es
void main() {
  gl_PointSize = 1.0;
  gl_Position = vec4(0.0, 0.0, 0.0, 1.0);
}`;

// Halfway between the two texels: 0.5 when filtered, 0 when the texture is
// incomplete, a texel's own value (0 or 1) when the driver filters NEAREST.
const FRAGMENT_SHADER = `#version 300 es
precision highp float;
uniform highp sampler2D image;
out vec4 color;
void main() {
  color = vec4(texture(image, vec2(0.5)).rrr, 1.0);
}`;

/** Whether LINEAR-filtered R16_SNORM and R16 textures read back as a blend. */
export function norm16Filters(gl: WebGL2RenderingContext, ext: Norm16Extension): boolean {
  try {
    const program = gl.createProgram();
    for (const [type, source] of [
      [gl.VERTEX_SHADER, VERTEX_SHADER],
      [gl.FRAGMENT_SHADER, FRAGMENT_SHADER],
    ] as const) {
      const shader = gl.createShader(type);
      gl.shaderSource(shader, source);
      gl.compileShader(shader);
      if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
        return false;
      }
      gl.attachShader(program, shader);
    }
    gl.linkProgram(program);
    if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
      return false;
    }
    gl.useProgram(program);

    const formats = [
      [ext.R16_SNORM_EXT, gl.SHORT, new Int16Array([0, 32767])], // CT
      [ext.R16_EXT, gl.UNSIGNED_SHORT, new Uint16Array([0, 65535])],
    ] as const;
    const pixel = new Uint8Array(4);
    return formats.every(([internalFormat, type, texels]) => {
      gl.bindTexture(gl.TEXTURE_2D, gl.createTexture());
      gl.texImage2D(gl.TEXTURE_2D, 0, internalFormat, 2, 1, 0, gl.RED, type, texels);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
      pixel.fill(0);
      gl.drawArrays(gl.POINTS, 0, 1);
      gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, pixel);
      return pixel[0] >= 96 && pixel[0] <= 160; // 0.5 is 127.5
    });
  } catch (_) {
    return false;
  }
}

const patched = new WeakSet<object>();

function hideNorm16(prototype: WebGL2RenderingContext) {
  if (patched.has(prototype)) {
    return;
  }
  patched.add(prototype);
  const { getExtension, getSupportedExtensions } = prototype;
  prototype.getExtension = function (this: WebGL2RenderingContext, name: string) {
    return isNorm16(name) ? null : getExtension.call(this, name);
  } as typeof getExtension;
  prototype.getSupportedExtensions = function (this: WebGL2RenderingContext) {
    const names = getSupportedExtensions.call(this);
    return names && names.filter(name => !isNorm16(name));
  };
}

/**
 * Probe once and, where norm16 textures do not filter, hide the extension from
 * every WebGL2 context created afterwards. Returns whether it hid it.
 */
export default function hideUnfilterableNorm16(
  createCanvas: () => HTMLCanvasElement = () => document.createElement('canvas'),
  prototype: WebGL2RenderingContext | undefined = typeof WebGL2RenderingContext === 'undefined'
    ? undefined
    : WebGL2RenderingContext.prototype
): boolean {
  if (!prototype) {
    return false;
  }
  let gl: WebGL2RenderingContext | null = null;
  let hide = false;
  try {
    const canvas = createCanvas();
    canvas.width = 1;
    canvas.height = 1;
    // As vtk.js asks for its contexts, so a two-GPU machine probes the same GPU.
    gl = canvas.getContext('webgl2', { antialias: false, powerPreference: 'high-performance' });
    const ext = gl?.getExtension('EXT_texture_norm16') as Norm16Extension | null;
    hide = !!ext && !norm16Filters(gl, ext);
  } catch (_) {
    hide = false; // no WebGL2 to speak of: vtk.js finds the same
  } finally {
    try {
      gl?.getExtension('WEBGL_lose_context')?.loseContext();
    } catch (_) {
      /* the probe context is garbage either way */
    }
  }
  if (hide) {
    hideNorm16(prototype);
  }
  return hide;
}

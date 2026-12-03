/**
 * Whether this browser can draw 16-bit images only from half-float textures.
 *
 * Without EXT_texture_norm16 (or where hideUnfilterableNorm16 hid it), vtk.js
 * uploads 16-bit images as float textures, and an image whose values pass
 * ±2048 (any CT) as 32-bit floats.
 * WebGL2 filters a 32-bit float texture only with OES_texture_float_linear.
 * Where that extension is missing, the LINEAR-filtered texture is incomplete,
 * every pixel samples as 0, and a CT draws as one flat grey (0 HU through the
 * window). Half floats are always filterable in WebGL2.
 *
 * The probe context is released at once: browsers cap live WebGL contexts.
 */
export default function needsHalfFloatTextures(
  createCanvas: () => HTMLCanvasElement = () => document.createElement('canvas')
): boolean {
  let gl: WebGL2RenderingContext | null = null;
  try {
    gl = createCanvas().getContext('webgl2');
    return !!gl && !gl.getExtension('OES_texture_float_linear');
  } catch (_) {
    return false;
  } finally {
    try {
      gl?.getExtension('WEBGL_lose_context')?.loseContext();
    } catch (_) {
      /* the probe context is garbage either way */
    }
  }
}

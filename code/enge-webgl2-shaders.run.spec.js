/**
 * What eNGE's shaders work out, run in WebGL2 (mdlr's docs/shader-tests.md): a VRAM word to its
 * colour and mask bit, the display's 24-bit decode and filters, and the depth and unpacked fields
 * of a primitive.
 */
mdlr('[test]enge:webgl2:shaders:run', ({ include, test }) => {

  const { describe, it, expect } = test;
  include('[decl]core:glsl:run');
  const { runVertex, runFragment, apart } = include('core:glsl:run');
  const shaders = include('[glsl]enge:webgl2:shaders');

  const TAGS = { tags: ['@story(enge-s-shaders-have-a-spec-that-runs-them)'] };
  // Drivers round floats each their way; the colours of the display are 256ths
  const CLOSE = 1e-4;
  const NONE = [0, 0, 0, 0];

  /**
   * The bytes `vramUpload` writes for a word: 5 bits a channel shifted up 3, bit 15 as alpha.
   * @param {number} word
   * @returns {number[]}
   */
  const bytesOf = word => [(word & 31) << 3, ((word >> 5) & 31) << 3, ((word >> 10) & 31) << 3, word & 0x8000 ? 255 : 0];

  /**
   * Uploads words to VRAM, as eNGE does: each word over a block of the render scale.
   * @param {number[]|Uint16Array} words - Row by row
   * @param {{ width: number, height?: number, scaleShift?: number, setMask?: boolean, checkMask?: boolean, dest?: ShaderTexture }} given
   * @returns {ShaderNumbers} The bytes of each pixel
   */
  const upload = (words, { width, height = 1, scaleShift = 0, setMask = false, checkMask = false, dest = { width: 1, height: 1, data: NONE } }) =>
    runFragment(shaders.vramUpload, {
      width: width << scaleShift, height: height << scaleShift, vertex: shaders.vramUploadVertex,
      uniforms: { u_scaleShift: scaleShift, u_setMask: setMask, u_checkMask: checkMask },
      textures: { u_source: { width, height, format: 'R16UI', data: words }, u_dest: dest },
    });

  /**
   * The noise `displayScreen` adds to a display pixel's colour, in 32-bit floats as a shader has it.
   * @param {number} x
   * @param {number} y
   * @returns {number}
   */
  const noise = (x, y) => {
    const f = Math.fround;
    const dot = f(f(x * f(0.06711056)) + f(y * f(0.00583715)));
    const at = f(f(52.9829189) * f(dot - Math.floor(dot)));
    return (at - Math.floor(at)) / 64;
  };

  /**
   * Draws the display with `vertex` and `displayScreen` to `RGBA32F`, at the render scale: the
   * pixel at x, y is of display pixel x / scale, y / scale.
   * @param {{ vram: ShaderNumbers, vramWidth: number, width: number, height: number, scale?: number, mode?: number,
   *   defines?: string[], uniforms?: Record<string, UniformValue>, textures?: Record<string, ShaderTexture> }} given
   * @returns {ShaderNumbers}
   */
  const display = ({ vram, vramWidth, width, height, scale = 1, mode = 0, defines = [], uniforms = {}, textures = {} }) => {
    // The top of the screen is VRAM's row 0, and the shader's row height - 1
    const corners = [[0, 0, 0, height], [1024, 0, width, height], [0, 512, 0, 0], [1024, 512, width, 0]];
    const square = [corners[0], corners[1], corners[2], corners[2], corners[1], corners[3]];
    return runFragment(shaders.displayScreen, {
      width: width * scale, height: height * scale, target: 'RGBA32F', vertex: shaders.vertex, count: 6, defines,
      attributes: { a_position: square.map(([x, y]) => [x, y]), a_texcoord: square.map(([, , u, v]) => [u, v]) },
      uniforms: { u_scale: scale, u_mode: mode, u_disp: [0, 0, width - 1, height - 1], ...uniforms },
      textures: { u_texture: { width: vramWidth * scale, height: height * scale, data: vram.flat() }, ...textures },
    });
  };

  /**
   * What the display shows of colours, row by row: as floats, with the noise and alpha 1 added.
   * @param {number[][]} colours - Bytes of each pixel, of 256ths or 255ths
   * @param {{ width: number, scale?: number, of?: number }} given - `of` is what a byte is divided by
   * @returns {number[][]}
   */
  const shown = (colours, { width, scale = 1, of = 256 }) => colours.map(([r, g, b, a = of], at) => {
    const rnd = noise(Math.floor((at % (width * scale)) / scale), Math.floor(Math.floor(at / (width * scale)) / scale));
    return [r / of + rnd, g / of + rnd, b / of + rnd, a / of + 1];
  });

  /**
   * Packs 24-bit pixels, three bytes each, in 16-bit words, as an FMV is in VRAM.
   * @param {number[][]} pixels
   * @returns {number[]}
   */
  const pack24 = pixels => {
    const bytes = pixels.flat();
    return Array.from({ length: Math.ceil(bytes.length / 2) + 1 }, (_, at) => (bytes[2 * at] ?? 0) | ((bytes[2 * at + 1] ?? 0) << 8));
  };

  describe('vramUpload', TAGS, () => {

    it('writes each of the 65,536 words as its colour, bit 15 as alpha', async () => {
      const words = Uint16Array.from({ length: 65536 }, (_, at) => at);
      const pixels = upload(words, { width: 256, height: 256 });
      const wrong = pixels.findIndex((pixel, at) => apart([pixel], [bytesOf(at)]) !== 0);
      expect(wrong, `word ${wrong}: ${pixels[wrong]}`).to.equal(-1);
    });

    it('sets the mask bit with u_setMask', async () => {
      expect(upload([0x0000, 0x7fff, 0x8001], { width: 3, setMask: true })).to.eql([[0, 0, 0, 255], [248, 248, 248, 255], [8, 0, 0, 255]]);
    });

    it('leaves a pixel whose mask bit is set with u_checkMask', async () => {
      const dest = { width: 4, height: 1, data: [0, 0, 0, 255, 0, 0, 0, 0, 9, 9, 9, 255, 9, 9, 9, 0] };
      expect(upload([1, 2, 3, 4], { width: 4, checkMask: true, dest })).to.eql([NONE, bytesOf(2), NONE, bytesOf(4)]);
    });

    it('repeats a word over the block of the render scale', async () => {
      const words = [0x001f, 0xfc00];
      const pixels = upload(words, { width: 2, scaleShift: 2 });
      expect(pixels).to.eql(Array.from({ length: 32 }, (_, at) => bytesOf(words[(at % 8) >> 2])));
    });
  });

  describe('displayScreen', TAGS, () => {

    it('decodes 24-bit pixels from 16-bit words, and adds its noise', async () => {
      const pixels = [[10, 20, 30], [40, 50, 255], [128, 0, 1], [7, 200, 99]];
      const words = pack24(pixels);
      const vram = upload(words, { width: words.length });
      const given = display({ vram, vramWidth: words.length, width: 4, height: 1, mode: 1 });
      expect(apart(given, shown(pixels, { width: 4 }))).to.be.below(CLOSE);
    });

    for (const filter of ['FMV_SMOOTH', 'FMV_XBR']) {
      it(`leaves one colour as it is with ${filter}`, async () => {
        const row = pack24(Array.from({ length: 4 }, () => [200, 100, 50]));
        const words = [...row, ...row];
        const vram = upload(words, { width: row.length, height: 2 });
        const given = display({ vram, vramWidth: row.length, width: 4, height: 2, mode: 1, defines: ['DISPLAY_FILTERS', filter] });
        expect(apart(given, shown(Array.from({ length: 8 }, () => [200, 100, 50]), { width: 4 }))).to.be.below(CLOSE);
      });
    }

    for (const filter of ['SCREEN_XBR', 'SCREEN_SUPER_XBR']) {
      it(`shows the rendered pixels around a block with detail with ${filter} and u_screenHybrid`, async () => {
        // Five by five display pixels at render scale 2; the middle one's block has four colours
        const flat = 0x8000 | 0x1234;
        const filtered = [16, 64, 128, 255];
        const detail = [0x801f, 0x83e0, 0xfc00, 0xffff];
        const words = Array.from({ length: 100 }, (_, at) => {
          const [x, y] = [at % 10, Math.floor(at / 10)];
          return x >> 1 === 2 && y >> 1 === 2 ? detail[(x & 1) + 2 * (y & 1)] : flat;
        });
        const vram = upload(words, { width: 10, height: 10 });
        const mask = Array.from({ length: 25 }, (_, at) => at === 12 ? NONE : [255, 255, 255, 255]).flat();
        const screen = Array.from({ length: 25 }, () => filtered).flat();
        const given = display({
          vram, vramWidth: 5, width: 5, height: 5, scale: 2, defines: ['DISPLAY_FILTERS', filter],
          uniforms: { u_screenHybrid: true },
          textures: { u_screenMask: { width: 5, height: 5, data: mask }, u_screen: { width: 5, height: 5, data: screen } },
        });
        // Where a block or one beside it has detail, the rendered pixel; the filter elsewhere
        const asked = vram.map((pixel, at) => {
          const [x, y] = [(at % 10) >> 1, Math.floor(at / 10) >> 1];
          const near = Math.abs(x - 2) <= 1 && Math.abs(y - 2) <= 1;
          return near || filter === 'SCREEN_XBR' ? pixel : filtered;
        });
        expect(apart(given, shown(asked, { width: 5, scale: 2, of: 255 }))).to.be.below(CLOSE);
      });
    }
  });

  describe('the vertex shader of pixel', TAGS, () => {

    it('gives primitive k depth k of 65,535, and unpacks the texture page and the clut', async () => {
      const ks = Array.from({ length: 65536 }, (_, k) => k);
      const four = ks.map(() => [0, 0, 0, 0]);
      const { gl_Position, v_textureMode, v_texturePage, clut } = runVertex(shaders.pixel, {
        attributes: {
          a_position: ks.map(k => [0, 0, k]), a_texcoord: ks.map(() => [0, 0]), a_color: four, a_twin: four, a_uvLimits: four,
          a_tmode: ks.map(k => k & 127), a_clut: ks.map(k => k & 32767), a_flags: ks.map(() => 0),
        },
        uniforms: { u_scale: 4 },
        outputs: ['v_textureMode', 'v_texturePage', 'clut'],
      });
      const depth = gl_Position.findIndex(([, , z], k) => Math.round((z + 1) / 2 * 65535) !== k);
      expect(depth, `primitive ${depth}: ${gl_Position[depth]}`).to.equal(-1);
      const unpacked = ks.findIndex(k => apart([[...v_textureMode[k], ...v_texturePage[k], ...clut[k]]],
        [[k & 3, ((k >> 2) & 15) * 64 * 4, ((k >> 6) & 1) * 256 * 4, (k & 63) * 16, (k >> 6) & 511]]) !== 0);
      expect(unpacked, `primitive ${unpacked}`).to.equal(-1);
    });
  });
});

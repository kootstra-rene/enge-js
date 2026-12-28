/**
 * The vertices waiting to be drawn, as the WebGL and the WebGPU renderer (`enge:webgl`, `enge:webgpu`) both
 * lay them out. The WebGL2 renderer has a layout of its own (`enge:webgl2:utils`).
 *
 * A vertex is 6 words: colour and mode, place, texture coordinate, CLUT, texture page and texture window.
 */
mdlr('enge:vertex-buffer', ({ include }) => {

  include('[decl]enge:psx:state');
  const { machine } = include('enge:psx:state');

  const VERTEX_WORDS = 6;

  class VertexBuffer {

    /** @type {Uint32Array} */
    #words;
    /** where the next vertex goes, in words */
    #index = 0;

    /** @param {number} byteLength - how much it holds; a vertex takes 24 bytes */
    constructor(byteLength) {
      this.#words = new Uint32Array(byteLength >> 2);
    }

    /** @returns {number} how much it holds, in bytes */
    get byteLength() {
      return this.#words.byteLength;
    }

    /** @returns {boolean} whether nothing waits to be drawn */
    get isEmpty() {
      return this.#index === 0;
    }

    /** @returns {number} how many vertices it has, without those of the display */
    get vertices() {
      return this.#index / VERTEX_WORDS;
    }

    /**
     * A corner of the display, of 2 words: not to be mixed with the other vertices.
     * @param {number} x - on the canvas, from -32768 to 32767
     * @param {number} y
     * @param {number} u - in VRAM pixels
     * @param {number} v
     */
    addVertexDisp(x, y, u, v) {
      const words = this.#words, index = this.#index;
      words[index + 0] = (y << 16) | (x & 0xffff);
      words[index + 1] = (v << 16) | (u & 0xffff);
      this.#index = index + 2;
    }

    /**
     * A vertex of one colour.
     * @param {number} x - in VRAM pixels
     * @param {number} y
     * @param {number} c - the colour
     */
    addVertex(x, y, c) {
      const words = this.#words, index = this.#index;
      words[index + 0] = (c & 0xffffff) | 0x03000000;
      words[index + 1] = ((y * 16) << 16) | ((x * 16) & 0xffff);
      this.#index = index + VERTEX_WORDS;
    }

    /**
     * A vertex with its place in a texture.
     * @param {number} x - in VRAM pixels
     * @param {number} y
     * @param {number} c - the colour
     * @param {number} tm - the texture mode, and which texels to draw
     * @param {number} u
     * @param {number} v
     * @param {number} cx - where the CLUT is
     * @param {number} cy
     */
    addVertexUV(x, y, c, tm, u, v, cx, cy) {
      const words = this.#words, index = this.#index;
      const { tx, ty, twin } = machine.gpu;
      words[index + 0] = (c & 0xffffff) | (tm << 24);
      words[index + 1] = ((y * 16) << 16) | ((x * 16) & 0xffff);
      words[index + 2] = (v << 16) | (u & 0xffff);
      words[index + 3] = (cy << 16) | (cx & 0xffff);
      words[index + 4] = (ty << 16) | (tx & 0xffff);
      // Texture-window offsets only replace coordinate bits selected by the mask.
      words[index + 5] = (twin & 0xffff) | (twin & (twin << 16));
      this.#index = index + VERTEX_WORDS;
    }

    /**
     * Whether that many more vertices fit, twice: a semi-transparent primitive can be drawn in two passes.
     * @param {number} vertices
     * @returns {boolean}
     */
    canHold(vertices) {
      return this.#index + VERTEX_WORDS * vertices * 2 < this.#words.length;
    }

    /** Empties it. */
    reset() {
      this.#index = 0;
    }

    /** @returns {Uint32Array} the words of its vertices: the buffer's own, not a copy */
    view() {
      return this.#words.subarray(0, this.#index);
    }
  }

  return { VertexBuffer };
});

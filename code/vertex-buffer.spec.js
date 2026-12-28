mdlr('[test]enge:vertex-buffer', ({ include, test }) => {

  const { describe, it, expect, beforeEach } = test;
  const { rendererOf } = include('enge:psx:test-parts');
  const { machine } = include('enge:psx:state');
  const shared = { 'enge:psx:state': { machine } };
  machine.renderer = rendererOf();
  include('enge:psx:machine', shared);
  const { VertexBuffer } = include('enge:vertex-buffer', shared);
  const drawing = { primitiveId: 7 };
  const { VertexBuffer: VertexBuffer2 } = include('enge:webgl2:utils', { ...shared, '::inject': { drawing } });

  describe('the vertices of the WebGL and WebGPU renderers', { tags: ['@story(enge-s-vertex-buffers-are-classes-not-methods-added-to-typed)'] }, () => {

    let buffer;

    beforeEach(async () => {
      buffer = new VertexBuffer(24 * 8);
    });

    it('adds nothing to the arrays of the page', async () => {
      expect('addVertex' in Uint32Array.prototype).to.eql(false);
    });

    it('holds the colour and the place of a vertex, in 1/16 pixels', async () => {
      buffer.addVertex(-1, 2.5, 0xff123456);
      expect(buffer.vertices).to.eql(1);
      expect([...buffer.view()].slice(0, 2)).to.eql([0x03123456, 0x0028fff0]);
    });

    it('holds the place in a texture, and the texture page of the gpu', async () => {
      Object.assign(machine.gpu, { tx: 640, ty: 256, twin: 0 });
      buffer.addVertexUV(1, 1, 0x808080, 8, 3, 4, 16, 480);
      expect([...buffer.view()]).to.eql([0x08808080, 0x00100010, 0x00040003, 0x01e00010, 0x01000280, 0]);
    });

    it('has room for a primitive only when it can be drawn in two passes', async () => {
      expect(buffer.canHold(3)).to.eql(true);
      expect(buffer.canHold(4)).to.eql(false);
    });

    it('is empty after a reset', async () => {
      buffer.addVertexDisp(0, 0, 0, 0);
      expect(buffer.isEmpty).to.eql(false);
      buffer.reset();
      expect(buffer.isEmpty).to.eql(true);
      expect(buffer.view().length).to.eql(0);
    });
  });

  describe('the vertices of the WebGL2 renderer', { tags: ['@story(enge-s-vertex-buffers-are-classes-not-methods-added-to-typed)'] }, () => {

    /** @param {Uint8Array} bytes - of the vertices */
    const firstX = bytes => new DataView(bytes.buffer, bytes.byteOffset).getFloat32(0, true);

    it('has the first vertex first when it fills from the start', async () => {
      const buffer = new VertexBuffer2();
      buffer.addVertex(1, 0, 0, 0);
      buffer.addVertex(2, 0, 0, 0);
      expect(buffer.vertices).to.eql(2);
      expect(buffer.start).to.eql(0);
      expect(firstX(buffer.view())).to.eql(1);
    });

    it('has the last vertex first when it fills from the end', async () => {
      const buffer = new VertexBuffer2(true);
      buffer.addVertex(1, 0, 0, 0);
      buffer.addVertex(2, 0, 0, 0);
      expect(buffer.vertices).to.eql(2);
      expect(buffer.start).to.eql(buffer.bytes.length - 72);
      expect(firstX(buffer.view())).to.eql(2);
    });

    it('takes 28 bytes a vertex without the filter data, 36 with it', async () => {
      const buffer = new VertexBuffer2();
      buffer.setFiltered(false);
      buffer.addVertex(1, 0, 0, 0);
      expect(buffer.byteLength).to.eql(28);
      buffer.setFiltered(true);
      expect(buffer.vertices).to.eql(0);
      buffer.setPrimitive(1, 2, 3, 4, 5);
      buffer.addVertex(1, 0, 0, 0);
      expect(buffer.byteLength).to.eql(36);
      expect([...new Int16Array(buffer.view().buffer, 28, 4)]).to.eql([2, 3, 4, 5]);
    });
  });
});

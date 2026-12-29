mdlr('enge:psx:gpu', ({ include }) => {

  include('[decl]enge:psx:state');
  const { machine } = include('enge:psx:state');
  const { psx, cpu, ram, map16, renderer, nextPrimitive } = machine;
  const { hex } = include('enge:hex');

  const debugGame = machine.params.has('debug-game');
  let debugGpuCommandCount = 0;

  const [drawLine, drawTriangle, drawRectangle, setDrawAreaOF] = [renderer.drawLine, renderer.drawTriangle, renderer.drawRectangle, renderer.setDrawAreaOF].map(a => a.bind(renderer));

  /** @typedef {(data: PacketWords, size?: number) => void} PacketHandler - runs a GP0 command: its words, and of a polyline how many */

  const missing = new Set;
  /** @type {PacketHandler[]} by the command's first byte */
  const handlers = [];

  const dmaBuffer = new Int32Array(4096);
  // PGXP: per-word sub-pixel fraction for the polygon packet in dmaBuffer
  // (see pgxp.js). Renderers read it through gpu.pgxpFrac, which is only set
  // while a polygon packet with at least one precise vertex is being drawn.
  const dmaFrac = new Uint16Array(4096);
  // looked up once, on first use (the pgxp module loads after this one):
  // checking it per packet was a measurable cost per primitive
  let pgxpState = 0; // 0 not yet known, 1 off, 2 on
  const pgxpOn = () => (pgxpState || (pgxpState = (machine.pgxp?.enabled) ? 2 : 1)) === 2;

  // ?debug-pgxp: calls cb(wordIndex, word) for each vertex word of polygon packet
  // 0x20..0x3f. Layout: [cmd/color0, xy0, (uv0), (color1), xy1, (uv1), ...]
  const notePolygonVertices = (packetId, cb, data) => {
    const per = 1 + ((packetId & 0x04) ? 1 : 0) + ((packetId & 0x10) ? 1 : 0);
    const count = (packetId & 0x08) ? 4 : 3;
    for (let v = 0; v < count; ++v) { cb(1 + v * per, data[1 + v * per]); }
  };

  // The psx gives the first pixel of a span the start u/v without interpolation, gpus sample at the pixel
  // center. For flipped 2d sprites drawn as quads that samples one texel too far, compensate by adding one
  // to the flipped coordinate (same approach as duckstation/beetle-psx).
  /**
   * @param {PacketWords} data - the packet's words
   * @param {number} xy0 - word index of vertex 0
   * @param {number} xy1 - word index of vertex 1
   * @param {number} xy2 - word index of vertex 2
   * @param {number} uv0 - word index of the texture coordinate of vertex 0
   * @param {number} uv1 - word index of the texture coordinate of vertex 1
   * @param {number} uv2 - word index of the texture coordinate of vertex 2
   */
  const flippedQuad = (data, xy0, xy1, xy2, uv0, uv1, uv2) => {
    const x0 = (data[xy0] << 21) >> 21, y0 = (data[xy0] << 5) >> 21;
    const x1 = (data[xy1] << 21) >> 21, y1 = (data[xy1] << 5) >> 21;
    const x2 = (data[xy2] << 21) >> 21, y2 = (data[xy2] << 5) >> 21;
    const u0 = data[uv0] & 255, v0 = (data[uv0] >>> 8) & 255;
    const u1 = data[uv1] & 255, v1 = (data[uv1] >>> 8) & 255;
    const u2 = data[uv2] & 255, v2 = (data[uv2] >>> 8) & 255;

    gpu.quadU = gpu.quadV = 0;

    const xyArea = (x2 - x1) * (y0 - y2) - (y2 - y1) * (x0 - x2);
    const uvArea = (u1 - u0) * (v2 - v0) - (u2 - u0) * (v1 - v0);
    if (!xyArea || !uvArea) { return; }

    const sign = Math.sign(xyArea);
    const dudx = sign * -((y1 - y0) * u2 + (y2 - y1) * u0 + (y0 - y2) * u1);
    const dvdx = sign * -((y1 - y0) * v2 + (y2 - y1) * v0 + (y0 - y2) * v1);
    const dudy = sign * ((x1 - x0) * u2 + (x2 - x1) * u0 + (x0 - x2) * u1);
    const dvdy = sign * ((x1 - x0) * v2 + (x2 - x1) * v0 + (x0 - x2) * v1);

    if ((dudx < 0 && dudy === 0) || (dudy < 0 && dudx === 0)) { gpu.quadU = 1; }
    if ((dvdx < 0 && dvdy === 0) || (dvdy < 0 && dvdx === 0)) { gpu.quadV = 1; }
  }

  /**
   * @param {PacketWords} data - the packet's words
   * @param {() => void} cb - draws the packet; called twice for a semi-transparent textured one
   */
  const renderTexture = (data, cb) => {
    const packetId = data[0] >>> 24;

    if ((packetId & 6) === 6) {
      data[0] |= 0x80000000;
      cb();

      nextPrimitive(true);
      data[0] &= ~0x02000000;
      cb();
    }
    else {
      cb();
    }
  }

  // 0x00-0x1f (except 0x02) and 0xe0-0xff (except 0xe1-0xe6) are single word NOPs
  const packetSizes = [
    0x01, 0x01, 0x03, 0x01, 0x01, 0x01, 0x01, 0x01, 0x01, 0x01, 0x01, 0x01, 0x01, 0x01, 0x01, 0x01,
    0x01, 0x01, 0x01, 0x01, 0x01, 0x01, 0x01, 0x01, 0x01, 0x01, 0x01, 0x01, 0x01, 0x01, 0x01, 0x01,
    0x04, 0x04, 0x04, 0x04, 0x07, 0x07, 0x07, 0x07, 0x05, 0x05, 0x05, 0x05, 0x09, 0x09, 0x09, 0x09,
    0x06, 0x06, 0x06, 0x06, 0x09, 0x09, 0x09, 0x09, 0x08, 0x08, 0x08, 0x08, 0x0C, 0x0C, 0x0C, 0x0C,

    0x03, 0x03, 0x03, 0x03, 0x03, 0x03, 0x03, 0x03, 0x04, 0x04, 0x04, 0x04, 0x04, 0x04, 0x04, 0x04,
    0x04, 0x04, 0x04, 0x04, 0x04, 0x04, 0x04, 0x04, 0x05, 0x05, 0x05, 0x05, 0x05, 0x05, 0x05, 0x05,
    0x03, 0x03, 0x03, 0x03, 0x04, 0x04, 0x04, 0x04, 0x02, 0x02, 0x02, 0x02, 0x03, 0x03, 0x03, 0x03,
    0x02, 0x02, 0x02, 0x02, 0x03, 0x03, 0x03, 0x03, 0x02, 0x02, 0x02, 0x02, 0x03, 0x03, 0x03, 0x03,

    0x04, 0x04, 0x04, 0x04, 0x04, 0x04, 0x04, 0x04, 0x04, 0x04, 0x04, 0x04, 0x04, 0x04, 0x04, 0x04,
    0x04, 0x04, 0x04, 0x04, 0x04, 0x04, 0x04, 0x04, 0x04, 0x04, 0x04, 0x04, 0x04, 0x04, 0x04, 0x04,
    0x03, 0x03, 0x03, 0x03, 0x03, 0x03, 0x03, 0x03, 0x03, 0x03, 0x03, 0x03, 0x03, 0x03, 0x03, 0x03,
    0x03, 0x03, 0x03, 0x03, 0x03, 0x03, 0x03, 0x03, 0x03, 0x03, 0x03, 0x03, 0x03, 0x03, 0x03, 0x03,

    0x03, 0x03, 0x03, 0x03, 0x03, 0x03, 0x03, 0x03, 0x03, 0x03, 0x03, 0x03, 0x03, 0x03, 0x03, 0x03,
    0x03, 0x03, 0x03, 0x03, 0x03, 0x03, 0x03, 0x03, 0x03, 0x03, 0x03, 0x03, 0x03, 0x03, 0x03, 0x03,
    0x01, 0x01, 0x01, 0x01, 0x01, 0x01, 0x01, 0x01, 0x01, 0x01, 0x01, 0x01, 0x01, 0x01, 0x01, 0x01,
    0x01, 0x01, 0x01, 0x01, 0x01, 0x01, 0x01, 0x01, 0x01, 0x01, 0x01, 0x01, 0x01, 0x01, 0x01, 0x01
  ];

  const isPolyLine = packetId => (packetId & 0xe8) === 0x48;

  // the terminator is checked at the start of every vertex after the first one
  /**
   * @param {number} packetId - the poly-line's command byte
   * @param {number} index - word index in the packet
   * @param {number} value - the word
   * @returns {boolean}
   */
  const isPolyLineTerminator = (packetId, index, value) => {
    if (index < 2) { return false; }
    if ((packetId & 0x10) && (index & 1)) { return false; }
    return (value & 0xf000f000) === 0x50005000;
  }

  let dmaIndex = 0;

  // GP0 FIFO for words the CPU writes (DMA feeds the command buffer
  // directly). It holds FIFO_SIZE words, the documented 16; words written to
  // a full FIFO are lost. The GPU takes words from it while it is not
  // drawing: a line segment keeps it busy for its length in GPU cycles.
  // GPUSTAT.25 (DMA direction 1) drops well before the FIFO is full: nugget
  // measures it low after 11 words of a poly-line, with the command word and
  // two vertices taken, so once FIFO_REQUEST words wait, counting a word
  // FIFO_LATENCY cycles after its store.
  const FIFO_SIZE = 16;
  const FIFO_REQUEST = 6;
  const FIFO_LATENCY = 16;
  const fifo = [];          // [word, cycle it reaches the FIFO, ...]
  let drawingUntil = 0;     // the GPU draws until this cycle
  let drawCycles = 0;       // drawing time of the word just executed
  /** @returns {number} the CPU cycle count */
  const now = () => psx.clock;
  const queued = () => {
    let n = 0;
    for (let i = 1; i < fifo.length; i += 2) { if (fifo[i] + FIFO_LATENCY <= now()) { ++n; } }
    return n;
  };
  const busy = () => fifo.length > 0 || drawingUntil > now();
  // a line of dx by dy pixels: one pixel per GPU cycle (7/11 of a CPU cycle)
  /**
   * @param {number} a - vertex word of one end
   * @param {number} b - vertex word of the other end
   * @returns {number}
   */
  const lineCycles = (a, b) => {
    const dx = Math.abs(((a << 21) >> 21) - ((b << 21) >> 21));
    const dy = Math.abs(((a << 5) >> 21) - ((b << 5) >> 21));
    return Math.ceil(Math.max(dx, dy) * 7 / 11) + LINE_SETUP;
  };
  // per line, in CPU cycles; with FIFO_REQUEST and FIFO_LATENCY fitted to
  // nugget's gpu-dma-dreq poly-line cases (a 290-pixel segment takes about
  // four of the test's 56-64 cycle loop iterations; 45-55 pass)
  const LINE_SETUP = 50;

  // Drawing time of polygons, rectangles, fills and VRAM copies, after
  // DuckStation (gpu.cpp AddDrawTriangleTicks/AddDrawRectangleTicks and the
  // command handlers): setup time plus the pixels inside the drawing area,
  // in GPU ticks of half a CPU cycle (the GPU draws two pixels per clock).
  // GPUSTAT.26 stays low while the GPU draws; GPUSTAT.28 does not, so
  // libgpu sees "drawing, ready for a DMA block" (Dukes of Hazzard's
  // DrawSync(1) after DrawOTag waits for that).
  const POLY_SETUP = [46, 226, 334, 496, 82, 262, 370, 532]; // [quad][gouraud][textured]
  const RECT_SIZES = [0, 1, 8, 16];
  const MAX_WIDTH = 1024, MAX_HEIGHT = 512;
  const DMA_RUN_AHEAD = 4096; // CPU cycles, under 1% of a frame
  let renderCycles = 0;     // drawing time of the polygon/rectangle just executed
  let lineUntil = 0;        // a line drawn by the CPU's FIFO keeps GPUSTAT.28 low until here
  let drawStart = 0;        // when the GPU starts the last drawing command it took

  const clampX = x => Math.min(Math.max(x, gpu.drawAreaX1), gpu.drawAreaX2 + 1);
  const clampY = y => Math.min(Math.max(y, gpu.drawAreaY1), gpu.drawAreaY2 + 1);
  // 480i without drawing to the displayed field: every other line is skipped
  const skipsField = () => (gpu.status & 0x00480400) === 0x00480000;
  const semiOrMask = packetId => (packetId & 0x02) !== 0 || (gpu.status & 0x00001000) !== 0;

  /**
   * @param {number} packetId - the polygon's command byte
   * @param {number} a - vertex word
   * @param {number} b - vertex word
   * @param {number} c - vertex word
   * @returns {number}
   */
  const triangleTicks = (packetId, a, b, c) => {
    const ax = (a << 21) >> 21, ay = (a << 5) >> 21;
    const bx = (b << 21) >> 21, by = (b << 5) >> 21;
    const cx = (c << 21) >> 21, cy = (c << 5) >> 21;
    // too large to draw: the GPU skips it
    if (Math.max(ax, bx, cx) - Math.min(ax, bx, cx) >= MAX_WIDTH) { return 0; }
    if (Math.max(ay, by, cy) - Math.min(ay, by, cy) >= MAX_HEIGHT) { return 0; }
    const ox = gpu.drawOffsetX, oy = gpu.drawOffsetY;
    const x1 = clampX(ax + ox), y1 = clampY(ay + oy);
    const x2 = clampX(bx + ox), y2 = clampY(by + oy);
    const x3 = clampX(cx + ox), y3 = clampY(cy + oy);
    let pixels = Math.abs(((x1 * y2 + x2 * y3 + x3 * y1 - x1 * y3 - x2 * y1 - x3 * y2) / 2) | 0);
    if (packetId & 0x04) { pixels += pixels; }
    if (semiOrMask(packetId)) { pixels += (pixels + 1) >> 1; }
    if (skipsField()) { pixels >>= 1; }
    return pixels;
  };

  const rectangleTicks = (packetId, data) => {
    const textured = (packetId & 0x04) !== 0;
    const size = (packetId >>> 3) & 3;
    const xy = data[1];
    const x = ((xy << 21) >> 21) + gpu.drawOffsetX;
    const y = ((xy << 5) >> 21) + gpu.drawOffsetY;
    let w = RECT_SIZES[size], h = RECT_SIZES[size];
    if (!size) { const wh = data[textured ? 3 : 2]; w = wh & 0x3ff; h = (wh >>> 16) & 0x1ff; }
    const width = Math.max(0, clampX(x + w) - clampX(x));
    let height = Math.max(0, clampY(y + h) - clampY(y));
    let perRow = width;
    if (textured) {
      switch ((gpu.status >>> 7) & 3) {
        case 0: perRow += width; break;
        case 1:
          if (width > 128) { perRow += (width >>> 2) * 8; }
          else if (width * height > 2048) { perRow += (width >>> 2) * (4 * ((128 / width) | 0)); }
          else { perRow += width; }
          break;
        default:
          if (width > 128) { perRow += (width >>> 1) * 8; }
          else if (width * height > 1024) { perRow += (width >>> 2) * (8 * ((128 / width) | 0)); }
          else { perRow += width; }
          break;
      }
    }
    if (semiOrMask(packetId)) { perRow += (width + 1) >>> 1; }
    if (skipsField()) { height = Math.max(height >>> 1, 1); }
    return 16 + perRow * height;
  };

  // drawing time in CPU cycles of a complete command (lines excluded: see
  // lineCycles)
  const renderTime = (packetId, data) => {
    let ticks = 0;
    switch (packetId >>> 5) {
      case 0:
        if (packetId === 0x02) {
          const w = ((data[2] & 0x3ff) + 0xf) & ~0xf, h = (data[2] >>> 16) & 0x1ff;
          ticks = 46 + ((w >>> 3) + 9) * h;
        }
        break;
      case 1: { // polygon
        const textured = (packetId >>> 2) & 1, gouraud = (packetId >>> 4) & 1, quad = (packetId >>> 3) & 1;
        const stride = 1 + textured + gouraud;
        ticks = POLY_SETUP[(quad << 2) | (gouraud << 1) | textured];
        ticks += triangleTicks(packetId, data[1], data[1 + stride], data[1 + 2 * stride]);
        if (quad) { ticks += triangleTicks(packetId, data[1 + stride], data[1 + 2 * stride], data[1 + 3 * stride]); }
        break;
      }
      case 3: // rectangle
        ticks = rectangleTicks(packetId, data);
        break;
      case 4: { // VRAM to VRAM copy
        const wh = data[3];
        ticks = 2 * (((wh - 1) & 0x3ff) + 1) * ((((wh >>> 16) - 1) & 0x1ff) + 1);
        break;
      }
    }
    return ticks > 0 ? Math.max((ticks + 1) >> 1, 1) : 0;
  };

  // a drawing command from DMA: the GPU starts it once the previous one is drawn
  const addRenderTime = cycles => {
    if (!cycles) { return; }
    drawStart = Math.max(drawingUntil, now());
    drawingUntil = drawStart + cycles;
  };

  // run the FIFO up to now; all of it with `flush` (DMA and resets)
  const sync = flush => {
    while (fifo.length) {
      const at = Math.max(fifo[1], drawingUntil);
      if (!flush && at > now()) { break; }
      const word = fifo.shift(); fifo.shift();
      drawCycles = 0;
      renderCycles = 0;
      execute(word);
      drawingUntil = at + drawCycles + renderCycles;
      if (drawCycles) { lineUntil = drawingUntil; }
      if (renderCycles) { drawStart = at; }
    }
    if (flush) { drawingUntil = lineUntil = 0; }
  };
  let allowTextureDisable = 0; // GP1(09h)

  /** @param {number} data - a GP0 word */
  const execute = data => {
    if (debugGame && debugGpuCommandCount < 64) {
      console.debug('[GPU] GP0', `0x${(data >>> 0).toString(16).padStart(8, '0')}`);
      debugGpuCommandCount++;
    }
    if (gpu.imageWrite) { imageWord(data); }
    else if (dmaIndex > 0 && isPolyLine(dmaBuffer[0] >>> 24)) { polyLineWord(data); }
    else { packetWord(data); }
  };

  // two pixels of a VRAM transfer
  const imageWord = data => {
    gpu.img.buffer[gpu.img.index++] = (data >>> 0) & 0xffff;
    if (--gpu.transferTotal <= 0) { gpu.imgTransferComplete(gpu.img); return; }

    gpu.img.buffer[gpu.img.index++] = (data >>> 16) & 0xffff;
    if (--gpu.transferTotal <= 0) { gpu.imgTransferComplete(gpu.img); }
  };

  // a word of a poly-line after its command
  const polyLineWord = data => {
    const packetId = dmaBuffer[0] >>> 24;
    if (isPolyLineTerminator(packetId, dmaIndex, data) || dmaIndex === dmaBuffer.length) {
      nextPrimitive();
      handlers[packetId].call(gpu, dmaBuffer, dmaIndex);
      dmaIndex = 0;
      gpu.commandDone();
      return;
    }
    // a vertex after the first ends a segment (gouraud: odd words)
    const gouraud = (packetId & 0x10) !== 0;
    if (gouraud ? (dmaIndex & 1) && dmaIndex >= 3 : dmaIndex >= 2) {
      drawCycles += lineCycles(dmaBuffer[dmaIndex - (gouraud ? 2 : 1)], data);
    }
    dmaBuffer[dmaIndex++] = data;
  };

  // a word of any other packet, which is drawn with its last one
  const packetWord = data => {
    dmaBuffer[dmaIndex++] = data;
    if (dmaIndex === 1) { gpu.packetSize = packetSizes[data >>> 24]; }
    if (dmaIndex !== gpu.packetSize) { return; }

    const packetId = dmaBuffer[0] >>> 24;
    if (isPolygon(packetId) && pgxpOn() && machine.pgxp.debug) { machine.pgxp.noteDirect((packetId & 0x08) ? 4 : 3); }
    nextPrimitive();
    handlers[packetId].call(gpu, dmaBuffer);
    if ((packetId & 0xe8) === 0x40) { drawCycles += lineCycles(dmaBuffer[1], dmaBuffer[(packetId & 0x10) ? 3 : 2]); }
    else { renderCycles += renderTime(packetId, dmaBuffer); }
    dmaIndex = 0;
    gpu.commandDone();
  };

  const isPolygon = packetId => (packetId >= 0x20) && (packetId < 0x40);

  // The walk of a display list (dmaLinkedListStep): where the next word is, how many the node still
  // has, and how many have gone. Kept here for the functions below, as a walk makes no objects.
  let listAddr = 0;
  let listLeft = 0;
  let listWords = 0;

  const nextListWord = () => {
    const word = ram.getInt32(listAddr, true);
    listAddr += 4; --listLeft; ++listWords;
    return word;
  };

  // skips the rest of the node
  const listInvalid = (header, word) => {
    const packetId = word >>> 24;
    if (!missing.has(packetId)) {
      missing.add(packetId);
      console.warn('invalid packetId:', hex(packetId, 2), hex(header), hex(word));
    }
    listWords += listLeft;
    listLeft = 0;
  };

  const listPolyLine = packetId => {
    let i = 0;
    for (; i < 4096; ++i) {
      const value = nextListWord();
      if (isPolyLineTerminator(packetId, i, value)) { break; }
      dmaBuffer[i] = value;
    }
    if (listLeft < 0) { return; } // a packet running past its node is dropped
    nextPrimitive();
    handlers[packetId].call(gpu, dmaBuffer, i);
    gpu.updated = true;
  };

  const listPacket = packetId => {
    // polygons may carry PGXP sub-pixel vertex positions
    const precise = isPolygon(packetId) && pgxpOn();
    const packetAddr = listAddr;
    const size = packetSizes[packetId];
    let anyFrac = 0;
    for (let i = 0; i < size; ++i) {
      const at = listAddr;
      dmaBuffer[i] = nextListWord();
      if (precise) { anyFrac |= (dmaFrac[i] = machine.pgxp.fracAt(at, dmaBuffer[i])); }
    }
    if (listLeft < 0) { return; } // a packet running past its node is dropped
    if (precise && machine.pgxp.debug) { notePolygonVertices(packetId, (i, word) => machine.pgxp.noteVertex(packetAddr + 4 * i, word, dmaFrac[i]), dmaBuffer); }
    nextPrimitive();
    gpu.pgxpFrac = anyFrac ? dmaFrac : null;
    handlers[packetId].call(gpu, dmaBuffer, 0);
    gpu.pgxpFrac = null;
    if ((packetId & 0xe0) !== 0x40) { addRenderTime(renderTime(packetId, dmaBuffer)); }
    gpu.updated = true;
  };

  /**
   * Sends a node's words to GP0.
   * @param {number} node - its address
   * @returns {number} its header
   */
  const walkListNode = node => {
    const header = ram.getInt32(node, true);
    listAddr = (node + 4) & 0x001ffffc;
    listLeft = header >>> 24;
    ++listWords;
    while (listLeft > 0) {
      // GP0(A0h) inside the list: following words are pixel data (DR_LOAD)
      if (gpu.imageWrite) { gpu.wr32r1810(nextListWord()); continue; }
      const word = ram.getInt32(listAddr, true) >>> 0;
      const packetId = word >>> 24;
      if (packetSizes[packetId] === 0) { listInvalid(header, word); }
      else if (isPolyLine(packetId)) { listPolyLine(packetId); }
      else { listPacket(packetId); }
    }
    return header;
  };

  // GPUSTAT.13 is the interlace field (1 when not interlaced), .31 the
  // odd field while it is being displayed (0 during the vertical blank)
  const updateField = (interlaced, oddField) => {
    if (interlaced) {
      if (oddField) { gpu.status = (gpu.status & ~0x80002000) | (gpu.inVBlank ? 0 : 0x80000000); }
      else { gpu.status = (gpu.status | 0x2000) & 0x7fffffff; }
      return;
    }
    gpu.status |= 0x2000;
    const oddLine = gpu.hline + (gpu.frame & 1); // toggle even/odd on every frame
    if ((oddLine & 1) === 1) { gpu.status |= 0x80000000; }
    else { gpu.status &= 0x7fffffff; }
  };

  const endFrame = () => {
    const frameUpdated = gpu.updated;
    if (gpu.updated) { ++gpu.internalFrame; }
    gpu.updated = false;
    // a display range without a vertical blank still interrupts once a frame
    if (!gpu.vblankIrqRaised) { cpu.raiseIrq(0x0001); }
    gpu.vblankIrqRaised = false;
    gpu.hline = 0;
    ++gpu.frame;
    if (debugGame && (gpu.frame % 60) === 0) {
      console.debug('[GPU] frame', JSON.stringify({
        frame: gpu.frame,
        internalFrame: gpu.internalFrame,
        updated: frameUpdated,
        status: `0x${(gpu.status >>> 0).toString(16)}`,
        display: gpu.getDisplayArea()
      }));
    }
  };

  let gpu = {
    dispB: 256,
    dispL: 0,
    dispR: 0,
    dispT: 16,
    dispX: 0,
    dispY: 0,
    dispW: 0,
    drawAreaX1: 0,
    drawAreaX2: 0,
    drawAreaY1: 0,
    drawAreaY2: 0,
    drawOffsetX: 0,
    drawOffsetY: 0,
    heights: [1, 2, 1, 2],
    hline: 0,
    /** @type {Uint16Array | null} - the sub-pixel fractions of the packet being drawn, by word; null when it has none */
    pgxpFrac: null,
    img: { w: 0, h: 0, x: 0, y: 0, index: 0, pixelCount: 0, buffer: new Uint16Array(1024 * 512) },
    info: new Uint32Array(16),
    maxheights: [240, 480, 256, 512],
    maxwidths: [256, 368, 320, 368, 512, 368, 640, 368],
    packetSize: 0,
    // GP0 words are pixel data for GP0(A0h) rather than commands. Kept apart
    // from GPUSTAT: bit 28 (ready to receive DMA block) stays set while the
    // GPU waits for those words, since they usually arrive by DMA2.
    imageWrite: false,
    result: 2,
    status: 0x14802000,
    tp: 0,
    transferTotal: 0,
    twin: 0,
    tx: 0,
    txflip: 0,
    ty: 0,
    tyflip: 0,
    quadU: 0,
    quadV: 0,
    widths: [10, 7, 8, 7, 5, 7, 4, 7],
    frame: 0,
    internalFrame: 0,
    updated: false,

    cyclesToDotClock: function (cycles) {
      switch ((gpu.status >> 16) & 7) {
        case 0: return +(cycles * 11.0 / 7.0 / 10.0);
        case 1: return +(cycles * 11.0 / 7.0 / 7.0);
        case 2: return +(cycles * 11.0 / 7.0 / 8.0);
        case 3: return +(cycles * 11.0 / 7.0 / 7.0);
        case 4: return +(cycles * 11.0 / 7.0 / 5.0);
        case 5: return +(cycles * 11.0 / 7.0 / 7.0);
        case 6: return +(cycles * 11.0 / 7.0 / 4.0);
        case 7: return +(cycles * 11.0 / 7.0 / 7.0);
      }
    },

    getDisplayArea: function () {
      if ((gpu.status >> 20) & 1) {
        var t = gpu.dispT % 256; var b = Math.min(gpu.dispB, 314);
      }
      else {
        var t = gpu.dispT % 240; var b = Math.min(gpu.dispB, 263);
      }
      var dispH = b - t;
      var dispW = gpu.dispR - gpu.dispL;

      var maxwidth = gpu.maxwidths[(gpu.status >> 16) & 7];
      var width = dispW / gpu.widths[(gpu.status >> 16) & 7];
      width = Math.min(maxwidth, (width + 2) & ~3);

      var maxheight = gpu.maxheights[(gpu.status >> 19) & 3];
      var height = gpu.heights[(gpu.status >> 19) & 3] * dispH;
      height = Math.min(maxheight, height);

      return { x: gpu.dispX, y: gpu.dispY, w: width, h: height };
    },

    /** @param {number} scanline */
    onScanLine: function (scanline) {
      gpu.hline = scanline;
      let interlaced = gpu.status & (1 << 22);
      let PAL = ((gpu.status >> 20) & 1) ? true : false;
      let vsync = PAL ? 314 : 263;
      let halfheight = (gpu.dispB - gpu.dispT) >> 1;
      let center = PAL ? 163 : 136;
      const vblankend = Math.max(center - halfheight, 0);
      const vblankbegin = Math.min(center + halfheight, vsync);

      // the vertical blank as GP1(07h) sets it (and as the root counters
      // gate on it); the VBlank IRQ is raised as it starts
      const inVBlank = (scanline < gpu.dispT) || (scanline >= gpu.dispB);
      if (inVBlank && !gpu.inVBlank) {
        cpu.raiseIrq(0x0001);
        gpu.vblankIrqRaised = true;
      }
      gpu.inVBlank = inVBlank;

      // odd/even field, changing two lines before the frame ends (measured)
      updateField(interlaced, ((gpu.frame + (scanline >= vsync - 2 ? 1 : 0)) & 1) === 1);

      if (gpu.hline === vblankbegin) { renderer.onVBlankBegin(); }
      if (gpu.hline === vblankend) { renderer.onVBlankEnd(); }
      if (!interlaced && ((gpu.hline >= vblankbegin) || (gpu.hline < vblankend))) {
        // always even during vlbank.
        gpu.status &= 0x7fffffff;
      }
      if (++gpu.hline >= vsync) { endFrame(); }
    },

    rd32r1810: function () {
      sync(false);
      if (gpu.status & 0x08000000) {
        // GPUREAD shares the VRAM read cursor with DMA. FFIX reads the
        // resource header here before transferring the remaining data by DMA.
        const low = gpu.img.buffer[gpu.img.index++] & 0xffff;
        const high = gpu.img.buffer[gpu.img.index++] & 0xffff;
        gpu.result = (low | (high << 16)) >>> 0;
        gpu.transferTotal -= 2;
        if (gpu.transferTotal <= 0) { gpu.status &= ~0x08000000; }
      }
      return gpu.result;
    },

    rd32r1814: function () {
      // bit 26 (ready to receive cmd word) is clear while GP0(A0h) takes its
      // pixel words; bit 28 (ready to receive DMA block) is clear while
      // GP0(C0h) has VRAM data waiting in GPUREAD (bit 27).
      // Both are also clear while the GPU has words queued or is drawing, and
      // bit 26 while a command is incomplete.
      sync(false);
      // Drawing a polygon or rectangle keeps bit 26 low but not bit 28.
      const reading = (gpu.status & 0x08000000) !== 0;
      const idle = !busy();
      const accepts = fifo.length === 0 && lineUntil <= now();
      let status = gpu.status & ~0x16000000;
      if (!gpu.imageWrite && idle && !(dmaIndex > 0 && isPolyLine(dmaBuffer[0] >>> 24))) { status |= 0x04000000; }
      if (!reading && accepts && gpu.dmaBlockReady()) { status |= 0x10000000; }
      // bit 25 (DMA request) depends on the DMA direction: off 0, FIFO 1,
      // CPU to GP0 = bit 28, GPUREAD to CPU = bit 27
      let request = 0;
      switch ((status >>> 29) & 3) {
        case 1: request = queued() < FIFO_REQUEST ? 1 : 0; break;
        case 2: request = (status >>> 28) & 1; break;
        case 3: request = (status >>> 27) & 1; break;
      }
      return status | (request << 25);
    },

    // GPUSTAT.28 (ready for a DMA block) drops after the command word of a
    // polygon or a line (poly-lines included) and stays low until the
    // command is complete
    dmaBlockReady: () => !(dmaIndex > 0 && (dmaBuffer[0] >>> 24) >= 0x20 && (dmaBuffer[0] >>> 24) < 0x60),

    // a DMA waiting for GPUSTAT.28: called once the current command is done
    /** @type {(() => void) | null} */
    dreqWaiter: null,
    commandDone: () => {
      if (!gpu.dreqWaiter) { return; }
      const waiter = gpu.dreqWaiter;
      gpu.dreqWaiter = null;
      waiter();
    },

    // GP0 from DMA and from the emulator itself: straight to the command
    // buffer, after the words the CPU queued
    /** @param {number} data - a GP0 word */
    wr32r1810: data => {
      if (fifo.length) { sync(true); }
      renderCycles = 0;
      execute(data);
      addRenderTime(renderCycles);
    },

    // when the GPU starts the last drawing command it was given: a DMA to
    // the GPU (16-word FIFO) cannot move on, or complete, before that
    drawStartAt: () => drawStart,

    // GP0 written by the CPU
    /** @param {number} data - the word */
    cpuWriteGP0: data => {
      sync(false);
      if (fifo.length >> 1 >= FIFO_SIZE) { return; } // full: the word is lost
      fifo.push(data, now());
      sync(false);
    },

    /** @param {number} data - a GP1 word */
    wr32r1814: data => {
      if (debugGame && debugGpuCommandCount < 128) {
        console.debug('[GPU] GP1', `0x${(data >>> 0).toString(16).padStart(8, '0')}`);
        debugGpuCommandCount++;
      }
      switch (data >>> 24) {
        case 0x00: gpu.status = 0x14820000;
          fifo.length = 0; drawingUntil = lineUntil = drawStart = 0;
          gpu.imageWrite = false;
          dmaIndex = 0;
          allowTextureDisable = 0;
          /*
            GP1(01h)      ;clear fifo
            GP1(02h)      ;ack irq (0)
            GP1(03h)      ;display off (1)
            GP1(04h)      ;dma off (0)
            GP1(05h)      ;display address (0)
            GP1(06h)      ;display x1,x2 (x1=200h, x2=200h+256*10)
            GP1(07h)      ;display y1,y2 (y1=010h, y2=010h+240)
            GP1(08h)      ;display mode 320x200 NTSC (0)
            GP0(E1h..E6h) ;rendering attributes (0)
          */

          gpu.dispL = 512;
          gpu.dispR = 512 + 2560;
          gpu.dispW = 320;
          gpu.dispT = 16;
          gpu.dispB = 256;
          gpu.dispX = 0;
          gpu.dispY = 0;
          gpu.pcktE1([0]);
          gpu.pcktE2([0]);
          gpu.pcktE3([0]);
          gpu.pcktE4([0]);
          gpu.pcktE5([0]);
          gpu.pcktE6([0]);
          renderer.updateDrawArea?.call(renderer);
          break;
        // reset command buffer: drop a pending primitive and end any VRAM
        // transfer; the DMA direction (bits 29-30) is left alone
        case 0x01: gpu.imageWrite = false;
          fifo.length = 0; drawingUntil = lineUntil = drawStart = 0;
          gpu.status &= ~0x08000000;
          gpu.transferTotal = 0;
          dmaIndex = 0;
          break;
        case 0x02: gpu.status &= ~0x01000000; // acknowledge the GPU IRQ
          break;
        case 0x03: gpu.status &= 0xFF7FFFFF;
          gpu.status |= ((data & 0x01) << 0x17);
          break;
        case 0x04: gpu.status &= 0x9FFFFFFF;
          gpu.status |= ((data & 0x03) << 0x1D);
          break;
        case 0x05: gpu.dispX = (data >> 0) & 0x3FF;
          gpu.dispY = (data >> 10) & 0x1FF;
          break;
        case 0x06: gpu.dispL = (data >> 0) & 0xFFF;
          gpu.dispR = (data >> 12) & 0xFFF;
          var dispW = gpu.dispR - gpu.dispL;

          var maxwidth = gpu.maxwidths[(gpu.status >> 16) & 7];
          var width = dispW / gpu.widths[(gpu.status >> 16) & 7];
          gpu.dispW = Math.min(maxwidth, (width + 2) & ~3);
          break;
        case 0x07: gpu.dispT = (data >> 0) & 0x3FF;
          gpu.dispB = (data >> 10) & 0x3FF;
          if (gpu.dispB < gpu.dispT) { gpu.dispB += 288; }
          break;
        case 0x08:
          gpu.status &= 0xFF80FFFF;
          gpu.status |= ((data & 0x3F) << 0x11);
          gpu.status |= ((data & 0x40) ? 0x010000 : 0x000000);
          break;
        case 0x09: allowTextureDisable = data & 1;
          break;
        case 0x10:
          gpu.result = gpu.info[data & 0xf];
          break;
        case 0x40: break; // ???
        default: console.warn('gpu.cmnd' + hex(data >>> 24, 2));
      }
      // gpu.updateTexturePage();
    },

    /** @param {PacketWords} data */
    invalidPacketHandler: data => {
      // abort('gpu.' + gpu.getPacketHandlerName(data));
    },

    updateTexturePage: function (bitfield) {
      // polygon texpage: bits 0-8 to GPUSTAT 0-8, texture disable (bit 11) to
      // GPUSTAT 15 only while GP1(09h) allows it
      if (bitfield !== undefined) {
        gpu.status = (gpu.status & ~0x1ff) | (bitfield & 0x1ff);
        if (allowTextureDisable) { gpu.status = (gpu.status & ~0x8000) | ((bitfield & 0x800) << 4); }
      }

      gpu.tx = ((gpu.status >>> 0) & 15) << 6;
      gpu.ty = ((gpu.status >>> 4) & 1) << 8;
      gpu.tp = ((gpu.status >>> 7) & 3);
      switch (gpu.tp) {
        case 0: gpu.tx <<= 2; break;
        case 1: gpu.tx <<= 1; break;
        case 2: gpu.tx <<= 0; break;
        case 3: gpu.tx <<= 0; break;
      }
    },

    /** @param {PacketWords} data */
    pckt00: data => {
      // intentionally left blank
    },

    // Interrupt request: sets GPUSTAT.24 and raises IRQ1 until GP1(02h)
    /** @param {PacketWords} data */
    pckt1F: data => {
      if (gpu.status & 0x01000000) { return; }
      gpu.status |= 0x01000000;
      cpu.raiseIrq(0x0002);
    },

    // Clear Cache
    /** @param {PacketWords} data */
    pckt01: data => {
      gpu.status &= ~0x08000000;
    },

    // Framebuffer Rectangle draw
    /** @param {PacketWords} data */
    pckt02: data => {
      renderer.fillRectangle(data);
    },

    /** @param {PacketWords} data */
    pckt03: data => {
      // intentionally left blank
    },
    /** @param {PacketWords} data */
    pckt04: data => {
      // intentionally left blank
    },
    /** @param {PacketWords} data */
    pckt05: data => {
      // intentionally left blank
    },
    /** @param {PacketWords} data */
    pckt08: data => {
      // intentionally left blank
    },
    /** @param {PacketWords} data */
    pckt09: data => {
      // intentionally left blank
    },

    /** @param {PacketWords} data */
    pckt0D: data => {
      // intentionally left blank
    },

    // Monochrome 3 point polygon
    /** @param {PacketWords} data */
    pckt20: data => {
      drawTriangle(data, 0, 1, 0, 2, 0, 3);
    },

    // Textured 3 point polygon
    /** @param {PacketWords} data */
    pckt24: data => {
      gpu.updateTexturePage(data[4] >>> 16);

      renderTexture(data, () => {
        drawTriangle(data, 0, 1, 0, 3, 0, 5, gpu.tx, gpu.ty, 2, 4, 6, data[2] >>> 16);
      });
    },

    // Monochrome 4 point polygon
    /** @param {PacketWords} data */
    pckt28: data => {
      drawTriangle(data, 0, 1, 0, 2, 0, 3);
      drawTriangle(data, 0, 2, 0, 3, 0, 4);
    },

    // Textured 4 point polygon
    /** @param {PacketWords} data */
    pckt2C: data => {
      gpu.updateTexturePage(data[4] >>> 16);

      flippedQuad(data, 1, 3, 5, 2, 4, 6);
      renderTexture(data, () => {
        drawTriangle(data, 0, 1, 0, 3, 0, 5, gpu.tx, gpu.ty, 2, 4, 6, data[2] >>> 16);
        drawTriangle(data, 0, 3, 0, 5, 0, 7, gpu.tx, gpu.ty, 4, 6, 8, data[2] >>> 16);
      });
      gpu.quadU = gpu.quadV = 0;
    },

    // Gradated 3 point polygon
    /** @param {PacketWords} data */
    pckt30: data => {
      drawTriangle(data, 0, 1, 2, 3, 4, 5);
    },

    // Gradated textured 3 point polygon
    /** @param {PacketWords} data */
    pckt34: data => {
      gpu.updateTexturePage(data[5] >>> 16);

      renderTexture(data, () => {
        drawTriangle(data, 0, 1, 3, 4, 6, 7, gpu.tx, gpu.ty, 2, 5, 8, data[2] >>> 16);
      });
    },

    // Gradated 4 point polygon
    /** @param {PacketWords} data */
    pckt38: data => {
      drawTriangle(data, 0, 1, 2, 3, 4, 5);
      drawTriangle(data, 2, 3, 4, 5, 6, 7);
    },

    // Gradated textured 4 point polygon
    /** @param {PacketWords} data */
    pckt3C: data => {
      gpu.updateTexturePage(data[5] >>> 16);

      flippedQuad(data, 1, 4, 7, 2, 5, 8);
      renderTexture(data, () => {
        drawTriangle(data, 0, 1, 3, 4, 6, 7, gpu.tx, gpu.ty, 2, 5, 8, data[2] >>> 16);
        drawTriangle(data, 3, 4, 6, 7, 9, 10, gpu.tx, gpu.ty, 5, 8, 11, data[2] >>> 16);
      });
      gpu.quadU = gpu.quadV = 0;
    },

    // Monochrome line
    /** @param {PacketWords} data */
    pckt40: data => {
      drawLine(data, 0, 1, 0, 2);
    },

    // Monochrome polyline
    /**
     * @param {PacketWords} data
     * @param {number} size - how many words the polyline has
     */
    pckt48: function (data, size) {
      for (var i = 2; i < size; i += 1) {
        drawLine(data, 0, i - 1, 0, i);
      }
    },

    // Gradated line
    /** @param {PacketWords} data */
    pckt50: data => {
      drawLine(data, 0, 1, 2, 3);
    },

    // Gradated polyline
    /**
     * @param {PacketWords} data
     * @param {number} size - how many words the polyline has
     */
    pckt58: function (data, size) {
      for (var i = 3; i < size; i += 2) {
        drawLine(data, i - 3, i - 2, i - 1, i);
      }
    },

    // Rectangle
    /** @param {PacketWords} data */
    pckt60: data => {
      drawRectangle([data[0], data[1], data[2]], 0, 0, 0 >>> 0);
    },

    // Sprite
    /** @param {PacketWords} data */
    pckt64: data => {
      const tx = (data[2] >>> 0) & 255;
      const ty = (data[2] >>> 8) & 255;

      renderTexture(data, () => {
        drawRectangle([data[0], data[1], data[3]], tx, ty, data[2] >>> 16);
      });
    },

    // Dot
    /** @param {PacketWords} data */
    pckt68: data => {
      drawRectangle([data[0], data[1], 0x00010001], 0, 0, 0 >>> 0);
    },

    // 1*1 sprite
    /** @param {PacketWords} data */
    pckt6C: data => {
      const tx = (data[2] >>> 0) & 255;
      const ty = (data[2] >>> 8) & 255;

      renderTexture(data, () => {
        drawRectangle([data[0], data[1], 0x00010001], tx, ty, data[2] >>> 16);
      });
    },

    // 8*8 rectangle
    /** @param {PacketWords} data */
    pckt70: data => {
      drawRectangle([data[0], data[1], 0x00080008], 0, 0, 0 >>> 0);
    },

    // 8*8 sprite
    /** @param {PacketWords} data */
    pckt74: data => {
      const tx = (data[2] >>> 0) & 255;
      const ty = (data[2] >>> 8) & 255;

      renderTexture(data, () => {
        drawRectangle([data[0], data[1], 0x00080008], tx, ty, data[2] >>> 16);
      });
    },

    // 16*16 rectangle
    /** @param {PacketWords} data */
    pckt78: data => {
      drawRectangle([data[0], data[1], 0x00100010], 0, 0, 0 >>> 0);
    },

    // 16*16 sprite
    /** @param {PacketWords} data */
    pckt7C: data => {
      const tx = (data[2] >>> 0) & 255;
      const ty = (data[2] >>> 8) & 255;

      renderTexture(data, () => {
        drawRectangle([data[0], data[1], 0x00100010], tx, ty, data[2] >>> 16);
      });
    },

    // Move image in framebuffer
    /** @param {PacketWords} data */
    pckt80: data => {
      if (data[1] !== data[2]) {
        var sx = (data[1] >> 0);
        var sy = (data[1] >> 16);
        var dx = (data[2] >> 0);
        var dy = (data[2] >> 16);
        var w = (data[3] >> 0);
        var h = (data[3] >> 16);
        w = ((w - 1) & 0x3ff) + 1;
        h = ((h - 1) & 0x1ff) + 1;
        dx = (dx & 0x3ff);
        dy = (dy & 0x1ff);
        sx = (sx & 0x3ff);
        sy = (sy & 0x1ff);
        if (w * h) { renderer.moveImage(sx, sy, dx, dy, w, h); }
      }
    },

    // Send image to frame buffer
    /** @param {PacketWords} data */
    pcktA0: data => {
      gpu.imageWrite = true;
      var x = ((data[1] << 16) >>> 16);
      var y = ((data[1] << 0) >>> 16);
      var w = ((data[2] << 16) >>> 16);
      var h = ((data[2] << 0) >>> 16);

      gpu.img.w = ((w - 1) & 0x3ff) + 1;
      gpu.img.h = ((h - 1) & 0x1ff) + 1;
      gpu.img.x = (x & 0x3ff);
      gpu.img.y = (y & 0x1ff);
      gpu.img.index = 0;
      gpu.transferTotal = ((gpu.img.w * gpu.img.h) + 1) & ~1;
      gpu.img.pixelCount = gpu.transferTotal;
    },

    // Copy image from frame buffer
    /** @param {PacketWords} data */
    pcktC0: data => {
      gpu.status |= 0x08000000;
      var x = ((data[1] << 16) >>> 16);
      var y = ((data[1] << 0) >>> 16);
      var w = ((data[2] << 16) >>> 16);
      var h = ((data[2] << 0) >>> 16);

      gpu.img.w = ((w - 1) & 0x3ff) + 1;
      gpu.img.h = ((h - 1) & 0x1ff) + 1;
      gpu.img.x = (x & 0x3ff);
      gpu.img.y = (y & 0x1ff);
      gpu.img.index = 0;
      gpu.transferTotal = ((gpu.img.w * gpu.img.h) + 1) & ~1;
      gpu.img.pixelCount = gpu.transferTotal;

      renderer.loadImage(gpu.img.x, gpu.img.y, gpu.img.w, gpu.img.h, gpu.img.buffer);
    },

    // Draw mode setting
    /** @param {PacketWords} data */
    pcktE1: data => {
      // bits 0-10 to GPUSTAT 0-10; texture disable (bit 11) to GPUSTAT 15 only
      // while GP1(09h) allows it
      gpu.status = (gpu.status & 0xffff7800) | (data[0] & 0x7ff);
      if (allowTextureDisable) { gpu.status |= (data[0] & 0x800) << 4; }
      gpu.txflip = (data[0] >>> 12) & 1;
      gpu.tyflip = (data[0] >>> 13) & 1;
      gpu.updateTexturePage();
    },

    // Texture window setting
    /** @param {PacketWords} data */
    pcktE2: data => {
      gpu.info[2] = data[0] & 0x000fffff;

      var maskx = ((data[0] >> 0) & 0x1f) << 3;
      var masky = ((data[0] >> 5) & 0x1f) << 3;
      var offsx = ((data[0] >> 10) & 0x1f) << 3;
      var offsy = ((data[0] >> 15) & 0x1f) << 3;

      // Texcoord = (Texcoord AND (NOT (Mask*8))) OR ((Offset AND Mask)*8)
      const twin = (maskx << 0) + (masky << 8) + (offsx << 16) + (offsy << 24);
      gpu.twin = twin;

    },
    // Set drawing area top left
    /** @param {PacketWords} data */
    pcktE3: data => {
      gpu.info[3] = data[0] & 0x000fffff;
      gpu.drawAreaX1 = (data[0] << 22) >>> 22;
      gpu.drawAreaY1 = (data[0] << 12) >>> 22;

      renderer.setDrawAreaTL(gpu.drawAreaX1, gpu.drawAreaY1);
    },

    // Set drawing area bottom right
    /** @param {PacketWords} data */
    pcktE4: data => {
      gpu.info[4] = data[0] & 0x000fffff;

      gpu.drawAreaX2 = (data[0] << 22) >>> 22;
      gpu.drawAreaY2 = (data[0] << 12) >>> 22;

      renderer.setDrawAreaBR(gpu.drawAreaX2, gpu.drawAreaY2);
    },

    // Drawing offset
    /** @param {PacketWords} data */
    pcktE5: (data) => {
      gpu.info[5] = data[0] & 0x003fffff;

      const drawOffsetX = (data[0] << 21) >> 21;
      const drawOffsetY = (data[0] << 10) >> 21;

      gpu.drawOffsetX = drawOffsetX;
      gpu.drawOffsetY = drawOffsetY;
      setDrawAreaOF(drawOffsetX, drawOffsetY);
    },

    // Mask setting
    /** @param {PacketWords} data */
    pcktE6: data => {
      gpu.status &= 0xffffe7ff;
      gpu.status |= ((data[0] & 3) << 11);
    },

    /** @param {VramImage} img - the image that is complete: the GPU's own */
    imgTransferComplete: function (img) {
      renderer.storeImage(gpu.img);
      gpu.imageWrite = false;
    },

    /** @type {DmaTransfer} */
    dmaTransferMode0200: function (addr, blck) {
      if (!(addr & 0x007fffff)) { return 0x10; }
      var transferSize = (blck >> 16) * (blck & 0xFFFF) << 1;
      // games can park code in VRAM and read it back, so this must invalidate
      machine.clearCodeCache(addr, transferSize << 1);

      gpu.transferTotal -= transferSize;

      const img = gpu.img;
      while (--transferSize >= 0) {
        const data = gpu.img.buffer[img.index++];
        map16[(addr & 0x001fffff) >>> 1] = data;
        addr += 2;
      }

      if (gpu.transferTotal <= 0) {
        gpu.status &= ~0x08000000;
      }

      return (blck >> 16) * (blck & 0xFFFF);
    },

    // Block DMA to GP0: every word is a GP0 write, a command or the data of
    // a VRAM transfer in progress, as the CPU would write it.
    /** @type {DmaTransfer} */
    dmaTransferMode0201: function (addr, blck) {
      const total = (((blck >>> 16) || 0x10000) * ((blck & 0xffff) || 0x10000)) >>> 0;
      addr &= 0x001ffffc;
      for (let words = total; words > 0; --words) {
        gpu.wr32r1810(ram.getInt32(addr, true));
        addr = (addr + 4) & 0x001ffffc;
      }
      gpu.updated = true;
      return total;
    },

    // Linked-list DMA to GP0, a node at a time: walks nodes from `addr` until
    // the list ends (a link with bit 23 set), `budget` words have gone or the
    // GPU has fallen behind (drawing what it was sent), and
    // returns where it stopped: { next, words, done }, `next` being the node
    // to continue with, or the terminating link once done. Bits 0-1 of the
    // links are ignored; a list may loop forever, as on hardware.
    /**
     * @param {number} addr - the link to start at
     * @param {number} budget - how many words at most
     */
    dmaLinkedListStep: function (addr, budget) {
      if (fifo.length) { sync(true); }
      if (dmaIndex !== 0) { machine.abort('not implemented') }

      listWords = 0;
      let node = addr & 0x001ffffc;
      while (listWords < budget) {
        const header = walkListNode(node);
        if (header & 0x00800000) { return { next: header & 0x00ffffff, words: listWords, done: true }; }
        node = header & 0x001ffffc;
        // the FIFO fills up once the GPU falls behind the walk: stop here
        // and go on when it has caught up (see dma.js gpuPaced). Walking
        // DMA_RUN_AHEAD cycles ahead keeps the steps (events) few.
        if (drawStart > now() + listWords + DMA_RUN_AHEAD) { break; }
      }

      return { next: node, words: listWords, done: false };
    },

    // a whole list at once (at most 1M words): what the DMA controller does a
    // stretch at a time
    /** @param {number} addr - the list's first link */
    dmaTransferMode0401: function (addr) {
      let total = 0;
      for (;;) {
        const step = gpu.dmaLinkedListStep(addr, 0x100000 - total);
        total += step.words;
        if (step.done || total >= 0x100000) { return total; }
        addr = step.next;
      }
    },

    /**
     * @param {number} addr - the last link of the table to make
     * @param {number} blck - how many links
     */
    dmaLinkedListMode0002: function (addr, blck) {
      if (!addr) { return; }
      if ((addr & ~3) === 0) {
        //return (blck >> 16) * (blck & 0xFFFF);
        throw 43;
      }
      if (blck >= 0x10000) { machine.abort('unexpected blck size'); }
      if (blck === 0) { blck = 0x10000; }
      addr = addr & 0x001fffff;
      let transferSize = blck;

      while (--blck >= 1) {
        const next = (addr - 4) & 0x001fffff;
        ram.setInt32(addr, next, true);
        addr = next;
      }
      ram.setInt32(addr, 0x00ffffff, true);

      machine.clearCodeCache(addr, transferSize << 2);
      return transferSize;
    },
  }

  gpu.pckt21 = gpu.pckt20;
  gpu.pckt22 = gpu.pckt20;
  gpu.pckt23 = gpu.pckt20;

  gpu.pckt25 = gpu.pckt24;
  gpu.pckt26 = gpu.pckt24;
  gpu.pckt27 = gpu.pckt24;

  gpu.pckt29 = gpu.pckt28;
  gpu.pckt2A = gpu.pckt28;
  gpu.pckt2B = gpu.pckt28;

  gpu.pckt2D = gpu.pckt2C;
  gpu.pckt2E = gpu.pckt2C;
  gpu.pckt2F = gpu.pckt2C;

  gpu.pckt31 = gpu.pckt30;
  gpu.pckt32 = gpu.pckt30;
  gpu.pckt33 = gpu.pckt30;

  gpu.pckt35 = gpu.pckt34;
  gpu.pckt36 = gpu.pckt34;
  gpu.pckt37 = gpu.pckt34;

  gpu.pckt39 = gpu.pckt38;
  gpu.pckt3A = gpu.pckt38;
  gpu.pckt3B = gpu.pckt38;

  gpu.pckt3D = gpu.pckt3C;
  gpu.pckt3E = gpu.pckt3C;
  gpu.pckt3F = gpu.pckt3C;

  gpu.pckt41 = gpu.pckt40;
  gpu.pckt42 = gpu.pckt40;
  gpu.pckt43 = gpu.pckt40;
  gpu.pckt44 = gpu.pckt40;
  gpu.pckt45 = gpu.pckt40;
  gpu.pckt46 = gpu.pckt40;
  gpu.pckt47 = gpu.pckt40;

  gpu.pckt49 = gpu.pckt48;
  gpu.pckt4A = gpu.pckt48;
  gpu.pckt4B = gpu.pckt48;
  gpu.pckt4C = gpu.pckt48;
  gpu.pckt4D = gpu.pckt48;
  gpu.pckt4E = gpu.pckt48;
  gpu.pckt4F = gpu.pckt48;

  gpu.pckt51 = gpu.pckt50;
  gpu.pckt52 = gpu.pckt50;
  gpu.pckt53 = gpu.pckt50;
  gpu.pckt54 = gpu.pckt50;
  gpu.pckt55 = gpu.pckt50;
  gpu.pckt56 = gpu.pckt50;
  gpu.pckt57 = gpu.pckt50;

  gpu.pckt59 = gpu.pckt58;
  gpu.pckt5A = gpu.pckt58;
  gpu.pckt5B = gpu.pckt58;
  gpu.pckt5C = gpu.pckt58;
  gpu.pckt5D = gpu.pckt58;
  gpu.pckt5E = gpu.pckt58;
  gpu.pckt5F = gpu.pckt58;

  gpu.pckt61 = gpu.pckt60;
  gpu.pckt62 = gpu.pckt60;
  gpu.pckt63 = gpu.pckt60;

  gpu.pckt65 = gpu.pckt64;
  gpu.pckt66 = gpu.pckt64;
  gpu.pckt67 = gpu.pckt64;

  gpu.pckt69 = gpu.pckt68;
  gpu.pckt6A = gpu.pckt68;
  gpu.pckt6B = gpu.pckt68;

  gpu.pckt6D = gpu.pckt6C;
  gpu.pckt6E = gpu.pckt6C;
  gpu.pckt6F = gpu.pckt6C;

  gpu.pckt71 = gpu.pckt70;
  gpu.pckt72 = gpu.pckt70;
  gpu.pckt73 = gpu.pckt70;

  gpu.pckt75 = gpu.pckt74;
  gpu.pckt76 = gpu.pckt74;
  gpu.pckt77 = gpu.pckt74;

  gpu.pckt79 = gpu.pckt78;
  gpu.pckt7A = gpu.pckt78;
  gpu.pckt7B = gpu.pckt78;

  gpu.pckt7D = gpu.pckt7C;
  gpu.pckt7E = gpu.pckt7C;
  gpu.pckt7F = gpu.pckt7C;

  for (let i = 0; i < 256; ++i) {
    var packetHandlerName = 'pckt' + hex(i, 2).toUpperCase();
    handlers[i] = gpu[packetHandlerName] || gpu.invalidPacketHandler;
  }

  for (let i = 0x81; i <= 0x9f; ++i) {
    handlers[i] = gpu.pckt80;
  }
  for (let i = 0xA1; i <= 0xbf; ++i) {
    handlers[i] = gpu.pcktA0;
  }
  for (let i = 0xC1; i <= 0xdf; ++i) {
    handlers[i] = gpu.pcktC0;
  }

  gpu.info[7] = 2;
  gpu.info[8] = 0;

  return { gpu };
})

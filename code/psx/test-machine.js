mdlr('enge:psx:test-machine', ({ include }) => {

  // A complete emulated PlayStation for the specs: the same modules the
  // emulator page assembles (enge:psx), without a BIOS, a display or audio.
  //
  //   const m = createMachine();
  //   const { labels } = m.asm(0x80010000, `
  //     add:  jr    $ra
  //           addu  $v0, $a0, $a1
  //   `);
  //   m.call(labels.add, 1, 2).v0  // 3
  //
  // A machine has its own state (enge:psx:state), so several can run beside
  // each other.
  //
  // Exceptions: reaching the exception vector (80h, or the debug vector 40h)
  // calls m.onException with { from, cause, epc, sr, badvaddr }, records it in m.exceptions and returns from
  // the exception (rfe) to the address onException returns, or EPC + 4 by
  // default, like a minimal handler would. Set m.onException = null to run
  // whatever code is at 80h instead.
  //
  // Renderer: draws are dropped. VRAM uploads, readbacks, VRAM copies and
  // fills work on a CPU-side copy of VRAM, the way the WebGL renderer keeps
  // its VRAM mirror; rasterised pixels are not modelled.

  include('[decl]enge:psx:state');
  const { assemble } = include('enge:psx:test-asm');

  /** @typedef {ReturnType<typeof createRenderer>} TestRenderer - the renderer stub: VRAM on the CPU side, draws recorded */
  /**
   * @typedef {object} MachineOptions - how to build a test machine
   * @property {TestRenderer} [renderer] - the renderer to use instead of a new stub
   */

  /** @typedef {{ from: number, cause: number, epc: number, sr: number, badvaddr: number }} TestException - an exception the CPU took: where it came from, and cop0's registers then */
  const RETURN = 0x80000ff0;   // `call` returns here
  const IDLE = 0x80000f00;     // `idle` spins here, 16 cycles per pass
  const STACK = 0x801ffff0;

  const noop = () => { };

  const createRenderer = () => {
    const vram = new Uint16Array(1024 * 512);
    /**
     * @param {number} x
     * @param {number} y
     * @param {number} w
     * @param {number} h
     * @param {Uint16Array} buffer - gets the pixels, in rows of w
     */
    const copy = (x, y, w, h, buffer) => {
      let o = 0;
      for (let j = 0; j < h; ++j) {
        const row = ((y + j) & 511) * 1024;
        for (let i = 0; i < w; ++i) { buffer[o++] = vram[row + ((x + i) & 1023)]; }
      }
    };
    /**
     * @param {number} x
     * @param {number} y
     * @param {number} w
     * @param {number} h
     * @param {Uint16Array} buffer - the pixels, in rows of w
     */
    const paste = (x, y, w, h, buffer) => {
      let o = 0;
      for (let j = 0; j < h; ++j) {
        const row = ((y + j) & 511) * 1024;
        for (let i = 0; i < w; ++i) { vram[row + ((x + i) & 1023)] = buffer[o++]; }
      }
    };
    return {
      vram,
      fpsCounter: 0,
      fpsRenderCounter: 0,
      draws: [],
      loadImage: (x, y, w, h, buffer) => copy(x, y, w, h, buffer),
      storeImage: img => paste(img.x, img.y, img.w, img.h, img.buffer),
      moveImage(sx, sy, dx, dy, w, h) {
        const buffer = new Uint16Array(w * h);
        copy(sx, sy, w, h, buffer);
        paste(dx, dy, w, h, buffer);
      },
      // GP0(02h), as enge-webgl.js fillRectangle/clearVRAM do it
      /** @param {PacketWords} data - colour, xy and size */
      fillRectangle(data) {
        const x = (data[1] << 16 >> 16) & 0x3f0;
        const y = (data[1] >> 16) & 0x1ff;
        const w = ((((data[2] << 16) >>> 16) & 0x3ff) + 15) & ~15;
        const h = (data[2] >> 16) & 0x1ff;
        if (!w || !h) { return; }
        const c = data[0] & 0xf8f8f8;
        const pixel = (((c >>> 19) & 0x1f) << 10) | (((c >>> 11) & 0x1f) << 5) | ((c >>> 3) & 0x1f);
        paste(x, y, w, h, new Uint16Array(w * h).fill(pixel));
      },
      drawLine(...args) { this.draws.push(['line', ...args]); },
      drawRectangle(...args) { this.draws.push(['rectangle', ...args]); },
      drawTriangle(...args) { this.draws.push(['triangle', ...args]); },
      getVramState: () => new Uint16Array(vram),
      /** @param {Uint16Array} buffer */
      setVramState: buffer => vram.set(buffer),
      onVBlankBegin() { ++this.fpsCounter; },
      onVBlankEnd: noop,
      setDrawAreaTL: noop, setDrawAreaBR: noop, setDrawAreaOF: noop, updateDrawArea: noop,
      setMode: noop,
    };
  };

  /** @param {MachineOptions} [options] - how to build the machine */
  const createMachine = (options = {}) => {
    const { machine } = include('enge:psx:state');

    const tty = [];
    // BIOS calls reach trace() at A0h/B0h/C0h; keep putchar output
    machine.trace = (pc, fn) => {
      if ((pc === 0xa0 && fn === 0x3c) || (pc === 0xb0 && fn === 0x3d)) { tty.push(machine.cpu.gpr[4] & 0xff); }
    };
    machine.renderer = options.renderer || createRenderer();

    include('enge:psx:machine', { 'enge:psx:state': { machine } });

    const { PSX_SPEED, psx, cpu, ram, getCacheEntry, clearCodeCache } = machine;
    const vector = machine.vector = getCacheEntry(0x80);

    // --- the machine ------------------------------------------------------
    const phys = addr => (addr >>> 0) & 0x01ffffff;
    const ramIndex = addr => (addr >>> 0) & 0x001fffff;

    const m = {
      PSX_SPEED,
      RETURN,
      psx, cpu, ram,
      gpu: machine.gpu,
      gte: machine.gte,
      dma: machine.dma,
      spu: machine.spu,
      joy: machine.joy,
      renderer: machine.renderer,
      get clock() { return psx.clock; },
      tty: () => String.fromCharCode(...tty),

      // bus accesses as the CPU makes them (with their access time)
      /** @param {number} addr */
      read8: addr => machine.memRead8(phys(addr)),
      /** @param {number} addr */
      read16: addr => machine.memRead16(phys(addr)),
      /** @param {number} addr */
      read32: addr => machine.memRead32(phys(addr)),
      /**
       * @param {number} addr
       * @param {number} value
       */
      write8: (addr, value) => machine.memWrite8(phys(addr), value),
      /**
       * @param {number} addr
       * @param {number} value
       */
      write16: (addr, value) => machine.memWrite16(phys(addr), value),
      /**
       * @param {number} addr
       * @param {number} value
       */
      write32: (addr, value) => machine.memWrite32(phys(addr), value),

      // RAM without side effects or timing
      /** @param {number} addr */
      peek32: addr => ram.getUint32(ramIndex(addr), true),
      /** @param {number} addr */
      peek16: addr => ram.getUint16(ramIndex(addr), true),
      /** @param {number} addr */
      peek8: addr => ram.getUint8(ramIndex(addr)),
      /**
       * @param {number} addr
       * @param {number} value
       */
      poke32: (addr, value) => { ram.setUint32(ramIndex(addr), value >>> 0, true); clearCodeCache(ramIndex(addr), 4); },
      /**
       * @param {number} addr
       * @param {number} value
       */
      poke16: (addr, value) => { ram.setUint16(ramIndex(addr), value & 0xffff, true); clearCodeCache(ramIndex(addr) & ~3, 4); },
      /**
       * @param {number} addr
       * @param {number} value
       */
      poke8: (addr, value) => { ram.setUint8(ramIndex(addr), value & 0xff); clearCodeCache(ramIndex(addr) & ~3, 4); },

      /**
       * @param {number} addr - where in RAM
       * @param {number[]} words - the words to put there
       */
      load(addr, words) {
        const base = ramIndex(addr);
        words.forEach((word, i) => ram.setUint32(base + 4 * i, word >>> 0, true));
        clearCodeCache(base, 4 * words.length);
      },

      // assemble MIPS code at addr and load it; returns { labels, end, words }
      asm(addr, source) {
        const result = assemble(source, addr);
        m.load(addr, result.words);
        return result;
      },

      exceptions: [],
      /** @type {((exception: TestException) => number | undefined) | null | undefined} gives where to go on, EPC + 4 unless it does; null leaves exceptions to the code that runs */
      onException: undefined,

      // Run from pc until execution reaches `until` (block granularity) or
      // the cycle budget runs out (throws).
      run(pc, { until = RETURN, cycles = PSX_SPEED } = {}) {
        const stop = phys(until) < 0x00800000 ? ramIndex(until) : phys(until);
        const limit = psx.clock + cycles;
        let entry = getCacheEntry(pc >>> 0);
        const $ = psx;
        while (entry.pc !== stop) {
          entry = entry.code($);
          if ($.clock >= $.eventClock) { entry = $.handleEvents(entry); }
          if (entry === vector || entry.pc === 0x40) { entry = exception(entry); }
          if ($.clock > limit) {
            cpu.pc = entry.pc;
            throw new Error(`run: no return after ${cycles} cycles (pc ${entry.pc.toString(16)})`);
          }
        }
        cpu.pc = entry.pc;
        return m;
      },

      // Call the function at addr with up to four arguments; returns v0/v1.
      /**
       * @param {number} addr
       * @param {...(number | { until?: number, cycles?: number })} args - the arguments, and after them how to run it: as `run` takes it
       */
      call(addr, ...args) {
        const opts = (args.length && typeof args[args.length - 1] === 'object') ? args.pop() : {};
        args.forEach((value, i) => { cpu.gpr[4 + i] = value >> 0; });
        cpu.gpr[29] = STACK;
        cpu.gpr[31] = RETURN;
        cpu.clearLoadDelay();
        m.run(addr, { until: RETURN, ...opts });
        return { v0: cpu.gpr[2] >>> 0, v1: cpu.gpr[3] >>> 0 };
      },

      // Let `cycles` pass with the CPU spinning in a loop (events, DMA and
      // interrupts happen as they would).
      /** @param {number} cycles */
      idle(cycles) {
        const target = psx.clock + cycles;
        let entry = getCacheEntry(IDLE);
        const $ = psx;
        while ($.clock < target) {
          entry = entry.code($);
          if ($.clock >= $.eventClock) { entry = $.handleEvents(entry); }
          if (entry === vector || entry.pc === 0x40) { entry = exception(entry); }
        }
        cpu.pc = entry.pc;
        return m;
      },

      // Advance until predicate() is true or the budget runs out; returns the
      // cycles it took, or -1.
      /**
       * @param {() => boolean} predicate
       * @param {number} [cycles] - the budget
       * @param {number} [step] - cycles between two asks
       */
      idleUntil(predicate, cycles = PSX_SPEED, step = 16) {
        const start = psx.clock;
        while (!predicate()) {
          if (psx.clock - start > cycles) { return -1; }
          m.idle(step);
        }
        return psx.clock - start;
      },
    };

    const exception = entry => {
      if (m.onException === null) { return entry; }
      const ex = { from: entry.pc, cause: cpu.getCtrl(13) >>> 0, epc: cpu.epc >>> 0, sr: cpu.sr >>> 0, badvaddr: cpu.getCtrl(8) >>> 0 };
      m.exceptions.push(ex);
      const resume = m.onException ? m.onException(ex) : undefined;
      cpu.rfe();
      return getCacheEntry((resume ?? ex.epc + 4) >>> 0);
    };

    // the return and idle stubs: spin in place
    m.asm(RETURN, 'ret: b ret\n nop');
    m.asm(IDLE, `idle: ${'nop\n'.repeat(14)} b idle\n nop`);

    return m;
  };

  return { createMachine };
})

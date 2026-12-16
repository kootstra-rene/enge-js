/**
 * Stand-ins for parts of the machine, for a spec of one module: each is complete, as `[decl]enge:psx:state`
 * declares it, and does nothing but what the spec gives it. A spec of the machine as a whole uses
 * `enge:psx:test-machine`.
 */
mdlr('enge:psx:test-parts', ({ include }) => {

  include('[decl]enge:psx:state');

  const noop = () => { };

  /**
   * A clock that never runs an event.
   * @template T
   * @param {T} [more] - what the spec has of its own
   * @returns {Scheduler & T}
   */
  const schedulerOf = more => {
    const add = (clocks, cb) => ({ id: 0, active: false, clock: clocks, start: 0, cb });
    const same = event => event;
    return Object.assign({
      clock: 0, eventClock: 0,
      addEvent: add, setEvent: same, updateEvent: same, unsetEvent: same,
      eventCycles: () => 0,
      handleEvents: same,
      getState: () => ({}),
      setState: noop,
    }, more);
  };

  /**
   * A CPU with its registers, whose interrupts are only noted in `istat`.
   * @template T
   * @param {T} [more] - what the spec has of its own
   * @returns {Cpu & T}
   */
  const cpuOf = more => Object.assign({
    gpr: new Int32Array(32),
    cause: 0, epc: 0, sr: 0, hi: 0, lo: 0, pc: 0, istat: 0, imask: 0, dr: 0, dv: 0, forceWriteBits: 0,
    clearLoadDelay: noop,
    raiseIrq(mask) { this.istat |= mask; },
    setIrqLine: noop,
    getCtrl: () => 0,
    setCtrl: noop,
    rfe: noop,
    requestInterruptCheck: noop,
  }, more);

  /**
   * A renderer that draws nothing.
   * @template T
   * @param {T} [more] - what the spec has of its own
   * @returns {Renderer & T}
   */
  const rendererOf = more => Object.assign({
    fpsCounter: 0, fpsRenderCounter: 0,
    drawLine: noop, drawTriangle: noop, drawRectangle: noop, fillRectangle: noop,
    loadImage: noop, storeImage: noop, moveImage: noop,
    setDrawAreaTL: noop, setDrawAreaBR: noop, setDrawAreaOF: noop, updateDrawArea: noop,
    onVBlankBegin: noop, onVBlankEnd: noop, setMode: noop,
  }, more);

  return { schedulerOf, cpuOf, rendererOf };
});

/**
 * What the machine's modules share: the memory, and a place for each part of the machine (`MachineState`
 * of `[decl]enge:psx:state`).
 *
 * Every module that needs another part includes this one, and whoever puts a machine together includes it
 * once and injects that instance in all of them, as each include makes a new one:
 *
 * ```javascript
 * const { machine } = include('enge:psx:state');
 * const shared = { 'enge:psx:state': { machine } };
 * Object.assign(machine, include('enge:psx:core', shared));
 * ```
 *
 * A part that is there before a module is included can be taken once at its top (`const { psx } = machine`);
 * one that comes later, as the parts need each other, is read where it is used (`machine.spu`).
 */
mdlr('enge:psx:state', ({ include }) => {

  include('[decl]enge:psx:state');

  const map = new Int32Array(0x02000000 >> 2);

  /** @type {MachineState} */
  const machine = {
    PSX_SPEED: 44100 * 768, // 33868800 cycles
    params: new URLSearchParams(),
    logCompiler: false,

    map,
    map8: new Int8Array(map.buffer),
    map16: new Int16Array(map.buffer),
    ram: new DataView(map.buffer, 0, 2 * 1024 * 1024),
    rom: new DataView(map.buffer, 0x01c00000, 512 * 1024),
    codeWords: new Uint8Array(0x00200000 >>> 2),

    context: { timeStamp: 0, realtime: 0, emutime: 0, counter: 0 },

    // what the page gives; without one, these do
    abort: (...args) => { throw new Error(`abort: ${args.join(' ')}`); },
    trace: () => { },
    saveMemoryCard: () => { },
    openAudio: null,
    settings: null,
    renderer: null,
    nextPrimitive: () => { },

    // the parts, as enge:psx:machine puts them in
    psx: null,
    cpu: null,
    cpuException: null,
    cpuInterrupt: null,
    joy: null,
    cdr: null,
    mdc: null,
    gpu: null,
    gte: null,
    pgxp: null,
    pgxpMemFrac: null,
    pgxpGprFrac: null,
    dma: null,
    memRead8: null,
    memRead16: null,
    memRead32: null,
    memWrite8: null,
    memWrite16: null,
    memWrite32: null,
    getCacheEntry: null,
    clearCodeCache: () => { },
    invalidateCodeWord: null,
    recompile: null,
    vector: null,
    spu: null,
    xa2flt: null,
    xa2pcm: null,
    stall: null,
  };

  return { machine };
});

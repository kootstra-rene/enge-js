mdlr('enge:psx:stall', ({ include }) => {

  include('[decl]enge:psx:state');
  const { machine } = include('enge:psx:state');
  const { psx, cpu, map } = machine;

  // ?debug-stall: detects when the CPU keeps running the same few blocks
  // (a wait loop) and prints a report of what the loop does and which
  // memory and hardware registers it reads, with the values it gets back.
  //
  // Detection is per animation frame: the set of executed block addresses
  // is tracked, and when no new block shows up for STABLE_FRAMES frames
  // while the set stays small, the next CAPTURE_FRAMES frames are recorded
  // with wrapped memRead*/memWrite* accessors (recompiled code holds them, so
  // it is compiled again when they change), and the report is printed to the
  // console once per stall.
  //
  // ?debug-stall=N watches loops of up to N blocks (default 48): a game
  // waiting for the CD-ROM often also runs its VSync and CD interrupt
  // handlers every frame. Two events on the document, sent from DevTools as
  //   document.dispatchEvent(new Event('enge:stall-status'))
  // ask for more: `enge:stall-status` logs how many blocks ran in the last
  // frame, and `enge:stall-capture` records the next frames and prints the
  // report whatever the detector thinks (for a hang it misses).

  /** @typedef {{ entry: CacheEntry, count: number }} BlockCount - a block and how often it ran */
  /**
   * @typedef {object} Access - the accesses to one address with one size
   * @property {number} addr - the masked address
   * @property {number} size - the access size in bits: 8, 16 or 32
   * @property {number} count - how often it was accessed
   * @property {Map<number, number>} values - the values seen, with how often each
   */

  const { params } = machine;
  /** @type {boolean} */
  const enabled = params.has('debug-stall');

  const asked = parseInt(params.get('debug-stall'), 10);
  const MAX_BLOCKS = asked > 0 ? asked : 48;
  const STABLE_FRAMES = 120;   // ~2 seconds at 60 fps
  const CAPTURE_FRAMES = 30;
  const MAX_VALUES = 6;

  /**
   * @param {number} v - the value
   * @param {number} [n] - the number of digits
   * @returns {string}
   */
  const hex = (v, n = 8) => (v >>> 0).toString(16).padStart(n, '0');

  // ---------------------------------------------------------------------------
  // addresses
  // ---------------------------------------------------------------------------

  // masked (& 0x01ffffff) address -> CPU address as a game would write it
  /**
   * @param {number} addr - a masked address
   * @returns {number}
   */
  const cpuAddress = (addr) => {
    addr >>>= 0;
    if (addr < 0x00800000) { return (0x80000000 | addr) >>> 0; }
    if (addr >= 0x01c00000 && addr < 0x01c80000) { return (0xbfc00000 + (addr - 0x01c00000)) >>> 0; }
    return (0x1e000000 + addr) >>> 0; // 0x01801070 -> 0x1f801070
  };

  const DMA_NAMES = ['MDECin', 'MDECout', 'GPU', 'CDROM', 'SPU', 'PIO', 'OTC'];
  /** @type {Object<number, string>} */
  const IO_NAMES = {
    0x1040: 'JOY_DATA', 0x1044: 'JOY_STAT', 0x1048: 'JOY_MODE', 0x104a: 'JOY_CTRL', 0x104e: 'JOY_BAUD',
    0x1070: 'I_STAT', 0x1074: 'I_MASK',
    0x10f0: 'DPCR', 0x10f4: 'DICR',
    0x1800: 'CD_STATUS', 0x1801: 'CD_1801', 0x1802: 'CD_1802', 0x1803: 'CD_1803',
    0x1810: 'GPUREAD/GP0', 0x1814: 'GPUSTAT/GP1', 0x1820: 'MDEC_DATA', 0x1824: 'MDEC_STATUS',
    0x1d88: 'SPU_KON', 0x1d8a: 'SPU_KON_HI', 0x1d8c: 'SPU_KOFF', 0x1d8e: 'SPU_KOFF_HI',
    0x1d9c: 'SPU_ENDX', 0x1d9e: 'SPU_ENDX_HI', 0x1da4: 'SPU_IRQ_ADDR', 0x1da6: 'SPU_XFER_ADDR',
    0x1da8: 'SPU_FIFO', 0x1daa: 'SPUCNT', 0x1dac: 'SPU_XFER_CTRL', 0x1dae: 'SPUSTAT',
    0x1db0: 'SPU_CD_VOL_L', 0x1db2: 'SPU_CD_VOL_R',
  };

  /**
   * @param {number} addr - a masked address
   * @returns {string} the name of the memory or register there
   */
  const ioName = (addr) => {
    if (addr < 0x00800000) { return 'RAM'; }
    if (addr >= 0x01800000 && addr < 0x01800400) { return 'scratchpad'; }
    if (addr >= 0x01c00000 && addr < 0x01c80000) { return 'BIOS'; }
    if (addr < 0x01801000 || addr >= 0x01802000) { return ''; }
    const reg = addr & 0x3fff;
    if (IO_NAMES[reg]) { return IO_NAMES[reg]; }
    if (reg >= 0x1080 && reg < 0x10f0) {
      const ch = (reg - 0x1080) >> 4;
      return `DMA${ch}_${['MADR', 'BCR', 'CHCR', '?'][(reg >> 2) & 3]} (${DMA_NAMES[ch]})`;
    }
    if (reg >= 0x1100 && reg < 0x1130) {
      return `TIMER${(reg - 0x1100) >> 4}_${['COUNT', 'MODE', 'TARGET', '?'][(reg >> 2) & 3]}`;
    }
    if (reg >= 0x1c00 && reg < 0x1d80) { return `SPU_VOICE${(reg - 0x1c00) >> 4}+${hex(reg & 15, 1)}`; }
    if (reg >= 0x1c00 && reg < 0x2000) { return 'SPU'; }
    return 'IO';
  };

  // ---------------------------------------------------------------------------
  // MIPS-I disassembler (R3000A + COP0 + GTE)
  // ---------------------------------------------------------------------------

  const REG = ['zero', 'at', 'v0', 'v1', 'a0', 'a1', 'a2', 'a3', 't0', 't1', 't2', 't3', 't4', 't5', 't6', 't7',
    's0', 's1', 's2', 's3', 's4', 's5', 's6', 's7', 't8', 't9', 'k0', 'k1', 'gp', 'sp', 'fp', 'ra'];
  const COP0 = { 3: 'bpc', 5: 'bda', 6: 'jumpdest', 7: 'dcic', 8: 'badvaddr', 9: 'bdam', 11: 'bpcm', 12: 'sr', 13: 'cause', 14: 'epc', 15: 'prid' };
  const GTE_CMD = { 0x01: 'rtps', 0x06: 'nclip', 0x0c: 'op', 0x10: 'dpcs', 0x11: 'intpl', 0x12: 'mvmva', 0x13: 'ncds', 0x14: 'cdp',
    0x16: 'ncdt', 0x1b: 'nccs', 0x1c: 'cc', 0x1e: 'ncs', 0x20: 'nct', 0x28: 'sqr', 0x29: 'dcpl', 0x2a: 'dpct', 0x2d: 'avsz3',
    0x2e: 'avsz4', 0x30: 'rtpt', 0x3d: 'gpf', 0x3e: 'gpl', 0x3f: 'ncct' };
  const SPECIAL = { 0x00: 'sll', 0x02: 'srl', 0x03: 'sra', 0x04: 'sllv', 0x06: 'srlv', 0x07: 'srav', 0x08: 'jr', 0x09: 'jalr',
    0x0c: 'syscall', 0x0d: 'break', 0x10: 'mfhi', 0x11: 'mthi', 0x12: 'mflo', 0x13: 'mtlo', 0x18: 'mult', 0x19: 'multu',
    0x1a: 'div', 0x1b: 'divu', 0x20: 'add', 0x21: 'addu', 0x22: 'sub', 0x23: 'subu', 0x24: 'and', 0x25: 'or',
    0x26: 'xor', 0x27: 'nor', 0x2a: 'slt', 0x2b: 'sltu' };
  const IMM = { 0x08: 'addi', 0x09: 'addiu', 0x0a: 'slti', 0x0b: 'sltiu', 0x0c: 'andi', 0x0d: 'ori', 0x0e: 'xori' };
  const MEM = { 0x20: 'lb', 0x21: 'lh', 0x22: 'lwl', 0x23: 'lw', 0x24: 'lbu', 0x25: 'lhu', 0x26: 'lwr',
    0x28: 'sb', 0x29: 'sh', 0x2a: 'swl', 0x2b: 'sw', 0x2e: 'swr', 0x32: 'lwc2', 0x3a: 'swc2' };
  const BRANCH = { 0x04: 'beq', 0x05: 'bne', 0x06: 'blez', 0x07: 'bgtz' };
  const REGIMM = { 0x00: 'bltz', 0x01: 'bgez', 0x10: 'bltzal', 0x11: 'bgezal' };

  const imm16 = (w) => (w << 16) >> 16;
  const shex = (v) => (v < 0 ? '-0x' + (-v).toString(16) : '0x' + v.toString(16));

  const R = (r) => REG[r];
  // the fields of an instruction word
  const opOf = (w) => w >>> 26;
  const rsOf = (w) => (w >>> 21) & 31;
  const rtOf = (w) => (w >>> 16) & 31;
  const rdOf = (w) => (w >>> 11) & 31;
  const fnOf = (w) => w & 63;

  /**
   * @typedef {object} Disassembly - an instruction as the report shows it
   * @property {string} text
   * @property {boolean} [jump] - always goes elsewhere
   * @property {number} [branch] - where it goes to
   * @property {{ base: number, offset: number, store: boolean }} [mem] - a load's or store's address
   */

  // Each gives undefined for a word that is no instruction of its group.

  /**
   * The operands of the instructions with opcode 0, by function code.
   * @param {number} w
   * @param {string} name - the instruction's
   * @returns {string}
   */
  const specialText = (w, name) => {
    const fn = fnOf(w), rs = R(rsOf(w)), rt = R(rtOf(w)), rd = R(rdOf(w));
    if (fn <= 0x03) { return `${name} ${rd}, ${rt}, ${(w >>> 6) & 31}`; }
    if (fn <= 0x07) { return `${name} ${rd}, ${rt}, ${rs}`; }
    switch (fn) {
      case 0x08: return `jr ${rs}`;
      case 0x09: return rdOf(w) === 31 ? `jalr ${rs}` : `jalr ${rd}, ${rs}`;
      case 0x0c: case 0x0d: return `${name} 0x${((w >>> 6) & 0xfffff).toString(16)}`;
      case 0x10: case 0x12: return `${name} ${rd}`;
      case 0x11: case 0x13: return `${name} ${rs}`;
      case 0x18: case 0x19: case 0x1a: case 0x1b: return `${name} ${rs}, ${rt}`;
      default: return `${name} ${rd}, ${rs}, ${rt}`;
    }
  };
  /**
   * @param {number} w - the word
   * @returns {Disassembly | undefined}
   */
  const disasmSpecial = (w) => {
    const fn = fnOf(w), name = SPECIAL[fn];
    if (!name) { return undefined; }
    const text = specialText(w, name);
    if (fn === 0x08 || fn === 0x09) { return { text, jump: true }; }
    return fn === 0x0c || fn === 0x0d ? { text, jump: fn === 0x0c } : { text };
  };

  /**
   * @param {number} w - the word
   * @returns {Disassembly | undefined}
   */
  const disasmCop0 = (w) => {
    const name = COP0[rdOf(w)] || '$' + rdOf(w);
    switch (rsOf(w)) {
      case 0x00: return { text: `mfc0 ${R(rtOf(w))}, ${name}` };
      case 0x04: return { text: `mtc0 ${R(rtOf(w))}, ${name}` };
      case 0x10: return fnOf(w) === 0x10 ? { text: 'rfe' } : undefined;
      default: return undefined;
    }
  };

  const COP2_MOVE = { 0x00: 'mfc2', 0x02: 'cfc2', 0x04: 'mtc2', 0x06: 'ctc2' };
  /**
   * @param {number} w - the word
   * @returns {Disassembly | undefined}
   */
  const disasmCop2 = (w) => {
    if (rsOf(w) & 0x10) {
      const cmd = w & 0x01ffffff;
      return { text: `${GTE_CMD[cmd & 0x3f] || 'cop2'} 0x${cmd.toString(16)}` };
    }
    const move = COP2_MOVE[rsOf(w)];
    return move && { text: `${move} ${R(rtOf(w))}, $${rdOf(w)}` };
  };

  /**
   * @param {number} w - the word
   * @param {number} pc - its address
   * @returns {Disassembly | undefined}
   */
  const disasmBranch = (w, pc) => {
    const op = opOf(w), rs = rsOf(w), rt = rtOf(w);
    const target = (pc + 4 + imm16(w) * 4) >>> 0;
    switch (op) {
      case 0x01: return REGIMM[rt] && { text: `${REGIMM[rt]} ${R(rs)}, 0x${hex(target)}`, branch: target };
      case 0x02: case 0x03: {
        const t = (((pc + 4) & 0xf0000000) | ((w & 0x03ffffff) << 2)) >>> 0;
        return { text: `${op === 2 ? 'j' : 'jal'} 0x${hex(t)}`, branch: t, jump: true };
      }
      case 0x04: case 0x05:
        if (op === 0x04 && rs === 0 && rt === 0) { return { text: `b 0x${hex(target)}`, branch: target, jump: true }; }
        return { text: `${BRANCH[op]} ${R(rs)}, ${R(rt)}, 0x${hex(target)}`, branch: target };
      case 0x06: case 0x07: return { text: `${BRANCH[op]} ${R(rs)}, 0x${hex(target)}`, branch: target };
      default: return undefined;
    }
  };

  /**
   * @param {number} w - the word
   * @returns {Disassembly | undefined}
   */
  const disasmImmediate = (w) => {
    const op = opOf(w), rt = rtOf(w), imm = imm16(w);
    if (op === 0x0f) { return { text: `lui ${R(rt)}, 0x${(w & 0xffff).toString(16)}` }; }
    if (IMM[op]) {
      const value = op >= 0x0c ? '0x' + (w & 0xffff).toString(16) : shex(imm);
      return { text: `${IMM[op]} ${R(rt)}, ${R(rsOf(w))}, ${value}` };
    }
    if (!MEM[op]) { return undefined; }
    const reg = (op === 0x32 || op === 0x3a) ? '$' + rt : R(rt);
    return { text: `${MEM[op]} ${reg}, ${shex(imm)}(${R(rsOf(w))})`, mem: { base: rsOf(w), offset: imm, store: op >= 0x28 } };
  };

  /**
   * @param {number} op - its opcode
   * @param {number} w - the word
   * @param {number} pc - its address
   * @returns {Disassembly | undefined}
   */
  const disasmGroup = (op, w, pc) => {
    switch (op) {
      case 0x00: return disasmSpecial(w);
      case 0x10: return disasmCop0(w);
      case 0x12: return disasmCop2(w);
      default: return disasmBranch(w, pc) ?? disasmImmediate(w);
    }
  };

  /**
   * @param {number} word
   * @param {number} pc - its address
   * @returns {Disassembly} with the base register and offset of a load or store, so callers can show the effective address
   */
  const disasm = (word, pc) => {
    const w = word >>> 0;
    if (w === 0) { return { text: 'nop' }; }
    const known = disasmGroup(opOf(w), w, pc);
    return known ?? { text: `.word 0x${hex(w)}` };
  };

  // ---------------------------------------------------------------------------
  // detection and capture
  // ---------------------------------------------------------------------------

  /** @type {Map<number, BlockCount>} */
  let frameBlocks = new Map();
  let watch = new Set();
  let quietFrames = 0;
  let reported = false;
  let capturing = 0;
  /** @type {Map<number, BlockCount>} */
  let captureBlocks = new Map();
  /** @type {Map<number, Access>} */
  let reads = new Map();
  /** @type {Map<number, Access>} */
  let writes = new Map();
  /** @typedef {'memRead8' | 'memRead16' | 'memRead32' | 'memWrite8' | 'memWrite16' | 'memWrite32'} AccessorName - a memory access of the machine */

  /** @type {{ [name: string]: MemoryRead | MemoryWrite | null } | null} - the machine's own accesses while a capture has taken their place */
  let original = null;
  let lastReport = '';
  let manual = false;        // the capture was asked for (enge:stall-capture)
  let lastFrameBlocks = 0;   // distinct blocks run in the last frame

  /**
   * @param {Map<number, Access>} table - reads or writes
   * @param {number} addr - the masked address
   * @param {number} size - the access size in bits
   * @param {number} value - the value read or written
   */
  const note = (table, addr, size, value) => {
    const key = (addr >>> 0) * 4 + (size >> 3); // keeps 8/16/32-bit accesses apart
    let e = table.get(key);
    if (!e) { table.set(key, e = { addr: addr >>> 0, size, count: 0, values: new Map() }); }
    ++e.count;
    if (e.values.size < MAX_VALUES || e.values.has(value)) { e.values.set(value, (e.values.get(value) || 0) + 1); }
  };

  /** @type {[AccessorName, number, boolean][]} - each with its size in bits, and whether it writes */
  const ACCESSORS = [['memRead8', 8, false], ['memRead16', 16, false], ['memRead32', 32, false],
    ['memWrite8', 8, true], ['memWrite16', 16, true], ['memWrite32', 32, true]];

  const startCapture = () => {
    original = {};
    for (const [name, size, store] of ACCESSORS) {
      const fn = original[name] = machine[name];
      if (typeof fn !== 'function') { continue; }
      machine[name] = store
        ? (addr, value) => { note(writes, addr, size, value >>> 0); return fn(addr, value); }
        : (addr) => { const value = fn(addr); note(reads, addr, size, value >>> 0); return value; };
    }
    machine.recompile();
    captureBlocks = new Map();
    reads = new Map();
    writes = new Map();
    capturing = CAPTURE_FRAMES;
  };

  const stopCapture = () => {
    for (const [name] of ACCESSORS) { if (original && original[name]) { machine[name] = original[name]; } }
    machine.recompile();
    original = null;
    capturing = 0;
  };

  /**
   * @param {CacheEntry} entry - the block
   * @returns {[number, number][]} the block's addresses and instruction words
   */
  const blockWords = (entry) => {
    const pc = entry.pc >>> 0;
    const words = [];
    const end = entry.end && entry.end > pc ? Math.min(entry.end, pc + 4 * 64) : pc + 4 * 64;
    let delaySlot = false;
    for (let a = pc; a < end; a += 4) {
      const word = map[a >>> 2] >>> 0;
      words.push([a, word]);
      if (delaySlot) { break; }
      const d = disasm(word, cpuAddress(a));
      if (!entry.end && (d.branch !== undefined || d.jump)) { delaySlot = true; }
    }
    return words;
  };

  /**
   * @param {Access} e - the accesses
   * @returns {string}
   */
  const formatValues = (e) => [...e.values.entries()]
    .sort((a, b) => b[1] - a[1])
    .map(([v, n]) => `0x${hex(v, e.size >> 2)}${e.values.size > 1 ? ` x${n}` : ''}`)
    .join(', ') + (e.values.size >= MAX_VALUES ? ', ...' : '');

  // every hardware register access (a rare one can matter most), then the
  // busiest RAM addresses
  /**
   * @param {number} count - how often over the capture
   * @returns {string}
   */
  const perFrame = count => (count / CAPTURE_FRAMES).toFixed(count < 10 * CAPTURE_FRAMES ? 2 : 0);
  /**
   * @param {number} addr - a masked address
   * @returns {boolean}
   */
  const isIo = addr => addr >= 0x01801000 && addr < 0x01803000;
  const formatAccesses = (title, table) => {
    const all = [...table.values()].sort((a, b) => b.count - a.count);
    const rows = [...all.filter(e => isIo(e.addr)), ...all.filter(e => !isIo(e.addr)).slice(0, 24)];
    if (!rows.length) { return [`${title}: none`]; }
    return [`${title} (address, size, name, count/frame, values seen):`, ...rows.map(e =>
      `  0x${hex(cpuAddress(e.addr))}  ${String(e.size).padStart(2)}  ${ioName(e.addr).padEnd(22)} ${perFrame(e.count).padStart(7)}  ${formatValues(e)}`)];
  };

  const buildReport = () => {
    const g = cpu.gpr;
    const lines = [];
    lines.push(manual
      ? `[STALL] captured on request: ${captureBlocks.size} block(s) ran in ${CAPTURE_FRAMES} frames`
      : `[STALL] the CPU has been running the same ${watch.size} block(s) for ${STABLE_FRAMES + CAPTURE_FRAMES} frames`);
    lines.push(`pc=0x${hex(cpu.pc)} ra=0x${hex(g[31])} sp=0x${hex(g[29])} sr=0x${hex(cpu.sr)} cause=0x${hex(cpu.cause)} epc=0x${hex(cpu.epc)}`);
    lines.push(`i_stat=0x${hex(cpu.istat, 3)} i_mask=0x${hex(cpu.imask, 3)} gpustat=0x${hex(machine.gpu?.status ?? 0)} clock=${Math.round(psx.clock)}`);
    lines.push('gpr: ' + REG.map((n, i) => `${n}=${hex(g[i])}`).join(' '));
    lines.push('');
    lines.push(...formatAccesses('reads', reads));
    lines.push('');
    lines.push(...formatAccesses('writes', writes));
    lines.push('');

    const hot = [...captureBlocks.entries()].sort((a, b) => b[1].count - a[1].count).slice(0, manual ? 24 : 12);
    lines.push('hot blocks (address, calls/frame):');
    for (const [, { entry, count }] of hot) {
      lines.push(`  block 0x${hex(cpuAddress(entry.pc))}  ${(count / CAPTURE_FRAMES).toFixed(0)}/frame`);
      for (const [a, word] of blockWords(entry)) {
        const d = disasm(word, cpuAddress(a));
        let comment = '';
        if (d.mem) {
          const ea = ((g[d.mem.base] + d.mem.offset) & 0x01ffffff) >>> 0;
          const name = ioName(ea);
          comment = `  ; [0x${hex(cpuAddress(ea))}]${name && name !== 'RAM' ? ' ' + name : ''}`;
        }
        lines.push(`    ${hex(cpuAddress(a))}: ${hex(word)}  ${d.text}${comment}`);
      }
    }
    lines.push('');
    lines.push('Effective addresses use the register values at the time of the report.');
    return lines.join('\n');
  };

  // the capture is over: its report, in the console and from stall.report()
  const finishCapture = () => {
    stopCapture();
    lastReport = buildReport();
    console.warn(lastReport);
    reported = true;
    manual = false;
  };

  // the blocks of this frame join those watched while the loop stays the same; a loop
  // that changed starts the watch again
  const followLoop = () => {
    let fresh = 0;
    for (const pc of frameBlocks.keys()) { if (!watch.has(pc)) { ++fresh; } }
    if (frameBlocks.size === 0) {
      return; // nothing ran this frame, keep the current state
    }
    if (watch.size + fresh <= MAX_BLOCKS) {
      for (const pc of frameBlocks.keys()) { watch.add(pc); }
      quietFrames = fresh ? 0 : quietFrames + 1;
      if (fresh) { reported = false; } // the loop changed: a later stall gets its own report
      return;
    }
    watch = frameBlocks.size <= MAX_BLOCKS ? new Set(frameBlocks.keys()) : new Set();
    quietFrames = 0;
    reported = false;
  };

  const stall = {
    enabled,
    disasm,

    // called for every block the main loop runs (only when enabled)
    /** @param {CacheEntry} entry - the block about to run */
    block: (entry) => {
      const e = frameBlocks.get(entry.pc);
      if (e) { ++e.count; }
      else { frameBlocks.set(entry.pc, { entry, count: 1 }); }
      if (capturing) {
        const c = captureBlocks.get(entry.pc);
        if (c) { ++c.count; }
        else { captureBlocks.set(entry.pc, { entry, count: 1 }); }
      }
    },

    // called once per animation frame (only when enabled)
    endFrame: () => {
      if (capturing) {
        if (--capturing === 0) { finishCapture(); }
        frameBlocks = new Map();
        return;
      }
      followLoop();
      lastFrameBlocks = frameBlocks.size;
      frameBlocks = new Map();

      if (!reported && quietFrames >= STABLE_FRAMES && watch.size) { startCapture(); }
    },

    report: () => lastReport,

    // record the next CAPTURE_FRAMES frames and report them, stalled or not
    capture: () => {
      if (capturing) { return 'already capturing'; }
      manual = true;
      frameBlocks = new Map();
      startCapture();
      return `capturing ${CAPTURE_FRAMES} frames; the report follows in the console`;
    },

    status: () => ({ blocksLastFrame: lastFrameBlocks, watching: watch.size, quietFrames, maxBlocks: MAX_BLOCKS, stableFrames: STABLE_FRAMES }),
  };

  return { stall };
})

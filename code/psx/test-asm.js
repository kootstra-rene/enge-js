mdlr('enge:psx:test-asm', () => {

  /** @typedef {Object<string, number>} Labels - symbols by name, with their address or value */
  /** @typedef {Object<string, number[]>} LocalLabels - addresses of each numeric label (1:, 2:, ...) */
  /** @typedef {(text: string) => number} ValueOf - the value of an expression at an instruction's address */
  /**
   * @typedef {object} Assembly - assembled code
   * @property {number[]} words - the instruction words
   * @property {Labels} labels - the labels and symbols
   * @property {number} origin - address of the first word
   * @property {number} end - address after the last word
   */

  // A small MIPS I assembler for the specs, so hardware tests written in
  // assembly can be kept close to their original source.
  //
  //   const { words, labels } = assemble(`
  //     loop:  lw    $t0, 0($a0)
  //            bnez  $t0, loop
  //            addiu $a0, $a0, 4
  //   `, 0x1000);
  //
  // The assembler never reorders: delay slots are written out explicitly, as
  // with `.set noreorder`. Comments start with # or //, or are /* blocks */;
  // `;` separates statements on one line. `.word` emits data, `.space n`
  // zero bytes, other directives are ignored. Immediates are numbers, labels,
  // %hi(x) / %lo(x), `.` (the current address), sums and products of those,
  // and symbols from `.set NAME, value`. Numeric
  // local labels work as in GNU as (`1:` ... `b 1b`, `b 1f`), and so do the
  // two-operand shorthands (`ori $v0, 8`, `addu $v0, $a0`, `sll $v0, 2`).

  const REGS = [
    'zero', 'at', 'v0', 'v1', 'a0', 'a1', 'a2', 'a3',
    't0', 't1', 't2', 't3', 't4', 't5', 't6', 't7',
    's0', 's1', 's2', 's3', 's4', 's5', 's6', 's7',
    't8', 't9', 'k0', 'k1', 'gp', 'sp', 'fp', 'ra',
  ];
  const REG = new Map(REGS.map((name, i) => [name, i]));
  REG.set('s8', 30);

  /** @param {string} text - an operand */
  const reg = text => {
    const name = text.trim().replace(/^\$/, '');
    if (/^\d+$/.test(name) && +name < 32) { return +name; }
    if (REG.has(name)) { return REG.get(name); }
    throw new Error(`not a register: ${text}`);
  };

  // R-type funct, I-type opcode and REGIMM rt codes
  const FUNCT = {
    sll: 0x00, srl: 0x02, sra: 0x03, sllv: 0x04, srlv: 0x06, srav: 0x07,
    jr: 0x08, jalr: 0x09, syscall: 0x0c, break: 0x0d,
    mfhi: 0x10, mthi: 0x11, mflo: 0x12, mtlo: 0x13,
    mult: 0x18, multu: 0x19, div: 0x1a, divu: 0x1b,
    add: 0x20, addu: 0x21, sub: 0x22, subu: 0x23,
    and: 0x24, or: 0x25, xor: 0x26, nor: 0x27, slt: 0x2a, sltu: 0x2b,
  };
  const IMM = { addi: 0x08, addiu: 0x09, slti: 0x0a, sltiu: 0x0b, andi: 0x0c, ori: 0x0d, xori: 0x0e };
  const MEM = {
    lb: 0x20, lh: 0x21, lwl: 0x22, lw: 0x23, lbu: 0x24, lhu: 0x25, lwr: 0x26,
    sb: 0x28, sh: 0x29, swl: 0x2a, sw: 0x2b, swr: 0x2e,
    lwc0: 0x30, lwc1: 0x31, lwc2: 0x32, lwc3: 0x33,
    swc0: 0x38, swc1: 0x39, swc2: 0x3a, swc3: 0x3b,
  };
  const REGIMM = { bltz: 0x00, bgez: 0x01, bltzal: 0x10, bgezal: 0x11 };

  // GTE commands with the sf/lm/mvmva fields most code uses; `cop2 imm` for others
  const GTE = {
    rtps: 0x0180001, rtpt: 0x0280030, nclip: 0x1400006, op: 0x170000c, op0: 0x170000c, op12: 0x178000c,
    dpcs: 0x0780010, intpl: 0x0980011, mvmva: 0x0400012, ncds: 0x0e80013, cdp: 0x1280014,
    ncdt: 0x0f80016, nccs: 0x108041b, cc: 0x138041c, ncs: 0x0c8041e, nct: 0x0d80420,
    sqr: 0x0a00428, sqr12: 0x0a80428, dcpl: 0x0680029, dpct: 0x0f8002a, avsz3: 0x158002d,
    avsz4: 0x168002e, ncct: 0x118043f, gpf: 0x0190003d, gpf12: 0x0198003d, gpl: 0x01a0003e, gpl12: 0x01a8003e,
  };

  /**
   * @param {string} text - assembly source
   * @returns {string}
   */
  const stripComments = text => text.replace(/\/\*[\s\S]*?\*\//g, ' ').replace(/(#|\/\/).*$/gm, '');

  // split "a, b, c" on commas outside parentheses
  /**
   * @param {string} text - the operands of a statement
   * @returns {string[]}
   */
  const operands = text => {
    const out = [];
    let depth = 0, current = '';
    for (const c of text) {
      if (c === '(') { ++depth; }
      if (c === ')') { --depth; }
      if (c === ',' && depth === 0) { out.push(current.trim()); current = ''; }
      else { current += c; }
    }
    if (current.trim()) { out.push(current.trim()); }
    return out;
  };

  /**
   * @typedef {object} Source - what is known of the source while it is sized (pass 1)
   * @property {number} addr - where the next statement goes
   * @property {Labels} labels
   * @property {Labels} consts - .set symbols, known while sizing
   * @property {LocalLabels} locals - numeric label -> addresses
   * @property {Array<{ addr: number, size: number, encode: (value: ValueOf) => number[] }>} items - what is emitted, and how once the labels are known
   */

  /**
   * @param {Source} source
   * @param {number} size - in words
   * @param {(value: ValueOf) => number[]} encode
   */
  const emit = (source, size, encode) => {
    source.items.push({ addr: source.addr, size, encode });
    source.addr += 4 * size;
  };

  /**
   * @param {Source} source
   * @param {number} bytes - a multiple of 4
   */
  const zeros = (source, bytes) => {
    if (bytes) { emit(source, bytes >> 2, () => new Array(bytes >> 2).fill(0)); }
  };

  /** @typedef {(source: Source, args: string[]) => void} Directive */

  /** @type {Directive} a symbol (constants only) */
  const define = (source, args) => {
    if (args.length !== 2) { return; }
    source.labels[args[0]] = source.consts[args[0]] = evaluate(args[1], source.labels, source.addr, source.locals);
  };

  // the others are ignored
  /** @type {Object<string, Directive>} */
  const DIRECTIVES = {
    '.word': (source, args) => emit(source, args.length, value => args.map(a => value(a) >>> 0)),
    '.space': (source, args) => {
      const n = Number(args[0]);
      if (n & 3) { throw new Error('.space must be a multiple of 4'); }
      zeros(source, n);
    },
    '.align': (source, args) => {
      const a = 1 << Number(args[0]);
      zeros(source, ((source.addr + a - 1) & ~(a - 1)) - source.addr);
    },
    '.set': define,
    '.equ': define,
  };
  DIRECTIVES['.skip'] = DIRECTIVES['.space'];

  // notes the labels a statement starts with, and gives the rest of it
  const takeLabels = (source, statement) => {
    let line = statement.trim();
    let m;
    while ((m = /^([A-Za-z_.$][\w.$]*|\d+)\s*:/.exec(line))) {
      if (/^\d+$/.test(m[1])) { (source.locals[m[1]] ||= []).push(source.addr); }
      else { source.labels[m[1]] = source.addr; }
      line = line.slice(m[0].length).trim();
    }
    return line;
  };

  const readStatement = (source, statement) => {
    const line = takeLabels(source, statement);
    if (!line) { return; }
    const [, op, rest = ''] = /^(\S+)\s*(.*)$/.exec(line);
    const mnemonic = op.toLowerCase();
    const args = operands(rest);
    if (mnemonic.startsWith('.')) {
      DIRECTIVES[mnemonic]?.(source, args);
      return;
    }
    const at = source.addr;
    const size = sizeOf(mnemonic, args, source.consts);
    emit(source, size, value => encode(mnemonic, args, at, value, line, size));
  };

  /**
   * @param {string} source - MIPS assembly
   * @param {number} [origin] - address of the first instruction
   * @returns {Assembly}
   */
  const assemble = (source, origin = 0) => {
    origin >>>= 0;
    // Pass 1: labels and sizes. Each item knows how to encode itself once the
    // labels are known.
    /** @type {Source} */
    const read = { addr: origin, labels: {}, consts: {}, locals: {}, items: [] };
    for (const statement of stripComments(source).split(/[\n;]/)) { readStatement(read, statement); }

    // Pass 2: encode
    const { labels, locals } = read;
    const words = [];
    for (const item of read.items) {
      const out = item.encode(text => evaluate(text, labels, item.addr, locals));
      if (out.length !== item.size) { throw new Error(`internal size mismatch at ${item.addr.toString(16)}`); }
      for (const w of out) { words.push(w >>> 0); }
    }
    return { words, labels, origin, end: origin + 4 * words.length };
  };

  /**
   * @param {string} text - an expression
   * @param {Labels} labels - the symbols it can use
   * @param {number} [here] - address of the instruction, for `.` and local labels
   * @param {LocalLabels} [locals] - the numeric labels
   * @returns {number}
   */
  const evaluate = (text, labels, here, locals = {}) => {
    text = text.trim();
    let m;
    if ((m = /^%hi\((.*)\)$/.exec(text))) {
      const v = evaluate(m[1], labels, here, locals) >>> 0;
      return ((v + 0x8000) >>> 16) & 0xffff;
    }
    if ((m = /^%lo\((.*)\)$/.exec(text))) {
      return (evaluate(m[1], labels, here, locals) << 16) >> 16;
    }
    // sum of terms
    const terms = text.replace(/\s+/g, '').match(/[+-]?[^+-]+/g);
    if (!terms) { throw new Error(`bad expression: ${text}`); }
    let sum = 0;
    for (const term of terms) {
      const sign = term[0] === '-' ? -1 : 1;
      let body = term.replace(/^[+-]/, '');
      const not = body.startsWith('~');
      if (not) { body = body.slice(1); }
      sum += sign * termValue(body, labels, here, locals);
    }
    return sum;
  };

  /**
   * The value of one term of an expression: a product, a number, `.`, a local label or a symbol.
   * @param {string} body - the term without its sign
   * @param {Labels} labels - the symbols it can use
   * @param {number} [here] - address of the instruction, for `.` and local labels
   * @param {LocalLabels} [locals] - the numeric labels
   * @returns {number}
   */
  const termValue = (body, labels, here, locals = {}) => {
    if (body.includes('*')) { return body.split('*').reduce((p, f) => p * evaluate(f, labels, here, locals), 1); }
    if (/^(0x[0-9a-f]+|\d+)$/i.test(body)) { return Number(body); }
    if (body === '.' && here !== undefined) { return here; }
    const m = /^(\d+)([fb])$/.exec(body);
    if (m && locals[m[1]]) {
      const defs = locals[m[1]];
      const v = m[2] === 'f' ? defs.find(a => a > here) : defs.filter(a => a <= here).pop();
      if (v === undefined) { throw new Error(`no local label ${body}`); }
      return v;
    }
    if (Object.prototype.hasOwnProperty.call(labels, body)) { return labels[body]; }
    throw new Error(`unknown symbol: ${body}`);
  };

  const isConstant = text => /^[+-]?~?(0x[0-9a-f]+|\d+)$/i.test(text.trim());

  const sizeOf = (mnemonic, args, consts = {}) => {
    switch (mnemonic) {
      case 'la': return 2;
      case 'li': {
        const symbols = args[1].match(/(?<![\w$])[A-Za-z_][\w.$]*/g) || [];
        if (!isConstant(args[1]) && !symbols.every(name => name in consts)) { return 2; }
        const v = evaluate(args[1], consts);
        return (v >= -0x8000 && v <= 0xffff) || (v & 0xffff) === 0 ? 1 : 2;
      }
      default: return 1;
    }
  };

  /**
   * @param {number} rs - source register
   * @param {number} rt - target register
   * @param {number} rd - destination register
   * @param {number} sa - shift amount
   * @param {number} funct - function code
   * @returns {number} the R-type instruction word
   */
  const R = (rs, rt, rd, sa, funct) => ((rs << 21) | (rt << 16) | (rd << 11) | (sa << 6) | funct) >>> 0;
  /**
   * @param {number} op - opcode
   * @param {number} rs - source register
   * @param {number} rt - target register
   * @param {number} imm - 16-bit immediate
   * @returns {number} the I-type instruction word
   */
  const I = (op, rs, rt, imm) => ((op << 26) | (rs << 21) | (rt << 16) | (imm & 0xffff)) >>> 0;

  /** @param {string} text - an operand */
  const parseMem = text => {
    const m = /^(.*)\((\$?\w+)\)$/.exec(text.trim());
    if (!m) { throw new Error(`not a memory operand: ${text}`); }
    return { offset: m[1].trim() || '0', base: reg(m[2]) };
  };

  /** @param {string} text - an operand */
  const copReg = text => {
    const t = text.trim().replace(/^\$/, '');
    if (/^\d+$/.test(t)) { return +t; }
    throw new Error(`not a coprocessor register: ${text}`);
  };

  /**
   * @typedef {object} Instruction - what an encoder gets
   * @property {string} mnemonic - lower case
   * @property {string[]} args - its operands
   * @property {ValueOf} value - evaluates an operand
   * @property {(text: string) => number} imm16 - a 16-bit immediate
   * @property {(text: string) => number} branch - the offset to a branch's target
   * @property {number} size - in words
   * @property {string} line - the statement, for errors
   */
  /** @typedef {(instruction: Instruction) => number[]} Encoder - gives the instruction words */

  // two-operand shorthands: op rd, rt == op rd, rd, rt
  const THREE_OPERANDS = new Set(['add', 'addu', 'sub', 'subu', 'and', 'or', 'xor', 'nor', 'slt', 'sltu', 'sll', 'srl', 'sra', 'sllv', 'srlv', 'srav',
    ...Object.keys(IMM)]);

  // --- R-type ---
  /** @type {Encoder} */
  const shift = ({ mnemonic, args, value }) => [R(0, reg(args[1]), reg(args[0]), value(args[2]) & 31, FUNCT[mnemonic])];
  /** @type {Encoder} */
  const shiftBy = ({ mnemonic, args }) => [R(reg(args[2]), reg(args[1]), reg(args[0]), 0, FUNCT[mnemonic])];
  /** @type {Encoder} */
  const moveFrom = ({ mnemonic, args }) => [R(0, 0, reg(args[0]), 0, FUNCT[mnemonic])];
  /** @type {Encoder} */
  const moveTo = ({ mnemonic, args }) => [R(reg(args[0]), 0, 0, 0, FUNCT[mnemonic])];
  /** @type {Encoder} */
  const multiply = ({ mnemonic, args }) => {
    const [rs, rt] = args.length === 3 ? args.slice(1) : args;
    return [R(reg(rs), reg(rt), 0, 0, FUNCT[mnemonic])];
  };
  /** @type {Encoder} */
  const arithmetic = ({ mnemonic, args }) => [R(reg(args[1]), reg(args[2]), reg(args[0]), 0, FUNCT[mnemonic])];

  /**
   * @param {string[]} args - the codes of a break
   * @param {ValueOf} value
   * @returns {number}
   */
  const breakCode = (args, value) => {
    const [high, low] = args.map(arg => value(arg) & 0x3ff);
    return ((high ?? 0) << 10) | (low ?? 0);
  };

  // --- immediates and memory ---
  /** @type {Encoder} */
  const immediate = ({ mnemonic, args, value, line }) => {
    const v = value(args[2]);
    const lowest = ['andi', 'ori', 'xori'].includes(mnemonic) ? 0 : -0x8000;
    if (v < lowest || v > 0xffff) { throw new Error(`immediate out of range in "${line}"`); }
    return [I(IMM[mnemonic], reg(args[1]), reg(args[0]), v)];
  };
  /** @type {Encoder} */
  const memory = ({ mnemonic, args, imm16 }) => {
    const { offset, base } = parseMem(args[1]);
    const rt = /^(lwc|swc)/.test(mnemonic) ? copReg(args[0]) : reg(args[0]);
    return [I(MEM[mnemonic], base, rt, imm16(offset))];
  };
  /** @type {Encoder} */
  const loadImmediate = ({ args, value, size }) => {
    const rt = reg(args[0]);
    const v = value(args[1]) >>> 0;
    const s = v << 0;
    if (size !== 1) { return [I(0x0f, 0, rt, v >>> 16), I(0x0d, rt, rt, v & 0xffff)]; }
    if (s >= -0x8000 && s <= 0x7fff) { return [I(0x09, 0, rt, s)]; }
    return v <= 0xffff ? [I(0x0d, 0, rt, v)] : [I(0x0f, 0, rt, v >>> 16)];
  };
  /** @type {Encoder} */
  const loadAddress = ({ args, value }) => {
    const rt = reg(args[0]);
    const v = value(args[1]) >>> 0;
    return [I(0x0f, 0, rt, ((v + 0x8000) >>> 16) & 0xffff), I(0x09, rt, rt, v & 0xffff)];
  };

  // --- branches and jumps ---
  /** @param {number} op - compares two registers */
  const branchOn = (op) => /** @type {Encoder} */ (({ args, branch }) => [I(op, reg(args[0]), reg(args[1]), branch(args[2]))]);
  /** @param {number} op - compares one register with zero */
  const branchZero = (op) => /** @type {Encoder} */ (({ args, branch }) => [I(op, reg(args[0]), 0, branch(args[1]))]);
  /** @type {Encoder} */
  const branchSign = ({ mnemonic, args, branch }) => [I(0x01, reg(args[0]), REGIMM[mnemonic], branch(args[1]))];
  /** @param {number} op */
  const jump = (op) => /** @type {Encoder} */ (({ args, value }) => [((op << 26) | ((value(args[0]) >>> 2) & 0x3ffffff)) >>> 0]);

  // --- coprocessors: the number is in the mnemonic ---
  const COP_MOVE = { mf: 0, cf: 2, mt: 4, ct: 6 };
  /** @type {Encoder} mfcN rt, rd / mtcN rt, rd / cfcN / ctcN */
  const copMove = ({ mnemonic, args }) => {
    const rs = COP_MOVE[mnemonic.slice(0, 2)];
    return [(((0x10 + +mnemonic[3]) << 26) | (rs << 21) | (reg(args[0]) << 16) | (copReg(args[1]) << 11)) >>> 0];
  };
  /** @type {Encoder} bcNf / bcNt */
  const copBranch = ({ mnemonic, args, branch }) =>
    [(((0x10 + +mnemonic[2]) << 26) | (8 << 21) | ((mnemonic[3] === 't' ? 1 : 0) << 16) | branch(args[0])) >>> 0];
  /** @type {Encoder} copN imm25: a coprocessor command */
  const copCommand = ({ mnemonic, args, value }) =>
    [(((0x10 + +mnemonic[3]) << 26) | (1 << 25) | (value(args[0]) & 0x1ffffff)) >>> 0];

  /**
   * @param {string[]} mnemonics
   * @param {Encoder} encoder - of all of them
   * @returns {Object<string, Encoder>}
   */
  const all = (mnemonics, encoder) => Object.fromEntries(mnemonics.map(mnemonic => [mnemonic, encoder]));

  /** @type {Object<string, Encoder>} */
  const ENCODERS = {
    ...all(Object.keys(FUNCT), arithmetic),
    ...all(['sll', 'srl', 'sra'], shift),
    ...all(['sllv', 'srlv', 'srav'], shiftBy),
    ...all(['mfhi', 'mflo'], moveFrom),
    ...all(['mthi', 'mtlo', 'jr'], moveTo),
    ...all(['mult', 'multu', 'div', 'divu'], multiply),
    jalr: ({ args }) => [args.length === 1 ? R(reg(args[0]), 0, 31, 0, FUNCT.jalr) : R(reg(args[1]), 0, reg(args[0]), 0, FUNCT.jalr)],
    syscall: ({ args, value }) => [((args.length ? value(args[0]) & 0xfffff : 0) << 6 | FUNCT.syscall) >>> 0],
    break: ({ args, value }) => [((breakCode(args, value) << 6) | FUNCT.break) >>> 0],

    ...all(Object.keys(IMM), immediate),
    ...all(Object.keys(MEM), memory),
    lui: ({ args, imm16 }) => [I(0x0f, 0, reg(args[0]), imm16(args[1]))],
    li: loadImmediate,
    la: loadAddress,

    ...all(Object.keys(REGIMM), branchSign),
    beq: branchOn(0x04),
    bne: branchOn(0x05),
    blez: branchZero(0x06),
    bgtz: branchZero(0x07),
    beqz: branchZero(0x04),
    bnez: branchZero(0x05),
    b: ({ args, branch }) => [I(0x04, 0, 0, branch(args[0]))],
    bal: ({ args, branch }) => [I(0x01, 0, 0x11, branch(args[0]))],
    j: jump(0x02),
    jal: jump(0x03),

    nop: () => [0],
    move: ({ args }) => [R(reg(args[1]), 0, reg(args[0]), 0, FUNCT.or)], // as GNU as encodes it
    neg: ({ args }) => [R(0, reg(args[1]), reg(args[0]), 0, FUNCT.sub)],
    negu: ({ args }) => [R(0, reg(args[1]), reg(args[0]), 0, FUNCT.subu)],
    not: ({ args }) => [R(reg(args[1]), 0, reg(args[0]), 0, FUNCT.nor)],

    ...all(Object.keys(GTE), ({ mnemonic }) => [((0x25 << 25) | GTE[mnemonic]) >>> 0]),
    ...all(['mfc', 'cfc', 'mtc', 'ctc'].flatMap(name => [0, 1, 2, 3].map(z => name + z)), copMove),
    ...all([0, 1, 2, 3].flatMap(z => [`bc${z}f`, `bc${z}t`]), copBranch),
    ...all([0, 1, 2, 3].map(z => `cop${z}`), copCommand),
    rfe: () => [0x42000010],
  };

  /**
   * @param {string} mnemonic - the instruction, lower case
   * @param {string[]} args - its operands
   * @param {number} pc - its address
   * @param {ValueOf} value - evaluates an operand
   * @param {string} line - the statement, for errors
   * @param {number} [size] - its size in words
   * @returns {number[]} the instruction words
   */
  const encode = (mnemonic, args, pc, value, line, size = sizeOf(mnemonic, args)) => {
    const imm16 = (text) => {
      const v = value(text);
      if (v < -0x8000 || v > 0xffff) { throw new Error(`immediate out of range in "${line}"`); }
      return v & 0xffff;
    };
    const branch = text => {
      const offset = (value(text) - (pc + 4)) >> 2;
      if (offset < -0x8000 || offset > 0x7fff) { throw new Error(`branch out of range in "${line}"`); }
      return offset & 0xffff;
    };

    if (THREE_OPERANDS.has(mnemonic) && args.length === 2) { args = [args[0], ...args]; }
    if (mnemonic === 'j' && args[0].startsWith('$')) { mnemonic = 'jr'; }
    if (!Object.hasOwn(ENCODERS, mnemonic)) { throw new Error(`unknown instruction: ${line}`); }
    return ENCODERS[mnemonic]({ mnemonic, args, value, imm16, branch, size, line });
  };

  return { assemble, REGS };
})

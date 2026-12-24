mdlr('enge:psx:cpu', ({ include }) => {

  include('[decl]enge:psx:state');
  const { machine } = include('enge:psx:state');
  const { psx, map } = machine;

  const cop = new Int32Array(32);
  const gpr = new Int32Array(32);

  const cpu = {
    gpr,
    cop,
    'cause': 0,
    'cycles': 0,
    'epc': 0,
    'hi': 0,
    'imask': 0,
    'istat': 0,
    'irqLines': 0,
    'icurr': 0,
    'lo': 0,
    'pc': 0,
    'sr': 0,
    // Cross-block load delay: a load in a branch delay slot defers its GPR
    // write into the next block. dr = pending register (0 = none), dv = value.
    'dr': 0,
    'dv': 0,
    forceWriteBits: 0x00000000 >>> 0,

    // A BIOS, executable, or disc reload starts a new CPU workload. Clearing
    // this state prevents a deferred load from the previous workload from
    // being applied to the first instruction of the new one.
    clearLoadDelay: () => {
      cpu.dr = 0;
      cpu.dv = 0;
    },

    // Raise a pulsed IRQ. Devices can raise one outside an event callback (for
    // example a DMA completing inside a register write), so request an
    // interrupt check: otherwise it is only taken at the next scheduled event.
    /** @param {number} mask - the interrupt's bit in I_STAT */
    raiseIrq: (mask) => {
      cpu.istat |= mask;
      cpu.requestInterruptCheck();
    },

    // I_STAT is edge triggered: a bit is only set when the device's IRQ line
    // goes from inactive to active. Pulsed IRQs set the line and release it.
    /**
     * @param {number} mask - the interrupt's bit in I_STAT
     * @param {boolean} active - the device's line
     */
    setIrqLine: (mask, active) => {
      if (active) {
        if (!(cpu.irqLines & mask)) { cpu.raiseIrq(mask); }
        cpu.irqLines |= mask;
      }
      else {
        cpu.irqLines &= ~mask;
      }
    },

    /** @param {number} reg - the cop0 register */
    getCtrl: (reg) => {
      switch (reg) {
        case 12: return cpu.sr >> 0;
        // CAUSE.IP2 (bit 10) follows the interrupt controller output
        case 13: return ((cpu.cause & ~0x400) | ((cpu.istat & cpu.imask) ? 0x400 : 0)) >> 0;
        case 14: return cpu.epc >> 0;
        case 15: return 2 >> 0;
      }
      return cop[reg];
    },

    // Interrupts are only checked when the main loop handles events. After a
    // write that can unmask an already pending interrupt (SR, CAUSE, I_MASK,
    // RFE), force that check right after the current block.
    requestInterruptCheck: () => {
      psx.eventClock = 0;
    },

    /**
     * @param {number} reg - the cop0 register
     * @param {number} value
     */
    setCtrl: (reg, value) => {
      cop[reg] = value >> 0;
      switch (reg) {
        case 12: cpu.sr = value;
          // trick to force writing to unused memory location with isolated cache
          cpu.forceWriteBits = (value & 0x00010000) ? 0x01fffffc >>> 0 : 0x00000000 >>> 0;
          cpu.requestInterruptCheck();
          break;
        case 13: cpu.cause = cpu.cause & 0xfffffcff;
          cpu.cause |= (value & 0x00000300);
          cpu.requestInterruptCheck();
          break;
      }
    },

    rfe: () => {
      cpu.sr = (cpu.sr & ~0x0F) | ((cpu.sr >> 2) & 0x0F);
      cpu.requestInterruptCheck();
    },

    // LWL/LWR merge memory into the current register value and return the
    // result; the recompiler commits it through the load-delay slot. `value`
    // is the in-flight value when a load to the same register is pending.
    lwl: (value, addr) => {
      const data = machine.memRead32((addr & ~3) & 0x01ffffff);
      switch (addr & 3) {
        case 0: return (value & 0x00FFFFFF) | (data << 24);
        case 1: return (value & 0x0000FFFF) | (data << 16);
        case 2: return (value & 0x000000FF) | (data << 8);
        case 3: return (value & 0x00000000) | (data << 0);
      };
    },

    lwr: (value, addr) => {
      const data = machine.memRead32((addr & ~3) & 0x01ffffff);
      switch (addr & 3) {
        case 0: return (value & 0x00000000) | (data >>> 0);
        case 1: return (value & 0xFF000000) | (data >>> 8);
        case 2: return (value & 0xFFFF0000) | (data >>> 16);
        case 3: return (value & 0xFFFFFF00) | (data >>> 24);
      };
    },

    /**
     * @param {number} reg - the general register to store
     * @param {number} addr
     */
    swl: (reg, addr) => {
      let data = machine.memRead32((addr & ~3) & 0x01ffffff) >>> 0;
      switch (addr & 3) {
        case 0: data = (data & 0xFFFFFF00) | (gpr[reg] >>> 24); break;
        case 1: data = (data & 0xFFFF0000) | (gpr[reg] >>> 16); break;
        case 2: data = (data & 0xFF000000) | (gpr[reg] >>> 8); break;
        case 3: data = (data & 0x00000000) | (gpr[reg] >>> 0); break;
      };
      machine.memWrite32((addr & ~3) & 0x01ffffff, data);
    },

    /**
     * @param {number} reg - the general register to store
     * @param {number} addr
     */
    swr: (reg, addr) => {
      let data = machine.memRead32((addr & ~3) & 0x01ffffff) >>> 0;
      switch (addr & 3) {
        case 0: data = (data & 0x00000000) | (gpr[reg] << 0); break;
        case 1: data = (data & 0x000000FF) | (gpr[reg] << 8); break;
        case 2: data = (data & 0x0000FFFF) | (gpr[reg] << 16); break;
        case 3: data = (data & 0x00FFFFFF) | (gpr[reg] << 24); break;
      };
      machine.memWrite32((addr & ~3) & 0x01ffffff, data);
    },


    neg: (a) => {
      let a00 = (a >> 0) & 0xffff;
      let a16 = (a >> 16) & 0xffff;

      let v = (~a00 & 0xFFFF) + 1;
      a00 = v & 0xFFFF;
      v = (~a16 & 0xFFFF) + (v >>> 16);
      a16 = v & 0xFFFF;

      return (a16 << 16) | a00;
    },

    /**
     * @param {number} a
     * @param {number} b
     */
    mult: (a, b) => {
      a >>= 0; b >>= 0;
      let n = 0;
      if (a < 0) { n ^= 1; a = cpu.neg(a); }
      if (b < 0) { n ^= 1; b = cpu.neg(b); }
      cpu.multu(a, b);
      if (n === 1) {
        let a00 = (cpu.lo >>> 0) & 0xffff;
        let a16 = (cpu.lo >>> 16) & 0xffff;
        let a32 = (cpu.hi >>> 0) & 0xffff;
        let a48 = (cpu.hi >>> 16) & 0xffff;

        let v = (~a00 & 0xFFFF) + 1;
        a00 = v & 0xFFFF;
        v = (~a16 & 0xFFFF) + (v >>> 16);
        a16 = v & 0xFFFF;
        v = (~a32 & 0xFFFF) + (v >>> 16);
        a32 = v & 0xFFFF;
        v = (~a48 & 0xFFFF) + (v >>> 16);
        a48 = v & 0xFFFF;

        cpu.hi = ((a48 << 16) | a32) >> 0;
        cpu.lo = ((a16 << 16) | a00) >>> 0;
      }
    },

    /**
     * @param {number} a
     * @param {number} b
     */
    multu: (a, b) => {
      a >>>= 0; b >>>= 0;
      let a00 = a & 0xffff;
      let a16 = a >>> 16;
      let b00 = b & 0xffff;
      let b16 = b >>> 16;

      let c48 = 0, c32 = 0, c16 = 0, c00 = 0;
      c00 += (a00 * b00);
      c16 += (c00 >>> 16);
      c00 &= 0xFFFF;

      c16 += (a00 * b16);
      c32 += (c16 >>> 16);
      c16 &= 0xFFFF;

      c16 += (a16 * b00);
      c32 += (c16 >>> 16);
      c16 &= 0xFFFF;

      c32 += (a16 * b16);
      c48 += (c32 >>> 16);
      c32 &= 0xFFFF;

      cpu.hi = ((c48 << 16) | c32) >>> 0;
      cpu.lo = ((c16 << 16) | c00) >>> 0;
    },

    div:  (a, b) => {
      if (b === 0) {
        if ((a >> 0) >= 0) {
          cpu.hi = a;
          cpu.lo = 0xffffffff;
        }
        else {
          cpu.hi = a;
          cpu.lo = 0x00000001;
        }
      }
      else if (((b >> 0) === -1) && ((a >>> 0) === 0x80000000)) {
        cpu.hi = 0 >> 0;
        cpu.lo = 0x80000000 >> 0;
      }
      else {
        cpu.hi = ((a >> 0) % (b >> 0)) >> 0;
        cpu.lo = ((a >> 0) / (b >> 0)) >> 0;
      }
    },

    divu:  (a, b) => {
      if (b === 0) {
        cpu.hi = a;
        cpu.lo = 0xffffffff;
      }
      else {
        cpu.hi = ((a >>> 0) % (b >>> 0)) >>> 0;
        cpu.lo = ((a >>> 0) / (b >>> 0)) >>> 0;
      }
    }
  };

  /**
   * @param {number} id - the exception code, already shifted into place in cause (excode << 2)
   * @param {number} pc - the address to return to, for epc
   * @returns {CacheEntry} the block of the exception vector
   */
  const cpuException = (id, pc) => {
    cpu.sr = (cpu.sr & ~0x3F) | ((cpu.sr << 2) & 0x3F);
    cpu.cause = (cpu.cause & ~0x7C) | id;
    cpu.epc = pc;
    return machine.vector;
  }

  // A load deferred across a block boundary (branch-delay-slot load, carried in
  // cpu.dr/cpu.dv) must complete before an interrupt diverts execution to the
  // exception vector — otherwise the deferred value would be applied inside the
  // handler at the wrong instruction, and the real branch target (resumed via
  // EPC) would see cpu.dr === 0 and lose it. Flush it here.
  const flushDeferredLoad = () => {
    if (cpu.dr !== 0) { gpr[cpu.dr] = cpu.dv; cpu.dr = 0; }
  };

  // The GTE executes a COP2 command even when an interrupt is taken on it, yet
  // EPC still points at that command. The BIOS exception handler knows this
  // and skips it on return (EPC += 4), so it has to be executed here or it
  // never runs at all.
  /** @param {number} pc - address of the interrupted instruction */
  const executeInterruptedGteCommand = (pc) => {
    const opcode = map[pc >>> 2];
    if ((opcode >>> 25) === 0x25) {
      psx.clock += machine.gte.cycles(opcode & 0x1ffffff);
      machine.gte.command(opcode & 0x1ffffff);
    }
  };

  /**
   * @param {CacheEntry} entry - the block about to run
   * @returns {CacheEntry} that block, or the exception vector's when an interrupt is taken
   */
  const cpuInterrupt = (entry) => {
    if ((cpu.sr & 1) === 0) { return entry; }

    const software = cpu.cause & cpu.sr & 0x300;
    const hardware = (cpu.sr & 0x400) && (cpu.istat & cpu.imask);
    if (!software && !hardware) { return entry; }

    flushDeferredLoad();
    executeInterruptedGteCommand(entry.pc);
    return cpuException(0x00, entry.pc); // excode 0: interrupt
  }

  return { cpu, cpuException, cpuInterrupt }
})

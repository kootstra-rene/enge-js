// todo: switch to dataview https://v8.dev/blog/dataview

mdlr('enge:psx:mmu', ({ include }) => {

  include('[decl]enge:psx:state');
  const { machine } = include('enge:psx:state');
  const { psx, cpu, cdr, gpu, mdc, joy, map, map8, map16, ram, codeWords } = machine;
  const { hex } = include('enge:hex');

  const irqDebug = machine.params.has('debug-cd');
  const irqLog = (...args) => {
    if (irqDebug) { console.debug('[IRQ]', ...args); }
  };

  const shared = { 'enge:psx:state': { machine } };
  const { dma } = include('enge:psx:dma', shared);
  const { rtc } = include('enge:psx:rtc', shared);

  /**
   * @param {number} addr - physical address of an i/o register
   * @returns {number} the byte read: of an odd spu address the halfword's high byte (the spu sits on a 16-bit bus), 0 for a register no case handles
   */
  const hwRead8 = (addr) => {
    const reg = addr & 0x3fff;

    psx.clock += 3;

    switch (true) {
      case reg >= 0x1080 && reg < 0x1100:
        return dma.rd08(reg);
      case reg >= 0x1100 && reg < 0x1130:
        return rtc.rd32(reg);
      case reg >= 0x1C00 && reg < 0x2000:
        return machine.spu.getInt16(reg & ~1) >> ((reg & 1) << 3);
    }

    switch (addr & 0x3fff) {
      case 0x2080: return 0x50; // PCSX-Redux expansion ID: 'P'
      case 0x2081: return 0x43; // 'C'
      case 0x2082: return 0x53; // 'S'
      case 0x2083: return 0x58; // 'X'
      case 0x1040: return joy.rd08r1040();
      case 0x1044: return (joy.rd16r1044() << 24) >> 24;
      case 0x1054: return 0 >> 0;
      case 0x1060: return map8[addr >>> 0] >> 0;
      case 0x1070: return (cpu.istat << 24) >> 24;
      case 0x1800: return cdr.rd08r1800();
      case 0x1801: return cdr.rd08r1801();
      case 0x1802: return cdr.rd08r1802();
      case 0x1803: return cdr.rd08r1803();
      case 0x1814: return gpu.rd32r1814();
      case 0x1824: return mdc.rd32r1824();
      default:
        if (addr < 0x01801000) {
          psx.clock -= 3;
          return map8[addr >>> 0];
        }
        if (addr >= 0x01802000) {
          psx.clock += 10;
          return map8[addr >>> 0];
        }
        return 0;
    }
  }

  /**
   * @param {number} base - physical address
   * @returns {number} the signed byte read
   */
  const memRead8 = (base) => {
    if (base < 0x00800000) {
      psx.clock += 2;
      return ram.getInt8(base & 0x001fffff);
    }
    if ((base >= 0x01800000) && (base < 0x01803000)) {
      return (hwRead8(base) << 24) >> 24;
    }
    if (base >= 0x01A00000 && base < 0x01A80000) {
      psx.clock += 5;
      return map8[base >>> 0] >> 0;
    }
    if (base >= 0x01C00000 && base < 0x01C80000) {
      psx.clock += 8;
      return map8[base >>> 0] >> 0;
    }
    if (base >= 0x01000000 && base < 0x01080000) {
      psx.clock += 6;
      return map8[base >>> 0] >> 0;
    }
    if (base === 0x01fe0130) {
      return map8[base >>> 0] >> 0;
    }
    machine.abort(hex(base, 8));
  }

  /**
   * @param {number} addr - physical address of an i/o register
   * @returns {number} the halfword read, 0 for a register no case handles
   */
  const hwRead16 = (addr) => {
    const reg = addr & 0x3fff;

    psx.clock += 3;

    switch (true) {
      case reg >= 0x1080 && reg < 0x1100:
        return dma.rd16(reg);
      case reg >= 0x1100 && reg < 0x1130:
        return rtc.rd32(reg);
      case reg >= 0x1C00 && reg < 0x2000:
        return machine.spu.getInt16(reg) >> 0;
    }

    switch (addr & 0x3fff) {
      case 0x1014: return map16[addr >>> 1];
      case 0x1044: return joy.rd16r1044();
      case 0x104a: return joy.rd16r104a();
      case 0x104e: return joy.rd16r104e();
      case 0x1054: return 0x00;
      case 0x105a: return 0;
      case 0x105e: return 0;
      case 0x1060: return map16[addr >>> 1] >> 0;
      case 0x1070: return cpu.istat;
      case 0x1074: return cpu.imask;
      case 0x1130: return 0;
      case 0x1800: return cdr.rd08r1800();
      case 0x1814: return gpu.rd32r1814();
      case 0x1824: return mdc.rd32r1824();
      default:
        if (addr < 0x01801000) {
          psx.clock -= 3;
          return map16[addr >>> 1];
        }
        if (addr >= 0x01802000) {
          psx.clock += 24;
          return map16[addr >>> 1];
        }
        return 0;
    }
  }

  /**
   * @param {number} base - physical address
   * @returns {number} the signed halfword read
   */
  const memRead16 = (base) => {
    if (base < 0x00800000) {
      psx.clock += 3;
      return ram.getInt16(base & 0x001fffff, true);
      // return map16[(base & 0x001fffff) >>> 1];
    }
    if ((base >= 0x01800000) && (base < 0x01803000)) {
      return (hwRead16(base) << 16) >> 16;
    }
    if (base >= 0x01A00000 && base < 0x01A80000) {
      psx.clock += 5;
      return map16[base >>> 1] >> 0;
    }
    if (base >= 0x01C00000 && base < 0x01C80000) {
      psx.clock += 12;
      return map16[base >>> 1];
    }
    if (base >= 0x01000000 && base < 0x01080000) {
      psx.clock += 12;
      return map16[base >>> 1];
    }
    if (base === 0x01fe0130) {
      return map16[base >>> 1] >> 0;
    }
    machine.abort(hex(base, 8));
  }

  /**
   * @param {number} addr - physical address of an i/o register
   * @returns {number} the word read
   */
  const hwRead32 = (addr) => {
    const reg = addr & 0x3fff;

    psx.clock += 3;

    switch (true) {
      case reg >= 0x1080 && reg < 0x1100:
        return dma.rd32(reg);
      case reg >= 0x1100 && reg < 0x1130:
        return rtc.rd32(reg);
      // case reg >= 0x1C00 && reg < 0x2000:
      //   spu.setInt16(reg, data >>> 0);
      //   return;
    }

    switch (addr & 0x3fff) {
      case 0x1000: case 0x1004: case 0x1008: case 0x100c:
      case 0x1010: case 0x1014: case 0x1018:
      case 0x1020: return map[addr >>> 2] >> 0;
      case 0x101c: return 0x00070777; // EXP2_DELAY_SIZE / DEV8 delay
      case 0x2080: return 0x58534350; // PCSX-Redux expansion ID: 'PCSX'
      case 0x1044: return joy.rd16r1044() >> 0;
      case 0x1054: return 0x00;
      case 0x1060: return map[addr >>> 2] >> 0;
      case 0x1070: return cpu.istat >> 0;
      case 0x1074: return cpu.imask >> 0;
      case 0x1800: return cdr.rd08r1800();
      case 0x1810: return gpu.rd32r1810() >> 0;
      case 0x1814: return gpu.rd32r1814() >> 0;
      case 0x1820: return mdc.rd32r1820() >> 0;
      case 0x1824: return mdc.rd32r1824() >> 0;
      default:
        if (addr < 0x01801000) {
          psx.clock -= 3;
          return map[addr >>> 2] >> 0;
        }
        if (addr >= 0x01802000) {
          psx.clock += 56;
          return map[addr >>> 2] >> 0;
        }
        if ((addr >= 0x01801C00) && (addr < 0x01802000)) {
          return (machine.spu.getInt16(addr & 0x3fff) & 0xffff) | (machine.spu.getInt16((addr + 2) & 0x3fff) << 16);
        }
        break;
    }
    machine.abort(hex(addr, 8));
  }

  /**
   * @param {number} base - physical address
   * @returns {number} the word read
   */
  const memRead32 = (base) => {
    if (base < 0x00800000) {
      psx.clock += 5;
      return ram.getInt32(base & 0x001fffff, true);
      // return map[(base & 0x001fffff) >>> 2] >> 0;
    }

    if ((base >= 0x01800000) && (base < 0x01803000)) {
      return hwRead32(base) >> 0;
    }
    if (base >= 0x01A00000 && base < 0x01A80000) {
      psx.clock += 9;
      return map[base >>> 2] >> 0;
    }
    if (base >= 0x01C00000 && base < 0x01C80000) {
      psx.clock += 24;
      return map[base >>> 2] >> 0;
    }
    if (base === 0x01fe0130) {
      return map[base >>> 2] >> 0;
    }
    if (base >= 0x01000000 && base < 0x01080000) {
      psx.clock += 24;
      return map[base >>> 2];
    }
    machine.abort(hex(base, 8));
  }

  /**
   * @param {number} addr - physical address of an i/o register
   * @param {number} data - the byte to write
   * @returns {void}
   */
  const hwWrite8 = (addr, data) => {
    const reg = addr & 0x3fff;

    switch (true) {
      case reg >= 0x1080 && reg < 0x1100:
        dma.wr08(reg, data);
        return;
    }

    switch (addr & 0x3fff) {
      case 0x1040: return joy.wr08r1040(data);
      case 0x1800: return cdr.wr08r1800(data);
      case 0x1801: return cdr.wr08r1801(data);
      case 0x1802: return cdr.wr08r1802(data);
      case 0x1803: return cdr.wr08r1803(data);
      // an 8-bit store drives only its own byte lane, the other bits are 0
      case 0x1070: case 0x1071: case 0x1072: case 0x1073:
        cpu.istat &= ((data & 0xff) << ((addr & 3) << 3)) & 0x07ff;
        irqLog('I_STAT acknowledge8', `0x${(data & 0xff).toString(16)}`, `istat=0x${(cpu.istat >>> 0).toString(16)}`);
        return;
      case 0x1074: case 0x1075: case 0x1076: case 0x1077:
        cpu.imask = ((data & 0xff) << ((addr & 3) << 3)) & 0x07ff;
        cpu.requestInterruptCheck();
        irqLog('I_MASK write8', `0x${(data & 0xff).toString(16)}`);
        return;
    }
    machine.abort(hex(addr, 8));
  }

  /**
   * @param {number} base - physical address
   * @param {number} data - the byte to write
   */
  const memWrite8 = (base, data) => {
    if (base < 0x00800000) {
      const addr = base & 0x001fffff;
      map8[(addr | cpu.forceWriteBits) >>> 0] = data;
      if (codeWords[addr >>> 2]) { machine.invalidateCodeWord(addr); }
      return;
    }
    if ((base >= 0x01800000) && (base < 0x01802000)) {
      map8[base >>> 0] = data;
      if (base >= 0x01801000) { hwWrite8(base, data); }
      return;
    }
    if ((base >= 0x01802000) && (base < 0x01803000)) {
      // PCSX-Redux expansion/debug registers. OpenBIOS writes diagnostic
      // output here; keep the access harmless for normal emulation.
      map8[base >>> 0] = data;
      return;
    }
    if (base === 0x1802041) {
      map8[base >>> 0] = data;
      return;
    }
    machine.abort(hex(base, 8));
  }

  /**
   * @param {number} addr - physical address of an i/o register
   * @param {number} data - the halfword to write
   * @returns {number|undefined} the halfword for register 0x1014, else nothing
   */
  const hwWrite16 = (addr, data) => {
    const reg = addr & 0x3fff;

    switch (true) {
      case reg >= 0x1080 && reg < 0x1100:
        dma.wr16(reg, data);
        return;
      case reg >= 0x1100 && reg < 0x1130:
        rtc.wr32(reg, data);
        return;
      case reg >= 0x1C00 && reg < 0x2000:
        machine.spu.setInt16(reg, data >>> 0);
        return;
    }

    switch (addr & 0x3fff) {
      case 0x1014: return map16[addr >>> 1] = data;
      case 0x1048: return joy.wr16r1048(data);
      case 0x104a: return joy.wr16r104a(data);
      case 0x104e: return joy.wr16r104e(data);
      case 0x1058: return;
      case 0x105a: return;
      case 0x105e: return;
      case 0x1070:
        cpu.istat &= (data & 0x07ff);
        irqLog('I_STAT acknowledge16', `0x${(data & 0xffff).toString(16)}`, `istat=0x${(cpu.istat >>> 0).toString(16)}`);
        return;
      case 0x1074:
        cpu.imask = data & 0x07ff;
        cpu.requestInterruptCheck();
        irqLog('I_MASK write16', `0x${(data >>> 0).toString(16)}`);
        return;
    }
    machine.abort(hex(addr, 8));
  }

  /**
   * @param {number} base - physical address
   * @param {number} data - the halfword to write
   */
  const memWrite16 = (base, data) => {
    if (base < 0x00800000) {
      const addr = base & 0x001fffff;
      map16[(addr | cpu.forceWriteBits) >>> 1] = data;
      if (codeWords[addr >>> 2]) { machine.invalidateCodeWord(addr); }
      return;
    }
    if ((base >= 0x01800000) && (base < 0x01802000)) {
      map16[base >>> 1] = data;
      if (base >= 0x01801000) { hwWrite16(base, data); }
      return;
    }
    if ((base >= 0x01802000) && (base < 0x01803000)) {
      map16[base >>> 1] = data;
      return;
    }
    machine.abort(hex(base, 8));
  }

  /**
   * @param {number} addr - physical address of an i/o register
   * @param {number} data - the word to write
   */
  const hwWrite32 = (addr, data) => {
    const reg = addr & 0x3fff;

    switch (true) {
      case reg >= 0x1080 && reg < 0x1100:
        dma.wr32(reg, data);
        return;
      case reg >= 0x1100 && reg < 0x1130:
        rtc.wr32(reg, data);
        return;
      case reg >= 0x1C00 && reg < 0x2000:
        machine.spu.setInt16(reg + 0, data >>> 0);
        machine.spu.setInt16(reg + 2, data >>> 16);
        return;
    }

    switch (reg) {
      case 0x1000: return;
      case 0x1004: return;
      case 0x1008: return;
      case 0x100c: return;
      case 0x1010: return;
      case 0x1014: return;
      case 0x1018: return;
      case 0x101c: return;
      case 0x1020: return;
      case 0x1060: return;
      case 0x1070:
        cpu.istat &= (data & 0x07ff);
        irqLog('I_STAT acknowledge32', `0x${(data >>> 0).toString(16)}`, `istat=0x${(cpu.istat >>> 0).toString(16)}`);
        return;
      case 0x1074:
        cpu.imask = data & 0x07ff;
        cpu.requestInterruptCheck();
        irqLog('I_MASK write32', `0x${(data >>> 0).toString(16)}`);
        return;
      case 0x1810: gpu.cpuWriteGP0(data); return;
      case 0x1814: gpu.wr32r1814(data); return;
      case 0x1820: mdc.wr32r1820(data); return;
      case 0x1824: mdc.wr32r1824(data); return;
    }
    machine.abort(hex(addr, 8));
  }

  /**
   * @param {number} base - physical address
   * @param {number} data - the word to write
   */
  const memWrite32 = (base, data) => {
    if (base < 0x00800000) {
      const addr = base & 0x001fffff;
      map[(addr | cpu.forceWriteBits) >>> 2] = data;
      if (codeWords[addr >>> 2]) { machine.invalidateCodeWord(addr); }
      return;
    }
    if ((base >= 0x01800000) && (base < 0x01802000)) {
      map[base >>> 2] = data;
      if (base >= 0x01801000) { hwWrite32(base, data); }
      return;
    }
    if ((base >= 0x01802000) && (base < 0x01803000)) {
      map[base >>> 2] = data;
      return;
    }
    if (base === 0x01fe0130) {
      map[base >>> 2] = data;
      return;
    }
    machine.abort(hex(base, 8));
  }

  return {
    dma, memRead8, memRead16, memRead32, memWrite8, memWrite16, memWrite32
  }

})

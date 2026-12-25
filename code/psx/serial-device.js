mdlr('enge:psx:serial-device', ({ include }) => {

  include('[decl]enge:psx:state');
  const { machine } = include('enge:psx:state');
  const { hex } = include('enge:hex');

  const memory = new Uint8Array(128 * 1024);
  const writeBuffer = new Uint8Array(128);

  const setResponseBlock = (before, after) => {
    response.push(...before);
    for (let i = 0; i < 128; ++i) {
      response.push(-1);
    }
    response.push(...after);
  }

  let id = 0;
  let mode = 0;
  /** @type {number[]} The bytes of the answer still to give */
  let response = [];
  let received = [];
  let checkSum = 0;
  let addr = 0;
  let dualShock = false;
  let analog = false;
  let config = false;
  let commandConfig = false;
  let rumbleMap = [0xff, 0xff, 0xff, 0xff, 0xff, 0xff];
  // Bit 3 is the no-write-yet/new-card status. It stays set across reads and
  // clears after the card accepts a write, matching DuckStation and PCSX-ReARMed.
  let memoryCardFlag = 0x08;

  const ACTUATORS = [[1, 2, 0, 10], [1, 1, 1, 20]]; // the reply to 46h, by what is asked
  const MODES = [4, 7];                             // that to 4Ch

  // what a byte of a command does to a DualShock
  /**
   * @param {number} byte - what the console sends
   * @param {number} index - its place in the command
   */
  const configure = (byte, index) => {
    const flag = byte === 0 || byte === 1;
    if (index === 2 && mode === 0x43 && flag) { config = byte === 1; }
    if (!commandConfig) { return; }
    if (mode === 0x4d && index >= 2 && index < 8) { rumbleMap[index - 2] = byte; }
    if (index !== 2) { return; }
    switch (mode) {
      case 0x44:
        if (flag) { analog = byte === 1; }
        break;
      case 0x46:
        response.splice(2, 4, ...(ACTUATORS[byte] ?? [0, 0, 0, 0]));
        break;
      case 0x4c:
        response[3] = MODES[byte] ?? 0;
        break;
    }
  };

  /**
   * The card's side of a read (52h), where its reply depends on what it was sent.
   * @param {number} index - the byte's place in the command
   * @returns {number}
   */
  const cardReadByte = (index) => {
    if (index >= 9 && index < 137) {
      const data = memory[(addr * 128) + index - 9];
      checkSum ^= data;
      return data;
    }
    switch (index) {
      case 4: return received[3];
      case 7:
        addr = (received[3] << 8) | received[4];
        checkSum = received[3];
        return received[3];
      case 8:
        checkSum ^= received[4];
        return received[4];
      case 137: return checkSum & 0xff;
      default: return -1;
    }
  };

  /**
   * The card's side of a write (57h).
   * @param {number} index - the byte's place in the command
   * @param {number} byte - what the console sends
   * @returns {number}
   */
  const cardWriteByte = (index, byte) => {
    if (index >= 5 && index < 133) {
      writeBuffer[index - 5] = byte;
      checkSum ^= byte;
      return 0;
    }
    switch (index) {
      case 3:
        // The address MSB is sent while the card returns 00h.
        checkSum = byte;
        return 0;
      case 4:
        checkSum ^= byte;
        addr = (received[3] << 8) | byte;
        return received[3];
      case 133:
        endCardWrite(byte);
        return 0;
      default: return -1;
    }
  };

  /** @param {number} expected - the checksum the console sends */
  const endCardWrite = (expected) => {
    if (expected !== (checkSum & 0xff)) {
      memoryCardFlag |= 0x04;
      return;
    }
    memory.set(writeBuffer, addr * 128);
    memoryCardFlag &= ~0x08;
    machine.saveMemoryCard(id + 1, memory);
  };

  return {
    lo: 0xff,
    hi: 0xff,
    lx: 0x80, ly: 0x80, rx: 0x80, ry: 0x80,
    get analogMode() { return dualShock && analog; },
    /** @param {string} value - 'analog' for a DualShock, else digital */
    setControllerMode: function (value) {
      dualShock = value === "analog";
      analog = dualShock;
      config = false;
      rumbleMap.fill(0xff);
    },
    /**
     * @param {number} deviceId - the port's number, 0 or 1
     * @returns {SerialDevice} this device
     */
    setId: function (deviceId) {
      id = deviceId;
      return this;
    },
    /** @param {Uint8Array} buffer - the card's 128 KB */
    setMemoryCard: buffer => {
      for (let i = 0; i < buffer.length; ++i) {
        memory[i] = buffer[i];
      }
    },
    // UI-only snapshot accessor for save/download/upload features. It does not
    // alter the serial memory-card protocol or card initialization behavior.
    getMemoryCard: () => new Uint8Array(memory),
    init: () => {
      mode = 0x00;
      response = [];
      received = [];
    },
    /** @param {number} byte - the command */
    buildMemCardResponse: byte => {
      mode = byte;
      switch (byte) {
        case 0x52:
          // OpenBIOS reads the reply to 0x52 on the next IRQ. The command
          // transfer therefore returns FLAG immediately; there is no dummy 0.
          setResponseBlock([memoryCardFlag, 0x5a, 0x5d, 0x00, -1, 0x5c, 0x5d, -1, -1], [-1, 0x47]);
          break;
        case 0x57:
          setResponseBlock([memoryCardFlag, 0x5a, 0x5d, -1, -1], [-1, 0x5c, 0x5d, 0x47]);
          break;
        default:
          response.push(0xff);
          break;
      }
    },
    /** @param {number} byte - the command */
    buildControllerResponse: function (byte) {
      mode = byte;
      commandConfig = config;
      const buttons = [this.lo, this.hi];
      const inputs = [...buttons, this.rx, this.ry, this.lx, this.ly];
      if (byte === 0x42 || (dualShock && byte === 0x43)) {
        const header = config ? 0xf3 : analog ? 0x73 : 0x41;
        response.push(header, 0x5a, ...(config && byte === 0x43 ? [0, 0, 0, 0, 0, 0] :
          (config || analog) ? inputs : buttons));
        return;
      }
      if (!dualShock || !config) {
        response.push(0xff);
        return;
      }
      switch (byte) {
        case 0x44: response.push(0xf3, 0x5a, 0, 0, 0, 0, 0, 0); break;
        case 0x45: response.push(0xf3, 0x5a, 1, 2, analog ? 1 : 0, 2, 1, 0); break;
        case 0x46: response.push(0xf3, 0x5a, 0, 0, 1, 2, 0, 10); break;
        case 0x47: response.push(0xf3, 0x5a, 0, 0, 2, 0, 1, 0); break;
        case 0x4c: response.push(0xf3, 0x5a, 0, 0, 0, 4, 0, 0); break;
        case 0x4d: response.push(0xf3, 0x5a, ...rumbleMap); break;
        default: response.push(0xff); break;
      }
    },
    /**
     * @param {number} byte - what the console sends
     * @returns {number} what the device sends back
     */
    sendReceiveByte: byte => {
      const index = received.length;
      if (dualShock) { configure(byte, index); }
      if (response.length <= 0) { console.log(`#${id}: reading unexpected in mode $${hex(mode, 2)}`); }
      let data = response.shift() || 0;

      if (data === -1 && mode === 0x52) { data = cardReadByte(index); }
      if (data === -1 && mode === 0x57) { data = cardWriteByte(index, byte); }

      received.push(byte);
      return data & 0xff;
    },
    hasMore: () => response.length > 0,
    isMemoryCardFastReadStart: () => mode === 0x52 && received.length === 7
  }
})

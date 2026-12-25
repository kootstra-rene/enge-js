mdlr('enge:psx:spu', ({ include }) => {

  include('[decl]enge:psx:state');
  const { machine } = include('enge:psx:state');
  const { psx, cpu, cdr, map16 } = machine;
  const { hex } = include('enge:hex');

  const reverb = include('enge:psx:spu-reverb');

  // The SPU produces samples at 44100 Hz. They go out in small chunks, to what the page plays them
  // with (`openAudio` of the machine, see enge:psx:spu-output).
  const CHUNK_FRAMES = 512; // ~11.6 ms

  const memory = new Uint8Array(512 * 1024);
  const voices = new Array(24);
  const view = new DataView(memory.buffer);

  const regs = new Map;

  /** @type {AudioOutput | null} */
  let output = null;

  const newChunk = () => {
    left = new Float32Array(CHUNK_FRAMES);
    right = new Float32Array(CHUNK_FRAMES);
    writeIndex = 0;
  }

  const flushChunk = () => {
    output?.write({ left, right });
    newChunk();
  }

  const init = () => {
    newChunk();
    output = machine.openAudio?.() ?? null;
  }

  // the voices written to key-on restart, and their ENDX bits clear
  const serviceKeyOn = () => {
    for (let i = 0; i < 24; ++i) {
      if (!(keyOnPending & (1 << i))) { continue; }
      voices[i].keyOn();
      spu.ENDX &= ~(1 << i);
    }
    keyOnPending = 0;
  };

  psx.addEvent(0, (self) => {
    psx.updateEvent(self, 768); // 1 sample
    if (!left || !right) { return; }

    SPUSTAT &= ~(0x003F);
    SPUSTAT |= (SPUSTATm & 0x003F);

    ++totalSamples;

    let l = 0, r = 0;

    const captureIndex = (totalSamples % 0x200) << 1;
    spu.checkIrq();

    // Key-on is serviced every other sample, at least a sample after the
    // write: ENDX clears and the voice restarts (it fetches block headers
    // for three samples and starts its envelope on the fourth).
    if (keyOnPending && !(totalSamples & 1) && totalSamples >= keyOnWrittenAt + 2) { serviceKeyOn(); }

    let audio = [0.0, 0.0];
    let reverbLeft = 0.0, reverbRight = 0.0;
    let previousVoiceOutput = 0;
    for (let voice of voices) {
      const active = voice.advance(memory, audio, previousVoiceOutput);
      previousVoiceOutput = voice.lastVolume;
      // voices 1 and 3 write their enveloped sample, before the voice
      // volume, to a capture buffer every sample
      if (voice.capture) { view.setInt16(voice.capture + captureIndex, voice.lastVolume, true); }
      if (!active) { continue; }

      l += audio[0];
      r += audio[1];

      if (voice.reverb) {
        reverbLeft += audio[0];
        reverbRight += audio[1];
      }
    }

    var cdxa = [0.0, 0.0];
    cdr.nextpcm(cdxa);

    let cdSampleL = (cdxa[0] * cdVolumeLeft);
    let cdSampleR = (cdxa[1] * cdVolumeRight);
    {
      // Capture CD samples before output volume, including while muted.
      const mono = (cdxa[0] * 0x8000) >>> 0;
      view.setInt16(0x0000 + captureIndex, mono, true);
    }
    {
      const mono = (cdxa[1] * 0x8000) >>> 0;
      view.setInt16(0x0400 + captureIndex, mono, true);
    }
    l += cdSampleL;
    r += cdSampleR;

    if (SPUCNT & 0x04) {
      reverbLeft += cdSampleL;
      reverbRight += cdSampleR;
    }
    if (SPUCNT & 0x80) {
      const [rl, rr] = reverb.advance(totalSamples, reverbLeft, reverbRight, view);
      l += rl;
      r += rr;
    }

    l = (l * mainVolumeLeft);
    r = (r * mainVolumeRight);

    left[writeIndex] = l;//Math.max(Math.min(l, 1.0), -1.0);
    right[writeIndex] = r;//Math.max(Math.min(r, 1.0), -1.0);
    if (++writeIndex === CHUNK_FRAMES) { flushChunk(); }

    if (captureIndex === 0x000) {
      SPUSTAT &= ~0x0800;
    }
    if (captureIndex === 0x200) {
      SPUSTAT |= 0x0800;
    }
  });

  let left = null;
  let right = null;
  let ramOffset = 0;
  let irqOffset = 0;
  let writeIndex = 0;
  let totalSamples = 0;
  let keyOnPending = 0;    // voices keyed on, waiting for the key-on service
  let keyOnWrittenAt = 0;  // the sample count at the last KON write

  let SPUCNT = 0x0000;
  let SPUSTAT = 0x0000;
  let SPUSTATm = 0x0000;

  let mainVolumeLeft = 0.0;
  let mainVolumeRight = 0.0;
  let cdVolumeLeft = 0.0;
  let cdVolumeRight = 0.0;
  let extVolumeLeft = 0.0;
  let extVolumeRight = 0.0;

  /**
   * @typedef {object} SwitchedVoice - a voice (`enge:psx:spu-voice`), as the registers with a bit for each voice use it
   * @property {() => void} keyOff
   * @property {(enabled: boolean) => void} modOn
   * @property {() => void} noiseOn
   * @property {(enabled: number) => void} echoOn
   */

  /**
   * What a bit of the registers with a bit for each voice does: `bit` is not 0 when it is set.
   * @typedef {(voice: SwitchedVoice, bit: number) => void} VoiceAction
   */

  /**
   * @param {SwitchedVoice} voice
   * @param {number} bit
   */
  const keyOffVoice = (voice, bit) => { if (bit) { voice.keyOff(); } };
  /**
   * @param {SwitchedVoice} voice
   * @param {number} bit
   */
  const modulateVoice = (voice, bit) => { voice.modOn(bit !== 0); };
  /**
   * @param {SwitchedVoice} voice
   * @param {number} bit
   */
  const noiseVoice = (voice, bit) => { if (bit) { voice.noiseOn(); } };
  /**
   * @param {SwitchedVoice} voice
   * @param {number} bit
   */
  const echoVoice = (voice, bit) => { voice.echoOn(bit); };

  /**
   * @param {number} first - the voice of bit 0
   * @param {number} count
   * @param {number} data - the register
   * @param {VoiceAction} action
   */
  const forVoices = (first, count, data, action) => {
    for (let i = 0; i < count; ++i) { action(voices[first + i], data & (1 << i)); }
  };

  /**
   * @param {number} data - the register: signed, 0x8000 for all of it
   * @returns {number}
   */
  const inputVolume = data => ((data << 16) >> 16) / 0x8000;

  /** @param {number} data - SPUCNT */
  const writeControl = (data) => {
    if ((SPUCNT ^ data) & 0x80) { console.log('reverb', data & 0x80 ? 'on' : 'off'); }
    SPUCNT = data;
    if ((!left || !right) && SPUCNT & 0x8000) { init(); }
    // Writing SPUCNT bit 6 (IRQ enable) as 0 acknowledges the IRQ:
    // SPUSTAT bit 6 clears, and stays clear until the IRQ is enabled
    // again and the address matches.
    if (!(SPUCNT & (1 << 6))) { SPUSTAT &= ~(0x0040); }
    // todo: delayed application of bits 0-5
    SPUSTATm = (SPUCNT & 0x003F);
  };

  let spu = {
    ENDX: 0x00ffffff,

    silence: () => {
      if (left && right) {
        writeIndex = 0;
        output?.clear();
      }
    },

    getVolume: data => {
      return ((data << 17) >> 17) / 0x4000;
    },

    getInt16: addr => {
      switch (addr) {
        case 0x1daa: return SPUCNT;
        case 0x1dae: return (SPUSTAT & ~0x3f) | (SPUCNT & 0x3f);
        case 0x1d9c: return spu.ENDX & 0xffff;
        case 0x1d9e: return spu.ENDX >>> 16;
        default:
          if ((addr >= 0x1c00) && (addr < 0x1d80)) {
            const id = (addr - 0x1c00) >> 4;
            return voices[id].rd16(addr & 0xf);
          }
          if ((addr >= 0x1dc0) && (addr < 0x1e00)) {
            return reverb.rd16(addr);
          }
          if ((addr >= 0x1e00) && (addr < 0x1e60)) {
            return voices[(addr - 0x1e00) >> 2].volx(addr & 2);
          }
          return regs.get(addr);
      }
    },

    /**
     * @param {number} addr
     * @param {number} data
     */
    setInt16: (addr, data) => {
      data &= 0xffff;
      regs.set(addr, data);

      switch (addr) {
        case 0x1d80:
          mainVolumeLeft = spu.getVolume(data);
          break;
        case 0x1d82:
          mainVolumeRight = spu.getVolume(data);
          break;
        case 0x1d84:
          reverb.wr16(addr, data);
          break;
        case 0x1d86:
          reverb.wr16(addr, data);
          break;
        // KON is a register: a write replaces the voices waiting for the
        // key-on service (a second write before the service drops the first)
        case 0x1d88:
          keyOnPending = (keyOnPending & 0xff0000) | data;
          keyOnWrittenAt = totalSamples;
          break
        case 0x1d8a:
          keyOnPending = (keyOnPending & 0xffff) | ((data & 0xff) << 16);
          keyOnWrittenAt = totalSamples;
          break
        case 0x1d8c: forVoices(0, 16, data, keyOffVoice); break;
        case 0x1d8e: forVoices(16, 8, data, keyOffVoice); break;
        case 0x1d90: forVoices(0, 16, data, modulateVoice); break;
        case 0x1d92: forVoices(16, 8, data, modulateVoice); break;
        case 0x1d94: forVoices(0, 16, data, noiseVoice); break;
        case 0x1d96: forVoices(16, 8, data, noiseVoice); break;
        case 0x1d98: forVoices(0, 16, data, echoVoice); break;
        case 0x1d9a: forVoices(16, 8, data, echoVoice); break;
        case 0x1d9c:  // readonly Voice 0..15 on/off
          break
        case 0x1d9e:  // readonly Voice 16..23 on/off
          break
        case 0x1da0:  // ??? Legend of Dragoon
          break
        case 0x1da2:
          reverb.wr16(addr, data);
          break
        case 0x1da4: irqOffset = data << 3;
          break
        case 0x1da6: ramOffset = data << 3;
          break
        case 0x1da8:
          ramOffset = ramOffset % memory.byteLength;
          view.setInt16(ramOffset, data, true);
          ramOffset += 2;
          spu.checkIrq();
          break
        case 0x1dac: break
        case 0x1daa:
          writeControl(data);
          break
        case 0x1dae:  // SPUSTAT (read-only)
          break
        case 0x1db0:
          cdVolumeLeft = inputVolume(data);
          break
        case 0x1db2:
          cdVolumeRight = inputVolume(data);
          break
        case 0x1db4:
          extVolumeLeft = inputVolume(data);
          break
        case 0x1db6:
          extVolumeRight = inputVolume(data);
          break
        case 0x1db8:  // ??? Legend of Dragoon
          break
        case 0x1dba:  // ??? Legend of Dragoon 
          break
        case 0x1dbc:  // ??? Legend of Dragoon 
          break
        case 0x1dbe:  // ??? Legend of Dragoon 
          break
        default:
          if ((addr >= 0x1c00) && (addr < 0x1d80)) {
            const id = (addr - 0x1c00) >>> 4;
            const voice = voices[id];

            voice.wr16(addr & 15, data);
            break;
          }
          if ((addr >= 0x1dc0) && (addr < 0x1e00)) {
            reverb.wr16(addr, data);
            break;
          }
          console.log('spu.setInt16:', hex(addr, 4), hex(data));
        // abort(hex(addr, 4));
      }
    },

    /** @type {DmaTransfer} */
    dmaTransferMode0200: (addr, blck) => {
      if (!(addr & 0x007fffff)) { return 0x10; }

      let transferSize = ((blck >> 16) * (blck & 0xFFFF) * 4) >>> 0;
      machine.clearCodeCache(addr, transferSize);

      while (transferSize > 0) {
        ramOffset = ramOffset % memory.byteLength;
        const data = view.getInt16(ramOffset, true);
        map16[(addr & 0x001fffff) >>> 1] = data;
        ramOffset += 2;
        transferSize -= 2;
        addr += 2;
      }

      return (blck >> 16) * (blck & 0xFFFF);
    },

    /** @type {DmaTransfer} */
    dmaTransferMode0201: (addr, blck) => {
      if (!(addr & 0x007fffff)) { return 0x10; }

      let transferSize = ((blck >> 16) * (blck & 0xFFFF) * 4) >>> 0;

      while (transferSize > 0) {
        ramOffset = ramOffset % memory.byteLength;
        const data = map16[(addr & 0x001fffff) >>> 1];
        view.setInt16(ramOffset, data, true);
        spu.checkIrq();
        ramOffset += 2;
        transferSize -= 2;
        addr += 2;
      }

      return (blck >> 16) * (blck & 0xFFFF);
    },

    checkIrq: voice => {
      if ((SPUCNT & 0x8040) !== 0x8040) { return; }

      const captureIndex = (totalSamples % 0x200) << 1;

      let irq = false;
      if (voice !== undefined) {
        irq = voice.checkIrq(irqOffset);
      }
      else {
        if (ramOffset === irqOffset) {
          irq = true;
        }
        // The four 1 KiB capture buffers share the same sample position.
        // RAM transfer control bits 2/3 enable capture writes and their IRQs.
        if ((regs.get(0x1dac) & 0x0c) && irqOffset < 0x1000 &&
            (irqOffset & 0x3ff) === captureIndex) {
          irq = true;
        }
      }

      // The flag latches: while it is set, further matches raise nothing.
      if (irq && !(SPUSTAT & 0x0040)) {
        cpu.raiseIrq(0x0200);
        SPUSTAT |= 0x0040;
      }
    }
  }

  //- init
  for (let i = 0; i < 24; ++i) {
    // mdlr does not cache compiled modules, so this works perfectly
    const { voice } = include('enge:psx:spu-voice', { 'enge:psx:state': { machine } });
    voices[i] = voice.setId(i);
  }

  //- lookup tables
  const xa2flt = new Float32Array(16 * 2);
  xa2flt.fill(0.0);

  xa2flt[2] = 60 / 64; xa2flt[3] = 0 / 64; //- [K0:+0.953125][K1:+0.000000]
  xa2flt[4] = 115 / 64; xa2flt[5] = -52 / 64; //- [K0:+1.796875][K1:-0.812500]
  xa2flt[6] = 98 / 64; xa2flt[7] = -55 / 64; //- [K0:+1.531250][K1:-0.859375]
  xa2flt[8] = 122 / 64; xa2flt[9] = -60 / 64; //- [K0:+1.906250][K1:-0.937500]

  const xa2pcm = new Float32Array(16 * 256 * 2);

  const factor = 32768.0;

  for (let shift = 0; shift < 16; ++shift) {
    for (let index = 0; index < 256; ++index) {
      const offset = ((shift << 8) + index) << 1;

      var sample = (index & 0xF0) << 8;
      if (sample & 0x8000) { sample |= 0xFFFF0000 };
      xa2pcm[offset + 1] = (sample >> shift) / factor;

      var sample = (index & 0x0F) << 12;
      if (sample & 0x8000) { sample |= 0xFFFF0000 };
      xa2pcm[offset + 0] = (sample >> shift) / factor;
    }
  }

  return { spu, xa2flt, xa2pcm };

})

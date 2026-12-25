/**
 * The registers of a test machine (`hardware` of `enge:psx:test-hw`) under their nugget names
 * (common/hardware/*.h), and a typed array over its RAM (`RamBuffer`).
 */
mdlr('[decl]enge:psx:test-hw', () => {

  /**
   * A typed array over emulated RAM, which knows its address there.
   * @typedef {(Uint8Array & { address: number }) | (Int16Array & { address: number })} RamBuffer
   */

  /** @typedef {{ MADR: number, BCR: number, CHCR: number }} DmaChannelRegisters - of one DMA channel, each 32 bits */
  /** @typedef {{ value: number, mode: number, target: number }} CounterRegisters - of one root counter, each 16 bits */
  /** @typedef {{ fifo: number, stat: number, mode: number, ctrl: number, baudRate: number }} SioRegisters - of one serial port */

  /**
   * @typedef {object} SpuVoiceRegisters - of one voice, each 16 bits
   * @property {number} volumeLeft
   * @property {number} volumeRight
   * @property {number} sampleRate
   * @property {number} sampleStartAddr
   * @property {number} adsrLo
   * @property {number} adsrHi
   * @property {number} currentVolume
   * @property {number} sampleRepeatAddr
   */

  /**
   * @typedef {object} SpuReverbRegisters - the reverb's, each 16 bits
   * @property {number} dAPF1
   * @property {number} dAPF2
   * @property {number} vIIR
   * @property {number} vCOMB1
   * @property {number} vCOMB2
   * @property {number} vCOMB3
   * @property {number} vCOMB4
   * @property {number} vWALL
   * @property {number} vAPF1
   * @property {number} vAPF2
   * @property {number} mLSAME
   * @property {number} mRSAME
   * @property {number} mLCOMB1
   * @property {number} mRCOMB1
   * @property {number} mLCOMB2
   * @property {number} mRCOMB2
   * @property {number} dLSAME
   * @property {number} dRSAME
   * @property {number} mLDIFF
   * @property {number} mRDIFF
   * @property {number} mLCOMB3
   * @property {number} mRCOMB3
   * @property {number} mLCOMB4
   * @property {number} mRCOMB4
   * @property {number} dLDIFF
   * @property {number} dRDIFF
   * @property {number} mLAPF1
   * @property {number} mRAPF1
   * @property {number} mLAPF2
   * @property {number} mRAPF2
   * @property {number} vLIN
   * @property {number} vRIN
   */

  /**
   * A register reads and writes over the bus with its C width; a constant is a number as it is.
   * @typedef {object} TestHardware
   * @property {number} SBUS_DEV4_CTRL
   * @property {number} SBUS_DEV5_CTRL
   * @property {number} SBUS_COM_CTRL
   * @property {number} SPU_DELAY
   * @property {number} RAM_SIZE
   * @property {number} IREG
   * @property {number} IMASK
   * @property {number} DPCR
   * @property {number} DICR
   * @property {number} GPU_DATA
   * @property {number} GPU_STATUS
   * @property {number} SPU_VOL_MAIN_LEFT
   * @property {number} SPU_VOL_MAIN_RIGHT
   * @property {number} SPU_REVERB_LEFT
   * @property {number} SPU_REVERB_RIGHT
   * @property {number} SPU_KEY_ON_LOW
   * @property {number} SPU_KEY_ON_HIGH
   * @property {number} SPU_KEY_OFF_LOW
   * @property {number} SPU_KEY_OFF_HIGH
   * @property {number} SPU_PITCH_MOD_LOW
   * @property {number} SPU_PITCH_MOD_HIGH
   * @property {number} SPU_NOISE_EN_LOW
   * @property {number} SPU_NOISE_EN_HIGH
   * @property {number} SPU_REVERB_EN_LOW
   * @property {number} SPU_REVERB_EN_HIGH
   * @property {number} SPU_ENDX_LOW
   * @property {number} SPU_ENDX_HIGH
   * @property {number} SPU_REVERB_ADDR
   * @property {number} SPU_IRQ_ADDR
   * @property {number} SPU_RAM_DTA
   * @property {number} SPU_RAM_DATA
   * @property {number} SPU_CTRL
   * @property {number} SPU_RAM_DTC
   * @property {number} SPU_STATUS
   * @property {number} SPU_VOL_CD_LEFT
   * @property {number} SPU_VOL_CD_RIGHT
   * @property {number} SPU_VOL_EXT_LEFT
   * @property {number} SPU_VOL_EXT_RIGHT
   * @property {DmaChannelRegisters[]} DMA_CTRL - by channel
   * @property {number} DMA_MDECIN
   * @property {number} DMA_MDECOUT
   * @property {number} DMA_GPU
   * @property {number} DMA_CDROM
   * @property {number} DMA_SPU
   * @property {number} DMA_PIO
   * @property {number} DMA_GPUOTC
   * @property {number} IRQ_VBLANK
   * @property {number} IRQ_GPU
   * @property {number} IRQ_CDROM
   * @property {number} IRQ_DMA
   * @property {number} IRQ_TIMER0
   * @property {number} IRQ_TIMER1
   * @property {number} IRQ_TIMER2
   * @property {number} IRQ_CONTROLLER
   * @property {number} IRQ_SIO
   * @property {number} IRQ_SPU
   * @property {number} IRQ_PIO
   * @property {CounterRegisters[]} COUNTERS
   * @property {SioRegisters[]} SIOS
   * @property {SpuVoiceRegisters[]} SPU_VOICES
   * @property {SpuReverbRegisters} SPU_REVERB
   * @property {(n: number) => number} VOLXL - a voice's current volume left, signed
   * @property {(n: number) => number} VOLXR - and right
   * @property {(addr: number, Type: Uint8ArrayConstructor|Int16ArrayConstructor, length: number) => RamBuffer} ram - a typed array over RAM at an address: writes land there at once
   * @property {(Type: Uint8ArrayConstructor|Int16ArrayConstructor, length: number) => RamBuffer} alloc - a new one, zeroed
   * @property {(array: RamBuffer) => number} addressOf
   */

});

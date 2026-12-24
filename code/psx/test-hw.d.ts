// Auto-generated from [decl]enge:psx:test-hw — do not edit

/** A typed array over emulated RAM, which knows its address there. */
export type RamBuffer = Uint8Array & { address: number } | Int16Array & { address: number };

export type DmaChannelRegisters = {
  MADR: number;
  BCR: number;
  CHCR: number;
};

export type CounterRegisters = {
  value: number;
  mode: number;
  target: number;
};

export type SioRegisters = {
  fifo: number;
  stat: number;
  mode: number;
  ctrl: number;
  baudRate: number;
};

export type SpuVoiceRegisters = {
  volumeLeft: number;
  volumeRight: number;
  sampleRate: number;
  sampleStartAddr: number;
  adsrLo: number;
  adsrHi: number;
  currentVolume: number;
  sampleRepeatAddr: number;
};

export type SpuReverbRegisters = {
  dAPF1: number;
  dAPF2: number;
  vIIR: number;
  vCOMB1: number;
  vCOMB2: number;
  vCOMB3: number;
  vCOMB4: number;
  vWALL: number;
  vAPF1: number;
  vAPF2: number;
  mLSAME: number;
  mRSAME: number;
  mLCOMB1: number;
  mRCOMB1: number;
  mLCOMB2: number;
  mRCOMB2: number;
  dLSAME: number;
  dRSAME: number;
  mLDIFF: number;
  mRDIFF: number;
  mLCOMB3: number;
  mRCOMB3: number;
  mLCOMB4: number;
  mRCOMB4: number;
  dLDIFF: number;
  dRDIFF: number;
  mLAPF1: number;
  mRAPF1: number;
  mLAPF2: number;
  mRAPF2: number;
  vLIN: number;
  vRIN: number;
};

/** A register reads and writes over the bus with its C width; a constant is a number as it is. */
export type TestHardware = {
  SBUS_DEV4_CTRL: number;
  SBUS_DEV5_CTRL: number;
  SBUS_COM_CTRL: number;
  SPU_DELAY: number;
  RAM_SIZE: number;
  IREG: number;
  IMASK: number;
  DPCR: number;
  DICR: number;
  GPU_DATA: number;
  GPU_STATUS: number;
  SPU_VOL_MAIN_LEFT: number;
  SPU_VOL_MAIN_RIGHT: number;
  SPU_REVERB_LEFT: number;
  SPU_REVERB_RIGHT: number;
  SPU_KEY_ON_LOW: number;
  SPU_KEY_ON_HIGH: number;
  SPU_KEY_OFF_LOW: number;
  SPU_KEY_OFF_HIGH: number;
  SPU_PITCH_MOD_LOW: number;
  SPU_PITCH_MOD_HIGH: number;
  SPU_NOISE_EN_LOW: number;
  SPU_NOISE_EN_HIGH: number;
  SPU_REVERB_EN_LOW: number;
  SPU_REVERB_EN_HIGH: number;
  SPU_ENDX_LOW: number;
  SPU_ENDX_HIGH: number;
  SPU_REVERB_ADDR: number;
  SPU_IRQ_ADDR: number;
  SPU_RAM_DTA: number;
  SPU_RAM_DATA: number;
  SPU_CTRL: number;
  SPU_RAM_DTC: number;
  SPU_STATUS: number;
  SPU_VOL_CD_LEFT: number;
  SPU_VOL_CD_RIGHT: number;
  SPU_VOL_EXT_LEFT: number;
  SPU_VOL_EXT_RIGHT: number;
  /** by channel */
  DMA_CTRL: DmaChannelRegisters[];
  DMA_MDECIN: number;
  DMA_MDECOUT: number;
  DMA_GPU: number;
  DMA_CDROM: number;
  DMA_SPU: number;
  DMA_PIO: number;
  DMA_GPUOTC: number;
  IRQ_VBLANK: number;
  IRQ_GPU: number;
  IRQ_CDROM: number;
  IRQ_DMA: number;
  IRQ_TIMER0: number;
  IRQ_TIMER1: number;
  IRQ_TIMER2: number;
  IRQ_CONTROLLER: number;
  IRQ_SIO: number;
  IRQ_SPU: number;
  IRQ_PIO: number;
  COUNTERS: CounterRegisters[];
  SIOS: SioRegisters[];
  SPU_VOICES: SpuVoiceRegisters[];
  SPU_REVERB: SpuReverbRegisters;
  /** a voice's current volume left, signed */
  VOLXL: (n: number) => number;
  /** and right */
  VOLXR: (n: number) => number;
  /** a typed array over RAM at an address: writes land there at once */
  ram: (addr: number, Type: Uint8ArrayConstructor | Int16ArrayConstructor, length: number) => RamBuffer;
  /** a new one, zeroed */
  alloc: (Type: Uint8ArrayConstructor | Int16ArrayConstructor, length: number) => RamBuffer;
  addressOf: (array: RamBuffer) => number;
};

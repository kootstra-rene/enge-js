// Auto-generated from [decl]enge:psx:state — do not edit

import type { CacheEntry, PsxEventCallback, Scheduler, SerialDevice } from './psx.d.js';

export type MemoryRead = (addr: number) => number;

export type MemoryWrite = (addr: number, data: number) => void;

export type DmaTransfer = (addr: number, blck: number) => number;

export type FrameClock = {
  /** of the last animation frame */
  timeStamp: number;
  /** the time the machine was running */
  realtime: number;
  /** the time it has emulated */
  emutime: number;
  /** animation frames */
  counter: number;
};

export type Settings = {
  /** the render scale: 1, 2, 4 or 8 */
  quality: number;
  /** the highest the GPU can do; set by the renderer, not stored */
  maxQuality?: number;
  /** the part of the picture left out at its edges */
  overscan: number;
  tvEffect: boolean;
  ambilight: boolean;
  fullResTextures: boolean;
  /** the filter's number (see `enge:webgl2`) */
  textureFilter: number;
  /** the filter's number */
  spriteFilter: number;
  /** 0 off, 1 smooth, 2 xBR */
  fmvFilter: number;
  /** 0 off, 1 xBR, 2 Super-xBR */
  screenFilter: number;
  /** 'analog' for a DualShock, else digital */
  controllerMode?: string;
  /** sets the quality, true for the next one, and shows it */
  updateQuality?: (quality?: number | boolean) => void;
};

export type AudioChunk = {
  left: Float32Array;
  right: Float32Array;
};

export type AudioOutput = {
  /** plays it after those before it, and takes the arrays over */
  write: (chunk: AudioChunk) => void;
  /** drops what is not played yet */
  clear: () => void;
};

export type VramImage = {
  x: number;
  y: number;
  w: number;
  h: number;
  buffer: Uint16Array;
  /** how many pixels of the buffer are the image's; the GPU's own image says it */
  pixelCount?: number;
};

export type CdTrack = {
  id: number;
  begin: number;
  end: number;
  data?: boolean;
  audio?: boolean;
  /** of a CUE sheet: which file it is in */
  fileIndex?: number;
  /** and the sector of that file it starts at */
  fileBegin?: number;
};

export type PacketWords = Int32Array | number[];

export type Renderer = {
  /** 'webgl', 'webgl2' or 'webgpu', part of a save state */
  variant?: string;
  /** vertical blanks so far */
  fpsCounter: number;
  /** pictures shown so far */
  fpsRenderCounter: number;
  drawLine: (data: PacketWords, c1: number, xy1: number, c2: number, xy2: number) => void;
  /** textured when tx is given */
  drawTriangle: (data: PacketWords, c1: number, xy1: number, c2: number, xy2: number, c3: number, xy3: number, tx?: number, ty?: number, uv1?: number, uv2?: number, uv3?: number, cl?: number) => void;
  drawRectangle: (data: PacketWords, tx?: number, ty?: number, cl?: number) => void;
  fillRectangle: (data: PacketWords) => void;
  /** reads VRAM into the buffer */
  loadImage: (x: number, y: number, w: number, h: number, buffer: Uint16Array) => void;
  /** writes the image to VRAM */
  storeImage: (img: VramImage) => void;
  moveImage: (sx: number, sy: number, dx: number, dy: number, w: number, h: number) => void;
  setDrawAreaTL: (x: number, y: number) => void;
  setDrawAreaBR: (x: number, y: number) => void;
  /** the drawing offset */
  setDrawAreaOF: (x: number, y: number) => void;
  updateDrawArea?: () => void;
  onVBlankBegin: () => void;
  onVBlankEnd: () => void;
  /** what part of VRAM is shown */
  setMode?: (mode: string) => void;
  /** VRAM, for a save state */
  getVramState?: () => Uint16Array | Uint8Array;
  setVramState?: (buffer: Uint16Array | Uint8Array) => void;
};

export type Cpu = {
  /** the general registers */
  gpr: Int32Array;
  /** the cop0 registers as written */
  cop?: Int32Array;
  cause: number;
  epc: number;
  sr: number;
  hi: number;
  lo: number;
  pc: number;
  /** I_STAT: the interrupts raised */
  istat: number;
  /** I_MASK: those that are let through */
  imask: number;
  /** the register a load in a delay slot still has to write, 0 for none */
  dr: number;
  /** its value */
  dv: number;
  /** moves stores out of RAM while the cache is isolated */
  forceWriteBits: number;
  /** forgets the load still to write */
  clearLoadDelay: () => void;
  raiseIrq: (mask: number) => void;
  setIrqLine: (mask: number, active: boolean) => void;
  /** reads a cop0 register */
  getCtrl: (reg: number) => number;
  /** writes one */
  setCtrl: (reg: number, value: number) => void;
  rfe: () => void;
  /** after the current block */
  requestInterruptCheck: () => void;
};

export type Joy = {
  /** what is in the two ports */
  devices: SerialDevice[];
  rd08r1040: () => number;
  rd16r1044: () => number;
  rd16r104a: () => number;
  rd16r104e: () => number;
  wr08r1040: (data: number) => void;
  wr16r1048: (data: number) => void;
  wr16r104a: (data: number) => void;
  wr16r104e: (data: number) => void;
};

export type Gte = {
  /** a register, as read at that time */
  get: (reg: number, at?: number) => number;
  set: (reg: number, value: number, at?: number) => void;
  command: (command: number, at?: number) => void;
  /** how long a command takes */
  cycles: (command: number) => number;
  /** the sub-pixel fraction of an SXY register */
  frac: (reg: number) => number;
  setFrac: (reg: number, frac: number) => void;
};

export type Pgxp = {
  enabled: boolean;
  /** whether ALU instructions carry fractions too */
  cpu?: boolean;
  debug?: boolean;
  /** the fraction of the word in RAM */
  fracAt: (addr: number, value: number) => number;
  noteVertex: (addr: number, value: number, frac: number) => void;
  noteDirect: (count: number) => void;
  /** stores a GTE register with its fraction */
  swc2: (rt: number, addr: number) => void;
  /** logs what the GPU found of the vertices it read since the last one: the line, empty when there was nothing to count */
  report: () => string;
};

export type Dma = {
  rd08: (reg: number) => number;
  rd16: (reg: number) => number;
  rd32: (reg: number) => number;
  wr08: (reg: number, data: number) => void;
  wr16: (reg: number, data: number) => void;
  wr32: (reg: number, data: number) => void;
  /** the MDEC is done: called by its event, which is not waiting any more after it */
  completeDMA1: PsxEventCallback;
};

export type Mdec = {
  rd32r1820: () => number;
  rd32r1824: () => number;
  wr32r1820: (data: number) => void;
  wr32r1824: (data: number) => void;
  dmaTransferMode0200: DmaTransfer;
  dmaTransferMode0201: DmaTransfer;
};

export type StallStatus = {
  /** blocks that ran in the last frame */
  blocksLastFrame: number;
  /** blocks it follows */
  watching: number;
  /** frames without a new block */
  quietFrames: number;
  /** a frame of more blocks than this is no wait loop */
  maxBlocks: number;
  /** frames the same blocks must run before it reports */
  stableFrames: number;
};

export type Stall = {
  enabled: boolean;
  /** a block is about to run */
  block: (entry: CacheEntry) => void;
  endFrame: () => void;
  /** records the next frames, then reports; says so */
  capture: () => string;
  /** how many blocks ran in the last frame */
  status: () => StallStatus;
  /** the last report, empty before the first */
  report: () => string;
};

export type MachineState = {
  /** cycles per second */
  PSX_SPEED: number;
  /** the options, such as `pgxp` and `debug-stall`: those of the page's address */
  params: URLSearchParams;
  /** whether the recompiler logs what it did, each second */
  logCompiler: boolean;
  /** all memory, by masked address */
  map: Int32Array;
  /** the same memory as bytes */
  map8: Int8Array;
  /** the same memory as halfwords */
  map16: Int16Array;
  /** the 2 MB of RAM of it */
  ram: DataView;
  /** the BIOS of it */
  rom: DataView;
  /** one for each word of RAM: not 0 when a compiled block has it */
  codeWords: Uint8Array;
  context: FrameClock;
  /** stops the machine, and throws */
  abort: (...args: (string | number)[]) => void;
  /** a BIOS call is made */
  trace: (pc: number, functionId: number) => void;
  /** keeps card 1 or 2 */
  saveMemoryCard: (slot: number, bytes: Uint8Array) => void;
  /** called when the SPU is turned on; null for a machine without sound */
  openAudio: (() => AudioOutput) | null;
  settings: Settings | null;
  renderer: Renderer | null;
  /** the next draw is another primitive */
  nextPrimitive: (samePacket?: boolean) => void;
  psx: Scheduler | null;
  cpu: Cpu | null;
  cpuException: ((id: number, pc: number) => CacheEntry) | null;
  cpuInterrupt: ((entry: CacheEntry) => CacheEntry) | null;
  joy: Joy | null;
  /** the CD-ROM drive (`enge:psx:cdr`) */
  cdr: unknown;
  mdc: Mdec | null;
  /** the GPU (`enge:psx:gpu`) */
  gpu: unknown;
  gte: Gte | null;
  pgxp: Pgxp | null;
  /** read by compiled code */
  pgxpMemFrac: Uint16Array | null;
  /** read by compiled code */
  pgxpGprFrac: Uint16Array | null;
  dma: Dma | null;
  memRead8: MemoryRead | null;
  memRead16: MemoryRead | null;
  memRead32: MemoryRead | null;
  memWrite8: MemoryWrite | null;
  memWrite16: MemoryWrite | null;
  memWrite32: MemoryWrite | null;
  getCacheEntry: ((pc: number) => CacheEntry) | null;
  /** memory was written by DMA */
  clearCodeCache: (addr: number, size: number) => void;
  /** a word of a compiled block was written */
  invalidateCodeWord: ((addr: number) => void) | null;
  /** compiled code takes the machine's parts again */
  recompile: (() => void) | null;
  /** the exception handler */
  vector: CacheEntry | null;
  /** the sound unit (`enge:psx:spu`) */
  spu: unknown;
  /** the filters of XA sound */
  xa2flt: Float32Array | null;
  /** its samples, by shift and byte */
  xa2pcm: Float32Array | null;
  stall: Stall | null;
};

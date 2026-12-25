// Auto-generated from [decl]enge:psx — do not edit

export type PsxEventCallback = (self: PsxEvent, clock: number) => void;

/** A scheduled event of the machine's clock (`psx.addEvent` of `enge:psx:core`). */
export type PsxEvent = {
  id: number;
  /** Waiting to run */
  active: boolean;
  /** When it runs */
  clock: number;
  /** When it was set */
  start: number;
  /** Runs it */
  cb: PsxEventCallback;
};

export type SchedulerState = {
  clock: number;
  eventClock: number;
  lastId: number;
  events?: { id: number, active: boolean, clock: number, start: number }[];
};

export type Scheduler = {
  /** cycles so far */
  clock: number;
  /** when the next event is due */
  eventClock: number;
  /** runs it after that many cycles */
  addEvent: (clocks: number, cb: PsxEventCallback) => PsxEvent;
  /** again, counted from when it was due */
  updateEvent: (event: PsxEvent, clocks: number) => PsxEvent;
  /** again, counted from now */
  setEvent: (event: PsxEvent, clocks: number) => PsxEvent;
  /** not any more */
  unsetEvent: (event: PsxEvent) => PsxEvent | undefined;
  /** how long ago it was set */
  eventCycles: (event: PsxEvent) => number;
  /** runs what is due, and gives the block to go on with */
  handleEvents: (entry: CacheEntry) => CacheEntry;
  /** for a save state */
  getState: () => SchedulerState;
  /** none leaves the clock as it is */
  setState: (state?: SchedulerState) => void;
};

/** One block of code, by the address it starts at (`getCacheEntry` of `enge:psx:rec`). */
export type CacheEntry = {
  /** Address of the block's first instruction */
  pc: number;
  /** Runs the block, or compiles it first (see lazyCompile of `enge:psx:rec`) */
  code: BlockCode | null;
  /** Start of the RAM range the compiled block covers */
  start?: number;
  /** End of that range, exclusive; 0 when not registered */
  end?: number;
};

/** Runs a block and gives the entry to run next. */
export type BlockCode = (psx: Scheduler) => CacheEntry;

export type SerialDevice = {
  /** the pad's first button byte, a bit cleared for each one pressed */
  lo: number;
  /** the pad's second button byte */
  hi: number;
  /** the left stick's x, 0-255 with 80h in the middle */
  lx: number;
  /** the left stick's y */
  ly: number;
  /** the right stick's x */
  rx: number;
  /** the right stick's y */
  ry: number;
  /** whether the pad sends its sticks */
  analogMode: boolean;
  /** 'analog' for a DualShock, else digital */
  setControllerMode: (value: string) => void;
  /** sets the port's number */
  setId: (deviceId: number) => SerialDevice;
  /** loads the card's 128 KB */
  setMemoryCard: (buffer: Uint8Array) => void;
  /** a copy of the card's 128 KB */
  getMemoryCard: () => Uint8Array;
  /** starts a new transfer */
  init: () => void;
  /** starts a memory card command */
  buildMemCardResponse: (byte: number) => void;
  /** starts a pad command */
  buildControllerResponse: (byte: number) => void;
  /** one byte each way */
  sendReceiveByte: (byte: number) => number;
  /** whether the device has more to send */
  hasMore: () => boolean;
  /** whether a card read is about to send its sector */
  isMemoryCardFastReadStart: () => boolean;
};

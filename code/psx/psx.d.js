/**
 * The shapes the machine's modules share: an event of the machine's clock (`PsxEvent`, from
 * `psx.addEvent` of `enge:psx:core`), and a block of recompiled code (`CacheEntry`, from
 * `enge:psx:rec`), which the cpu runs and the stall tracker counts; and what is plugged into a controller
 * port (`SerialDevice`, from `enge:psx:serial-device`).
 */
mdlr('[decl]enge:psx', () => {

  /** @typedef {(self: PsxEvent, clock: number) => void} PsxEventCallback - what an event runs: itself, and the clock then */

  /**
   * A scheduled event of the machine's clock (`psx.addEvent` of `enge:psx:core`).
   * @typedef {object} PsxEvent
   * @property {number} id
   * @property {boolean} active - Waiting to run
   * @property {number} clock - When it runs
   * @property {number} start - When it was set
   * @property {PsxEventCallback} cb - Runs it
   */

  /**
   * @typedef {object} SchedulerState - the clock and its events in a save state: an event without its callback
   * @property {number} clock
   * @property {number} eventClock
   * @property {number} lastId
   * @property {Array<{ id: number, active: boolean, clock: number, start: number }>} [events]
   */

  /**
   * @typedef {object} Scheduler - the machine's clock and its events (`psx` of `enge:psx:core`)
   * @property {number} clock - cycles so far
   * @property {number} eventClock - when the next event is due
   * @property {(clocks: number, cb: PsxEventCallback) => PsxEvent} addEvent - runs it after that many cycles
   * @property {(event: PsxEvent, clocks: number) => PsxEvent} updateEvent - again, counted from when it was due
   * @property {(event: PsxEvent, clocks: number) => PsxEvent} setEvent - again, counted from now
   * @property {(event: PsxEvent) => PsxEvent | undefined} unsetEvent - not any more
   * @property {(event: PsxEvent) => number} eventCycles - how long ago it was set
   * @property {(entry: CacheEntry) => CacheEntry} handleEvents - runs what is due, and gives the block to go on with
   * @property {() => SchedulerState} getState - for a save state
   * @property {(state?: SchedulerState) => void} setState - none leaves the clock as it is
   */

  /**
   * One block of code, by the address it starts at (`getCacheEntry` of `enge:psx:rec`).
   * @typedef {object} CacheEntry
   * @property {number} pc - Address of the block's first instruction
   * @property {BlockCode | null} code - Runs the block, or compiles it first (see lazyCompile of `enge:psx:rec`)
   * @property {number} [start] - Start of the RAM range the compiled block covers
   * @property {number} [end] - End of that range, exclusive; 0 when not registered
   */

  /**
   * Runs a block and gives the entry to run next.
   * @typedef {(this: CacheEntry, psx: Scheduler) => CacheEntry} BlockCode
   */

  /**
   * @typedef {object} SerialDevice - What is plugged into a controller port: a pad and its memory card (`enge:psx:serial-device`)
   * @property {number} lo - the pad's first button byte, a bit cleared for each one pressed
   * @property {number} hi - the pad's second button byte
   * @property {number} lx - the left stick's x, 0-255 with 80h in the middle
   * @property {number} ly - the left stick's y
   * @property {number} rx - the right stick's x
   * @property {number} ry - the right stick's y
   * @property {boolean} analogMode - whether the pad sends its sticks
   * @property {(value: string) => void} setControllerMode - 'analog' for a DualShock, else digital
   * @property {(deviceId: number) => SerialDevice} setId - sets the port's number
   * @property {(buffer: Uint8Array) => void} setMemoryCard - loads the card's 128 KB
   * @property {() => Uint8Array} getMemoryCard - a copy of the card's 128 KB
   * @property {() => void} init - starts a new transfer
   * @property {(byte: number) => void} buildMemCardResponse - starts a memory card command
   * @property {(byte: number) => void} buildControllerResponse - starts a pad command
   * @property {(byte: number) => number} sendReceiveByte - one byte each way
   * @property {() => boolean} hasMore - whether the device has more to send
   * @property {() => boolean} isMemoryCardFastReadStart - whether a card read is about to send its sector
   */

});

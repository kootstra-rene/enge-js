/**
 * What `enge:psx:state` holds (`MachineState`): the memory, what the page gives, and each part of the
 * machine, with the members other modules use of it. A part's own members are in its module.
 */
mdlr('[decl]enge:psx:state', ({ include }) => {

  include('[decl]enge:psx');

  /** @typedef {(addr: number) => number} MemoryRead - reads from a masked (`& 0x01ffffff`) address, and takes the time that costs */
  /** @typedef {(addr: number, data: number) => void} MemoryWrite - writes to a masked (`& 0x01ffffff`) address */
  /** @typedef {(addr: number, blck: number) => number} DmaTransfer - moves the words a DMA channel is set to; gives how many */

  /**
   * @typedef {object} FrameClock - the page's time against the machine's, in ms
   * @property {number} timeStamp - of the last animation frame
   * @property {number} realtime - the time the machine was running
   * @property {number} emutime - the time it has emulated
   * @property {number} counter - animation frames
   */

  /**
   * @typedef {object} Settings - the player's settings (`enge:settings`), as they are stored
   * @property {number} quality - the render scale: 1, 2, 4 or 8
   * @property {number} [maxQuality] - the highest the GPU can do; set by the renderer, not stored
   * @property {number} overscan - the part of the picture left out at its edges
   * @property {boolean} tvEffect
   * @property {boolean} ambilight
   * @property {boolean} fullResTextures
   * @property {number} textureFilter - the filter's number (see `enge:webgl2`)
   * @property {number} spriteFilter - the filter's number
   * @property {number} fmvFilter - 0 off, 1 smooth, 2 xBR
   * @property {number} screenFilter - 0 off, 1 xBR, 2 Super-xBR
   * @property {string} [controllerMode] - 'analog' for a DualShock, else digital
   * @property {(quality?: number | boolean) => void} [updateQuality] - sets the quality, true for the next one, and shows it
   */

  /** @typedef {{ left: Float32Array, right: Float32Array }} AudioChunk - samples of the SPU, at 44100 Hz */

  /**
   * @typedef {object} AudioOutput - what plays the samples
   * @property {(chunk: AudioChunk) => void} write - plays it after those before it, and takes the arrays over
   * @property {() => void} clear - drops what is not played yet
   */

  /**
   * @typedef {object} VramImage - a rectangle of VRAM, and its pixels
   * @property {number} x
   * @property {number} y
   * @property {number} w
   * @property {number} h
   * @property {Uint16Array} buffer
   * @property {number} [pixelCount] - how many pixels of the buffer are the image's; the GPU's own image says it
   */

  /**
   * @typedef {object} CdTrack - a track of the disc, in sectors from the start of the image; track 0 is the whole disc
   * @property {number} id
   * @property {number} begin
   * @property {number} end
   * @property {boolean} [data]
   * @property {boolean} [audio]
   * @property {number} [fileIndex] - of a CUE sheet: which file it is in
   * @property {number} [fileBegin] - and the sector of that file it starts at
   */

  /** @typedef {Int32Array | number[]} PacketWords - the words of a GP0 packet: the GPU's command buffer, or [command, xy, size] of a rectangle */

  /**
   * @typedef {object} Renderer - what the GPU draws with; the numbers of a draw say which word of the packet a colour, a vertex or a texture coordinate is
   * @property {string} [variant] - 'webgl', 'webgl2' or 'webgpu', part of a save state
   * @property {number} fpsCounter - vertical blanks so far
   * @property {number} fpsRenderCounter - pictures shown so far
   * @property {(data: PacketWords, c1: number, xy1: number, c2: number, xy2: number) => void} drawLine
   * @property {(data: PacketWords, c1: number, xy1: number, c2: number, xy2: number, c3: number, xy3: number, tx?: number, ty?: number, uv1?: number, uv2?: number, uv3?: number, cl?: number) => void} drawTriangle - textured when tx is given
   * @property {(data: PacketWords, tx?: number, ty?: number, cl?: number) => void} drawRectangle
   * @property {(data: PacketWords) => void} fillRectangle
   * @property {(x: number, y: number, w: number, h: number, buffer: Uint16Array) => void} loadImage - reads VRAM into the buffer
   * @property {(img: VramImage) => void} storeImage - writes the image to VRAM
   * @property {(sx: number, sy: number, dx: number, dy: number, w: number, h: number) => void} moveImage
   * @property {(x: number, y: number) => void} setDrawAreaTL
   * @property {(x: number, y: number) => void} setDrawAreaBR
   * @property {(x: number, y: number) => void} setDrawAreaOF - the drawing offset
   * @property {() => void} [updateDrawArea]
   * @property {() => void} onVBlankBegin
   * @property {() => void} onVBlankEnd
   * @property {(mode: string) => void} [setMode] - what part of VRAM is shown
   * @property {() => Uint16Array | Uint8Array} [getVramState] - VRAM, for a save state
   * @property {(buffer: Uint16Array | Uint8Array) => void} [setVramState]
   */

  /**
   * @typedef {object} Cpu - the registers, and the instructions compiled code calls (`enge:psx:cpu`)
   * @property {Int32Array} gpr - the general registers
   * @property {Int32Array} [cop] - the cop0 registers as written
   * @property {number} cause
   * @property {number} epc
   * @property {number} sr
   * @property {number} hi
   * @property {number} lo
   * @property {number} pc
   * @property {number} istat - I_STAT: the interrupts raised
   * @property {number} imask - I_MASK: those that are let through
   * @property {number} dr - the register a load in a delay slot still has to write, 0 for none
   * @property {number} dv - its value
   * @property {number} forceWriteBits - moves stores out of RAM while the cache is isolated
   * @property {() => void} clearLoadDelay - forgets the load still to write
   * @property {(mask: number) => void} raiseIrq
   * @property {(mask: number, active: boolean) => void} setIrqLine
   * @property {(reg: number) => number} getCtrl - reads a cop0 register
   * @property {(reg: number, value: number) => void} setCtrl - writes one
   * @property {() => void} rfe
   * @property {() => void} requestInterruptCheck - after the current block
   */

  /**
   * @typedef {object} Joy - the controller port (`enge:psx:serial`)
   * @property {SerialDevice[]} devices - what is in the two ports
   * @property {() => number} rd08r1040
   * @property {() => number} rd16r1044
   * @property {() => number} rd16r104a
   * @property {() => number} rd16r104e
   * @property {(data: number) => void} wr08r1040
   * @property {(data: number) => void} wr16r1048
   * @property {(data: number) => void} wr16r104a
   * @property {(data: number) => void} wr16r104e
   */

  /**
   * @typedef {object} Gte - the geometry engine (`enge:psx:gte`)
   * @property {(reg: number, at?: number) => number} get - a register, as read at that time
   * @property {(reg: number, value: number, at?: number) => void} set
   * @property {(command: number, at?: number) => void} command
   * @property {(command: number) => number} cycles - how long a command takes
   * @property {(reg: number) => number} frac - the sub-pixel fraction of an SXY register
   * @property {(reg: number, frac: number) => void} setFrac
   */

  /**
   * @typedef {object} Pgxp - sub-pixel positions (`enge:psx:pgxp`)
   * @property {boolean} enabled
   * @property {boolean} [cpu] - whether ALU instructions carry fractions too
   * @property {boolean} [debug]
   * @property {(addr: number, value: number) => number} fracAt - the fraction of the word in RAM
   * @property {(addr: number, value: number, frac: number) => void} noteVertex
   * @property {(count: number) => void} noteDirect
   * @property {(rt: number, addr: number) => void} swc2 - stores a GTE register with its fraction
   * @property {() => string} report - logs what the GPU found of the vertices it read since the last one: the line, empty when there was nothing to count
   */

  /**
   * @typedef {object} Dma - the DMA controller (`enge:psx:dma`)
   * @property {(reg: number) => number} rd08
   * @property {(reg: number) => number} rd16
   * @property {(reg: number) => number} rd32
   * @property {(reg: number, data: number) => void} wr08
   * @property {(reg: number, data: number) => void} wr16
   * @property {(reg: number, data: number) => void} wr32
   * @property {PsxEventCallback} completeDMA1 - the MDEC is done: called by its event, which is not waiting any more after it
   */

  /**
   * @typedef {object} Mdec - the picture decoder (`enge:psx:mdec`)
   * @property {() => number} rd32r1820
   * @property {() => number} rd32r1824
   * @property {(data: number) => void} wr32r1820
   * @property {(data: number) => void} wr32r1824
   * @property {DmaTransfer} dmaTransferMode0200
   * @property {DmaTransfer} dmaTransferMode0201
   */

  /**
   * @typedef {object} StallStatus - what the stall detector counts, and its limits
   * @property {number} blocksLastFrame - blocks that ran in the last frame
   * @property {number} watching - blocks it follows
   * @property {number} quietFrames - frames without a new block
   * @property {number} maxBlocks - a frame of more blocks than this is no wait loop
   * @property {number} stableFrames - frames the same blocks must run before it reports
   */

  /**
   * @typedef {object} Stall - finds wait loops (`enge:psx:stall`)
   * @property {boolean} enabled
   * @property {(entry: CacheEntry) => void} block - a block is about to run
   * @property {() => void} endFrame
   * @property {() => string} capture - records the next frames, then reports; says so
   * @property {() => StallStatus} status - how many blocks ran in the last frame
   * @property {() => string} report - the last report, empty before the first
   */

  /**
   * @typedef {object} MachineState - what the machine's modules share; a part is null until it is put in
   * @property {number} PSX_SPEED - cycles per second
   * @property {URLSearchParams} params - the options, such as `pgxp` and `debug-stall`: those of the page's address
   * @property {boolean} logCompiler - whether the recompiler logs what it did, each second
   * @property {Int32Array} map - all memory, by masked address
   * @property {Int8Array} map8 - the same memory as bytes
   * @property {Int16Array} map16 - the same memory as halfwords
   * @property {DataView} ram - the 2 MB of RAM of it
   * @property {DataView} rom - the BIOS of it
   * @property {Uint8Array} codeWords - one for each word of RAM: not 0 when a compiled block has it
   * @property {FrameClock} context
   * @property {(...args: (string | number)[]) => void} abort - stops the machine, and throws
   * @property {(pc: number, functionId: number) => void} trace - a BIOS call is made
   * @property {(slot: number, bytes: Uint8Array) => void} saveMemoryCard - keeps card 1 or 2
   * @property {(() => AudioOutput) | null} openAudio - called when the SPU is turned on; null for a machine without sound
   * @property {Settings | null} settings
   * @property {Renderer | null} renderer
   * @property {(samePacket?: boolean) => void} nextPrimitive - the next draw is another primitive
   * @property {Scheduler | null} psx
   * @property {Cpu | null} cpu
   * @property {((id: number, pc: number) => CacheEntry) | null} cpuException
   * @property {((entry: CacheEntry) => CacheEntry) | null} cpuInterrupt
   * @property {Joy | null} joy
   * @property {*} cdr - the CD-ROM drive (`enge:psx:cdr`)
   * @property {Mdec | null} mdc
   * @property {*} gpu - the GPU (`enge:psx:gpu`)
   * @property {Gte | null} gte
   * @property {Pgxp | null} pgxp
   * @property {Uint16Array | null} pgxpMemFrac - read by compiled code
   * @property {Uint16Array | null} pgxpGprFrac - read by compiled code
   * @property {Dma | null} dma
   * @property {MemoryRead | null} memRead8
   * @property {MemoryRead | null} memRead16
   * @property {MemoryRead | null} memRead32
   * @property {MemoryWrite | null} memWrite8
   * @property {MemoryWrite | null} memWrite16
   * @property {MemoryWrite | null} memWrite32
   * @property {((pc: number) => CacheEntry) | null} getCacheEntry
   * @property {(addr: number, size: number) => void} clearCodeCache - memory was written by DMA
   * @property {((addr: number) => void) | null} invalidateCodeWord - a word of a compiled block was written
   * @property {(() => void) | null} recompile - compiled code takes the machine's parts again
   * @property {CacheEntry | null} vector - the exception handler
   * @property {*} spu - the sound unit (`enge:psx:spu`)
   * @property {Float32Array | null} xa2flt - the filters of XA sound
   * @property {Float32Array | null} xa2pcm - its samples, by shift and byte
   * @property {Stall | null} stall
   */

});

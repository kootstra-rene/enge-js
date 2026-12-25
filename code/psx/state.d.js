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

  /** @typedef {{ x: number, y: number, w: number, h: number }} DisplayArea - the part of VRAM that is shown, in VRAM pixels */

  /** @typedef {{ next: number, words: number, done: boolean }} LinkedListStep - a stretch of a display list: the address to go on at, the words it took, and whether the list ended */

  /**
   * @typedef {object} Gpu - the GPU (`enge:psx:gpu`): its registers as the renderers and the timers read them, and its ports
   * @property {number} status - GPUSTAT
   * @property {number} dispL - the display range, in dots and lines
   * @property {number} dispR
   * @property {number} dispT
   * @property {number} dispB
   * @property {number} drawAreaX1 - the drawing area, in VRAM pixels
   * @property {number} drawAreaY1
   * @property {number} drawAreaX2
   * @property {number} drawAreaY2
   * @property {number} tp - the texture page's colour depth: 0 4-bit, 1 8-bit, 2 15-bit
   * @property {number} tx - the texture page's place in VRAM
   * @property {number} ty
   * @property {number} twin - the texture window, as written
   * @property {number} txflip - not 0 when rectangles' textures are mirrored
   * @property {number} tyflip
   * @property {number} quadU - added to the texture coordinates of the polygon being drawn
   * @property {number} quadV
   * @property {Uint16Array | null} pgxpFrac - the sub-pixel fractions of the packet's words, null when it has none
   * @property {VramImage} img - the image being transferred
   * @property {(() => void) | null} dreqWaiter - called when the GPU can take a DMA block again
   * @property {(cycles: number) => number} cyclesToDotClock
   * @property {() => DisplayArea} getDisplayArea
   * @property {(scanline: number) => void} onScanLine
   * @property {() => number} rd32r1810 - GPUREAD
   * @property {() => number} rd32r1814 - GPUSTAT
   * @property {(data: number) => void} wr32r1810 - GP0
   * @property {(data: number) => void} wr32r1814 - GP1
   * @property {(data: number) => void} cpuWriteGP0 - a GP0 word written by the CPU, at the CPU's time
   * @property {() => boolean} dmaBlockReady - whether a DMA block can be taken now
   * @property {() => number} drawStartAt - when the drawing in progress started
   * @property {DmaTransfer} dmaTransferMode0200 - VRAM to memory
   * @property {DmaTransfer} dmaTransferMode0201 - memory to GP0
   * @property {(addr: number, budget: number) => LinkedListStep} dmaLinkedListStep - walks a display list for at most that many words
   * @property {(addr: number, blck: number) => number | undefined} dmaLinkedListMode0002 - walks a whole display list; gives its words, nothing for address 0
   */

  /**
   * @typedef {object} RemoteFile - one file of a disc on the server, read in HTTP range chunks
   * @property {string} url
   * @property {number} size - in bytes
   * @property {Map<number, Uint8Array>} chunks - the chunks held, by index
   * @property {Map<number, Promise<Uint8Array>>} pending - the chunks being fetched, by index
   */

  /**
   * @template File
   * @typedef {object} CdImage - a disc that was put in the drive
   * @property {number} size - in bytes
   * @property {number} sectors - of 2352 bytes
   * @property {File[]} files - its files: their bytes (`Uint8Array`), or where they are on a server (`RemoteFile`)
   */

  /**
   * @typedef {object} CdrState - the drive, for a save state
   * @property {number} status
   * @property {number} statusCode
   * @property {number} ncmdread
   * @property {number} ncmdctrl
   * @property {number} cmdClock
   * @property {number} asyncCode
   * @property {number} asyncClock
   * @property {number} sectorOffset
   * @property {number} sectorIndex
   * @property {number} sectorEnd
   * @property {number} playIndex
   * @property {number} irq
   * @property {number} irqEnable
   * @property {number} mode
   * @property {boolean} mute
   * @property {number} currLoc
   * @property {number} seekLoc
   * @property {boolean} setlocPending
   * @property {number} ackStatus
   * @property {number} volCdLeft2SpuLeft
   * @property {number} volCdLeft2SpuRight
   * @property {number} volCdRight2SpuLeft
   * @property {number} volCdRight2SpuRight
   * @property {number} volConfigCdLeft2SpuLeft
   * @property {number} volConfigCdLeft2SpuRight
   * @property {number} volConfigCdRight2SpuLeft
   * @property {number} volConfigCdRight2SpuRight
   * @property {number} pcmidx
   * @property {number} pcmmax
   * @property {number} filterFile
   * @property {number} filterChan
   * @property {boolean} shellOpen
   * @property {number} currTrackIndex - of the disc's tracks, -1 for none
   * @property {number[]} results - the answer bytes not read yet
   * @property {number[]} params - the parameter bytes written
   * @property {Int8Array} sectorData - the sector in the buffer
   * @property {Float32Array} pcm
   * @property {Float32Array} xa
   * @property {number[]} sl
   * @property {number[]} sr
   */

  /**
   * @typedef {object} Cdr - the CD-ROM drive (`enge:psx:cdr`)
   * @property {() => number} rd08r1800
   * @property {() => number | undefined} rd08r1801 - the next answer byte, nothing when there is none
   * @property {() => number} rd08r1802
   * @property {() => number} rd08r1803
   * @property {(data: number) => void} wr08r1800
   * @property {(data: number) => void} wr08r1801
   * @property {(data: number) => void} wr08r1802
   * @property {(data: number) => void} wr08r1803
   * @property {number} mode - the drive's mode, as set by Setmode
   * @property {boolean} shellOpen
   * @property {(buf: number[]) => void} nextpcm - the next stereo sample of the disc's sound
   * @property {DmaTransfer} dmaTransferMode0000 - the sector's data to memory
   * @property {(tracks: CdTrack[]) => void} setTOC
   * @property {() => void} openShell
   * @property {(delayCycles?: number) => void} closeShell - at once, or that much later
   * @property {() => CdrState} getState
   * @property {(state: CdrState | null | undefined) => void} setState
   * @property {(data: { buffer: ArrayBuffer }) => void} setCdImage - a disc of one file, as a view of its bytes
   * @property {(dataBuffers: ArrayBuffer[]) => CdImage<Uint8Array>} setCdImages - a disc of files of whole 2352-byte sectors
   * @property {(url: string) => Promise<CdImage<RemoteFile>>} setCdImageURL - a disc on a server that answers byte ranges
   * @property {(urls: string[]) => Promise<CdImage<RemoteFile>>} setCdImageURLs - the same, of several files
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
   * @property {Cdr | null} cdr
   * @property {Mdec | null} mdc
   * @property {Gpu | null} gpu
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

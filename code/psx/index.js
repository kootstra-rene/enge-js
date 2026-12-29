mdlr('enge:psx:index', ({ include }) => {

  include('[decl]enge:psx:state');
  const { machine } = include('enge:psx:state');
  const { params, psx, cpu, cdr, gpu, spu, joy, stall, map, ram, rom, renderer, settings, context, PSX_SPEED, getCacheEntry, clearCodeCache } = machine;

  const { readStorageStream, writeStorageStream } = include('enge:utils');
  const { parseCatalog } = include('enge:catalog-csv');
  const { hasServer } = include('enge:server-presence');
  const { handleGamePads } = include('enge:psx:gamepad', { 'enge:psx:state': { machine } });

  /**
   * @typedef {object} TypedSnapshot - a typed array in a save state
   * @property {string} type - its constructor name
   * @property {string} data - its bytes in base64
   */

  /** @typedef {null | undefined | number | string | boolean | Function | ArrayBufferView | StateValue[] | {[key: string]: StateValue}} StateValue - a part of the emulator's state (cpu, gpu, psx, ...) */

  /** @typedef {null | number | string | boolean | TypedSnapshot | Snapshot[] | {[key: string]: Snapshot}} Snapshot - a value in a save state, as JSON */

  let running = false;
  let canvas = undefined;
  const cpuDebug = params.has('debug-cd') || params.has('debug-game');
  let lastCpuDebugTime = 0;

  /** @param {...string} args - parts of the message */
  const abort = (...args) => {
    const message = [...args].join(' ');
    canvas.style.borderColor = 'red';
    running = false;
    spu.silence();
    console.error(message);
    alert(`eNGE stopped: ${message}`);
    throw new Error(message);
  }

  let endAnimationFrame = false;
  let hasFocus = true;
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === 'visible') {
      hasFocus = true;
    }
    else {
      hasFocus = false;
      spu.silence();
    }
  });

  // function isTouchEnabled() {
  //   return ('ontouchstart' in window) ||
  //     (navigator.maxTouchPoints > 0) ||
  //     (navigator.msMaxTouchPoints > 0);
  // }

  /** @type {PsxEvent} */
  const frameEvent = psx.addEvent(0, (self) => {
    endAnimationFrame = true;
    psx.unsetEvent(self);
  });

  const mainLoop = (stamp) => {
    const delta = stamp - context.timeStamp;
    context.timeStamp = stamp;
    if (!running || !hasFocus || delta > 250) { return; }

    context.realtime += delta;

    const diffTime = context.realtime - context.emutime;
    const totalCycles = diffTime * (PSX_SPEED / 1000);

    endAnimationFrame = false;
    psx.setEvent(frameEvent, +totalCycles);

    let entry = getCacheEntry(cpu.pc);
    if (!entry) { return abort(); }

    handleGamePads();

    const $ = psx;
    if (stall.enabled) {
      // ?debug-stall: same loop, but records every block for the stall report
      while (!endAnimationFrame) {
        stall.block(entry);
        entry = entry.code($);

        if ($.clock >= $.eventClock) {
          entry = $.handleEvents(entry);
        }
      }
      cpu.pc = entry.pc;
      stall.endFrame();
    }
    else {
      while (!endAnimationFrame) {
        entry = entry.code($);

        if ($.clock >= $.eventClock) {
          entry = $.handleEvents(entry);
        }
      }
      cpu.pc = entry.pc;
    }

    if (cpuDebug && stamp - lastCpuDebugTime >= 1000) {
      lastCpuDebugTime = stamp;
      console.debug('[CPU]', JSON.stringify({
        pc: `0x${(cpu.pc >>> 0).toString(16).padStart(8, '0')}`,
        ra: `0x${(cpu.gpr[31] >>> 0).toString(16).padStart(8, '0')}`,
        a0: `0x${(cpu.gpr[4] >>> 0).toString(16).padStart(8, '0')}`,
        v0: `0x${(cpu.gpr[2] >>> 0).toString(16).padStart(8, '0')}`,
        sr: `0x${(cpu.sr >>> 0).toString(16)}`,
        cause: `0x${(cpu.cause >>> 0).toString(16).padStart(8, '0')}`,
        epc: `0x${(cpu.epc >>> 0).toString(16).padStart(8, '0')}`,
        istat: `0x${(cpu.istat >>> 0).toString(16)}`,
        imask: `0x${(cpu.imask >>> 0).toString(16)}`
      }));
    }

    context.emutime = psx.clock / (PSX_SPEED / 1000);
    ++context.counter;
  }

  const emulate = (stamp) => {
    mainLoop(stamp);
    requestAnimationFrame(emulate);
  }

  const bios = () => {
    running = false;

    let entry = getCacheEntry(0xbfc00000);
    const $ = psx;
    while (entry.pc !== 0x00030000) {
      entry = entry.code($);

      if ($.clock >= $.eventClock) {
        entry = $.handleEvents(entry);
      }
    }
    context.realtime = context.emutime = psx.clock / (PSX_SPEED / 1000);
    machine.vector = getCacheEntry(0x80);
    cpu.pc = entry.pc;
  }

  /** @param {File} file - a file the user chose */
  const openFile = (file) => {
    var reader = new FileReader();

    reader.onload = (event) => {
      loadFileData(event.target.result, file.name)
    };

    reader.readAsArrayBuffer(file);
  }

  /**
   * @param {string} value - mm:ss:ff
   * @returns {number}
   */
  const cueTimeToSector = value => {
    const parts = value.split(':').map(Number);
    if (parts.length !== 3 || parts.some(Number.isNaN)) {
      throw new Error(`Invalid CUE index time: ${value}`);
    }
    return parts[0] * 60 * 75 + parts[1] * 75 + parts[2];
  };

  /**
   * @param {string} text - the CUE sheet
   * @param {string} cueURL - the URL its file names are relative to
   */
  const parseCue = (text, cueURL) => {
    const files = [];
    let currentFile;
    let currentTrack;
    const parsedTracks = [];

    for (const rawLine of text.split(/\r?\n/)) {
      const line = rawLine.trim();
      let match = line.match(/^FILE\s+"([^"]+)"\s+(?:BINARY|MOTOROLA)$/i);
      if (match) {
        currentFile = { name: match[1], url: new URL(match[1], cueURL).href, index: files.length };
        files.push(currentFile);
        continue;
      }

      match = line.match(/^TRACK\s+(\d+)\s+(\S+)/i);
      if (match) {
        currentTrack = {
          id: Number(match[1]),
          begin: 0,
          type: match[2].toUpperCase(),
          fileIndex: currentFile?.index ?? 0,
          fileBegin: 0
        };
        parsedTracks.push(currentTrack);
        continue;
      }

      match = line.match(/^INDEX\s+01\s+(\d+:\d+:\d+)/i);
      if (match && currentTrack) {
        currentTrack.fileBegin = cueTimeToSector(match[1]);
      }
    }

    if (!files.length || !parsedTracks.length) {
      throw new Error('CUE sheet has no supported FILE/TRACK/INDEX entries');
    }

    return { files, tracks: parsedTracks };
  };

  /** @param {string} cueURL - URL of the CUE sheet */
  const loadCueFromURL = async cueURL => {
    const response = await fetch(cueURL);
    if (!response.ok) { throw new Error(`CUE request returned HTTP ${response.status}`); }
    const cue = parseCue(await response.text(), cueURL);
    const image = await cdr.setCdImageURLs(cue.files.map(file => file.url));
    const fileBases = [];
    let base = 0;
    for (const file of image.files) {
      fileBases.push(base);
      base += file.size / 2352;
    }
    const tracks = cue.tracks.map((track, index) => {
      const begin = fileBases[track.fileIndex] + track.fileBegin;
      const next = cue.tracks[index + 1];
      const sameFile = next && next.fileIndex === track.fileIndex;
      const end = sameFile
        ? fileBases[next.fileIndex] + next.fileBegin
        : fileBases[track.fileIndex] + image.files[track.fileIndex].size / 2352;
      return {
      id: track.id,
      begin,
      end,
      fileIndex: track.fileIndex,
      fileBegin: track.fileBegin,
      ...(track.type === 'AUDIO' ? { audio: true } : { data: true })
      };
    });
    cdr.setTOC([
      { id: 0, begin: 0, end: image.sectors },
      ...tracks
    ]);
  };

  /**
   * @param {File} cueFile - the CUE sheet
   * @param {File[]} selectedFiles - all files the user chose, the BIN files among them
   */
  const loadCueFromFiles = async (cueFile, selectedFiles) => {
    const cue = parseCue(await cueFile.text(), 'http://local-disc.invalid/');
    const filesByName = new Map(selectedFiles.map(file => [file.name.toLowerCase(), file]));
    const dataBuffers = [];
    for (const cueFileEntry of cue.files) {
      const name = cueFileEntry.name.replace(/\\/g, '/').split('/').pop().toLowerCase();
      const selectedFile = filesByName.get(name);
      if (!selectedFile) { throw new Error(`CUE references missing BIN file: ${cueFileEntry.name}`); }
      dataBuffers.push(await selectedFile.arrayBuffer());
    }
    const image = cdr.setCdImages(dataBuffers);
    const fileBases = [];
    let base = 0;
    for (const file of image.files) {
      fileBases.push(base);
      base += file.byteLength / 2352;
    }
    const tracks = cue.tracks.map((track, index) => {
      const begin = fileBases[track.fileIndex] + track.fileBegin;
      const next = cue.tracks[index + 1];
      const sameFile = next && next.fileIndex === track.fileIndex;
      const end = sameFile
        ? fileBases[next.fileIndex] + next.fileBegin
        : fileBases[track.fileIndex] + image.files[track.fileIndex].byteLength / 2352;
      return {
        id: track.id,
        begin,
        end,
        fileIndex: track.fileIndex,
        fileBegin: track.fileBegin,
        ...(track.type === 'AUDIO' ? { audio: true } : { data: true })
      };
    });
    cdr.setTOC([
      { id: 0, begin: 0, end: image.sectors },
      ...tracks
    ]);
    loadedGameId = `local:${cueFile.name}:${selectedFiles.length}`;
    bootBiosIfReady();
    running = true;
    scheduleStateReady();
  };

  /** @param {string} url - URL of a disc image or CUE sheet */
  const loadFileFromURL = async (url) => {
    running = false;
    try {
      if (/\.cue(?:$|[?#])/i.test(url)) {
        await loadCueFromURL(url);
      }
      else {
        const image = await cdr.setCdImageURL(url);
        cdr.setTOC([
          { id: 0, begin: 0, end: image.sectors },
          { id: 1, begin: 0, end: image.sectors, data: true }
        ]);
      }
      loadedGameId = new URL(url, document.baseURI).href;
      bootBiosIfReady();
      running = true;
      scheduleStateReady();
    }
    catch (error) {
      abort('Unable to load CD image:', error.message);
    }
  }

  /** @param {string} url - URL of the BIOS */
  const loadBiosFromURL = async url => {
    const response = await fetch(url);
    if (!response.ok) { throw new Error(`BIOS request returned HTTP ${response.status}`); }
    loadFileData(await response.arrayBuffer(), new URL(url, document.baseURI).href);
  };

  const stateStorageKey = 'enge-psx-save-state-v1';
  const stateBuild = 'enge-save-state-v3-renderer-v1';
  const stateStartupDelay = 15000;
  /** @type {string} */
  const emulatorVariant = renderer.variant;
  let loadedBiosId = 'unloaded';
  let loadedGameId = 'unloaded';
  let biosBooted = false;

  const bootBiosIfReady = () => {
    if (biosBooted || loadedBiosId === 'unloaded' || loadedGameId === 'unloaded') { return; }
    bios();
    biosBooted = true;
    running = true;
  };
  let stateReady = false;
  let stateReadyTimer;
  let stateCountdownTimer;
  let stateReadyAt = 0;

  const updateStateStatus = text => {
    const status = document.getElementById('state-status');
    if (status) { status.textContent = text; }
  };

  const updateStateControls = () => {
    for (const id of ['save-state', 'load-state', 'download-state', 'upload-state', 'cloud-save-state', 'cloud-load-state']) {
      const button = document.getElementById(id);
      if (button) { button.disabled = !stateReady; }
    }
  };

  const scheduleStateReady = () => {
    stateReady = false;
    clearTimeout(stateReadyTimer);
    clearInterval(stateCountdownTimer);
    stateReadyAt = Date.now() + stateStartupDelay;
    const updateCountdown = () => {
      const seconds = Math.max(1, Math.ceil((stateReadyAt - Date.now()) / 1000));
      updateStateStatus(`State controls unlock in ${seconds} second${seconds === 1 ? '' : 's'}`);
    };
    updateCountdown();
    stateCountdownTimer = setInterval(updateCountdown, 250);
    updateStateControls();
    stateReadyTimer = setTimeout(() => {
      stateReady = true;
      clearInterval(stateCountdownTimer);
      updateStateStatus('State controls ready');
      updateStateControls();
    }, stateStartupDelay);
  };

  /** @param {ArrayBuffer} arrayBuffer - a loaded file */
  const bufferIdentity = arrayBuffer => {
    const bytes = new Uint8Array(arrayBuffer);
    let hash = 2166136261;
    for (const byte of bytes) {
      hash ^= byte;
      hash = Math.imul(hash, 16777619);
    }
    return `${bytes.byteLength}:${hash >>> 0}`;
  };

  const currentStateCompatibility = () => ({
    build: stateBuild,
    variant: emulatorVariant,
    bios: loadedBiosId,
    game: loadedGameId
  });

  /**
   * @param {Uint8Array} bytes - the bytes
   * @returns {string}
   */
  const bytesToBase64 = bytes => {
    let binary = '';
    for (let offset = 0; offset < bytes.length; offset += 0x8000) {
      binary += String.fromCharCode(...bytes.subarray(offset, offset + 0x8000));
    }
    return btoa(binary);
  };

  /** @param {string} value - bytes in base64 */
  const base64ToBytes = value => {
    const binary = atob(value);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; ++i) { bytes[i] = binary.charCodeAt(i); }
    return bytes;
  };

  /**
   * @param {StateValue} value - a part of the emulator's state
   * @param {WeakSet<object>} [seen] - objects already taken
   * @returns {Snapshot | undefined}
   */
  const snapshotValue = (value, seen = new WeakSet()) => {
    if (value === null || typeof value === 'number' || typeof value === 'string' || typeof value === 'boolean') {
      return value;
    }
    if (typeof value === 'function' || value === undefined) { return undefined; }
    if (ArrayBuffer.isView(value)) {
      return {
        type: value.constructor.name,
        data: bytesToBase64(new Uint8Array(value.buffer, value.byteOffset, value.byteLength))
      };
    }
    if (seen.has(value)) { return undefined; }
    seen.add(value);
    if (Array.isArray(value)) { return value.map(item => snapshotValue(item, seen)); }

    const result = {};
    for (const [key, item] of Object.entries(/** @type {{[key: string]: StateValue}} */ (value))) {
      const snapshot = snapshotValue(item, seen);
      if (snapshot !== undefined) { result[key] = snapshot; }
    }
    return result;
  };

  /**
   * @param {StateValue} target - the part of the emulator's state to restore
   * @param {Snapshot} snapshot - its snapshot
   */
  const restoreValue = (target, snapshot) => {
    if (!target || !snapshot) { return; }
    if (ArrayBuffer.isView(target) && snapshot.type) {
      const bytes = base64ToBytes(snapshot.data);
      new Uint8Array(target.buffer, target.byteOffset, target.byteLength).set(bytes.subarray(0, target.byteLength));
      return;
    }
    if (Array.isArray(target) && Array.isArray(snapshot)) {
      snapshot.forEach((value, index) => restoreValue(target[index], value));
      return;
    }
    for (const [key, value] of Object.entries(/** @type {{[key: string]: Snapshot}} */ (snapshot))) {
      if (!(key in target) || typeof target[key] === 'function') { continue; }
      if (value && value.type && ArrayBuffer.isView(target[key])) {
        restoreValue(target[key], value);
      }
      else if (value && typeof value === 'object' && target[key] && typeof target[key] === 'object') {
        restoreValue(target[key], value);
      }
      else if (typeof value !== 'object') {
        target[key] = value;
      }
    }
  };

  /**
   * @param {Snapshot} snapshot - a snapshot
   * @returns {StateValue}
   */
  const restoreSnapshot = snapshot => {
    if (snapshot === null || typeof snapshot !== 'object') { return snapshot; }
    if (snapshot.type && snapshot.data) {
      const bytes = base64ToBytes(snapshot.data);
      const Type = globalThis[snapshot.type];
      return Type ? new Type(bytes.buffer) : bytes;
    }
    if (Array.isArray(snapshot)) { return snapshot.map(restoreSnapshot); }
    return Object.fromEntries(Object.entries(snapshot).map(([key, value]) => [key, restoreSnapshot(value)]));
  };

  let stateDatabase;
  /** @param {string} [encoded] - the state to store; without it, the stored one is read */
  const storedState = async (encoded) => {
    if (!stateDatabase) {
      stateDatabase = new Promise((resolve, reject) => {
        const request = indexedDB.open('enge-save-states', 1);
        request.onupgradeneeded = () => request.result.createObjectStore('states');
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => reject(request.error);
      });
    }
    const database = await stateDatabase;
    return new Promise((resolve, reject) => {
      const transaction = database.transaction('states', encoded === undefined ? 'readonly' : 'readwrite');
      const store = transaction.objectStore('states');
      const request = encoded === undefined ? store.get(stateStorageKey) : store.put(encoded, stateStorageKey);
      transaction.oncomplete = () => resolve(encoded === undefined ? (request.result ?? localStorage.getItem(stateStorageKey)) : true);
      transaction.onerror = () => reject(transaction.error);
      transaction.onabort = () => reject(transaction.error || new Error('Save state storage aborted'));
    });
  };

  const saveState = (persist = true) => {
    const wasRunning = running;
    running = false;
    spu.silence();
    try {
      const gpuState = snapshotValue(gpu);
      delete gpuState.img?.buffer;
      const state = {
        version: 3,
        compatibility: currentStateCompatibility(),
        ram: bytesToBase64(new Uint8Array(map.buffer, 0, 2 * 1024 * 1024)),
        cpu: snapshotValue(cpu),
        gpu: gpuState,
        rendererVram: renderer.getVramState ? snapshotValue(renderer.getVramState()) : undefined,
        psx: snapshotValue(psx),
        scheduler: psx.getState(),
        cdr: snapshotValue(cdr.getState()),
        context: snapshotValue(context)
      };
      const encoded = JSON.stringify(state);
      if (!persist) { return encoded; }
      return storedState(encoded);
    }
    finally {
      running = wasRunning;
    }
  };

  /** @param {string | null} [encoded] - the state, as JSON */
  const loadState = (encoded = localStorage.getItem(stateStorageKey)) => {
    if (!stateReady) {
      throw new Error('The game is still booting; wait for the Sony and PlayStation screens to finish before loading a state');
    }
    if (loadedBiosId === 'unloaded' || loadedGameId === 'unloaded') {
      throw new Error('PlayStation is not ready yet; wait for the BIOS and game to finish loading before loading a state');
    }
    if (!encoded) { return false; }

    const state = JSON.parse(encoded);
    if (state.version !== 3) { throw new Error('Save state was created by an incompatible emulator build'); }
    const expected = currentStateCompatibility();
    const actual = state.compatibility || {};
    for (const key of Object.keys(expected)) {
      if (actual[key] !== expected[key]) {
        throw new Error(`Save state mismatch: ${key} does not match the currently loaded emulator`);
      }
    }
    // the file says what the VRAM is: only an image goes to the renderer
    const vram = state.rendererVram ? restoreSnapshot(state.rendererVram) : null;
    if (vram !== null && !(vram instanceof Uint16Array) && !(vram instanceof Uint8Array)) {
      throw new Error('Save state mismatch: its VRAM is not an image');
    }

    const wasRunning = running;
    running = false;
    spu.silence();
    try {
      new Uint8Array(map.buffer, 0, 2 * 1024 * 1024).set(base64ToBytes(state.ram));
      restoreValue(cpu, state.cpu);
      restoreValue(gpu, state.gpu);
      if (vram && renderer.setVramState) {
        renderer.setVramState(vram);
      }
      restoreValue(psx, state.psx);
      cdr.setState(state.cdr && restoreSnapshot(state.cdr));
      psx.setState(state.scheduler);
      restoreValue(context, state.context);
      clearCodeCache(0, 2 * 1024 * 1024);
      context.timeStamp = performance.now();
      return true;
    }
    finally {
      running = wasRunning;
    }
  };

  const updateStateButton = (button, text) => {
    if (!button) { return; }
    const original = button.textContent;
    button.textContent = text;
    setTimeout(() => { button.textContent = original; }, 1200);
  };

  /**
   * @param {string | Uint8Array} data - the file's content
   * @param {string} filename - its name
   * @param {string} type - its MIME type
   */
  const downloadFile = (data, filename, type) => {
    const blob = new Blob([data], { type });
    const link = document.createElement('a');
    link.href = URL.createObjectURL(blob);
    link.download = filename;
    link.click();
    setTimeout(() => URL.revokeObjectURL(link.href), 1000);
  };

  const sectorLength = 2352;

  const isDataSector = (view, startLoc) => {
    let mask1 = view.getInt32(startLoc * sectorLength + 0, true) >>> 0;
    let mask2 = view.getInt32(startLoc * sectorLength + 4, true) >>> 0;
    let mask3 = view.getInt32(startLoc * sectorLength + 8, true) >>> 0;
    return (mask1 === 0xffffff00 && mask2 === 0xffffffff && mask3 === 0x00ffffff) || (!mask1 && !mask2 && !mask3);
  };

  const isEmptySector = (view, startLoc) => {
    let mask = 0;
    for (let i = 0; i < sectorLength; i += 4) {
      mask |= view.getInt32(startLoc * sectorLength + i, true);
    }
    return (mask >>> 0) === (0x00000000 >>> 0);
  }

  /**
   * The tracks of a disc image, from what its sectors look like: an attempt to not need a .cue file.
   * @param {DataView} view - the image
   * @returns {CdTrack[]}
   */
  const tracksOf = (view) => {
    let lastLoc = (view.byteLength / 4) / (2352 / 4);
    let tracks = [];

    tracks.push({ id: 0, begin: 0, end: lastLoc });
    let begin, end, lead;

    let i = 0;
    begin = i;
    while ((i < lastLoc) && isDataSector(view, i)) { ++i; }
    end = i;
    while ((i < lastLoc) && isEmptySector(view, i)) { ++i; }
    tracks.push({ id: 1, begin, end, data: true });

    let id = 2;
    if (i < lastLoc) {
      begin = i;
      while (i < lastLoc) {
        while ((i < lastLoc) && !isEmptySector(view, i)) { ++i; }
        end = i;
        while ((i < lastLoc) && isEmptySector(view, i)) { ++i; }
        lead = i;
        if ((lead - end) < 75) { continue; }
        tracks.push({ id, begin, end, audio: true });
        begin = i;
        id++;
      }
      if (begin < lastLoc) {
        end = lead = lastLoc
        tracks.push({ id, begin, end, audio: true });
      }
    }
    return tracks;
  };

  // Memory cards are imported from the menu, where you choose the card. Anything
  // not recognised by loadFileData is treated as a disc image, so it stops one. A blank card
  // has no header, which is why the file name counts too.
  const isMemoryCard = (arrayBuffer, sourceId) => /\.(mcr|mc)$/i.test(sourceId) ||
    (arrayBuffer.byteLength >= 4 && new DataView(arrayBuffer).getUint32(0, true) === 0x0000434d);

  /** @param {DataView} view - a PS-X EXE */
  const loadExecutable = (view) => {
    // The BIOS boot is deferred until a game is loaded, but an executable
    // needs an initialised kernel (syscall vectors, exception handler).
    if (!biosBooted && loadedBiosId !== 'unloaded') {
      bios();
      biosBooted = true;
      cpu.clearLoadDelay();
    }
    cpu.pc = view.getInt32(0x10, true);
    cpu.gpr[28] = view.getInt32(0x14, true);
    cpu.gpr[29] = view.getInt32(0x30, true) || 0x801ffff0;
    cpu.gpr[30] = view.getInt32(0x30, true) || 0x801ffff0;
    cpu.gpr[31] = cpu.pc;

    let textSegmentOffset = view.getInt32(0x18, true);
    let fileContentLength = view.getInt32(0x1C, true);
    for (let i = 0; i < fileContentLength; ++i) {
      if (0x800 + i >= view.byteLength) { continue; }
      ram.setInt8(textSegmentOffset++ & 0x001fffff, view.getInt8(0x800 + i, true), true);
    }

    clearCodeCache(view.getInt32(0x18, true), view.byteLength);
    running = true;
  };

  /** @param {ArrayBuffer} arrayBuffer - the BIOS's 512 KB */
  const loadBios = (arrayBuffer) => {
    const view = new DataView(arrayBuffer);
    biosBooted = false;
    loadedBiosId = bufferIdentity(arrayBuffer);
    writeStorageStream('bios', arrayBuffer);
    clearCodeCache(0x01c00000, 0x00080000);
    for (let i = 0; i < 0x00080000; i += 4) {
      const data = view.getInt32(i, true);
      rom.setInt32(i, data, true);
    }
    // Sony BIOS traditionally starts as soon as it is loaded. OpenBIOS
    // needs the disc present before starting, so defer only that BIOS.
    const biosText = new TextDecoder().decode(new Uint8Array(arrayBuffer));
    const isOpenBios = /openbios|pcsx-redux/i.test(biosText);
    if (isOpenBios) {
      bootBiosIfReady();
    }
    else {
      bios();
      biosBooted = true;
      running = true;
    }
    let header = document.querySelector('span.nobios');
    if (header) {
      header.classList.remove('nobios');
    }
  };

  /**
   * @param {DataView} view - the disc image
   * @param {string} sourceId - its file name or URL
   */
  const loadDiscImage = (view, sourceId) => {
    cdr.setCdImage(view);
    cdr.setTOC(tracksOf(view));
    loadedGameId = sourceId ? `local:${sourceId}:${view.byteLength}` : `local-image:${view.byteLength}`;

    bootBiosIfReady();
    running = true;
    scheduleStateReady();
  };

  /**
   * @param {ArrayBuffer} arrayBuffer - a BIOS, executable or disc image
   * @param {string} [sourceId] - its file name or URL
   */
  const loadFileData = (arrayBuffer, sourceId = '') => {
    if (isMemoryCard(arrayBuffer, sourceId)) {
      alert('To load a memory card, use Upload Memory Card in the menu.');
      return;
    }

    // Do not carry a branch-delay-slot load from the previous BIOS/game into
    // the new workload. This is especially important when testing multiple
    // games without refreshing the page.
    cpu.clearLoadDelay();
    const view = new DataView(arrayBuffer);

    if (view.getUint16(0, true) === 0x5350) { loadExecutable(view); } // PS
    else if (arrayBuffer.byteLength === 524288) { loadBios(arrayBuffer); }
    else { loadDiscImage(view, sourceId); }
  }

  /** @param {DragEvent | Event} evt - a drop, or a change of the file input */
  const handleFileSelect = async (evt) => {
    evt.stopPropagation();
    evt.preventDefault();

    /** @type {FileList} */
    const fileList = evt.dataTransfer ? evt.dataTransfer.files : evt.target.files;

    /** @type {File[]} */
    const selectedFiles = [...fileList];
    const biosFile = selectedFiles.find(file => file.size === 0x80000);
    if (biosFile) {
      loadFileData(await biosFile.arrayBuffer(), biosFile.name);
    }
    const cueFile = selectedFiles.find(file => /\.cue$/i.test(file.name));
    if (cueFile) {
      try {
        await loadCueFromFiles(cueFile, selectedFiles);
      } catch (error) {
        abort('Unable to load local CUE:', error.message);
      }
      return;
    }
    for (const file of selectedFiles) {
      openFile(file);
    }
  }

  // Swaps the disc like on a real console: open the shell, insert the next disc and keep
  // the shell open for a second of emulated time, so the game notices the disc changed.
  /** @param {File[]} selectedFiles - the next disc's files */
  const changeDisc = async (selectedFiles) => {
    cdr.openShell();
    try {
      const cueFile = selectedFiles.find(file => /\.cue$/i.test(file.name));
      if (cueFile) {
        await loadCueFromFiles(cueFile, selectedFiles);
      }
      else {
        loadFileData(await selectedFiles[0].arrayBuffer(), selectedFiles[0].name);
      }
    }
    finally {
      cdr.closeShell(PSX_SPEED);
    }
  };

  /** @param {DragEvent} evt - a drag over the page */
  const handleDragOver = (evt) => {
    evt.stopPropagation();
    evt.preventDefault();
  }

  const init = () => {
    canvas = document.getElementById('display');

    document.addEventListener('dragover', handleDragOver, false);
    document.addEventListener('drop', handleFileSelect, false);

    const fileElem = document.getElementById('file');
    fileElem?.addEventListener('change', handleFileSelect, false);
    const openLocalFiles = () => fileElem?.click();
    document.getElementById('local-files-button')?.addEventListener('click', openLocalFiles);

    const loadBiosButton = document.getElementById('load-bios');
    loadBiosButton?.addEventListener('click', async () => {
      loadBiosButton.disabled = true;
      loadBiosButton.textContent = 'Loading...';
      try {
        await loadBiosFromURL(loadBiosButton.dataset.url);
        loadBiosButton.textContent = 'BIOS Loaded';
      }
      catch (error) {
        const message = `Unable to load BIOS: ${error.message}`;
        console.error(message, error);
        alert(message);
        loadBiosButton.disabled = false;
        loadBiosButton.textContent = 'Load BIOS';
      }
    });

    const loadOpenBiosButton = document.getElementById('load-openbios');
    loadOpenBiosButton?.addEventListener('click', async () => {
      loadOpenBiosButton.disabled = true;
      loadOpenBiosButton.textContent = 'Loading...';
      try {
        await loadBiosFromURL(loadOpenBiosButton.dataset.url);
        loadOpenBiosButton.textContent = 'OpenBIOS Loaded';
      }
      catch (error) {
        const message = `Unable to load OpenBIOS: ${error.message}`;
        console.error(message, error);
        alert(message);
        loadOpenBiosButton.disabled = false;
        loadOpenBiosButton.textContent = 'Load OpenBIOS';
      }
    });

    const loadGameButton = document.getElementById('load-game');
    const loadGameFromButton = async (button, url, loadedText = 'Game Loaded') => {
      const originalText = button.textContent;
      button.disabled = true;
      button.textContent = 'Loading...';
      try {
        await loadFileFromURL(url);
        button.textContent = loadedText;
      }
      catch (error) {
        const message = `Unable to load game: ${error.message}`;
        console.error(message, error);
        alert(message);
        button.disabled = false;
        button.textContent = originalText;
      }
    };
    loadGameButton?.addEventListener('click', () => loadGameFromButton(loadGameButton, loadGameButton.dataset.url));

    // The web app is on the monitor, which serves enge:server on /enge as set in its
    // endpoints.json. A page from docs/ has its server where it is: on the root with
    // node server.js, and on /enge with the monitor. mdlr names the app's element after its
    // whole module id, [web]enge:webgl2-app.
    const serverPrefix = document.querySelector('enge-webgl2-app') ? '/enge' : undefined;
    const serverBase = serverPrefix
      ? `${window.location.origin}${serverPrefix}`
      : new URL('.', window.location.href).href.replace(/\/$/, '');
    const cloudBase = serverBase;
    const gamesCsvUrl = `${serverBase}/games.csv`;
    const biosCsvUrl = `${serverBase}/bios.csv`;
    // node server.js writes lists with paths from the root of the server.
    const catalogUrl = url => new URL(url.replace(/^\/+/, ''), `${serverBase}/`).href;
    const loadBiosCatalog = async () => {
      const biosList = document.getElementById('bios-list');
      const biosListStatus = document.getElementById('bios-list-status');
      if (!biosList || biosList.dataset.loaded === 'true') { return; }
      biosListStatus && (biosListStatus.textContent = 'Loading BIOS files...');
      try {
        const response = await fetch(biosCsvUrl, { cache: 'no-store' });
        if (!response.ok) { throw new Error(`${response.status} ${response.statusText}`); }
        const bios = parseCatalog(await response.text());
        biosList.replaceChildren();
        for (const biosFile of bios) {
          const button = document.createElement('button');
          button.type = 'button';
          button.textContent = `Load ${biosFile.name}`;
          button.addEventListener('click', async () => {
            button.disabled = true;
            button.textContent = 'Loading...';
            try {
              await loadBiosFromURL(catalogUrl(biosFile.url));
              button.textContent = `${biosFile.name} Loaded`;
            } catch (error) {
              console.error(`Unable to load ${biosFile.name}:`, error);
              alert(`Unable to load ${biosFile.name}: ${error.message}`);
              button.disabled = false;
              button.textContent = `Load ${biosFile.name}`;
            }
          });
          const item = document.createElement('div');
          item.append(button);
          biosList.append(item);
        }
        biosList.dataset.loaded = 'true';
        if (biosListStatus) {
          biosListStatus.textContent = '';
          biosListStatus.hidden = true;
        }
      } catch (error) {
        console.error('Unable to load bios.csv:', error);
        if (biosListStatus) {
          biosListStatus.hidden = false;
          biosListStatus.textContent = `Unable to load BIOS list: ${error.message}`;
        }
      }
    };
    const loadGameCatalog = async () => {
      const gameList = document.getElementById('game-list');
      const gameListStatus = document.getElementById('game-list-status');
      if (!gameList || gameList.dataset.loaded === 'true') { return; }
      gameListStatus && (gameListStatus.textContent = 'Loading games...');
      try {
        const response = await fetch(gamesCsvUrl, { cache: 'no-store' });
        if (!response.ok) { throw new Error(`${response.status} ${response.statusText}`); }
        const games = parseCatalog(await response.text());
        gameList.replaceChildren();
        for (const game of games) {
          const button = document.createElement('button');
          button.type = 'button';
          button.textContent = game.name;
          button.addEventListener('click', () => loadGameFromButton(button, catalogUrl(game.url), 'Game Loaded'));
          const item = document.createElement('div');
          item.append(button);
          gameList.append(item);
        }
        gameList.dataset.loaded = 'true';
        if (gameListStatus) {
          gameListStatus.textContent = '';
          gameListStatus.hidden = true;
        }
      } catch (error) {
        console.error('Unable to load games.csv:', error);
        if (gameListStatus) {
          gameListStatus.hidden = false;
          gameListStatus.textContent = `Unable to load games: ${error.message}`;
        }
      }
    };
    // Card 1 keeps the plain ids, so a page with one set of buttons still works.
    const memoryCardSuffix = slot => slot ? `-${slot + 1}` : '';

    const cloudRequest = (path, options = {}) => fetch(`${cloudBase}${path}`, {
      cache: 'no-store',
      ...options,
    }).then(async response => {
      if (!response.ok) {
        let message = response.statusText;
        try { message = (await response.text()) || message; } catch (_) { }
        throw new Error(`${response.status} ${message}`);
      }
      return response;
    });

    const cloudSaveStateButton = document.getElementById('cloud-save-state');
    cloudSaveStateButton?.addEventListener('click', async () => {
      try {
        const encoded = saveState(false);
        if (!encoded) { throw new Error('Save state is unavailable'); }
        await cloudRequest('/api/state', {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json' },
          body: encoded,
        });
        updateStateButton(cloudSaveStateButton, 'Cloud Saved');
      }
      catch (error) {
        console.error('Unable to save state to cloud:', error);
        updateStateButton(cloudSaveStateButton, 'Cloud Save Failed');
        alert(`Unable to save state to cloud: ${error.message}`);
      }
    });

    const cloudLoadStateButton = document.getElementById('cloud-load-state');
    cloudLoadStateButton?.addEventListener('click', async () => {
      try {
        const encoded = await (await cloudRequest('/api/state')).text();
        loadState(encoded);
        await storedState(encoded);
        updateStateButton(cloudLoadStateButton, 'Cloud State Loaded');
      }
      catch (error) {
        console.error('Unable to load state from cloud:', error);
        updateStateButton(cloudLoadStateButton, 'Cloud Load Failed');
        alert(`Unable to load state from cloud: ${error.message}`);
      }
    });

    for (const slot of [0, 1]) {
      const cloudPath = `/api/memorycard${memoryCardSuffix(slot)}`;

      const cloudSaveButton = document.getElementById(`cloud-save-memorycard${memoryCardSuffix(slot)}`);
      cloudSaveButton?.addEventListener('click', async () => {
        try {
          const card = joy.devices[slot].getMemoryCard?.();
          if (!card) { throw new Error(`Memory card ${slot + 1} is unavailable`); }
          await cloudRequest(cloudPath, {
            method: 'PUT',
            headers: { 'Content-Type': 'application/octet-stream' },
            body: card,
          });
          updateStateButton(cloudSaveButton, 'Cloud Saved');
        }
        catch (error) {
          console.error(`Unable to save memory card ${slot + 1} to cloud:`, error);
          updateStateButton(cloudSaveButton, 'Cloud Save Failed');
          alert(`Unable to save memory card ${slot + 1} to cloud: ${error.message}`);
        }
      });

      const cloudLoadButton = document.getElementById(`cloud-load-memorycard${memoryCardSuffix(slot)}`);
      cloudLoadButton?.addEventListener('click', async () => {
        try {
          const buffer = await (await cloudRequest(cloudPath)).arrayBuffer();
          if (buffer.byteLength !== 128 * 1024) { throw new Error('Cloud memory card must be exactly 128 KB'); }
          joy.devices[slot].setMemoryCard(new Uint8Array(buffer));
          writeStorageStream(`card${slot + 1}`, buffer);
          updateStateButton(cloudLoadButton, 'Cloud Card Loaded');
        }
        catch (error) {
          console.error(`Unable to load memory card ${slot + 1} from cloud:`, error);
          updateStateButton(cloudLoadButton, 'Cloud Load Failed');
          alert(`Unable to load memory card ${slot + 1} from cloud: ${error.message}`);
        }
      });
    }

    const saveStateButton = document.getElementById('save-state');
    saveStateButton?.addEventListener('click', async () => {
      try {
        updateStateButton(saveStateButton, await saveState() ? 'State Saved' : 'Save Failed');
      }
      catch (error) {
        console.error('Unable to save state:', error);
        updateStateButton(saveStateButton, 'Save Failed');
      }
    });

    const loadStateButton = document.getElementById('load-state');
    loadStateButton?.addEventListener('click', async () => {
      try {
        updateStateButton(loadStateButton, loadState(await storedState()) ? 'State Loaded' : 'No State');
      }
      catch (error) {
        console.error('Unable to load state:', error);
        const reason = (error instanceof Error && error.message) || 'Unknown error';
        const shortReason = reason.startsWith('Save state mismatch:')
          ? 'State Mismatch'
          : reason.includes('incompatible emulator build')
            ? 'Incompatible Build'
            : 'Load Failed';
        updateStateButton(loadStateButton, shortReason);
        alert(`Unable to load save state: ${reason}`);
      }
    });

    const downloadStateButton = document.getElementById('download-state');
    downloadStateButton?.addEventListener('click', async () => {
      try {
        const encoded = /** @type {string} */ (saveState(false)); // not persisted: the JSON itself
        if (!encoded) {
          updateStateButton(downloadStateButton, 'Save Failed');
          return;
        }
        downloadFile(encoded, 'enge-save-state.json', 'application/json');
        updateStateButton(downloadStateButton, 'Downloaded');
      }
      catch (error) {
        console.error('Unable to download state:', error);
        updateStateButton(downloadStateButton, 'Download Failed');
      }
    });

    for (const slot of [0, 1]) {
      const button = document.getElementById(`download-memorycard${memoryCardSuffix(slot)}`);
      button?.addEventListener('click', () => {
        try {
          const card = joy.devices[slot].getMemoryCard?.();
          if (!card) { throw new Error(`Memory card ${slot + 1} is unavailable`); }
          downloadFile(card, `enge-memory-card-${slot + 1}.mcr`, 'application/octet-stream');
          updateStateButton(button, 'Downloaded');
        }
        catch (error) {
          console.error(`Unable to download memory card ${slot + 1}:`, error);
          updateStateButton(button, 'Download Failed');
        }
      });
    }

    const uploadStateButton = document.getElementById('upload-state');
    const uploadStateFile = document.getElementById('upload-state-file');
    const uploadStateInput = uploadStateFile instanceof HTMLInputElement ? uploadStateFile : null;
    uploadStateButton?.addEventListener('click', () => uploadStateInput?.click());
    uploadStateInput?.addEventListener('change', () => {
      const file = uploadStateInput?.files?.[0];
      if (!file) { return; }
      file.text().then(async encoded => {
        loadState(encoded);
        await storedState(encoded);
        updateStateButton(uploadStateButton, 'State Loaded');
      }).catch(error => {
        console.error('Unable to upload state:', error);
        updateStateButton(uploadStateButton, error.message.includes('mismatch') ? 'State Mismatch' : 'Load Failed');
        alert(`Unable to upload save state: ${error.message}`);
      }).finally(() => { if (uploadStateInput) { uploadStateInput.value = ''; } });
    });

    // Both cards share one file input, so a page only needs the one element.
    const uploadMemoryCardFile = document.getElementById('upload-memorycard-file');
    const uploadMemoryCardInput = uploadMemoryCardFile instanceof HTMLInputElement ? uploadMemoryCardFile : null;
    let uploadMemoryCardSlot = 0;
    const uploadMemoryCardButton = slot => document.getElementById(`upload-memorycard${memoryCardSuffix(slot)}`);
    for (const slot of [0, 1]) {
      uploadMemoryCardButton(slot)?.addEventListener('click', () => {
        uploadMemoryCardSlot = slot;
        uploadMemoryCardInput?.click();
      });
    }
    uploadMemoryCardInput?.addEventListener('change', () => {
      const file = uploadMemoryCardInput?.files?.[0];
      if (!file) { return; }
      const slot = uploadMemoryCardSlot;
      const button = uploadMemoryCardButton(slot);
      file.arrayBuffer().then(buffer => {
        if (buffer.byteLength !== 128 * 1024) { throw new Error('Memory card must be exactly 128 KB'); }
        joy.devices[slot].setMemoryCard(new Uint8Array(buffer));
        writeStorageStream(`card${slot + 1}`, buffer);
        updateStateButton(button, 'Card Loaded');
      }).catch(error => {
        console.error(`Unable to upload memory card ${slot + 1}:`, error);
        updateStateButton(button, 'Load Failed');
        alert(`Unable to upload memory card ${slot + 1}: ${error.message}`);
      }).finally(() => { if (uploadMemoryCardInput) { uploadMemoryCardInput.value = ''; } });
    });

    const changeDiscButton = document.getElementById('change-disc');
    const changeDiscInput = document.getElementById('change-disc-file');
    changeDiscButton?.addEventListener('click', () => changeDiscInput?.click());
    changeDiscInput?.addEventListener('change', () => {
      const files = [...(changeDiscInput.files || [])];
      if (!files.length) { return; }
      changeDisc(files).then(() => {
        updateStateButton(changeDiscButton, 'Disc Changed');
      }).catch(error => {
        console.error('Unable to change disc:', error);
        updateStateButton(changeDiscButton, 'Change Failed');
        alert(`Unable to change disc: ${error.message}`);
      }).finally(() => { changeDiscInput.value = ''; });
    });

    const menuButton = document.getElementById('menu-button');
    const controlMenu = document.getElementById('control-menu');
    const closeMenuButton = document.getElementById('close-menu');
    // A page can give each group of settings its own list. Otherwise they share the menu's list.
    const settingsList = group => document.querySelector(`[data-settings="${group}"]`) ?? controlMenu?.querySelector('.control-menu-list');
    if (emulatorVariant === 'webgl2') {
      const tvEffect = document.createElement('button');
      tvEffect.id = 'tv-effect';
      tvEffect.type = 'button';
      const tvEffectRow = document.createElement('li');
      tvEffectRow.append(tvEffect);
      settingsList('video')?.append(tvEffectRow);
      const updateTvEffect = () => {
        const enabled = settings.tvEffect !== false;
        tvEffect.textContent = `TV effect: ${enabled ? 'On' : 'Off'}`;
        tvEffect.setAttribute('aria-pressed', String(enabled));
      };
      updateTvEffect();
      tvEffect.addEventListener('click', () => {
        settings.tvEffect = settings.tvEffect === false;
        localStorage.setItem('config', JSON.stringify(settings));
        updateTvEffect();
      });

      const ambilight = document.createElement('button');
      ambilight.id = 'ambilight-toggle';
      ambilight.type = 'button';
      const ambilightRow = document.createElement('li');
      ambilightRow.append(ambilight);
      settingsList('video')?.append(ambilightRow);
      const updateAmbilight = () => {
        const enabled = settings.ambilight !== false;
        ambilight.textContent = `Ambilight: ${enabled ? 'On' : 'Off'}`;
        ambilight.setAttribute('aria-pressed', String(enabled));
        // the renderer applies this on the next frame; hide it now as well so
        // the change shows while paused
        const canvas = document.getElementById('ambilight');
        if (canvas) { canvas.hidden = !enabled; }
      };
      updateAmbilight();
      ambilight.addEventListener('click', () => {
        settings.ambilight = settings.ambilight === false;
        localStorage.setItem('config', JSON.stringify(settings));
        updateAmbilight();
      });

      const fullRes = document.createElement('button');
      fullRes.id = 'full-res-textures';
      fullRes.type = 'button';
      const fullResRow = document.createElement('li');
      fullResRow.append(fullRes);
      settingsList('video')?.append(fullResRow);
      const updateFullRes = () => {
        const enabled = settings.fullResTextures !== false;
        fullRes.textContent = `Full-res textures: ${enabled ? 'On' : 'Off'}`;
        fullRes.setAttribute('aria-pressed', String(enabled));
      };
      updateFullRes();
      fullRes.addEventListener('click', () => {
        settings.fullResTextures = settings.fullResTextures === false;
        localStorage.setItem('config', JSON.stringify(settings));
        updateFullRes();
      });

      // texture filters cycle Nearest -> Bilinear -> Sharp bilinear -> Bicubic
      // -> xBR -> MMPX; the stored values keep their numbers (bicubic is 5)
      const filterNames = ['Nearest', 'Bilinear', 'Sharp bilinear', 'xBR', 'MMPX', 'Bicubic'];
      const filterOrder = [0, 1, 2, 5, 3, 4];
      for (const [key, label] of [['textureFilter', 'Texture filter'], ['spriteFilter', 'Sprite filter']]) {
        const button = document.createElement('button');
        button.id = key === 'textureFilter' ? 'texture-filter' : 'sprite-filter';
        button.type = 'button';
        const row = document.createElement('li');
        row.append(button);
        settingsList('video')?.append(row);
        const update = () => { button.textContent = `${label}: ${filterNames[settings[key] | 0] ?? filterNames[0]}`; };
        update();
        button.addEventListener('click', () => {
          const at = filterOrder.indexOf(settings[key] | 0);
          settings[key] = filterOrder[(at + 1) % filterOrder.length];
          localStorage.setItem('config', JSON.stringify(settings));
          update();
        });
      }

      // 24-bit display (FMV) filter cycles Off -> Smooth -> xBR
      const fmvNames = ['Off', 'Smooth', 'xBR'];
      const fmvButton = document.createElement('button');
      fmvButton.id = 'fmv-filter';
      fmvButton.type = 'button';
      const fmvRow = document.createElement('li');
      fmvRow.append(fmvButton);
      settingsList('video')?.append(fmvRow);
      const updateFmv = () => { fmvButton.textContent = `FMV filter: ${fmvNames[settings.fmvFilter | 0] ?? fmvNames[0]}`; };
      updateFmv();
      fmvButton.addEventListener('click', () => {
        settings.fmvFilter = ((settings.fmvFilter | 0) + 1) % fmvNames.length;
        localStorage.setItem('config', JSON.stringify(settings));
        updateFmv();
      });

      // 15-bit screen filter cycles Off -> xBR -> Super-xBR; it upscales the
      // native-resolution picture (above Q1 only native-resolution content)
      const screenNames = ['Off', 'xBR', 'Super-xBR'];
      const screenButton = document.createElement('button');
      screenButton.id = 'screen-filter';
      screenButton.type = 'button';
      screenButton.title = 'Upscales native-resolution content: the whole picture at Q1, sprites and 2D at higher quality';
      const screenRow = document.createElement('li');
      screenRow.append(screenButton);
      settingsList('video')?.append(screenRow);
      const updateScreen = () => {
        const name = screenNames[settings.screenFilter | 0] ?? screenNames[0];
        screenButton.textContent = `Screen filter: ${name}`;
      };
      updateScreen();
      screenButton.addEventListener('click', () => {
        settings.screenFilter = ((settings.screenFilter | 0) + 1) % screenNames.length;
        localStorage.setItem('config', JSON.stringify(settings));
        updateScreen();
      });
    }
    const controllerMode = document.createElement('button');
    controllerMode.id = 'controller-mode';
    controllerMode.type = 'button';
    const controllerRow = document.createElement('li');
    controllerRow.append(controllerMode);
    settingsList('controls')?.append(controllerRow);
    const updateControllerMode = () => {
      const analog = settings.controllerMode === 'analog';
      for (const device of joy.devices) { device.setControllerMode(analog ? 'analog' : 'digital'); }
      controllerMode.textContent = analog ? 'Controller: Analog (DualShock)' : 'Controller: Digital';
      controllerMode.setAttribute('aria-pressed', String(analog));
    };
    updateControllerMode();
    controllerMode.addEventListener('click', () => {
      settings.controllerMode = settings.controllerMode === 'analog' ? 'digital' : 'analog';
      localStorage.setItem('config', JSON.stringify(settings));
      updateControllerMode();
    });
    const stickHelp = document.createElement('li');
    stickHelp.textContent = 'Analog keyboard: arrows = left stick; I/J/K/L = right stick.';
    controllerRow.after(stickHelp);
    const closeMenu = () => {
      if (!controlMenu) { return; }
      controlMenu.classList.remove('open');
      controlMenu.hidden = true;
      menuButton?.setAttribute('aria-expanded', 'false');
    };
    menuButton?.addEventListener('click', () => {
      if (!controlMenu) { return; }
      controlMenu.hidden = false;
      controlMenu.classList.add('open');
      menuButton.setAttribute('aria-expanded', 'true');
    });
    document.getElementById('reload-window')?.addEventListener('click', () => window.location.reload());
    const cloudButton = document.getElementById('cloud-button');
    const networkMenu = document.getElementById('network-menu');
    let withoutServer = false;
    /** Fills the menu from the server; without one it only says so. Asked each time it opens, as a server can come. */
    const loadNetworkMenu = async () => {
      const found = await hasServer({ base: serverBase, prefix: serverPrefix }, (url, options) => fetch(url, options));
      if (found === withoutServer) {
        withoutServer = !found;
        for (const item of networkMenu.querySelectorAll('li')) { item.hidden = withoutServer; }
      }
      if (found) {
        void loadBiosCatalog();
        void loadGameCatalog();
        return;
      }
      const status = document.getElementById('bios-list-status');
      if (status) {
        status.hidden = false;
        status.textContent = 'There is no game server here. Open a BIOS and games from your own files instead.';
      }
    };
    const closeNetworkMenuButton = document.getElementById('close-network-menu');
    const closeNetworkMenu = () => {
      if (!networkMenu) { return; }
      networkMenu.classList.remove('open');
      networkMenu.hidden = true;
      cloudButton?.setAttribute('aria-expanded', 'false');
    };
    cloudButton?.addEventListener('click', () => {
      if (!networkMenu) { return; }
      networkMenu.hidden = false;
      networkMenu.classList.add('open');
      cloudButton.setAttribute('aria-expanded', 'true');
      void loadNetworkMenu();
    });
    const overlayToggle = document.getElementById('overlay-toggle');
    overlayToggle?.addEventListener('click', () => {
      const hidden = document.body.classList.toggle('touch-overlay-hidden');
      overlayToggle.setAttribute('aria-pressed', String(hidden));
      overlayToggle.setAttribute('aria-label', hidden ? 'Show touch controls' : 'Hide touch controls');
      overlayToggle.title = hidden ? 'Show touch controls' : 'Hide touch controls';
    });
    closeMenuButton?.addEventListener('click', closeMenu);
    controlMenu?.addEventListener('click', event => {
      if (event.target === controlMenu) { closeMenu(); }
    });
    closeNetworkMenuButton?.addEventListener('click', closeNetworkMenu);
    networkMenu?.addEventListener('click', event => {
      if (event.target === networkMenu) { closeNetworkMenu(); }
    });

    const fullscreenButton = document.getElementById('fullscreen');
    const updateFullscreenLabel = () => {
      /** @type {Element | null | undefined} */
      const nativeFullscreen = document.fullscreenElement || document.webkitFullscreenElement;
      const pseudoFullscreen = document.documentElement.classList.contains('enge-pseudo-fullscreen');
      const fullscreenActive = nativeFullscreen || pseudoFullscreen;
      fullscreenButton.textContent = fullscreenActive
        ? 'Exit Fullscreen'
        : 'Fullscreen';
      fullscreenButton.setAttribute('aria-label', fullscreenActive ? 'Exit fullscreen' : 'Fullscreen');
      fullscreenButton.title = fullscreenActive ? 'Exit fullscreen' : 'Fullscreen';
    };
    fullscreenButton?.addEventListener('click', async () => {
      try {
        /** @type {Element | null | undefined} */
        const nativeFullscreen = document.fullscreenElement || document.webkitFullscreenElement;
        const pseudoFullscreen = document.documentElement.classList.contains('enge-pseudo-fullscreen');
        if (nativeFullscreen) {
          const exit = document.exitFullscreen || document.webkitExitFullscreen;
          if (exit) { await exit.call(document); }
        }
        else if (pseudoFullscreen) {
          document.documentElement.classList.remove('enge-pseudo-fullscreen');
        }
        else {
          const request = document.documentElement.requestFullscreen || document.documentElement.webkitRequestFullscreen;
          if (request) {
            try {
              await request.call(document.documentElement);
            }
            catch (error) {
              document.documentElement.classList.add('enge-pseudo-fullscreen');
            }
          }
          else {
            document.documentElement.classList.add('enge-pseudo-fullscreen');
          }
        }
        updateFullscreenLabel();
      }
      catch (error) {
        console.error('Fullscreen request failed:', error);
        document.documentElement.classList.add('enge-pseudo-fullscreen');
        updateFullscreenLabel();
      }
    });
    document.addEventListener('fullscreenchange', updateFullscreenLabel);
    document.addEventListener('webkitfullscreenchange', updateFullscreenLabel);

    settings.updateQuality();

    const qualityElem = document.getElementById('quality');
    qualityElem?.addEventListener('click', event => {
      settings.updateQuality(true);
      event.preventDefault();
    });

    emulate(performance.now());

    canvas.addEventListener("dblclick", () => {
      running = !running;
      if (!running) {
        spu.silence();
      }
    });

    canvas.addEventListener("touchstart", () => {
      running = !running;
      if (!running) {
        spu.silence();
      }
    });


    window.addEventListener("keydown", e => {
      if (e.key === 'F12') { return; } // allow developer tools
      if (e.key === 'F11') { return; } // allow full screen
      if (e.key === 'F5') { return; } // allow page refresh
    }, false);

    window.addEventListener("keyup", e => {
      if (e.key === '1' && e.ctrlKey) { renderer.setMode('disp'); }
      if (e.key === '2' && e.ctrlKey) { renderer.setMode('draw'); }
      if (e.key === '3' && e.ctrlKey) { renderer.setMode('clut8'); }
      if (e.key === '4' && e.ctrlKey) { renderer.setMode('clut4'); }
      if (e.key === '0' && e.ctrlKey) { renderer.setMode('page2'); }

      if (e.key === 'F12') { return; } // allow developer tools
      if (e.key === 'F11') { return; } // allow full screen
      if (e.key === 'F5') { return; } // allow page refresh
    }, false);

    readStorageStream('bios', data => {
      if (data) {
        loadedBiosId = bufferIdentity(data.buffer);
        let data32 = new Uint32Array(data.buffer);
        for (var i = 0; i < 0x80000; i += 4) {
          map[(0x01c00000 + i) >>> 2] = data32[i >>> 2];
        }
        let header = document.querySelector('span.nobios');
        if (header) {
          header.classList.remove('nobios');
        }
        bootBiosIfReady();
      }
    });
    readStorageStream('card1', data => {
      if (data) {
        joy.devices[0].setMemoryCard(data);
      }
    });
    readStorageStream('card2', data => {
      if (data) {
        joy.devices[1].setMemoryCard(data);
      }
    });

    // BIOS loading is explicit now. This avoids silently replacing a BIOS
    // selected by the user with the bundled OpenBIOS file.
    // loadBiosFromURL('openbios.bin').catch(error => {
    //   console.error('Unable to auto-load local OpenBIOS:', error);
    // });

  }

  return { init, abort };
})

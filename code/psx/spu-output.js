/**
 * Plays the SPU's samples on the page (`openAudio` of `[decl]enge:psx:state`).
 *
 * The chunks are posted to an AudioWorklet (`enge:psx:spu-worklet`), which queues them, resamples to the
 * context rate when that differs, and plays them out. This replaces writing into a looping AudioBuffer after
 * start(), which only works in Chromium (Firefox copies the buffer when the source starts). A browser without
 * the worklet gets a ScriptProcessorNode that does the same here.
 */
mdlr('enge:psx:spu-output', ({ include }) => {

  include('[decl]enge:psx:state');
  const worklet = include('enge:psx:spu-worklet');

  const SAMPLE_RATE = 44100;
  const VOLUME = 0.75;
  const MAX_PENDING_FRAMES = SAMPLE_RATE * 0.25;
  const FALLBACK_BUFFER_FRAMES = 1024;
  const FALLBACK_PREBUFFER_FRAMES = (SAMPLE_RATE * 0.05) >> 0;

  /** @type {MessagePort | null} */
  let outputPort = null;
  /** @type {AudioChunk[]} */
  let pendingChunks = [];
  /** @type {AudioChunk[]} */
  let fallbackQueue = [];
  let fallbackOffset = 0;
  let fallbackQueuedFrames = 0;
  let fallbackPlaying = false;
  let fallbackFrac = 0;
  let fallbackCurL = 0;
  let fallbackCurR = 0;
  let fallbackNextL = 0;
  let fallbackNextR = 0;
  /** @type {ScriptProcessorNode|null} */
  let fallbackNode = null;

  /** @param {AudioChunk} message */
  const queueFallbackChunk = message => {
    fallbackQueue.push(message);
    fallbackQueuedFrames += message.left.length;
    while (fallbackQueuedFrames > MAX_PENDING_FRAMES && fallbackQueue.length > 1) {
      const dropped = fallbackQueue.shift();
      fallbackQueuedFrames -= dropped.left.length - fallbackOffset;
      fallbackOffset = 0;
    }
  };

  const pullFallbackSample = () => {
    const chunk = fallbackQueue[0];
    fallbackNextL = chunk.left[fallbackOffset];
    fallbackNextR = chunk.right[fallbackOffset];
    if (++fallbackOffset === chunk.left.length) {
      fallbackQueue.shift();
      fallbackOffset = 0;
    }
    --fallbackQueuedFrames;
  };

  /**
   * @param {AudioContext} context
   * @param {GainNode} gainNode - what the samples go to
   */
  const startScriptProcessor = (context, gainNode) => {
    if (typeof context.createScriptProcessor !== 'function') {
      throw new Error('AudioWorklet is unavailable and ScriptProcessorNode is not supported');
    }
    fallbackNode = context.createScriptProcessor(FALLBACK_BUFFER_FRAMES, 0, 2);
    fallbackNode.onaudioprocess = event => {
      const output = event.outputBuffer;
      const outL = output.getChannelData(0);
      const outR = output.numberOfChannels > 1 ? output.getChannelData(1) : outL;
      const step = SAMPLE_RATE / context.sampleRate;
      outL.fill(0);
      if (outR !== outL) { outR.fill(0); }

      if (!fallbackPlaying) {
        if (fallbackQueuedFrames < FALLBACK_PREBUFFER_FRAMES) { return; }
        fallbackPlaying = true;
        fallbackFrac = 0;
        pullFallbackSample();
        fallbackCurL = fallbackNextL;
        fallbackCurR = fallbackNextR;
        pullFallbackSample();
      }

      for (let i = 0; i < outL.length; ++i) {
        const fraction = fallbackFrac;
        outL[i] = fallbackCurL + (fallbackNextL - fallbackCurL) * fraction;
        outR[i] = fallbackCurR + (fallbackNextR - fallbackCurR) * fraction;
        fallbackFrac += step;
        while (fallbackFrac >= 1) {
          fallbackFrac -= 1;
          fallbackCurL = fallbackNextL;
          fallbackCurR = fallbackNextR;
          if (fallbackQueuedFrames === 0) {
            fallbackPlaying = false;
            fallbackFrac = 0;
            fallbackCurL = fallbackCurR = fallbackNextL = fallbackNextR = 0;
            return;
          }
          pullFallbackSample();
        }
      }
    };
    fallbackNode.connect(gainNode);
    for (const message of pendingChunks) { queueFallbackChunk(message); }
    pendingChunks = [];
  };

  const openContext = () => {
    try {
      return new AudioContext({ sampleRate: SAMPLE_RATE, latencyHint: 'interactive' });
    }
    catch {
      return new AudioContext({ latencyHint: 'interactive' });
    }
  };

  // autoplay policy: the context may start suspended until a user gesture
  /** @param {AudioContext} context */
  const resumeOnGesture = (context) => {
    const resume = () => {
      if (context.state !== 'suspended') { return; }
      context.resume().catch(() => { });
    };
    resume();
    for (const type of ['pointerdown', 'keydown', 'touchend', 'drop']) {
      window.addEventListener(type, resume, { capture: true });
    }
  };

  /**
   * @param {AudioContext} context
   * @param {GainNode} gainNode - what the samples go to
   */
  const startWorklet = async (context, gainNode) => {
    await context.audioWorklet.addModule(worklet.url());
    const node = new AudioWorkletNode(context, worklet.name, {
      numberOfInputs: 0,
      numberOfOutputs: 1,
      outputChannelCount: [2],
      processorOptions: { inputRate: SAMPLE_RATE }
    });
    node.connect(gainNode);
    outputPort = node.port;
    for (const message of pendingChunks) { write(message); }
    pendingChunks = [];
  };

  /** @param {AudioChunk} chunk - its samples are handed over, not copied */
  const write = (chunk) => {
    if (outputPort) {
      outputPort.postMessage(chunk, [chunk.left.buffer, chunk.right.buffer]);
    }
    else if (fallbackNode) {
      queueFallbackChunk(chunk);
    }
    else {
      pendingChunks.push(chunk);
      if (pendingChunks.length * chunk.left.length > MAX_PENDING_FRAMES) { pendingChunks.shift(); }
    }
  };

  const clear = () => {
    pendingChunks = [];
    fallbackQueue = [];
    fallbackOffset = 0;
    fallbackQueuedFrames = 0;
    fallbackPlaying = false;
    fallbackFrac = 0;
    fallbackCurL = fallbackCurR = fallbackNextL = fallbackNextR = 0;
    outputPort?.postMessage({ clear: true });
  };

  /** @returns {AudioOutput} */
  const openAudio = () => {
    const context = openContext();
    const gainNode = context.createGain();
    gainNode.connect(context.destination);
    gainNode.gain.setValueAtTime(VOLUME, context.currentTime);
    resumeOnGesture(context);

    const started = context.audioWorklet ? startWorklet(context, gainNode) : Promise.reject(new Error('no AudioWorklet'));
    started.catch((/** @type {unknown} */ error) => {
      console.warn('spu: unable to start audio worklet; using ScriptProcessorNode fallback', error);
      startScriptProcessor(context, gainNode);
    }).catch((/** @type {unknown} */ error) => {
      console.error('spu: audio output is unavailable', error);
    });
    return { write, clear };
  };

  return { openAudio };
});

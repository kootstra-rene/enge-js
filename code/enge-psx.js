/**
 * The emulator on its page: the machine, the pads and the page's controls. The `enge:psx:state` it is given
 * has the renderer and the settings (see `enge:psx:webgl2`). `init` starts it.
 */
mdlr('enge:psx', ({ include }) => {

  const { machine } = include('enge:psx:state');
  const shared = { 'enge:psx:state': { machine } };
  const { writeStorageStream } = include('enge:utils');

  const { openAudio } = include('enge:psx:spu-output');
  machine.openAudio = openAudio;
  machine.params = new URLSearchParams(location.search);
  if (localStorage.getItem('enge-debug-cdrom') === '1') { machine.params.set('debug-cd', ''); }
  machine.logCompiler = location.protocol === 'file:';
  machine.saveMemoryCard = (slot, bytes) => writeStorageStream(`card${slot}`, bytes);

  include('enge:psx:machine', shared);

  const { trace } = include('enge:psx:trace', shared);
  machine.trace = trace;

  const { stall } = machine;
  if (stall.enabled) {
    document.addEventListener('enge:stall-capture', () => { console.log(`[STALL] ${stall.capture()}`); });
    document.addEventListener('enge:stall-status', () => { console.log('[STALL]', stall.status()); });
  }

  const { init, abort } = include('enge:psx:index', shared);
  machine.abort = abort;

  return { init };
});

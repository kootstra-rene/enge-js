// What the pages of docs/ load, one for each renderer: the emulator, started when the page is there. The
// web app (enge:webgl2-app) starts it itself, once its template is.

mdlr('enge:page:webgl', ({ include }) => {
  const { init } = include('enge:psx:webgl');
  window.addEventListener('load', init);
});

mdlr('enge:page:webgl2', ({ include }) => {
  const { init } = include('enge:psx:webgl2');
  window.addEventListener('load', init);
});

mdlr('enge:page:webgpu', ({ include }) => {
  const { start } = include('enge:psx:webgpu');
  window.addEventListener('load', () => start().catch(error => {
    console.error(error);
    alert(`WebGPU startup failed: ${error.message}`);
  }));
});

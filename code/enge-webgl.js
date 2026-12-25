mdlr('enge:webgl', ({ include }) => {

  include('[decl]enge:psx:state');
  const { machine } = include('enge:psx:state');
  const { settings } = machine;

  //todo:
  //      image loading in draw area should be displayed and not loaded into textuer buffers (MDEC ?)
  //      only update texture when needed (keep track of dirty pages) less image load to textures
  //      keep track of STP in CLUT allows better performance
  //      - only a CLUT with mixed STP bits needs the flushes of the vertex buffer
  //      rewrite shaders using only a 2048x512 as texture (even pixel is low byte, odd is high byte)
  //      - allows for 4/8/16/24 bit modes
  //      - faster load/store/move image
  //      - no javascript buffer needed
  //      - 100% gpu (filtering of primitives done by cpu)
  // done:
  //      filter primitives outside the draw area
  //      filter primitives wider than 1024 or heigher than 512
  //      load image at higher resolutions

  /** @type {number} horizontal VRAM render scale */
  var qwf = settings.quality || 1;
  /** @type {number} vertical VRAM render scale */
  var qhf = settings.quality || 1;
  var qwidth = 1024 * qwf;
  var qheight = 512 * qhf;

  const $stats = {
    flushes: 0,

    dump: () => {
      $stats.flushes = 0;
    }
  }

  const nextPrimitive = () => { } // changes for webGL2

  Uint32Array.prototype.addVertexDisp = function (x, y, u, v) {
    var xy = (y << 16) | (x & 0xffff);
    var uv = (v << 16) | (u & 0xffff);

    var index = this.index >>> 2;
    this[index + 0] = xy;
    this[index + 1] = uv;

    this.index += 8;
  }

  /**
   * A vertex of one colour.
   * @param {number} x - in VRAM pixels
   * @param {number} y
   * @param {number} c - the colour
   */
  Uint32Array.prototype.addVertex = function (x, y, c) {
    x = x * 16;
    y = y * 16;
    var xy = (y << 16) | (x & 0xffff);

    var index = this.index >>> 2;

    this[index + 0] = (c & 0xffffff) | 0x03000000;
    this[index + 1] = xy;

    this.index += 24;
  }

  /**
   * A vertex with its place in a texture.
   * @param {number} x - in VRAM pixels
   * @param {number} y
   * @param {number} c - the colour
   * @param {number} tm - the texture mode, and which texels to draw
   * @param {number} u
   * @param {number} v
   * @param {number} cx - where the CLUT is
   * @param {number} cy
   */
  Uint32Array.prototype.addVertexUV = function (x, y, c, tm, u, v, cx, cy) {
    x = x * 16;
    y = y * 16;

    var xy = (y << 16) | (x & 0xffff);
    var uv = (v << 16) | (u & 0xffff);
    var cxy = (cy << 16) | (cx & 0xffff);
    var txy = (machine.gpu.ty << 16) | (machine.gpu.tx & 0xffff);

    var index = this.index >>> 2;
    this[index + 0] = (c & 0xffffff) | (tm << 24);
    this[index + 1] = xy;
    this[index + 2] = uv;
    this[index + 3] = cxy;
    this[index + 4] = txy;
    // Texture-window offsets only replace coordinate bits selected by the mask.
    this[index + 5] = (machine.gpu.twin & 0xffff) | (machine.gpu.twin & (machine.gpu.twin << 16));

    this.index += 24;
  }

  Uint32Array.prototype.getNumberOfVertices = function () {
    return this.index / 24;
  }

  Uint32Array.prototype.canHold = function (cnt) {
    return this.index + (24 * cnt * 2) < (this.length * 4);
  }

  Uint32Array.prototype.reset = function () {
    this.index = 0;
  }

  Uint32Array.prototype.view = function () {
    return new Uint32Array(this.buffer, 0, this.index >> 2);
  }

  const vertexShaderDisplay =
    "precision highp float;" +
    "attribute vec2 aVertexPosition;" +
    "attribute vec2 aVertexTexture;" +
    "varying vec2 vTextureCoord;" +
    "varying vec2 tx;" +
    "void main(void) {" +
    "  gl_Position = vec4(aVertexPosition, 0.0, 1.0);" +
    "  tx.xy = aVertexTexture;" +
    "  vTextureCoord.x = aVertexTexture.x / 1024.0;" +
    "  vTextureCoord.y = aVertexTexture.y / 512.0;" +
    "}";

  const fragmentShader16bit =
    "precision highp float;" +
    "uniform sampler2D uVRAM;" +
    "varying vec2 tx;" +
    "vec4 getColor(float tx, float ty) {" +
    "  if (ty >= 511.0) ty = 511.0;" +
    "  if (tx >= 1023.0) tx = 1023.0;" +
    "  return texture2D(uVRAM, vec2((tx + 0.0) / 1024.0, (ty + 0.0) / 512.0));" +
    "}" +

    "void main(void) {" +
    "  gl_FragColor = vec4(getColor(tx.x, tx.y).rgb, 1.0);" +
    "}";

  const fragmentShaderTexture =
    "precision highp float;" +
    "uniform sampler2D uVRAM;" +
    "varying vec2 vTextureCoord;" +
    "void main(void) {" +
    "  vec4 pixel = texture2D(uVRAM, vTextureCoord);" +
    "  gl_FragColor = vec4(pixel.aaa, 1.0);" +
    "}";

  const fragmentShader24bit =
    "precision highp float;" +
    "uniform sampler2D uVRAM;" +
    "uniform vec3 ts;" +
    "varying vec2 tx;" +
    "varying vec2 vTextureCoord;" +

    "vec4 getColor(float tx, float ty) {" +
    "  if (ty >= 512.0) ty = 512.0;" +
    "  if (tx >= 2048.0) tx = 2048.0;" +
    "  float r = texture2D(uVRAM, vec2((tx + 0.0) / 2048.0, ty / 512.0)).a;" +
    "  float g = texture2D(uVRAM, vec2((tx + 1.0) / 2048.0, ty / 512.0)).a;" +
    "  float b = texture2D(uVRAM, vec2((tx + 2.0) / 2048.0, ty / 512.0)).a;" +
    "  return vec4(r, g, b, 1.0);" +
    "}" +

    "void main(void) {" +
    "  float td = (tx.x - ts.x);" +
    "  float x = 3.0 * floor(td) + 2.0 * ts.x;" +

    "  gl_FragColor = getColor(x , floor(tx.y));" +
    "}";

  const vertexShaderDraw =
    "precision highp float;" +
    "attribute vec2 aVertexPosition;" +
    "attribute vec2 aVertexTexture;" +
    "attribute vec4 aVertexColor;" +
    "attribute vec4 aTextureWindow;" +
    "attribute vec2 aTexturePage;" +
    "attribute vec2 aTextureClut;" +
    "uniform float uBlendAlpha;" +
    "varying float vTextureMode;" +
    "varying float vSTP;" +
    "varying vec4 vColor;" +
    "varying vec2 vClut;" +

    "varying float tmx;" + // texture window mask x
    "varying float tmy;" + // texture window mask y

    "varying float tox;" + // texture window offset x
    "varying float toy;" + // texture window offset y

    "varying float twox;" + // texture window offset x bits
    "varying float twoy;" + // texture window offset y bits

    "varying float tcx;" + // texture coordinate x
    "varying float tcy;" + // texture coordinate y

    "void main(void) {" +
    "  gl_Position = vec4(aVertexPosition, 0.0, 1.0); " +
    "  gl_Position.x -= 8192.0; gl_Position.y -= 4096.0;" +
    "  gl_Position.x /= 8192.0; gl_Position.y /= 4096.0;" +

    "  vClut = aTextureClut;" +
    "  vClut.x /= 1024.0;" +
    "  vClut.y /= 512.0;" +

    "  tmx = aTextureWindow.x;" +
    "  tmy = aTextureWindow.y;" +

    "  tox = aTexturePage.x;" +
    "  toy = aTexturePage.y;" +
    "  twox = aTextureWindow.z;" +
    "  twoy = aTextureWindow.a;" +

    "  tcx = aVertexTexture.x;" +
    "  tcy = aVertexTexture.y;" +

    "  vTextureMode = mod(aVertexColor.a, 8.0);" +
    "  if (vTextureMode == 7.0) {" +
    "    tcx = aVertexPosition.x / 8192.0 / 2.0;" +
    "    tcy = aVertexPosition.y / 4096.0 / 2.0;" +
    "  }" +
    "  else {" +
    "    vSTP = floor(aVertexColor.a / 8.0);" +
    "  }" +
    "  vColor = vec4(aVertexColor.rgb / 256.0, uBlendAlpha);" +
    "}";

  const fragmentShaderDraw =
    "precision highp float;" +
    "uniform sampler2D uTex8;" +
    "uniform float uBlendAlpha;" +
    "varying float vTextureMode;" +
    "varying float vSTP;" +
    "varying vec4 vColor;" +
    "varying vec2 vClut;" +

    "varying float tmx;" + // texture window mask x
    "varying float tmy;" + // texture window mask y

    "varying float tox;" + // texture window offset x
    "varying float toy;" + // texture window offset yx

    "varying float twox;" + // texture window offset x bits
    "varying float twoy;" + // texture window offset y bits

    "varying float tcx;" + // texture coordinate x
    "varying float tcy;" + // texture coordinate y

    "float getSRGB16(float cx, float cy) {" +
    "  float tx = floor(cx * 1024.0) * 2.0;" +
    "  float ty = floor(cy * 512.0);" +
    "  float lo = floor(texture2D(uTex8, vec2(tx + 0.0, ty) / vec2(2048.0, 512.0)).a * 255.0);" +
    "  float hi = floor(texture2D(uTex8, vec2(tx + 1.0, ty) / vec2(2048.0, 512.0)).a * 255.0);" +
    "  return hi * 256.0 + lo;" +
    "}" +

    "vec4 getColor(float cx, float cy) {" +
    "  float srgb = getSRGB16(cx, cy);" +
    "  float r = mod(floor(srgb /     1.0), 32.0) / 32.0;" +
    "  float g = mod(floor(srgb /    32.0), 32.0) / 32.0;" +
    "  float b = mod(floor(srgb /  1024.0), 32.0) / 32.0;" +
    "  float a = srgb >= 32768.0 ? 1.0 : 0.0;" +
    "  return vec4(r, g, b, a);" +
    "}" +

    "float applyTextureWindow(float coord, float mask, float offset) {" +
    "  float source = mod(floor(coord + 0.001), 256.0);" +
    "  float result = source;" +
    "  for (int bitIndex = 0; bitIndex < 8; bitIndex++) {" +
    "    float bitValue = pow(2.0, float(bitIndex));" +
    "    if (mod(floor(mask / bitValue), 2.0) >= 1.0) {" +
    "      float sourceBit = mod(floor(source / bitValue), 2.0);" +
    "      float offsetBit = mod(floor(offset / bitValue), 2.0);" +
    "      result += (offsetBit - sourceBit) * bitValue;" +
    "    }" +
    "  }" +
    "  return result;" +
    "}" +

    "vec4 getClutColor() {" +
    "  float cx, cy, val, tx, ty;" +
    "  vec4 rgba;" +
    "  tx = tox + applyTextureWindow(tcx, tmx, twox);" +
    "  ty = toy + applyTextureWindow(tcy, tmy, twoy);" +
    "  if (vTextureMode == 1.0) {" +
    "    val = texture2D(uTex8, vec2(tx / 2048.0, ty / 512.0)).a * 255.0;" +
    "    cx = vClut.x + (val / 1024.0); cy = vClut.y;" +
    "    rgba = getColor(cx, cy);" +
    "  }" +
    "  else" +
    "  if (vTextureMode == 0.0) {" +
    "    val = texture2D(uTex8, vec2(tx / 4096.0, ty / 512.0)).a * 255.0;" +
    "    if (mod((tx), 2.0) == 0.0) { val = mod(val, 16.0); } else { val = mod(floor(val / 16.0), 16.0); }" +
    "    cx = vClut.x + (val / 1024.0); cy = vClut.y;" +
    "    rgba = getColor(cx, cy);" +
    "  }" +
    "  else" +
    "  if (vTextureMode == 2.0) {" +
    `    cx = tx / 1024.0; cy = ty / 512.0;` +
    "    rgba = texture2D(uTex8, vec2(cx, cy));" +
    "  }" +
    "  if (rgba.a == 0.0) {" +
    "    if (vSTP == 3.0) return vec4(0.0,0.0,0.0,0.0);" +
    "  }" +
    "  else {" +
    "    if (vSTP == 2.0) return vec4(0.0,0.0,0.0,0.0);" +
    "  }" +
    "  return rgba;" +
    "}" +

    "void main(void) {" +
    "  float fx = tcx - floor(tcx);" +
    "  float fy = tcy - floor(tcy);" +

    "  if (vTextureMode == 7.0) {" + // copy mode
    "    gl_FragColor = getColor(tcx, tcy);" +
    "    return;" +
    "  }" +

    "  if (vTextureMode == 3.0) {" +
    "    gl_FragColor = vec4(vColor.rgb, uBlendAlpha);" +
    "    return;" +
    "  }" +

    "  vec4 c = getClutColor();" +
    "  if (c == vec4(0.0, 0.0, 0.0, 0.0)) discard;" +

    // "  if (fx < 0.25) { gl_FragColor = vec4(0.25, 0.0, 0.0, uBlendAlpha); return; }"+
    // "  if (fx >= 0.75) { gl_FragColor = vec4(0.0, 0.0, 0.25, uBlendAlpha); return; }"+
    // "  if (fy < 0.25) { gl_FragColor = vec4(0.25, 0.0, 0.0, uBlendAlpha); return; }"+
    // "  if (fy >= 0.75) { gl_FragColor = vec4(0.0, 0.0, 0.25, uBlendAlpha); return; }"+
    "  gl_FragColor = vec4(2.0 * (vColor.rgb * c.rgb), uBlendAlpha);" +
    "}";

  /**
   * Two triangles with their texture, from its left top (tl, tt) to its right bottom (tr, tb).
   * @param {Uint32Array} buffer - the vertex buffer
   * @param {number} x
   * @param {number} y
   * @param {number} w
   * @param {number} h
   * @param {number} c - the colour
   * @param {number} mode - the texture mode, and which texels to draw
   * @param {number} tl
   * @param {number} tt
   * @param {number} tr
   * @param {number} tb
   * @param {number} cx - where the CLUT is
   * @param {number} cy
   */
  const addQuadUV = (buffer, x, y, w, h, c, mode, tl, tt, tr, tb, cx, cy) => {
    buffer.addVertexUV(x + 0, y + 0, c, mode, tl, tt, cx, cy);
    buffer.addVertexUV(x + w, y + 0, c, mode, tr, tt, cx, cy);
    buffer.addVertexUV(x + 0, y + h, c, mode, tl, tb, cx, cy);

    buffer.addVertexUV(x + w, y + 0, c, mode, tr, tt, cx, cy);
    buffer.addVertexUV(x + 0, y + h, c, mode, tl, tb, cx, cy);
    buffer.addVertexUV(x + w, y + h, c, mode, tr, tb, cx, cy);
  };

  class WebGLRenderer {
    /** @param {HTMLCanvasElement} canvas - the canvas the display is drawn on */
    constructor(canvas) {
      /** @type {WebGLRenderingContext} */
      this.gl = null;
      this.programDisplay = null;
      this.vertexBuffer = new Uint32Array(1024 * 1024 >> 2); // 1 MiB, about 43k vertices

      this.drawOffsetX = 0;
      this.drawOffsetY = 0;

      /** @type {Map<number, number>} by texture mode and CLUT: 1 when it has opaque colours, 2 for transparent ones, 3 for both */
      this.clutInfoCache = new Map();

      this.displaymode = 2;
      this.vram = new Uint16Array(512 * 1024);

      this.vertexClip = false;
      this.drawAreaChange = false;
      this.seenRender = false;
      this.fpsRenderCounter = 0;
      this.fpsCounter = 0;

      try {
        this.gl = canvas.getContext("webgl", {
          alpha: false,
          antialias: false,
          preserveDrawingBuffer: false,
          premultipliedAlpha: false,
          depth: false,
          stencil: false,

          powerPreference: 'high-performance',
          // desynchronized: true, // makes screen black if true?
        });
      }
      catch (e) {
        alert("Error: Unable to get WebGL context");
        return;
      }

      if (this.gl) {
        this.initShaders();
        this.initTextures();
        this.setupBuffers();

        var gl = this.gl;
        this.setupWebGL(canvas);
        gl.useProgram(this.programDraw);
        gl.bindFramebuffer(this.gl.FRAMEBUFFER, this.buf16draw);
        gl.activeTexture(this.gl.TEXTURE1);
        gl.bindTexture(this.gl.TEXTURE_2D, this.tex8vram);

        this.vertexBuffer.reset();
        this.setupProgramDraw();
      }
      else {
        alert("Error: Your browser does not appear to support WebGL.");
      }
    }
    // Cache palette STP classification while the CPU-side VRAM mirror is unchanged.
    getClutInfo(cl, tm) {
      if (tm === 2) { return 3; }

      const key = (tm << 16) | (cl & 0xffff);
      const cached = this.clutInfoCache.get(key);
      if (cached !== undefined) { return cached; }

      var cx = ((cl >>> 0) & 0x03f) * 16;
      var cy = ((cl >>> 6) & 0x1ff);

      if (tm === 1) { var len = 256; }
      if (tm === 0) { var len = 16; }

      var info = 0;
      var offs = 1024 * cy + cx;
      var vram = this.vram;
      while (--len >= 0) {
        var pixel = vram[offs++];
        if (pixel !== 0) {
          if (pixel <= 0x7fff) {
            info |= 1; // STP:0  // opaque colors in clut
          }
          else {
            info |= 2; // STP:1  // transparent colors in clut
          }
        }
      }
      this.clutInfoCache.set(key, info);
      return info;
    }
    /**
     * Whether a triangle is all to one side of the draw area.
     * @param {number} x1
     * @param {number} y1
     * @param {number} x2
     * @param {number} y2
     * @param {number} x3
     * @param {number} y3
     */
    outsideDrawArea(x1, y1, x2, y2, x3, y3) {
      if ((x1 < this.drawAreaL) && (x2 < this.drawAreaL) && (x3 < this.drawAreaL)) { return true; }
      if ((x1 > this.drawAreaR) && (x2 > this.drawAreaR) && (x3 > this.drawAreaR)) { return true; }
      if ((y1 < this.drawAreaT) && (y2 < this.drawAreaT) && (y3 < this.drawAreaT)) { return true; }
      if ((y1 > this.drawAreaB) && (y2 > this.drawAreaB) && (y3 > this.drawAreaB)) { return true; }
      return false;
    }
    largePrimitive(x1, y1, x2, y2, x3, y3) {
      if (Math.abs(x1 - x2) > 1023) { return true; }
      if (Math.abs(x2 - x3) > 1023) { return true; }
      if (Math.abs(x3 - x1) > 1023) { return true; }
      if (Math.abs(y1 - y2) > 511) { return true; }
      if (Math.abs(y2 - y3) > 511) { return true; }
      if (Math.abs(y3 - y1) > 511) { return true; }
      return false;
    }
    setupWebGL(canvas) {
      var gl = this.gl;

      gl.viewport(0, 0, canvas.width, canvas.height);
      gl.disable(gl.STENCIL_TEST);
      gl.disable(gl.DEPTH_TEST);
      gl.disable(gl.BLEND);
      gl.disable(gl.CULL_FACE);
      gl.disable(gl.DITHER);
      gl.disable(gl.POLYGON_OFFSET_FILL);
      gl.disable(gl.SAMPLE_COVERAGE);
      gl.disable(gl.SCISSOR_TEST);

      gl.clearColor(0.0, 0.0, 0.0, 1.0);
      gl.clear(gl.COLOR_BUFFER_BIT);
      gl.clear(gl.DEPTH_BUFFER_BIT);

      gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
      gl.pixelStorei(gl.PACK_ALIGNMENT, 1);

      this.canvas = canvas;
    }
    initShaders() {
      try {
        var gl = this.gl;

        // Drawing
        this.programDraw = gl.createProgram();
        gl.attachShader(this.programDraw, this.makeShader(vertexShaderDraw, gl.VERTEX_SHADER));
        gl.attachShader(this.programDraw, this.makeShader(fragmentShaderDraw, gl.FRAGMENT_SHADER));
        gl.linkProgram(this.programDraw);

        if (!gl.getProgramParameter(this.programDraw, gl.LINK_STATUS)) {
          machine.abort();
        }

        gl.useProgram(this.programDraw);
        this.programDraw.uTex8 = gl.getUniformLocation(this.programDraw, "uTex8");
        gl.uniform1i(this.programDraw.uTex8, 1);

        // Display 16bit vram
        this.programDisplay = gl.createProgram();
        gl.attachShader(this.programDisplay, this.makeShader(vertexShaderDisplay, gl.VERTEX_SHADER));
        gl.attachShader(this.programDisplay, this.makeShader(fragmentShader16bit, gl.FRAGMENT_SHADER));
        gl.linkProgram(this.programDisplay);

        if (!gl.getProgramParameter(this.programDisplay, gl.LINK_STATUS)) {
          machine.abort();
        }

        gl.useProgram(this.programDisplay);
        this.programDisplay.vram = gl.getUniformLocation(this.programDisplay, "uVRAM");
        this.programDisplay.ts = gl.getUniformLocation(this.programDisplay, "ts");
        gl.uniform1i(this.programDisplay.vram, 0);

        // Display 24bit vram
        this.program24bit = gl.createProgram();
        gl.attachShader(this.program24bit, this.makeShader(vertexShaderDisplay, gl.VERTEX_SHADER));
        gl.attachShader(this.program24bit, this.makeShader(fragmentShader24bit, gl.FRAGMENT_SHADER));
        gl.linkProgram(this.program24bit);

        if (!gl.getProgramParameter(this.program24bit, gl.LINK_STATUS)) {
          machine.abort();
        }

        gl.useProgram(this.program24bit);
        this.program24bit.vram = gl.getUniformLocation(this.program24bit, "uVRAM");
        this.program24bit.ts = gl.getUniformLocation(this.program24bit, "ts");
        gl.uniform1i(this.program24bit.vram, 1);

        // Display 8/4bit vram
        this.programTexture = gl.createProgram();
        gl.attachShader(this.programTexture, this.makeShader(vertexShaderDisplay, gl.VERTEX_SHADER));
        gl.attachShader(this.programTexture, this.makeShader(fragmentShaderTexture, gl.FRAGMENT_SHADER));
        gl.linkProgram(this.programTexture);

        if (!gl.getProgramParameter(this.programTexture, gl.LINK_STATUS)) {
          machine.abort();
        }

        gl.useProgram(this.programTexture);
        this.programTexture.vram = gl.getUniformLocation(this.programTexture, "uVRAM");
        gl.uniform1i(this.programTexture.vram, 0);
      }
      catch (e) {
        machine.abort();
      }
    }
    initTextures() {
      var gl = this.gl;

      // 8-bit video ram
      this.tex8vram = this.createTexture();
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.ALPHA, 2048, 512, 0, gl.ALPHA, gl.UNSIGNED_BYTE, null);

      this.buf8vram = this.createBuffer();
      gl.bindFramebuffer(gl.FRAMEBUFFER, this.buf8vram);
      gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, this.tex8vram, 0);

      gl.bindFramebuffer(gl.FRAMEBUFFER, null);

      // Drawing
      this.tex16draw = this.createTexture();
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, qwidth, qheight, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);

      this.buf16draw = this.createBuffer();
      gl.bindFramebuffer(gl.FRAMEBUFFER, this.buf16draw);
      gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, this.tex16draw, 0);

      gl.bindFramebuffer(gl.FRAMEBUFFER, null);

      this.vramP2 = this.createTexture();
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, qwidth, qheight, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);

      gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    }
    /**
     * Reads VRAM as it was uploaded into the buffer, in rows of w pixels.
     * @param {number} x
     * @param {number} y
     * @param {number} w
     * @param {number} h
     * @param {Uint16Array} buffer
     */
    loadImage(x, y, w, h, buffer) {
      let o = 0;
      for (let j = 0; j < h; ++j) {
        const offsetY = ((y + j) % 512) * 1024;
        for (let i = 0; i < w; ++i) {
          buffer[o++] = this.vram[offsetY + ((x + i) % 1024)];
        }
      }
      // buffer.fill(0x7c1f, 0, w*h);
    }

    getVramState() {
      return new Uint16Array(this.vram);
    }

    /** @param {Uint16Array | Uint8Array} buffer - VRAM of a save state */
    setVramState(buffer) {
      this.vram.set(buffer);
      this.clutInfoCache.clear();
      this.storeImageInTexture({ x: 0, y: 0, w: 1024, h: 512, pixelCount: 1024 * 512, buffer: this.vram });
    }

    /**
     * Reads VRAM as it was drawn into the buffer, in rows of w pixels.
     * @param {number} x
     * @param {number} y
     * @param {number} w
     * @param {number} h
     * @param {Uint16Array} buffer
     */
    readRenderedImage(x, y, w, h, buffer) {
      const gl = this.gl;
      // Drawn pixels live in tex16draw; the CPU VRAM mirror only contains uploads.
      // Read the complete source before writing, so overlapping copies are safe.
      this.flushVertexBuffer(true);
      /** @type {WebGLFramebuffer | null} */
      const framebuffer = gl.getParameter(gl.FRAMEBUFFER_BINDING);
      gl.bindFramebuffer(gl.FRAMEBUFFER, this.buf16draw);
      gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, this.tex16draw, 0);

      for (let row = 0; row < h;) {
        const tileY = (y + row) & 511;
        const rows = Math.min(h - row, 512 - tileY);
        for (let column = 0; column < w;) {
          const tileX = (x + column) & 1023;
          const columns = Math.min(w - column, 1024 - tileX);
          const width = columns * qwf;
          const height = rows * qhf;
          const size = width * height * 4;
          if (!this.copyPixels || this.copyPixels.length < size) { this.copyPixels = new Uint8Array(size); }
          gl.readPixels(tileX * qwf, tileY * qhf, width, height, gl.RGBA, gl.UNSIGNED_BYTE, this.copyPixels);
          for (let j = 0; j < rows; ++j) {
            for (let i = 0; i < columns; ++i) {
              const offset = ((j * qhf + (qhf >> 1)) * width + i * qwf + (qwf >> 1)) * 4;
              // Uploaded 5-bit channels are encoded as channel / 32 in the shader.
              const r = Math.min(31, Math.round(this.copyPixels[offset] * 32 / 255));
              const g = Math.min(31, Math.round(this.copyPixels[offset + 1] * 32 / 255));
              const b = Math.min(31, Math.round(this.copyPixels[offset + 2] * 32 / 255));
              const mask = this.copyPixels[offset + 3] >= 128 ? 0x8000 : 0;
              buffer[(row + j) * w + column + i] = mask | (b << 10) | (g << 5) | r;
            }
          }
          column += columns;
        }
        row += rows;
      }
      gl.bindFramebuffer(gl.FRAMEBUFFER, framebuffer);

    }

    /**
     * Copies a rectangle of VRAM, from (sx, sy) to (dx, dy).
     * @param {number} sx
     * @param {number} sy
     * @param {number} dx
     * @param {number} dy
     * @param {number} w
     * @param {number} h
     */
    moveImage(sx, sy, dx, dy, w, h) {
      const img = machine.gpu.img;
      img.x = dx;
      img.y = dy;
      img.w = w;
      img.h = h;
      img.pixelCount = w * h;
      this.readRenderedImage(sx, sy, w, h, img.buffer);
      this.storeImage(img);
    }
    /** @param {VramImage} img - written to VRAM */
    storeImage(img) {
      this.seenRender = true;
      var o = 0;
      var data = img.buffer;
      var vram = this.vram;
      for (var j = 0; j < img.h; ++j) {
        const offsetY = ((img.y + j) % 512) * 1024;
        var x = img.x;
        for (var i = img.w; i > 0; --i) {
          vram[offsetY + ((x++) % 1024)] = data[o++];
        }
      }
      this.clutInfoCache.clear();

      this.storeImageInTexture(img);
    }
    // var tex = new Uint8Array(1024*512*2);
    /** @param {VramImage} img - a part of VRAM that does not wrap around its edges */
    storeImageInTexture(img) {
      const gl = this.gl;

      // flush current vertices as a clut could be changed at this point.
      this.flushVertexBuffer(true);

      // out-of-bound horizontally
      if ((img.x + img.w) > 1024) {
        let w1 = 1024 - img.x;
        let w2 = img.w - w1;
        let buf1 = new Uint16Array(w1 * img.h);
        let buf2 = new Uint16Array(w2 * img.h);
        let i1 = 0, i2 = 0;
        for (let y = 0; y < img.h; ++y) {
          const bo = y * img.w;
          for (let x = 0; x < w1; ++x) {
            buf1[i1++] = img.buffer[bo + x];
          }
          for (let x = 0; x < w2; ++x) {
            buf2[i2++] = img.buffer[bo + x + w1];
          }
        }
        this.storeImageInTexture({ x: img.x, y: img.y, w: w1, h: img.h, buffer: buf1, pixelCount: i1 });
        this.storeImageInTexture({ x: 0, y: img.y, w: w2, h: img.h, buffer: buf2, pixelCount: i2 });
        return;
      }

      // out-of-bound vertically
      if ((img.y + img.h) > 512) {
        let h1 = 512 - img.y;
        let h2 = img.h - h1;

        this.storeImageInTexture({ x: img.x, y: img.y, w: img.w, h: h1, buffer: new Uint16Array(img.buffer.buffer, img.buffer.byteOffset, h1 * img.w), pixelCount: h1 * img.w });
        this.storeImageInTexture({ x: img.x, y: 0, w: img.w, h: h2, buffer: new Uint16Array(img.buffer.buffer, img.buffer.byteOffset + h1 * img.w * 2, h2 * img.w), pixelCount: h2 * img.w });
        return;
      }
      // copy image to GPU
      const view = new Uint8Array(img.buffer.buffer, img.buffer.byteOffset, img.pixelCount << 1);
      gl.bindTexture(gl.TEXTURE_2D, this.tex8vram);
      gl.texSubImage2D(gl.TEXTURE_2D, 0, img.x << 1, img.y, img.w << 1, img.h, gl.ALPHA, gl.UNSIGNED_BYTE, view);

      // Upload conversion reads packed bytes, regardless of the current draw texture depth.
      this.setBlendMode(4);
      var x1 = img.x; var x2 = img.x + img.w;
      var y1 = img.y; var y2 = img.y + img.h;
      var buffer = this.vertexBuffer;
      buffer.addVertexUV(x1, y1, 0, 7, 0, 0, 0, 0);
      buffer.addVertexUV(x2, y1, 0, 7, 0, 0, 0, 0);
      buffer.addVertexUV(x1, y2, 0, 7, 0, 0, 0, 0);

      buffer.addVertexUV(x2, y1, 0, 7, 0, 0, 0, 0);
      buffer.addVertexUV(x1, y2, 0, 7, 0, 0, 0, 0);
      buffer.addVertexUV(x2, y2, 0, 7, 0, 0, 0, 0);
      this.flushVertexBuffer(false);
    }
    /**
     * @param {string} src - the shader's text
     * @param {number} type - gl.VERTEX_SHADER or gl.FRAGMENT_SHADER
     */
    makeShader(src, type) {
      var gl = this.gl;

      if ((src !== vertexShaderDisplay)
        && (src !== fragmentShader16bit)
        && (src !== fragmentShaderTexture)
        && (src !== fragmentShader24bit)
        && (src !== vertexShaderDraw)
        && (src !== fragmentShaderDraw)) { return; }

      var shader = gl.createShader(type);
      gl.shaderSource(shader, src);
      gl.compileShader(shader);
      if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
        alert("Error compiling shader: " + gl.getShaderInfoLog(shader));
        gl.deleteShader(shader);
      }
      return shader;
    }
    setupBuffers() {
      var gl = this.gl;

      this.programDraw.blendAlpha = gl.getUniformLocation(this.programDraw, "uBlendAlpha");

      this.programDraw.vertexPosition = gl.getAttribLocation(this.programDraw, "aVertexPosition");
      gl.enableVertexAttribArray(this.programDraw.vertexPosition);

      this.programDraw.vertexTexture = gl.getAttribLocation(this.programDraw, "aVertexTexture");
      gl.enableVertexAttribArray(this.programDraw.vertexTexture);

      this.programDraw.textureWindow = gl.getAttribLocation(this.programDraw, "aTextureWindow");
      gl.enableVertexAttribArray(this.programDraw.textureWindow);

      this.programDraw.texturePage = gl.getAttribLocation(this.programDraw, "aTexturePage");
      gl.enableVertexAttribArray(this.programDraw.texturePage);

      this.programDraw.vertexColor = gl.getAttribLocation(this.programDraw, "aVertexColor");
      gl.enableVertexAttribArray(this.programDraw.vertexColor);

      this.programDraw.aclut = gl.getAttribLocation(this.programDraw, "aTextureClut");
      gl.enableVertexAttribArray(this.programDraw.aclut);

      this.programDraw.vertexTexture = gl.getAttribLocation(this.programDraw, "aVertexTexture");
      gl.enableVertexAttribArray(this.programDraw.vertexTexture);


      this.programDisplay.vertexPosition = gl.getAttribLocation(this.programDraw, "aVertexPosition");
      gl.enableVertexAttribArray(this.programDisplay.vertexPosition);

      this.programDisplay.vertexTexture = gl.getAttribLocation(this.programDisplay, "aVertexTexture");
      gl.enableVertexAttribArray(this.programDisplay.vertexTexture);


      this.program24bit.vertexTexture = gl.getAttribLocation(this.program24bit, "aVertexTexture");
      gl.enableVertexAttribArray(this.program24bit.vertexTexture);

      this.program24bit.vertexPosition = gl.getAttribLocation(this.program24bit, "aVertexPosition");
      gl.enableVertexAttribArray(this.program24bit.vertexPosition);


      // 8/4-bit video ram
      this.programTexture.vertexPosition = gl.getAttribLocation(this.programDraw, "aVertexPosition");
      gl.enableVertexAttribArray(this.programTexture.vertexPosition);

      this.programTexture.vertexTexture = gl.getAttribLocation(this.programDisplay, "aVertexTexture");
      gl.enableVertexAttribArray(this.programTexture.vertexTexture);

      this.canvasBuffer = gl.createBuffer();

      gl.bindBuffer(gl.ARRAY_BUFFER, this.canvasBuffer);
      gl.bufferData(gl.ARRAY_BUFFER, this.vertexBuffer, gl.DYNAMIC_DRAW);
    }
    createBuffer() {
      var gl = this.gl;
      var buffer = gl.createFramebuffer();

      gl.bindFramebuffer(gl.FRAMEBUFFER, buffer);

      return buffer;
    }
    /** @param {number} [mode] - the filter, `gl.NEAREST` when left out */
    createTexture(mode) {
      var gl = this.gl;
      var texture = gl.createTexture();
      if (mode === undefined) { mode = gl.NEAREST; }

      gl.bindTexture(gl.TEXTURE_2D, texture);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.REPEAT);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.REPEAT);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, mode);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, mode);

      return texture;
    }
    setupProgramDraw() {
      var gl = this.gl;

      gl.viewport(0, 0, qwidth, qheight);
      gl.useProgram(this.programDraw);

      gl.bindFramebuffer(gl.FRAMEBUFFER, this.buf16draw);

      gl.vertexAttribPointer(this.programDraw.vertexColor, 4, gl.UNSIGNED_BYTE, false, 24, 0);
      gl.vertexAttribPointer(this.programDraw.vertexPosition, 2, gl.SHORT, false, 24, 4);
      gl.vertexAttribPointer(this.programDraw.vertexTexture, 2, gl.SHORT, false, 24, 8);
      gl.vertexAttribPointer(this.programDraw.aclut, 2, gl.SHORT, false, 24, 12);
      gl.vertexAttribPointer(this.programDraw.texturePage, 2, gl.SHORT, false, 24, 16);
      gl.vertexAttribPointer(this.programDraw.textureWindow, 4, gl.UNSIGNED_BYTE, false, 24, 20);

      gl.enable(gl.SCISSOR_TEST);
    }
    /**
     * Draws the vertices so far.
     * @param {boolean} clip - to the draw area, or to all of VRAM
     */
    flushVertexBuffer(clip) {
      const gl = this.gl;

      $stats.flushes++;

      if (this.vertexBuffer.index <= 0) {
        return;
      }

      if (this.vertexClip !== clip || !clip || this.drawAreaChange) {
        gl.enable(gl.SCISSOR_TEST);
        if (clip) {
          let dah = (this.drawAreaB - this.drawAreaT + 1) * qhf;
          let dat = this.drawAreaT * qhf;
          gl.scissor(this.drawAreaL * qwf, dat, (this.drawAreaR - this.drawAreaL + 1) * qwf, dah);
        }

        else {
          gl.scissor(0, 0, 1024 * qwf, 512 * qhf);
        }

        this.vertexClip = clip;
      }

      const drawBuffer = this.vertexBuffer.view();
      // const vertices = this.vertexBuffer.getNumberOfVertices();
      // gl.bufferSubData(gl.ARRAY_BUFFER, 0, drawBuffer);
      // gl.drawArrays(gl.TRIANGLES, 0, vertices);
      const vertices = this.vertexBuffer.getNumberOfVertices();

      gl.bufferData(gl.ARRAY_BUFFER, drawBuffer, gl.STREAM_DRAW);

      switch (this.renderMode >> 4) {
        case 0: case 1:
          gl.activeTexture(this.gl.TEXTURE1);
          gl.bindTexture(this.gl.TEXTURE_2D, this.tex8vram);

          gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, this.vramP2, 0);
          gl.drawArrays(gl.TRIANGLES, 0, vertices);

          gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, this.tex16draw, 0);
          gl.drawArrays(gl.TRIANGLES, 0, vertices);
          break;
        case 2: case 3:
          gl.activeTexture(this.gl.TEXTURE1);

          gl.bindTexture(this.gl.TEXTURE_2D, this.tex16draw);
          gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, this.vramP2, 0);
          gl.drawArrays(gl.TRIANGLES, 0, vertices);

          gl.bindTexture(this.gl.TEXTURE_2D, this.vramP2);
          gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, this.tex16draw, 0);
          gl.drawArrays(gl.TRIANGLES, 0, vertices);

          gl.bindTexture(this.gl.TEXTURE_2D, this.tex8vram);
          break;
      }

      this.vertexBuffer.reset();
    }
    setBlendMode(mode) {
      if (this.renderMode === mode) { return; }
      this.flushVertexBuffer(true);
      this.renderMode = mode;

      var gl = this.gl;

      switch (mode & 0xf) {
        case 0: gl.enable(gl.BLEND);
          gl.blendEquation(gl.FUNC_ADD);
          gl.blendFunc(gl.SRC_ALPHA, gl.SRC_ALPHA);
          gl.uniform1f(this.programDraw.blendAlpha, 0.50);
          break;
        case 1: gl.enable(gl.BLEND);
          gl.blendEquation(gl.FUNC_ADD);
          gl.blendFunc(gl.ONE, gl.ONE);
          gl.uniform1f(this.programDraw.blendAlpha, 1.00);
          break;
        case 2: gl.enable(gl.BLEND);
          gl.blendEquation(gl.FUNC_REVERSE_SUBTRACT);
          gl.blendFuncSeparate(gl.ONE, gl.ONE, gl.ZERO, gl.ONE_MINUS_SRC_ALPHA);
          gl.uniform1f(this.programDraw.blendAlpha, 1.00);
          break;
        case 3: gl.enable(gl.BLEND);
          gl.blendEquation(gl.FUNC_ADD);
          gl.blendFunc(gl.ONE_MINUS_SRC_ALPHA, gl.ONE);
          gl.uniform1f(this.programDraw.blendAlpha, 0.75);
          break;
        case 4: gl.disable(gl.BLEND);
          gl.uniform1f(this.programDraw.blendAlpha, 0.00);
          break;
      }
    }
    /**
     * The vertex buffer with room for the vertices, in the blend mode of the primitive.
     * @param {number} cnt - how many vertices
     * @param {number} pid - the packet's command word, 0 for an opaque one
     * @returns {Uint32Array}
     */
    getVertexBuffer(cnt, pid) {
      // 4-bit and 8-bit textures share the packed-VRAM path; 16-bit and
      // reserved texture depth share the direct-colour path. Keep either pair
      // in one batch because the shader already carries depth per vertex.
      var textureSource = machine.gpu.tp < 2 ? 0 : 2;
      var select = (((pid || 0) & 0x02000000) ? ((machine.gpu.status >> 5) & 3) : 4) | (textureSource << 4);

      if (!this.vertexBuffer.canHold(cnt)) {
        this.flushVertexBuffer(true);
      }
      this.setBlendMode(select);

      return this.vertexBuffer;
    }
    /**
     * @param {PacketWords} data
     * @param {number} c1 - which word of the packet the first colour is
     * @param {number} xy1 - which word its vertex is
     * @param {number} c2
     * @param {number} xy2
     */
    drawLine(data, c1, xy1, c2, xy2) {
      this.seenRender = true;

      var x1 = this.drawOffsetX + ((data[xy1] << 21) >> 21);
      var y1 = this.drawOffsetY + ((data[xy1] << 5) >> 21);
      var x2 = this.drawOffsetX + ((data[xy2] << 21) >> 21);
      var y2 = this.drawOffsetY + ((data[xy2] << 5) >> 21);

      if (this.outsideDrawArea(x1, y1, x2, y2, x1, y1)) { return; }
      if (this.largePrimitive(x1, y1, x2, y2, x1, y1)) { return; }

      //   let map;
      //   map = this.getGteCoord(x1, y1); if (map) { x1 = map.x+this.drawOffsetX; y1 = map.y+this.drawOffsetY; }
      //   map = this.getGteCoord(x2, y2); if (map) { x2 = map.x+this.drawOffsetX; y2 = map.y+this.drawOffsetY; }
      var w = Math.abs(x1 - x2);
      var h = Math.abs(y1 - y2);

      var buffer = this.getVertexBuffer(6, data[0]);

      if (x1 !== x2 || y1 !== y2) {
        if (w >= h) {
          buffer.addVertex(x1, y1 + 1, data[c1]);
          buffer.addVertex(x1, y1 + 0, data[c1]);
          buffer.addVertex(x2, y2 + 0, data[c2]);

          buffer.addVertex(x2, y2 + 0, data[c2]);
          buffer.addVertex(x2, y2 + 1, data[c2]);
          buffer.addVertex(x1, y1 + 1, data[c1]);

        }
        else {
          buffer.addVertex(x1 + 0, y1, data[c1]);
          buffer.addVertex(x1 + 1, y1, data[c1]);
          buffer.addVertex(x2 + 1, y2, data[c2]);

          buffer.addVertex(x2 + 1, y2, data[c2]);
          buffer.addVertex(x2 + 0, y2, data[c2]);
          buffer.addVertex(x1 + 0, y1, data[c1]);
        }
      }
      else {
        buffer.addVertex(x2 + 0, y2 + 0, data[c2]);
        buffer.addVertex(x2 + 1, y2 + 0, data[c2]);
        buffer.addVertex(x2 + 0, y2 + 1, data[c2]);

        buffer.addVertex(x2 + 0, y2 + 1, data[c2]);
        buffer.addVertex(x2 + 1, y2 + 0, data[c2]);
        buffer.addVertex(x2 + 1, y2 + 1, data[c2]);
      }
    }
    /**
     * Textured when tx is given.
     * @param {PacketWords} data
     * @param {number} c1 - which word of the packet the first colour is
     * @param {number} xy1 - which word its vertex is
     * @param {number} c2
     * @param {number} xy2
     * @param {number} c3
     * @param {number} xy3
     * @param {number} [tx] - the texture page
     * @param {number} [ty]
     * @param {number} [uv1] - which word the first texture coordinate is
     * @param {number} [uv2]
     * @param {number} [uv3]
     * @param {number} [cl] - the CLUT
     */
    drawTriangle(data, c1, xy1, c2, xy2, c3, xy3, tx, ty, uv1, uv2, uv3, cl) {
      this.seenRender = true;
      if ((data[0] & 0x82000000) === 0x80000000 >> 0) { return; } //WebGL2 improvement fix;

      if ((data[0] & 0x05000000) === 0x05000000) { data[c1] = (data[c1] & 0xff000000) | 0x00808080; } //- raw-texture
      if ((data[0] & 0x05000000) === 0x05000000) { data[c2] = (data[c2] & 0xff000000) | 0x00808080; } //- raw-texture
      if ((data[0] & 0x05000000) === 0x05000000) { data[c3] = (data[c3] & 0xff000000) | 0x00808080; } //- raw-texture

      var x1 = this.drawOffsetX + ((data[xy1] << 21) >> 21);
      var y1 = this.drawOffsetY + ((data[xy1] << 5) >> 21);
      var x2 = this.drawOffsetX + ((data[xy2] << 21) >> 21);
      var y2 = this.drawOffsetY + ((data[xy2] << 5) >> 21);
      var x3 = this.drawOffsetX + ((data[xy3] << 21) >> 21);
      var y3 = this.drawOffsetY + ((data[xy3] << 5) >> 21);

      // PGXP: add the 1/16-pixel fraction carried from the GTE (polygons only)
      const pgxpFrac = machine.gpu.pgxpFrac;
      if (pgxpFrac) {
        x1 += (pgxpFrac[xy1] & 15) / 16; y1 += ((pgxpFrac[xy1] >> 4) & 15) / 16;
        x2 += (pgxpFrac[xy2] & 15) / 16; y2 += ((pgxpFrac[xy2] >> 4) & 15) / 16;
        x3 += (pgxpFrac[xy3] & 15) / 16; y3 += ((pgxpFrac[xy3] >> 4) & 15) / 16;
      }

      if (this.outsideDrawArea(x1, y1, x2, y2, x3, y3)) { return; }
      if (this.largePrimitive(x1, y1, x2, y2, x3, y3)) { return; }

      var textured = (data[0] & 0x04000000) === 0x04000000;

      if (!textured) {
        var buffer = this.getVertexBuffer(3, data[0]);
        buffer.addVertex(x1, y1, data[c1] & 0xfefefe);
        buffer.addVertex(x2, y2, data[c2] & 0xfefefe);
        buffer.addVertex(x3, y3, data[c3] & 0xfefefe);
        return;
      }

      var u1 = ((data[uv1] >>> 0) & 255) + machine.gpu.quadU;
      var v1 = ((data[uv1] >>> 8) & 255) + machine.gpu.quadV;
      var u2 = ((data[uv2] >>> 0) & 255) + machine.gpu.quadU;
      var v2 = ((data[uv2] >>> 8) & 255) + machine.gpu.quadV;
      var u3 = ((data[uv3] >>> 0) & 255) + machine.gpu.quadU;
      var v3 = ((data[uv3] >>> 8) & 255) + machine.gpu.quadV;
      var cx = ((cl >>> 0) & 0x03f) * 16;
      var cy = ((cl >>> 6) & 0x1ff);

      var tm = Math.min(((machine.gpu.status >> 7) & 3), 2);

      var semi_transparent = (data[0] & 0x02000000) === 0x02000000;

      var info = 3;
      if (semi_transparent) {
        info = this.getClutInfo(cl, tm);
      }

      if (!semi_transparent || ((info & 2) === 2)) {
        var buffer = this.getVertexBuffer(3, data[0]);
        buffer.addVertexUV(x1, y1, data[c1] & 0xfefefe, tm | (semi_transparent ? 24 : 8), u1, v1, cx, cy);
        buffer.addVertexUV(x2, y2, data[c2] & 0xfefefe, tm | (semi_transparent ? 24 : 8), u2, v2, cx, cy);
        buffer.addVertexUV(x3, y3, data[c3] & 0xfefefe, tm | (semi_transparent ? 24 : 8), u3, v3, cx, cy);
      }

      if (semi_transparent && ((info & 1) === 1)) {
        // Opaque texels bypass blending, including direct-colour textures.
        var buffer = this.getVertexBuffer(3, 0);
        buffer.addVertexUV(x1, y1, data[c1] & 0xfefefe, tm | 16, u1, v1, cx, cy);
        buffer.addVertexUV(x2, y2, data[c2] & 0xfefefe, tm | 16, u2, v2, cx, cy);
        buffer.addVertexUV(x3, y3, data[c3] & 0xfefefe, tm | 16, u3, v3, cx, cy);
      }
    }
    /**
     * Textured when tx is given.
     * @param {PacketWords} data - command, xy and size
     * @param {number} [tx] - the texture page
     * @param {number} [ty]
     * @param {number} [cl] - the CLUT
     */
    drawRectangle(data, tx, ty, cl) {
      this.seenRender = true;

      if ((data[0] & 0x82000000) === 0x80000000 >> 0) { return; } //WebGL2 improvement fix;
      if ((data[0] & 0x05000000) === 0x05000000) { data[0] = (data[0] & 0xff000000) | 0x00808080; } //- raw-texture


      var x = this.drawOffsetX + ((data[1] << 21) >> 21);
      var y = this.drawOffsetY + ((data[1] << 5) >> 21);
      var c = (data[0] & 0xfefefe);
      var w = (data[2] << 16) >> 16;
      var h = (data[2] >> 16);
      if (!w || !h) { return; }

      var showT1 = !this.outsideDrawArea(x + 0, y + 0, x + w - 1, y + 0, x + 0, y + h - 1);
      var showT2 = !this.outsideDrawArea(x + 0, y + h - 1, x + w - 1, y + 0, x + w - 1, y + h - 1);
      if (!showT1 && !showT2) { return; }

      var textured = (data[0] & 0x04000000) === 0x04000000;

      if (!textured) {
        this.drawPlainRectangle(data[0], x, y, w, h);
        return;
      }

      var cx = ((cl >>> 0) & 0x03f) * 16;
      var cy = ((cl >>> 6) & 0x1ff);

      var tm = Math.min(((machine.gpu.status >> 7) & 3), 2);

      var tl = tx + 0;
      var tr = tx + w;
      if (machine.gpu.txflip) {
        tl = tx + 1;
        tr = tx + 1 - w;
      }

      var tt = ty + 0;
      var tb = ty + h;
      if (machine.gpu.tyflip) {
        tt = ty + 1;
        tb = ty + 1 - h;
      }

      var semi_transparent = (data[0] & 0x02000000) === 0x02000000;

      const info = semi_transparent ? this.getClutInfo(cl, tm) : 2;

      if ((info & 2) === 2) {
        const mode = tm | (semi_transparent ? 24 : 8);
        addQuadUV(this.getVertexBuffer(6, data[0]), x, y, w, h, c, mode, tl, tt, tr, tb, cx, cy);
      }
      if ((info & 1) === 1) {
        // Opaque texels bypass blending, including direct-colour textures.
        addQuadUV(this.getVertexBuffer(6, 0), x, y, w, h, c, tm | 16, tl, tt, tr, tb, cx, cy);
      }
    }
    /**
     * @param {number} command - the packet's command word, with its colour
     * @param {number} x
     * @param {number} y
     * @param {number} w
     * @param {number} h
     */
    drawPlainRectangle(command, x, y, w, h) {
      const c = command & 0xfefefe;
      const buffer = this.getVertexBuffer(6, command);
      buffer.addVertex(x + 0, y + 0, c);
      buffer.addVertex(x + w, y + 0, c);
      buffer.addVertex(x + 0, y + h, c);

      buffer.addVertex(x + w, y + 0, c);
      buffer.addVertex(x + 0, y + h, c);
      buffer.addVertex(x + w, y + h, c);

      if (!c && w > 1 && h > 1) {
        this.flushVertexBuffer(true);
        this.clearVRAM(x, y, w, h, c, true);
      }
    }
    /**
     * @param {number} x
     * @param {number} y
     * @param {number} w
     * @param {number} h
     * @param {number} color
     * @param {boolean} clip - to the draw area
     */
    clearVRAM(x, y, w, h, color, clip) {
      var gl = this.gl;

      // update clear buffer;
      if (clip && !(machine.gpu.status & (1 << 21))) {
        let l = x, r = l + w, t = y, b = y + h;
        l = (l <= machine.gpu.drawAreaX1) ? machine.gpu.drawAreaX1 : l;
        r = (r >= machine.gpu.drawAreaX2) ? machine.gpu.drawAreaX2 : r;
        t = (t <= machine.gpu.drawAreaY1) ? machine.gpu.drawAreaY1 : t;
        b = (b >= machine.gpu.drawAreaY2) ? machine.gpu.drawAreaY2 : b;

        x = l; w = r - l;
        y = t; h = b - t;
      }
      const size = (w * h) >>> 0;

      if ((clrState.color !== color) || (clrState.size < size)) {
        clrState.color = color;
        clrState.size = size;

        const r = (color >>> 3) & 0x1f;
        const g = (color >>> 11) & 0x1f;
        const b = (color >>> 19) & 0x1f;
        const c = (b << 10) | (g << 5) | r;
        clrState.c = c;

        clr.fill(c, 0, size);
      }

      for (let j = 0; j < h; ++j) {
        const offsetY = ((y + j) % 512) * 1024;
        for (let i = 0; i < w; ++i) {
          this.vram[offsetY + ((x + i) % 1024)] = clrState.c;
        }
      }
      this.clutInfoCache.clear();

      gl.bindTexture(gl.TEXTURE_2D, this.tex8vram);

      // copy image to GPU
      const view = new Uint8Array(clr.buffer, 0, size << 1);
      gl.texSubImage2D(gl.TEXTURE_2D, 0, x << 1, y, w << 1, h, gl.ALPHA, gl.UNSIGNED_BYTE, view); // pdx wacky races - clut cache?


      // if (gl.getError() !== gl.NO_ERROR) debugger;
      gl.bindTexture(gl.TEXTURE_2D, null);
    }
    /** @param {PacketWords} data - colour, xy and size */
    fillRectangle(data) {
      this.seenRender = true;

      var x = (data[1] << 16) >> 16;
      var y = (data[1] >> 16);
      var c = (data[0] & 0xf8f8f8);
      var w = (data[2] << 16) >>> 16;
      var h = (data[2] >> 16) >>> 0;
      x = (x & 0x3f0);
      y = (y & 0x1ff);
      w = ((w & 0x3ff) + 15) & ~15;
      h = (h & 0x1ff);
      if (!w || !h) { return; }

      this.flushVertexBuffer(true);
      this.clearVRAM(x, y, w, h, c, false);

      var buffer = this.getVertexBuffer(6, 0);
      buffer.addVertex(x + 0, y + 0, c);
      buffer.addVertex(x + w, y + 0, c);
      buffer.addVertex(x + 0, y + h, c);

      buffer.addVertex(x + 0, y + h, c);
      buffer.addVertex(x + w, y + 0, c);
      buffer.addVertex(x + w, y + h, c);
      this.flushVertexBuffer(false);
    }
    /**
     * The drawing offset.
     * @param {number} x
     * @param {number} y
     */
    setDrawAreaOF(x, y) {
      this.drawOffsetX = x;
      this.drawOffsetY = y;
    }
    /**
     * @param {number} x
     * @param {number} y
     */
    setDrawAreaTL(x, y) {
      this.flushVertexBuffer(true);
      this.drawAreaChange = true;
      this.drawAreaT = y;
      this.drawAreaL = x;
    }
    /**
     * @param {number} x
     * @param {number} y
     */
    setDrawAreaBR(x, y) {
      this.flushVertexBuffer(true);
      this.drawAreaChange = true;
      this.drawAreaB = y;
      this.drawAreaR = x;
    }
    onVBlankEnd() {
    }
    onVBlankBegin() {
      var gl = this.gl;

      this.flushVertexBuffer(true);

      // if (!this.seenRender) return;
      $stats.dump();

      gl.disable(gl.SCISSOR_TEST);
      // Display
      gl.useProgram(this.programDisplay);
      this.vertexBuffer.addVertexDisp(-32768, +32767, 0, 0);
      this.vertexBuffer.addVertexDisp(+32767, +32767, 1024, 0);
      this.vertexBuffer.addVertexDisp(-32768, -32768, 0, 512);

      this.vertexBuffer.addVertexDisp(+32767, +32767, 1024, 0);
      this.vertexBuffer.addVertexDisp(-32768, -32768, 0, 512);
      this.vertexBuffer.addVertexDisp(+32767, -32768, 1024, 512);

      gl.disable(gl.BLEND);
      this.renderMode = 5;
      // restore to canvas frame buffer;
      gl.bindFramebuffer(gl.FRAMEBUFFER, null);
      gl.activeTexture(gl.TEXTURE0);

      gl.vertexAttribPointer(this.programDisplay.vertexPosition, 2, gl.SHORT, true, 8, 4);
      gl.vertexAttribPointer(this.programDisplay.vertexTexture, 2, gl.SHORT, false, 8, 8);

      var drawBuffer = this.vertexBuffer.subarray(0, this.vertexBuffer.index / 4);

      if (this.displaymode === 0) {
        gl.viewport(0, 0, this.canvas.width = 2048, this.canvas.height = 1024);
        display8bit(this, drawBuffer);
      }
      if (this.displaymode === 1) {
        gl.viewport(0, 0, this.canvas.width = 4096, this.canvas.height = 2048);
        display16bit(this, drawBuffer);
      }
      if (this.displaymode === 3) {
        gl.viewport(0, 0, this.canvas.width = 4096, this.canvas.height = 2048);
        display16bit(this, drawBuffer);
      }
      if (this.displaymode === 2) {
        var area = machine.gpu.getDisplayArea();
        this.vertexBuffer.reset();

        var al = area.x;
        var ar = area.x + area.w;
        var at = area.y;
        var ab = area.y + area.h;

        this.vertexBuffer.addVertexDisp(-32768, +32767, al, at);
        this.vertexBuffer.addVertexDisp(+32767, +32767, ar, at);
        this.vertexBuffer.addVertexDisp(-32768, -32768, al, ab);

        this.vertexBuffer.addVertexDisp(+32767, +32767, ar, at);
        this.vertexBuffer.addVertexDisp(-32768, -32768, al, ab);
        this.vertexBuffer.addVertexDisp(+32767, -32768, ar, ab);

        var drawBuffer = this.vertexBuffer.subarray(0, this.vertexBuffer.index / 4);

        if (machine.gpu.status & (1 << 23)) {
          gl.viewport(0, 0, this.canvas.width = area.w, this.canvas.height = area.h);
          gl.clearColor(0.0, 0.0, 0.0, 1.0);
          gl.clear(gl.COLOR_BUFFER_BIT);
        }

        else if (machine.gpu.status & (1 << 21)) {
          gl.viewport(0, 0, this.canvas.width = area.w, this.canvas.height = area.h);
          display24bit(this, drawBuffer, al, at);
        }
        else {
          gl.viewport(0, 0, this.canvas.width = area.w * qwf, this.canvas.height = area.h * qhf);
          display16bit(this, drawBuffer, al, at);
        }
      }

      this.vertexBuffer.reset();
      // Draw
      this.setupProgramDraw();
      if (this.seenRender) {
        ++this.fpsRenderCounter;
      }
      ++this.fpsCounter;
      this.seenRender = false;
    }
    setMode(mode) {
      switch (mode) {
        default:
        case 'disp': this.displaymode = 2;
          break;
        case 'draw': this.displaymode = 1;
          break;
        case 'clut4': // todo: implement
        case 'clut8': this.displaymode = 0;
          break;
        case 'page2': this.displaymode = 3;
          break;
      }
    }
  }





















  let clr = new Uint16Array(1024 * 512);
  const clrState = {
    color: 0,
    c: 0,
    size: 1024 * 512
  };
  clr.fill(0);









  /**
   * @param {WebGLRenderer} self - the renderer
   * @param {Uint32Array} drawBuffer - the display quad's vertices
   */
  function display8bit(self, drawBuffer) {
    var gl = self.gl;

    gl.useProgram(self.programTexture);

    gl.vertexAttribPointer(self.programTexture.vertexPosition, 2, gl.SHORT, true, 8, 0);
    gl.vertexAttribPointer(self.programTexture.vertexTexture, 2, gl.SHORT, false, 8, 4);

    gl.bindTexture(gl.TEXTURE_2D, self.tex8vram);
    gl.bufferSubData(gl.ARRAY_BUFFER, 0, drawBuffer);
    gl.drawArrays(gl.TRIANGLES, 0, 6);
  }

  /**
   * @param {WebGLRenderer} self - the renderer
   * @param {Uint32Array} drawBuffer - the display quad's vertices
   * @param {number} [al] - left of the display area in VRAM
   * @param {number} [at] - top of the display area in VRAM
   */
  function display16bit(self, drawBuffer, al, at) {
    var gl = self.gl;
    var lace = ((machine.gpu.status >> 22) & 1) ? 2.0 : 1.0;

    gl.useProgram(self.programDisplay);
    gl.uniform3f(self.programDisplay.ts, al, at, lace);

    gl.vertexAttribPointer(self.programDisplay.vertexPosition, 2, gl.SHORT, true, 8, 0);
    gl.vertexAttribPointer(self.programDisplay.vertexTexture, 2, gl.SHORT, false, 8, 4);

    const texture = self.displaymode === 3 ? self.vramP2 : self.tex16draw;
    gl.bindTexture(gl.TEXTURE_2D, texture);
    gl.bufferSubData(gl.ARRAY_BUFFER, 0, drawBuffer);
    gl.drawArrays(gl.TRIANGLES, 0, 6);
  }

  // todo: display from draw area. more complex but handles blackbars correct.
  /**
   * @param {WebGLRenderer} self - the renderer
   * @param {Uint32Array} drawBuffer - the display quad's vertices
   * @param {number} al - left of the display area in VRAM
   * @param {number} at - top of the display area in VRAM
   */
  function display24bit(self, drawBuffer, al, at) {
    var gl = self.gl;
    var lace = ((machine.gpu.status >> 22) & 1) ? 2.0 : 1.0;

    gl.useProgram(self.program24bit);
    gl.uniform3f(self.program24bit.ts, al, at, lace);

    gl.vertexAttribPointer(self.program24bit.vertexPosition, 2, gl.SHORT, true, 8, 0);
    gl.vertexAttribPointer(self.program24bit.vertexTexture, 2, gl.SHORT, false, 8, 4);

    gl.bindTexture(gl.TEXTURE_2D, self.tex16draw);
    gl.bufferSubData(gl.ARRAY_BUFFER, 0, drawBuffer);
    gl.drawArrays(gl.TRIANGLES, 0, 6);
  }

  const renderer = new WebGLRenderer(document.getElementById('display'));
  renderer.variant = 'webgl';

  return { renderer, nextPrimitive };
})

mdlr('enge:psx:webgl', ({ include }) => {

  const { machine } = include('enge:psx:state');
  const shared = { 'enge:psx:state': { machine } };
  const { settings } = include('enge:settings');
  machine.settings = settings;

  const { renderer, nextPrimitive } = include('enge:webgl', shared);
  machine.renderer = renderer;
  machine.nextPrimitive = nextPrimitive;

  const { init } = include('enge:psx', shared);
  return { init };

})

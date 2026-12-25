mdlr('enge:psx:gamepad', ({ include }) => {

  include('[decl]enge:psx:state');
  const { machine } = include('enge:psx:state');
  const { joy } = machine;

  /** @typedef {{ lo: number, hi: number }} ButtonBytes - the pad's two button bytes, a bit cleared for each button pressed */

  /** @typedef {'lo'|'hi'} ButtonByte - which of the two button bytes */

  /** @typedef {{ bits: number, property: ButtonByte }} KeyMapping - the button bits a key presses */

  /** @type {string|null} */
  let controller = null;
  /** @type {(Gamepad|null)[]} the pad of each port */
  const joypads = [null, null];
  /** @type {Map<number, KeyMapping>} */
  const keyboard = new Map();
  /** @type {ButtonBytes} */
  const virtual = { lo: 0xff, hi: 0xff };
  /** @type {ButtonBytes} */
  const keyboardState = { lo: 0xff, hi: 0xff };
  const analogKeys = new Set();
  const debugPad = machine.params.get('debug-pad') === '1';
  const debugInput = (...args) => {
    if (debugPad) { console.log('[PAD]', ...args); }
  };

  const setController = (type) => {
    if (controller === type) { return; }
    controller = type;

    const elem = document.getElementById('gamepad');
    if (elem) {
      elem.classList.remove(...elem.classList);
      elem.classList.add('connected');
      elem.classList.add(type);
    }
  }

  // The browser's buttons, in turns of two: a button's index, and the bit it clears in the pad's byte.
  const LO_BUTTONS = [
    14, 0x80, // left
    15, 0x20, // right
    12, 0x10, // up
    13, 0x40, // down
    8, 0x01,  // select
    9, 0x08,  // start
    10, 0x02, // L3
    11, 0x04, // R3
  ];
  const HI_BUTTONS = [
    3, 0x10, // triangle
    1, 0x20, // circle
    0, 0x40, // cross
    2, 0x80, // square
    4, 0x04, // l1
    6, 0x01, // l2
    5, 0x08, // r1
    7, 0x02, // r2
  ];

  /**
   * @param {Gamepad|null} pad - the browser's, if one is connected
   * @param {number[]} map - LO_BUTTONS or HI_BUTTONS
   * @returns {number} the bits of the buttons that are pressed
   */
  const pressedBits = (pad, map) => {
    let bits = 0;
    if (!pad) { return bits; }
    for (let i = 0; i < map.length; i += 2) {
      if (pad.buttons?.[map[i]]?.pressed) { bits |= map[i + 1]; }
    }
    return bits;
  };

  /**
   * @param {Gamepad|null} pad - the browser's, if one is connected
   * @param {number} index
   * @returns {number} -1 to 1, 0 without that axis
   */
  const axisOf = (pad, index) => pad?.axes?.[index] || 0;

  /**
   * @param {number} x - of the left stick
   * @param {number} y
   * @returns {number} the bits of the direction buttons a digital pad has for it
   */
  const directionBits = (x, y) => {
    let bits = 0;
    if (x <= -0.4) { bits |= 0x80; } // left
    if (x >= 0.4) { bits |= 0x20; } // right
    if (y <= -0.4) { bits |= 0x10; } // up
    if (y >= 0.4) { bits |= 0x40; } // down
    return bits;
  };

  /**
   * @param {number} value - of an axis
   * @returns {number} as the pad gives it: 0 to 255, 128 in the middle
   */
  const stickByte = (value) => {
    const within = Number.isFinite(value) ? Math.max(-1, Math.min(1, value)) : 0;
    return Math.min(255, Math.round(128 + within * 128));
  };

  /**
   * @param {number} pressed - the bits of the buttons that are
   * @param {number} more - the bit of the button that adds
   * @param {number} less - the bit of the one that takes away
   * @returns {number} -1, 0 or 1
   */
  const betweenButtons = (pressed, more, less) => Number((pressed & more) !== 0) - Number((pressed & less) !== 0);

  /**
   * @param {string} more - the code of the key that adds
   * @param {string} less - the code of the one that takes away
   * @returns {number} -1, 0 or 1
   */
  const betweenKeys = (more, less) => Number(analogKeys.has(more)) - Number(analogKeys.has(less));

  /**
   * @param {Gamepad|null} pad - the browser's, if one is connected
   * @param {SerialDevice} device - the port's
   */
  const updateDevice = (pad, device) => {
    if (!device) { return; }

    const x = axisOf(pad, 0), y = axisOf(pad, 1);
    const lo = virtual.lo & keyboardState.lo;
    device.lo = lo & ~pressedBits(pad, LO_BUTTONS) & ~(device.analogMode ? 0 : directionBits(x, y));
    device.hi = virtual.hi & keyboardState.hi & ~pressedBits(pad, HI_BUTTONS);

    device.lx = stickByte(betweenButtons(~lo, 0x20, 0x80) || x);
    device.ly = stickByte(betweenButtons(~lo, 0x40, 0x10) || y);
    device.rx = stickByte(betweenKeys('KeyL', 'KeyJ') || axisOf(pad, 2));
    device.ry = stickByte(betweenKeys('KeyK', 'KeyI') || axisOf(pad, 3));
  };

  /** @param {SerialDevice} device - the port's */
  const releaseDevice = (device) => {
    if (device) {
      device.lo = 0xff;
      device.hi = 0xff;
      device.lx = device.ly = device.rx = device.ry = 0x80;
    }
  };

  /**
   * @param {string} property - the byte the button is in: 'lo' or 'hi'
   * @param {number} bit - the button's
   * @param {boolean} pressed
   */
  const setVirtualButton = (property, bit, pressed) => {
    if (pressed) { virtual[property] &= ~bit; }
    else { virtual[property] |= bit; }
  };

  const virtualPointers = new Map();
  const virtualButtons = new Map();
  /** @param {PointerEvent} event */
  const releaseVirtualPointer = event => {
    const pointerId = event.pointerId;
    if (pointerId == null) { return; }
    const key = virtualPointers.get(pointerId);
    if (!key) { return; }
    virtualPointers.delete(pointerId);
    const stillPressed = [...virtualPointers.values()].includes(key);
    if (!stillPressed) {
      const [property, bit] = key.split(':');
      setVirtualButton(property, Number(bit), false);
      virtualButtons.get(key)?.classList.remove('is-pressed');
    }
  };

  document.querySelectorAll('[data-virtual-property]').forEach(button => {
    if (!(button instanceof HTMLElement)) { return; }
    const property = button.dataset.virtualProperty;
    const bit = Number(button.dataset.virtualBit);
    const key = `${property}:${bit}`;
    virtualButtons.set(key, button);
    const release = event => {
      event.preventDefault();
      event.stopPropagation();
      releaseVirtualPointer(event);
    };
    button.addEventListener('pointerdown', event => {
      event.preventDefault();
      event.stopPropagation();
      releaseVirtualPointer(event);
      virtualPointers.set(event.pointerId, key);
      setVirtualButton(property, bit, true);
      button.classList.add('is-pressed');
    });
    button.addEventListener('pointerup', release);
    button.addEventListener('pointercancel', release);
    button.addEventListener('pointerleave', event => {
      if (event.pointerType === 'mouse') { release(event); }
    });
    button.addEventListener('contextmenu', event => {
      event.preventDefault();
      event.stopPropagation();
    });
  });
  window.addEventListener('pointerup', releaseVirtualPointer);
  window.addEventListener('pointercancel', releaseVirtualPointer);
  window.addEventListener('blur', () => {
    virtualPointers.clear();
    for (const button of document.querySelectorAll('[data-virtual-property]')) {
      setVirtualButton(button.dataset.virtualProperty, Number(button.dataset.virtualBit), false);
      button.classList.remove('is-pressed');
    }
  });

  const stick = document.querySelector('[data-virtual-stick]');
  const knob = stick?.querySelector('.touch-stick-knob');
  const stickKnob = knob instanceof HTMLElement ? knob : null;
  /** @type {number|null} */
  let stickPointerId = null;
  const stickBits = { up: 16, down: 64, left: 128, right: 32 };

  const clearVirtualStick = () => {
    if (stickKnob) { stickKnob.style.transform = 'translate(0, 0)'; }
    for (const bit of Object.values(stickBits)) { setVirtualButton('lo', bit, false); }
  };

  /** @param {PointerEvent} event */
  const updateVirtualStick = event => {
    if (!stick || !stickKnob) { return; }
    const bounds = stick.getBoundingClientRect();
    const centerX = bounds.left + bounds.width / 2;
    const centerY = bounds.top + bounds.height / 2;
    const radius = Math.min(bounds.width, bounds.height) * 0.36;
    let x = event.clientX - centerX;
    let y = event.clientY - centerY;
    const distance = Math.hypot(x, y);
    if (distance > radius) {
      x = x / distance * radius;
      y = y / distance * radius;
    }
    stickKnob.style.transform = `translate(${x}px, ${y}px)`;

    for (const bit of Object.values(stickBits)) { setVirtualButton('lo', bit, false); }
    if (distance < radius * 0.25) { return; }
    if (Math.abs(x) >= Math.abs(y)) {
      setVirtualButton('lo', x < 0 ? stickBits.left : stickBits.right, true);
    }
    else {
      setVirtualButton('lo', y < 0 ? stickBits.up : stickBits.down, true);
    }
  };

  /** @param {{ pointerId?: number }} event - a pointer or touch event, or none */
  const releaseVirtualStick = event => {
    if (stickPointerId !== null && event.pointerId != null && event.pointerId !== stickPointerId) { return; }
    stickPointerId = null;
    clearVirtualStick();
  };

  stick?.addEventListener('pointerdown', event => {
    event.preventDefault();
    event.stopPropagation();
    stickPointerId = event.pointerId;
    stick.setPointerCapture?.(event.pointerId);
    updateVirtualStick(event);
  });
  stick?.addEventListener('pointermove', event => {
    if (event.pointerId === stickPointerId) { updateVirtualStick(event); }
  });
  stick?.addEventListener('pointerup', releaseVirtualStick);
  stick?.addEventListener('pointercancel', releaseVirtualStick);
  stick?.addEventListener('lostpointercapture', releaseVirtualStick);
  window.addEventListener('pointerup', releaseVirtualStick);
  window.addEventListener('pointercancel', releaseVirtualStick);
  window.addEventListener('touchend', releaseVirtualStick, {passive: false});
  window.addEventListener('touchcancel', releaseVirtualStick, {passive: false});
  window.addEventListener('blur', () => {
    releaseVirtualStick({});
    analogKeys.clear();
    keyboardState.lo = keyboardState.hi = 0xff;
    releaseDevice(joy.devices[0]);
  });

  const enge_gamepad_update = () => {
    if (!navigator.getGamepads) { return; }

    const pads = navigator.getGamepads();
    for (let index = 0; index < joypads.length; ++index) {
      if (!joypads[index] && pads[index]) { joypads[index] = pads[index]; }
    }
    const usedPadIndices = new Set();
    for (let index = 0; index < joypads.length; ++index) {
      const pad = joypads[index] && pads[joypads[index].index];
      if (pad && usedPadIndices.has(pad.index)) {
        joypads[index] = null;
        releaseDevice(joy.devices[index]);
        continue;
      }
      if (pad) {
        usedPadIndices.add(pad.index);
        updateDevice(pad, joy.devices[index]);
        setController('gamepad');
      }
      else if (index === 0) {
        // Keep virtual and keyboard releases flowing to controller 1.
        updateDevice(null, joy.devices[index]);
      }
      else if (index === 1) {
        releaseDevice(joy.devices[index]);
      }
    }
  }

  // Thanks zaykho(https://github.com/zaykho) for helping to add this feature.
  // refactored the code to be slightly simpler and more inline with the rest


  // default keyboard mapping
  keyboard.set(69, { bits: 0x10, property: 'hi' }); /*  [^]  */
  keyboard.set(68, { bits: 0x20, property: 'hi' }); /*  [O]  */
  keyboard.set(88, { bits: 0x40, property: 'hi' }); /*  [X]  */
  keyboard.set(83, { bits: 0x80, property: 'hi' }); /*  [#]  */

  keyboard.set(81, { bits: 0x01, property: 'hi' }); /*  [L2]  */
  keyboard.set(84, { bits: 0x02, property: 'hi' }); /*  [R2]  */
  keyboard.set(87, { bits: 0x04, property: 'hi' }); /*  [L1]  */
  keyboard.set(82, { bits: 0x08, property: 'hi' }); /*  [R1]  */

  keyboard.set(38, { bits: 0x10, property: 'lo' }); /*  [u]  */
  keyboard.set(39, { bits: 0x20, property: 'lo' }); /*  [r]  */
  keyboard.set(40, { bits: 0x40, property: 'lo' }); /*  [d]  */
  keyboard.set(37, { bits: 0x80, property: 'lo' }); /*  [l]  */

  keyboard.set(32, { bits: 0x01, property: 'lo' }); /* [sel] */
  keyboard.set(13, { bits: 0x08, property: 'lo' }); /*[start]*/

  const keyboardCodes = new Map([
    ['KeyE', 69], ['KeyD', 68], ['KeyX', 88], ['KeyS', 83],
    ['KeyQ', 81], ['KeyT', 84], ['KeyW', 87], ['KeyR', 82],
    ['ArrowUp', 38], ['ArrowRight', 39], ['ArrowDown', 40], ['ArrowLeft', 37],
    ['Space', 32], ['Enter', 13]
  ]);

  /**
   * @param {KeyboardEvent} event
   * @returns {KeyMapping|undefined}
   */
  const getKeyboardMapping = event =>
    keyboard.get(event.keyCode) || keyboard.get(keyboardCodes.get(event.code));

  // Keys pressed in a menu operate the menu, not the game.
  /** @param {KeyboardEvent} e */
  const isInMenu = (e) => !!e.target.closest?.('[data-menu]');

  window.addEventListener("keydown", (e) => {
    if (isInMenu(e)) { return; }
    if (['KeyI', 'KeyJ', 'KeyK', 'KeyL'].includes(e.code)) {
      e.preventDefault();
      analogKeys.add(e.code);
    }
    const mapping = getKeyboardMapping(e);
    const device = joy.devices[0];

    if (mapping !== undefined) {
      e.preventDefault();
      keyboardState[mapping.property] &= ~mapping.bits;
      device[mapping.property] &= ~mapping.bits;
      debugInput('keydown', { key: e.key, code: e.code, property: mapping.property, bits: `0x${mapping.bits.toString(16)}`, lo: device.lo, hi: device.hi });
      setController('keyboard');
    }
  }, false);

  window.addEventListener("keyup", (e) => {
    analogKeys.delete(e.code);
    const mapping = getKeyboardMapping(e);
    const device = joy.devices[0];

    if (mapping !== undefined) {
      if (!isInMenu(e)) { e.preventDefault(); }
      keyboardState[mapping.property] |= mapping.bits;
      device[mapping.property] |= mapping.bits;
      debugInput('keyup', { key: e.key, code: e.code, property: mapping.property, bits: `0x${mapping.bits.toString(16)}`, lo: device.lo, hi: device.hi });
    }
  }, false);

  window.addEventListener("gamepadconnected", (e) => {
    const index = e.gamepad.index < joypads.length
      ? e.gamepad.index
      : joypads.findIndex(pad => !pad);
    if (index >= 0) { joypads[index] = e.gamepad; }
    document.getElementById('gamepad')?.classList.add('connected')
  });

  window.addEventListener("gamepaddisconnected", (e) => {
    const index = joypads.findIndex(pad => pad?.index === e.gamepad.index);
    if (index >= 0) {
      joypads[index] = null;
      releaseDevice(joy.devices[index]);
    }
    if (!joypads.some(Boolean)) {
      document.getElementById('gamepad')?.classList.remove('connected');
    }
  });

  return {
    handleGamePads: enge_gamepad_update
  }
})

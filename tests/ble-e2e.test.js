const assert = require('assert');
const path = require('path');

const protocol = require('../miniprogram/utils/protocol');
const image = require('../miniprogram/utils/image');
const canvasUtil = require('../miniprogram/utils/canvas');

const appPath = require.resolve('../miniprogram/app.js');
const connectPagePath = require.resolve('../miniprogram/pages/connect/connect.js');
const printerPagePath = require.resolve('../miniprogram/pages/printer/printer.js');
const editorPagePath = require.resolve('../miniprogram/pages/editor/editor.js');

function encodeAdLocalName(name) {
  const chars = Array.from(name).map((c) => c.charCodeAt(0));
  return new Uint8Array([chars.length + 1, 0x09, ...chars]).buffer;
}

class VirtualMiniPrinter {
  constructor(options = {}) {
    this.chipType = options.chipType || 'ESP32';
    this.deviceId = options.deviceId || `virtual-${this.chipType.toLowerCase()}-001`;
    this.name = options.name != null ? options.name : protocol.DEVICE_NAME;
    this.localName = options.localName || '';
    this.advertisData = options.advertisData || null;
    this.rssi = options.rssi != null ? options.rssi : -54;
    this.mtuSupported = options.mtuSupported !== false;
    this.mtuValue = options.mtuValue || 185;
    this.statusBytes = options.statusBytes || [86, 31, 0, 0];
    this.connected = false;
    this.receivedChunks = [];
    this.receivedFrames = [];
    this.pendingRowBuffer = [];
    this.busyFailuresRemaining = options.busyFailuresRemaining || 0;
    this.disconnectAfterWrites = options.disconnectAfterWrites || 0;
    this.writeCount = 0;
    this.onWriteHook = options.onWriteHook || null;
  }

  get profile() {
    return protocol.getChipProfile(this.chipType);
  }

  advertisePayload() {
    return {
      deviceId: this.deviceId,
      name: this.name,
      localName: this.localName,
      advertisData: this.advertisData,
      RSSI: this.rssi,
    };
  }

  receiveChunk(bytes, meta) {
    this.writeCount += 1;
    const chunk = Array.from(bytes);
    this.receivedChunks.push({ bytes: chunk, writeType: meta.writeType, at: this.writeCount });
    this.pendingRowBuffer.push(...chunk);

    // Reassemble either 5-byte commands (A5/A6 headers) or 48-byte thermal raster rows
    while (this.pendingRowBuffer.length >= 5) {
      const isCmdHeader =
        (this.pendingRowBuffer[0] === 0xa5 &&
          this.pendingRowBuffer[1] === 0xa5 &&
          this.pendingRowBuffer[2] === 0xa5 &&
          this.pendingRowBuffer[3] === 0xa5) ||
        (this.pendingRowBuffer[0] === 0xa6 &&
          this.pendingRowBuffer[1] === 0xa6 &&
          this.pendingRowBuffer[2] === 0xa6 &&
          this.pendingRowBuffer[3] === 0xa6);
      if (isCmdHeader) {
        this.receivedFrames.push(this.pendingRowBuffer.splice(0, 5));
        continue;
      }
      if (this.pendingRowBuffer.length >= 48) {
        this.receivedFrames.push(this.pendingRowBuffer.splice(0, 48));
        continue;
      }
      break;
    }
  }
}

function createMockWeChatRuntime(options = {}) {
  const storage = new Map();
  if (options.initialChipType) {
    storage.set('selectedDeviceTypeKey', options.initialChipType);
  }

  const state = {
    adapterAvailable: options.adapterAvailable !== false,
    adapterOpenError: options.adapterOpenError || null,
    peripherals: options.peripherals || [],
    toasts: [],
    loadings: [],
    navigations: [],
    delays: [],
    discoveryRunning: false,
    deviceFoundListeners: [],
    connectionListeners: [],
    notifyListeners: [],
    adapterListeners: [],
    activeModal: null,
    activeActionSheet: null,
    currentPages: [],
    canvasPixels: options.canvasPixels || null,
    canvasHeight: options.canvasHeight || 8,
  };

  class MockImageData {
    constructor(w, h, data) {
      this.width = w;
      this.height = h;
      this.data = data || new Uint8ClampedArray(w * h * 4);
    }
  }

  function createFakeCanvas() {
    let width = 384;
    let height = state.canvasHeight;
    let currentData = new Uint8ClampedArray(width * height * 4);
    if (state.canvasPixels) {
      currentData.set(state.canvasPixels);
    } else {
      for (let i = 0; i < width * height; i += 1) {
        const v = (i * 19) & 0xff;
        currentData[i * 4] = v;
        currentData[i * 4 + 1] = v;
        currentData[i * 4 + 2] = v;
        currentData[i * 4 + 3] = 255;
      }
    }

    return {
      get width() { return width; },
      set width(v) {
        width = v;
        currentData = new Uint8ClampedArray(width * height * 4);
      },
      get height() { return height; },
      set height(v) {
        height = v;
        currentData = new Uint8ClampedArray(width * height * 4);
      },
      createImage() {
        const img = {};
        Object.defineProperty(img, 'src', {
          set(val) {
            img._src = val;
            setImmediate(() => img.onload && img.onload());
          },
          get() { return img._src; },
        });
        return img;
      },
      createImageData(w, h) {
        return new MockImageData(w, h);
      },
      getContext() {
        return {
          fillStyle: '#ffffff',
          strokeStyle: '#111111',
          lineCap: 'round',
          lineJoin: 'round',
          lineWidth: 5,
          globalAlpha: 1,
          font: '20px sans-serif',
          textAlign: 'center',
          textBaseline: 'middle',
          save() {},
          restore() {},
          translate() {},
          rotate() {},
          beginPath() {},
          moveTo() {},
          lineTo() {},
          quadraticCurveTo() {},
          arc() {},
          clip() {},
          stroke() {},
          fill() {},
          fillText() {},
          measureText(str) { return { width: String(str || '').length * 10 }; },
          clearRect() {},
          fillRect() {
            if (state.canvasPixels && state.canvasPixels.length === currentData.length) {
              currentData.set(state.canvasPixels);
            }
          },
          drawImage() {
            if (state.canvasPixels && state.canvasPixels.length === currentData.length) {
              currentData.set(state.canvasPixels);
            }
          },
          createImageData(w, h) {
            return new MockImageData(w, h);
          },
          getImageData(x, y, w, h) {
            const targetW = w || width;
            const targetH = h || height;
            return new MockImageData(targetW, targetH, new Uint8ClampedArray(currentData));
          },
          putImageData(imgData) {
            if (!(imgData instanceof MockImageData)) {
              throw new TypeError("Failed to execute 'putImageData' on 'CanvasRenderingContext2D': parameter 1 is not of type 'ImageData'.");
            }
            currentData = new Uint8ClampedArray(imgData.data);
          },
        };
      },
    };
  }

  const wx = {
    getStorageSync(key) {
      return storage.get(key) || '';
    },
    setStorageSync(key, value) {
      storage.set(key, value);
    },
    getSystemInfoSync() {
      return { windowWidth: 375, windowHeight: 812, pixelRatio: 2 };
    },
    showToast(opts) {
      state.toasts.push(opts);
      if (opts && opts.success) opts.success({});
    },
    showLoading(opts) {
      state.loadings.push({ type: 'show', title: opts && opts.title });
      if (opts && opts.success) opts.success({});
    },
    hideLoading() {
      state.loadings.push({ type: 'hide' });
    },
    showModal(opts) {
      state.activeModal = opts;
      if (typeof options.onModal === 'function') {
        options.onModal(opts);
      }
    },
    showActionSheet(opts) {
      state.activeActionSheet = opts;
      if (typeof options.onActionSheet === 'function') {
        options.onActionSheet(opts);
      }
    },
    redirectTo(opts) {
      state.navigations.push({ type: 'redirectTo', url: opts.url });
      if (opts.success) opts.success({});
    },
    navigateTo(opts) {
      state.navigations.push({ type: 'navigateTo', url: opts.url });
      if (opts.success) opts.success({});
    },
    navigateBack(opts) {
      state.navigations.push({ type: 'navigateBack', delta: (opts && opts.delta) || 1 });
      if (opts && opts.success) opts.success({});
    },
    chooseMedia(opts) {
      if (opts.success) {
        opts.success({ tempFiles: [{ tempFilePath: 'wxfile://photo-1.png' }] });
      }
    },
    getImageInfo(opts) {
      opts.success({ width: 384, height: state.canvasHeight, path: opts.src });
    },
    canvasToTempFilePath(opts) {
      opts.success({ tempFilePath: `wxfile://canvas-${Date.now()}.png` });
    },
    compressImage(opts) {
      opts.success({ tempFilePath: opts.src });
    },
    createSelectorQuery() {
      const node = createFakeCanvas();
      let mode = 'fields';
      const query = {
        in() { return query; },
        select() { return query; },
        fields() { mode = 'fields'; return query; },
        boundingClientRect() { mode = 'rect'; return query; },
        exec(cb) {
          if (mode === 'rect') {
            cb([{ left: 0, top: 0, width: 351, height: 495 }]);
          } else {
            cb([{ node, width: 384, height: state.canvasHeight }]);
          }
        },
      };
      return query;
    },
    openBluetoothAdapter(opts) {
      if (state.adapterOpenError) {
        opts.fail(state.adapterOpenError);
        return;
      }
      if (!state.adapterAvailable) {
        opts.fail({ errCode: 10001, errMsg: 'openBluetoothAdapter:fail not available' });
        return;
      }
      opts.success({ errMsg: 'openBluetoothAdapter:ok' });
    },
    onBluetoothAdapterStateChange(cb) {
      state.adapterListeners.push(cb);
    },
    onBluetoothDeviceFound(cb) {
      state.deviceFoundListeners.push(cb);
    },
    onBLEConnectionStateChange(cb) {
      state.connectionListeners.push(cb);
    },
    onBLECharacteristicValueChange(cb) {
      state.notifyListeners.push(cb);
    },
    startBluetoothDevicesDiscovery(opts) {
      if (!state.adapterAvailable) {
        opts.fail({ errCode: 10001, errMsg: 'startBluetoothDevicesDiscovery:fail not available' });
        return;
      }
      state.discoveryRunning = true;
      opts.success({ errMsg: 'startBluetoothDevicesDiscovery:ok' });
      if (state.peripherals.length > 0) {
        setImmediate(() => {
          const devices = state.peripherals.map((p) => p.advertisePayload());
          state.deviceFoundListeners.forEach((fn) => fn({ devices }));
        });
      }
    },
    stopBluetoothDevicesDiscovery(opts) {
      state.discoveryRunning = false;
      opts.success({ errMsg: 'stopBluetoothDevicesDiscovery:ok' });
    },
    createBLEConnection(opts) {
      const peripheral = state.peripherals.find((p) => p.deviceId === opts.deviceId);
      if (!peripheral) {
        opts.fail({ errCode: 10002, errMsg: 'createBLEConnection:fail no device' });
        return;
      }
      peripheral.connected = true;
      opts.success({ errMsg: 'createBLEConnection:ok' });
    },
    closeBLEConnection(opts) {
      const peripheral = state.peripherals.find((p) => p.deviceId === opts.deviceId);
      if (peripheral) peripheral.connected = false;
      opts.success({ errMsg: 'closeBLEConnection:ok' });
    },
    setBLEMTU(opts) {
      const peripheral = state.peripherals.find((p) => p.deviceId === opts.deviceId);
      if (!peripheral || !peripheral.mtuSupported) {
        opts.fail({ errCode: 10008, errMsg: 'setBLEMTU:fail not supported' });
        return;
      }
      opts.success({ mtu: peripheral.mtuValue });
    },
    getBLEDeviceServices(opts) {
      const peripheral = state.peripherals.find((p) => p.deviceId === opts.deviceId);
      opts.success({
        services: peripheral ? [{ uuid: peripheral.profile.serviceUUID, isPrimary: true }] : [],
      });
    },
    getBLEDeviceCharacteristics(opts) {
      const peripheral = state.peripherals.find((p) => p.deviceId === opts.deviceId);
      if (!peripheral) {
        opts.success({ characteristics: [] });
        return;
      }
      const { writeUUID, notifyUUID } = peripheral.profile;
      const chars = writeUUID === notifyUUID
        ? [{ uuid: writeUUID, properties: { read: true, write: true, writeWithoutResponse: true, notify: true } }]
        : [
            { uuid: writeUUID, properties: { write: true, writeWithoutResponse: true } },
            { uuid: notifyUUID, properties: { read: true, notify: true } },
          ];
      opts.success({ characteristics: chars });
    },
    notifyBLECharacteristicValueChange(opts) {
      opts.success({ errMsg: 'notifyBLECharacteristicValueChange:ok' });
    },
    readBLECharacteristicValue(opts) {
      const peripheral = state.peripherals.find((p) => p.deviceId === opts.deviceId);
      opts.success({ errMsg: 'readBLECharacteristicValue:ok' });
      if (peripheral) {
        setImmediate(() => {
          emitNotify(peripheral, peripheral.statusBytes);
        });
      }
    },
    writeBLECharacteristicValue(opts) {
      const peripheral = state.peripherals.find((p) => p.deviceId === opts.deviceId);
      if (!peripheral || !peripheral.connected) {
        opts.fail({ errCode: 10006, errMsg: 'writeBLECharacteristicValue:fail no connection' });
        return;
      }
      if (peripheral.busyFailuresRemaining > 0) {
        peripheral.busyFailuresRemaining -= 1;
        opts.fail({ errCode: 10008, errMsg: 'writeBLECharacteristicValue:fail system error busy' });
        return;
      }
      peripheral.receiveChunk(new Uint8Array(opts.value), opts);
      if (typeof peripheral.onWriteHook === 'function') {
        peripheral.onWriteHook(peripheral, emitDisconnect);
      }
      if (peripheral.disconnectAfterWrites > 0 && peripheral.writeCount >= peripheral.disconnectAfterWrites) {
        peripheral.connected = false;
        emitDisconnect(peripheral);
      }
      opts.success({ errMsg: 'writeBLECharacteristicValue:ok' });
    },
  };

  function emitNotify(peripheral, bytes) {
    const value = new Uint8Array(bytes).buffer;
    state.notifyListeners.forEach((fn) =>
      fn({
        deviceId: peripheral.deviceId,
        serviceId: peripheral.profile.serviceUUID,
        characteristicId: peripheral.profile.notifyUUID,
        value,
      })
    );
  }

  function emitDisconnect(peripheral) {
    peripheral.connected = false;
    state.connectionListeners.forEach((fn) =>
      fn({ deviceId: peripheral.deviceId, connected: false })
    );
  }

  function emitAdapterState(available) {
    state.adapterAvailable = available;
    state.adapterListeners.forEach((fn) => fn({ available, discovering: state.discoveryRunning }));
  }

  return { wx, state, emitNotify, emitDisconnect, emitAdapterState };
}

function mountMiniProgram(runtime) {
  const prev = {
    wx: global.wx,
    App: global.App,
    Page: global.Page,
    getApp: global.getApp,
    getCurrentPages: global.getCurrentPages,
    delay: protocol.delay,
  };

  let appInstance = null;
  const pageConfigs = {};

  global.wx = runtime.wx;
  global.App = (config) => {
    appInstance = {
      ...config,
      globalData: JSON.parse(JSON.stringify(config.globalData || {})),
    };
  };
  global.getApp = () => appInstance;
  global.getCurrentPages = () => runtime.state.currentPages;

  const originalDelay = protocol.delay;
  protocol.delay = async (ms) => {
    runtime.state.delays.push(ms);
  };

  function loadPage(modulePath) {
    let captured = null;
    global.Page = (config) => {
      captured = config;
    };
    delete require.cache[modulePath];
    require(modulePath);
    return captured;
  }

  delete require.cache[appPath];
  require(appPath);
  appInstance.onLaunch();

  pageConfigs.connect = loadPage(connectPagePath);
  pageConfigs.printer = loadPage(printerPagePath);
  pageConfigs.editor = loadPage(editorPagePath);

  function instantiatePage(config, route) {
    const instance = {
      ...config,
      route,
      data: JSON.parse(JSON.stringify(config.data || {})),
      setData(patch) {
        Object.assign(this.data, patch);
      },
    };
    return instance;
  }

  function cleanup() {
    const bt = appInstance && appInstance.globalData && appInstance.globalData.bluetooth;
    if (bt) {
      bt.clearDiscoveryTimers();
      clearTimeout(bt.disconnectTimer);
      bt.disconnectTimer = null;
    }
    protocol.delay = originalDelay;
    global.wx = prev.wx;
    global.App = prev.App;
    global.Page = prev.Page;
    global.getApp = prev.getApp;
    global.getCurrentPages = prev.getCurrentPages;
  }

  return { appInstance, pageConfigs, instantiatePage, cleanup };
}

function flushImmediate() {
  return new Promise((resolve) => setImmediate(resolve));
}

async function testE2EFullEsp32FlowWithEditorAndExactBytes() {
  const width = 384;
  const height = 6;
  const rgba = new Uint8ClampedArray(width * height * 4);
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const v = ((x * 13 + y * 41) % 256);
      const off = (y * width + x) * 4;
      rgba[off] = v;
      rgba[off + 1] = v;
      rgba[off + 2] = v;
      rgba[off + 3] = 255;
    }
  }

  const printer = new VirtualMiniPrinter({
    chipType: 'ESP32',
    name: '',
    localName: '',
    advertisData: encodeAdLocalName('Mini-Printer'),
    rssi: -52,
    mtuSupported: true,
    mtuValue: 185,
    statusBytes: [92, 29, 0, 0],
  });
  const noiseDevice = new VirtualMiniPrinter({
    deviceId: 'other-ble-999',
    name: 'Nearby-Speaker',
    rssi: -45,
  });

  const runtime = createMockWeChatRuntime({
    peripherals: [noiseDevice, printer],
    canvasPixels: rgba,
    canvasHeight: height,
  });
  const env = mountMiniProgram(runtime);

  try {
    // 1. Connect page auto-scans, decodes AD-Type 0x09 name, puts Mini-Printer first
    const connect = env.instantiatePage(env.pageConfigs.connect, 'pages/connect/connect');
    connect.onLoad();
    await connect.startSearch();
    await flushImmediate();

    assert.strictEqual(connect.data.devices.length, 2);
    assert.strictEqual(connect.data.devices[0].name, 'Mini-Printer');
    assert.strictEqual(connect.data.devices[0].isTarget, true);
    assert.strictEqual(connect.data.devices[0].signalLevel, 4);

    // 2. Connect to Mini-Printer -> status notify received -> redirects to printer page
    await connect.connectDevice({ currentTarget: { dataset: { index: 0 } } });
    await flushImmediate();
    assert.strictEqual(runtime.state.navigations[0].url, '/pages/printer/printer');
    connect.onUnload();

    // 3. Printer page loads live telemetry
    const printerPage = env.instantiatePage(env.pageConfigs.printer, 'pages/printer/printer');
    printerPage.onLoad();
    assert.strictEqual(printerPage.data.info.connectionStatus, 'good');
    assert.strictEqual(printerPage.data.info.battery, 92);
    assert.strictEqual(printerPage.data.info.temperature, 29);

    // 4. Select photo & edit in Editor (add text, then change font in edit mode without duplicating layer)
    printerPage.chooseImage(['album']);
    assert.strictEqual(printerPage.data.originalImagePath, 'wxfile://photo-1.png');

    const editor = env.instantiatePage(env.pageConfigs.editor, 'pages/editor/editor');
    await editor.onLoad({ src: encodeURIComponent(printerPage.data.originalImagePath) });
    editor.showFontPanel();
    runtime.wx.showModal = (opts) => opts.success({ confirm: true, content: 'HELLO' });
    await editor.selectTextFont({ currentTarget: { dataset: { font: 'Cubano' } } });
    assert.strictEqual(editor.data.draft.layers.length, 1);
    assert.strictEqual(editor.data.draft.layers[0].fontFamily, 'Cubano');

    // Now edit selected text font via data-mode="edit" -> must mutate existing layer, NOT create a 2nd one
    editor.showFontPanel({ currentTarget: { dataset: { mode: 'edit' } } });
    await editor.selectTextFont({ currentTarget: { dataset: { font: 'Avenir-Heavy' } } });
    assert.strictEqual(editor.data.draft.layers.length, 1);
    assert.strictEqual(editor.data.draft.layers[0].fontFamily, 'Avenir-Heavy');
    await editor.finish();
    editor.onUnload();

    // 5. Return to printer page, set density=高, toggle text mode, preview, and print
    printerPage.onShow();
    await printerPage.changeDensity({ detail: { value: '0' } }); // '高'
    printerPage.toggleTextMode({ detail: { value: ['text'] } });
    assert.strictEqual(printerPage.data.threshold, 200);
    await printerPage.handlePreview();
    assert.strictEqual(printerPage.data.isPreview, true);
    assert.strictEqual(printerPage.data.previewDimensionsText, '384 × 6 px');

    const expectedBinary = image.floydSteinbergDither({ width, height, data: rgba }, 200, true);
    const expectedRows = image.packBinaryRows(expectedBinary).map((r) => Array.from(r));

    await printerPage.handlePrint();

    // Verify exact byte frames received by virtual ESP32 printer:
    // Frame 0: Density High [A5 A5 A5 A5 03]
    // Frames 1..6: 6 thermal rows (48 bytes each)
    // Frame 7: Start print [A6 A6 A6 A6 01]
    assert.strictEqual(printer.receivedFrames.length, 1 + height + 1);
    assert.deepStrictEqual(printer.receivedFrames[0], [0xa5, 0xa5, 0xa5, 0xa5, 0x03]);
    for (let r = 0; r < height; r += 1) {
      assert.deepStrictEqual(printer.receivedFrames[1 + r], expectedRows[r], `Row ${r} mismatch`);
    }
    assert.deepStrictEqual(printer.receivedFrames[1 + height], [0xa6, 0xa6, 0xa6, 0xa6, 0x01]);
    assert.ok(printer.receivedChunks.every((c) => c.bytes.length <= 182));
    assert.ok(runtime.state.delays.includes(10), 'ESP32 must throttle 10ms between rows');

    printerPage.onUnload();
  } finally {
    env.cleanup();
  }
}

async function testE2EStm32Fallback20ByteChunkingAndThrottling() {
  const height = 4;
  const printer = new VirtualMiniPrinter({
    chipType: 'STM32',
    mtuSupported: false,
    statusBytes: [75, 28, 0, 0],
  });
  const runtime = createMockWeChatRuntime({
    initialChipType: 'STM32',
    peripherals: [printer],
    canvasHeight: height,
  });
  const env = mountMiniProgram(runtime);

  try {
    const bt = env.appInstance.globalData.bluetooth;
    assert.strictEqual(bt.deviceType, 'STM32');
    await bt.connect(printer.advertisePayload());
    await flushImmediate();
    assert.strictEqual(bt.maxChunkSize, 20, 'Failed setBLEMTU must fall back to 20-byte chunks');

    const rows = Array.from({ length: height }, (_, idx) => {
      const row = new Uint8Array(48);
      row.fill((idx + 1) * 17);
      return row;
    });
    const payload = protocol.buildPrintPayload(rows);
    await bt.sendPrintPayload(payload);

    // Every 48-byte row must be split into 20 + 20 + 8 chunks; final start cmd is 5 bytes -> 4*3 + 1 = 13 chunks
    assert.strictEqual(printer.receivedChunks.length, height * 3 + 1);
    assert.ok(printer.receivedChunks.every((c) => c.bytes.length <= 20));
    assert.deepStrictEqual(
      printer.receivedChunks.slice(0, 3).map((c) => c.bytes.length),
      [20, 20, 8]
    );
    assert.strictEqual(printer.receivedFrames.length, height + 1);
    for (let i = 0; i < height; i += 1) {
      assert.deepStrictEqual(printer.receivedFrames[i], Array.from(rows[i]));
    }
    assert.deepStrictEqual(printer.receivedFrames[height], [0xa6, 0xa6, 0xa6, 0xa6, 0x01]);
    assert.ok(runtime.state.delays.includes(20), 'STM32 must throttle 20ms between rows');
    assert.ok(runtime.state.delays.includes(2), 'Multi-chunk rows must pause 2ms between chunks');
  } finally {
    env.cleanup();
  }
}

async function testE2EAdapterOffAndPermissionDenied() {
  // Case A: Bluetooth off (10001)
  const runtimeOff = createMockWeChatRuntime({ adapterAvailable: false });
  const envOff = mountMiniProgram(runtimeOff);
  try {
    const connect = envOff.instantiatePage(envOff.pageConfigs.connect, 'pages/connect/connect');
    connect.onLoad();
    await connect.startSearch();
    assert.strictEqual(connect.data.errorMessage, '请先开启手机蓝牙后再试');
    assert.strictEqual(connect.data.isDiscovering, false);
    connect.onUnload();
  } finally {
    envOff.cleanup();
  }

  // Case B: Permission denied (auth deny)
  const runtimeDeny = createMockWeChatRuntime({
    adapterOpenError: { errMsg: 'openBluetoothAdapter:fail auth deny' },
  });
  const envDeny = mountMiniProgram(runtimeDeny);
  try {
    const connect = envDeny.instantiatePage(envDeny.pageConfigs.connect, 'pages/connect/connect');
    connect.onLoad();
    await connect.startSearch();
    assert.match(connect.data.errorMessage, /未授予蓝牙权限/);
    connect.onUnload();
  } finally {
    envDeny.cleanup();
  }
}

async function testE2ENoDevicesFoundAndOutOfPaperBlock() {
  // No devices found -> stops cleanly
  const runtimeEmpty = createMockWeChatRuntime({ peripherals: [] });
  const envEmpty = mountMiniProgram(runtimeEmpty);
  try {
    const bt = envEmpty.appInstance.globalData.bluetooth;
    await bt.search(0);
    await bt.stopDiscovery();
    assert.strictEqual(bt.devices.length, 0);
    assert.strictEqual(bt.isDiscovering, false);
  } finally {
    envEmpty.cleanup();
  }

  // Out of paper -> blocks print, sends 0 bytes
  const outOfPaperPrinter = new VirtualMiniPrinter({
    statusBytes: [80, 32, 1, 0], // byte[2] == 1 means paper error
  });
  const runtimePaper = createMockWeChatRuntime({ peripherals: [outOfPaperPrinter] });
  const envPaper = mountMiniProgram(runtimePaper);
  try {
    const bt = envPaper.appInstance.globalData.bluetooth;
    await bt.connect(outOfPaperPrinter.advertisePayload());
    await flushImmediate();

    const printerPage = envPaper.instantiatePage(envPaper.pageConfigs.printer, 'pages/printer/printer');
    printerPage.onLoad();
    printerPage.chooseImage(['album']);
    await printerPage.handlePrint();

    assert.strictEqual(outOfPaperPrinter.receivedChunks.length, 0, 'Must not write any bytes when out of paper');
    assert.ok(runtimePaper.state.toasts.some((t) => t.title === '缺纸中，请换纸后再打印'));
    printerPage.onUnload();
  } finally {
    envPaper.cleanup();
  }
}

async function testE2EMidPrintDisconnectAbortsImmediatelyWithoutStartCommand() {
  const printer = new VirtualMiniPrinter({
    chipType: 'ESP32',
    statusBytes: [88, 30, 0, 0],
    disconnectAfterWrites: 2,
  });
  const runtime = createMockWeChatRuntime({ peripherals: [printer], canvasHeight: 6 });
  const env = mountMiniProgram(runtime);

  try {
    const bt = env.appInstance.globalData.bluetooth;
    await bt.connect(printer.advertisePayload());
    await flushImmediate();

    const printerPage = env.instantiatePage(env.pageConfigs.printer, 'pages/printer/printer');
    printerPage.onLoad();
    printerPage.chooseImage(['album']);
    await printerPage.handlePrint();

    assert.strictEqual(printer.receivedChunks.length, 2, 'Must stop immediately after disconnect on row 2');
    const sentStartCmd = printer.receivedFrames.some(
      (f) => f.length === 5 && f[0] === 0xa6 && f[4] === 0x01
    );
    assert.strictEqual(sentStartCmd, false, 'Must NEVER send start-print command after mid-transfer disconnect');
    assert.ok(runtime.state.toasts.some((t) => t.title === '蓝牙已断开，打印已中止'));
    assert.strictEqual(printerPage.data.isPrinting, false);
    printerPage.onUnload();
  } finally {
    env.cleanup();
  }
}

async function testE2EBusyWriteErrorRetriesAndRecovers() {
  const printer = new VirtualMiniPrinter({
    chipType: 'ESP32',
    statusBytes: [90, 30, 0, 0],
    busyFailuresRemaining: 2,
  });
  const runtime = createMockWeChatRuntime({ peripherals: [printer], canvasHeight: 3 });
  const env = mountMiniProgram(runtime);

  try {
    const bt = env.appInstance.globalData.bluetooth;
    await bt.connect(printer.advertisePayload());
    await flushImmediate();

    const printerPage = env.instantiatePage(env.pageConfigs.printer, 'pages/printer/printer');
    printerPage.onLoad();
    printerPage.chooseImage(['album']);
    await printerPage.handlePrint();

    assert.strictEqual(printer.busyFailuresRemaining, 0);
    assert.strictEqual(printer.receivedFrames.length, 4, '3 raster rows + 1 start command must all arrive after retry');
    assert.deepStrictEqual(printer.receivedFrames[3], [0xa6, 0xa6, 0xa6, 0xa6, 0x01]);
    printerPage.onUnload();
  } finally {
    env.cleanup();
  }
}

async function testE2EUserCancelPrintStopsBeforeStartCommand() {
  let printerPageRef = null;
  const printer = new VirtualMiniPrinter({
    chipType: 'ESP32',
    statusBytes: [90, 30, 0, 0],
    onWriteHook(peripheral) {
      if (peripheral.writeCount === 2 && printerPageRef) {
        printerPageRef.cancelPrint();
      }
    },
  });
  const runtime = createMockWeChatRuntime({ peripherals: [printer], canvasHeight: 6 });
  const env = mountMiniProgram(runtime);

  try {
    const bt = env.appInstance.globalData.bluetooth;
    await bt.connect(printer.advertisePayload());
    await flushImmediate();

    const printerPage = env.instantiatePage(env.pageConfigs.printer, 'pages/printer/printer');
    printerPageRef = printerPage;
    printerPage.onLoad();
    printerPage.chooseImage(['album']);
    await printerPage.handlePrint();

    assert.strictEqual(printer.receivedChunks.length, 2, 'Cancelled print must stop after row 2');
    const sentStartCmd = printer.receivedFrames.some(
      (f) => f.length === 5 && f[0] === 0xa6 && f[4] === 0x01
    );
    assert.strictEqual(sentStartCmd, false, 'Cancelled print must never fire start-print command');
    assert.ok(runtime.state.toasts.some((t) => t.title === '已取消打印'));
    assert.strictEqual(printerPage.data.isPrinting, false);
    printerPage.onUnload();
  } finally {
    env.cleanup();
  }
}

async function testE2EEmptyGuardOversizedImageClampDuplicateTapAndAdapterPowerOff() {
  // 1. Oversized image height clamping preserves aspect ratio without squashing
  const clamped = canvasUtil.targetCanvasSizeForImage({ width: 100, height: 2000 }, 384, 0);
  assert.deepStrictEqual(clamped, { width: 120, height: canvasUtil.MAX_PRINT_HEIGHT });
  assert.strictEqual(
    Math.abs((clamped.width / clamped.height) - (100 / 2000)) < 0.001,
    true,
    'targetCanvasSizeForImage must preserve aspect ratio when height exceeds MAX_PRINT_HEIGHT'
  );

  const printer = new VirtualMiniPrinter({ statusBytes: [80, 29, 0, 0] });
  const runtime = createMockWeChatRuntime({ peripherals: [printer], canvasHeight: 3 });
  const env = mountMiniProgram(runtime);

  try {
    const bt = env.appInstance.globalData.bluetooth;
    await bt.connect(printer.advertisePayload());
    await flushImmediate();

    const printerPage = env.instantiatePage(env.pageConfigs.printer, 'pages/printer/printer');
    printerPage.onLoad();

    // 2. Empty content guard
    await printerPage.handlePreview();
    await printerPage.handlePrint();
    assert.strictEqual(printer.receivedChunks.length, 0);
    assert.ok(runtime.state.toasts.some((t) => t.title === '请选择或拍摄一张图片再开始预览'));
    assert.ok(runtime.state.toasts.some((t) => t.title === '请选择或拍摄一张图片再开始打印'));

    // 3. Double-tap guard on handlePrint
    printerPage.chooseImage(['album']);
    await Promise.all([printerPage.handlePrint(), printerPage.handlePrint()]);
    assert.strictEqual(printer.receivedFrames.length, 4, 'Concurrent handlePrint calls must execute only once');

    // 4. Adapter powered off mid-session
    runtime.emitAdapterState(false);
    assert.strictEqual(bt.adapterAvailable, false);
    assert.strictEqual(bt.connectionStatus, 'failed');
    assert.strictEqual(printerPage.data.info.connectionStatus, 'error');
    printerPage.onUnload();
  } finally {
    env.cleanup();
  }
}

async function main() {
  const tests = [
    testE2EFullEsp32FlowWithEditorAndExactBytes,
    testE2EStm32Fallback20ByteChunkingAndThrottling,
    testE2EAdapterOffAndPermissionDenied,
    testE2ENoDevicesFoundAndOutOfPaperBlock,
    testE2EMidPrintDisconnectAbortsImmediatelyWithoutStartCommand,
    testE2EBusyWriteErrorRetriesAndRecovers,
    testE2EUserCancelPrintStopsBeforeStartCommand,
    testE2EEmptyGuardOversizedImageClampDuplicateTapAndAdapterPowerOff,
  ];
  for (const fn of tests) {
    await fn();
  }
  console.log(`BLE virtual peripheral E2E OK: ${tests.length} end-to-end scenarios passed`);
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});

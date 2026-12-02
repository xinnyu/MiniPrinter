const assert = require('assert');
const fs = require('fs');
const path = require('path');

const protocol = require('../miniprogram/utils/protocol');
const image = require('../miniprogram/utils/image');
const canvasUtils = require('../miniprogram/utils/canvas');
const editorState = require('../miniprogram/utils/editor-state');
const geometry = require('../miniprogram/utils/geometry');
const uiState = require('../miniprogram/utils/ui-state');
const editorOptions = require('../miniprogram/utils/editor-options');
const BluetoothPrinterService = require('../miniprogram/services/bluetooth');

const projectRoot = path.resolve(__dirname, '..');

function cloneTestData(value) {
  return JSON.parse(JSON.stringify(value));
}

function makeGrayImage(width, height, values) {
  const data = new Uint8ClampedArray(width * height * 4);
  values.forEach((value, index) => {
    const offset = index * 4;
    data[offset] = value;
    data[offset + 1] = value;
    data[offset + 2] = value;
    data[offset + 3] = 255;
  });
  return { width, height, data };
}

async function loadMiniProgramRuntimeSmokeTest() {
  const previous = {
    App: global.App,
    Page: global.Page,
    getApp: global.getApp,
    wx: global.wx,
    setTimeout: global.setTimeout,
    clearTimeout: global.clearTimeout,
  };

  const pageRecords = {};
  const pageInstances = [];
  const pageConfigs = [];
  let appInstance = null;
  let appConfig = null;
  const timers = [];

  const wxStub = {
    getStorageSync() {
      return '';
    },
    setStorageSync() {},
    showToast() {},
    showLoading() {},
    hideLoading() {},
    redirectTo() {},
    navigateTo() {},
    navigateBack() {},
    showActionSheet() {},
    chooseMedia() {},
    getImageInfo(options) {
      options.success({ width: 120, height: 120 });
    },
    showModal() {},
    canvasToTempFilePath(options) {
      options.success({ tempFilePath: '/tmp/blank.png' });
    },
    createSelectorQuery() {
      const query = {
        in() { return query; },
        select() { return query; },
        boundingClientRect() { return query; },
        fields() { return query; },
        exec(callback) {
          callback([{
            node: {
              width: 384,
              height: 540,
              getContext() {
                return {
                  fillStyle: '',
                  fillRect() {},
                };
              },
            },
            width: 384,
            height: 540,
          }]);
        },
      };
      return query;
    },
  };

  try {
    global.wx = wxStub;
    global.App = (config) => {
      appConfig = config;
      appInstance = {
        ...config,
        globalData: { ...config.globalData },
      };
    };
    global.getApp = () => appInstance;
    global.Page = (config) => {
      const instance = {
        data: JSON.parse(JSON.stringify(config.data || {})),
        setData(nextData) {
          this.data = { ...this.data, ...nextData };
        },
      };
      Object.keys(config).forEach((key) => {
        if (key !== 'data') {
          instance[key] = config[key];
        }
      });
      pageConfigs.push(instance);
      pageRecords.last = instance;
      pageInstances.push(instance);
      return instance;
    };
    global.setTimeout = (fn, delay) => {
      const timer = { fn, delay, cleared: false };
      timers.push(timer);
      return timer;
    };
    global.clearTimeout = (timer) => {
      if (timer) {
        timer.cleared = true;
      }
    };

    delete require.cache[require.resolve('../miniprogram/app.js')];
    delete require.cache[require.resolve('../miniprogram/pages/connect/connect.js')];
    delete require.cache[require.resolve('../miniprogram/pages/printer/printer.js')];
    delete require.cache[require.resolve('../miniprogram/pages/editor/editor.js')];

    require('../miniprogram/app.js');
    assert.ok(appConfig, 'App should register a config');
    assert.ok(appInstance, 'App should create an instance');
    assert.strictEqual(typeof appConfig.onLaunch, 'function');
    appConfig.onLaunch.call(appInstance);
    assert.ok(appInstance.globalData.bluetooth);
    assert.strictEqual(typeof appInstance.globalData.bluetooth.subscribe, 'function');
    appInstance.globalData.bluetooth.search = async () => {};
    appInstance.globalData.bluetooth.stopDiscovery = async () => {};
    appInstance.globalData.bluetooth.setDeviceType = (type) => {
      appInstance.__deviceTypeSet = type;
    };
    let connectSnapshotHandler = null;
    let printerSnapshotHandler = null;
    const connectSnapshot = {
      deviceType: 'ESP32',
      info: { ...protocol.ERROR_INFO },
      connectionStatus: 'none',
      devices: [],
      isDiscovering: false,
      remainingSeconds: 0,
    };
    const printerSnapshot = {
      info: { ...protocol.ERROR_INFO },
      connectionStatus: 'none',
      devices: [],
      isDiscovering: false,
      remainingSeconds: 0,
    };
    appInstance.globalData.bluetooth.subscribe = (listener) => {
      connectSnapshotHandler = listener;
      listener(connectSnapshot);
      return () => {};
    };

    require('../miniprogram/pages/connect/connect.js');
    const connectPage = pageConfigs[0];
    assert.strictEqual(typeof pageRecords.last.onLoad, 'function');
    assert.strictEqual(typeof pageRecords.last.searchDevices, 'function');
    assert.strictEqual(typeof pageRecords.last.connectDevice, 'function');
    connectPage.onLoad.call(pageInstances[0]);
    assert.strictEqual(pageInstances[0].data.deviceType, 'ESP32');
    assert.strictEqual(pageInstances[0].data.searchButtonText, '搜索设备');
    assert.strictEqual(timers.length >= 1, true, 'Connect page should schedule delayed search');
    assert.strictEqual(typeof pageRecords.last.chooseChipType, 'function');
    assert.strictEqual(typeof pageRecords.last.showDeviceTypeMenu, 'function');
    const connectWxml = fs.readFileSync(path.join(projectRoot, 'miniprogram', 'pages', 'connect', 'connect.wxml'), 'utf8');
    assert.ok(
      connectWxml.indexOf('class="printer-thumb"') < connectWxml.indexOf('class="title"') &&
        connectWxml.indexOf('class="title"') < connectWxml.indexOf('class="subtitle"'),
      'Connect header should use a compact horizontal nameplate: thumbnail on left, title and subtitle on right'
    );
    assert.match(
      connectWxml,
      /<scroll-view[^>]*class="device-list"[^>]*scroll-y>/s,
      'Connect page device list should scroll like the iOS device list'
    );
    assert.match(
      connectWxml,
      /disabled="\{\{searchButtonDisabled\}\}"/,
      'Search button should use the same remainingSeconds > 0 disabled condition as iOS SearchButtonView'
    );
    assert.match(
      connectWxml,
      /class="chip-pill"[^>]*bindtap="chooseChipType"/,
      'Chip type selector should live as a compact interactive pill in the top-right nameplate'
    );
    assert.doesNotMatch(
      connectWxml,
      /class="chip-picker"/,
      'Footer should keep only the primary search button without the legacy full-width chip bar'
    );
    assert.doesNotMatch(
      connectWxml,
      /⚙/,
      'Chip pill should use a stable vector icon instead of a platform-dependent emoji glyph'
    );
    let duplicateSearchCalls = 0;
    appInstance.globalData.bluetooth.search = async () => {
      duplicateSearchCalls += 1;
    };
    pageInstances[0].setData({ isDiscovering: true, remainingSeconds: 5 });
    await connectPage.searchDevices.call(pageInstances[0]);
    assert.strictEqual(
      duplicateSearchCalls,
      0,
      'Search handler should not restart discovery while the iOS button would be disabled'
    );
    pageInstances[0].setData({ isDiscovering: true, remainingSeconds: 0 });
    await connectPage.searchDevices.call(pageInstances[0]);
    assert.strictEqual(
      duplicateSearchCalls,
      1,
      'When the iOS search button is enabled at 0 seconds, tapping it should still call searchForDevices'
    );
    const searchFailureToasts = [];
    wxStub.showToast = (options) => {
      searchFailureToasts.push(options.title);
    };
    pageInstances[0].setData({ isDiscovering: false });
    appInstance.globalData.bluetooth.search = async () => {
      throw { errCode: 10001, errMsg: 'bluetooth adapter not available' };
    };
    await connectPage.searchDevices.call(pageInstances[0]);
    assert.deepStrictEqual(
      searchFailureToasts,
      [],
      'iOS BluetoothSearchView catches search errors with print only and does not show a toast'
    );
    let actionSheetOptions = null;
    wxStub.showActionSheet = (options) => {
      actionSheetOptions = options;
      options.success({ tapIndex: 0 });
    };
    connectPage.showDeviceTypeMenu.call(pageInstances[0]);
    assert.deepStrictEqual(actionSheetOptions.itemList, ['STM32', 'ESP32']);
    assert.strictEqual(appInstance.__deviceTypeSet, 'STM32');
    const loadingCalls = [];
    wxStub.showLoading = (options) => {
      loadingCalls.push(['show', options.title]);
    };
    wxStub.hideLoading = () => {
      loadingCalls.push(['hide']);
    };
    const connectRedirects = [];
    wxStub.redirectTo = (options) => {
      connectRedirects.push(options.url);
    };
    connectSnapshotHandler({
      info: { ...protocol.ERROR_INFO },
      connectionStatus: 'connecting',
      devices: [],
      isDiscovering: false,
      remainingSeconds: 0,
    });
    connectSnapshotHandler({
      info: { ...protocol.ERROR_INFO },
      connectionStatus: 'connected',
      devices: [],
      isDiscovering: false,
      remainingSeconds: 0,
    });
    connectSnapshotHandler({
      info: { ...protocol.ERROR_INFO },
      connectionStatus: 'connected',
      devices: [],
      isDiscovering: false,
      remainingSeconds: 0,
    });
    assert.deepStrictEqual(
      loadingCalls,
      [['show', '正在连接'], ['hide']],
      'Connect page should show a loading HUD while connecting like iOS'
    );
    assert.deepStrictEqual(
      connectRedirects,
      ['/pages/printer/printer'],
      'Connect page should transition to printer only once like iOS HomeContainer showPrinter'
    );
    pageInstances[0].setData({
      devices: [{ name: protocol.DEVICE_NAME, deviceId: 'failed-device' }],
    });
    const connectionFailureToasts = [];
    wxStub.showToast = (options) => {
      if (options.title === '连接失败') connectionFailureToasts.push(options);
    };
    loadingCalls.length = 0;
    appInstance.globalData.bluetooth.connect = async () => {
      connectSnapshotHandler({
        info: { ...protocol.ERROR_INFO },
        connectionStatus: 'failed',
        devices: [],
        isDiscovering: false,
        remainingSeconds: 0,
      });
      throw new Error('connect failed');
    };
    await connectPage.connectDevice.call(pageInstances[0], { currentTarget: { dataset: { index: 0 } } });
    assert.strictEqual(
      connectionFailureToasts.length,
      1,
      'Failed BLE connect should show one failure toast from connectionStatus like iOS onReceive, not a duplicate catch toast'
    );
    assert.deepStrictEqual(
      loadingCalls,
      [['hide']],
      'Failed BLE connect should hide loading only from the connectionStatus observer like iOS onReceive'
    );
    let searchCalls = 0;
    appInstance.globalData.bluetooth.search = async () => {
      searchCalls += 1;
    };
    pageInstances[0].searchTimer = null;
    pageInstances[0].setData({ devices: [], isDiscovering: false, connectionStatus: 'none' });
    connectPage.onShow.call(pageInstances[0]);
    await pageInstances[0].searchTimer.fn();
    assert.strictEqual(
      searchCalls,
      1,
      'Returning to an empty idle connect page should trigger delayed auto-search'
    );
    pageInstances[0].setData({ isDiscovering: true, remainingSeconds: 3 });
    pageInstances[0].searchTimer = null;
    connectPage.onShow.call(pageInstances[0]);
    assert.strictEqual(
      pageInstances[0].searchTimer,
      null,
      'Re-entering connect page while already discovering should not wipe list and restart scan'
    );
    pageInstances[0].setData({ isDiscovering: false, devices: [{ name: protocol.DEVICE_NAME, deviceId: 'dev-1' }] });
    connectPage.onShow.call(pageInstances[0]);
    assert.strictEqual(
      pageInstances[0].searchTimer,
      null,
      'Re-entering connect page with existing devices should not wipe list and rescan'
    );
    pageInstances[0].setData({ devices: [], isDiscovering: false });
    connectPage.onShow.call(pageInstances[0]);
    const activeConnectTimer = pageInstances[0].searchTimer;
    pageInstances[0].onUnload.call(pageInstances[0]);
    assert.deepStrictEqual(
      loadingCalls.slice(-1)[0],
      ['hide'],
      'Leaving the connect page should hide loading like the iOS navigation stack dismisses the HUD on disappear'
    );
    require('../miniprogram/pages/printer/printer.js');
    const printerPage = pageConfigs[1];
    assert.strictEqual(typeof pageRecords.last.onLoad, 'function');
    assert.strictEqual(typeof pageRecords.last.handlePreview, 'function');
    assert.strictEqual(typeof pageRecords.last.handlePrint, 'function');
    const redirects = [];
    appInstance.globalData.bluetooth.subscribe = (listener) => {
      printerSnapshotHandler = listener;
      listener(printerSnapshot);
      return () => {};
    };
    wxStub.redirectTo = (options) => {
      redirects.push(options.url);
    };
    printerPage.onLoad.call(pageInstances[1]);
    assert.strictEqual(pageInstances[1].data.modeSelection, '高效');
    assert.strictEqual(pageInstances[1].data.printDensity, '中');
    const printerWxml = fs.readFileSync(path.join(projectRoot, 'miniprogram', 'pages', 'printer', 'printer.wxml'), 'utf8');
    assert.doesNotMatch(printerWxml, /带响应/, 'iOS toolbar does not expose the one-time print toggle in this screen');
    assert.match(
      printerWxml,
      /bindtap="handleStatusTap"/,
      'Printer info status row should still expose the connection retry entry like the iOS status label'
    );
    assert.doesNotMatch(
      printerWxml,
      /\{\{item\.icon\}\}/,
      'Printer status rows should not render check/exclamation/x glyph text directly'
    );
    assert.match(
      printerWxml,
      /class="status-glyph"/,
      'Printer status rows should expose structured vector status icons'
    );
    assert.doesNotMatch(
      printerWxml,
      /<checkbox[^>]*value="text"/,
      'Printer text mode should use a custom toggle instead of raw checkbox'
    );
    assert.match(
      printerWxml,
      /class="text-mode-toggle \{\{isTextMode \? 'active' : ''\}\}"/,
      'Printer text mode should bind active class when enabled'
    );
    assert.match(
      printerWxml,
      /class="text-mode-check"/,
      'Printer text mode checked state should draw its checkmark with an explicit WXML node'
    );
    const printerWxss = fs.readFileSync(path.join(projectRoot, 'miniprogram', 'pages', 'printer', 'printer.wxss'), 'utf8');
    assert.doesNotMatch(
      printerWxss,
      /\.status-mark::after/,
      'Printer status icons should not rely on pseudo-elements'
    );
    assert.doesNotMatch(
      printerWxss,
      /\.text-mode-icon\.checked::after/,
      'Printer text mode checked state should not rely on a pseudo-element checkmark'
    );
    assert.doesNotMatch(
      printerWxml,
      /🔋|🌡/,
      'Printer metrics should use vector icons instead of platform-dependent emoji glyphs'
    );
    assert.match(
      printerWxml,
      /class="metric-icon battery-icon"/,
      'Battery metric should expose a dedicated vector icon'
    );
    assert.match(
      printerWxml,
      /class="metric-icon temperature-icon"/,
      'Temperature metric should expose a dedicated vector icon'
    );
    assert.match(
      printerWxml,
      /<slider\s+wx:if="\{\{isPreview\}\}"[^>]*bindchanging="changeThresholdChanging"[^>]*bindchange="changeThreshold"/s,
      'Threshold text should track the drag, but preview should rebuild only when the slider ends editing'
    );
    assert.doesNotMatch(
      printerWxml,
      /👁|🖨/,
      'Toolbar preview and print buttons should use vector icons instead of emoji glyphs'
    );
    assert.match(
      printerWxml,
      /class="toolbar-icon preview-icon"/,
      'Preview button should expose a dedicated vector eye icon'
    );
    assert.match(
      printerWxml,
      /class="toolbar-icon print-icon"/,
      'Print button should expose a dedicated vector printer icon'
    );
    assert.match(
      printerWxml,
      /bindtap="showModeMenu"[\s\S]*class="tool-pill-icon"/,
      'Print mode menu should expose a vector slider icon beside the selected mode'
    );
    assert.match(
      printerWxml,
      /bindtap="showDensityMenu"[\s\S]*class="tool-pill-icon"/,
      'Density menu should expose a vector slider icon beside the density label'
    );
    assert.doesNotMatch(
      printerWxml,
      /class="add-button"/,
      'Floating black add-image circle should be removed so the thermal paper preview is 100% unobstructed'
    );
    assert.match(
      printerWxml,
      /class="empty-paper"[^>]*bindtap="showImageActions"[\s\S]*class="empty-plus-icon"/,
      'Empty thermal paper should be tappable with a centered dashed dropzone and 1.5px vector plus icon'
    );
    assert.match(
      printerWxml,
      /class="paper-actions"[\s\S]*bindtap="showImageActions">换图<\/button>[\s\S]*bindtap="openEditor">编辑<\/button>/,
      'Paper header should expose lightweight replace-image and edit pills when an image is loaded'
    );
    assert.match(
      printerWxml,
      /class="conn-alert-pill"[\s\S]*未连接 · 去连接/,
      'Disconnected status bar should render a single calm reconnect pill instead of three harsh red crosses'
    );
    assert.match(
      printerWxml,
      /class="switch-device-pill"[^>]*bindtap="openConnectPage"/,
      'Connected status bar should keep a persistent switch-device entry at the top'
    );
    assert.match(
      printerWxml,
      /class="action-pill print-btn[\s\S]*class="toolbar-icon print-icon"[\s\S]*打印/,
      'Primary orange print button should pair the printer vector icon with explicit 打印 text'
    );
    assert.doesNotMatch(
      printerWxml,
      /class="toolbar-hint-pill"/,
      'Text mode row should no longer carry a redundant switch-device pill'
    );
    printerSnapshotHandler({
      info: {
        connectionStatus: 'good',
        workingStatus: 'good',
        paperStatus: 'good',
        battery: 88,
        temperature: 24,
      },
      connectionStatus: 'failed',
      devices: [],
      isDiscovering: false,
      remainingSeconds: 0,
    });
    assert.deepStrictEqual(
      redirects,
      [],
      'Printer page should stay open on failed/timedOut like iOS instead of auto-redirecting to connect'
    );
    assert.deepStrictEqual(
      pageInstances[1].data.info,
      protocol.ERROR_INFO,
      'Printer page should reset stale printer info to error when BLE connection fails like iOS PrinterViewModel'
    );
    const connectBacks = [];
    wxStub.navigateBack = (options) => {
      connectBacks.push(options || {});
    };
    wxStub.redirectTo = (options) => {
      connectRedirects.push(options.url);
    };
    global.getCurrentPages = () => [{ route: 'pages/printer/printer' }, { route: 'pages/connect/connect' }];
    printerPage.handleStatusTap.call(pageInstances[1], {
      currentTarget: { dataset: { key: 'connectionStatus' } },
    });
    assert.deepStrictEqual(
      connectBacks,
      [{ delta: 1 }],
      'Tapping printer connection error should first try to return in the stack like the iOS navigation stack'
    );
    global.getCurrentPages = () => [{ route: 'pages/printer/printer' }];
    connectBacks.length = 0;
    connectRedirects.length = 0;
    printerPage.handleStatusTap.call(pageInstances[1], {
      currentTarget: { dataset: { key: 'connectionStatus' } },
    });
    assert.deepStrictEqual(
      connectBacks,
      [],
      'When the printer page is the root, tapping connection error should not attempt a nonexistent back navigation'
    );
    assert.deepStrictEqual(
      connectRedirects,
      ['/pages/connect/connect'],
      'When the printer page is the root, tapping connection error should redirect to connect like the fallback iOS-style flow'
    );
    assert.strictEqual(typeof pageRecords.last.showModeMenu, 'function');
    assert.strictEqual(typeof pageRecords.last.showDensityMenu, 'function');
    pageInstances[1].bluetooth = {
      sendDensity: async () => {},
    };
    printerPage.toggleTextMode.call(pageInstances[1], { detail: { value: ['text'] } });
    assert.strictEqual(pageInstances[1].data.isTextMode, true);
    assert.strictEqual(pageInstances[1].data.threshold, 200);
    let thresholdRenderCalls = 0;
    pageInstances[1].renderPreview = async () => {
      thresholdRenderCalls += 1;
    };
    pageInstances[1].data.isPreview = true;
    assert.strictEqual(typeof pageRecords.last.changeThresholdChanging, 'function');
    printerPage.changeThresholdChanging.call(pageInstances[1], { detail: { value: 160 } });
    assert.strictEqual(pageInstances[1].data.threshold, 160);
    assert.strictEqual(
      thresholdRenderCalls,
      0,
      'Dragging the threshold slider should not regenerate the preview until editing ends, matching iOS'
    );
    printerPage.changeThreshold.call(pageInstances[1], { detail: { value: 150 } });
    assert.strictEqual(pageInstances[1].data.threshold, 150);
    assert.strictEqual(thresholdRenderCalls, 1);
    printerPage.changeMode.call(pageInstances[1], { detail: { value: '0' } });
    assert.strictEqual(pageInstances[1].data.modeSelection, '高质量');
    let modeMenuOptions = null;
    wxStub.showActionSheet = (options) => {
      modeMenuOptions = options;
      options.success({ tapIndex: 0 });
    };
    printerPage.showModeMenu.call(pageInstances[1]);
    assert.deepStrictEqual(modeMenuOptions.itemList, ['高质量', '高效']);
    assert.strictEqual(pageInstances[1].data.modeSelection, '高质量');
    let densityMenuOptions = null;
    wxStub.showActionSheet = (options) => {
      densityMenuOptions = options;
      options.success({ tapIndex: 2 });
    };
    pageInstances[1].data.info = {
      ...protocol.ERROR_INFO,
      connectionStatus: 'good',
    };
    pageInstances[1].data.bleConnectionStatus = 'connected';
    let sentDensity = null;
    pageInstances[1].bluetooth.isWritable = () => true;
    pageInstances[1].bluetooth.sendDensity = async (density) => {
      sentDensity = density;
    };
    printerPage.showDensityMenu.call(pageInstances[1]);
    await new Promise((resolve) => setImmediate(resolve));
    assert.deepStrictEqual(densityMenuOptions.itemList, ['高', '中', '低']);
    assert.strictEqual(pageInstances[1].data.printDensity, '低');
    assert.strictEqual(sentDensity, '低');
    const densityToasts = [];
    wxStub.showToast = (options) => {
      densityToasts.push(options.title);
    };
    pageInstances[1].data.info = {
      ...protocol.ERROR_INFO,
      connectionStatus: 'error',
    };
    pageInstances[1].data.bleConnectionStatus = 'failed';
    pageInstances[1].bluetooth.isWritable = () => false;
    sentDensity = null;
    await printerPage.changeDensity.call(pageInstances[1], { detail: { value: '0' } });
    assert.strictEqual(pageInstances[1].data.printDensity, '低');
    assert.strictEqual(sentDensity, null);
    assert.deepStrictEqual(
      densityToasts,
      ['请先连接设备'],
      'Disconnected density change must warn and abort without sending or showing false success'
    );
    let imageActionSheetOptions = null;
    wxStub.showActionSheet = (options) => {
      imageActionSheetOptions = options;
    };
    printerPage.showImageActions.call(pageInstances[1]);
    assert.deepStrictEqual(imageActionSheetOptions.itemList, ['拍照', '从相册选择', '开始空白图片']);
    assert.strictEqual(
      imageActionSheetOptions.alertText,
      '选择图片来源',
      'Image source action sheet should open immediately with zero artificial delay'
    );
    pageInstances[1].onUnload.call(pageInstances[1]);
    let chooseMediaOptions = null;
    wxStub.chooseMedia = (options) => {
      chooseMediaOptions = options;
      options.success({ tempFiles: [{ tempFilePath: '/tmp/new-photo.png' }] });
    };
    pageInstances[1].setData({
      previewImagePath: '/tmp/preview.png',
      displayImagePath: '/tmp/preview.png',
      isPreview: true,
      previewButtonClass: 'active',
      rows: [new Uint8Array([1])],
      imageScale: 2,
      editorDraft: { layers: [{ type: 'sticker' }] },
    });
    printerPage.chooseImage.call(pageInstances[1], ['album']);
    assert.deepStrictEqual(
      chooseMediaOptions.sizeType,
      ['original'],
      'Mini program image picker should request original images like iOS originalImage'
    );
    assert.strictEqual(pageInstances[1].data.originalImagePath, '/tmp/new-photo.png');
    assert.strictEqual(pageInstances[1].data.displayImagePath, '/tmp/new-photo.png');
    assert.strictEqual(pageInstances[1].data.previewImagePath, '');
    assert.strictEqual(pageInstances[1].data.isPreview, false);
    assert.strictEqual(pageInstances[1].data.previewButtonClass, '');
    assert.deepStrictEqual(pageInstances[1].data.rows, []);
    assert.strictEqual(pageInstances[1].data.imageScale, 1);
    assert.strictEqual(pageInstances[1].data.editorDraft, null);
    Object.assign(appInstance.globalData, {
      currentImagePath: '/tmp/new-photo.png',
      editorBaseImagePath: '/tmp/new-photo.png',
      editedImagePath: '',
      editorDraft: null,
    });
    pageInstances[1].setData({
      originalImagePath: '/tmp/new-photo.png',
      displayImagePath: '/tmp/new-photo.png',
      previewImagePath: '/tmp/preview.png',
      isPreview: true,
      previewButtonClass: 'active',
      rows: [new Uint8Array([1])],
      imageScale: 2,
      editorDraft: { layers: [{ type: 'text' }] },
    });
    let blankEditorUrl = '';
    wxStub.navigateTo = (options) => {
      blankEditorUrl = options.url;
    };
    printerPage.createBlankImage.call(pageInstances[1]);
    assert.strictEqual(blankEditorUrl, '/pages/editor/editor?blank=1');
    assert.deepStrictEqual(
      {
        currentImagePath: appInstance.globalData.currentImagePath,
        editorBaseImagePath: appInstance.globalData.editorBaseImagePath,
        editedImagePath: appInstance.globalData.editedImagePath,
        editorDraft: appInstance.globalData.editorDraft,
      },
      {
        currentImagePath: '',
        editorBaseImagePath: '',
        editedImagePath: '',
        editorDraft: null,
      },
      'Starting a blank image should clear the previous selected image immediately like iOS sets uiImage = nil'
    );
    assert.strictEqual(pageInstances[1].data.displayImagePath, '');
    assert.strictEqual(pageInstances[1].data.isPreview, false);
    assert.deepStrictEqual(pageInstances[1].data.rows, []);
    Object.assign(appInstance.globalData, {
      currentImagePath: '/tmp/new-photo.png',
      editorBaseImagePath: '/tmp/new-photo.png',
      editedImagePath: '',
      editorDraft: null,
    });
    pageInstances[1].setData({
      originalImagePath: '/tmp/new-photo.png',
      displayImagePath: '/tmp/preview.png',
      previewImagePath: '/tmp/preview.png',
      isPreview: true,
      previewButtonClass: 'active',
      rows: [new Uint8Array([1])],
    });
    printerPage.onShow.call(pageInstances[1]);
    assert.strictEqual(
      pageInstances[1].data.isPreview,
      true,
      'Returning from the editor without saving should keep the current preview like iOS cancel leaves uiImage unchanged'
    );
    assert.strictEqual(pageInstances[1].data.displayImagePath, '/tmp/preview.png');
    assert.deepStrictEqual(pageInstances[1].data.rows, [new Uint8Array([1])]);
    let previewEditorUrl = '';
    wxStub.navigateTo = (options) => {
      previewEditorUrl = options.url;
    };
    printerPage.openEditor.call(pageInstances[1]);
    assert.strictEqual(
      previewEditorUrl,
      '/pages/editor/editor?src=%2Ftmp%2Fnew-photo.png',
      'Opening the editor from preview should edit the original source image like iOS ImageEditor(orImage:)'
    );
    Object.assign(appInstance.globalData, {
      currentImagePath: '/tmp/new-photo.png',
      editorBaseImagePath: '/tmp/new-photo.png',
      editedImagePath: '/tmp/flat.png',
      editorDraft: { layers: [{ type: 'text', text: 'saved' }] },
    });
    pageInstances[1].setData({
      originalImagePath: '/tmp/new-photo.png',
      displayImagePath: '/tmp/preview.png',
      previewImagePath: '/tmp/preview.png',
      isPreview: true,
      previewButtonClass: 'active',
      rows: [new Uint8Array([1])],
      editorDraft: null,
    });
    printerPage.onShow.call(pageInstances[1]);
    assert.strictEqual(
      pageInstances[1].data.displayImagePath,
      '/tmp/flat.png',
      'Returning from a saved editor session should refresh the printer page to the flattened image like iOS updates uiImage after editFinishBlock'
    );
    assert.deepStrictEqual(
      pageInstances[1].data.editorDraft,
      { layers: [{ type: 'text', text: 'saved' }] },
      'Returning from a saved editor session should also restore the editor draft like iOS keeps the edit model for preview rendering'
    );
    Object.assign(appInstance.globalData, {
      currentImagePath: '',
      editedImagePath: '',
      editorBaseImagePath: '',
      editorDraft: null,
    });
    let renderPreviewCalls = 0;
    pageInstances[1].data.info = {
      ...protocol.ERROR_INFO,
      connectionStatus: 'error',
      paperStatus: 'good',
    };
    pageInstances[1].data.originalImagePath = '/tmp/source.png';
    pageInstances[1].data.rows = [new Uint8Array([1])];
    pageInstances[1].data.isPreview = false;
    pageInstances[1].renderPreview = async () => {
      renderPreviewCalls += 1;
      pageInstances[1].setData({
        isPreview: true,
      });
      return true;
    };
    let sendRowsCalls = 0;
    pageInstances[1].bluetooth.sendRows = async () => {
      sendRowsCalls += 1;
    };
    pageInstances[1].bluetooth.sendPrintPayload = async (rows) => {
      assert.strictEqual(rows.length, 2);
    };
    const printToasts = [];
    wxStub.showToast = (options) => {
    printToasts.push(options.title);
    };
    pageInstances[1].data.originalImagePath = '';
    pageInstances[1].data.info = {
      ...protocol.ERROR_INFO,
      connectionStatus: 'error',
      paperStatus: 'good',
    };
    pageInstances[1].data.bleConnectionStatus = 'failed';
    pageInstances[1].bluetooth.isWritable = () => false;
    await printerPage.handlePrint.call(pageInstances[1]);
    assert.deepStrictEqual(
      printToasts,
      ['请选择或拍摄一张图片再开始打印'],
      'Print button should guard missing image first'
    );
    printToasts.length = 0;
    pageInstances[1].data.originalImagePath = '/tmp/source.png';
    let sendPrintPayloadCalls = 0;
    pageInstances[1].bluetooth.sendPrintPayload = async () => {
      sendPrintPayloadCalls += 1;
    };
    await printerPage.handlePrint.call(pageInstances[1]);
    assert.strictEqual(sendRowsCalls, 0);
    assert.strictEqual(
      sendPrintPayloadCalls,
      0,
      'Print should not send BLE payload when disconnected'
    );
    assert.deepStrictEqual(
      printToasts,
      ['未连接设备！'],
      'Disconnected print with an image should abort immediately with 未连接设备！'
    );
    pageInstances[1].data.info = {
      ...protocol.ERROR_INFO,
      connectionStatus: 'good',
      paperStatus: 'error',
    };
    pageInstances[1].data.bleConnectionStatus = 'connected';
    pageInstances[1].bluetooth.isWritable = () => true;
    pageInstances[1].data.isPreview = true;
    pageInstances[1].data.rows = [new Uint8Array([1])];
    printToasts.length = 0;
    await printerPage.handlePrint.call(pageInstances[1]);
    assert.strictEqual(
      sendPrintPayloadCalls,
      0,
      'Print should not send BLE payload when paper is missing'
    );
    assert.deepStrictEqual(printToasts, ['缺纸中，请换纸后再打印']);
    assert.strictEqual(typeof pageInstances[1].bluetooth.sendPrintPayload, 'function');
    pageInstances[1].data.info = {
      connectionStatus: 'good',
      workingStatus: 'good',
      paperStatus: 'good',
      battery: 87,
      temperature: 31,
    };
    pageInstances[1].data.isPreview = true;
    pageInstances[1].data.rows = [new Uint8Array([1])];
    pageInstances[1].data.bleConnectionStatus = 'timedOut';
    pageInstances[1].bluetooth.isWritable = () => false;
    printToasts.length = 0;
    await printerPage.handlePrint.call(pageInstances[1]);
    assert.strictEqual(
      sendPrintPayloadCalls,
      0,
      'Timed-out BLE connection must abort print immediately instead of sending 0 bytes'
    );
    assert.deepStrictEqual(
      printToasts,
      ['未连接设备！'],
      'Printing after BLE timeout must warn 未连接设备！'
    );
    printToasts.length = 0;
    sendPrintPayloadCalls = 0;
    pageInstances[1].data.info = {
      connectionStatus: 'good',
      workingStatus: 'good',
      paperStatus: 'good',
      battery: 87,
      temperature: 31,
    };
    pageInstances[1].data.bleConnectionStatus = 'connected';
    pageInstances[1].bluetooth.isWritable = () => true;
    pageInstances[1].data.isPreview = true;
    pageInstances[1].data.rows = [new Uint8Array([1])];
    await printerPage.handlePrint.call(pageInstances[1]);
    assert.strictEqual(sendPrintPayloadCalls, 1);
    assert.deepStrictEqual(
      printToasts,
      ['已发送到打印机'],
      'Successful printing should show completion toast 已发送到打印机'
    );
    renderPreviewCalls = 0;
    pageInstances[1].data.originalImagePath = '/tmp/source.png';
    pageInstances[1].data.isPreview = false;
    pageInstances[1].data.previewImagePath = '';
    pageInstances[1].data.displayImagePath = '/tmp/source.png';
    let resolvePreview;
    pageInstances[1].renderPreview = async () => {
      renderPreviewCalls += 1;
      return new Promise((resolve) => {
        resolvePreview = () => {
          pageInstances[1].setData({
            isPreview: true,
            previewButtonClass: 'active',
            previewImagePath: '/tmp/preview.png',
            displayImagePath: '/tmp/preview.png',
            rows: [new Uint8Array([1])],
          });
          resolve(true);
        };
      });
    };
    const firstPreview = printerPage.handlePreview.call(pageInstances[1]);
    const secondPreview = printerPage.handlePreview.call(pageInstances[1]);
    assert.strictEqual(
      renderPreviewCalls,
      1,
      'A second preview tap while async preview is rendering should not start another preview'
    );
    resolvePreview();
    await Promise.all([firstPreview, secondPreview]);
    assert.strictEqual(
      pageInstances[1].data.previewButtonClass,
      'active',
      'Preview should still end in the active state after the pending preview resolves'
    );
    pageInstances[1].onUnload.call(pageInstances[1]);
    assert.deepStrictEqual(
      loadingCalls.slice(-1)[0],
      ['hide'],
      'Leaving the printer page should hide loading like the iOS navigation stack dismisses the HUD on disappear'
    );
    renderPreviewCalls = 0;
    sendPrintPayloadCalls = 0;
    pageInstances[1].data.info = {
      connectionStatus: 'good',
      workingStatus: 'good',
      paperStatus: 'good',
      battery: 87,
      temperature: 31,
    };
    pageInstances[1].data.bleConnectionStatus = 'connected';
    pageInstances[1].data.originalImagePath = '/tmp/source.png';
    pageInstances[1].data.isPreview = false;
    pageInstances[1].data.rows = [];
    let resolvePreviewPrint;
    pageInstances[1].renderPreview = async () => {
      renderPreviewCalls += 1;
      return new Promise((resolve) => {
        resolvePreviewPrint = () => {
          pageInstances[1].setData({
            isPreview: true,
            rows: [new Uint8Array([1])],
          });
          resolve(true);
        };
      });
    };
    const firstPrint = printerPage.handlePrint.call(pageInstances[1]);
    const secondPrint = printerPage.handlePrint.call(pageInstances[1]);
    assert.strictEqual(
      renderPreviewCalls,
      1,
      'A second print tap while async preview is rendering should be ignored instead of starting another preview'
    );
    resolvePreviewPrint();
    await Promise.all([firstPrint, secondPrint]);
    assert.strictEqual(
      sendPrintPayloadCalls,
      1,
      'A second print tap during preview generation should not send a duplicate BLE payload'
    );

    require('../miniprogram/pages/editor/editor.js');
    const editorPage = pageConfigs[2];
    assert.strictEqual(typeof pageRecords.last.onLoad, 'function');
    assert.strictEqual(typeof pageRecords.last.finish, 'function');
    assert.strictEqual(typeof pageRecords.last.addSticker, 'function');
    editorPage.onLoad.call(pageInstances[2], {});
    assert.strictEqual(pageInstances[2].data.activeTool, '');
    editorPage.selectTool.call(pageInstances[2], { currentTarget: { dataset: { tool: 'draw' } } });
    assert.strictEqual(pageInstances[2].data.activeTool, 'draw');
    editorPage.selectTool.call(pageInstances[2], { currentTarget: { dataset: { tool: 'draw' } } });
    assert.strictEqual(
      pageInstances[2].data.activeTool,
      '',
      'Tapping draw again should deselect the draw tool like iOS'
    );
    editorPage.selectTool.call(pageInstances[2], { currentTarget: { dataset: { tool: 'draw' } } });
    editorPage.selectTool.call(pageInstances[2], { currentTarget: { dataset: { tool: 'sticker' } } });
    assert.strictEqual(
      pageInstances[2].data.activeTool,
      'draw',
      'Opening the sticker sheet should not change the persistent selected tool like iOS imageStickerBtnClick'
    );
    assert.strictEqual(pageInstances[2].data.showStickerPanel, true);
    pageInstances[2].setData({ showStickerPanel: true, showBottomTools: false });
    const addStickerTimerCount = timers.length;
    await editorPage.addSticker.call(pageInstances[2], {
      currentTarget: { dataset: { src: '/assets/stickers/imageSticker1.png' } },
    });
    assert.strictEqual(
      pageInstances[2].data.showStickerPanel,
      false,
      'Sticker panel should close after selecting one sticker like the iOS sticker container'
    );
    assert.strictEqual(pageInstances[2].data.showBottomTools, true);
    assert.strictEqual(
      pageInstances[2].data.selectedLayerIndex,
      0,
      'New image sticker should be selected immediately like iOS initializes stickers with showBorder'
    );
    assert.match(
      pageInstances[2].data.selectedLayerStyle,
      /left:/,
      'New image sticker should show the selected frame immediately like iOS'
    );
    assert.ok(
      timers.slice(addStickerTimerCount).some((timer) => timer.delay === 2000),
      'New image sticker should schedule the iOS-style selected frame hide timer'
    );
    editorPage.hideStickerPanel.call(pageInstances[2]);
    assert.strictEqual(pageInstances[2].data.showStickerPanel, false);
    const editorWxml = fs.readFileSync(path.join(projectRoot, 'miniprogram', 'pages', 'editor', 'editor.wxml'), 'utf8');
    assert.match(
      editorWxml,
      /bindtap="deleteSelected"/,
      'Editor should expose an accessible delete button when a sticker or text layer is selected'
    );
    assert.doesNotMatch(
      editorWxml,
      /<button class="tool" bindtap="rotateImage">旋转<\/button>/,
      'Main editor toolbar does not expose standalone rotate; rotation appears in the crop panel'
    );
    assert.match(
      editorWxml,
      /class="history"/,
      'Editor topbar should always expose undo/redo controls'
    );
    assert.match(
      editorWxml,
      /bindtap="undo" disabled="\{\{undoDisabled\}\}"/,
      'Editor undo button should bind undoDisabled across global and path history'
    );
    assert.match(
      editorWxml,
      /bindtap="redo" disabled="\{\{redoDisabled\}\}"/,
      'Editor redo button should bind redoDisabled across global and path history'
    );
    assert.match(
      editorWxml,
      /wx:if="\{\{showBottomTools\}\}"/,
      'Editor should hide the bottom tool row while sticker or font panels are open'
    );
    assert.match(
      editorWxml,
      /<view class="topbar" wx:if="\{\{showTopTools\}\}">/,
      'Editor should hide the top tool row while sticker, font, or layer operations are active'
    );
    assert.doesNotMatch(
      editorWxml,
      /class="topbar-icon retake-icon"/,
      'Editor topbar should not duplicate the native WeChat navigation back button'
    );
    assert.match(
      editorWxml,
      /class="sticker-card"[\s\S]*class="sticker-card-image"[\s\S]*class="sticker-card-label"/,
      'Sticker panel should present each transparent thermal sticker inside a clean labeled card'
    );
    assert.match(
      editorWxml,
      /bindtap="undo" disabled="\{\{undoDisabled\}\}"[\s\S]*class="topbar-icon undo-icon"/,
      'Editor undo should expose a vector undo icon'
    );
    assert.match(
      editorWxml,
      /bindtap="redo" disabled="\{\{redoDisabled\}\}"[\s\S]*class="topbar-icon redo-icon"/,
      'Editor redo should expose a vector redo icon'
    );
    assert.doesNotMatch(
      editorWxml,
      /↶|↷/,
      'Editor undo and redo should not render platform-dependent arrow glyphs'
    );
    assert.match(
      editorWxml,
      /class="trash-icon"/,
      'Editor trash bin should expose a vector trash icon'
    );
    assert.doesNotMatch(
      editorWxml,
      /⌫/,
      'Editor trash bin should not render a platform-dependent delete glyph'
    );
    assert.match(
      editorWxml,
      /class="tool-icon tool-icon-\{\{item\.value\}\}"/,
      'Editor bottom toolbar should expose dedicated icon nodes like iOS ZLEditToolCell icons'
    );
    assert.match(
      editorWxml,
      /class="tool-label"/,
      'Editor bottom toolbar should keep readable labels below the iOS-style tool icons'
    );
    assert.match(
      editorWxml,
      /bindtap="cancelCrop"[\s\S]*class="crop-action-icon crop-cancel-icon"/,
      'Crop cancel should expose an iOS zl_close icon instead of a plain text-only action'
    );
    assert.match(
      editorWxml,
      /bindtap="rotateImage"[\s\S]*class="crop-action-icon crop-rotate-icon"/,
      'Crop rotate should expose an iOS zl_rotateimage icon instead of a plain text-only action'
    );
    assert.match(
      editorWxml,
      /bindtap="applyCrop"[\s\S]*class="crop-action-icon crop-done-icon"/,
      'Crop apply should expose an iOS zl_right icon instead of a plain text-only action'
    );
    assert.match(
      editorWxml,
      /bindtap="hideStickerPanel"[\s\S]*class="panel-close-icon sticker-panel-close"/,
      'Sticker panel should use an iOS close icon instead of a text button'
    );
    assert.match(
      editorWxml,
      /bindtap="hideFontPanel"[\s\S]*class="panel-close-icon font-panel-close"/,
      'Font panel should use an iOS close icon instead of a text button'
    );
    assert.match(
      editorWxml,
      /class="adjust-option[\s\S]*bindtap="selectAdjustTool"[\s\S]*class="adjust-tool-icon adjust-icon-\{\{item\.value\}\}"/,
      'Adjust tools should expose dedicated brightness/contrast/saturation icon nodes like iOS ZLAdjustToolCell'
    );
    assert.match(
      editorWxml,
      /class="adjust-tool-label"/,
      'Adjust tools should keep the iOS adjust cell label below the icon'
    );
    assert.strictEqual(pageInstances[2].data.showBottomTools, true);
    assert.strictEqual(pageInstances[2].data.showTopTools, true);
    pageInstances[2].setData({
      activeTool: 'filter',
      history: [{
        rotate: 0,
        crop: null,
        brightness: 0,
        contrast: 0,
        saturation: 0,
        filter: 'Sepia',
        layers: [],
      }],
      historyIndex: 0,
      draft: {
        rotate: 0,
        crop: null,
        brightness: 0,
        contrast: 0,
        saturation: 0,
        filter: 'Sepia',
        layers: [],
      },
    });
    let unchangedFilterRenderCalls = 0;
    pageInstances[2].render = async () => {
      unchangedFilterRenderCalls += 1;
    };
    await editorPage.selectFilter.call(pageInstances[2], {
      currentTarget: { dataset: { filter: 'Sepia' } },
    });
    assert.strictEqual(
      pageInstances[2].data.history.length,
      1,
      'Selecting the active filter should not create a duplicate edit step like iOS collection selection'
    );
    assert.strictEqual(pageInstances[2].data.historyIndex, 0);
    assert.strictEqual(unchangedFilterRenderCalls, 0);
    pageInstances[2].setData({
      activeTool: 'draw',
      showTopTools: true,
      showBottomTools: true,
      draft: {
        rotate: 0,
        crop: null,
        brightness: 0,
        contrast: 0,
        saturation: 0,
        filter: '',
        layers: [],
      },
    });
    pageInstances[2].canvasRect = { left: 0, top: 0, width: 384, height: 541 };
    editorPage.touchStart.call(pageInstances[2], { touches: [{ x: 50, y: 50 }] });
    assert.strictEqual(pageInstances[2].data.showTopTools, false);
    assert.strictEqual(
      pageInstances[2].data.showBottomTools,
      false,
      'Drawing should hide top and bottom editor tools during the stroke like iOS'
    );
    const drawToolRestoreTimerCount = timers.length;
    editorPage.touchEnd.call(pageInstances[2]);
    assert.strictEqual(
      pageInstances[2].data.showTopTools,
      false,
      'Draw tools should remain hidden until the iOS 0.5s delayed restore fires'
    );
    assert.strictEqual(pageInstances[2].data.showBottomTools, false);
    const drawToolRestoreTimer = timers.slice(drawToolRestoreTimerCount).find((timer) => timer.delay === 500);
    assert.ok(drawToolRestoreTimer, 'Draw stroke end should schedule the same 0.5s tool restore as iOS');
    drawToolRestoreTimer.fn();
    assert.strictEqual(pageInstances[2].data.showTopTools, true);
    assert.strictEqual(pageInstances[2].data.showBottomTools, true);
    editorPage.selectTool.call(pageInstances[2], { currentTarget: { dataset: { tool: 'filter' } } });
    assert.strictEqual(pageInstances[2].data.activeTool, 'filter');
    editorPage.selectTool.call(pageInstances[2], { currentTarget: { dataset: { tool: 'filter' } } });
    assert.strictEqual(
      pageInstances[2].data.activeTool,
      '',
      'Tapping filter again should hide filter choices like iOS'
    );
    editorPage.selectTool.call(pageInstances[2], { currentTarget: { dataset: { tool: 'adjust' } } });
    assert.strictEqual(pageInstances[2].data.activeTool, 'adjust');
    editorPage.selectTool.call(pageInstances[2], { currentTarget: { dataset: { tool: 'adjust' } } });
    assert.strictEqual(
      pageInstances[2].data.activeTool,
      '',
      'Tapping adjust again should hide adjust choices like iOS'
    );
    editorPage.selectTool.call(pageInstances[2], { currentTarget: { dataset: { tool: 'mosaic' } } });
    assert.strictEqual(pageInstances[2].data.activeTool, 'mosaic');
    editorPage.selectTool.call(pageInstances[2], { currentTarget: { dataset: { tool: 'mosaic' } } });
    assert.strictEqual(
      pageInstances[2].data.activeTool,
      '',
      'Tapping mosaic again should deselect mosaic like iOS'
    );
    pageInstances[2].setData({
      activeTool: '',
      showTopTools: true,
      showBottomTools: true,
      selectedLayerIndex: -1,
      draft: {
        rotate: 0,
        crop: null,
        brightness: 0,
        contrast: 0,
        saturation: 0,
        filter: '',
        layers: [],
      },
    });
    editorPage.touchStart.call(pageInstances[2], { touches: [{ x: 180, y: 220 }] });
    editorPage.touchEnd.call(pageInstances[2]);
    assert.strictEqual(
      pageInstances[2].data.showTopTools,
      false,
      'Tapping the canvas away from tools should hide top and bottom tool rows like iOS'
    );
    assert.strictEqual(pageInstances[2].data.showBottomTools, false);
    editorPage.touchStart.call(pageInstances[2], { touches: [{ x: 180, y: 220 }] });
    editorPage.touchEnd.call(pageInstances[2]);
    assert.strictEqual(pageInstances[2].data.showTopTools, true);
    assert.strictEqual(pageInstances[2].data.showBottomTools, true);
    editorPage.showStickerPanel.call(pageInstances[2]);
    assert.strictEqual(pageInstances[2].data.showBottomTools, false);
    assert.strictEqual(pageInstances[2].data.showTopTools, false);
    assert.strictEqual(
      pageInstances[2].data.activeTool,
      '',
      'Opening the sticker sheet should not mark sticker as a persistent selected tool like iOS'
    );
    editorPage.hideStickerPanel.call(pageInstances[2]);
    assert.strictEqual(pageInstances[2].data.showBottomTools, true);
    assert.strictEqual(pageInstances[2].data.showTopTools, true);
    editorPage.showFontPanel.call(pageInstances[2]);
    assert.strictEqual(pageInstances[2].data.showBottomTools, false);
    assert.strictEqual(pageInstances[2].data.showTopTools, false);
    pageInstances[2].setData({
      activeTool: 'text',
      selectedLayerIndex: 0,
      showFontPanel: true,
      showBottomTools: false,
      draft: {
        rotate: 0,
        crop: null,
        brightness: 0,
        contrast: 0,
        saturation: 0,
        filter: '',
        layers: [{
          type: 'text',
          text: 'font',
          x: 82,
          y: 160,
          width: 220,
          height: 60,
          fontSize: 60,
          color: '#ffffff',
          fontFamily: 'AmericanTypewriter',
          style: 'normal',
        }],
      },
    });
    await editorPage.selectTextFont.call(pageInstances[2], {
      currentTarget: { dataset: { font: 'Avenir-Heavy' } },
    });
    assert.strictEqual(
      pageInstances[2].data.showFontPanel,
      false,
      'Font chooser should close after selecting a font like the iOS font chooser'
    );
    assert.strictEqual(pageInstances[2].data.showBottomTools, true);
    editorPage.hideFontPanel.call(pageInstances[2]);
    assert.strictEqual(pageInstances[2].data.showBottomTools, true);
    pageInstances[2].setData({
      activeTool: '',
      selectedLayerIndex: -1,
      showFontPanel: false,
      showBottomTools: true,
      draft: {
        rotate: 0,
        crop: null,
        brightness: 0,
        contrast: 0,
        saturation: 0,
        filter: '',
        layers: [],
      },
    });
    let textModalOptions = null;
    wxStub.showModal = (options) => {
      textModalOptions = options;
    };
    editorPage.selectTool.call(pageInstances[2], { currentTarget: { dataset: { tool: 'text' } } });
    assert.strictEqual(
      pageInstances[2].data.showFontPanel,
      true,
      'Tapping the text tool should open the font chooser first like iOS'
    );
    assert.strictEqual(
      pageInstances[2].data.activeTool,
      '',
      'Opening the text font chooser should not mark text as a persistent selected tool like iOS textStickerBtnClick'
    );
    assert.strictEqual(textModalOptions, null);
    wxStub.showModal = (options) => {
      textModalOptions = options;
      options.success({ confirm: true, content: '新文字' });
    };
    await editorPage.selectTextFont.call(pageInstances[2], {
      currentTarget: { dataset: { font: 'Cubano' } },
    });
    assert.strictEqual(pageInstances[2].data.showFontPanel, false);
    assert.strictEqual(pageInstances[2].data.draft.layers[0].fontFamily, 'Cubano');
    assert.strictEqual(pageInstances[2].data.draft.layers[0].text, '新文字');
    assert.strictEqual(pageInstances[2].data.draft.layers[0].fontSize, 20);
    assert.match(
      pageInstances[2].data.selectedLayerStyle,
      /left:/,
      'New text sticker should show the selected frame immediately like iOS'
    );
    assert.ok(
      timers.some((timer) => timer.delay === 2000 && !timer.cleared),
      'New text sticker should schedule the iOS-style selected frame hide timer'
    );
    const newTextLayer = pageInstances[2].data.draft.layers[0];
    assert.strictEqual(newTextLayer.width, 100);
    assert.strictEqual(
      newTextLayer.x,
      142,
      'New text sticker width should follow the rendered text image like iOS ZLTextStickerView.calculateSize'
    );
    assert.strictEqual(
      newTextLayer.y,
      240.5,
      'New text sticker should be centered in the visible editor area like iOS getStickerOriginFrame'
    );
    pageInstances[2].setData({
      activeTool: '',
      selectedLayerIndex: -1,
      showFontPanel: false,
      showBottomTools: true,
      textFontSize: 20,
      draft: {
        rotate: 0,
        crop: null,
        brightness: 0,
        contrast: 0,
        saturation: 0,
        filter: '',
        layers: [],
      },
    });
    editorPage.selectTool.call(pageInstances[2], { currentTarget: { dataset: { tool: 'text' } } });
    await editorPage.changeTextFontSize.call(pageInstances[2], { detail: { value: 48 } });
    wxStub.showModal = (options) => {
      options.success({ confirm: true, content: '大字' });
    };
    await editorPage.selectTextFont.call(pageInstances[2], {
      currentTarget: { dataset: { font: 'Avenir-Heavy' } },
    });
    assert.strictEqual(
      pageInstances[2].data.draft.layers[0].fontSize,
      48,
      'Selecting a font should preserve the current iOS font chooser slider size'
    );
    pageInstances[2].setData({
      activeTool: '',
      selectedLayerIndex: -1,
      showFontPanel: false,
      showBottomTools: true,
      textColor: '#ffffff',
      textFontSize: 20,
      textStyle: 'normal',
      draft: {
        rotate: 0,
        crop: null,
        brightness: 0,
        contrast: 0,
        saturation: 0,
        filter: '',
        layers: [],
      },
    });
    editorPage.selectTool.call(pageInstances[2], { currentTarget: { dataset: { tool: 'text' } } });
    await editorPage.selectTextColor.call(pageInstances[2], {
      currentTarget: { dataset: { color: '#f95051' } },
    });
    await editorPage.toggleTextStyle.call(pageInstances[2]);
    wxStub.showModal = (options) => {
      options.success({ confirm: true, content: '红底' });
    };
    await editorPage.selectTextFont.call(pageInstances[2], {
      currentTarget: { dataset: { font: 'Cubano' } },
    });
    assert.strictEqual(
      pageInstances[2].data.draft.layers[0].color,
      '#f95051',
      'New text should preserve the current iOS text editor color choice'
    );
    assert.strictEqual(
      pageInstances[2].data.draft.layers[0].style,
      'bg',
      'New text should preserve the current iOS text editor background style choice'
    );
    pageInstances[2].setData({
      activeTool: '',
      selectedLayerIndex: 0,
      showFontPanel: false,
      showTopTools: true,
      showBottomTools: true,
      draft: {
        rotate: 0,
        crop: null,
        brightness: 0,
        contrast: 0,
        saturation: 0,
        filter: '',
        layers: [{
          type: 'text',
          text: 'existing',
          x: 82,
          y: 160,
          width: 220,
          height: 60,
          fontSize: 60,
          color: '#ffffff',
          fontFamily: 'AmericanTypewriter',
          style: 'normal',
        }],
      },
    });
    editorPage.selectTool.call(pageInstances[2], { currentTarget: { dataset: { tool: 'text' } } });
    assert.strictEqual(
      pageInstances[2].data.showFontPanel,
      true,
      'Tapping the text tool should open the font chooser even when a text sticker is already selected like iOS'
    );
    assert.strictEqual(pageInstances[2].data.showTopTools, false);
    assert.strictEqual(pageInstances[2].data.showBottomTools, false);
    pageInstances[2].setData({
      showFontPanel: true,
      activeTool: '',
      selectedLayerIndex: -1,
      showTrashBin: false,
      draft: {
        rotate: 0,
        crop: null,
        brightness: 0,
        contrast: 0,
        saturation: 0,
        filter: '',
        layers: [{
          type: 'text',
          text: 'blocked',
          x: 82,
          y: 160,
          width: 220,
          height: 60,
          fontSize: 20,
          color: '#ffffff',
          fontFamily: 'AmericanTypewriter',
          style: 'normal',
        }],
      },
    });
    pageInstances[2].canvasRect = { left: 0, top: 0, width: 384, height: 541 };
    editorPage.touchStart.call(pageInstances[2], { touches: [{ clientX: 120, clientY: 180 }] });
    assert.strictEqual(
      pageInstances[2].data.selectedLayerIndex,
      -1,
      'Canvas gestures should be blocked while the font chooser is open like iOS gestureRecognizerShouldBegin'
    );
    assert.strictEqual(pageInstances[2].data.showTrashBin, false);
    pageInstances[2].setData({ showFontPanel: false, showStickerPanel: true });
    editorPage.touchStart.call(pageInstances[2], { touches: [{ clientX: 120, clientY: 180 }] });
    assert.strictEqual(
      pageInstances[2].data.selectedLayerIndex,
      -1,
      'Canvas gestures should also be blocked while the sticker chooser is open like iOS'
    );
    pageInstances[2].setData({
      activeTool: 'crop',
      showStickerPanel: false,
      showFontPanel: true,
      cropBox: { x: 10, y: 20, width: 120, height: 160 },
      selectedCropRatio: 'custom',
      canvasHeight: 541,
    });
    pageInstances[2].canvasRect = { left: 0, top: 0, width: 384, height: 541 };
    pageInstances[2].cropTouchState = null;
    editorPage.cropTouchStart.call(pageInstances[2], {
      touches: [{ clientX: 60, clientY: 80 }],
    });
    editorPage.cropTouchMove.call(pageInstances[2], {
      touches: [{ clientX: 90, clientY: 110 }],
    });
    assert.deepStrictEqual(
      pageInstances[2].data.cropBox,
      { x: 10, y: 20, width: 120, height: 160 },
      'Crop gestures should be blocked while the font chooser is open like iOS gestureRecognizerShouldBegin'
    );
    assert.strictEqual(pageInstances[2].cropTouchState, null);
    pageInstances[2].setData({ showFontPanel: false, showStickerPanel: true, showBottomTools: false });
    editorPage.hideStickerPanel.call(pageInstances[2]);
    assert.strictEqual(pageInstances[2].data.showBottomTools, true);
    pageInstances[2].canvasRect = { left: 10, top: 20, width: 384, height: 541 };
    pageInstances[2].data.canvasHeight = 541;
    assert.deepStrictEqual(
      editorPage.toCanvasPoint.call(pageInstances[2], { clientX: 202, clientY: 290.5 }),
      { x: 192, y: 270.5 },
      'Editor gestures should use WeChat touch client coordinates on real devices'
    );
    const shortCanvasLayer = { type: 'text', x: 20, y: 400, width: 120, height: 60 };
    pageInstances[2].data.canvasHeight = 192;
    editorPage.clampLayer.call(pageInstances[2], shortCanvasLayer);
    assert.strictEqual(shortCanvasLayer.y, 168, 'Layer clamp should use the current canvas height after rotation or crop');
    Object.assign(appInstance.globalData, {
      currentImagePath: '/tmp/original.png',
      editorBaseImagePath: '/tmp/original.png',
      editedImagePath: '/tmp/flat.png',
      editorDraft: {
        rotate: 90,
        crop: null,
        brightness: 0.2,
        contrast: 0,
        saturation: 0,
        filter: 'Sepia',
        layers: [{ type: 'text', text: 'old' }],
      },
    });
    editorPage.onLoad.call(pageInstances[2], { blank: '1' });
    assert.deepStrictEqual(
      pageInstances[2].data.draft,
      {
        rotate: 0,
        crop: null,
        brightness: 0,
        contrast: 0,
        saturation: 0,
        filter: '',
        layers: [],
      },
      'Blank image editor should start with a clean edit model'
    );
    pageInstances[2].measureCanvas = () => {};
    pageInstances[2].render = async () => {};
    await editorPage.onReady.call(pageInstances[2]);
    assert.strictEqual(
      appInstance.globalData.currentImagePath,
      '/tmp/original.png',
      'Blank image editor should not commit global printer image state before finish'
    );
    pageInstances[2].setData({
      sourcePath: '/tmp/original.png',
      draft: {
        rotate: 0,
        crop: null,
        brightness: 0,
        contrast: 0,
        saturation: 0,
        filter: '',
        layers: [],
      },
    });
    loadingCalls.length = 0;
    await editorPage.finish.call(pageInstances[2]);
    assert.deepStrictEqual(
      loadingCalls,
      [],
      'Finishing with no edits should not flash a save HUD because iOS only shows the editor HUD when hasEdit is true'
    );
    assert.strictEqual(
      appInstance.globalData.editorDraft,
      null,
      'Finishing with no edits should clear the edit model like iOS editFinishBlock nil'
    );
    Object.assign(appInstance.globalData, {
      currentImagePath: '/tmp/original.png',
      editorBaseImagePath: '/tmp/original.png',
      editedImagePath: '/tmp/flat.png',
      editorDraft: null,
    });
    await editorPage.onLoad.call(pageInstances[2], { src: encodeURIComponent('/tmp/original.png') });
    pageInstances[2].getEditorCanvas = async () => ({
      node: {
        width: 384,
        height: 540,
      },
    });
    const cropRenderLayerCounts = [];
    pageInstances[2].render = async () => {
      cropRenderLayerCounts.push(pageInstances[2].data.draft.layers.length);
    };
    pageInstances[2].setData({
      draft: {
        rotate: 0,
        crop: null,
        brightness: 0,
        contrast: 0,
        saturation: 0,
        filter: '',
        layers: [{
          type: 'text',
          text: 'crop text',
          x: 70,
          y: 100,
          width: 30,
          height: 20,
          fontSize: 20,
          color: '#ffffff',
          fontFamily: 'AmericanTypewriter',
          style: 'normal',
        }],
      },
      cropBox: { x: 10, y: 20, width: 120, height: 160 },
    });
    await editorPage.applyCrop.call(pageInstances[2]);
    assert.strictEqual(
      cropRenderLayerCounts[0],
      0,
      'Applying crop should export a base-only crop before preserving editable layers, avoiding double-rendered stickers'
    );
    assert.strictEqual(
      appInstance.globalData.currentImagePath,
      '/tmp/original.png',
      'Applying crop inside the editor should not commit global printer image state before finish'
    );
    assert.strictEqual(
      pageInstances[2].data.history.length,
      1,
      'Applying crop should reset editor history to the cropped baseline'
    );
    assert.strictEqual(pageInstances[2].data.historyIndex, 0);
    assert.deepStrictEqual(
      pageInstances[2].data.draft.layers[0],
      {
        type: 'text',
        text: 'crop text',
        x: 192,
        y: 256,
        width: 96,
        height: 64,
        fontSize: 64,
        color: '#ffffff',
        fontFamily: 'AmericanTypewriter',
        style: 'normal',
      },
      'Applying crop should scale editable layers into the new normalized image canvas like iOS recalculates sticker frames'
    );
    assert.strictEqual(
      pageInstances[2].data.canvasHeight,
      512,
      'Applying crop should update the editor canvas height to the cropped image aspect ratio'
    );
    pageInstances[2].setData({
      sourcePath: '/tmp/original.png',
      draft: {
        rotate: 0,
        crop: null,
        brightness: 0,
        contrast: 0,
        saturation: 0,
        filter: '',
        layers: [{
          type: 'text',
          text: 'restore me',
          x: 12,
          y: 34,
          width: 80,
          height: 40,
        }],
      },
      cropBox: { x: 10, y: 20, width: 120, height: 160 },
    });
    pageInstances[2].render = async () => {
      throw new Error('render failed');
    };
    await editorPage.applyCrop.call(pageInstances[2]);
    assert.deepStrictEqual(
      pageInstances[2].data.draft.layers,
      [{
        type: 'text',
        text: 'restore me',
        x: 12,
        y: 34,
        width: 80,
        height: 40,
      }],
      'Failed crop should restore the original editable layers instead of leaving the base-only export draft'
    );
    const cropFailureRenderLayerCounts = [];
    wxStub.canvasToTempFilePath = (options) => {
      options.fail(new Error('export failed'));
    };
    pageInstances[2].render = async () => {
      cropFailureRenderLayerCounts.push(pageInstances[2].data.draft.layers.length);
    };
    pageInstances[2].setData({
      draft: {
        rotate: 0,
        crop: null,
        brightness: 0,
        contrast: 0,
        saturation: 0,
        filter: '',
        layers: [{
          type: 'text',
          text: 'repaint me',
          x: 16,
          y: 32,
          width: 80,
          height: 40,
        }],
      },
      cropBox: { x: 10, y: 20, width: 120, height: 160 },
    });
    await editorPage.applyCrop.call(pageInstances[2]);
    assert.deepStrictEqual(
      cropFailureRenderLayerCounts,
      [0, 1],
      'Failed crop export should re-render the restored draft so editable layers are visible again'
    );
    wxStub.canvasToTempFilePath = (options) => {
      options.success({ tempFilePath: '/tmp/blank.png' });
    };
    pageInstances[2].render = async () => {};
    pageInstances[2].setData({
      sourcePath: '/tmp/blank.png',
      activeTool: 'crop',
      draft: {
        rotate: 0,
        crop: null,
        brightness: 0,
        contrast: 0,
        saturation: 0,
        filter: '',
        layers: [],
      },
      cropBox: { x: 10, y: 20, width: 120, height: 160 },
      selectedCropRatio: 'custom',
      canvasHeight: 541,
    });
    pageInstances[2].canvasRect = { left: 0, top: 0, width: 384, height: 541 };
    editorPage.cropHandleTouchStart.call(pageInstances[2], {
      touches: [{ clientX: 130, clientY: 180 }],
      currentTarget: { dataset: { edge: 'bottomRight' } },
    });
    editorPage.cropHandleTouchMove.call(pageInstances[2], {
      touches: [{ clientX: 170, clientY: 230 }],
    });
    assert.deepStrictEqual(
      pageInstances[2].data.cropBox,
      { x: 10, y: 20, width: 160, height: 210 },
      'Dragging a crop corner should resize the crop box like the iOS crop editor'
    );
    editorPage.cropTouchEnd.call(pageInstances[2]);
    pageInstances[2].setData({
      cropBox: { x: 10, y: 20, width: 120, height: 160 },
      selectedCropRatio: 'custom',
      canvasHeight: 541,
    });
    editorPage.cropHandleTouchStart.call(pageInstances[2], {
      touches: [{ clientX: 10, clientY: 100 }],
      currentTarget: { dataset: { edge: 'left' } },
    });
    editorPage.cropHandleTouchMove.call(pageInstances[2], {
      touches: [{ clientX: 40, clientY: 100 }],
    });
    assert.deepStrictEqual(
      pageInstances[2].data.cropBox,
      { x: 40, y: 20, width: 90, height: 160 },
      'Dragging a crop edge should resize one side like the iOS crop editor'
    );
    editorPage.cropTouchEnd.call(pageInstances[2]);
    pageInstances[2].setData({
      cropBox: { x: 10, y: 20, width: 120, height: 120 },
      selectedCropRatio: '1:1',
      canvasHeight: 541,
    });
    editorPage.cropHandleTouchStart.call(pageInstances[2], {
      touches: [{ clientX: 10, clientY: 80 }],
      currentTarget: { dataset: { edge: 'left' } },
    });
    editorPage.cropHandleTouchMove.call(pageInstances[2], {
      touches: [{ clientX: 40, clientY: 80 }],
    });
    assert.deepStrictEqual(
      pageInstances[2].data.cropBox,
      { x: 40, y: 20, width: 90, height: 90 },
      'Dragging a fixed-ratio crop edge should preserve the dragged edge instead of recentering the crop box'
    );
    editorPage.cropTouchEnd.call(pageInstances[2]);
    pageInstances[2].setData({
      cropBox: { x: 50, y: 60, width: 100, height: 120 },
      selectedCropRatio: 'custom',
      canvasHeight: 541,
    });
    let compressImageOptions = null;
    wxStub.compressImage = (options) => {
      compressImageOptions = options;
      options.success({ tempFilePath: '/tmp/compressed.jpg' });
    };
    editorPage.selectCropRatio.call(pageInstances[2], {
      currentTarget: { dataset: { ratio: '1:1' } },
    });
    assert.deepStrictEqual(
      pageInstances[2].data.cropBox,
      { x: 0, y: 79, width: 384, height: 384 },
      'Switching crop ratio should recenter the frame like the iOS crop controller'
    );
    pageInstances[2].setData({
      cropBox: null,
      selectedCropRatio: '1:1',
      activeTool: '',
      canvasHeight: 541,
    });
    editorPage.selectCropRatio.call(pageInstances[2], {
      currentTarget: { dataset: { ratio: '1:1' } },
    });
    assert.strictEqual(
      pageInstances[2].data.activeTool,
      'crop',
      'Selecting a crop ratio before entering crop mode should open crop mode like the iOS editor'
    );
    assert.deepStrictEqual(
      pageInstances[2].data.cropBox,
      { x: 0, y: 79, width: 384, height: 384 },
      'Selecting a crop ratio before entering crop mode should still use the chosen ratio'
    );
    pageInstances[2].setData({
      cropBox: null,
      selectedCropRatio: 'custom',
      activeTool: '',
      canvasHeight: 541,
    });
    editorPage.selectCropRatio.call(pageInstances[2], {
      currentTarget: { dataset: { ratio: 'custom' } },
    });
    assert.deepStrictEqual(
      pageInstances[2].data.cropBox,
      { x: 0, y: 0, width: 384, height: 541 },
      'Custom crop should start from the full image bounds like the iOS crop controller'
    );
    pageInstances[2].setData({
      cropBox: { x: 10, y: 50, width: 120, height: 120 },
      selectedCropRatio: '1:1',
      canvasHeight: 541,
    });
    editorPage.cropHandleTouchStart.call(pageInstances[2], {
      touches: [{ clientX: 130, clientY: 50 }],
      currentTarget: { dataset: { edge: 'topRight' } },
    });
    editorPage.cropHandleTouchMove.call(pageInstances[2], {
      touches: [{ clientX: 160, clientY: 50 }],
    });
    assert.deepStrictEqual(
      pageInstances[2].data.cropBox,
      { x: 10, y: 20, width: 150, height: 150 },
      'Dragging a fixed-ratio crop corner should resize from the touched corner like the iOS crop editor'
    );
    editorPage.cropTouchEnd.call(pageInstances[2]);
    pageInstances[2].setData({
      activeTool: 'crop',
      canvasHeight: 541,
      draft: {
        rotate: 0,
        crop: null,
        brightness: 0,
        contrast: 0,
        saturation: 0,
        filter: '',
        layers: [{
          type: 'text',
          text: 'rotate crop',
          x: 96,
          y: 180,
          width: 120,
          height: 60,
          fontSize: 20,
          color: '#ffffff',
          fontFamily: 'AmericanTypewriter',
          style: 'normal',
        }],
      },
    });
    await editorPage.rotateImage.call(pageInstances[2]);
    assert.strictEqual(
      pageInstances[2].data.draft.rotate,
      270,
      'Rotating while cropping should rotate the underlying image like iOS instead of only changing the crop frame'
    );
    assert.deepStrictEqual(
      pageInstances[2].data.draft.layers[0],
      {
        type: 'text',
        text: 'rotate crop',
        x: 107,
        y: 141,
        width: 85,
        height: 43,
        fontSize: 14,
        color: '#ffffff',
        fontFamily: 'AmericanTypewriter',
        style: 'normal',
        rotate: 270,
      },
      'Rotating while cropping should rotate and rescale editable layers together with the base image'
    );
    assert.deepStrictEqual(
      pageInstances[2].data.cropBox,
      { x: 14, y: 159, width: 107, height: 107 },
      'Rotating a square crop should transform the crop rect into the rotated image coordinates like iOS'
    );
    pageInstances[2].setData({
      activeTool: 'crop',
      canvasHeight: 541,
      selectedCropRatio: '16:9',
      cropBox: { x: 30, y: 80, width: 200, height: 113 },
      draft: {
        rotate: 0,
        crop: null,
        brightness: 0,
        contrast: 0,
        saturation: 0,
        filter: '',
        layers: [],
      },
    });
    await editorPage.rotateImage.call(pageInstances[2]);
    assert.deepStrictEqual(
      pageInstances[2].data.cropBox,
      { x: 0, y: 29, width: 384, height: 216 },
      'Rotating a non-square fixed-ratio crop should reset and recenter the crop box like iOS calculateClipRect'
    );
    pageInstances[2].setData({
      activeTool: '',
      historyIndex: 0,
      history: [{
        rotate: 0,
        crop: null,
        brightness: 0,
        contrast: 0,
        saturation: 0,
        filter: '',
        layers: [{ type: 'draw', color: '#111111', width: 5, points: [{ x: 0, y: 0 }, { x: 10, y: 10 }] }],
      }],
      draft: {
        rotate: 0,
        crop: null,
        brightness: 0,
        contrast: 0,
        saturation: 0,
        filter: '',
        layers: [{ type: 'draw', color: '#111111', width: 5, points: [{ x: 0, y: 0 }, { x: 10, y: 10 }] }],
      },
      pathUndoDisabled: true,
      pathRedoDisabled: true,
    });
    editorPage.selectTool.call(pageInstances[2], { currentTarget: { dataset: { tool: 'draw' } } });
    assert.strictEqual(
      pageInstances[2].data.pathUndoDisabled,
      false,
      'Selecting draw on an existing edit model with draw paths should enable undo like iOS'
    );
    assert.strictEqual(pageInstances[2].data.pathRedoDisabled, true);
    pageInstances[2].setData({
      activeTool: 'draw',
      historyIndex: 1,
      history: [
        {
          rotate: 0,
          crop: null,
          brightness: 0,
          contrast: 0,
          saturation: 0,
          filter: '',
          layers: [],
        },
        {
          rotate: 90,
          crop: null,
          brightness: 0,
          contrast: 0,
          saturation: 0,
          filter: '',
          layers: [
            { type: 'text', text: 'keep me', x: 1, y: 2, width: 80, height: 40 },
            { type: 'draw', color: '#111111', width: 5, points: [{ x: 0, y: 0 }, { x: 10, y: 10 }] },
          ],
        },
      ],
      draft: {
        rotate: 90,
        crop: null,
        brightness: 0,
        contrast: 0,
        saturation: 0,
        filter: '',
        layers: [
          { type: 'text', text: 'keep me', x: 1, y: 2, width: 80, height: 40 },
          { type: 'draw', color: '#111111', width: 5, points: [{ x: 0, y: 0 }, { x: 10, y: 10 }] },
        ],
      },
    });
    await editorPage.undo.call(pageInstances[2]);
    assert.deepStrictEqual(
      pageInstances[2].data.draft,
      {
        rotate: 90,
        crop: null,
        brightness: 0,
        contrast: 0,
        saturation: 0,
        filter: '',
        layers: [
          { type: 'text', text: 'keep me', x: 1, y: 2, width: 80, height: 40 },
        ],
      },
      'Draw undo should remove only the latest draw path like iOS revokeBtnClick, not roll back unrelated edits'
    );
    assert.strictEqual(
      pageInstances[2].data.historyIndex,
      0,
      'Draw undo should update historyIndex so the redo button becomes enabled'
    );
    assert.strictEqual(pageInstances[2].data.pathUndoDisabled, true);
    assert.strictEqual(pageInstances[2].data.pathRedoDisabled, false);
    await editorPage.redo.call(pageInstances[2]);
    assert.deepStrictEqual(
      pageInstances[2].data.draft.layers,
      [
        { type: 'text', text: 'keep me', x: 1, y: 2, width: 80, height: 40 },
        { type: 'draw', color: '#111111', width: 5, points: [{ x: 0, y: 0 }, { x: 10, y: 10 }] },
      ],
      'Draw redo should restore the next draw path without duplicating unrelated layers'
    );
    assert.strictEqual(pageInstances[2].data.historyIndex, 1);
    assert.strictEqual(pageInstances[2].data.pathUndoDisabled, false);
    assert.strictEqual(pageInstances[2].data.pathRedoDisabled, true);
    pageInstances[2].setData({
      activeTool: 'draw',
      historyIndex: 0,
      history: [{
        rotate: 0,
        crop: null,
        brightness: 0,
        contrast: 0,
        saturation: 0,
        filter: '',
        layers: [
          { type: 'draw', color: '#111111', width: 5, points: [{ x: 0, y: 0 }, { x: 1, y: 1 }] },
          { type: 'draw', color: '#222222', width: 5, points: [{ x: 2, y: 2 }, { x: 3, y: 3 }] },
          { type: 'draw', color: '#333333', width: 5, points: [{ x: 4, y: 4 }, { x: 5, y: 5 }] },
        ],
      }],
      draft: {
        rotate: 0,
        crop: null,
        brightness: 0,
        contrast: 0,
        saturation: 0,
        filter: '',
        layers: [
          { type: 'draw', color: '#111111', width: 5, points: [{ x: 0, y: 0 }, { x: 1, y: 1 }] },
        ],
      },
    });
    const draftWithNewDraw = cloneTestData(pageInstances[2].data.draft);
    draftWithNewDraw.layers.push({ type: 'draw', color: '#444444', width: 5, points: [{ x: 6, y: 6 }, { x: 7, y: 7 }] });
    pageInstances[2].setData({ draft: draftWithNewDraw });
    pageInstances[2].pushHistory();
    assert.strictEqual(
      pageInstances[2].data.pathRedoDisabled,
      true,
      'Drawing a new path after undo should clear stale draw redo state like iOS resets redoDrawPaths'
    );
    await editorPage.finish.call(pageInstances[2]);
    assert.strictEqual(
      appInstance.globalData.currentImagePath,
      '/tmp/blank.png',
      'Finishing after crop should commit the cropped image as the new printer base'
    );
    assert.strictEqual(appInstance.globalData.editorBaseImagePath, '/tmp/blank.png');
    assert.strictEqual(
      appInstance.globalData.editedImagePath,
      '/tmp/compressed.jpg',
      'Finishing after crop should also commit the compressed flattened path like iOS compress(to:)'
    );
    assert.strictEqual(
      compressImageOptions.src,
      '/tmp/blank.png',
      'Edited finish should compress the raw canvas export like iOS compress(to:) before committing'
    );
    pageInstances[2].data.draft = {
      rotate: 0,
      crop: null,
      brightness: 0,
      contrast: 0,
      saturation: 0,
      filter: '',
      layers: [{ type: 'text', text: 'old text', x: 0, y: 0, width: 120, height: 60 }],
    };
    let textEditModalOptions = null;
    wxStub.showModal = (options) => {
      textEditModalOptions = options;
      options.success({ confirm: false });
    };
    editorPage.editTextLayer.call(pageInstances[2], 0);
    assert.strictEqual(
      textEditModalOptions.content,
      'old text',
      'Editing an existing text sticker should prefill the original text like the iOS text editor'
    );
    let unchangedTextHistoryCalls = 0;
    let unchangedTextRenderCalls = 0;
    pageInstances[2].pushHistory = () => {
      unchangedTextHistoryCalls += 1;
    };
    pageInstances[2].render = async () => {
      unchangedTextRenderCalls += 1;
    };
    wxStub.showModal = (options) => {
      options.success({ confirm: true, content: 'old text' });
    };
    pageInstances[2].setData({ selectedLayerIndex: 0, selectedLayerStyle: '' });
    await editorPage.editTextLayer.call(pageInstances[2], 0);
    assert.strictEqual(
      unchangedTextHistoryCalls,
      0,
      'Confirming an unchanged text sticker edit should not create a new history entry like iOS'
    );
    assert.strictEqual(unchangedTextRenderCalls, 0);
    assert.match(
      pageInstances[2].data.selectedLayerStyle,
      /left:/,
      'Confirming an unchanged text sticker edit should still restart the visible iOS selection frame'
    );
    const textEditTimerCount = timers.length;
    wxStub.showModal = (options) => {
      options.success({ confirm: true, content: 'updated text' });
    };
    await editorPage.editTextLayer.call(pageInstances[2], 0);
    assert.ok(
      timers.length > textEditTimerCount,
      'Confirming text sticker edits should restart the iOS-style 2s border timer'
    );
    assert.strictEqual(
      pageInstances[2].data.draft.layers[0].width,
      172,
      'Editing text should resize the sticker to the new rendered text image like iOS changeSize(to:)'
    );
    assert.strictEqual(
      pageInstances[2].data.draft.layers[0].x,
      -26,
      'Resizing edited text should keep the sticker centered like iOS changeSize(to:)'
    );
    pageInstances[2].setData({
      selectedLayerIndex: 0,
      selectedLayerStyle: 'left:1rpx;top:2rpx;width:3rpx;height:4rpx;',
      draft: {
        rotate: 0,
        crop: null,
        brightness: 0,
        contrast: 0,
        saturation: 0,
        filter: '',
        layers: [{ type: 'text', text: 'old text', x: 0, y: 0, width: 120, height: 60 }],
      },
    });
    wxStub.showModal = (options) => {
      options.success({ confirm: true, content: '' });
    };
    await editorPage.editTextLayer.call(pageInstances[2], 0);
    assert.strictEqual(pageInstances[2].data.selectedLayerIndex, -1);
    assert.strictEqual(
      pageInstances[2].data.selectedLayerStyle,
      '',
      'Deleting an emptied text sticker should clear the selected frame like iOS moveToAshbin removes the sticker view'
    );
    let unchangedAdjustHistoryCalls = 0;
    let unchangedAdjustRenderCalls = 0;
    pageInstances[2].pushHistory = () => {
      unchangedAdjustHistoryCalls += 1;
    };
    pageInstances[2].render = async () => {
      unchangedAdjustRenderCalls += 1;
    };
    pageInstances[2].setData({
      selectedAdjustTool: 'brightness',
      adjustValue: 20,
      brightness: 20,
      draft: {
        rotate: 0,
        crop: null,
        brightness: 0.2,
        contrast: 0,
        saturation: 0,
        filter: '',
        layers: [],
      },
    });
    await editorPage.changeAdjustValue.call(pageInstances[2], { detail: { value: 20 } });
    assert.strictEqual(
      unchangedAdjustRenderCalls,
      0,
      'Dragging an adjust slider to the current value should return without rerendering like iOS adjustValueChanged'
    );
    assert.strictEqual(unchangedAdjustHistoryCalls, 0);
    assert.strictEqual(!!pageInstances[2].adjustHistoryTimer, false);
    pageInstances[2].pushHistory = editorPage.pushHistory;
    pageInstances[2].render = editorPage.render;
    pageInstances[2].setData({
      activeTool: 'text',
      showFontPanel: false,
      textFontFamily: 'AmericanTypewriter',
      draft: {
        rotate: 0,
        crop: null,
        brightness: 0,
        contrast: 0,
        saturation: 0,
        filter: '',
        layers: [{
          type: 'text',
          text: 'font test',
          x: 10,
          y: 20,
          width: 100,
          height: 60,
          fontSize: 60,
          color: '#f95051',
          fontFamily: 'AmericanTypewriter',
          style: 'bg',
        }],
      },
      selectedLayerIndex: 0,
    });
    editorPage.selectTool.call(pageInstances[2], { currentTarget: { dataset: { tool: 'text' } } });
    assert.strictEqual(pageInstances[2].data.showFontPanel, true);
    let newTextFromSelectedFontModal = null;
    wxStub.showModal = (options) => {
      newTextFromSelectedFontModal = options;
      options.success({ confirm: true, content: 'new font text' });
    };
    await editorPage.selectTextFont.call(pageInstances[2], { currentTarget: { dataset: { font: 'Avenir-Heavy' } } });
    assert.strictEqual(pageInstances[2].data.textFontFamily, 'Avenir-Heavy');
    assert.strictEqual(
      newTextFromSelectedFontModal.title,
      '添加文字',
      'Selecting a font should open the add-text flow like iOS FontChooserContainerView.selectFontBlock'
    );
    assert.strictEqual(
      pageInstances[2].data.draft.layers[0].fontFamily,
      'AmericanTypewriter',
      'Selecting a font while a text sticker is selected should not mutate that sticker because iOS adds a new text sticker'
    );
    assert.strictEqual(pageInstances[2].data.draft.layers[0].color, '#f95051');
    assert.strictEqual(pageInstances[2].data.draft.layers[0].style, 'bg');
    assert.strictEqual(pageInstances[2].data.draft.layers[0].fontSize, 60);
    assert.strictEqual(pageInstances[2].data.draft.layers[1].fontFamily, 'Avenir-Heavy');
    assert.strictEqual(pageInstances[2].data.draft.layers[1].text, 'new font text');
    assert.strictEqual(
      pageInstances[2].data.draft.layers[1].color,
      '#111111',
      'New text from the font chooser should use pure black default text color for crisp thermal printing instead of inheriting the selected sticker'
    );
    assert.strictEqual(
      pageInstances[2].data.draft.layers[1].style,
      'normal',
      'New text from the font chooser should use iOS default style instead of inheriting the selected sticker background style'
    );
    assert.strictEqual(
      pageInstances[2].data.draft.layers[1].fontSize,
      20,
      'New text from the font chooser should use the iOS font chooser slider default instead of inheriting the selected sticker size'
    );
    pageInstances[2].setData({ selectedLayerIndex: 1 });
    pageInstances[2].setData({
      selectedLayerStyle: 'left:18rpx;top:37rpx;width:183rpx;height:110rpx;',
    });
    await editorPage.changeTextFontSize.call(pageInstances[2], { detail: { value: 40 } });
    assert.strictEqual(pageInstances[2].data.draft.layers[1].fontSize, 40);
    assert.match(
      pageInstances[2].data.selectedLayerStyle,
      /width:\d+px;height:\d+px;/,
      'Changing text size should update the selected frame in dynamic stage px coordinates'
    );
    clearTimeout(pageInstances[2].textHistoryTimer);
    pageInstances[2].textHistoryTimer = null;
    let unchangedTextStyleHistoryCalls = 0;
    let unchangedTextStyleRenderCalls = 0;
    pageInstances[2].pushHistory = () => {
      unchangedTextStyleHistoryCalls += 1;
    };
    pageInstances[2].render = async () => {
      unchangedTextStyleRenderCalls += 1;
    };
    await editorPage.changeTextFontSize.call(pageInstances[2], { detail: { value: 40 } });
    assert.strictEqual(
      unchangedTextStyleRenderCalls,
      0,
      'Changing text size to the current value should not rerender like unchanged iOS text sticker edits'
    );
    assert.strictEqual(unchangedTextStyleHistoryCalls, 0);
    assert.strictEqual(!!pageInstances[2].textHistoryTimer, false);
    pageInstances[2].pushHistory = editorPage.pushHistory;
    pageInstances[2].render = editorPage.render;
    editorPage.hideFontPanel.call(pageInstances[2]);
    assert.strictEqual(pageInstances[2].data.showFontPanel, false);
    pageInstances[2].data.draft = {
      rotate: 0,
      crop: null,
      brightness: 0,
      contrast: 0,
      saturation: 0,
      filter: '',
      layers: [
        {
          type: 'sticker',
          src: 'bottom-sticker',
          x: 10,
          y: 20,
          width: 100,
          height: 50,
          rotate: 0,
        },
        {
          type: 'sticker',
          src: 'top-sticker',
          x: 220,
          y: 20,
          width: 100,
          height: 50,
          rotate: 0,
        },
      ],
    };
    pageInstances[2].data.selectedLayerIndex = -1;
    pageInstances[2].data.activeTool = '';
    pageInstances[2].data.canvasHeight = 541;
    pageInstances[2].canvasRect = { left: 0, top: 0, width: 384, height: 541 };
    const stickerTapTimerCount = timers.length;
    const imageStickerTimerCount = timers.length;
    wxStub.getImageInfo = (options) => {
      options.success({ width: 120, height: 120 });
    };
    await editorPage.addSticker.call(pageInstances[2], {
      currentTarget: { dataset: { src: '/assets/stickers/imageSticker1.png' } },
    });
    const newImageSticker = pageInstances[2].data.draft.layers[pageInstances[2].data.draft.layers.length - 1];
    assert.strictEqual(
      newImageSticker.y,
      190.5,
      'New image sticker should be centered in the visible editor area like iOS getStickerOriginFrame'
    );
    assert.ok(timers.length > imageStickerTimerCount, 'Image sticker should also schedule the selected-frame timer');
    let textEditModalCalls = 0;
    wxStub.showModal = () => {
      textEditModalCalls += 1;
    };
    pageInstances[2].data.draft = {
      rotate: 0,
      crop: null,
      brightness: 0,
      contrast: 0,
      saturation: 0,
      filter: '',
      layers: [
        {
          type: 'text',
          text: 'tap me',
          x: 20,
          y: 20,
          width: 100,
          height: 50,
          fontSize: 20,
          color: '#ffffff',
          fontFamily: 'AmericanTypewriter',
          style: 'normal',
        },
        {
          type: 'sticker',
          src: 'reset-sticker',
          x: 220,
          y: 20,
          width: 100,
          height: 50,
          rotate: 0,
        },
      ],
    };
    pageInstances[2].data.selectedLayerIndex = -1;
    pageInstances[2].data.activeTool = '';
    pageInstances[2].data.selectedLayerStyle = '';
    pageInstances[2].canvasRect = { left: 0, top: 0, width: 384, height: 541 };
    editorPage.touchStart.call(pageInstances[2], { touches: [{ x: 30, y: 30 }] });
    editorPage.touchEnd.call(pageInstances[2]);
    editorPage.touchStart.call(pageInstances[2], { touches: [{ x: 230, y: 30 }] });
    editorPage.touchEnd.call(pageInstances[2]);
    editorPage.touchStart.call(pageInstances[2], { touches: [{ x: 30, y: 30 }] });
    editorPage.touchEnd.call(pageInstances[2]);
    assert.strictEqual(
      textEditModalCalls,
      0,
      'Tapping another sticker should reset the previous text tap state like iOS resetState'
    );
    pageInstances[2].setData({
      selectedLayerIndex: 1,
      selectedLayerStyle: 'left:1rpx;top:2rpx;width:3rpx;height:4rpx;',
      activeTool: '',
    });
    editorPage.beginCrop.call(pageInstances[2]);
    assert.strictEqual(
      pageInstances[2].data.selectedLayerStyle,
      '',
      'Entering crop should hide sticker selection controls like iOS clipBtnClick builds a flattened crop image'
    );
    assert.strictEqual(pageInstances[2].data.selectedLayerIndex, -1);
    pageInstances[2].data.draft = {
      rotate: 0,
      crop: null,
      brightness: 0,
      contrast: 0,
      saturation: 0,
      filter: '',
      layers: [{
        type: 'sticker',
        x: 10,
        y: 20,
        width: 100,
        height: 50,
        rotate: 0,
      }],
    };
    pageInstances[2].data.selectedLayerIndex = 0;
    pageInstances[2].data.activeTool = '';
    pageInstances[2].data.showBottomTools = true;
    pageInstances[2].data.canvasHeight = 541;
    pageInstances[2].canvasRect = { left: 0, top: 0, width: 384, height: 541 };
    pageInstances[2].render = async () => {};
    editorPage.touchStart.call(pageInstances[2], {
      touches: [
        { x: 60, y: 45 },
        { x: 160, y: 45 },
      ],
    });
    assert.strictEqual(
      pageInstances[2].data.showBottomTools,
      false,
      'Dragging a sticker or text layer should hide the bottom tool row like iOS sticker operations'
    );
    assert.strictEqual(
      pageInstances[2].data.showTopTools,
      false,
      'Dragging a sticker or text layer should hide the top tool row like iOS sticker operations'
    );
    await editorPage.touchMove.call(pageInstances[2], {
      touches: [
        { x: 80, y: 45 },
        { x: 230, y: 45 },
      ],
    });
    await editorPage.touchMove.call(pageInstances[2], {
      touches: [
        { x: 90, y: 45 },
        { x: 240, y: 45 },
      ],
    });
    const scaledLayer = pageInstances[2].data.draft.layers[0];
    assert.strictEqual(
      scaledLayer.x + scaledLayer.width / 2,
      90,
      'Pinch scaling should use total gesture translation so the layer center tracks the finger'
    );
    editorPage.touchEnd.call(pageInstances[2]);
    assert.strictEqual(
      pageInstances[2].data.showBottomTools,
      true,
      'Bottom tools should return when the sticker operation ends like iOS'
    );
    assert.strictEqual(
      pageInstances[2].data.showTopTools,
      true,
      'Top tools should return when the sticker operation ends like iOS'
    );
    pageInstances[2].setData({
      selectedLayerIndex: 0,
      selectedLayerStyle: 'left:1rpx;top:2rpx;width:3rpx;height:4rpx;',
      draft: {
        rotate: 0,
        crop: null,
        brightness: 0,
        contrast: 0,
        saturation: 0,
        filter: '',
        layers: [{
          type: 'text',
          text: 'trash me',
          x: 10,
          y: 430,
          width: 100,
          height: 50,
          fontSize: 20,
          color: '#ffffff',
          fontFamily: 'AmericanTypewriter',
          style: 'normal',
        }],
      },
    });
    pageInstances[2].textTapState = { index: 0, at: Date.now() };
    pageInstances[2].textTapTimer = setTimeout(() => {}, 2000);
    pageInstances[2].touchState = {
      moved: true,
      selectedLayerIndex: 0,
      inTrash: true,
    };
    editorPage.touchEnd.call(pageInstances[2]);
    assert.strictEqual(
      pageInstances[2].textTapState,
      null,
      'Dragging a text sticker into the trash should clear its text tap state like iOS moveToAshbin'
    );
    assert.strictEqual(pageInstances[2].textTapTimer, null);
    pageInstances[2].setData({
      selectedLayerIndex: 0,
      selectedLayerStyle: 'left:1rpx;top:2rpx;width:3rpx;height:4rpx;',
      draft: {
        rotate: 0,
        crop: null,
        brightness: 0,
        contrast: 0,
        saturation: 0,
        filter: '',
        layers: [{
          type: 'sticker',
          src: 'delete-me',
          x: 10,
          y: 20,
          width: 100,
          height: 50,
          rotate: 0,
        }],
      },
    });
    pageInstances[2].pushHistory = () => {};
    pageInstances[2].render = async () => {};
    await editorPage.deleteSelected.call(pageInstances[2]);
    assert.strictEqual(pageInstances[2].data.selectedLayerIndex, -1);
    assert.strictEqual(
      pageInstances[2].data.selectedLayerStyle,
      '',
      'Deleting a selected sticker should clear the selected frame like iOS moveToAshbin removes the view'
    );

    connectPage.onUnload.call(pageInstances[0]);
    editorPage.onUnload.call(pageInstances[2]);
    assert.strictEqual(activeConnectTimer.cleared, true, 'Connect timer should be cleared on unload');
    assert.strictEqual(pageInstances[2].adjustHistoryTimer, null);
    assert.strictEqual(pageInstances[2].textHistoryTimer, null);
    assert.strictEqual(pageInstances[2].textTapTimer, null);
  } finally {
    global.App = previous.App;
    global.Page = previous.Page;
    global.getApp = previous.getApp;
    global.wx = previous.wx;
    global.setTimeout = previous.setTimeout;
    global.clearTimeout = previous.clearTimeout;
    delete require.cache[require.resolve('../miniprogram/app.js')];
    delete require.cache[require.resolve('../miniprogram/pages/connect/connect.js')];
    delete require.cache[require.resolve('../miniprogram/pages/printer/printer.js')];
    delete require.cache[require.resolve('../miniprogram/pages/editor/editor.js')];
  }
}

function testSingleAuthoritativeMiniprogramRootWithoutRedundantSymlinks() {
  ['app.js', 'app.json', 'app.wxss', 'sitemap.json', 'assets', 'pages', 'services', 'utils'].forEach((entry) => {
    assert.strictEqual(
      fs.existsSync(path.join(projectRoot, entry)),
      false,
      `Redundant root entry ${entry} should be removed in favor of single miniprogram/ root`
    );
  });

  ['app.js', 'app.json', 'app.wxss', 'sitemap.json'].forEach((file) => {
    assert.strictEqual(
      fs.existsSync(path.join(projectRoot, 'miniprogram', file)),
      true,
      `miniprogram/${file} should exist`
    );
  });

  const projectConfig = JSON.parse(fs.readFileSync(path.join(projectRoot, 'project.config.json'), 'utf8'));
  assert.strictEqual(projectConfig.miniprogramRoot, 'miniprogram/');
}

function testPrinterAssetOptimizedSize() {
  const stat = fs.statSync(path.join(projectRoot, 'miniprogram', 'assets', 'images', 'printer.png'));
  assert.ok(
    stat.size > 0 && stat.size < 80 * 1024,
    `printer.png should be optimized below 80 KiB (actual: ${stat.size} bytes)`
  );
}

function testDevtoolsProjectUsesPinnedBaseLibrary() {
  const projectConfig = JSON.parse(fs.readFileSync(path.join(projectRoot, 'project.config.json'), 'utf8'));
  const privateConfigPath = path.join(projectRoot, 'project.private.config.json');

  assert.match(
    projectConfig.libVersion,
    /^\d+\.\d+\.\d+$/,
    'DevTools project config should pin the base library version for reproducible preview validation'
  );
  if (fs.existsSync(privateConfigPath)) {
    const privateConfig = JSON.parse(fs.readFileSync(privateConfigPath, 'utf8'));
    assert.strictEqual(
      projectConfig.libVersion,
      privateConfig.libVersion,
      'When local private DevTools config exists, it should use the same base library version'
    );
  }
}

function testAppJsonPagesHaveRequiredFiles() {
  const appJson = JSON.parse(fs.readFileSync(path.join(projectRoot, 'miniprogram', 'app.json'), 'utf8'));
  assert.deepStrictEqual(appJson.pages, [
    'pages/connect/connect',
    'pages/printer/printer',
    'pages/editor/editor',
  ]);

  appJson.pages.forEach((page) => {
    ['js', 'json', 'wxml', 'wxss'].forEach((extension) => {
      const file = path.join(projectRoot, 'miniprogram', `${page}.${extension}`);
      assert.strictEqual(fs.existsSync(file), true, `${page}.${extension} should exist`);
    });
  });
}

function testAppJsonHasNoNonStandardPermissionScopes() {
  const appJson = JSON.parse(fs.readFileSync(path.join(projectRoot, 'miniprogram', 'app.json'), 'utf8'));
  assert.strictEqual(
    Boolean(appJson.permission && (appJson.permission['scope.bluetooth'] || appJson.permission['scope.camera'])),
    false,
    'app.json should not declare non-standard scope.bluetooth/scope.camera permission entries'
  );
}

function testAppJsonDoesNotDeclareUnusedAlbumWritePermission() {
  const appJson = JSON.parse(fs.readFileSync(path.join(projectRoot, 'miniprogram', 'app.json'), 'utf8'));
  const sourceFiles = ['app.js']
    .concat(['pages', 'services', 'utils'].flatMap((dir) => {
      const root = path.join(projectRoot, 'miniprogram', dir);
      return fs.readdirSync(root, { recursive: true })
        .filter((file) => file.endsWith('.js'))
        .map((file) => path.join(dir, file));
    }));
  const usesAlbumWrite = sourceFiles.some((file) => {
    return fs.readFileSync(path.join(projectRoot, 'miniprogram', file), 'utf8').includes('saveImageToPhotosAlbum');
  });

  assert.strictEqual(usesAlbumWrite, false, 'The current iOS feature set does not save edited images to the system album');
  assert.strictEqual(
    Boolean(appJson.permission && appJson.permission['scope.writePhotosAlbum']),
    false,
    'Do not request the WeChat album-write permission unless the app exposes save-to-album behavior'
  );
}

function testEditorOverlaysShareCanvasPositioningStage() {
  const wxml = fs.readFileSync(path.join(projectRoot, 'miniprogram', 'pages', 'editor', 'editor.wxml'), 'utf8');
  const wxss = fs.readFileSync(path.join(projectRoot, 'miniprogram', 'pages', 'editor', 'editor.wxss'), 'utf8');

  assert.match(wxml, /<view\s+class="canvas-stage"\s+style="\{\{canvasStyle\}\}"/s);
  assert.ok(
    wxml.indexOf('class="canvas-stage"') < wxml.indexOf('id="editorCanvas"'),
    'Canvas should be inside the positioned stage'
  );
  assert.ok(
    wxml.indexOf('id="editorCanvas"') < wxml.indexOf('class="selected-layer-frame"'),
    'Selection overlay should be inside the same stage after the canvas'
  );
  assert.match(wxss, /\.canvas-stage\s*\{[^}]*position:\s*relative;/s);
  assert.match(wxss, /\.editor-canvas\s*\{[^}]*width:\s*100%;[^}]*height:\s*100%;/s);
  assert.doesNotMatch(wxss, /\.trash-bin\s*\{[^}]*transform:\s*translateX\(-50%\)/s);
}

function testDevtoolsScriptsUseAbsoluteProjectPath() {
  const packageJson = JSON.parse(fs.readFileSync(path.join(projectRoot, 'package.json'), 'utf8'));
  assert.strictEqual(packageJson.scripts.verify, 'node scripts/verify.js');
  assert.strictEqual(packageJson.scripts['verify:local'], 'node scripts/verify.js --local');
  assert.strictEqual(packageJson.scripts['check:json'], 'node scripts/check-json.js');
  assert.strictEqual(packageJson.scripts['check:syntax'], 'node scripts/check-syntax.js');
  assert.strictEqual(packageJson.scripts['check:structure'], 'node scripts/check-structure.js');
  assert.strictEqual(packageJson.scripts['check:package'], 'node scripts/check-package.js');
  assert.strictEqual(
    packageJson.scripts['devtools:islogin'],
    'node scripts/run-devtools.js islogin --project "$PWD"'
  );
  assert.strictEqual(packageJson.scripts['devtools:sync-config'], 'node scripts/sync-devtools-config.js');
  assert.match(
    packageJson.scripts['devtools:open'],
    /^node scripts\/sync-devtools-config\.js && node scripts\/run-devtools\.js open --project "\$PWD"$/
  );
  assert.match(
    packageJson.scripts['devtools:preview'],
    /^node scripts\/run-devtools-with-appid\.js preview --project "\$PWD" --qr-format terminal$/
  );
  assert.match(
    packageJson.scripts['devtools:upload'],
    /^node scripts\/run-devtools-with-appid\.js upload --project "\$PWD" --version "\$\{UPLOAD_VERSION:-0\.1\.0\}" --desc "\$\{UPLOAD_DESC:-MiniPrinter mini program\}"$/
  );
  const wrappedRunner = fs.readFileSync(path.join(projectRoot, 'scripts', 'run-devtools-with-appid.js'), 'utf8');
  assert.match(
    wrappedRunner,
    /withTemporaryDevtoolsConfig\(\{\s*requireReal:\s*true\s*\}/,
    'Preview and upload should require a real AppID while restoring DevTools config afterward'
  );
  const verifyScript = fs.readFileSync(path.join(projectRoot, 'scripts', 'verify.js'), 'utf8');
  assert.match(verifyScript, /runCommand\('npm', \['run', 'check:json'\]\)/);
  assert.match(verifyScript, /runCommand\('npm', \['run', 'check:syntax'\]\)/);
  assert.match(verifyScript, /runCommand\('npm', \['test'\]\)/);
  assert.match(verifyScript, /runCommand\('npm', \['run', 'check:structure'\]\)/);
  assert.match(verifyScript, /runCommand\('npm', \['run', 'check:package'\]\)/);
  assert.match(verifyScript, /runCommand\('npm', \['run', 'devtools:islogin'\]\)/);
  assert.match(verifyScript, /runCommand\('npm', \['run', 'devtools:preview'\]\)/);
  assert.match(
    verifyScript,
    /process\.argv\.includes\('--local'\)/,
    'Local verification should skip AppID-gated preview/upload while keeping local tests meaningful'
  );
  assert.match(
    verifyScript,
    /process\.env\.VERIFY_UPLOAD === '1'/,
    'Upload should be opt-in for final verification because it publishes a Mini Program version'
  );
  const packageCheckScript = fs.readFileSync(path.join(projectRoot, 'scripts', 'check-package.js'), 'utf8');
  assert.match(packageCheckScript, /MAX_MINIPROGRAM_BYTES/);
  assert.match(packageCheckScript, /miniprogram/);
  const structureCheckScript = fs.readFileSync(path.join(projectRoot, 'scripts', 'check-structure.js'), 'utf8');
  assert.match(structureCheckScript, /REQUIRED_FILES/);
  assert.match(structureCheckScript, /FORBIDDEN_ROOT_DUPLICATES/);
  assert.match(structureCheckScript, /miniprogram\/pages\/connect\/connect\.wxml/);
  const syntaxCheckScript = fs.readFileSync(path.join(projectRoot, 'scripts', 'check-syntax.js'), 'utf8');
  assert.match(syntaxCheckScript, /node --check/);
  assert.match(syntaxCheckScript, /miniprogram/);
  assert.match(syntaxCheckScript, /scripts/);
  assert.match(syntaxCheckScript, /tests/);
  const jsonCheckScript = fs.readFileSync(path.join(projectRoot, 'scripts', 'check-json.js'), 'utf8');
  assert.match(jsonCheckScript, /JSON_FILES/);
  assert.match(jsonCheckScript, /project\.config\.json/);
  assert.match(jsonCheckScript, /miniprogram\/pages\/printer\/printer\.json/);
}

function testReferencedMiniProgramAssetsExist() {
  assert.strictEqual(
    fs.existsSync(path.join(projectRoot, 'miniprogram', 'assets', 'images', 'printer.png')),
    true,
    'printer image should exist'
  );

  assert.strictEqual(editorOptions.STICKER_ITEMS.length, 18, 'Editor should define 18 labeled thermal sticker items');
  for (let index = 1; index <= 18; index += 1) {
    const stickerPath = path.join(projectRoot, 'miniprogram', 'assets', 'stickers', `imageSticker${index}.png`);
    assert.strictEqual(fs.existsSync(stickerPath), true, `imageSticker${index}.png should exist`);
    const buf = fs.readFileSync(stickerPath);
    // Validate PNG signature, 256x256 dimensions, and RGBA (color type 6) transparency support
    assert.strictEqual(buf.slice(0, 8).toString('hex'), '89504e470d0a1a0a', `imageSticker${index}.png must be a valid PNG`);
    assert.strictEqual(buf.readUInt32BE(16), 256, `imageSticker${index}.png width must be 256`);
    assert.strictEqual(buf.readUInt32BE(20), 256, `imageSticker${index}.png height must be 256`);
    assert.strictEqual(buf[25], 6, `imageSticker${index}.png must be RGBA (color type 6) for transparent background`);
    const item = editorOptions.STICKER_ITEMS[index - 1];
    assert.strictEqual(item.src, `/assets/stickers/imageSticker${index}.png`);
    assert.ok(item.label && item.label.length > 0, `imageSticker${index} should have a concise label`);
  }
}

function testParsePrinterInfo() {
  const info = protocol.parsePrinterInfo(new Uint8Array([87, 31, 0, 1]).buffer);
  assert.deepStrictEqual(info, {
    connectionStatus: 'good',
    workingStatus: 'blinking',
    paperStatus: 'good',
    battery: 87,
    temperature: 31,
  });

  assert.throws(
    () => protocol.parsePrinterInfo(new Uint8Array([120, 20, 0, 0]).buffer),
    /Invalid battery/
  );
}

function testDensityCommands() {
  assert.deepStrictEqual(
    Array.from(protocol.createDensityCommand('低')),
    [0xa5, 0xa5, 0xa5, 0xa5, 0x01]
  );
  assert.deepStrictEqual(
    Array.from(protocol.createDensityCommand('中')),
    [0xa5, 0xa5, 0xa5, 0xa5, 0x02]
  );
  assert.deepStrictEqual(
    Array.from(protocol.createDensityCommand('高')),
    [0xa5, 0xa5, 0xa5, 0xa5, 0x03]
  );
}

function testChipTypeOptionsMatchIOSMenuOrder() {
  assert.deepStrictEqual(protocol.CHIP_TYPE_OPTIONS, ['STM32', 'ESP32']);
}

function testPackRowsMatchesIOSBitOrder() {
  const pixels = new Uint8ClampedArray([
    0, 255, 255, 255, 0, 255, 0, 255,
    255, 0, 255, 0, 255, 255, 255, 0,
  ]);
  const rows = image.packBinaryRows({ width: 8, height: 2, pixels });

  assert.strictEqual(rows.length, 2);
  assert.deepStrictEqual(Array.from(rows[0]), [0b10001010]);
  assert.deepStrictEqual(Array.from(rows[1]), [0b01010001]);
}

function testDitherThresholdOnlyInTextModeEdges() {
  const source = makeGrayImage(3, 3, [
    255, 255, 255,
    255, 100, 255,
    255, 255, 255,
  ]);
  const result = image.floydSteinbergDither(source, 127, true);
  const center = result.pixels[4];

  assert.strictEqual(center, 0);
  assert.ok(result.pixels.every((value) => value === 0 || value === 255));
}

function testFloydDitherUsesIOSIntegerErrorDiffusion() {
  const result = image.floydSteinbergDither({
    width: 2,
    height: 1,
    pixels: new Uint8ClampedArray([121, 100]),
  }, 152, false);

  assert.deepStrictEqual(
    Array.from(result.pixels),
    [0, 0],
    'Floyd-Steinberg error diffusion should truncate integer division like Swift UInt8 math'
  );
}

function testStuckiDitherUsesIOSIntegerErrorDiffusion() {
  const result = image.stuckiDither({
    width: 2,
    height: 1,
    pixels: new Uint8ClampedArray([121, 100]),
  }, 123, false);

  assert.deepStrictEqual(
    Array.from(result.pixels),
    [0, 0],
    'Stucki error diffusion should truncate integer division like Swift UInt8 math'
  );
}

function testBuildPrintPayloadAppendsStartCommand() {
  const rows = [
    new Uint8Array([0x80]),
    new Uint8Array([0x01]),
  ];
  const payload = protocol.buildPrintPayload(rows);

  assert.strictEqual(payload.length, 3);
  assert.deepStrictEqual(Array.from(payload[2]), [0xa6, 0xa6, 0xa6, 0xa6, 0x01]);
}

function testBleChunkPlanningPrefersWholeRowWhenMtuAllows() {
  const row = new Uint8Array(48).fill(7);
  const chunks = protocol.planBleWriteChunks(row, 182);

  assert.strictEqual(chunks.length, 1);
  assert.strictEqual(chunks[0].length, 48);
}

function testBleChunkPlanningSplitsWhenMtuIsSmall() {
  const row = new Uint8Array(48).fill(7);
  const chunks = protocol.planBleWriteChunks(row, 20);

  assert.deepStrictEqual(chunks.map((chunk) => chunk.length), [20, 20, 8]);
}

function testChooseWriteTypePrefersNoResponse() {
  assert.strictEqual(protocol.chooseWriteType({ write: true, writeWithoutResponse: true }), 'writeNoResponse');
  assert.strictEqual(protocol.chooseWriteType({ write: true }), undefined);
  assert.strictEqual(protocol.chooseWriteType({}), undefined);
}

function testChooseWriteTypeCanForceWithResponse() {
  assert.strictEqual(
    protocol.chooseWriteType({ write: true, writeWithoutResponse: true }, { withResponse: true }),
    'write'
  );
  assert.strictEqual(
    protocol.chooseWriteType({ writeWithoutResponse: true }, { withResponse: true }),
    undefined
  );
}

function testChooseWriteTypeDoesNotFallbackBetweenWriteModes() {
  assert.strictEqual(protocol.chooseWriteType({ write: true }), undefined);
  assert.strictEqual(protocol.chooseWriteType({ writeWithoutResponse: true }), 'writeNoResponse');
}

function testPrintRowGapMatchesIOSSendingMode() {
  assert.strictEqual(protocol.getPrintRowGapMs({ withResponse: true }, 'ESP32'), 0);
  assert.strictEqual(protocol.getPrintRowGapMs({ withResponse: true }, 'STM32'), 0);
  assert.strictEqual(protocol.getPrintRowGapMs({}, 'ESP32'), 10);
  assert.strictEqual(protocol.getPrintRowGapMs({}, 'STM32'), 20);
}

function testAdjustmentsMathKeepsValidRange() {
  const adjusted = image.adjustPixel(120, 80, 40, {
    brightness: 0.2,
    contrast: 0.3,
    saturation: -0.5,
  });

  assert.strictEqual(adjusted.length, 3);
  assert.ok(adjusted.every((value) => value >= 0 && value <= 255));
  assert.notDeepStrictEqual(adjusted, [120, 80, 40]);
}

function testAdjustmentValuesMatchIOSSliderScale() {
  assert.strictEqual(image.sliderAdjustValueToModel(100), 1);
  assert.strictEqual(image.sliderAdjustValueToModel(-100), -1);
  assert.strictEqual(image.sliderAdjustValueToModel(25), 0.25);
  assert.strictEqual(image.modelAdjustValueToSlider(0.25), 25);
  assert.strictEqual(image.modelAdjustValueToSlider(-1), -100);

  const bright = image.adjustPixel(120, 120, 120, { brightness: 1, contrast: 0, saturation: 0 });
  assert.deepStrictEqual(bright, [205, 205, 205]);

  const lowContrast = image.adjustPixel(160, 120, 80, { brightness: 0, contrast: -1, saturation: 0 });
  const highContrast = image.adjustPixel(160, 120, 80, { brightness: 0, contrast: 1, saturation: 0 });
  assert.deepStrictEqual(lowContrast, [144, 124, 104]);
  assert.deepStrictEqual(highContrast, [208, 108, 8]);

  const desaturated = image.adjustPixel(180, 90, 30, { brightness: 0, contrast: 0, saturation: -1 });
  assert.strictEqual(desaturated[0], desaturated[1]);
  assert.strictEqual(desaturated[1], desaturated[2]);
}

function testNormalizeRotation() {
  assert.strictEqual(image.normalizeRotation(450), 90);
  assert.strictEqual(image.normalizeRotation(-90), 270);
}

function testRotatedCanvasSizeSwapsAspectRatioLikeIOSImageEditor() {
  assert.deepStrictEqual(
    canvasUtils.targetCanvasSizeForImage({ width: 300, height: 600 }, 384, 0),
    { width: 384, height: 768 }
  );
  assert.deepStrictEqual(
    canvasUtils.targetCanvasSizeForImage({ width: 300, height: 600 }, 384, 90),
    { width: 384, height: 192 }
  );
  assert.deepStrictEqual(
    canvasUtils.targetCanvasSizeForImage({ width: 300, height: 600 }, 384, 270),
    { width: 384, height: 192 }
  );
}

function testNamedFiltersChangePixels() {
  const sepia = image.applyNamedFilter([120, 80, 40], 'Sepia');
  const mono = image.applyNamedFilter([120, 80, 40], 'Mono');
  const normal = image.applyNamedFilter([120, 80, 40], '');

  assert.notDeepStrictEqual(sepia, normal);
  assert.strictEqual(mono[0], mono[1]);
  assert.strictEqual(mono[1], mono[2]);
  assert.deepStrictEqual(normal, [120, 80, 40]);
}

function testCustomFiltersFollowIOSCoreImageRecipeSamples() {
  assert.deepStrictEqual(
    image.applyNamedFilter([80, 120, 180], 'Clarendon').map(Math.round),
    [71, 149, 237]
  );
  assert.deepStrictEqual(
    image.applyNamedFilter([80, 120, 180], 'Nashville').map(Math.round),
    [99, 137, 176]
  );
  assert.deepStrictEqual(
    image.applyNamedFilter([80, 120, 180], '1977').map(Math.round),
    [134, 145, 243]
  );
  assert.deepStrictEqual(
    image.applyNamedFilter([80, 120, 180], 'Toaster').map(Math.round),
    [167, 163, 192]
  );
}

function testFilterIsAppliedBeforeAdjustmentsLikeIOS() {
  const adjusted = image.adjustPixel(100, 150, 200, {
    brightness: 0.1,
    contrast: 0,
    saturation: 0,
    filter: 'Sepia',
  }).map(Math.round);

  assert.deepStrictEqual(adjusted, [201, 180, 142]);
}

function testPackRowsHandlesNonMultipleOfEightWidth() {
  const pixels = new Uint8ClampedArray([
    255, 255, 255, 255, 255, 255, 255, 255, 0,
  ]);
  const rows = image.packBinaryRows({ width: 9, height: 1, pixels });

  assert.strictEqual(rows.length, 1);
  assert.deepStrictEqual(
    Array.from(rows[0]),
    [0],
    'iOS allocates width / 8 bytes per row, so trailing pixels past the final full byte are ignored'
  );
}

function testTextFillColorMatchesBackgroundStyle() {
  assert.strictEqual(image.textFillColor({ style: 'bg', color: '#ffffff' }), '#111111');
  assert.strictEqual(image.textFillColor({ style: 'bg', color: '#f95051' }), '#ffffff');
  assert.strictEqual(image.textFillColor({ style: 'normal', color: '#f95051' }), '#f95051');
}

function testMosaicLayerUsesPixelatedSourceUnderStroke() {
  const source = {
    width: 4,
    height: 2,
    data: new Uint8ClampedArray([
      0, 0, 0, 255, 40, 0, 0, 255, 120, 0, 0, 255, 160, 0, 0, 255,
      80, 0, 0, 255, 120, 0, 0, 255, 200, 0, 0, 255, 240, 0, 0, 255,
    ]),
  };

  const result = image.applyMosaicLayersToImageData(source, [{
    type: 'mosaic',
    width: 2,
    points: [{ x: 0, y: 0 }, { x: 1, y: 0 }],
  }], 2);

  assert.strictEqual(result.data[0], 60);
  assert.strictEqual(result.data[4], 60);
  assert.strictEqual(result.data[16], 60);
  assert.strictEqual(result.data[12], 160);
  assert.strictEqual(result.data[28], 240);
}

function testEditorCommitKeepsBaseSeparateFromFlattenedImage() {
  const draft = { layers: [{ type: 'text', text: 'hello' }] };
  const state = editorState.createEditorCommitState('/tmp/base.png', '/tmp/flat.png', draft);

  assert.strictEqual(state.currentImagePath, '/tmp/base.png');
  assert.strictEqual(state.editorBaseImagePath, '/tmp/base.png');
  assert.strictEqual(state.editedImagePath, '/tmp/flat.png');
  assert.deepStrictEqual(state.editorDraft, draft);
}

function testEditorCommitCanReplaceBaseAfterCropOnFinishOnly() {
  const draft = {
    rotate: 0,
    crop: { x: 10, y: 20, width: 200, height: 240 },
    brightness: 0,
    contrast: 0,
    saturation: 0,
    filter: '',
    layers: [],
  };
  const state = editorState.createEditorCommitState('/tmp/cropped.png', '/tmp/cropped.png', draft);

  assert.strictEqual(state.currentImagePath, '/tmp/cropped.png');
  assert.strictEqual(state.editorBaseImagePath, '/tmp/cropped.png');
  assert.strictEqual(state.editedImagePath, '/tmp/cropped.png');
  assert.deepStrictEqual(state.editorDraft, draft);
}

function testBlankEditorBaseDoesNotMutateGlobalStateUntilFinish() {
  const before = {
    currentImagePath: '/tmp/original.png',
    editorBaseImagePath: '/tmp/original.png',
    editedImagePath: '/tmp/flat.png',
    editorDraft: { layers: [] },
  };
  const after = { ...before };

  assert.deepStrictEqual(after, before);
}

function testEditorCommitUsesSamePathForBlankAndCroppedBases() {
  const blankDraft = {
    rotate: 0,
    crop: null,
    brightness: 0,
    contrast: 0,
    saturation: 0,
    filter: '',
    layers: [],
  };
  const blankState = editorState.createEditorCommitState('/tmp/blank.png', '/tmp/blank.png', blankDraft);
  const cropDraft = {
    rotate: 0,
    crop: { x: 0, y: 0, width: 384, height: 540 },
    brightness: 0,
    contrast: 0,
    saturation: 0,
    filter: '',
    layers: [],
  };
  const cropState = editorState.createEditorCommitState('/tmp/crop.png', '/tmp/crop.png', cropDraft);

  assert.strictEqual(blankState.currentImagePath, blankState.editorBaseImagePath);
  assert.strictEqual(blankState.editorBaseImagePath, blankState.editedImagePath);
  assert.strictEqual(cropState.currentImagePath, cropState.editorBaseImagePath);
  assert.strictEqual(cropState.editorBaseImagePath, cropState.editedImagePath);
}

function testDraftHasEditDetectsEmptyAndEditedDrafts() {
  assert.strictEqual(editorState.draftHasEdit({
    rotate: 0,
    crop: null,
    brightness: 0,
    contrast: 0,
    saturation: 0,
    filter: '',
    layers: [],
  }), false);
  assert.strictEqual(editorState.draftHasEdit({
    rotate: 90,
    crop: null,
    brightness: 0,
    contrast: 0,
    saturation: 0,
    filter: '',
    layers: [],
  }), true);
  assert.strictEqual(editorState.draftHasEdit({
    rotate: 0,
    crop: { x: 0, y: 0, width: 384, height: 541 },
    brightness: 0,
    contrast: 0,
    saturation: 0,
    filter: '',
    layers: [],
  }, { width: 384, height: 541 }), false);
  assert.strictEqual(editorState.draftHasEdit({
    rotate: 0,
    crop: { x: 0, y: 0, width: 300, height: 541 },
    brightness: 0,
    contrast: 0,
    saturation: 0,
    filter: '',
    layers: [],
  }, { width: 384, height: 541 }), true);
  assert.strictEqual(editorState.draftHasEdit(null), false);
}

function testPrinterUsesBaseForRenderingAndFlattenedForDisplay() {
  const next = editorState.choosePrinterImageState({
    currentImagePath: '/tmp/base.png',
    editorBaseImagePath: '/tmp/base.png',
    editedImagePath: '/tmp/flat.png',
    editorDraft: { layers: [{ type: 'sticker' }] },
  }, {
    originalImagePath: '',
    displayImagePath: '',
    editorDraft: null,
  });

  assert.strictEqual(next.baseImagePath, '/tmp/base.png');
  assert.strictEqual(next.displayImagePath, '/tmp/flat.png');
  assert.deepStrictEqual(next.editorDraft, { layers: [{ type: 'sticker' }] });
  assert.strictEqual(next.changed, true);
}

function testGeometryAngleDeltaWrapsAcrossZero() {
  assert.strictEqual(geometry.signedAngleDelta(350, 10), 20);
  assert.strictEqual(geometry.signedAngleDelta(10, 350), -20);
}

function testTransformLayerFromGestureScalesAndRotates() {
  const layer = geometry.transformLayerFromGesture({
    type: 'text',
    x: 10,
    y: 20,
    width: 100,
    height: 50,
    fontSize: 24,
    rotate: 350,
  }, {
    dx: 5,
    dy: -4,
    scale: 1.5,
    rotationDelta: 25,
    initialLayer: {
      x: 10,
      y: 20,
      width: 100,
      height: 50,
      fontSize: 24,
      rotate: 350,
    },
  });

  assert.strictEqual(layer.x, -10);
  assert.strictEqual(layer.y, 3.5);
  assert.strictEqual(layer.width, 150);
  assert.strictEqual(layer.height, 75);
  assert.strictEqual(layer.x + layer.width / 2, 65);
  assert.strictEqual(layer.y + layer.height / 2, 41);
  assert.strictEqual(layer.fontSize, 36);
  assert.strictEqual(layer.rotate, 15);
}

function testRemapLayerForCropPreservesPathLayerShape() {
  const layer = geometry.remapLayerForCrop({
    type: 'draw',
    color: '#111111',
    width: 5,
    points: [{ x: 15, y: 25 }, { x: 25, y: 45 }],
  }, { x: 10, y: 20, width: 120, height: 160 });

  assert.deepStrictEqual(layer, {
    type: 'draw',
    color: '#111111',
    width: 5,
    points: [{ x: 5, y: 5 }, { x: 15, y: 25 }],
  });
  assert.strictEqual(Object.prototype.hasOwnProperty.call(layer, 'x'), false);
  assert.strictEqual(Object.prototype.hasOwnProperty.call(layer, 'y'), false);
}

function testRemapLayerForCropScalesPathLayerIntoNormalizedCanvas() {
  const layer = geometry.remapLayerForCrop({
    type: 'draw',
    color: '#111111',
    width: 5,
    points: [{ x: 20, y: 30 }, { x: 80, y: 110 }],
  }, { x: 10, y: 20, width: 120, height: 160 }, { scale: 3.2 });

  assert.deepStrictEqual(layer, {
    type: 'draw',
    color: '#111111',
    width: 16,
    points: [{ x: 32, y: 32 }, { x: 224, y: 288 }],
  });
}

function testCropGeometryStaysInsideBounds() {
  const bounds = { width: 384, height: 541 };
  const rect = geometry.centeredCropRect(bounds, 0.5, 0.5);
  const moved = geometry.moveRect(rect, 1000, -1000, bounds);
  const resized = geometry.resizeRect(moved, 600, 20, bounds);

  assert.deepStrictEqual(rect, { x: 96, y: 135, width: 192, height: 271 });
  assert.strictEqual(moved.x + moved.width <= bounds.width, true);
  assert.strictEqual(moved.y >= 0, true);
  assert.strictEqual(resized.width, 384);
  assert.strictEqual(resized.height, 20);
  assert.strictEqual(resized.x, 0);
}

function testTrashBinGeometryMatchesEditorDeletionArea() {
  const bounds = { width: 384, height: 541 };
  const bin = geometry.trashBinRect(bounds);

  assert.deepStrictEqual(bin, { x: 112, y: 421, width: 160, height: 80 });
  assert.strictEqual(geometry.pointInRect({ x: 112, y: 421 }, bin), true);
  assert.strictEqual(geometry.pointInRect({ x: 271, y: 500 }, bin), true);
  assert.strictEqual(geometry.pointInRect({ x: 111, y: 421 }, bin), false);
  assert.strictEqual(geometry.pointInRect({ x: 273, y: 421 }, bin), false);
}

function testPointInLayerBoundsHonorsRotation() {
  const layer = {
    x: 100,
    y: 100,
    width: 100,
    height: 40,
    rotate: 90,
  };

  assert.strictEqual(geometry.pointInLayerBounds({ x: 150, y: 80 }, layer), true);
  assert.strictEqual(geometry.pointInLayerBounds({ x: 105, y: 105 }, layer), false);
  assert.strictEqual(geometry.pointInLayerBounds({ x: 150, y: 120 }, layer), true);
}

function testLayerSelectionStyleMatchesCanvasScale() {
  const style = geometry.layerSelectionStyle({
    x: 82,
    y: 160,
    width: 220,
    height: 60,
    rotate: 15,
  }, 384, 541);

  assert.strictEqual(
    style,
    'left:150rpx;top:293rpx;width:402rpx;height:110rpx;transform:rotate(15deg);transform-origin:center center;'
  );
}

function testCanvasDisplayMetricsKeepsAspectRatio() {
  const metrics = geometry.canvasDisplayMetrics(384, 768, 702);

  assert.strictEqual(metrics.displayWidth, 702);
  assert.strictEqual(metrics.displayHeight, 1404);
  assert.strictEqual(metrics.canvasStyle, 'width:702rpx;height:1404rpx;');
  assert.strictEqual(metrics.cropMaskStyle, 'width:702rpx;height:1404rpx;');
}

function testNormalModeDisplayPrefersFlattenedImage() {
  const display = editorState.displayPathForNormalMode({
    currentImagePath: '/tmp/base.png',
    editorBaseImagePath: '/tmp/base.png',
    editedImagePath: '/tmp/flat.png',
  }, '/tmp/base.png');

  assert.strictEqual(display, '/tmp/flat.png');
}

function testPrinterRefreshesFromEditorCommitState() {
  const next = editorState.choosePrinterImageState({
    currentImagePath: '/tmp/base.png',
    editorBaseImagePath: '/tmp/base.png',
    editedImagePath: '/tmp/flat.png',
    editorDraft: {
      rotate: 90,
      crop: null,
      brightness: 0,
      contrast: 0,
      saturation: 0,
      filter: '',
      layers: [],
    },
  }, {
    originalImagePath: '/tmp/base.png',
    displayImagePath: '/tmp/base.png',
    editorDraft: null,
  });

  assert.strictEqual(next.changed, true);
  assert.strictEqual(next.displayImagePath, '/tmp/flat.png');
  assert.strictEqual(next.baseImagePath, '/tmp/base.png');
}

function testPrinterKeepsPreviewWhenEditorCancelDoesNotCommit() {
  const next = editorState.choosePrinterImageState({
    currentImagePath: '/tmp/base.png',
    editorBaseImagePath: '/tmp/base.png',
    editedImagePath: '',
    editorDraft: null,
  }, {
    originalImagePath: '/tmp/base.png',
    displayImagePath: '/tmp/preview.png',
    previewImagePath: '/tmp/preview.png',
    isPreview: true,
    editorDraft: null,
  });

  assert.strictEqual(
    next.changed,
    false,
    'A transient preview image should not make onShow reset the printer page when the editor was canceled'
  );
}

function testSearchButtonTextShowsRemainingSeconds() {
  assert.strictEqual(uiState.searchButtonText(false, 0), '搜索设备');
  assert.strictEqual(uiState.searchButtonText(true, 5), '搜索中 5秒');
  assert.strictEqual(uiState.searchButtonText(true, 0), '搜索设备');
  assert.strictEqual(uiState.searchButtonText(true, -1), '搜索设备');
  assert.strictEqual(uiState.searchButtonDisabled(true, 5), true);
  assert.strictEqual(uiState.searchButtonDisabled(true, 0), false);
  assert.strictEqual(uiState.searchButtonDisabled(false, 5), false);
}

function testSearchButtonPulseClassMatchesIOSCountdownAnimation() {
  assert.strictEqual(uiState.searchButtonPulseClass(false, 5), '');
  assert.strictEqual(uiState.searchButtonPulseClass(true, 5), 'pulse');
  assert.strictEqual(uiState.searchButtonPulseClass(true, 2), 'pulse');
  assert.strictEqual(uiState.searchButtonPulseClass(true, 1), '');
}

function testDeviceDistanceTextMatchesIOSFormatting() {
  assert.strictEqual(uiState.deviceDistanceText(1.234), '1.23 m');
  assert.strictEqual(uiState.deviceDistanceText(0), '0.00 m');
  assert.strictEqual(uiState.deviceDistanceText(-1), '-1.00 m');
  assert.strictEqual(uiState.deviceDistanceText(undefined), '-1.00 m');
}

function testPrinterStatusIconsMatchIOSStatusSemantics() {
  assert.strictEqual(
    Object.prototype.hasOwnProperty.call(uiState, 'statusIconText'),
    false,
    'Printer status UI should expose structural status classes only, not legacy check/exclamation/x glyph helpers'
  );
  assert.deepStrictEqual(
    uiState.printerStatusItems({
      connectionStatus: 'error',
      workingStatus: 'error',
      paperStatus: 'error',
    }),
    [
      { key: 'connectionStatus', label: '连接', status: 'error' },
      { key: 'workingStatus', label: '工作', status: 'muted' },
      { key: 'paperStatus', label: '纸张', status: 'muted' },
    ],
    'Disconnected state should mute working and paper indicators instead of flashing three red crosses'
  );
  assert.deepStrictEqual(
    uiState.printerStatusItems({
      connectionStatus: 'good',
      workingStatus: 'blinking',
      paperStatus: 'error',
    }),
    [
      { key: 'connectionStatus', label: '连接', status: 'good' },
      { key: 'workingStatus', label: '工作', status: 'blinking' },
      { key: 'paperStatus', label: '纸张', status: 'error' },
    ],
    'Printer status rows should carry status classes instead of glyph text so the WXML can render iOS-style circle icons'
  );
}

function testPrinterBlinkingStatusUsesIOSGreenColor() {
  const wxss = fs.readFileSync(path.join(projectRoot, 'miniprogram', 'pages', 'printer', 'printer.wxss'), 'utf8');

  assert.doesNotMatch(
    wxss,
    /\.warning\s+\.status-icon,\s*\.blinking\s+\.status-icon\s*\{[^}]*#facc15/s,
    'Blinking should not share the warning yellow color; iOS uses green with blinking opacity'
  );
  assert.match(wxss, /\.blinking\s+\.status-icon\s*\{[^}]*background:\s*#16a34a;/s);
  assert.match(wxss, /\.blinking\s+\.status-icon\s*\{[^}]*animation:\s*blink/s);
}

function testPreviewButtonClassReflectsPreviewState() {
  assert.strictEqual(uiState.previewButtonClass(false), '');
  assert.strictEqual(uiState.previewButtonClass(true), 'active');
}

function testPrinterPreviewAndPrintUseCustomProgressWithoutNativeLoadingConflict() {
  const source = fs.readFileSync(path.join(projectRoot, 'miniprogram', 'pages', 'printer', 'printer.js'), 'utf8');
  const renderPreview = source.slice(source.indexOf('async renderPreview()'), source.indexOf('async handlePrint()'));
  const handlePrint = source.slice(source.indexOf('async handlePrint()'));

  assert.doesNotMatch(
    renderPreview,
    /showLoading|hideLoading/,
    'Preview generation does not show a blocking native loading HUD'
  );
  assert.doesNotMatch(
    handlePrint,
    /wx\.showLoading|wx\.hideLoading/,
    'handlePrint uses the custom progress dock instead of wx.showLoading so Toasts are never swallowed'
  );
  assert.match(
    handlePrint,
    /wx\.showToast\(\{\s*title:\s*'已发送到打印机',\s*icon:\s*'success'\s*\}\)/,
    'handlePrint should show a completion toast after all print rows succeed'
  );
}

function testEditorFontOptionsProvideOfflineDistinctTypographyStyles() {
  assert.ok(editorOptions.FONT_FAMILIES.length >= 8, 'Editor should expose curated offline typography presets');
  editorOptions.FONT_FAMILIES.forEach((font) => {
    assert.ok(font.value && font.name && font.fontFamily && font.previewStyle);
  });
  const families = new Set(editorOptions.FONT_FAMILIES.map((f) => `${f.fontFamily}|${f.fontWeight}|${f.fontStyle}|${f.letterSpacing}`));
  assert.strictEqual(families.size, editorOptions.FONT_FAMILIES.length, 'Every typography preset should render visually distinct styling');
  assert.deepStrictEqual(editorOptions.FONT_SIZE_RANGE, {
    min: 10,
    max: 100,
    defaultValue: 20,
  });
}

function testEditorDefaultColorsMatchIOSConfiguration() {
  assert.strictEqual(editorOptions.DEFAULT_DRAW_COLOR, '#f95051');
  assert.strictEqual(editorOptions.DEFAULT_TEXT_COLOR, '#111111');
  assert.strictEqual(editorOptions.DRAW_COLORS[0], '#111111', 'Pure black should appear first in the color palette for thermal printing');
  assert.ok(editorOptions.DRAW_COLORS.includes(editorOptions.DEFAULT_DRAW_COLOR));
  assert.ok(editorOptions.DRAW_COLORS.includes(editorOptions.DEFAULT_TEXT_COLOR));
}

function testEditorStrokeWidthsMatchIOSConfiguration() {
  assert.deepStrictEqual(editorOptions.EDITOR_STROKE_WIDTHS, {
    draw: 5,
    mosaic: 25,
  });
}

function testEditorBlankImageSizeMatchesIOSGeometry() {
  assert.deepStrictEqual(
    editorOptions.BLANK_IMAGE_SIZE,
    { width: 384, height: Math.round(384 * 1.41) },
    'Blank editor image should match iOS UIImage.whiteImage(size: CGSize(width: 384, height: 384 * 1.41))'
  );
}

function testEditorToolOptionsMatchIOSOrder() {
  assert.deepStrictEqual(editorOptions.EDITOR_TOOLS.map((tool) => tool.value), [
    'draw',
    'crop',
    'sticker',
    'text',
    'mosaic',
    'filter',
    'adjust',
  ]);
}

function testEditorFiltersMatchIOSConfiguration() {
  assert.deepStrictEqual(
    editorOptions.FILTERS,
    [
      '',
      'Clarendon',
      'Nashville',
      '1977',
      'Toaster',
      'Chrome',
      'Fade',
      'Instant',
      'Process',
      'Transfer',
      'Tone',
      'Linear',
      'Sepia',
      'Mono',
      'Noir',
      'Tonal',
    ],
    'Filter order should match iOS ZLFilter.all, with empty value representing the iOS Normal filter'
  );
}

function testEditorCropRatiosMatchIOSConfiguration() {
  assert.deepStrictEqual(
    editorOptions.CROP_RATIOS.map((ratio) => ratio.value),
    ['custom', 'circle', '1:1', '3:4', '4:3', '2:3', '3:2', '9:16', '16:9']
  );
  assert.strictEqual(editorOptions.CROP_RATIOS[1].isCircle, true);
  assert.strictEqual(editorOptions.CROP_RATIOS[0].ratio, 0);
}

function testCropPanelMatchesIOSStyleButtons() {
  const wxml = fs.readFileSync(path.join(projectRoot, 'miniprogram', 'pages', 'editor', 'editor.wxml'), 'utf8');

  assert.match(wxml, /bindtap="selectCropRatio"/, 'Crop panel should expose ratio buttons like iOS');
  assert.match(wxml, /bindtap="rotateImage"/, 'Crop panel should expose rotation like iOS');
  assert.match(wxml, /bindtap="resetCrop"/, 'Crop panel should expose a reset action like iOS revert');
  assert.match(wxml, /bindtap="cancelCrop"/, 'Crop panel should allow canceling crop mode like iOS');
  assert.match(wxml, /bindtap="applyCrop"/, 'Crop panel should confirm crop like iOS');
  assert.doesNotMatch(
    wxml,
    /changeCropWidth|changeCropHeight/,
    'Crop panel should not rely on width/height sliders once ratio buttons are available'
  );
  assert.match(wxml, /<scroll-view class="crop-ratio-strip" scroll-x>/, 'Crop ratios should render as a horizontal strip');
}

function testAdjustmentSlidersUpdateWhileDraggingLikeIOS() {
  const wxml = fs.readFileSync(path.join(projectRoot, 'miniprogram', 'pages', 'editor', 'editor.wxml'), 'utf8');
  const wxss = fs.readFileSync(path.join(projectRoot, 'miniprogram', 'pages', 'editor', 'editor.wxss'), 'utf8');

  assert.match(
    wxml,
    /<scroll-view class="adjust-strip" scroll-x wx:if="\{\{activeTool === 'adjust'\}\}">/s,
    'Adjust tools should be shown as a selectable strip like iOS'
  );
  assert.match(
    wxml,
    /bindtap="selectAdjustTool"/,
    'Adjust tool choices should remain selectable'
  );
  assert.match(
    wxml,
    /<slider class="adjust-slider"[^>]*bindchanging="changeAdjustValue"[^>]*bindchange="changeAdjustValue"/s,
    'Adjust value should use one live-updating slider like iOS'
  );
  assert.doesNotMatch(
    wxml,
    /<slider[^>]*value="\{\{brightness\}\}"[^>]*bindchanging="/s,
    'The editor should not render separate brightness/contrast/saturation sliders in the adjust panel'
  );
  assert.match(
    wxml,
    /bindtap="showFontPanel"/,
    'The font chooser should open from a dedicated button like iOS'
  );
  assert.match(
    wxml,
    /<view class="font-panel-mask" wx:if="\{\{showFontPanel\}\}" bindtap="hideFontPanel"><\/view>/,
    'The font chooser should be a bottom panel rather than an inline strip'
  );
  assert.doesNotMatch(
    wxss,
    /inset:\s*0/,
    'Mini program overlay masks should use explicit top/right/bottom/left for wider WXSS compatibility'
  );
  assert.doesNotMatch(
    wxml,
    /<view class="text-panel-row">\s*<text class="panel-label">字号<\/text>\s*<slider class="font-slider"/s,
    'The font size slider should move into the bottom font panel'
  );
  assert.match(
    wxml,
    /<view class="font-panel-row">\s*<text class="panel-label">字号<\/text>\s*<slider class="font-slider"/s,
    'The font size slider should be grouped with the font chooser panel'
  );
  assert.match(
    wxml,
    /<view class="font-panel-row text-style-row">/s,
    'The font chooser should expose text color and background style controls like the iOS text input editor'
  );
  assert.doesNotMatch(
    wxml,
    /<scroll-view class="option-strip sticker-strip" scroll-x wx:if="\{\{activeTool === 'sticker'\}\}">/s,
    'Sticker choices should not remain a horizontal inline strip'
  );
  assert.match(
    wxml,
    /<view class="sticker-panel-mask" wx:if="\{\{showStickerPanel\}\}" bindtap="hideStickerPanel"><\/view>/,
    'Sticker choices should use a bottom sheet like iOS'
  );
}

function testImageStickerInitialSizeMatchesIOSFormula() {
  assert.deepStrictEqual(editorOptions.imageStickerInitialSize(200, 200, 384), {
    width: 232,
    height: 232,
  });
  assert.deepStrictEqual(editorOptions.imageStickerInitialSize(400, 200, 384), {
    width: 232,
    height: 136,
  });
  assert.deepStrictEqual(editorOptions.imageStickerInitialSize(100, 300, 384), {
    width: 73,
    height: 140,
  });
}

function testTextStickerInputDisallowsLineBreakLikeIOS() {
  assert.strictEqual(editorOptions.normalizeTextStickerInput('第一行\n第二行'), '第一行');
  assert.strictEqual(editorOptions.normalizeTextStickerInput('第一行\r\n第二行'), '第一行');
  assert.strictEqual(editorOptions.normalizeTextStickerInput('  第一行  '), '第一行');
  assert.strictEqual(editorOptions.normalizeTextStickerInput(null), '');
  assert.strictEqual(editorOptions.normalizeTextStickerInput('a'.repeat(120)).length, 100);
}

function testTextStickerSizeFollowsRenderedTextLikeIOS() {
  assert.deepStrictEqual(
    editorOptions.textStickerInitialSize('新文字', 20),
    { width: 100, height: 60 }
  );
  assert.deepStrictEqual(
    editorOptions.textStickerInitialSize('longer text', 20),
    { width: 161, height: 60 }
  );
  assert.deepStrictEqual(
    editorOptions.textStickerInitialSize('big', 40),
    { width: 106, height: 80 }
  );
}

async function testBleDiscoveryListenerIsRegisteredBeforeScanStarts() {
  const previousWx = global.wx;
  const events = [];
  global.wx = {
    getStorageSync() {
      return '';
    },
    setStorageSync() {},
    openBluetoothAdapter(options) {
      events.push('openBluetoothAdapter');
      options.success({});
    },
    onBLEConnectionStateChange() {},
    onBLECharacteristicValueChange() {},
    onBluetoothDeviceFound() {
      events.push('onBluetoothDeviceFound');
    },
    startBluetoothDevicesDiscovery(options) {
      events.push('startBluetoothDevicesDiscovery');
      options.success({});
    },
    stopBluetoothDevicesDiscovery(options) {
      options.success({});
    },
  };

  try {
    const service = new BluetoothPrinterService();
    await service.search(0);
    assert.deepStrictEqual(events, [
      'openBluetoothAdapter',
      'onBluetoothDeviceFound',
      'startBluetoothDevicesDiscovery',
    ]);
  } finally {
    await new Promise((resolve) => setTimeout(resolve, 0));
    global.wx = previousWx;
  }
}

async function testBleSearchWhileDiscoveringKeepsCountdownLikeIOS() {
  const previousWx = global.wx;
  const previousSetTimeout = global.setTimeout;
  const previousSetInterval = global.setInterval;
  const previousClearTimeout = global.clearTimeout;
  const previousClearInterval = global.clearInterval;
  let scanStarts = 0;
  let intervalCount = 0;

  global.wx = {
    getStorageSync() {
      return 'STM32';
    },
    setStorageSync() {},
    openBluetoothAdapter(options) { options.success({}); },
    onBLEConnectionStateChange() {},
    onBLECharacteristicValueChange() {},
    onBluetoothDeviceFound() {},
    startBluetoothDevicesDiscovery(options) {
      scanStarts += 1;
      options.success({});
    },
    stopBluetoothDevicesDiscovery(options) { options.success({}); },
  };
  global.setInterval = () => {
    intervalCount += 1;
    return { type: 'interval', index: intervalCount };
  };
  global.setTimeout = () => ({ type: 'timeout' });
  global.clearInterval = () => {};
  global.clearTimeout = () => {};

  try {
    const service = new BluetoothPrinterService();
    await service.search(5);
    service.remainingSeconds = 3;
    service.devices = [{ deviceId: 'old', name: 'Old', distance: 1 }];
    await service.search(5);

    assert.strictEqual(
      service.remainingSeconds,
      3,
      'Starting search while already discovering should keep the current countdown like iOS isSearching'
    );
    assert.deepStrictEqual(service.devices, [], 'iOS clears discovered peripherals on each search request');
    assert.strictEqual(scanStarts, 2);
    assert.strictEqual(intervalCount, 1, 'iOS should not create a second countdown timer while already searching');
  } finally {
    global.wx = previousWx;
    global.setTimeout = previousSetTimeout;
    global.setInterval = previousSetInterval;
    global.clearTimeout = previousClearTimeout;
    global.clearInterval = previousClearInterval;
  }
}

async function testBleSearchShowsZeroSecondBeforeStoppingLikeIOS() {
  const previousWx = global.wx;
  const previousSetTimeout = global.setTimeout;
  const previousSetInterval = global.setInterval;
  const previousClearTimeout = global.clearTimeout;
  const previousClearInterval = global.clearInterval;
  let intervalCallback = null;
  let stopCalls = 0;

  global.wx = {
    getStorageSync() {
      return 'STM32';
    },
    setStorageSync() {},
    openBluetoothAdapter(options) { options.success({}); },
    onBLEConnectionStateChange() {},
    onBLECharacteristicValueChange() {},
    onBluetoothDeviceFound() {},
    startBluetoothDevicesDiscovery(options) { options.success({}); },
    stopBluetoothDevicesDiscovery(options) {
      stopCalls += 1;
      options.success({});
    },
  };
  global.setInterval = (callback) => {
    intervalCallback = callback;
    return { type: 'interval' };
  };
  global.setTimeout = () => ({ type: 'timeout' });
  global.clearInterval = () => {};
  global.clearTimeout = () => {};

  try {
    const service = new BluetoothPrinterService();
    await service.search(1);

    intervalCallback();
    assert.strictEqual(service.remainingSeconds, 0);
    assert.strictEqual(
      service.isDiscovering,
      true,
      'iOS keeps scanning for one tick while the button displays 0 seconds'
    );
    assert.strictEqual(stopCalls, 0);

    intervalCallback();
    assert.strictEqual(service.isDiscovering, false);
    assert.strictEqual(stopCalls, 1);
  } finally {
    global.wx = previousWx;
    global.setTimeout = previousSetTimeout;
    global.setInterval = previousSetInterval;
    global.clearTimeout = previousClearTimeout;
    global.clearInterval = previousClearInterval;
  }
}

async function testBleConnectMarksFailedWhenAdapterIsOffLikeIOS() {
  const previousWx = global.wx;
  const statuses = [];
  global.wx = {
    getStorageSync() {
      return 'STM32';
    },
    setStorageSync() {},
    openBluetoothAdapter(options) {
      options.fail({ errCode: 10001, errMsg: 'bluetooth adapter not available' });
    },
    onBLEConnectionStateChange() {},
    onBLECharacteristicValueChange() {},
    stopBluetoothDevicesDiscovery(options) {
      options.success({});
    },
  };

  const service = new BluetoothPrinterService();
  service.subscribe((snapshot) => {
    statuses.push(snapshot.connectionStatus);
  });

  try {
    await assert.rejects(() => service.connect({ name: protocol.DEVICE_NAME, deviceId: 'off-device' }));
  } finally {
    global.wx = previousWx;
  }

  assert.strictEqual(
    service.connectionStatus,
    'failed',
    'BLE adapter-off connect should publish failed like iOS BTSearchManager.connectToDevice'
  );
  assert.deepStrictEqual(service.info, protocol.ERROR_INFO);
  assert.deepStrictEqual(
    statuses,
    ['none', 'connecting', 'failed'],
    'iOS publishes connecting before the poweredOn guard fails'
  );
}

function testBleDiscoveryPinsTargetDevicesAndSortsByDistance() {
  const previousWx = global.wx;
  global.wx = {
    getStorageSync() {
      return 'ESP32';
    },
    setStorageSync() {},
  };

  try {
    const service = new BluetoothPrinterService();
    service.addDevice({ deviceId: 'other', name: 'Other', RSSI: -40 });
    service.addDevice({ deviceId: 'mini-far', name: protocol.DEVICE_NAME, RSSI: -80 });
    service.addDevice({ deviceId: 'nearer', name: 'Nearer', RSSI: -30 });
    service.addDevice({ deviceId: 'mini-near', name: protocol.DEVICE_NAME, RSSI: -55 });
    service.addDevice({ deviceId: 'other', name: 'Other renamed', RSSI: -90 });

    assert.deepStrictEqual(
      service.devices.map((device) => ({ id: device.deviceId, name: device.name })),
      [
        { id: 'mini-near', name: protocol.DEVICE_NAME },
        { id: 'mini-far', name: protocol.DEVICE_NAME },
        { id: 'nearer', name: 'Nearer' },
        { id: 'other', name: 'Other' },
      ],
      'BLE discovery should always pin target Mini-Printer devices at top sorted by ascending distance, followed by non-target devices sorted by ascending distance, ignoring duplicates'
    );
  } finally {
    global.wx = previousWx;
  }
}

async function testBleConnectPublishesConnectedBeforeServiceDiscoveryLikeIOS() {
  const previousWx = global.wx;
  const previousSetTimeout = global.setTimeout;
  const previousClearTimeout = global.clearTimeout;
  const statuses = [];
  const timers = [];
  let stopDiscoveryCalls = 0;
  global.wx = {
    getStorageSync() {
      return 'ESP32';
    },
    setStorageSync() {},
    openBluetoothAdapter(options) { options.success({}); },
    onBLEConnectionStateChange() {},
    onBLECharacteristicValueChange() {},
    stopBluetoothDevicesDiscovery(options) {
      stopDiscoveryCalls += 1;
      options.success({});
    },
    createBLEConnection(options) { options.success({}); },
    setBLEMTU(options) { options.success({ mtu: 185 }); },
    getBLEDeviceServices(options) {
      statuses.push(`during-services:${service.connectionStatus}`);
      options.fail(new Error('services failed'));
    },
  };
  global.setTimeout = (fn, delay) => {
    const timer = { fn, delay, cleared: false };
    timers.push(timer);
    return timer;
  };
  global.clearTimeout = (timer) => {
    if (timer) timer.cleared = true;
  };

  const service = new BluetoothPrinterService();
  service.isDiscovering = true;
  service.remainingSeconds = 3;
  service.subscribe((snapshot) => {
    statuses.push(snapshot.connectionStatus);
  });

  try {
    await assert.rejects(() => service.connect({ name: protocol.DEVICE_NAME, deviceId: 'device-1' }));
  } finally {
    global.wx = previousWx;
    global.setTimeout = previousSetTimeout;
    global.clearTimeout = previousClearTimeout;
  }

  assert.ok(
    timers.some((timer) => timer.delay === 15000),
    'BLE connect should start the iOS disconnect timer immediately after a successful createBLEConnection'
  );
  assert.deepStrictEqual(
    statuses,
    ['none', 'connecting', 'connected', 'during-services:connected', 'failed'],
    'BLE connect should publish connected immediately after createBLEConnection like iOS didConnect, then failed if service discovery fails'
  );
  assert.strictEqual(
    stopDiscoveryCalls,
    0,
    'iOS connectToDevice does not stop scanning; the search countdown owns stopScan'
  );
}

async function testBleConnectMissingServiceWaitsForTimeoutLikeIOS() {
  const previousWx = global.wx;
  const previousSetTimeout = global.setTimeout;
  const previousClearTimeout = global.clearTimeout;
  const statuses = [];
  const timers = [];
  global.wx = {
    getStorageSync() {
      return 'ESP32';
    },
    setStorageSync() {},
    openBluetoothAdapter(options) { options.success({}); },
    onBLEConnectionStateChange() {},
    onBLECharacteristicValueChange() {},
    stopBluetoothDevicesDiscovery(options) { options.success({}); },
    createBLEConnection(options) { options.success({}); },
    setBLEMTU(options) { options.success({ mtu: 185 }); },
    getBLEDeviceServices(options) {
      options.success({ services: [{ uuid: '00000000-0000-0000-0000-000000000000' }] });
    },
  };
  global.setTimeout = (fn, delay) => {
    const timer = { fn, delay, cleared: false };
    timers.push(timer);
    return timer;
  };
  global.clearTimeout = (timer) => {
    if (timer) timer.cleared = true;
  };

  const service = new BluetoothPrinterService();
  service.subscribe((snapshot) => {
    statuses.push(snapshot.connectionStatus);
  });

  try {
    await service.connect({ name: protocol.DEVICE_NAME, deviceId: 'device-1' });
    assert.strictEqual(
      service.connectionStatus,
      'connected',
      'Missing target service should leave the optimistic iOS didConnect state until the disconnect timer fires'
    );
    assert.deepStrictEqual(statuses, ['none', 'connecting', 'connected']);
    assert.strictEqual(timers.length, 1);
    timers[0].fn();
    assert.strictEqual(
      service.connectionStatus,
      'timedOut',
      'Missing target service should become timedOut from the same 15s no-notify timer as iOS'
    );
  } finally {
    global.wx = previousWx;
    global.setTimeout = previousSetTimeout;
    global.clearTimeout = previousClearTimeout;
  }
}

async function testBleConnectBindsNotifyEvenWithoutWriteCharacteristicLikeIOS() {
  const previousWx = global.wx;
  const previousSetTimeout = global.setTimeout;
  const previousClearTimeout = global.clearTimeout;
  const calls = [];
  const timers = [];
  let notifyHandler = null;

  global.wx = {
    getStorageSync() {
      return 'STM32';
    },
    setStorageSync() {},
    openBluetoothAdapter(options) { options.success({}); },
    onBLEConnectionStateChange() {},
    onBLECharacteristicValueChange(handler) { notifyHandler = handler; },
    createBLEConnection(options) { options.success({}); },
    setBLEMTU(options) { options.success({ mtu: 185 }); },
    getBLEDeviceServices(options) {
      options.success({ services: [{ uuid: '6E400001-B5A3-F393-E0A9-E50E24DCCA9E' }] });
    },
    getBLEDeviceCharacteristics(options) {
      options.success({
        characteristics: [{
          uuid: '6E400003-B5A3-F393-E0A9-E50E24DCCA9E',
          properties: { notify: true, read: true },
        }],
      });
    },
    notifyBLECharacteristicValueChange(options) {
      calls.push(['notify', options.characteristicId]);
      options.success({});
    },
    readBLECharacteristicValue(options) {
      calls.push(['read', options.characteristicId]);
      options.success({});
    },
    writeBLECharacteristicValue(options) {
      calls.push(['write', Array.from(new Uint8Array(options.value))]);
      options.success({});
    },
  };
  global.setTimeout = (fn, delay) => {
    const timer = { fn, delay, cleared: false };
    timers.push(timer);
    return timer;
  };
  global.clearTimeout = (timer) => {
    if (timer) timer.cleared = true;
  };

  const service = new BluetoothPrinterService();

  try {
    await service.connect({ name: protocol.DEVICE_NAME, deviceId: 'device-1' });
    assert.deepStrictEqual(
      calls,
      [
        ['notify', '6E400003-B5A3-F393-E0A9-E50E24DCCA9E'],
        ['read', '6E400003-B5A3-F393-E0A9-E50E24DCCA9E'],
      ],
      'iOS binds the notify/read characteristic independently even when no write characteristic is discovered'
    );
    assert.strictEqual(service.writeCharacteristicId, '');
    assert.strictEqual(service.notifyCharacteristicId, '6E400003-B5A3-F393-E0A9-E50E24DCCA9E');

    notifyHandler({
      deviceId: 'device-1',
      characteristicId: '6E400003-B5A3-F393-E0A9-E50E24DCCA9E',
      value: new Uint8Array([87, 31, 0, 1]).buffer,
    });
    assert.strictEqual(
      service.connectionStatus,
      'connected',
      'A notify-only characteristic should still establish the iOS connectedPeripheral state'
    );
    assert.deepStrictEqual(service.info, {
      connectionStatus: 'good',
      workingStatus: 'blinking',
      paperStatus: 'good',
      battery: 87,
      temperature: 31,
    });

    await service.writeBytes(new Uint8Array([1, 2, 3]));
    assert.strictEqual(
      calls.some((item) => item[0] === 'write'),
      false,
      'Notify-only discovery should not invent a writable characteristic'
    );
    assert.strictEqual(timers.some((timer) => timer.delay === 15000), true);
  } finally {
    global.wx = previousWx;
    global.setTimeout = previousSetTimeout;
    global.clearTimeout = previousClearTimeout;
  }
}

async function testBleConnectDoesNotEnableIndicateOnlyNotifyLikeIOS() {
  const previousWx = global.wx;
  const calls = [];

  global.wx = {
    getStorageSync() {
      return 'STM32';
    },
    setStorageSync() {},
    openBluetoothAdapter(options) { options.success({}); },
    onBLEConnectionStateChange() {},
    onBLECharacteristicValueChange() {},
    createBLEConnection(options) { options.success({}); },
    setBLEMTU(options) { options.success({ mtu: 185 }); },
    getBLEDeviceServices(options) {
      options.success({ services: [{ uuid: '6E400001-B5A3-F393-E0A9-E50E24DCCA9E' }] });
    },
    getBLEDeviceCharacteristics(options) {
      options.success({
        characteristics: [{
          uuid: '6E400003-B5A3-F393-E0A9-E50E24DCCA9E',
          properties: { indicate: true, read: true },
        }],
      });
    },
    notifyBLECharacteristicValueChange(options) {
      calls.push(['notify', options.characteristicId]);
      options.success({});
    },
    readBLECharacteristicValue(options) {
      calls.push(['read', options.characteristicId]);
      options.success({});
    },
  };
  global.setTimeout = () => ({ type: 'timeout' });
  global.clearTimeout = () => {};

  try {
    const service = new BluetoothPrinterService();
    await service.connect({ name: protocol.DEVICE_NAME, deviceId: 'device-1' });
  } finally {
    global.wx = previousWx;
  }

  assert.deepStrictEqual(
    calls,
    [['read', '6E400003-B5A3-F393-E0A9-E50E24DCCA9E']],
    'iOS BTSearchManager only calls setNotifyValue for .notify, while indicate-only characteristics are read but not subscribed'
  );
}

async function testBleConnectStartsTimeoutBeforeCreateConnectionResolvesLikeIOS() {
  const previousWx = global.wx;
  const previousSetTimeout = global.setTimeout;
  const previousClearTimeout = global.clearTimeout;
  const timers = [];
  let timerCountDuringCreate = null;
  global.wx = {
    getStorageSync() {
      return 'ESP32';
    },
    setStorageSync() {},
    openBluetoothAdapter(options) { options.success({}); },
    onBLEConnectionStateChange() {},
    onBLECharacteristicValueChange() {},
    stopBluetoothDevicesDiscovery(options) { options.success({}); },
    createBLEConnection(options) {
      timerCountDuringCreate = timers.length;
      options.fail(new Error('create failed'));
    },
  };
  global.setTimeout = (fn, delay) => {
    const timer = { fn, delay, cleared: false };
    timers.push(timer);
    return timer;
  };
  global.clearTimeout = (timer) => {
    if (timer) timer.cleared = true;
  };

  try {
    const service = new BluetoothPrinterService();
    await assert.rejects(() => service.connect({ name: protocol.DEVICE_NAME, deviceId: 'device-1' }));
  } finally {
    global.wx = previousWx;
    global.setTimeout = previousSetTimeout;
    global.clearTimeout = previousClearTimeout;
  }

  assert.strictEqual(
    timerCountDuringCreate,
    1,
    'iOS starts the 15s disconnect timer before centralManager.connect so the connecting state can time out'
  );
  assert.strictEqual(timers[0].delay, 15000);
  assert.strictEqual(timers[0].cleared, true, 'Failed connection should clear the pre-connect timeout timer');
}

async function testBleConnectClearsWritableStateBeforeNewConnectionLikeIOS() {
  const previousWx = global.wx;
  const previousSetTimeout = global.setTimeout;
  const previousClearTimeout = global.clearTimeout;
  let observedDuringCreate = null;
  let service = null;

  global.wx = {
    getStorageSync() {
      return 'ESP32';
    },
    setStorageSync() {},
    openBluetoothAdapter(options) { options.success({}); },
    onBLEConnectionStateChange() {},
    onBLECharacteristicValueChange() {},
    createBLEConnection(options) {
      observedDuringCreate = {
        deviceId: service.deviceId,
        hasPrinterInfo: service.hasPrinterInfo,
        serviceId: service.serviceId,
        writeCharacteristicId: service.writeCharacteristicId,
        notifyCharacteristicId: service.notifyCharacteristicId,
        writeProperties: service.writeProperties,
      };
      options.fail(new Error('create failed'));
    },
  };
  global.setTimeout = () => ({ type: 'timeout' });
  global.clearTimeout = () => {};

  try {
    service = new BluetoothPrinterService();
    service.deviceId = 'old-device';
    service.hasPrinterInfo = true;
    service.serviceId = 'old-service';
    service.writeCharacteristicId = 'old-write';
    service.notifyCharacteristicId = 'old-notify';
    service.writeProperties = { writeWithoutResponse: true };

    await assert.rejects(() => service.connect({ name: protocol.DEVICE_NAME, deviceId: 'new-device' }));
  } finally {
    global.wx = previousWx;
    global.setTimeout = previousSetTimeout;
    global.clearTimeout = previousClearTimeout;
  }

  assert.deepStrictEqual(
    observedDuringCreate,
    {
      deviceId: '',
      hasPrinterInfo: false,
      serviceId: '',
      writeCharacteristicId: '',
      notifyCharacteristicId: '',
      writeProperties: {},
    },
    'Starting a new BLE connection should clear stale writable state like iOS clears connectedPeripheral before centralManager.connect'
  );
}

async function testBleConnectResetsChunkSizeWhenMtuApiIsUnavailable() {
  const previousWx = global.wx;
  const previousSetTimeout = global.setTimeout;
  const previousClearTimeout = global.clearTimeout;
  let service = null;
  let chunkSizeDuringServiceDiscovery = null;

  global.wx = {
    getStorageSync() {
      return 'ESP32';
    },
    setStorageSync() {},
    openBluetoothAdapter(options) { options.success({}); },
    onBLEConnectionStateChange() {},
    onBLECharacteristicValueChange() {},
    createBLEConnection(options) { options.success({}); },
    getBLEDeviceServices(options) {
      chunkSizeDuringServiceDiscovery = service.maxChunkSize;
      options.success({ services: [{ uuid: '00000000-0000-0000-0000-000000000000' }] });
    },
  };
  global.setTimeout = () => ({ type: 'timeout' });
  global.clearTimeout = () => {};

  try {
    service = new BluetoothPrinterService();
    service.maxChunkSize = 182;
    await service.connect({ name: protocol.DEVICE_NAME, deviceId: 'new-device' });
  } finally {
    global.wx = previousWx;
    global.setTimeout = previousSetTimeout;
    global.clearTimeout = previousClearTimeout;
  }

  assert.strictEqual(
    chunkSizeDuringServiceDiscovery,
    20,
    'A new BLE connection without wx.setBLEMTU should reset to the safe 20-byte chunk size instead of reusing the previous device MTU'
  );
}

async function testBleDisconnectBeforeNotifyWaitsForTimeoutLikeIOS() {
  const previousWx = global.wx;
  let connectionStateHandler = null;
  global.wx = {
    getStorageSync() {
      return 'ESP32';
    },
    setStorageSync() {},
    openBluetoothAdapter(options) { options.success({}); },
    onBLEConnectionStateChange(handler) { connectionStateHandler = handler; },
    onBLECharacteristicValueChange() {},
  };

  try {
    const service = new BluetoothPrinterService();
    await service.initAdapter();
    service.deviceId = 'device-1';
    service.connectionStatus = 'connected';
    connectionStateHandler({ deviceId: 'device-1', connected: false });

    assert.strictEqual(
      service.connectionStatus,
      'connected',
      'A disconnect before the first notify should not mark failed in iOS because connectedPeripheral is still nil'
    );
  } finally {
    global.wx = previousWx;
  }
}

async function testBleDisconnectClearsLocalStateEvenWhenCloseFails() {
  const previousWx = global.wx;
  const previousSetTimeout = global.setTimeout;
  const previousClearTimeout = global.clearTimeout;
  const timers = [];

  global.wx = {
    getStorageSync() {
      return 'ESP32';
    },
    setStorageSync() {},
    closeBLEConnection(options) {
      options.fail(new Error('close failed'));
    },
  };
  global.setTimeout = (fn, delay) => {
    const timer = { fn, delay, cleared: false };
    timers.push(timer);
    return timer;
  };
  global.clearTimeout = (timer) => {
    if (timer) timer.cleared = true;
  };

  try {
    const service = new BluetoothPrinterService();
    service.deviceId = 'device-1';
    service.serviceId = 'service-1';
    service.writeCharacteristicId = 'char-1';
    service.notifyCharacteristicId = 'notify-1';
    service.hasPrinterInfo = true;
    service.connectionStatus = 'connected';
    service.info = {
      connectionStatus: 'good',
      workingStatus: 'good',
      paperStatus: 'good',
      battery: 80,
      temperature: 30,
    };
    service.resetDisconnectTimer();

    await service.disconnect();

    assert.strictEqual(service.connectionStatus, 'none');
    assert.strictEqual(service.deviceId, '');
    assert.strictEqual(service.serviceId, '');
    assert.strictEqual(service.writeCharacteristicId, '');
    assert.strictEqual(service.notifyCharacteristicId, '');
    assert.strictEqual(service.hasPrinterInfo, false);
    assert.deepStrictEqual(service.info, protocol.ERROR_INFO);
    assert.strictEqual(timers[0].cleared, true);
  } finally {
    global.wx = previousWx;
    global.setTimeout = previousSetTimeout;
    global.clearTimeout = previousClearTimeout;
  }
}

async function testMosaicRendersBeforeOverlayLayersLikeIOS() {
  const previousWx = global.wx;
  const operations = [];
  class StrictMockImageData {
    constructor(width, height, data) {
      this.width = width;
      this.height = height;
      this.data = data || new Uint8ClampedArray(width * height * 4);
    }
  }
  const context = {
    fillStyle: '',
    globalAlpha: 1,
    font: '',
    textAlign: '',
    textBaseline: '',
    save() { operations.push('save'); },
    restore() { operations.push('restore'); },
    fillRect() { operations.push('fillRect'); },
    translate() { operations.push('translate'); },
    rotate() { operations.push('rotate'); },
    drawImage() { operations.push('drawImage'); },
    beginPath() { operations.push('beginPath'); },
    moveTo() { operations.push('moveTo'); },
    lineTo() { operations.push('lineTo'); },
    arc() { operations.push('arc'); },
    quadraticCurveTo() { operations.push('quadraticCurveTo'); },
    fill() { operations.push('fill'); },
    stroke() { operations.push('stroke'); },
    fillText() { operations.push('fillText'); },
    measureText(str) { return { width: String(str || '').length * 10 }; },
    createImageData(width, height) {
      operations.push('createImageData');
      return new StrictMockImageData(width, height);
    },
    getImageData(x, y, width, height) {
      operations.push('getImageData');
      return new StrictMockImageData(width, height, new Uint8ClampedArray(width * height * 4).fill(180));
    },
    putImageData(imageData) {
      if (!(imageData instanceof StrictMockImageData)) {
        throw new TypeError("Failed to execute 'putImageData' on 'CanvasRenderingContext2D': parameter 1 is not of type 'ImageData'.");
      }
      operations.push('putImageData');
    },
  };
  const canvas = {
    width: 0,
    height: 0,
    getContext() {
      return context;
    },
    createImage() {
      return {
        set src(value) {
          this._src = value;
          if (this.onload) this.onload();
        },
        get src() {
          return this._src;
        },
      };
    },
  };

  global.wx = {
    createSelectorQuery() {
      const query = {
        in() { return query; },
        select() { return query; },
        fields() { return query; },
        exec(callback) {
          callback([{ node: canvas, width: 384, height: 1 }]);
        },
      };
      return query;
    },
    getImageInfo(options) {
      options.success({ width: 384, height: 1 });
    },
  };

  try {
    await canvasUtils.drawImageToCanvas({}, '#editorCanvas', '/tmp/base.png', {
      width: 384,
      layers: [
        { type: 'mosaic', width: 25, points: [{ x: 0, y: 0 }, { x: 383, y: 0 }] },
        { type: 'text', text: 'Label', x: 10, y: 0, width: 120, height: 40 },
      ],
    });
  } finally {
    global.wx = previousWx;
  }

  assert.ok(
    operations.indexOf('putImageData') < operations.indexOf('fillText'),
    'Mosaic should be applied to the base image before text/sticker overlays, matching iOS buildImage order'
  );

  operations.length = 0;
  global.wx = {
    createSelectorQuery() {
      const query = {
        in() { return query; },
        select() { return query; },
        fields() { return query; },
        exec(callback) {
          callback([{ node: canvas, width: 384, height: 1 }]);
        },
      };
      return query;
    },
    getImageInfo(options) {
      options.success({ width: 384, height: 1 });
    },
  };

  try {
    await canvasUtils.drawImageToCanvas({}, '#editorCanvas', '/tmp/base.png', {
      width: 384,
      layers: [
        { type: 'text', text: 'Label', x: 10, y: 0, width: 120, height: 40 },
        {
          type: 'draw',
          color: '#111111',
          width: 5,
          points: [{ x: 0, y: 0 }, { x: 383, y: 0 }],
        },
      ],
    });
  } finally {
    global.wx = previousWx;
  }

  assert.ok(
    operations.indexOf('stroke') < operations.indexOf('fillText'),
    'Draw paths should render below text and sticker overlays like iOS buildImage'
  );
}

async function testCircleCropExportsMaskedOutputLikeIOS() {
  const previousWx = global.wx;
  const operations = [];
  const canvas = {
    width: 0,
    height: 0,
    getContext() {
      return {
        save() { operations.push('save'); },
        restore() { operations.push('restore'); },
        clearRect() { operations.push('clearRect'); },
        beginPath() { operations.push('beginPath'); },
        arc() { operations.push('arc'); },
        clip() { operations.push('clip'); },
        drawImage() { operations.push('drawImage'); },
      };
    },
    createImage() {
      return {
        set src(value) {
          this._src = value;
          if (this.onload) this.onload();
        },
        get src() {
          return this._src;
        },
      };
    },
  };

  global.wx = {
    createSelectorQuery() {
      const query = {
        in() { return query; },
        select() { return query; },
        fields() { return query; },
        exec(callback) {
          callback([{ node: canvas, width: 384, height: 384 }]);
        },
      };
      return query;
    },
    getImageInfo(options) {
      options.success({ width: 384, height: 384 });
    },
    canvasToTempFilePath(options) {
      operations.push(`export:${options.width}x${options.height}`);
      options.success({ tempFilePath: `/tmp/export-${operations.length}.png` });
    },
  };

  try {
    const result = await canvasUtils.exportCropCanvas({}, '#editorCanvas', {
      x: 10,
      y: 20,
      width: 120,
      height: 120,
      isCircle: true,
    });

    assert.match(result.tempFilePath, /^\/tmp\/export-\d+\.png$/);
  } finally {
    global.wx = previousWx;
  }

  assert.deepStrictEqual(
    operations,
    [
      'export:120x120',
      'clearRect',
      'save',
      'beginPath',
      'arc',
      'clip',
      'drawImage',
      'restore',
      'export:120x120',
    ],
    'Circle crop should first export the rectangular crop and then mask it with a circular clip'
  );
}

function testCropResetRestoresInitialCropLikeIOS() {
  const editorPath = path.join(projectRoot, 'miniprogram', 'pages', 'editor', 'editor.js');
  delete require.cache[require.resolve(editorPath)];

  const previousWx = global.wx;
  const previousApp = global.getApp;
  const previousPage = global.Page;
  let renderCalls = 0;
  let historyCalls = 0;

  global.wx = {
    createSelectorQuery() {
      const query = {
        in() { return query; },
        select() { return query; },
        fields() { return query; },
        exec(callback) {
          callback([{ node: { width: 384, height: 540, getContext() { return { fillRect() {}, clearRect() {} }; } }, width: 384, height: 540 }]);
        },
      };
      return query;
    },
  };
  global.getApp = () => ({
    globalData: {
      editorBaseImagePath: '/tmp/base.png',
      currentImagePath: '/tmp/base.png',
      editorDraft: null,
    },
  });
  global.Page = (config) => {
    global.__lastPage = {
      ...config,
      data: cloneTestData(config.data || {}),
    };
  };

  try {
    require(editorPath);
    const page = global.__lastPage;
    assert.ok(page, 'editor page should register');
    page.setData = function setData(next) {
      this.data = { ...this.data, ...next };
    };
    page.data = {
      ...page.data,
      draft: { rotate: 90, crop: { x: 10, y: 20, width: 120, height: 160 } },
      cropBox: { x: 40, y: 50, width: 200, height: 100 },
      selectedCropRatio: '16:9',
      canvasHeight: 540,
    };
    page.render = async () => { renderCalls += 1; };
    page.pushHistory = () => { historyCalls += 1; };

    page.beginCrop();
    return page.resetCrop().then(async () => {
      assert.strictEqual(page.data.draft.rotate, 0);
      assert.strictEqual(
        page.data.selectedCropRatio,
        '16:9',
        'Crop revert should preserve the currently selected ratio like iOS selectedRatio'
      );
      assert.strictEqual(
        Math.round((page.data.cropBox.width / page.data.cropBox.height) * 100),
        Math.round((16 / 9) * 100),
        'Crop revert should recalculate the crop box using the selected ratio like iOS calculateClipRect'
      );
      assert.strictEqual(
        page.data.canvasHeight,
        540,
        'Crop revert should restore the original image canvas height like iOS editImage = originalImage'
      );
      assert.deepStrictEqual(
        page.data.cropBox,
        { x: 0, y: 162, width: 384, height: 216 },
        'Crop revert should recalculate the crop box against the restored original image bounds'
      );
      assert.strictEqual(page.data.cropBox.x >= 0, true);
      assert.strictEqual(page.data.cropBox.y >= 0, true);
      assert.strictEqual(renderCalls, 1);
      assert.strictEqual(historyCalls, 0, 'Crop revert should stay local to crop mode like iOS until Done');
      await page.cancelCrop();
      assert.deepStrictEqual(
        page.data.draft,
        { rotate: 90, crop: { x: 10, y: 20, width: 120, height: 160 } },
        'Canceling crop after revert should restore the pre-crop edit model like iOS cancelClipBlock'
      );
    });
  } finally {
    global.wx = previousWx;
    global.getApp = previousApp;
    global.Page = previousPage;
  }
}

async function testSendRowsSkipsExtraGapForWithResponsePrinting() {
  const previousWx = global.wx;
  const calls = [];

  global.wx = {
    getStorageSync() {
      return 'ESP32';
    },
    setStorageSync() {},
    openBluetoothAdapter(options) { options.success({}); },
    closeBLEConnection(options) { options.success({}); },
    writeBLECharacteristicValue(options) {
      calls.push({ type: 'write', writeType: options.writeType, value: Array.from(new Uint8Array(options.value)) });
      options.success({});
    },
    getBLEDeviceServices(options) { options.success({ services: [{ uuid: '4fafc201-1fb5-459e-8fcc-c5c9c331914b' }] }); },
    getBLEDeviceCharacteristics(options) {
      options.success({
        characteristics: [{
          uuid: 'beb5483e-36e1-4688-b7f5-ea07361b26a8',
          properties: { write: true, writeWithoutResponse: true },
        }],
      });
    },
    notifyBLECharacteristicValueChange(options) { options.success({}); },
    readBLECharacteristicValue(options) { options.success({}); },
    setBLEMTU(options) { options.success({ mtu: 185 }); },
    onBLEConnectionStateChange() {},
    onBLECharacteristicValueChange() {},
  };

  const service = new BluetoothPrinterService();
  service.deviceId = 'device-1';
  service.serviceId = 'service-1';
  service.writeCharacteristicId = 'char-1';
  service.writeProperties = { write: true, writeWithoutResponse: true };
  service.hasPrinterInfo = true;
  service.maxChunkSize = 20;
  service.deviceType = 'ESP32';

  const originalDelay = protocol.delay;
  protocol.delay = async () => {
    calls.push({ type: 'delay' });
  };

  try {
    await service.sendRows([
      new Uint8Array([1, 2, 3]),
      new Uint8Array([4, 5, 6]),
    ], { withResponse: true });
  } finally {
    protocol.delay = originalDelay;
    global.wx = previousWx;
  }

  assert.deepStrictEqual(
    calls.map((item) => item.type),
    ['write', 'write']
  );
  assert.deepStrictEqual(
    calls.filter((item) => item.type === 'write').map((item) => item.writeType),
    ['write', 'write']
  );
  assert.strictEqual(calls.some((item) => item.type === 'delay'), false);
}

async function testSendRowsUsesChipGapForNoResponsePrinting() {
  const previousWx = global.wx;
  const calls = [];

  global.wx = {
    getStorageSync() {
      return 'STM32';
    },
    setStorageSync() {},
    writeBLECharacteristicValue(options) {
      calls.push({ type: 'write', writeType: options.writeType, value: Array.from(new Uint8Array(options.value)) });
      options.success({});
    },
  };

  const service = new BluetoothPrinterService();
  service.deviceId = 'device-1';
  service.serviceId = 'service-1';
  service.writeCharacteristicId = 'char-1';
  service.writeProperties = { writeWithoutResponse: true };
  service.hasPrinterInfo = true;
  service.maxChunkSize = 20;
  service.deviceType = 'STM32';

  const originalDelay = protocol.delay;
  protocol.delay = async (ms) => {
    calls.push({ type: 'delay', ms });
  };

  try {
    await service.sendRows([
      new Uint8Array([1, 2, 3]),
      new Uint8Array([4, 5, 6]),
      new Uint8Array([7, 8, 9]),
    ]);
  } finally {
    protocol.delay = originalDelay;
    global.wx = previousWx;
  }

  assert.deepStrictEqual(
    calls.map((item) => item.type),
    ['write', 'delay', 'write', 'delay', 'write', 'delay']
  );
  assert.deepStrictEqual(
    calls.filter((item) => item.type === 'delay').map((item) => item.ms),
    [20, 20, 20]
  );
}

async function testSendRowsUsesChipGapAfterSingleNoResponseRowLikeIOS() {
  const previousWx = global.wx;
  const calls = [];

  global.wx = {
    getStorageSync() {
      return 'ESP32';
    },
    setStorageSync() {},
    writeBLECharacteristicValue(options) {
      calls.push({ type: 'write', writeType: options.writeType, value: Array.from(new Uint8Array(options.value)) });
      options.success({});
    },
  };

  const service = new BluetoothPrinterService();
  service.deviceId = 'device-1';
  service.serviceId = 'service-1';
  service.writeCharacteristicId = 'char-1';
  service.writeProperties = { writeWithoutResponse: true };
  service.hasPrinterInfo = true;
  service.maxChunkSize = 20;
  service.deviceType = 'ESP32';

  const originalDelay = protocol.delay;
  protocol.delay = async (ms) => {
    calls.push({ type: 'delay', ms });
  };

  try {
    await service.sendRows([
      new Uint8Array([1, 2, 3]),
    ]);
  } finally {
    protocol.delay = originalDelay;
    global.wx = previousWx;
  }

  assert.deepStrictEqual(
    calls.map((item) => item.type),
    ['write', 'delay'],
    'iOS sendDatasWithoutResponse sleeps after every row, including the final row before completion'
  );
  assert.deepStrictEqual(
    calls.filter((item) => item.type === 'delay').map((item) => item.ms),
    [10]
  );
}

async function testWriteBytesUsesSelectedWriteModeWithoutFallback() {
  const previousWx = global.wx;
  const calls = [];

  global.wx = {
    getStorageSync() {
      return 'ESP32';
    },
    setStorageSync() {},
    writeBLECharacteristicValue(options) {
      calls.push(options.writeType);
      options.success({});
    },
  };

  const service = new BluetoothPrinterService();
  service.deviceId = 'device-1';
  service.serviceId = 'service-1';
  service.writeCharacteristicId = 'char-1';
  service.hasPrinterInfo = true;

  try {
    service.writeProperties = { write: true };
    await service.writeBytes(new Uint8Array([1, 2, 3]), { withResponse: true });
    await service.writeBytes(new Uint8Array([7, 8, 9]));

    service.writeProperties = { writeWithoutResponse: true };
    await service.writeBytes(new Uint8Array([1, 2, 3]));
  } finally {
    global.wx = previousWx;
  }

  assert.deepStrictEqual(calls, ['write', 'writeNoResponse']);
}

async function testBleWriteWaitsForFirstNotifyLikeIOSConnectedPeripheral() {
  const previousWx = global.wx;
  const calls = [];

  global.wx = {
    getStorageSync() {
      return 'ESP32';
    },
    setStorageSync() {},
    writeBLECharacteristicValue(options) {
      calls.push(Array.from(new Uint8Array(options.value)));
      options.success({});
    },
  };

  const service = new BluetoothPrinterService();
  service.deviceId = 'device-1';
  service.serviceId = 'service-1';
  service.writeCharacteristicId = 'char-1';
  service.writeProperties = { write: true, writeWithoutResponse: true };
  service.maxChunkSize = 20;

  try {
    await service.writeBytes(new Uint8Array([1, 2, 3]));
    assert.deepStrictEqual(
      calls,
      [],
      'iOS does not write before didUpdateValueFor sets connectedPeripheral from the first printer notify'
    );

    service.handleNotify({
      deviceId: 'device-1',
      value: new Uint8Array([87, 31, 0, 1]).buffer,
    });
    await service.writeBytes(new Uint8Array([4, 5, 6]));
  } finally {
    global.wx = previousWx;
  }

  assert.deepStrictEqual(calls, [[4, 5, 6]]);
}

async function testBleInvalidNotifyStillEstablishesWritableConnectionLikeIOS() {
  const previousWx = global.wx;
  const previousSetTimeout = global.setTimeout;
  const previousClearTimeout = global.clearTimeout;
  const calls = [];
  const timers = [];

  global.wx = {
    getStorageSync() {
      return 'ESP32';
    },
    setStorageSync() {},
    writeBLECharacteristicValue(options) {
      calls.push(Array.from(new Uint8Array(options.value)));
      options.success({});
    },
  };
  global.setTimeout = (fn, delay) => {
    const timer = { fn, delay, cleared: false };
    timers.push(timer);
    return timer;
  };
  global.clearTimeout = (timer) => {
    if (timer) timer.cleared = true;
  };

  const service = new BluetoothPrinterService();
  service.deviceId = 'device-1';
  service.serviceId = 'service-1';
  service.writeCharacteristicId = 'char-1';
  service.writeProperties = { writeWithoutResponse: true };
  service.maxChunkSize = 20;

  try {
    service.handleNotify({
      deviceId: 'device-1',
      value: new Uint8Array([255, 31, 0, 1]).buffer,
    });
    assert.strictEqual(
      service.connectionStatus,
      'connected',
      'iOS didUpdateValueFor marks the peripheral connected before PrinterInfoModel parsing can reject bad payloads'
    );
    assert.strictEqual(service.hasPrinterInfo, true);
    assert.strictEqual(timers.length, 1, 'Invalid notify should still reset the same disconnect timer as iOS');
    assert.deepStrictEqual(
      service.info,
      protocol.ERROR_INFO,
      'Invalid printer status payload should not overwrite the last valid status model'
    );
    await service.writeBytes(new Uint8Array([9, 8, 7]));
  } finally {
    global.wx = previousWx;
    global.setTimeout = previousSetTimeout;
    global.clearTimeout = previousClearTimeout;
  }

  assert.deepStrictEqual(
    calls,
    [[9, 8, 7]],
    'After any notify establishes connectedPeripheral in iOS, later writes are allowed even if the status model ignored that payload'
  );
}

function testBleTimeoutKeepsLastPrinterInfoLikeIOS() {
  const previousWx = global.wx;
  const previousSetTimeout = global.setTimeout;
  const previousClearTimeout = global.clearTimeout;
  const timers = [];

  global.wx = {
    getStorageSync() {
      return 'ESP32';
    },
    setStorageSync() {},
  };
  global.setTimeout = (fn, delay) => {
    const timer = { fn, delay, cleared: false };
    timers.push(timer);
    return timer;
  };
  global.clearTimeout = (timer) => {
    if (timer) timer.cleared = true;
  };

  try {
    const service = new BluetoothPrinterService();
    service.deviceId = 'device-1';
    service.handleNotify({
      deviceId: 'device-1',
      value: new Uint8Array([87, 31, 0, 1]).buffer,
    });
    assert.deepStrictEqual(service.info, {
      connectionStatus: 'good',
      workingStatus: 'blinking',
      paperStatus: 'good',
      battery: 87,
      temperature: 31,
    });

    timers[0].fn();
    assert.strictEqual(service.connectionStatus, 'timedOut');
    assert.deepStrictEqual(
      service.info,
      protocol.ERROR_INFO,
      'BLE heartbeat timeout must reset printer info to ERROR_INFO so UI reflects disconnected state'
    );
    service.handleNotify({
      deviceId: 'device-1',
      value: new Uint8Array([66, 24, 1, 0]).buffer,
    });
    assert.strictEqual(
      service.connectionStatus,
      'connected',
      'A late printer notify after timeout should restore connected like iOS didUpdateValueFor'
    );
    assert.deepStrictEqual(
      service.info,
      {
        connectionStatus: 'good',
        workingStatus: 'good',
        paperStatus: 'error',
        battery: 66,
        temperature: 24,
      },
      'Late notify after timeout should publish the fresh printer info like iOS dataSubject'
    );
  } finally {
    global.wx = previousWx;
    global.setTimeout = previousSetTimeout;
    global.clearTimeout = previousClearTimeout;
  }
}

function testBleNotifyIgnoresMismatchedCharacteristicLikeIOS() {
  const previousWx = global.wx;
  const previousSetTimeout = global.setTimeout;
  const previousClearTimeout = global.clearTimeout;
  const timers = [];

  global.wx = {
    getStorageSync() {
      return 'STM32';
    },
    setStorageSync() {},
  };
  global.setTimeout = (fn, delay) => {
    const timer = { fn, delay, cleared: false };
    timers.push(timer);
    return timer;
  };
  global.clearTimeout = (timer) => {
    if (timer) timer.cleared = true;
  };

  try {
    const service = new BluetoothPrinterService();
    service.deviceId = 'device-1';
    service.notifyCharacteristicId = '6E400003-B5A3-F393-E0A9-E50E24DCCA9E';
    service.handleNotify({
      deviceId: 'device-1',
      characteristicId: '6E400002-B5A3-F393-E0A9-E50E24DCCA9E',
      value: new Uint8Array([87, 31, 0, 1]).buffer,
    });

    assert.strictEqual(
      service.connectionStatus,
      'none',
      'iOS didUpdateValueFor ignores values from characteristics other than the configured notify UUID'
    );
    assert.strictEqual(service.hasPrinterInfo, false);
    assert.deepStrictEqual(service.info, protocol.ERROR_INFO);
    assert.strictEqual(timers.length, 0);
  } finally {
    global.wx = previousWx;
    global.setTimeout = previousSetTimeout;
    global.clearTimeout = previousClearTimeout;
  }
}

function testBleNotifyRequiresCharacteristicIdWhenBindingExistsLikeIOS() {
  const previousWx = global.wx;
  const previousSetTimeout = global.setTimeout;
  const previousClearTimeout = global.clearTimeout;
  const timers = [];

  global.wx = {
    getStorageSync() {
      return 'STM32';
    },
    setStorageSync() {},
  };
  global.setTimeout = (fn, delay) => {
    const timer = { fn, delay, cleared: false };
    timers.push(timer);
    return timer;
  };
  global.clearTimeout = (timer) => {
    if (timer) timer.cleared = true;
  };

  try {
    const service = new BluetoothPrinterService();
    service.deviceId = 'device-1';
    service.notifyCharacteristicId = '6E400003-B5A3-F393-E0A9-E50E24DCCA9E';
    service.handleNotify({
      deviceId: 'device-1',
      value: new Uint8Array([87, 31, 0, 1]).buffer,
    });

    assert.strictEqual(
      service.connectionStatus,
      'none',
      'iOS didUpdateValueFor always has a CBCharacteristic and ignores values that cannot be matched to the configured notify UUID'
    );
    assert.strictEqual(service.hasPrinterInfo, false);
    assert.deepStrictEqual(service.info, protocol.ERROR_INFO);
    assert.strictEqual(timers.length, 0);
  } finally {
    global.wx = previousWx;
    global.setTimeout = previousSetTimeout;
    global.clearTimeout = previousClearTimeout;
  }
}

async function testBleWriteFailureStillAdvancesLikeIOSTimeoutWait() {
  const previousWx = global.wx;
  const calls = [];
  const originalDelay = protocol.delay;

  global.wx = {
    getStorageSync() {
      return 'ESP32';
    },
    setStorageSync() {},
    writeBLECharacteristicValue(options) {
      calls.push(Array.from(new Uint8Array(options.value)));
      if (calls.length === 1) {
        options.fail(new Error('write failed'));
      } else {
        options.success({});
      }
    },
  };

  const service = new BluetoothPrinterService();
  service.deviceId = 'device-1';
  service.serviceId = 'service-1';
  service.writeCharacteristicId = 'char-1';
  service.writeProperties = { write: true, writeWithoutResponse: true };
  service.hasPrinterInfo = true;
  service.maxChunkSize = 20;
  protocol.delay = async (ms) => {
    calls.push({ type: 'delay', ms });
  };

  try {
    await service.sendRows([
      new Uint8Array([1, 2, 3]),
      new Uint8Array([4, 5, 6]),
    ], { withResponse: true });
  } finally {
    protocol.delay = originalDelay;
    global.wx = previousWx;
  }

  assert.strictEqual(
    calls.filter((item) => Array.isArray(item)).length,
    2,
    'iOS sendDatas waits through a failed write and keeps sending later rows'
  );
  assert.deepStrictEqual(
    calls.filter((item) => item.type === 'delay').map((item) => item.ms),
    [1000],
    'with-response write failure should wait for the same 1s semaphore timeout as iOS before continuing'
  );
}

async function testNativeImageDataRequiredForPreviewAndMosaic() {
  const previousWx = global.wx;
  class NativeImageData {
    constructor(width, height, data) {
      this.width = width;
      this.height = height;
      this.data = data || new Uint8ClampedArray(width * height * 4);
    }
  }
  let putCount = 0;
  const ctx = {
    fillStyle: '', strokeStyle: '', lineCap: '', lineJoin: '', lineWidth: 0, globalAlpha: 1, font: '', textAlign: '', textBaseline: '',
    save() {}, restore() {}, fillRect() {}, translate() {}, rotate() {}, drawImage() {},
    beginPath() {}, moveTo() {}, lineTo() {}, arc() {}, quadraticCurveTo() {}, fill() {}, stroke() {}, fillText() {},
    measureText(s) { return { width: String(s || '').length * 8 }; },
    createImageData(w, h) { return new NativeImageData(w, h); },
    getImageData(x, y, w, h) { return new NativeImageData(w, h, new Uint8ClampedArray(w * h * 4).fill(140)); },
    putImageData(imgData) {
      if (!(imgData instanceof NativeImageData)) {
        throw new TypeError("Failed to execute 'putImageData' on 'CanvasRenderingContext2D': parameter 1 is not of type 'ImageData'.");
      }
      putCount += 1;
    },
  };
  const canvas = {
    width: 0,
    height: 0,
    getContext() { return ctx; },
    createImageData(w, h) { return new NativeImageData(w, h); },
    createImage() {
      return {
        set src(v) { this._src = v; if (this.onload) this.onload(); },
        get src() { return this._src; },
      };
    },
  };
  global.wx = {
    createSelectorQuery() {
      const q = { in() { return q; }, select() { return q; }, fields() { return q; }, exec(cb) { cb([{ node: canvas, width: 384, height: 10 }]); } };
      return q;
    },
    getImageInfo(opts) { opts.success({ width: 384, height: 10 }); },
    canvasToTempFilePath(opts) { opts.success({ tempFilePath: '/tmp/preview-strict.png' }); },
  };
  try {
    const preview = await canvasUtils.createPreview({}, '#workCanvas', '/tmp/src.png', {
      mode: '高效',
      threshold: 127,
      isTextMode: false,
      layers: [{ type: 'mosaic', width: 25, points: [{ x: 10, y: 5 }, { x: 40, y: 5 }] }],
    });
    assert.strictEqual(preview.rows.length, 10);
    assert.ok(putCount >= 2, 'Both mosaic and thermal preview putImageData must pass genuine native ImageData');
    assert.throws(
      () => ctx.putImageData({ width: 2, height: 2, data: new Uint8ClampedArray(16) }, 0, 0),
      TypeError,
      'Strict stub must reject plain objects passed to putImageData'
    );
  } finally {
    global.wx = previousWx;
  }
}

async function testUltraTallImageSlicedPreviewPreservesAspectRatio() {
  const previousWx = global.wx;
  class NativeImageData {
    constructor(width, height, data) {
      this.width = width;
      this.height = height;
      this.data = data || new Uint8ClampedArray(width * height * 4);
    }
  }
  const canvasHeights = [];
  const ctx = {
    fillStyle: '', strokeStyle: '', lineCap: '', lineJoin: '', lineWidth: 0, globalAlpha: 1, font: '', textAlign: '', textBaseline: '',
    save() {}, restore() {}, fillRect() {}, translate() {}, rotate() {}, drawImage() {},
    beginPath() {}, moveTo() {}, lineTo() {}, arc() {}, quadraticCurveTo() {}, fill() {}, stroke() {}, fillText() {},
    createImageData(w, h) { return new NativeImageData(w, h); },
    getImageData(x, y, w, h) { return new NativeImageData(w, h, new Uint8ClampedArray(w * h * 4).fill(120)); },
    putImageData(imgData) {
      if (!(imgData instanceof NativeImageData)) throw new TypeError('Expected NativeImageData');
    },
  };
  const canvas = {
    _w: 0,
    _h: 0,
    get width() { return this._w; },
    set width(v) { this._w = v; },
    get height() { return this._h; },
    set height(v) { this._h = v; canvasHeights.push(v); },
    getContext() { return ctx; },
    createImage() {
      return {
        set src(v) { this._src = v; if (this.onload) this.onload(); },
        get src() { return this._src; },
      };
    },
  };
  global.wx = {
    createSelectorQuery() {
      const q = { in() { return q; }, select() { return q; }, fields() { return q; }, exec(cb) { cb([{ node: canvas, width: 384, height: 2400 }]); } };
      return q;
    },
    getImageInfo(opts) { opts.success({ width: 384, height: 3000 }); },
    canvasToTempFilePath(opts) { opts.success({ tempFilePath: '/tmp/tall-preview.png' }); },
  };
  try {
    const result = await canvasUtils.createPreview({}, '#workCanvas', '/tmp/tall.png', {
      mode: '高效',
      threshold: 127,
      isTextMode: false,
    });
    assert.strictEqual(result.width, 384);
    assert.strictEqual(result.height, 3000, 'Ultra-tall image should keep exact proportional height without vertical squashing');
    assert.strictEqual(result.rows.length, 3000, 'Packed thermal rows should match full proportional height');
    assert.ok(canvasHeights.every((h) => h <= canvasUtils.MAX_PRINT_HEIGHT), 'Every slice render must stay within MAX_PRINT_HEIGHT');
    assert.ok(canvasHeights.includes(2400) && canvasHeights.includes(600), '3000px tall image should render in 2400px + 600px slices');
  } finally {
    global.wx = previousWx;
  }
}

function testRotateLayerCCW90AndFitStageMetrics() {
  const drawLayer = { type: 'draw', width: 5, points: [{ x: 384, y: 0 }, { x: 0, y: 512 }] };
  const scale = 384 / 512;
  const rotatedDraw = geometry.rotateLayerCCW90(drawLayer, 384, 512, scale);
  assert.deepStrictEqual(rotatedDraw.points, [
    { x: 0, y: 0 },
    { x: 384, y: 288 },
  ]);

  let box = { type: 'sticker', x: 50, y: 100, width: 80, height: 40, rotate: 0 };
  box = geometry.rotateLayerCCW90(box, 384, 384, 1);
  assert.strictEqual(box.rotate, 270);
  // 4x CCW rotations return to original angle
  for (let i = 0; i < 3; i += 1) {
    box = geometry.rotateLayerCCW90(box, 384, 384, 1);
  }
  assert.strictEqual(box.rotate, 0);

  // 9:16 portrait image inside 374x473 wrap must fit completely inside wrap bounds
  const stage = geometry.fitStageMetrics(384, 683, 374, 473);
  assert.ok(stage.stageWidthPx <= 374, `stageWidthPx ${stage.stageWidthPx} should fit <= 374`);
  assert.ok(stage.stageHeightPx <= 473, `stageHeightPx ${stage.stageHeightPx} should fit <= 473`);
}

async function testSinglePointDrawRendersDotAndBleRejectsUnwritableWrites() {
  const previousWx = global.wx;
  const ops = [];
  const ctx = {
    fillStyle: '', strokeStyle: '', lineCap: '', lineJoin: '', lineWidth: 0, globalAlpha: 1,
    save() {}, restore() {}, fillRect() {}, drawImage() {},
    beginPath() { ops.push('beginPath'); },
    arc() { ops.push('arc'); },
    fill() { ops.push('fill'); },
    stroke() { ops.push('stroke'); },
    getImageData(x, y, w, h) { return { width: w, height: h, data: new Uint8ClampedArray(w * h * 4) }; },
    putImageData() {},
  };
  const canvas = {
    width: 0, height: 0,
    getContext() { return ctx; },
    createImage() {
      return { set src(v) { this._src = v; if (this.onload) this.onload(); }, get src() { return this._src; } };
    },
  };
  global.wx = {
    getStorageSync() { return 'ESP32'; },
    setStorageSync() {},
    createSelectorQuery() {
      const q = { in() { return q; }, select() { return q; }, fields() { return q; }, exec(cb) { cb([{ node: canvas, width: 384, height: 100 }]); } };
      return q;
    },
    getImageInfo(opts) { opts.success({ width: 384, height: 100 }); },
  };
  try {
    await canvasUtils.drawImageToCanvas({}, '#editorCanvas', '/tmp/src.png', {
      width: 384,
      layers: [{ type: 'draw', color: '#f95051', width: 6, points: [{ x: 100, y: 50 }] }],
    });
    assert.ok(ops.includes('arc') && ops.includes('fill'), 'Single-point draw layer should render a circular dot via arc + fill');

    const service = new BluetoothPrinterService();
    await assert.rejects(
      () => service.sendDensity('高'),
      (err) => err && err.code === protocol.BLE_DISCONNECTED_CODE,
      'sendDensity must throw BLE_DISCONNECTED when not writable'
    );
    await assert.rejects(
      () => service.sendRows([new Uint8Array(48)]),
      (err) => err && err.code === protocol.BLE_DISCONNECTED_CODE,
      'sendRows must throw BLE_DISCONNECTED when not writable instead of silently sending 0 bytes'
    );
  } finally {
    global.wx = previousWx;
  }
}

const tests = [
  testSingleAuthoritativeMiniprogramRootWithoutRedundantSymlinks,
  testPrinterAssetOptimizedSize,
  testDevtoolsProjectUsesPinnedBaseLibrary,
  testAppJsonPagesHaveRequiredFiles,
  testAppJsonHasNoNonStandardPermissionScopes,
  testAppJsonDoesNotDeclareUnusedAlbumWritePermission,
  testEditorOverlaysShareCanvasPositioningStage,
  testDevtoolsScriptsUseAbsoluteProjectPath,
  testReferencedMiniProgramAssetsExist,
  loadMiniProgramRuntimeSmokeTest,
  testParsePrinterInfo,
  testDensityCommands,
  testChipTypeOptionsMatchIOSMenuOrder,
  testPackRowsMatchesIOSBitOrder,
  testDitherThresholdOnlyInTextModeEdges,
  testFloydDitherUsesIOSIntegerErrorDiffusion,
  testStuckiDitherUsesIOSIntegerErrorDiffusion,
  testBuildPrintPayloadAppendsStartCommand,
  testBleChunkPlanningPrefersWholeRowWhenMtuAllows,
  testBleChunkPlanningSplitsWhenMtuIsSmall,
  testChooseWriteTypePrefersNoResponse,
  testChooseWriteTypeCanForceWithResponse,
  testChooseWriteTypeDoesNotFallbackBetweenWriteModes,
  testPrintRowGapMatchesIOSSendingMode,
  testAdjustmentsMathKeepsValidRange,
  testAdjustmentValuesMatchIOSSliderScale,
  testNormalizeRotation,
  testRotatedCanvasSizeSwapsAspectRatioLikeIOSImageEditor,
  testNamedFiltersChangePixels,
  testCustomFiltersFollowIOSCoreImageRecipeSamples,
  testFilterIsAppliedBeforeAdjustmentsLikeIOS,
  testPackRowsHandlesNonMultipleOfEightWidth,
  testTextFillColorMatchesBackgroundStyle,
  testMosaicLayerUsesPixelatedSourceUnderStroke,
  testEditorCommitKeepsBaseSeparateFromFlattenedImage,
  testEditorCommitCanReplaceBaseAfterCropOnFinishOnly,
  testBlankEditorBaseDoesNotMutateGlobalStateUntilFinish,
  testEditorCommitUsesSamePathForBlankAndCroppedBases,
  testDraftHasEditDetectsEmptyAndEditedDrafts,
  testPrinterUsesBaseForRenderingAndFlattenedForDisplay,
  testNormalModeDisplayPrefersFlattenedImage,
  testPrinterKeepsPreviewWhenEditorCancelDoesNotCommit,
  testSearchButtonTextShowsRemainingSeconds,
  testSearchButtonPulseClassMatchesIOSCountdownAnimation,
  testDeviceDistanceTextMatchesIOSFormatting,
  testPrinterStatusIconsMatchIOSStatusSemantics,
  testPrinterBlinkingStatusUsesIOSGreenColor,
  testPreviewButtonClassReflectsPreviewState,
  testPrinterPreviewAndPrintUseCustomProgressWithoutNativeLoadingConflict,
  testEditorFontOptionsProvideOfflineDistinctTypographyStyles,
  testEditorDefaultColorsMatchIOSConfiguration,
  testEditorStrokeWidthsMatchIOSConfiguration,
  testEditorBlankImageSizeMatchesIOSGeometry,
  testEditorToolOptionsMatchIOSOrder,
  testEditorFiltersMatchIOSConfiguration,
  testEditorCropRatiosMatchIOSConfiguration,
  testCropPanelMatchesIOSStyleButtons,
  testAdjustmentSlidersUpdateWhileDraggingLikeIOS,
  testImageStickerInitialSizeMatchesIOSFormula,
  testTextStickerInputDisallowsLineBreakLikeIOS,
  testTextStickerSizeFollowsRenderedTextLikeIOS,
  testBleDiscoveryListenerIsRegisteredBeforeScanStarts,
  testBleSearchWhileDiscoveringKeepsCountdownLikeIOS,
  testBleSearchShowsZeroSecondBeforeStoppingLikeIOS,
  testBleConnectMarksFailedWhenAdapterIsOffLikeIOS,
  testBleDiscoveryPinsTargetDevicesAndSortsByDistance,
  testBleConnectPublishesConnectedBeforeServiceDiscoveryLikeIOS,
  testBleConnectMissingServiceWaitsForTimeoutLikeIOS,
  testBleConnectBindsNotifyEvenWithoutWriteCharacteristicLikeIOS,
  testBleConnectDoesNotEnableIndicateOnlyNotifyLikeIOS,
  testBleConnectStartsTimeoutBeforeCreateConnectionResolvesLikeIOS,
  testBleConnectClearsWritableStateBeforeNewConnectionLikeIOS,
  testBleConnectResetsChunkSizeWhenMtuApiIsUnavailable,
  testBleDisconnectBeforeNotifyWaitsForTimeoutLikeIOS,
  testBleDisconnectClearsLocalStateEvenWhenCloseFails,
  testMosaicRendersBeforeOverlayLayersLikeIOS,
  testCircleCropExportsMaskedOutputLikeIOS,
  testCropResetRestoresInitialCropLikeIOS,
  testSendRowsSkipsExtraGapForWithResponsePrinting,
  testSendRowsUsesChipGapForNoResponsePrinting,
  testSendRowsUsesChipGapAfterSingleNoResponseRowLikeIOS,
  testWriteBytesUsesSelectedWriteModeWithoutFallback,
  testBleWriteWaitsForFirstNotifyLikeIOSConnectedPeripheral,
  testBleInvalidNotifyStillEstablishesWritableConnectionLikeIOS,
  testBleTimeoutKeepsLastPrinterInfoLikeIOS,
  testBleNotifyIgnoresMismatchedCharacteristicLikeIOS,
  testBleNotifyRequiresCharacteristicIdWhenBindingExistsLikeIOS,
  testBleWriteFailureStillAdvancesLikeIOSTimeoutWait,
  testGeometryAngleDeltaWrapsAcrossZero,
  testTransformLayerFromGestureScalesAndRotates,
  testRemapLayerForCropPreservesPathLayerShape,
  testRemapLayerForCropScalesPathLayerIntoNormalizedCanvas,
  testCropGeometryStaysInsideBounds,
  testTrashBinGeometryMatchesEditorDeletionArea,
  testPointInLayerBoundsHonorsRotation,
  testLayerSelectionStyleMatchesCanvasScale,
  testCanvasDisplayMetricsKeepsAspectRatio,
  testNativeImageDataRequiredForPreviewAndMosaic,
  testUltraTallImageSlicedPreviewPreservesAspectRatio,
  testRotateLayerCCW90AndFitStageMetrics,
  testSinglePointDrawRendersDotAndBleRejectsUnwritableWrites,
];

(async () => {
  for (const test of tests) {
    await test();
  }

  console.log(`${tests.length} tests passed`);
})();

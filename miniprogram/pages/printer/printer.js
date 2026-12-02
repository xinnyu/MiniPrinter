const app = getApp();
const {
  buildPrintPayload,
  ERROR_INFO,
  PRINT_CANCELLED_CODE,
  BLE_DISCONNECTED_CODE,
} = require('../../utils/protocol');
const { createPreview } = require('../../utils/canvas');
const { choosePrinterImageState, displayPathForNormalMode } = require('../../utils/editor-state');
const { previewButtonClass, printerStatusItems } = require('../../utils/ui-state');

const IDLE_PRINT_PROGRESS = {
  active: false,
  sentRows: 0,
  totalRows: 0,
  percent: 0,
};

Page({
  data: {
    info: ERROR_INFO,
    statusItems: printerStatusItems(ERROR_INFO),
    displayImagePath: '',
    originalImagePath: '',
    previewImagePath: '',
    editorDraft: null,
    isPreview: false,
    previewButtonClass: previewButtonClass(false),
    isTextMode: false,
    threshold: 127,
    modeOptions: ['高质量', '高效'],
    modeSelection: '高效',
    modeIndex: 1,
    densities: ['高', '中', '低'],
    printDensity: '中',
    densityIndex: 1,
    rows: [],
    isPrinting: false,
    isPreviewing: false,
    imageScale: 1,
    bleConnectionStatus: 'none',
    deviceType: 'ESP32',
    connectedDeviceName: '',
    printProgress: IDLE_PRINT_PROGRESS,
    previewDimensionsText: '',
  },

  onLoad() {
    this.bluetooth = app.globalData.bluetooth;
    this.unsubscribe = this.bluetooth.subscribe((snapshot) => {
      const info = snapshot.connectionStatus === 'failed' ? ERROR_INFO : snapshot.info;
      this.setData({
        info,
        statusItems: printerStatusItems(info),
        bleConnectionStatus: snapshot.connectionStatus,
        deviceType: snapshot.deviceType || this.data.deviceType,
        connectedDeviceName: snapshot.connectedDeviceName || '',
        printProgress: snapshot.printProgress || IDLE_PRINT_PROGRESS,
      });
    });
  },

  onShow() {
    const nextState = choosePrinterImageState(app.globalData, this.data);
    if (nextState.changed) {
      this.setData({
        originalImagePath: nextState.baseImagePath,
        displayImagePath: nextState.displayImagePath,
        previewImagePath: '',
        isPreview: false,
        previewButtonClass: previewButtonClass(false),
        rows: [],
        imageScale: 1,
        editorDraft: nextState.editorDraft,
        previewDimensionsText: '',
      });
    }
  },

  onUnload() {
    wx.hideLoading();
    if (this.bluetooth && typeof this.bluetooth.cancelPrint === 'function' && this.data.isPrinting) {
      this.bluetooth.cancelPrint();
    }
    if (this.imageActionTimer) {
      clearTimeout(this.imageActionTimer);
      this.imageActionTimer = null;
    }
    if (this.unsubscribe) this.unsubscribe();
  },

  showImageActions() {
    clearTimeout(this.imageActionTimer);
    const timer = setTimeout(() => {
      if (this.imageActionTimer === timer) {
        this.imageActionTimer = null;
      }
      wx.showActionSheet({
        alertText: '选择图片来源',
        itemList: ['拍照', '从相册选择', '开始空白图片'],
        success: (result) => {
          if (result.tapIndex === 0) this.chooseImage(['camera']);
          if (result.tapIndex === 1) this.chooseImage(['album']);
          if (result.tapIndex === 2) this.createBlankImage();
        },
      });
    }, 300);
    this.imageActionTimer = timer;
  },

  chooseImage(sourceType) {
    wx.chooseMedia({
      count: 1,
      mediaType: ['image'],
      sizeType: ['original'],
      sourceType,
      success: (result) => {
        const path = result.tempFiles[0].tempFilePath;
        app.globalData.currentImagePath = path;
        app.globalData.editedImagePath = '';
        app.globalData.editorBaseImagePath = path;
        app.globalData.editorDraft = null;
        this.setData({
          originalImagePath: path,
          displayImagePath: path,
          previewImagePath: '',
          isPreview: false,
          previewButtonClass: previewButtonClass(false),
          rows: [],
          imageScale: 1,
          editorDraft: null,
        });
      },
    });
  },

  createBlankImage() {
    app.globalData.currentImagePath = '';
    app.globalData.editedImagePath = '';
    app.globalData.editorBaseImagePath = '';
    app.globalData.editorDraft = null;
    this.setData({
      originalImagePath: '',
      displayImagePath: '',
      previewImagePath: '',
      isPreview: false,
      previewButtonClass: previewButtonClass(false),
      rows: [],
      imageScale: 1,
      editorDraft: null,
    });
    wx.navigateTo({ url: '/pages/editor/editor?blank=1' });
  },

  openEditor() {
    if (!this.data.originalImagePath) return;
    wx.navigateTo({ url: `/pages/editor/editor?src=${encodeURIComponent(this.data.originalImagePath)}` });
  },

  openConnectPage() {
    const pages = typeof getCurrentPages === 'function' ? getCurrentPages() : [];
    if (pages.length > 1) {
      wx.navigateBack({ delta: 1 });
    } else {
      wx.redirectTo({ url: '/pages/connect/connect' });
    }
  },

  handleStatusTap(event) {
    if (event.currentTarget.dataset.key !== 'connectionStatus') return;
    if (this.data.info.connectionStatus === 'error') {
      this.openConnectPage();
    }
  },

  toggleTextMode(event) {
    const value = event && event.detail && Array.isArray(event.detail.value)
      ? event.detail.value.includes('text')
      : !this.data.isTextMode;
    const isTextMode = value;
    this.setData({
      isTextMode,
      threshold: isTextMode ? 200 : 127,
    });
    if (this.data.isPreview) this.renderPreview();
  },

  changeThresholdChanging(event) {
    this.setData({ threshold: Number(event.detail.value) });
  },

  changeThreshold(event) {
    this.setData({ threshold: Number(event.detail.value) });
    this.renderPreview();
  },

  changeMode(event) {
    const modeIndex = Number(event.detail.value);
    this.setData({
      modeIndex,
      modeSelection: this.data.modeOptions[modeIndex],
    });
    if (this.data.isPreview) this.renderPreview();
  },

  showModeMenu() {
    wx.showActionSheet({
      itemList: this.data.modeOptions,
      success: (result) => {
        const modeIndex = result.tapIndex;
        if (modeIndex < 0 || modeIndex >= this.data.modeOptions.length) return;
        this.setData({
          modeIndex,
          modeSelection: this.data.modeOptions[modeIndex],
        });
        if (this.data.isPreview) this.renderPreview();
      },
    });
  },

  async changeDensity(event) {
    const densityIndex = Number(event.detail.value);
    const density = this.data.densities[densityIndex];
    this.setData({ densityIndex, printDensity: density });
    if (this.data.bleConnectionStatus !== 'connected') {
      wx.showToast({ title: '请先连接设备', icon: 'none' });
    }
    try {
      await this.bluetooth.sendDensity(density);
      wx.showToast({ title: `设置打印密度成功：${density}`, icon: 'none' });
    } catch (error) {
      wx.showToast({ title: '请先连接设备', icon: 'none' });
      console.error(error);
    }
  },

  showDensityMenu() {
    wx.showActionSheet({
      itemList: this.data.densities,
      success: (result) => {
        const densityIndex = result.tapIndex;
        if (densityIndex < 0 || densityIndex >= this.data.densities.length) return;
        const density = this.data.densities[densityIndex];
        this.setData({ densityIndex, printDensity: density });
        if (this.data.bleConnectionStatus !== 'connected') {
          wx.showToast({ title: '请先连接设备', icon: 'none' });
        }
        this.bluetooth.sendDensity(density).then(() => {
          wx.showToast({ title: `设置打印密度成功：${density}`, icon: 'none' });
        }).catch((error) => {
          wx.showToast({ title: '请先连接设备', icon: 'none' });
          console.error(error);
        });
      },
    });
  },

  async handlePreview() {
    if (!this.data.originalImagePath) {
      wx.showToast({ title: '请选择或拍摄一张图片再开始预览', icon: 'none' });
      return;
    }
    if (this.data.isPreviewing) return;
    if (this.data.isPreview) {
      this.setData({
        isPreview: false,
        previewButtonClass: previewButtonClass(false),
        displayImagePath: displayPathForNormalMode(app.globalData, this.data.originalImagePath),
        imageScale: 1,
      });
      return;
    }
    this.setData({ isPreviewing: true });
    try {
      await this.renderPreview();
    } finally {
      this.setData({ isPreviewing: false });
    }
  },

  async renderPreview() {
    try {
      const result = await createPreview(this, '#workCanvas', this.data.originalImagePath, {
        mode: this.data.modeSelection,
        threshold: this.data.threshold,
        isTextMode: this.data.isTextMode,
        layers: this.data.editorDraft ? this.data.editorDraft.layers : [],
        rotate: this.data.editorDraft ? this.data.editorDraft.rotate : 0,
        brightness: this.data.editorDraft ? this.data.editorDraft.brightness : 0,
        contrast: this.data.editorDraft ? this.data.editorDraft.contrast : 0,
        saturation: this.data.editorDraft ? this.data.editorDraft.saturation : 0,
        filter: this.data.editorDraft ? this.data.editorDraft.filter : '',
      });
      this.setData({
        isPreview: true,
        previewButtonClass: previewButtonClass(true),
        previewImagePath: result.path,
        displayImagePath: result.path,
        rows: result.rows,
        imageScale: 1,
        previewDimensionsText: result.width && result.height ? `${result.width} × ${result.height} px` : '',
      });
      return true;
    } catch (error) {
      wx.showToast({ title: '预览失败', icon: 'none' });
      console.error(error);
      return false;
    }
  },

  cancelPrint() {
    if (!this.data.isPrinting) return;
    if (this.bluetooth && typeof this.bluetooth.cancelPrint === 'function') {
      this.bluetooth.cancelPrint();
    }
  },

  async handlePrint() {
    if (this.data.isPrinting) return;
    if (this.data.bleConnectionStatus !== 'connected') {
      wx.showToast({ title: '请先连接设备', icon: 'none' });
    }
    if (!this.data.originalImagePath) {
      wx.showToast({ title: '请选择或拍摄一张图片再开始打印', icon: 'none' });
      return;
    }

    this.setData({ isPrinting: true });
    let loadingShown = false;
    try {
      if (!this.data.isPreview || !this.data.rows.length) {
        const ok = await this.renderPreview();
        if (!ok || !this.data.rows.length) return;
      }

      if (this.data.info.connectionStatus === 'error') {
        wx.showToast({ title: '未连接设备！', icon: 'none' });
        return;
      }
      if (this.data.info.paperStatus === 'error') {
        wx.showToast({ title: '缺纸中，请换纸后再打印', icon: 'none' });
        return;
      }

      wx.showLoading({ title: '下发中' });
      loadingShown = true;
      const payload = buildPrintPayload(this.data.rows);
      await this.bluetooth.sendPrintPayload(payload, {
        retryOnBusy: true,
        onProgress: (progress) => {
          this.setData({ printProgress: progress });
        },
      });
    } catch (error) {
      if (error && error.code === PRINT_CANCELLED_CODE) {
        wx.showToast({ title: '已取消打印', icon: 'none' });
      } else if (error && error.code === BLE_DISCONNECTED_CODE) {
        wx.showToast({ title: '蓝牙已断开，打印已中止', icon: 'none' });
      } else {
        wx.showToast({ title: '打印失败', icon: 'none' });
      }
      console.error(error);
    } finally {
      this.setData({
        isPrinting: false,
        printProgress: IDLE_PRINT_PROGRESS,
      });
      if (loadingShown) wx.hideLoading();
    }
  },
});

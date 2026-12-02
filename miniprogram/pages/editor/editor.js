const app = getApp();
const { drawImageToCanvas, exportCanvas, exportCropCanvas } = require('../../utils/canvas');
const { modelAdjustValueToSlider, sliderAdjustValueToModel } = require('../../utils/image');
const {
  DEFAULT_DRAW_COLOR,
  DEFAULT_TEXT_COLOR,
  DEFAULT_TEXT_FONT,
  BLANK_IMAGE_SIZE,
  DRAW_COLORS,
  EDITOR_CANVAS_WIDTH,
  EDITOR_STROKE_WIDTHS,
  ADJUST_TOOLS,
  EDITOR_TOOLS,
  CROP_RATIOS,
  FILTERS,
  FONT_FAMILIES,
  FONT_SIZE_RANGE,
  getTextFontLabel,
  imageStickerInitialSize,
  normalizeTextStickerInput,
  textStickerInitialSize,
} = require('../../utils/editor-options');
const { createEditorCommitState, draftHasEdit } = require('../../utils/editor-state');
const {
  angleBetween,
  centeredCropRect,
  distanceBetween,
  fitStageMetrics,
  layerSelectionStyle,
  moveRect,
  remapLayerForCrop,
  rotateLayerCCW90,
  pointInLayerBounds,
  pointInRect,
  signedAngleDelta,
  trashBinRect,
  transformLayerFromGesture,
} = require('../../utils/geometry');

function cloneDraft(draft) {
  return JSON.parse(JSON.stringify(draft));
}

function clearTextTapTimer(page) {
  if (page.textTapTimer) {
    clearTimeout(page.textTapTimer);
    page.textTapTimer = null;
  }
}

function clearSelectedLayerTimer(page) {
  if (page.selectedLayerTimer) {
    clearTimeout(page.selectedLayerTimer);
    page.selectedLayerTimer = null;
  }
}

function scheduleSelectedLayerTimer(page, selectedLayerIndex) {
  clearSelectedLayerTimer(page);
  page.selectedLayerTimer = setTimeout(() => {
    if (page.data.selectedLayerIndex === selectedLayerIndex) {
      page.setData({ selectedLayerStyle: '' });
    }
    page.selectedLayerTimer = null;
  }, 2000);
}

function clearToolRowsTimer(page) {
  if (page.toolRowsTimer) {
    clearTimeout(page.toolRowsTimer);
    page.toolRowsTimer = null;
  }
}

function scheduleToolRowsRestore(page) {
  clearToolRowsTimer(page);
  page.toolRowsTimer = setTimeout(() => {
    page.setData({ showTopTools: true, showBottomTools: true });
    page.scheduleStageMeasure();
    page.toolRowsTimer = null;
  }, 500);
}

function createEmptyDraft() {
  return {
    rotate: 0,
    crop: null,
    brightness: 0,
    contrast: 0,
    saturation: 0,
    filter: '',
    layers: [],
  };
}

function getStickerOriginFrame(size, canvasWidth, canvasHeight) {
  const width = Math.max(1, Number(canvasWidth || EDITOR_CANVAS_WIDTH));
  const height = Math.max(1, Number(canvasHeight || BLANK_IMAGE_SIZE.height));
  return {
    x: (width - size.width) / 2,
    y: (height - size.height) / 2,
  };
}

function resizeTextLayerToContent(layer) {
  const nextSize = textStickerInitialSize(layer.text, layer.fontSize, layer.fontFamily);
  const centerX = layer.x + layer.width / 2;
  const centerY = layer.y + layer.height / 2;
  layer.width = nextSize.width;
  layer.height = nextSize.height;
  layer.x = centerX - nextSize.width / 2;
  layer.y = centerY - nextSize.height / 2;
}

function computeUseLiveCanvas(activeTool, showStickerPanel, showFontPanel) {
  return (activeTool === 'draw' || activeTool === 'mosaic') && !showStickerPanel && !showFontPanel;
}

function createInitialWrapBounds() {
  try {
    const info = typeof wx !== 'undefined' && typeof wx.getSystemInfoSync === 'function'
      ? wx.getSystemInfoSync()
      : { windowWidth: 375, windowHeight: 667 };
    return {
      width: Math.max(160, (info.windowWidth || 375) - 16),
      height: Math.max(200, (info.windowHeight || 667) - 190),
    };
  } catch (error) {
    return { width: 340, height: 460 };
  }
}

const MIN_CROP_SIZE = 45;
const INITIAL_WRAP = createInitialWrapBounds();
const INITIAL_METRICS = fitStageMetrics(
  EDITOR_CANVAS_WIDTH,
  BLANK_IMAGE_SIZE.height,
  INITIAL_WRAP.width,
  INITIAL_WRAP.height
);

Page({
  data: {
    sourcePath: '',
    previewSnapshotPath: '',
    useLiveCanvas: false,
    activeTool: '',
    colors: DRAW_COLORS,
    editorTools: EDITOR_TOOLS,
    drawColor: DEFAULT_DRAW_COLOR,
    stickers: Array.from({ length: 18 }, (_, index) => `/assets/stickers/imageSticker${index + 1}.png`),
    filters: FILTERS,
    fontFamilies: FONT_FAMILIES,
    textColor: DEFAULT_TEXT_COLOR,
    textFontSize: FONT_SIZE_RANGE.defaultValue,
    textFontSizeMin: FONT_SIZE_RANGE.min,
    textFontSizeMax: FONT_SIZE_RANGE.max,
    textFontFamily: DEFAULT_TEXT_FONT,
    textFontLabel: getTextFontLabel(DEFAULT_TEXT_FONT),
    textStyle: 'normal',
    showFontPanel: false,
    showStickerPanel: false,
    showTopTools: true,
    showBottomTools: true,
    cropRatios: CROP_RATIOS,
    selectedCropRatio: 'custom',
    draft: {
      rotate: 0,
      crop: null,
      brightness: 0,
      contrast: 0,
      saturation: 0,
      filter: '',
      layers: [],
    },
    adjustTools: ADJUST_TOOLS,
    selectedAdjustTool: 'brightness',
    adjustValue: 0,
    history: [],
    historyIndex: 0,
    pathUndoDisabled: true,
    pathRedoDisabled: true,
    undoDisabled: true,
    redoDisabled: true,
    selectedLayerIndex: -1,
    canvasWidth: EDITOR_CANVAS_WIDTH,
    canvasHeight: BLANK_IMAGE_SIZE.height,
    stageWidthPx: INITIAL_METRICS.stageWidthPx,
    stageHeightPx: INITIAL_METRICS.stageHeightPx,
    canvasStyle: INITIAL_METRICS.canvasStyle,
    cropMaskStyle: INITIAL_METRICS.cropMaskStyle,
    cropBox: null,
    cropBoxStyle: '',
    brightness: 0,
    contrast: 0,
    saturation: 0,
    showTrashBin: false,
    trashBinStyle: '',
    trashBinActive: false,
    selectedLayerStyle: '',
  },

  initRenderCache() {
    this.renderCache = {
      canvas: null,
      ctx: null,
      sourcePath: '',
      imageInfo: null,
      sourceImage: null,
      stickerImages: new Map(),
      basePixelsKey: '',
      basePixelsData: null,
    };
  },

  async onLoad(query) {
    this.initRenderCache();
    this.wrapBounds = createInitialWrapBounds();
    this.isRendering = false;
    this.needsRerender = false;
    this.needsSnapshotExport = false;
    this.renderWaiters = [];
    this.pendingBlank = query.blank === '1';
    const sourcePath = this.pendingBlank ? '' : decodeURIComponent(query.src || app.globalData.editorBaseImagePath || app.globalData.currentImagePath || '');
    const draft = this.pendingBlank
      ? createEmptyDraft()
      : (app.globalData.editorDraft ? cloneDraft(app.globalData.editorDraft) : createEmptyDraft());
    this.setData({
      sourcePath,
      previewSnapshotPath: sourcePath,
      useLiveCanvas: false,
      draft,
      brightness: modelAdjustValueToSlider(draft.brightness),
      contrast: modelAdjustValueToSlider(draft.contrast),
      saturation: modelAdjustValueToSlider(draft.saturation),
      selectedAdjustTool: 'brightness',
      adjustValue: modelAdjustValueToSlider(draft.brightness),
      history: [cloneDraft(draft)],
      historyIndex: 0,
      selectedCropRatio: this.getInitialCropRatio(draft),
    });
    this.updateUndoRedoState('');
    if (sourcePath) await this.render({ forceSnapshot: true });
  },

  async onReady() {
    this.measureCanvasWrap();
    if (this.pendingBlank) {
      try {
        const sourcePath = await this.createBlankBase();
        this.setData({ sourcePath, previewSnapshotPath: sourcePath });
        await this.render({ forceSnapshot: true });
        this.pendingBlank = false;
      } catch (error) {
        console.error('createBlankBase failed', error);
      }
    }
  },

  onUnload() {
    wx.hideLoading();
    clearTimeout(this.adjustHistoryTimer);
    clearTimeout(this.textHistoryTimer);
    clearTimeout(this.textTapTimer);
    clearTimeout(this.canvasMeasureTimer);
    clearSelectedLayerTimer(this);
    clearToolRowsTimer(this);
    this.adjustHistoryTimer = null;
    this.textHistoryTimer = null;
    this.textTapTimer = null;
    this.canvasMeasureTimer = null;
    this.toolRowsTimer = null;
    this.textTapState = null;
    this.renderCache = null;
  },

  scheduleStageMeasure() {
    if (this.canvasMeasureTimer) {
      clearTimeout(this.canvasMeasureTimer);
    }
    this.canvasMeasureTimer = setTimeout(() => {
      this.canvasMeasureTimer = null;
      this.measureCanvasWrap();
    }, 30);
  },

  measureCanvasWrap() {
    if (typeof wx === 'undefined' || typeof wx.createSelectorQuery !== 'function') return;
    wx.createSelectorQuery()
      .in(this)
      .select('.canvas-wrap')
      .boundingClientRect()
      .select('.canvas-stage')
      .boundingClientRect()
      .exec((result) => {
        if (!Array.isArray(result)) return;
        const wrapRect = result[0];
        const stageRect = result[1];
        if (stageRect && stageRect.width > 0 && stageRect.height > 0) {
          this.canvasRect = stageRect;
        }
        if (wrapRect && wrapRect.width > 0 && wrapRect.height > 0) {
          const availW = Math.max(80, wrapRect.width - 16);
          const availH = Math.max(80, wrapRect.height - 16);
          const prev = this.wrapBounds || {};
          if (Math.abs((prev.width || 0) - availW) > 1 || Math.abs((prev.height || 0) - availH) > 1) {
            this.wrapBounds = { width: availW, height: availH };
            this.updateCanvasDisplay(this.data.canvasHeight, this.data.canvasWidth);
          }
        }
      });
  },

  measureCanvas() {
    if (typeof wx === 'undefined' || typeof wx.createSelectorQuery !== 'function') return;
    wx.createSelectorQuery()
      .in(this)
      .select('.canvas-stage')
      .boundingClientRect()
      .exec((result) => {
        if (result && result[0] && result[0].width > 0 && result[0].height > 0) {
          this.canvasRect = result[0];
        }
      });
  },

  async createBlankBase() {
    const query = await this.getEditorCanvas();
    const canvas = query.node;
    canvas.width = BLANK_IMAGE_SIZE.width;
    canvas.height = BLANK_IMAGE_SIZE.height;
    const ctx = canvas.getContext('2d');
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    const file = await exportCanvas(canvas, canvas.width, canvas.height);
    return file.tempFilePath;
  },

  pushHistory() {
    const history = this.data.history.slice(0, this.data.historyIndex + 1);
    history.push(cloneDraft(this.data.draft));
    this.setData({
      history,
      historyIndex: history.length - 1,
    });
    this.updateUndoRedoState();
  },

  pathLayerCount(tool, draft = this.data.draft) {
    return this.pathLayers(tool, draft).length;
  },

  pathLayers(tool, draft = this.data.draft) {
    if (tool !== 'draw' && tool !== 'mosaic') return [];
    return ((draft && draft.layers) || []).filter((layer) => layer.type === tool);
  },

  nextPathRedoLayer(tool) {
    if (tool !== 'draw' && tool !== 'mosaic') return null;
    const currentCount = this.pathLayerCount(tool);
    const history = this.data.history || [];
    const nextDraft = history[this.data.historyIndex + 1];
    const nextLayers = this.pathLayers(tool, nextDraft);
    if (nextLayers.length > currentCount) return nextLayers[currentCount];

    const currentHistoryDraft = history[this.data.historyIndex];
    const currentHistoryLayers = this.pathLayers(tool, currentHistoryDraft);
    if (currentHistoryLayers.length > currentCount) return currentHistoryLayers[currentCount];
    return null;
  },

  updatePathUndoRedoState(tool = this.data.activeTool) {
    this.updateUndoRedoState(tool);
  },

  updateUndoRedoState(tool = this.data.activeTool) {
    const isPathTool = tool === 'draw' || tool === 'mosaic';
    const pathUndoDisabled = isPathTool ? this.pathLayerCount(tool) <= 0 : true;
    const pathRedoDisabled = isPathTool ? !this.nextPathRedoLayer(tool) : true;
    const historyLength = (this.data.history || []).length;
    const historyIndex = Number(this.data.historyIndex || 0);
    const globalUndoDisabled = historyIndex <= 0;
    const globalRedoDisabled = historyIndex >= historyLength - 1;
    this.setData({
      pathUndoDisabled,
      pathRedoDisabled,
      undoDisabled: isPathTool ? pathUndoDisabled : globalUndoDisabled,
      redoDisabled: isPathTool ? pathRedoDisabled : globalRedoDisabled,
    });
  },

  syncLiveCanvasMode(nextTool = this.data.activeTool, showStickerPanel = this.data.showStickerPanel, showFontPanel = this.data.showFontPanel) {
    const nextLive = computeUseLiveCanvas(nextTool, showStickerPanel, showFontPanel);
    if (nextLive !== this.data.useLiveCanvas) {
      this.setData({ useLiveCanvas: nextLive });
      if (!nextLive && this.data.sourcePath) {
        this.exportCurrentCanvasSnapshot();
      }
    }
  },

  async exportCurrentCanvasSnapshot() {
    if (!this.data.sourcePath) return;
    try {
      const canvas = (this.renderCache && this.renderCache.canvas) || (await this.getEditorCanvas()).node;
      const width = canvas.width || this.data.canvasWidth || EDITOR_CANVAS_WIDTH;
      const height = canvas.height || this.data.canvasHeight || BLANK_IMAGE_SIZE.height;
      const file = await exportCanvas(canvas, width, height);
      if (file && file.tempFilePath) {
        this.setData({ previewSnapshotPath: file.tempFilePath });
      }
    } catch (error) {
      console.warn('exportCurrentCanvasSnapshot failed', error);
    }
  },

  async render(options = {}) {
    if (!this.data.sourcePath) return;
    const wantSnapshot = Boolean(options.forceSnapshot || !this.data.useLiveCanvas);
    if (this.isRendering) {
      this.needsRerender = true;
      if (wantSnapshot) this.needsSnapshotExport = true;
      return new Promise((resolve) => {
        this.renderWaiters.push(resolve);
      });
    }

    this.isRendering = true;
    this.needsRerender = false;
    this.needsSnapshotExport = wantSnapshot;

    try {
      let shouldContinue = true;
      while (shouldContinue) {
        shouldContinue = false;
        const shouldExportSnapshot = this.needsSnapshotExport || !this.data.useLiveCanvas;
        this.needsSnapshotExport = false;
        try {
          if (!this.renderCache) this.initRenderCache();
          const draft = this.data.draft;
          const result = await drawImageToCanvas(this, '#editorCanvas', this.data.sourcePath, {
            width: EDITOR_CANVAS_WIDTH,
            layers: draft.layers,
            rotate: draft.rotate,
            brightness: draft.brightness,
            contrast: draft.contrast,
            saturation: draft.saturation,
            filter: draft.filter,
            cache: this.renderCache,
          });
          if (result.height !== this.data.canvasHeight || result.width !== this.data.canvasWidth) {
            this.updateCanvasDisplay(result.height, result.width);
            if (this.data.cropBox) {
              this.setCropBox(this.data.cropBox);
            }
          }
          if (shouldExportSnapshot && result.canvas) {
            try {
              const file = await exportCanvas(result.canvas, result.width, result.height);
              if (file && file.tempFilePath) {
                this.setData({ previewSnapshotPath: file.tempFilePath });
              }
            } catch (exportError) {
              console.warn('exportCanvas snapshot failed', exportError);
            }
          }
        } catch (renderError) {
          console.error('Editor render failed', renderError);
        }

        if (this.needsRerender) {
          this.needsRerender = false;
          shouldContinue = true;
        }
      }
    } finally {
      this.isRendering = false;
      const waiters = this.renderWaiters.splice(0, this.renderWaiters.length);
      waiters.forEach((resolve) => resolve());
    }
  },

  selectTool(event) {
    const activeTool = event.currentTarget.dataset.tool;
    const toggleTools = ['draw', 'mosaic', 'filter', 'adjust'];
    if (toggleTools.includes(activeTool) && this.data.activeTool === activeTool) {
      this.setData({ activeTool: '' });
      this.syncLiveCanvasMode('');
      this.updateUndoRedoState('');
      this.scheduleStageMeasure();
      return;
    }
    if (activeTool === 'crop') {
      this.beginCrop();
      return;
    }
    if (activeTool === 'sticker') {
      this.showStickerPanel();
      return;
    }
    if (activeTool === 'text') {
      this.showFontPanel();
      return;
    }
    const nextData = { activeTool };
    if (activeTool === 'draw' || activeTool === 'mosaic') {
      clearSelectedLayerTimer(this);
      nextData.selectedLayerIndex = -1;
      nextData.selectedLayerStyle = '';
    }
    this.setData(nextData);
    this.syncLiveCanvasMode(activeTool);
    if (activeTool === 'adjust') {
      this.syncAdjustControlsFromSelected(this.data.selectedAdjustTool || 'brightness');
    }
    if (activeTool === 'text' && this.data.selectedLayerIndex >= 0) {
      this.syncTextControlsFromSelected();
    }
    this.updateUndoRedoState(activeTool);
    this.scheduleStageMeasure();
  },

  selectDrawColor(event) {
    this.setData({ drawColor: event.currentTarget.dataset.color });
  },

  isInteractionPanelOpen() {
    return !!(this.data.showStickerPanel || this.data.showFontPanel);
  },

  stageScaleX() {
    return (this.data.stageWidthPx || INITIAL_METRICS.stageWidthPx) / Math.max(1, this.data.canvasWidth || EDITOR_CANVAS_WIDTH);
  },

  stageScaleY() {
    return (this.data.stageHeightPx || INITIAL_METRICS.stageHeightPx) / Math.max(1, this.data.canvasHeight || BLANK_IMAGE_SIZE.height);
  },

  buildTrashBinStyle(bin) {
    if (!bin) return '';
    const scaleX = this.stageScaleX();
    const scaleY = this.stageScaleY();
    return `left:${Math.round(bin.x * scaleX)}px;top:${Math.round(bin.y * scaleY)}px;width:${Math.round(bin.width * scaleX)}px;height:${Math.round(bin.height * scaleY)}px;`;
  },

  touchStart(event) {
    if (this.isInteractionPanelOpen() || this.data.activeTool === 'crop') return;
    clearSelectedLayerTimer(this);
    clearToolRowsTimer(this);
    this.measureCanvas();
    const point = this.toCanvasPoint(event.touches[0]);
    this.touchState = {
      start: point,
      last: point,
      moved: false,
      initialDistance: this.getTouchDistance(event.touches),
      initialAngle: this.getTouchAngle(event.touches),
      initialLayer: null,
    };

    if (this.data.activeTool !== 'draw' && this.data.activeTool !== 'mosaic') {
      const selectedLayerIndex = this.findLayerAt(point);
      this.touchState.selectedLayerIndex = selectedLayerIndex;
      if (
        selectedLayerIndex !== this.data.selectedLayerIndex ||
        this.data.draft.layers[selectedLayerIndex]?.type !== 'text'
      ) {
        clearTextTapTimer(this);
        this.textTapState = null;
      }
      if (selectedLayerIndex >= 0) {
        this.touchState.initialLayer = cloneDraft(this.data.draft.layers[selectedLayerIndex]);
        this.touchState.trashBounds = trashBinRect({
          width: this.data.canvasWidth || EDITOR_CANVAS_WIDTH,
          height: this.data.canvasHeight,
        });
      }
      const trashBinStyle = this.buildTrashBinStyle(this.touchState.trashBounds);
      this.setData({
        selectedLayerIndex,
        showTrashBin: selectedLayerIndex >= 0,
        ...(selectedLayerIndex >= 0 ? { showTopTools: false, showBottomTools: false } : {}),
        trashBinStyle,
        trashBinActive: false,
        selectedLayerStyle: this.buildSelectedLayerStyle(selectedLayerIndex),
      });
      return;
    }

    const layer = {
      type: this.data.activeTool,
      color: this.data.drawColor,
      width: EDITOR_STROKE_WIDTHS[this.data.activeTool],
      points: [point],
    };
    const draft = cloneDraft(this.data.draft);
    draft.layers.push(layer);
    this.setData({ draft, showTopTools: false, showBottomTools: false });
    this.render();
  },

  async touchMove(event) {
    if (!this.touchState || this.data.activeTool === 'crop') return;
    try {
      const point = this.toCanvasPoint(event.touches[0]);
      const dx = point.x - this.touchState.last.x;
      const dy = point.y - this.touchState.last.y;
      this.touchState.last = point;
      this.touchState.moved = true;

      const draft = cloneDraft(this.data.draft);
      if (this.data.activeTool === 'draw' || this.data.activeTool === 'mosaic') {
        const layer = draft.layers[draft.layers.length - 1];
        if (!layer) return;
        layer.points.push(point);
      } else if (this.data.selectedLayerIndex >= 0) {
        let layer = draft.layers[this.data.selectedLayerIndex];
        if (!layer) return;
        const gesture = { dx, dy };
        if (event.touches.length >= 2 && this.touchState.initialDistance > 0 && this.touchState.initialLayer) {
          const nextDistance = this.getTouchDistance(event.touches);
          const nextAngle = this.getTouchAngle(event.touches);
          gesture.dx = point.x - this.touchState.start.x;
          gesture.dy = point.y - this.touchState.start.y;
          gesture.scale = nextDistance / this.touchState.initialDistance;
          gesture.rotationDelta = signedAngleDelta(this.touchState.initialAngle, nextAngle);
          gesture.initialLayer = this.touchState.initialLayer;
        }
        layer = transformLayerFromGesture(layer, gesture);
        draft.layers[this.data.selectedLayerIndex] = layer;
        this.clampLayer(layer);
        if (this.touchState.trashBounds) {
          const center = {
            x: layer.x + layer.width / 2,
            y: layer.y + layer.height / 2,
          };
          this.touchState.inTrash = pointInRect(center, this.touchState.trashBounds);
          this.setData({ trashBinActive: this.touchState.inTrash });
        }
        this.setData({ selectedLayerStyle: this.buildSelectedLayerStyle(this.data.selectedLayerIndex, layer) });
      } else {
        return;
      }

      this.setData({ draft });
      await this.render();
    } catch (error) {
      console.error('Editor touchMove error', error);
    }
  },

  touchEnd() {
    if (!this.touchState) return;
    const shouldDelete = this.touchState.inTrash && this.data.selectedLayerIndex >= 0;
    const shouldToggleToolRows =
      !this.touchState.moved &&
      this.touchState.selectedLayerIndex < 0 &&
      this.data.activeTool !== 'draw' &&
      this.data.activeTool !== 'mosaic';
    if (!this.touchState.moved && this.data.selectedLayerIndex >= 0) {
      const draft = cloneDraft(this.data.draft);
      if (this.data.selectedLayerIndex < draft.layers.length - 1) {
        const [layer] = draft.layers.splice(this.data.selectedLayerIndex, 1);
        draft.layers.push(layer);
        this.setData({
          draft,
          selectedLayerIndex: draft.layers.length - 1,
        });
      }
    }
    if (!this.touchState.moved && this.data.selectedLayerIndex >= 0) {
      const layer = this.data.draft.layers[this.data.selectedLayerIndex];
      if (layer && layer.type === 'text') {
        const now = Date.now();
        const tappedTextRecently =
          this.textTapState &&
          this.textTapState.index === this.data.selectedLayerIndex &&
          now - this.textTapState.at <= 2000;

        if (tappedTextRecently) {
          clearTextTapTimer(this);
          this.editTextLayer(this.data.selectedLayerIndex);
        } else {
          this.setData({ activeTool: 'text' });
          this.syncLiveCanvasMode('text');
          this.syncTextControlsFromSelected();
          this.scheduleStageMeasure();
          clearTextTapTimer(this);
          this.textTapState = {
            index: this.data.selectedLayerIndex,
            at: now,
          };
          this.textTapTimer = setTimeout(() => {
            this.textTapState = null;
            this.textTapTimer = null;
          }, 2000);
        }
      }
    }
    if (shouldDelete) {
      const draft = cloneDraft(this.data.draft);
      draft.layers.splice(this.data.selectedLayerIndex, 1);
      clearTextTapTimer(this);
      clearSelectedLayerTimer(this);
      this.textTapState = null;
      this.setData({ draft, selectedLayerIndex: -1 });
      this.pushHistory();
      this.render({ forceSnapshot: true });
    } else if (this.touchState.moved || this.data.activeTool === 'draw' || this.data.activeTool === 'mosaic') {
      this.pushHistory();
      if (this.data.activeTool === 'draw' || this.data.activeTool === 'mosaic') {
        this.render({ forceSnapshot: true });
      }
    }
    const shouldDelayToolRowsRestore =
      (this.data.activeTool === 'draw' || this.data.activeTool === 'mosaic') &&
      !shouldDelete;
    const nextToolRowsVisible = shouldDelayToolRowsRestore ? false : (shouldToggleToolRows ? !this.data.showBottomTools : true);
    const shouldKeepSelectionFrame =
      !shouldDelete &&
      this.data.activeTool !== 'draw' &&
      this.data.activeTool !== 'mosaic' &&
      this.data.selectedLayerIndex >= 0;
    this.setData({
      showTrashBin: false,
      showTopTools: nextToolRowsVisible,
      showBottomTools: nextToolRowsVisible,
      trashBinStyle: '',
      trashBinActive: false,
      selectedLayerStyle: shouldKeepSelectionFrame ? this.buildSelectedLayerStyle(this.data.selectedLayerIndex) : '',
    });
    if (shouldKeepSelectionFrame) {
      scheduleSelectedLayerTimer(this, this.data.selectedLayerIndex);
    } else {
      clearSelectedLayerTimer(this);
    }
    if (shouldDelayToolRowsRestore) {
      scheduleToolRowsRestore(this);
    } else {
      this.scheduleStageMeasure();
    }
    this.touchState = null;
  },

  toCanvasPoint(touch) {
    const logicalW = Math.max(1, this.data.canvasWidth || EDITOR_CANVAS_WIDTH);
    const logicalH = Math.max(1, this.data.canvasHeight || BLANK_IMAGE_SIZE.height);
    const rect = this.canvasRect || {
      left: 0,
      top: 0,
      width: this.data.stageWidthPx || INITIAL_METRICS.stageWidthPx,
      height: this.data.stageHeightPx || INITIAL_METRICS.stageHeightPx,
    };
    const touchX = touch.x != null ? touch.x : (touch.clientX != null ? touch.clientX : touch.pageX);
    const touchY = touch.y != null ? touch.y : (touch.clientY != null ? touch.clientY : touch.pageY);
    return {
      x: Math.max(0, Math.min(logicalW, (touchX - rect.left) * logicalW / Math.max(1, rect.width))),
      y: Math.max(0, Math.min(logicalH, (touchY - rect.top) * logicalH / Math.max(1, rect.height))),
    };
  },

  buildSelectedLayerStyle(selectedLayerIndex, layerOverride) {
    const layer = layerOverride || this.data.draft.layers[selectedLayerIndex];
    if (!layer || layer.type === 'draw' || layer.type === 'mosaic') return '';
    return layerSelectionStyle(
      layer,
      this.data.canvasWidth || EDITOR_CANVAS_WIDTH,
      this.data.canvasHeight,
      this.data.stageWidthPx || INITIAL_METRICS.stageWidthPx,
      'px'
    );
  },

  getTouchDistance(touches) {
    if (!touches || touches.length < 2) return 0;
    const first = this.toCanvasPoint(touches[0]);
    const second = this.toCanvasPoint(touches[1]);
    return distanceBetween(first, second);
  },

  getTouchAngle(touches) {
    if (!touches || touches.length < 2) return 0;
    const first = this.toCanvasPoint(touches[0]);
    const second = this.toCanvasPoint(touches[1]);
    return angleBetween(first, second);
  },

  findLayerAt(point) {
    const layers = this.data.draft.layers;
    for (let index = layers.length - 1; index >= 0; index -= 1) {
      const layer = layers[index];
      if (layer.type !== 'sticker' && layer.type !== 'text' && layer.type !== 'image') continue;
      if (pointInLayerBounds(point, layer)) {
        return index;
      }
    }
    return -1;
  },

  async addSticker(event) {
    const src = event.currentTarget.dataset.src;
    const logicalW = this.data.canvasWidth || EDITOR_CANVAS_WIDTH;
    let size = { width: 120, height: 120 };
    try {
      const info = await new Promise((resolve, reject) => {
        wx.getImageInfo({
          src,
          success: resolve,
          fail: reject,
        });
      });
      size = imageStickerInitialSize(info.width, info.height, logicalW);
    } catch (error) {
      console.warn('getImageInfo failed for sticker', error);
    }
    const draft = cloneDraft(this.data.draft);
    const origin = getStickerOriginFrame(size, logicalW, this.data.canvasHeight);
    draft.layers.push({
      type: 'sticker',
      src,
      x: origin.x,
      y: origin.y,
      width: size.width,
      height: size.height,
      rotate: 0,
    });
    const selectedLayerIndex = draft.layers.length - 1;
    this.setData({
      draft,
      activeTool: '',
      selectedLayerIndex,
      selectedLayerStyle: this.buildSelectedLayerStyle(selectedLayerIndex, draft.layers[selectedLayerIndex]),
      showStickerPanel: false,
      showTopTools: true,
      showBottomTools: true,
      useLiveCanvas: false,
    });
    scheduleSelectedLayerTimer(this, selectedLayerIndex);
    this.pushHistory();
    this.scheduleStageMeasure();
    await this.render({ forceSnapshot: true });
  },

  showStickerPanel() {
    this.setData({
      showStickerPanel: true,
      showTopTools: false,
      showBottomTools: false,
      useLiveCanvas: false,
    });
    this.exportCurrentCanvasSnapshot();
  },

  hideStickerPanel() {
    const nextLive = computeUseLiveCanvas(this.data.activeTool, false, this.data.showFontPanel);
    this.setData({
      showStickerPanel: false,
      showTopTools: true,
      showBottomTools: true,
      useLiveCanvas: nextLive,
    });
    this.scheduleStageMeasure();
  },

  addText() {
    wx.showModal({
      title: '添加文字',
      editable: true,
      placeholderText: '输入要打印的文字',
      success: async (result) => {
        const text = normalizeTextStickerInput(result.content);
        if (!result.confirm || !text) return;
        const draft = cloneDraft(this.data.draft);
        const size = textStickerInitialSize(text, this.data.textFontSize, this.data.textFontFamily);
        const origin = getStickerOriginFrame(size, this.data.canvasWidth, this.data.canvasHeight);
        draft.layers.push({
          type: 'text',
          text,
          x: origin.x,
          y: origin.y,
          width: size.width,
          height: size.height,
          fontSize: this.data.textFontSize,
          color: this.data.textColor,
          fontFamily: this.data.textFontFamily,
          style: this.data.textStyle,
        });
        const selectedLayerIndex = draft.layers.length - 1;
        this.setData({
          draft,
          activeTool: 'text',
          selectedLayerIndex,
          selectedLayerStyle: this.buildSelectedLayerStyle(selectedLayerIndex, draft.layers[selectedLayerIndex]),
          showBottomTools: true,
          useLiveCanvas: false,
        });
        scheduleSelectedLayerTimer(this, selectedLayerIndex);
        this.pushHistory();
        this.scheduleStageMeasure();
        await this.render({ forceSnapshot: true });
      },
    });
  },

  editTextLayer(index) {
    const current = this.data.draft.layers[index];
    wx.showModal({
      title: '编辑文字',
      content: current.text || '',
      editable: true,
      placeholderText: current.text || '',
      success: async (result) => {
        if (!result.confirm) return;
        const draft = cloneDraft(this.data.draft);
        const text = normalizeTextStickerInput(result.content);
        if (!text) {
          draft.layers.splice(index, 1);
          clearTextTapTimer(this);
          clearSelectedLayerTimer(this);
          this.textTapState = null;
          this.setData({ draft, selectedLayerIndex: -1, selectedLayerStyle: '' });
        } else {
          clearSelectedLayerTimer(this);
          scheduleSelectedLayerTimer(this, index);
          this.setData({
            selectedLayerIndex: index,
            selectedLayerStyle: this.buildSelectedLayerStyle(index, draft.layers[index]),
          });
          if (draft.layers[index].text === text) return;
          draft.layers[index].text = text;
          resizeTextLayerToContent(draft.layers[index]);
          this.clampLayer(draft.layers[index]);
          this.setData({
            draft,
            selectedLayerStyle: this.buildSelectedLayerStyle(index, draft.layers[index]),
          });
        }
        this.pushHistory();
        await this.render({ forceSnapshot: true });
      },
    });
  },

  async editSelectedTextContent() {
    if (!this.hasSelectedTextLayer()) return;
    this.editTextLayer(this.data.selectedLayerIndex);
  },

  showFontPanel(event) {
    const mode = event && event.currentTarget && event.currentTarget.dataset && event.currentTarget.dataset.mode;
    if (mode === 'edit' && this.hasSelectedTextLayer()) {
      this.openSelectedTextFontPanel();
      return;
    }
    this.fontPanelMode = 'create';
    this.setData({
      showFontPanel: true,
      showTopTools: false,
      showBottomTools: false,
      useLiveCanvas: false,
      textColor: DEFAULT_TEXT_COLOR,
      textFontSize: FONT_SIZE_RANGE.defaultValue,
      textFontFamily: DEFAULT_TEXT_FONT,
      textFontLabel: getTextFontLabel(DEFAULT_TEXT_FONT),
      textStyle: 'normal',
    });
    this.exportCurrentCanvasSnapshot();
  },

  openSelectedTextFontPanel() {
    if (!this.hasSelectedTextLayer()) {
      this.showFontPanel();
      return;
    }
    this.fontPanelMode = 'edit';
    this.syncTextControlsFromSelected();
    this.setData({
      showFontPanel: true,
      showTopTools: false,
      showBottomTools: false,
      useLiveCanvas: false,
    });
    this.exportCurrentCanvasSnapshot();
  },

  hideFontPanel() {
    this.fontPanelMode = 'create';
    const nextLive = computeUseLiveCanvas(this.data.activeTool, this.data.showStickerPanel, false);
    this.setData({
      showFontPanel: false,
      showTopTools: true,
      showBottomTools: true,
      useLiveCanvas: nextLive,
    });
    this.scheduleStageMeasure();
  },

  hasSelectedTextLayer() {
    const layer = this.data.draft.layers[this.data.selectedLayerIndex];
    return !!layer && layer.type === 'text';
  },

  syncTextControlsFromSelected() {
    const layer = this.data.draft.layers[this.data.selectedLayerIndex];
    if (!layer || layer.type !== 'text') return;
    const fontFamily = layer.fontFamily || DEFAULT_TEXT_FONT;
    this.setData({
      textColor: layer.color || DEFAULT_TEXT_COLOR,
      textFontSize: layer.fontSize || 20,
      textFontFamily: fontFamily,
      textFontLabel: getTextFontLabel(fontFamily),
      textStyle: layer.style || 'normal',
    });
  },

  async mutateSelectedText(mutator) {
    const index = this.data.selectedLayerIndex;
    if (index < 0 || !this.data.draft.layers[index] || this.data.draft.layers[index].type !== 'text') return;
    const draft = cloneDraft(this.data.draft);
    const before = JSON.stringify(draft.layers[index]);
    mutator(draft.layers[index]);
    this.clampLayer(draft.layers[index]);
    if (JSON.stringify(draft.layers[index]) === before) return;
    this.setData({
      draft,
      selectedLayerStyle: this.buildSelectedLayerStyle(index, draft.layers[index]),
    });
    clearTimeout(this.textHistoryTimer);
    this.textHistoryTimer = setTimeout(() => {
      this.pushHistory();
    }, 200);
    await this.render({ forceSnapshot: true });
  },

  clampLayer(layer) {
    if (!layer || layer.type === 'draw' || layer.type === 'mosaic') return;
    const logicalW = this.data.canvasWidth || EDITOR_CANVAS_WIDTH;
    const maxX = logicalW - Math.min(24, layer.width);
    const maxY = this.data.canvasHeight - Math.min(24, layer.height);
    layer.x = Math.max(-layer.width + 24, Math.min(maxX, layer.x));
    layer.y = Math.max(-layer.height + 24, Math.min(maxY, layer.y));
  },

  async selectTextColor(event) {
    const color = event.currentTarget.dataset.color;
    this.setData({ textColor: color });
    await this.mutateSelectedText((layer) => {
      layer.color = color;
    });
  },

  async changeTextFontSize(event) {
    const fontSize = Number(event.detail.value);
    this.setData({ textFontSize: fontSize });
    await this.mutateSelectedText((layer) => {
      layer.fontSize = fontSize;
      resizeTextLayerToContent(layer);
    });
  },

  async selectTextFont(event) {
    const fontFamily = event.currentTarget.dataset.font;
    const isEditingSelected = this.fontPanelMode === 'edit' && this.hasSelectedTextLayer();
    this.fontPanelMode = 'create';
    this.setData({
      textFontFamily: fontFamily,
      textFontLabel: getTextFontLabel(fontFamily),
      showFontPanel: false,
      showTopTools: true,
      showBottomTools: true,
      useLiveCanvas: false,
    });
    this.scheduleStageMeasure();
    if (isEditingSelected) {
      await this.mutateSelectedText((layer) => {
        layer.fontFamily = fontFamily;
        resizeTextLayerToContent(layer);
      });
      return;
    }
    this.addText();
  },

  async toggleTextStyle() {
    const textStyle = this.data.textStyle === 'bg' ? 'normal' : 'bg';
    this.setData({ textStyle });
    await this.mutateSelectedText((layer) => {
      layer.style = textStyle;
    });
  },

  async rotateImage() {
    if (this.data.activeTool === 'crop') {
      await this.rotateCropDraft();
      return;
    }
    const draft = cloneDraft(this.data.draft);
    draft.rotate = (draft.rotate + 90) % 360;
    this.setData({ draft });
    this.pushHistory();
    await this.render({ forceSnapshot: true });
  },

  beginCrop() {
    const bounds = { width: this.data.canvasWidth || EDITOR_CANVAS_WIDTH, height: this.data.canvasHeight };
    clearSelectedLayerTimer(this);
    this.cropSessionDraft = cloneDraft(this.data.draft);
    const selectedCropRatio = this.data.selectedCropRatio || this.getInitialCropRatio(this.data.draft);
    const cropBox = this.data.cropBox || (
      selectedCropRatio && selectedCropRatio !== 'custom'
        ? this.getCenteredCropBoxForRatio(bounds, this.getCropRatio(selectedCropRatio))
        : { x: 0, y: 0, width: bounds.width, height: bounds.height }
    );
    this.setData({
      activeTool: 'crop',
      useLiveCanvas: false,
      selectedLayerIndex: -1,
      selectedLayerStyle: '',
      selectedCropRatio,
    });
    this.setCropBox(cropBox);
    this.exportCurrentCanvasSnapshot();
    this.scheduleStageMeasure();
  },

  updateCanvasDisplay(canvasHeight, canvasWidth = this.data.canvasWidth || EDITOR_CANVAS_WIDTH) {
    const wrap = this.wrapBounds || createInitialWrapBounds();
    const metrics = fitStageMetrics(canvasWidth, canvasHeight, wrap.width, wrap.height);
    const nextData = {
      canvasWidth,
      canvasHeight,
      stageWidthPx: metrics.stageWidthPx,
      stageHeightPx: metrics.stageHeightPx,
      canvasStyle: metrics.canvasStyle,
      cropMaskStyle: metrics.cropMaskStyle,
    };
    this.setData(nextData);
    if (this.data.cropBox) {
      this.setCropBox(this.data.cropBox);
    }
    if (this.data.selectedLayerIndex >= 0 && this.data.selectedLayerStyle) {
      this.setData({
        selectedLayerStyle: this.buildSelectedLayerStyle(this.data.selectedLayerIndex),
      });
    }
    this.scheduleStageMeasure();
  },

  async cancelCrop() {
    const restoredDraft = this.cropSessionDraft ? cloneDraft(this.cropSessionDraft) : this.data.draft;
    this.cropSessionDraft = null;
    this.setData({
      activeTool: '',
      useLiveCanvas: false,
      draft: restoredDraft,
      cropBox: null,
      cropBoxStyle: '',
      selectedCropRatio: this.getInitialCropRatio(restoredDraft),
    });
    this.updateUndoRedoState('');
    this.scheduleStageMeasure();
    await this.render({ forceSnapshot: true });
  },

  async resetCrop() {
    const draft = cloneDraft(this.cropSessionDraft || this.data.draft);
    draft.rotate = 0;
    const selectedCropRatio = this.data.selectedCropRatio || 'custom';
    this.setData({
      draft,
      selectedCropRatio,
    });
    await this.render({ forceSnapshot: true });
    const bounds = { width: this.data.canvasWidth || EDITOR_CANVAS_WIDTH, height: this.data.canvasHeight };
    this.setCropBox(
      selectedCropRatio === 'custom'
        ? { x: 0, y: 0, width: bounds.width, height: bounds.height }
        : this.getCenteredCropBoxForRatio(bounds, this.getCropRatio(selectedCropRatio))
    );
  },

  setCropBox(rect) {
    const logicalW = this.data.canvasWidth || EDITOR_CANVAS_WIDTH;
    const logicalH = this.data.canvasHeight || BLANK_IMAGE_SIZE.height;
    const bounds = { width: logicalW, height: logicalH };
    const cropBox = this.normalizeCropBox(rect, bounds, this.data.selectedCropRatio, rect.edge);
    const scaleX = this.stageScaleX();
    const scaleY = this.stageScaleY();
    this.setData({
      cropBox,
      cropBoxStyle: `left:${Math.round(cropBox.x * scaleX)}px;top:${Math.round(cropBox.y * scaleY)}px;width:${Math.round(cropBox.width * scaleX)}px;height:${Math.round(cropBox.height * scaleY)}px;`,
    });
  },

  cropTouchStart(event) {
    if (this.isInteractionPanelOpen()) return;
    this.measureCanvas();
    const point = this.toCanvasPoint(event.touches[0]);
    this.cropTouchState = {
      last: point,
      start: point,
      startBox: this.data.cropBox ? cloneDraft(this.data.cropBox) : null,
      edge: '',
    };
  },

  cropHandleTouchStart(event) {
    if (this.isInteractionPanelOpen()) return;
    this.measureCanvas();
    const point = this.toCanvasPoint(event.touches[0]);
    this.cropTouchState = {
      last: point,
      start: point,
      startBox: this.data.cropBox ? cloneDraft(this.data.cropBox) : null,
      edge: event.currentTarget.dataset.edge || '',
    };
  },

  cropTouchMove(event) {
    if (this.isInteractionPanelOpen()) return;
    if (!this.cropTouchState || !this.data.cropBox) return;
    const point = this.toCanvasPoint(event.touches[0]);
    const dx = point.x - (this.cropTouchState.last ? this.cropTouchState.last.x : point.x);
    const dy = point.y - (this.cropTouchState.last ? this.cropTouchState.last.y : point.y);
    this.cropTouchState.last = point;
    const bounds = { width: this.data.canvasWidth || EDITOR_CANVAS_WIDTH, height: this.data.canvasHeight };
    const cropBox = this.cropTouchState.edge
      ? this.resizeCropBoxFromHandle(this.cropTouchState.startBox || this.data.cropBox, this.cropTouchState.edge, point)
      : moveRect(this.data.cropBox, dx, dy, bounds);
    this.setCropBox(cropBox);
  },

  cropHandleTouchMove(event) {
    this.cropTouchMove(event);
  },

  cropTouchEnd() {
    if (this.isInteractionPanelOpen()) return;
    this.cropTouchState = null;
  },

  selectCropRatio(event) {
    const selectedCropRatio = event.currentTarget.dataset.ratio;
    const bounds = { width: this.data.canvasWidth || EDITOR_CANVAS_WIDTH, height: this.data.canvasHeight };
    this.setData({ selectedCropRatio });
    if (!this.data.cropBox) {
      this.beginCrop();
      return;
    }
    if (selectedCropRatio === 'custom') {
      this.setCropBox({ x: 0, y: 0, width: bounds.width, height: bounds.height });
      return;
    }
    this.setCropBox(this.getCenteredCropBoxForRatio(bounds, this.getCropRatio(selectedCropRatio)));
  },

  async applyCrop() {
    clearTimeout(this.adjustHistoryTimer);
    let loadingShown = true;
    const hideLoadingOnce = () => {
      if (loadingShown) {
        loadingShown = false;
        wx.hideLoading();
      }
    };
    wx.showLoading({ title: '裁剪中' });
    const originalDraft = cloneDraft(this.data.draft);
    try {
      const exportDraft = {
        ...originalDraft,
        layers: [],
      };
      this.setData({ draft: exportDraft });
      await this.render();
      const query = await this.getEditorCanvas();
      const logicalW = query.node.width || this.data.canvasWidth || EDITOR_CANVAS_WIDTH;
      const logicalH = query.node.height || this.data.canvasHeight || BLANK_IMAGE_SIZE.height;
      const cropBox = this.data.cropBox || { x: 0, y: 0, width: logicalW, height: logicalH };
      const file = await exportCropCanvas(this, '#editorCanvas', {
        x: cropBox.x,
        y: cropBox.y,
        width: cropBox.width,
        height: cropBox.height,
        isCircle: this.data.selectedCropRatio === 'circle',
      });
      const cropScale = EDITOR_CANVAS_WIDTH / Math.max(1, cropBox.width);
      const croppedCanvasHeight = Math.max(1, Math.round(cropBox.height * cropScale));
      const croppedLayers = originalDraft.layers.map((layer) => remapLayerForCrop(layer, cropBox, { scale: cropScale }));
      const draft = {
        rotate: 0,
        crop: { x: cropBox.x, y: cropBox.y, width: cropBox.width, height: cropBox.height },
        brightness: 0,
        contrast: 0,
        saturation: 0,
        filter: '',
        layers: croppedLayers,
      };
      if (this.renderCache) {
        this.renderCache.sourcePath = '';
        this.renderCache.imageInfo = null;
        this.renderCache.sourceImage = null;
        this.renderCache.basePixelsKey = '';
        this.renderCache.basePixelsData = null;
      }
      const wrap = this.wrapBounds || createInitialWrapBounds();
      const metrics = fitStageMetrics(EDITOR_CANVAS_WIDTH, croppedCanvasHeight, wrap.width, wrap.height);
      this.setData({
        sourcePath: file.tempFilePath,
        previewSnapshotPath: file.tempFilePath,
        draft,
        selectedLayerIndex: -1,
        activeTool: '',
        useLiveCanvas: false,
        cropBox: null,
        cropBoxStyle: '',
        selectedCropRatio: this.getInitialCropRatio(draft),
        brightness: 0,
        contrast: 0,
        saturation: 0,
        canvasWidth: EDITOR_CANVAS_WIDTH,
        canvasHeight: croppedCanvasHeight,
        stageWidthPx: metrics.stageWidthPx,
        stageHeightPx: metrics.stageHeightPx,
        canvasStyle: metrics.canvasStyle,
        cropMaskStyle: metrics.cropMaskStyle,
        history: [cloneDraft(draft)],
        historyIndex: 0,
      });
      this.cropSessionDraft = null;
      this.updateUndoRedoState('');
      this.scheduleStageMeasure();
      await this.render({ forceSnapshot: true });
      hideLoadingOnce();
    } catch (error) {
      this.setData({ draft: originalDraft });
      try {
        await this.render({ forceSnapshot: true });
      } catch (renderError) {
        console.error(renderError);
      }
      hideLoadingOnce();
      wx.showToast({ title: '裁剪失败', icon: 'none' });
      console.error(error);
    } finally {
      hideLoadingOnce();
    }
  },

  async selectFilter(event) {
    const filter = event.currentTarget.dataset.filter || '';
    if ((this.data.draft.filter || '') === filter) {
      this.setData({ activeTool: 'filter' });
      return;
    }
    const draft = cloneDraft(this.data.draft);
    draft.filter = filter;
    this.setData({ draft, activeTool: 'filter', useLiveCanvas: false });
    this.pushHistory();
    await this.render({ forceSnapshot: true });
  },

  getInitialCropRatio(draft) {
    if (!draft || !draft.crop) return 'custom';
    const width = Number(draft.crop.width || 0);
    const height = Number(draft.crop.height || 0);
    if (!width || !height) return 'custom';
    const ratio = width / height;
    const ratioItem = CROP_RATIOS.find((item) => item.value !== 'custom' && Math.abs(item.ratio - ratio) < 0.02);
    return ratioItem ? ratioItem.value : 'custom';
  },

  getCropRatio(value) {
    const item = CROP_RATIOS.find((ratio) => ratio.value === value);
    return item ? item.ratio : 0;
  },

  getCenteredCropBoxForRatio(bounds, ratio) {
    if (!ratio) {
      return centeredCropRect(bounds);
    }
    const imageRatio = bounds.width / bounds.height;
    let width = bounds.width;
    let height = bounds.height;
    if (ratio >= imageRatio) {
      width = bounds.width;
      height = Math.round(width / ratio);
    } else {
      height = bounds.height;
      width = Math.round(height * ratio);
    }
    return {
      x: Math.round((bounds.width - width) / 2),
      y: Math.round((bounds.height - height) / 2),
      width,
      height,
    };
  },

  normalizeCropBox(rect, bounds, selectedCropRatio, edge = '') {
    const ratio = this.getCropRatio(selectedCropRatio);
    const width = Math.max(MIN_CROP_SIZE, Math.min(bounds.width, rect.width));
    const height = Math.max(MIN_CROP_SIZE, Math.min(bounds.height, rect.height));
    const x = Math.max(0, Math.min(bounds.width - width, rect.x));
    const y = Math.max(0, Math.min(bounds.height - height, rect.y));
    if (!ratio) {
      return { x, y, width, height };
    }
    if (edge) {
      return this.applyCropRatioFromHandle({ x, y, width, height }, ratio, bounds, edge);
    }
    return this.applyCropRatio({ x, y, width, height }, ratio, bounds);
  },

  resizeCropBoxFromHandle(startBox, edge, point) {
    const bounds = { width: this.data.canvasWidth || EDITOR_CANVAS_WIDTH, height: this.data.canvasHeight };
    const start = startBox || this.data.cropBox || centeredCropRect(bounds);
    let x = start.x;
    let y = start.y;
    let width = start.width;
    let height = start.height;

    if (edge.includes('Left') || edge === 'left') {
      const right = start.x + start.width;
      x = Math.min(point.x, right - MIN_CROP_SIZE);
      width = right - x;
    } else if (edge.includes('Right') || edge === 'right') {
      width = Math.max(MIN_CROP_SIZE, point.x - start.x);
    }

    if (edge.includes('top') || edge === 'top') {
      const bottom = start.y + start.height;
      y = Math.min(point.y, bottom - MIN_CROP_SIZE);
      height = bottom - y;
    } else if (edge.includes('bottom') || edge === 'bottom') {
      height = Math.max(MIN_CROP_SIZE, point.y - start.y);
    }

    return { x, y, width, height, edge };
  },

  applyCropRatio(rect, ratio, bounds = { width: this.data.canvasWidth || EDITOR_CANVAS_WIDTH, height: this.data.canvasHeight }) {
    const centerX = rect.x + rect.width / 2;
    const centerY = rect.y + rect.height / 2;
    let width = rect.width;
    let height = rect.height;

    if (ratio >= 1) {
      width = Math.round(height * ratio);
    } else {
      height = Math.round(width / ratio);
    }

    if (width > bounds.width) {
      width = bounds.width;
      height = Math.round(width / ratio);
    }
    if (height > bounds.height) {
      height = bounds.height;
      width = Math.round(height * ratio);
    }

    const x = Math.max(0, Math.min(bounds.width - width, Math.round(centerX - width / 2)));
    const y = Math.max(0, Math.min(bounds.height - height, Math.round(centerY - height / 2)));
    return { x, y, width, height };
  },

  applyCropRatioFromHandle(rect, ratio, bounds, edge) {
    let width = Math.round(rect.width);
    let height = Math.round(rect.height);
    if (edge === 'top' || edge === 'bottom') {
      width = Math.round(height * ratio);
    } else {
      height = Math.round(width / ratio);
    }

    width = Math.max(MIN_CROP_SIZE, Math.min(bounds.width, width));
    height = Math.max(MIN_CROP_SIZE, Math.min(bounds.height, height));
    if (width / height > ratio) {
      width = Math.round(height * ratio);
    } else {
      height = Math.round(width / ratio);
    }

    let x = rect.x;
    let y = rect.y;
    if (edge.includes('Left') || edge === 'left') {
      x = rect.x + rect.width - width;
    }
    if (edge.includes('top') || edge === 'top') {
      y = rect.y + rect.height - height;
    }
    if (edge === 'top' || edge === 'bottom') {
      x = rect.x + Math.round((rect.width - width) / 2);
    }
    if (edge === 'left' || edge === 'right') {
      y = rect.y;
    }

    x = Math.max(0, Math.min(bounds.width - width, Math.round(x)));
    y = Math.max(0, Math.min(bounds.height - height, Math.round(y)));
    return { x, y, width, height };
  },

  async rotateCropDraft() {
    const previousWidth = Math.max(1, Number(this.data.canvasWidth || EDITOR_CANVAS_WIDTH));
    const previousHeight = Math.max(1, Number(this.data.canvasHeight || BLANK_IMAGE_SIZE.height));
    const draft = cloneDraft(this.data.draft);
    const oldRotate = draft.rotate || 0;
    const nextRotate = (oldRotate + 270) % 360;
    const nextHeight = Math.max(1, Math.round(EDITOR_CANVAS_WIDTH * previousWidth / previousHeight));
    const scale = nextHeight / previousWidth;
    const selectedCropRatio = this.data.selectedCropRatio || 'custom';
    draft.rotate = nextRotate;
    draft.layers = (draft.layers || []).map((layer) => rotateLayerCCW90(layer, previousWidth, previousHeight, scale));
    this.setData({ draft });
    await this.render({ forceSnapshot: true });
    if (this.data.canvasHeight !== nextHeight) {
      this.updateCanvasDisplay(nextHeight, EDITOR_CANVAS_WIDTH);
    }
    if (selectedCropRatio === 'custom' || selectedCropRatio === '1:1' || selectedCropRatio === 'circle') {
      const cropBox = this.data.cropBox || { x: 0, y: 0, width: previousWidth, height: previousHeight };
      this.setCropBox({
        x: Math.round(cropBox.y * scale),
        y: Math.round((previousWidth - cropBox.x - cropBox.width) * scale),
        width: Math.round(cropBox.height * scale),
        height: Math.round(cropBox.width * scale),
      });
    } else {
      this.setCropBox(
        this.getCenteredCropBoxForRatio({ width: EDITOR_CANVAS_WIDTH, height: this.data.canvasHeight }, this.getCropRatio(selectedCropRatio))
      );
    }
  },

  selectAdjustTool(event) {
    const selectedAdjustTool = event.currentTarget.dataset.adjust;
    this.syncAdjustControlsFromSelected(selectedAdjustTool);
  },

  async changeAdjustValue(event) {
    const value = Number(event.detail.value);
    const key = this.data.selectedAdjustTool || 'brightness';
    const modelValue = sliderAdjustValueToModel(value);
    if ((this.data.draft[key] || 0) === modelValue) {
      this.setData({
        adjustValue: value,
        brightness: key === 'brightness' ? value : this.data.brightness,
        contrast: key === 'contrast' ? value : this.data.contrast,
        saturation: key === 'saturation' ? value : this.data.saturation,
      });
      return;
    }
    const draft = cloneDraft(this.data.draft);
    draft[key] = modelValue;
    this.setData({
      draft,
      adjustValue: value,
      brightness: key === 'brightness' ? value : this.data.brightness,
      contrast: key === 'contrast' ? value : this.data.contrast,
      saturation: key === 'saturation' ? value : this.data.saturation,
    });
    await this.render({ forceSnapshot: true });
    clearTimeout(this.adjustHistoryTimer);
    this.adjustHistoryTimer = setTimeout(() => {
      this.pushHistory();
    }, 250);
  },

  syncAdjustControlsFromSelected(selectedAdjustTool = 'brightness') {
    const draft = this.data.draft;
    const value = modelAdjustValueToSlider(draft[selectedAdjustTool] || 0);
    this.setData({
      selectedAdjustTool,
      adjustValue: value,
    });
  },

  async undo() {
    clearTimeout(this.adjustHistoryTimer);
    clearTimeout(this.textHistoryTimer);
    if (this.data.activeTool === 'draw' || this.data.activeTool === 'mosaic') {
      const draft = cloneDraft(this.data.draft);
      const index = draft.layers.map((layer) => layer.type).lastIndexOf(this.data.activeTool);
      if (index < 0) return;
      draft.layers.splice(index, 1);
      this.setData({
        draft,
        historyIndex: Math.max(0, this.data.historyIndex - 1),
      });
      this.updateUndoRedoState();
      await this.render({ forceSnapshot: true });
      return;
    }
    if (this.data.historyIndex <= 0) return;
    const historyIndex = this.data.historyIndex - 1;
    const draft = cloneDraft(this.data.history[historyIndex]);
    clearSelectedLayerTimer(this);
    const activeAdjust = this.data.selectedAdjustTool || 'brightness';
    this.setData({
      historyIndex,
      draft,
      selectedLayerIndex: -1,
      selectedLayerStyle: '',
      brightness: modelAdjustValueToSlider(draft.brightness),
      contrast: modelAdjustValueToSlider(draft.contrast),
      saturation: modelAdjustValueToSlider(draft.saturation),
      adjustValue: modelAdjustValueToSlider(draft[activeAdjust] || 0),
    });
    this.updateUndoRedoState();
    await this.render({ forceSnapshot: true });
  },

  async redo() {
    clearTimeout(this.adjustHistoryTimer);
    clearTimeout(this.textHistoryTimer);
    if (this.data.activeTool === 'draw' || this.data.activeTool === 'mosaic') {
      const redoLayer = this.nextPathRedoLayer(this.data.activeTool);
      if (!redoLayer) return;
      const draft = cloneDraft(this.data.draft);
      draft.layers.push(cloneDraft(redoLayer));
      this.setData({
        draft,
        historyIndex: Math.min(this.data.history.length - 1, this.data.historyIndex + 1),
      });
      this.updateUndoRedoState();
      await this.render({ forceSnapshot: true });
      return;
    }
    if (this.data.historyIndex >= this.data.history.length - 1) return;
    const historyIndex = this.data.historyIndex + 1;
    const draft = cloneDraft(this.data.history[historyIndex]);
    clearSelectedLayerTimer(this);
    const activeAdjust = this.data.selectedAdjustTool || 'brightness';
    this.setData({
      historyIndex,
      draft,
      selectedLayerIndex: -1,
      selectedLayerStyle: '',
      brightness: modelAdjustValueToSlider(draft.brightness),
      contrast: modelAdjustValueToSlider(draft.contrast),
      saturation: modelAdjustValueToSlider(draft.saturation),
      adjustValue: modelAdjustValueToSlider(draft[activeAdjust] || 0),
    });
    this.updateUndoRedoState();
    await this.render({ forceSnapshot: true });
  },

  async deleteSelected() {
    clearTimeout(this.textHistoryTimer);
    if (this.data.selectedLayerIndex < 0) return;
    const draft = cloneDraft(this.data.draft);
    draft.layers.splice(this.data.selectedLayerIndex, 1);
    clearTextTapTimer(this);
    clearSelectedLayerTimer(this);
    this.textTapState = null;
    const nextTool = this.data.activeTool === 'text' ? '' : this.data.activeTool;
    this.setData({
      draft,
      activeTool: nextTool,
      selectedLayerIndex: -1,
      selectedLayerStyle: '',
    });
    this.pushHistory();
    this.scheduleStageMeasure();
    await this.render({ forceSnapshot: true });
  },

  cancel() {
    clearTextTapTimer(this);
    this.textTapState = null;
    wx.navigateBack();
  },

  async finish() {
    clearTimeout(this.adjustHistoryTimer);
    clearTimeout(this.textHistoryTimer);
    clearTextTapTimer(this);
    this.textTapState = null;
    let loadingShown = false;
    const hideLoadingOnce = () => {
      if (loadingShown) {
        loadingShown = false;
        wx.hideLoading();
      }
    };
    try {
      const draft = cloneDraft(this.data.draft);
      if (!draftHasEdit(draft, { width: this.data.canvasWidth || EDITOR_CANVAS_WIDTH, height: this.data.canvasHeight })) {
        Object.assign(app.globalData, createEditorCommitState(this.data.sourcePath, this.data.sourcePath, null));
        wx.navigateBack();
        return;
      }
      wx.showLoading({ title: '保存中' });
      loadingShown = true;
      await this.render();
      const query = await this.getEditorCanvas();
      const file = await exportCanvas(
        query.node,
        query.node.width || this.data.canvasWidth || EDITOR_CANVAS_WIDTH,
        query.node.height || this.data.canvasHeight || BLANK_IMAGE_SIZE.height
      );
      let flattenedPath = file.tempFilePath;
      if (typeof wx.compressImage === 'function') {
        try {
          const compressed = await new Promise((resolve, reject) => {
            wx.compressImage({
              src: file.tempFilePath,
              quality: 100,
              success: resolve,
              fail: reject,
            });
          });
          flattenedPath = compressed.tempFilePath || flattenedPath;
        } catch (compressError) {
          console.warn('compressImage failed', compressError);
        }
      }
      Object.assign(app.globalData, createEditorCommitState(this.data.sourcePath, flattenedPath, draft));
      hideLoadingOnce();
      wx.navigateBack();
    } catch (error) {
      hideLoadingOnce();
      wx.showToast({ title: '保存失败', icon: 'none' });
      console.error(error);
    } finally {
      hideLoadingOnce();
    }
  },

  getEditorCanvas() {
    if (this.renderCache && this.renderCache.canvas) {
      return Promise.resolve({
        node: this.renderCache.canvas,
        width: this.renderCache.canvas.width,
        height: this.renderCache.canvas.height,
      });
    }
    return new Promise((resolve, reject) => {
      wx.createSelectorQuery()
        .in(this)
        .select('#editorCanvas')
        .fields({ node: true, size: true })
        .exec((result) => {
          if (!result || !result[0] || !result[0].node) reject(new Error('Canvas not found'));
          else resolve(result[0]);
        });
    });
  },
});

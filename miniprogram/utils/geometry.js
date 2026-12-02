function distanceBetween(first, second) {
  if (!first || !second) return 0;
  return Math.hypot(first.x - second.x, first.y - second.y);
}

function angleBetween(first, second) {
  if (!first || !second) return 0;
  return Math.atan2(second.y - first.y, second.x - first.x) * 180 / Math.PI;
}

function normalizeDegrees(value) {
  return ((Number(value || 0) % 360) + 360) % 360;
}

function signedAngleDelta(from, to) {
  const delta = normalizeDegrees(to) - normalizeDegrees(from);
  if (delta > 180) return delta - 360;
  if (delta < -180) return delta + 360;
  return delta;
}

function transformLayerFromGesture(layer, gesture) {
  const next = { ...layer };
  next.x += gesture.dx || 0;
  next.y += gesture.dy || 0;

  if (gesture.scale && gesture.initialLayer) {
    next.width = Math.max(28, gesture.initialLayer.width * gesture.scale);
    next.height = Math.max(28, gesture.initialLayer.height * gesture.scale);
    next.x = gesture.initialLayer.x + gesture.initialLayer.width / 2 + (gesture.dx || 0) - next.width / 2;
    next.y = gesture.initialLayer.y + gesture.initialLayer.height / 2 + (gesture.dy || 0) - next.height / 2;
    if (next.type === 'text') {
      next.fontSize = Math.max(12, Math.round((gesture.initialLayer.fontSize || 30) * gesture.scale));
    }
  }

  if (typeof gesture.rotationDelta === 'number' && gesture.initialLayer) {
    next.rotate = normalizeDegrees((gesture.initialLayer.rotate || 0) + gesture.rotationDelta);
  }

  return next;
}

function scaleCropValue(value, cropBox, scale) {
  return Math.round((value - cropBox.x) * scale);
}

function scaleCropY(value, cropBox, scale) {
  return Math.round((value - cropBox.y) * scale);
}

function scaleLayer(layer, scale) {
  if (!layer) return layer;
  const ratio = Number(scale || 1);
  if (ratio === 1) return { ...layer };
  const next = { ...layer };
  if (Array.isArray(layer.points)) {
    next.points = layer.points.map((point) => ({
      x: Math.round(point.x * ratio),
      y: Math.round(point.y * ratio),
    }));
    if (typeof layer.width === 'number') {
      next.width = Math.max(1, Math.round(layer.width * ratio));
    }
    return next;
  }
  if (typeof layer.x === 'number') {
    next.x = Math.round(layer.x * ratio);
  }
  if (typeof layer.y === 'number') {
    next.y = Math.round(layer.y * ratio);
  }
  if (typeof layer.width === 'number') {
    next.width = Math.max(1, Math.round(layer.width * ratio));
  }
  if (typeof layer.height === 'number') {
    next.height = Math.max(1, Math.round(layer.height * ratio));
  }
  if (typeof layer.fontSize === 'number') {
    next.fontSize = Math.max(1, Math.round(layer.fontSize * ratio));
  }
  return next;
}

function rotateLayerCCW90(layer, oldWidth, oldHeight, scale = 1) {
  if (!layer) return layer;
  const width = Math.max(1, Number(oldWidth || 384));
  const ratio = Number(scale || 1);
  const next = { ...layer };

  if (Array.isArray(layer.points)) {
    next.points = layer.points.map((point) => ({
      x: Math.round(point.y * ratio),
      y: Math.round((width - point.x) * ratio),
    }));
    if (typeof layer.width === 'number') {
      next.width = Math.max(1, Math.round(layer.width * ratio));
    }
    return next;
  }

  const layerW = Number(layer.width || 0);
  const layerH = Number(layer.height || 0);
  const centerX = Number(layer.x || 0) + layerW / 2;
  const centerY = Number(layer.y || 0) + layerH / 2;
  const nextCenterX = centerY * ratio;
  const nextCenterY = (width - centerX) * ratio;
  const nextWidth = Math.max(1, Math.round(layerW * ratio));
  const nextHeight = Math.max(1, Math.round(layerH * ratio));

  next.width = nextWidth;
  next.height = nextHeight;
  next.x = Math.round(nextCenterX - nextWidth / 2);
  next.y = Math.round(nextCenterY - nextHeight / 2);
  next.rotate = normalizeDegrees((layer.rotate || 0) - 90);
  if (typeof layer.fontSize === 'number') {
    next.fontSize = Math.max(1, Math.round(layer.fontSize * ratio));
  }
  return next;
}

function remapLayerForCrop(layer, cropBox, options = {}) {
  if (!layer || !cropBox) return layer;
  const scale = Number(options.scale || 1);
  const next = { ...layer };
  if (Array.isArray(layer.points)) {
    next.points = layer.points.map((point) => ({
      x: scaleCropValue(point.x, cropBox, scale),
      y: scaleCropY(point.y, cropBox, scale),
    }));
    if (typeof layer.width === 'number') {
      next.width = Math.max(1, Math.round(layer.width * scale));
    }
    return next;
  }
  if (typeof layer.x === 'number') {
    next.x = scaleCropValue(layer.x, cropBox, scale);
  }
  if (typeof layer.y === 'number') {
    next.y = scaleCropY(layer.y, cropBox, scale);
  }
  if (scale !== 1) {
    if (typeof layer.width === 'number') {
      next.width = Math.max(1, Math.round(layer.width * scale));
    }
    if (typeof layer.height === 'number') {
      next.height = Math.max(1, Math.round(layer.height * scale));
    }
    if (typeof layer.fontSize === 'number') {
      next.fontSize = Math.max(1, Math.round(layer.fontSize * scale));
    }
  }
  return next;
}

function clampRect(rect, bounds) {
  const width = Math.min(Math.max(1, rect.width), bounds.width);
  const height = Math.min(Math.max(1, rect.height), bounds.height);
  return {
    x: Math.max(0, Math.min(bounds.width - width, rect.x)),
    y: Math.max(0, Math.min(bounds.height - height, rect.y)),
    width,
    height,
  };
}

function centeredCropRect(bounds, widthRatio = 0.82, heightRatio = 0.62) {
  const width = Math.round(bounds.width * widthRatio);
  const height = Math.round(bounds.height * heightRatio);
  return clampRect({
    x: Math.round((bounds.width - width) / 2),
    y: Math.round((bounds.height - height) / 2),
    width,
    height,
  }, bounds);
}

function moveRect(rect, dx, dy, bounds) {
  return clampRect({
    ...rect,
    x: rect.x + dx,
    y: rect.y + dy,
  }, bounds);
}

function resizeRect(rect, width, height, bounds) {
  const centerX = rect.x + rect.width / 2;
  const centerY = rect.y + rect.height / 2;
  return clampRect({
    x: Math.round(centerX - width / 2),
    y: Math.round(centerY - height / 2),
    width: Math.round(width),
    height: Math.round(height),
  }, bounds);
}

function pointInRect(point, rect) {
  if (!point || !rect) return false;
  return (
    point.x >= rect.x &&
    point.x <= rect.x + rect.width &&
    point.y >= rect.y &&
    point.y <= rect.y + rect.height
  );
}

function pointInLayerBounds(point, layer) {
  if (!point || !layer) return false;
  const centerX = layer.x + layer.width / 2;
  const centerY = layer.y + layer.height / 2;
  const angle = -normalizeDegrees(layer.rotate || 0) * Math.PI / 180;
  const dx = point.x - centerX;
  const dy = point.y - centerY;
  const localX = dx * Math.cos(angle) - dy * Math.sin(angle);
  const localY = dx * Math.sin(angle) + dy * Math.cos(angle);

  return (
    Math.abs(localX) <= layer.width / 2 &&
    Math.abs(localY) <= layer.height / 2
  );
}

function trashBinRect(bounds) {
  const width = 160;
  const height = 80;
  return {
    x: Math.round((bounds.width - width) / 2),
    y: Math.round(bounds.height - height - 40),
    width,
    height,
  };
}

function layerSelectionStyle(layer, canvasWidth, canvasHeight, displayWidth = 702, unit = 'rpx') {
  if (!layer) return '';
  const scale = displayWidth / Math.max(1, canvasWidth);
  const width = Math.round(layer.width * scale);
  const height = Math.round(layer.height * scale);
  return `left:${Math.round(layer.x * scale)}${unit};top:${Math.round(layer.y * scale)}${unit};width:${width}${unit};height:${height}${unit};transform:rotate(${Number(layer.rotate || 0)}deg);transform-origin:center center;`;
}

function canvasDisplayMetrics(canvasWidth, canvasHeight, displayWidth = 702) {
  const scale = displayWidth / Math.max(1, canvasWidth);
  const displayHeight = Math.round(canvasHeight * scale);
  const sizeStyle = `width:${displayWidth}rpx;height:${displayHeight}rpx;`;

  return {
    scale,
    displayWidth,
    displayHeight,
    canvasStyle: sizeStyle,
    cropMaskStyle: sizeStyle,
  };
}

function fitStageMetrics(canvasWidth, canvasHeight, maxWidthPx, maxHeightPx) {
  const logicalW = Math.max(1, Number(canvasWidth || 384));
  const logicalH = Math.max(1, Number(canvasHeight || 541));
  const availW = Math.max(60, Number(maxWidthPx || 320));
  const availH = Math.max(60, Number(maxHeightPx || 420));
  const scale = Math.min(availW / logicalW, availH / logicalH);
  const stageWidthPx = Math.max(1, Math.floor(logicalW * scale));
  const stageHeightPx = Math.max(1, Math.floor(logicalH * scale));
  const sizeStyle = `width:${stageWidthPx}px;height:${stageHeightPx}px;`;

  return {
    scale,
    stageWidthPx,
    stageHeightPx,
    canvasStyle: sizeStyle,
    cropMaskStyle: sizeStyle,
  };
}

module.exports = {
  distanceBetween,
  angleBetween,
  normalizeDegrees,
  signedAngleDelta,
  transformLayerFromGesture,
  remapLayerForCrop,
  rotateLayerCCW90,
  scaleLayer,
  clampRect,
  centeredCropRect,
  moveRect,
  resizeRect,
  pointInRect,
  pointInLayerBounds,
  trashBinRect,
  layerSelectionStyle,
  canvasDisplayMetrics,
  fitStageMetrics,
};

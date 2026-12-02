const {
  EDITOR_STROKE_WIDTHS,
} = require('./editor-options');

const {
  PRINT_WIDTH,
  adjustPixel,
  applyMosaicLayersToImageData,
  grayToImageData,
  normalizeRotation,
  pickDither,
  packBinaryRows,
  textFillColor,
} = require('./image');

function wxAsync(name, options = {}) {
  return new Promise((resolve, reject) => {
    wx[name]({
      ...options,
      success: resolve,
      fail: reject,
    });
  });
}

function createCanvasSelector(page, selector) {
  return new Promise((resolve, reject) => {
    wx.createSelectorQuery()
      .in(page)
      .select(selector)
      .fields({ node: true, size: true })
      .exec((result) => {
        const item = result && result[0];
        if (!item || !item.node) {
          reject(new Error(`Canvas not found: ${selector}`));
          return;
        }
        resolve(item);
      });
  });
}

async function getImageInfo(src) {
  return wxAsync('getImageInfo', { src });
}

async function exportCanvas(canvas, width, height, options = {}) {
  return wxAsync('canvasToTempFilePath', {
    canvas,
    x: options.x || 0,
    y: options.y || 0,
    width,
    height,
    destWidth: options.destWidth || width,
    destHeight: options.destHeight || height,
    fileType: 'png',
  });
}

async function exportCropCanvas(page, selector, cropBox) {
  const { node: canvas } = await createCanvasSelector(page, selector);
  const temp = await exportCanvas(canvas, cropBox.width, cropBox.height, {
    x: cropBox.x,
    y: cropBox.y,
    destWidth: cropBox.width,
    destHeight: cropBox.height,
  });

  if (!cropBox.isCircle) {
    return temp;
  }

  const maskCanvas = canvas;
  const ctx = maskCanvas.getContext('2d');
  const image = await loadCanvasImage(maskCanvas, temp.tempFilePath);
  maskCanvas.width = cropBox.width;
  maskCanvas.height = cropBox.height;
  ctx.clearRect(0, 0, cropBox.width, cropBox.height);
  ctx.save();
  ctx.beginPath();
  ctx.arc(cropBox.width / 2, cropBox.height / 2, Math.min(cropBox.width, cropBox.height) / 2, 0, Math.PI * 2);
  ctx.clip();
  ctx.drawImage(image, 0, 0, cropBox.width, cropBox.height);
  ctx.restore();
  return exportCanvas(maskCanvas, cropBox.width, cropBox.height);
}

function loadCanvasImage(canvas, src) {
  return new Promise((resolve, reject) => {
    const image = canvas.createImage();
    image.onload = () => resolve(image);
    image.onerror = reject;
    image.src = src;
  });
}

const MAX_PRINT_HEIGHT = 2400;

function targetCanvasSizeForImage(imageInfo, targetWidth, rotate = 0, options = {}) {
  const width = Math.max(1, Number(targetWidth || PRINT_WIDTH));
  const imageWidth = Math.max(1, Number(imageInfo && imageInfo.width) || 1);
  const imageHeight = Math.max(1, Number(imageInfo && imageInfo.height) || 1);
  const normalizedRotate = normalizeRotation(rotate);
  const sourceWidth = normalizedRotate === 90 || normalizedRotate === 270 ? imageHeight : imageWidth;
  const sourceHeight = normalizedRotate === 90 || normalizedRotate === 270 ? imageWidth : imageHeight;
  const rawHeight = Math.max(1, Math.round(sourceHeight * width / sourceWidth));
  const maxHeight = Number(options.maxHeight || MAX_PRINT_HEIGHT);

  return {
    width,
    height: Math.min(maxHeight, rawHeight),
  };
}

async function drawLayer(ctx, canvas, layer) {
  ctx.save();
  ctx.globalAlpha = layer.opacity == null ? 1 : layer.opacity;

  if (layer.type === 'draw') {
    const points = layer.points || [];
    if (points.length > 1) {
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';
      ctx.lineWidth = layer.width || EDITOR_STROKE_WIDTHS[layer.type] || EDITOR_STROKE_WIDTHS.draw;
      ctx.strokeStyle = layer.color || '#111111';
      ctx.beginPath();
      ctx.moveTo(points[0].x, points[0].y);
      for (let index = 1; index < points.length; index += 1) {
        ctx.lineTo(points[index].x, points[index].y);
      }
      ctx.stroke();
    }
    ctx.restore();
    return;
  }

  ctx.translate(layer.x + layer.width / 2, layer.y + layer.height / 2);
  ctx.rotate((layer.rotate || 0) * Math.PI / 180);

  if (layer.type === 'text') {
    ctx.font = `${layer.fontSize || 28}px ${layer.fontFamily || 'sans-serif'}`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    if (layer.style === 'bg') {
      ctx.fillStyle = layer.color || '#111111';
      const radius = Math.min(12, layer.height / 3);
      const x = -layer.width / 2;
      const y = -layer.height / 2;
      ctx.beginPath();
      ctx.moveTo(x + radius, y);
      ctx.lineTo(x + layer.width - radius, y);
      ctx.quadraticCurveTo(x + layer.width, y, x + layer.width, y + radius);
      ctx.lineTo(x + layer.width, y + layer.height - radius);
      ctx.quadraticCurveTo(x + layer.width, y + layer.height, x + layer.width - radius, y + layer.height);
      ctx.lineTo(x + radius, y + layer.height);
      ctx.quadraticCurveTo(x, y + layer.height, x, y + layer.height - radius);
      ctx.lineTo(x, y + radius);
      ctx.quadraticCurveTo(x, y, x + radius, y);
      ctx.fill();
      ctx.fillStyle = textFillColor(layer);
    } else {
      ctx.fillStyle = textFillColor(layer);
    }
    ctx.fillText(layer.text || '', 0, 0);
  } else if (layer.type === 'sticker' || layer.type === 'image') {
    const image = await loadCanvasImage(canvas, layer.src);
    ctx.drawImage(image, -layer.width / 2, -layer.height / 2, layer.width, layer.height);
  }

  ctx.restore();
}

function applyAdjustments(ctx, width, height, options = {}) {
  const imageData = ctx.getImageData(0, 0, width, height);
  const { data } = imageData;

  for (let offset = 0; offset < data.length; offset += 4) {
    const pixelIndex = offset / 4;
    const adjusted = adjustPixel(data[offset], data[offset + 1], data[offset + 2], {
      ...options,
      x: pixelIndex % width,
      y: Math.floor(pixelIndex / width),
      width,
      height,
    });
    data[offset] = adjusted[0];
    data[offset + 1] = adjusted[1];
    data[offset + 2] = adjusted[2];
  }

  ctx.putImageData(imageData, 0, 0);
}

async function drawImageToCanvas(page, selector, imagePath, options = {}) {
  const [{ node: canvas }, imageInfo] = await Promise.all([
    createCanvasSelector(page, selector),
    getImageInfo(imagePath),
  ]);
  const ctx = canvas.getContext('2d');
  const rotate = normalizeRotation(options.rotate || 0);
  const targetSize = options.height
    ? { width: options.width || PRINT_WIDTH, height: options.height }
    : targetCanvasSizeForImage(imageInfo, options.width || PRINT_WIDTH, rotate);
  const targetWidth = targetSize.width;
  const targetHeight = targetSize.height;

  canvas.width = targetWidth;
  canvas.height = targetHeight;
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, targetWidth, targetHeight);

  const image = await loadCanvasImage(canvas, imagePath);

  ctx.save();
  if (rotate === 90) {
    ctx.translate(targetWidth, 0);
    ctx.rotate(Math.PI / 2);
    ctx.drawImage(image, 0, 0, targetHeight, targetWidth);
  } else if (rotate === 180) {
    ctx.translate(targetWidth, targetHeight);
    ctx.rotate(Math.PI);
    ctx.drawImage(image, 0, 0, targetWidth, targetHeight);
  } else if (rotate === 270) {
    ctx.translate(0, targetHeight);
    ctx.rotate(Math.PI * 1.5);
    ctx.drawImage(image, 0, 0, targetHeight, targetWidth);
  } else {
    ctx.drawImage(image, 0, 0, targetWidth, targetHeight);
  }
  ctx.restore();

  if (options.brightness || options.contrast || options.saturation || options.filter) {
    applyAdjustments(ctx, targetWidth, targetHeight, options);
  }

  const layers = options.layers || [];
  const mosaicLayers = layers.filter((layer) => layer.type === 'mosaic');
  if (mosaicLayers.length > 0) {
    const imageData = getCanvasImageData(ctx, targetWidth, targetHeight);
    ctx.putImageData(applyMosaicLayersToImageData(imageData, mosaicLayers, options.mosaicBlockSize || 8), 0, 0);
  }

  const drawLayers = layers.filter((layer) => layer.type === 'draw');
  for (let index = 0; index < drawLayers.length; index += 1) {
    await drawLayer(ctx, canvas, drawLayers[index]);
  }

  for (let index = 0; index < layers.length; index += 1) {
    if (layers[index].type !== 'mosaic' && layers[index].type !== 'draw') {
      await drawLayer(ctx, canvas, layers[index]);
    }
  }

  return { canvas, ctx, width: targetWidth, height: targetHeight };
}

function getCanvasImageData(ctx, width, height) {
  return ctx.getImageData(0, 0, width, height);
}

async function createPreview(page, selector, imagePath, options) {
  const { canvas, ctx, width, height } = await drawImageToCanvas(page, selector, imagePath, {
    width: PRINT_WIDTH,
    layers: options.layers || [],
    rotate: options.rotate || 0,
    brightness: options.brightness || 0,
    contrast: options.contrast || 0,
    saturation: options.saturation || 0,
    filter: options.filter || '',
  });
  const imageData = getCanvasImageData(ctx, width, height);
  const binary = pickDither(options.mode, imageData, options.threshold, options.isTextMode);
  const previewImageData = grayToImageData(binary);
  ctx.putImageData(previewImageData, 0, 0);
  const file = await exportCanvas(canvas, width, height);
  return {
    path: file.tempFilePath,
    binary,
    rows: packBinaryRows(binary),
    width,
    height,
  };
}

module.exports = {
  PRINT_WIDTH,
  MAX_PRINT_HEIGHT,
  createCanvasSelector,
  drawImageToCanvas,
  createPreview,
  exportCropCanvas,
  exportCanvas,
  applyAdjustments,
  targetCanvasSizeForImage,
};

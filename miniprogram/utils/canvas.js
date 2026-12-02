const {
  EDITOR_STROKE_WIDTHS,
  buildCanvasFontString,
  resolveTextFontSpec,
} = require('./editor-options');

const {
  PRINT_WIDTH,
  adjustPixel,
  applyMosaicLayersToImageData,
  grayToImageData,
  imageDataToGray,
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

function fullCanvasSizeForImage(imageInfo, targetWidth, rotate = 0) {
  const width = Math.max(1, Number(targetWidth || PRINT_WIDTH));
  const imageWidth = Math.max(1, Number(imageInfo && imageInfo.width) || 1);
  const imageHeight = Math.max(1, Number(imageInfo && imageInfo.height) || 1);
  const normalizedRotate = normalizeRotation(rotate);
  const sourceWidth = normalizedRotate === 90 || normalizedRotate === 270 ? imageHeight : imageWidth;
  const sourceHeight = normalizedRotate === 90 || normalizedRotate === 270 ? imageWidth : imageHeight;
  const rawHeight = Math.max(1, Math.round(sourceHeight * width / sourceWidth));
  return {
    width,
    height: rawHeight,
  };
}

function targetCanvasSizeForImage(imageInfo, targetWidth, rotate = 0, options = {}) {
  const full = fullCanvasSizeForImage(imageInfo, targetWidth, rotate);
  const maxHeight = Number(options.maxHeight || MAX_PRINT_HEIGHT);
  if (full.height <= maxHeight) {
    return full;
  }
  const scale = maxHeight / full.height;
  return {
    width: Math.max(1, Math.round(full.width * scale)),
    height: maxHeight,
  };
}

function putRgbaToCanvas(canvas, ctx, rgbaObject, existingImageData = null) {
  const width = rgbaObject.width;
  const height = rgbaObject.height;
  const sourceData = rgbaObject.data;

  if (
    existingImageData &&
    existingImageData.data &&
    existingImageData.width === width &&
    existingImageData.height === height
  ) {
    existingImageData.data.set(sourceData);
    ctx.putImageData(existingImageData, 0, 0);
    return existingImageData;
  }

  let nativeImageData = null;
  if (ctx && typeof ctx.createImageData === 'function') {
    nativeImageData = ctx.createImageData(width, height);
  } else if (canvas && typeof canvas.createImageData === 'function') {
    nativeImageData = canvas.createImageData(width, height);
  } else {
    nativeImageData = ctx.getImageData(0, 0, width, height);
  }

  nativeImageData.data.set(sourceData);
  ctx.putImageData(nativeImageData, 0, 0);
  return nativeImageData;
}

function drawSpacedText(ctx, text, spacing) {
  const chars = Array.from(String(text || ''));
  if (chars.length <= 1 || !spacing || typeof ctx.measureText !== 'function') {
    ctx.fillText(text || '', 0, 0);
    return;
  }
  const widths = chars.map((ch) => ctx.measureText(ch).width);
  const totalWidth = widths.reduce((sum, w) => sum + w, 0) + spacing * (chars.length - 1);
  let cursor = -totalWidth / 2;
  for (let i = 0; i < chars.length; i += 1) {
    ctx.fillText(chars[i], cursor + widths[i] / 2, 0);
    cursor += widths[i] + spacing;
  }
}

async function loadCachedStickerImage(canvas, src, cache) {
  if (cache && cache.stickerImages && cache.stickerImages.has(src)) {
    return cache.stickerImages.get(src);
  }
  const image = await loadCanvasImage(canvas, src);
  if (cache && cache.stickerImages) {
    cache.stickerImages.set(src, image);
  }
  return image;
}

async function drawLayer(ctx, canvas, layer, cache = null, yOffset = 0) {
  ctx.save();
  ctx.globalAlpha = layer.opacity == null ? 1 : layer.opacity;
  if (yOffset) {
    ctx.translate(0, -yOffset);
  }

  if (layer.type === 'draw') {
    const points = layer.points || [];
    const lineWidth = layer.width || EDITOR_STROKE_WIDTHS[layer.type] || EDITOR_STROKE_WIDTHS.draw;
    const strokeColor = layer.color || '#111111';
    if (points.length === 1) {
      ctx.fillStyle = strokeColor;
      ctx.beginPath();
      ctx.arc(points[0].x, points[0].y, lineWidth / 2, 0, Math.PI * 2);
      ctx.fill();
    } else if (points.length > 1) {
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';
      ctx.lineWidth = lineWidth;
      ctx.strokeStyle = strokeColor;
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
    const fontSize = layer.fontSize || 28;
    const fontSpec = resolveTextFontSpec(layer.fontFamily);
    ctx.font = buildCanvasFontString(layer.fontFamily, fontSize);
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
    drawSpacedText(ctx, layer.text || '', fontSpec.letterSpacing || 0);
  } else if (layer.type === 'sticker' || layer.type === 'image') {
    const image = await loadCachedStickerImage(canvas, layer.src, cache);
    ctx.drawImage(image, -layer.width / 2, -layer.height / 2, layer.width, layer.height);
  }

  ctx.restore();
}

function applyAdjustments(ctx, width, height, options = {}) {
  const imageData = ctx.getImageData(0, 0, width, height);
  const { data } = imageData;
  const globalYOffset = Number(options.yOffset || 0);
  const fullHeight = Number(options.fullHeight || height);

  for (let offset = 0; offset < data.length; offset += 4) {
    const pixelIndex = offset / 4;
    const adjusted = adjustPixel(data[offset], data[offset + 1], data[offset + 2], {
      ...options,
      x: pixelIndex % width,
      y: Math.floor(pixelIndex / width) + globalYOffset,
      width,
      height: fullHeight,
    });
    data[offset] = adjusted[0];
    data[offset + 1] = adjusted[1];
    data[offset + 2] = adjusted[2];
  }

  ctx.putImageData(imageData, 0, 0);
}

function drawRotatedBaseImage(ctx, image, width, height, rotate, yOffset = 0) {
  ctx.save();
  if (yOffset) {
    ctx.translate(0, -yOffset);
  }
  if (rotate === 90) {
    ctx.translate(width, 0);
    ctx.rotate(Math.PI / 2);
    ctx.drawImage(image, 0, 0, height, width);
  } else if (rotate === 180) {
    ctx.translate(width, height);
    ctx.rotate(Math.PI);
    ctx.drawImage(image, 0, 0, width, height);
  } else if (rotate === 270) {
    ctx.translate(0, height);
    ctx.rotate(Math.PI * 1.5);
    ctx.drawImage(image, 0, 0, height, width);
  } else {
    ctx.drawImage(image, 0, 0, width, height);
  }
  ctx.restore();
}

function shiftMosaicLayers(mosaicLayers, yOffset) {
  if (!yOffset) return mosaicLayers;
  return mosaicLayers.map((layer) => ({
    ...layer,
    points: (layer.points || []).map((pt) => ({ x: pt.x, y: pt.y - yOffset })),
  }));
}

async function resolveCanvasAndImage(page, selector, imagePath, cache = null) {
  let canvas = cache && cache.canvas;
  let ctx = cache && cache.ctx;
  if (!canvas || !ctx) {
    const selected = await createCanvasSelector(page, selector);
    canvas = selected.node;
    ctx = canvas.getContext('2d');
    if (cache) {
      cache.canvas = canvas;
      cache.ctx = ctx;
    }
  }

  let imageInfo = cache && cache.sourcePath === imagePath ? cache.imageInfo : null;
  let image = cache && cache.sourcePath === imagePath ? cache.sourceImage : null;
  if (!imageInfo) {
    imageInfo = await getImageInfo(imagePath);
  }
  if (!image) {
    image = await loadCanvasImage(canvas, imagePath);
  }
  if (cache) {
    if (cache.sourcePath !== imagePath) {
      cache.basePixelsKey = '';
      cache.basePixelsData = null;
    }
    cache.sourcePath = imagePath;
    cache.imageInfo = imageInfo;
    cache.sourceImage = image;
  }
  return { canvas, ctx, imageInfo, image };
}

async function drawImageToCanvas(page, selector, imagePath, options = {}) {
  const cache = options.cache || null;
  const { canvas, ctx, imageInfo, image } = await resolveCanvasAndImage(page, selector, imagePath, cache);
  const rotate = normalizeRotation(options.rotate || 0);
  const targetSize = options.height
    ? { width: options.width || PRINT_WIDTH, height: options.height }
    : targetCanvasSizeForImage(imageInfo, options.width || PRINT_WIDTH, rotate);
  const targetWidth = targetSize.width;
  const targetHeight = targetSize.height;
  const yOffset = Number(options.yOffset || 0);
  const fullHeight = Number(options.fullHeight || targetHeight);

  canvas.width = targetWidth;
  canvas.height = targetHeight;

  const baseKey = `${imagePath}|${rotate}|${options.brightness || 0}|${options.contrast || 0}|${options.saturation || 0}|${options.filter || ''}|${targetWidth}x${targetHeight}|${yOffset}/${fullHeight}`;

  if (cache && cache.basePixelsKey === baseKey && cache.basePixelsData) {
    putRgbaToCanvas(canvas, ctx, {
      width: targetWidth,
      height: targetHeight,
      data: cache.basePixelsData,
    });
  } else {
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, targetWidth, targetHeight);
    drawRotatedBaseImage(ctx, image, targetWidth, fullHeight, rotate, yOffset);

    if (options.brightness || options.contrast || options.saturation || options.filter) {
      applyAdjustments(ctx, targetWidth, targetHeight, {
        ...options,
        yOffset,
        fullHeight,
      });
    }

    if (cache && !cache.skipBasePixelCache && !yOffset) {
      const snapshot = getCanvasImageData(ctx, targetWidth, targetHeight);
      cache.basePixelsKey = baseKey;
      cache.basePixelsData = new Uint8ClampedArray(snapshot.data);
    }
  }

  const layers = options.layers || [];
  const mosaicLayers = layers.filter((layer) => layer.type === 'mosaic');
  if (mosaicLayers.length > 0) {
    const imageData = getCanvasImageData(ctx, targetWidth, targetHeight);
    const shiftedMosaic = shiftMosaicLayers(mosaicLayers, yOffset);
    const mosaicResult = applyMosaicLayersToImageData(imageData, shiftedMosaic, options.mosaicBlockSize || 8);
    putRgbaToCanvas(canvas, ctx, mosaicResult, imageData);
  }

  const drawLayers = layers.filter((layer) => layer.type === 'draw');
  for (let index = 0; index < drawLayers.length; index += 1) {
    await drawLayer(ctx, canvas, drawLayers[index], cache, yOffset);
  }

  for (let index = 0; index < layers.length; index += 1) {
    if (layers[index].type !== 'mosaic' && layers[index].type !== 'draw') {
      await drawLayer(ctx, canvas, layers[index], cache, yOffset);
    }
  }

  return { canvas, ctx, width: targetWidth, height: targetHeight };
}

function getCanvasImageData(ctx, width, height) {
  return ctx.getImageData(0, 0, width, height);
}

function downsampleBinaryToRgba(binary, targetWidth, targetHeight) {
  const data = new Uint8ClampedArray(targetWidth * targetHeight * 4);
  for (let y = 0; y < targetHeight; y += 1) {
    const srcY = Math.min(binary.height - 1, Math.floor(y * binary.height / targetHeight));
    for (let x = 0; x < targetWidth; x += 1) {
      const srcX = Math.min(binary.width - 1, Math.floor(x * binary.width / targetWidth));
      const value = binary.pixels[srcY * binary.width + srcX];
      const offset = (y * targetWidth + x) * 4;
      data[offset] = value;
      data[offset + 1] = value;
      data[offset + 2] = value;
      data[offset + 3] = 255;
    }
  }
  return { width: targetWidth, height: targetHeight, data };
}

async function createPreview(page, selector, imagePath, options = {}) {
  const rotate = normalizeRotation(options.rotate || 0);
  const cache = { stickerImages: new Map(), skipBasePixelCache: true };
  const { canvas, ctx, imageInfo } = await resolveCanvasAndImage(page, selector, imagePath, cache);
  const fullSize = fullCanvasSizeForImage(imageInfo, PRINT_WIDTH, rotate);

  if (fullSize.height <= MAX_PRINT_HEIGHT) {
    const { width, height } = await drawImageToCanvas(page, selector, imagePath, {
      width: PRINT_WIDTH,
      height: fullSize.height,
      layers: options.layers || [],
      rotate,
      brightness: options.brightness || 0,
      contrast: options.contrast || 0,
      saturation: options.saturation || 0,
      filter: options.filter || '',
      cache,
    });
    const imageData = getCanvasImageData(ctx, width, height);
    const binary = pickDither(options.mode, imageData, options.threshold, options.isTextMode);
    const previewImageData = grayToImageData(binary);
    putRgbaToCanvas(canvas, ctx, previewImageData, imageData);
    const file = await exportCanvas(canvas, width, height);
    return {
      path: file.tempFilePath,
      binary,
      rows: packBinaryRows(binary),
      width,
      height,
    };
  }

  // Ultra-tall image (> MAX_PRINT_HEIGHT): render in proportional vertical slices to avoid squashing
  const fullWidth = fullSize.width;
  const fullHeight = fullSize.height;
  const fullGrayPixels = new Uint8ClampedArray(fullWidth * fullHeight);

  for (let sliceY = 0; sliceY < fullHeight; sliceY += MAX_PRINT_HEIGHT) {
    const sliceHeight = Math.min(MAX_PRINT_HEIGHT, fullHeight - sliceY);
    await drawImageToCanvas(page, selector, imagePath, {
      width: fullWidth,
      height: sliceHeight,
      yOffset: sliceY,
      fullHeight,
      layers: options.layers || [],
      rotate,
      brightness: options.brightness || 0,
      contrast: options.contrast || 0,
      saturation: options.saturation || 0,
      filter: options.filter || '',
      cache,
    });
    const sliceImageData = getCanvasImageData(ctx, fullWidth, sliceHeight);
    const sliceGray = imageDataToGray(sliceImageData);
    fullGrayPixels.set(sliceGray.pixels, sliceY * fullWidth);
  }

  const binary = pickDither(
    options.mode,
    { width: fullWidth, height: fullHeight, pixels: fullGrayPixels },
    options.threshold,
    options.isTextMode
  );
  const rows = packBinaryRows(binary);

  // Export proportional downsampled preview image so Canvas 2D stays within MAX_PRINT_HEIGHT without distortion
  const previewScale = MAX_PRINT_HEIGHT / fullHeight;
  const previewWidth = Math.max(1, Math.round(fullWidth * previewScale));
  const previewHeight = MAX_PRINT_HEIGHT;
  canvas.width = previewWidth;
  canvas.height = previewHeight;
  const previewRgba = downsampleBinaryToRgba(binary, previewWidth, previewHeight);
  putRgbaToCanvas(canvas, ctx, previewRgba);
  const file = await exportCanvas(canvas, previewWidth, previewHeight);

  return {
    path: file.tempFilePath,
    binary,
    rows,
    width: fullWidth,
    height: fullHeight,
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
  fullCanvasSizeForImage,
  targetCanvasSizeForImage,
  putRgbaToCanvas,
};

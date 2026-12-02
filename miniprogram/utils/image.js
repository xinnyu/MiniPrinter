const PRINT_WIDTH = 384;

function clamp(value) {
  return Math.max(0, Math.min(255, value));
}

function normalizeRotation(value) {
  return ((Number(value || 0) % 360) + 360) % 360;
}

function sliderAdjustValueToModel(value) {
  return Math.max(-1, Math.min(1, Number(value || 0) / 100));
}

function modelAdjustValueToSlider(value) {
  return Math.round(Math.max(-1, Math.min(1, Number(value || 0))) * 100);
}

function contrastFactorForModel(value) {
  const normalized = Math.max(-1, Math.min(1, Number(value || 0)));
  return normalized < 0 ? 1 + normalized / 2 : 1 + normalized * 1.5;
}

function adjustPixel(red, green, blue, options = {}) {
  const brightness = Math.max(-1, Math.min(1, Number(options.brightness || 0))) * 255 / 3;
  const contrast = contrastFactorForModel(options.contrast);
  const saturation = Math.max(0, Math.min(2, 1 + Number(options.saturation || 0)));
  const filtered = applyNamedFilter([red, green, blue], options.filter || '', options);

  let nextRed = contrast * (filtered[0] - 128) + 128 + brightness;
  let nextGreen = contrast * (filtered[1] - 128) + 128 + brightness;
  let nextBlue = contrast * (filtered[2] - 128) + 128 + brightness;
  const gray = nextRed * 0.299 + nextGreen * 0.587 + nextBlue * 0.114;

  nextRed = gray + (nextRed - gray) * saturation;
  nextGreen = gray + (nextGreen - gray) * saturation;
  nextBlue = gray + (nextBlue - gray) * saturation;

  return [
    clamp(nextRed),
    clamp(nextGreen),
    clamp(nextBlue),
  ];
}

function mix(left, right, amount) {
  return left + (right - left) * amount;
}

function rgbToUnit(rgb) {
  return rgb.map((value) => clamp(value) / 255);
}

function unitToRgb(rgb) {
  return rgb.map((value) => clamp(value * 255));
}

function colorControlsUnit(rgb, options = {}) {
  const brightness = Number(options.brightness || 0);
  const contrast = Number(options.contrast == null ? 1 : options.contrast);
  const saturation = Number(options.saturation == null ? 1 : options.saturation);
  let [red, green, blue] = rgb;

  red = (red - 0.5) * contrast + 0.5 + brightness;
  green = (green - 0.5) * contrast + 0.5 + brightness;
  blue = (blue - 0.5) * contrast + 0.5 + brightness;

  const gray = red * 0.299 + green * 0.587 + blue * 0.114;
  return [
    Math.max(0, Math.min(1, gray + (red - gray) * saturation)),
    Math.max(0, Math.min(1, gray + (green - gray) * saturation)),
    Math.max(0, Math.min(1, gray + (blue - gray) * saturation)),
  ];
}

function overlayChannel(source, background) {
  return background < 0.5
    ? 2 * source * background
    : 1 - 2 * (1 - source) * (1 - background);
}

function screenChannel(source, background) {
  return 1 - (1 - source) * (1 - background);
}

function blendWithAlpha(source, background, alpha, blendChannel) {
  return source.map((value, index) => {
    const blended = blendChannel(value, background[index]);
    return value * (1 - alpha) + blended * alpha;
  });
}

function sepiaUnit(rgb, intensity = 1) {
  const [red, green, blue] = rgb;
  const sepia = [
    red * 0.393 + green * 0.769 + blue * 0.189,
    red * 0.349 + green * 0.686 + blue * 0.168,
    red * 0.272 + green * 0.534 + blue * 0.131,
  ].map((value) => Math.max(0, Math.min(1, value)));
  return rgb.map((value, index) => value * (1 - intensity) + sepia[index] * intensity);
}

function hueAdjustUnit(rgb, angle) {
  const cosA = Math.cos(angle);
  const sinA = Math.sin(angle);
  const [red, green, blue] = rgb;

  return [
    (0.213 + cosA * 0.787 - sinA * 0.213) * red +
      (0.715 - cosA * 0.715 - sinA * 0.715) * green +
      (0.072 - cosA * 0.072 + sinA * 0.928) * blue,
    (0.213 - cosA * 0.213 + sinA * 0.143) * red +
      (0.715 + cosA * 0.285 + sinA * 0.140) * green +
      (0.072 - cosA * 0.072 - sinA * 0.283) * blue,
    (0.213 - cosA * 0.213 - sinA * 0.787) * red +
      (0.715 - cosA * 0.715 + sinA * 0.715) * green +
      (0.072 + cosA * 0.928 + sinA * 0.072) * blue,
  ].map((value) => Math.max(0, Math.min(1, value)));
}

function toneCurveChannel(value, points) {
  for (let index = 1; index < points.length; index += 1) {
    const previous = points[index - 1];
    const next = points[index];
    if (value <= next.x) {
      const span = next.x - previous.x || 1;
      const progress = (value - previous.x) / span;
      return previous.y + (next.y - previous.y) * progress;
    }
  }
  return points[points.length - 1].y;
}

function radialColorUnit(options) {
  const width = Number(options.width || 1);
  const height = Number(options.height || 1);
  const x = Number(options.x == null ? width / 2 : options.x);
  const y = Number(options.y == null ? height / 2 : options.y);
  const radius0 = Math.min(width / 4, height / 4);
  const radius1 = Math.min(width / 1.5, height / 1.5);
  const distance = Math.hypot(x - width / 2, y - height / 2);
  const amount = Math.max(0, Math.min(1, (distance - radius0) / Math.max(1, radius1 - radius0)));
  const inner = [128 / 255, 78 / 255, 15 / 255];
  const outer = [79 / 255, 0, 79 / 255];
  return inner.map((value, index) => mix(value, outer[index], amount));
}

function applyNamedFilter(rgb, filterName, options = {}) {
  const [red, green, blue] = rgb;
  const gray = red * 0.299 + green * 0.587 + blue * 0.114;

  switch (filterName) {
    case 'Clarendon': {
      const source = rgbToUnit(rgb);
      const overlay = [127 / 255, 187 / 255, 227 / 255];
      const blended = blendWithAlpha(source, overlay, 0.2, overlayChannel);
      return unitToRgb(colorControlsUnit(blended, { saturation: 1.35, brightness: 0.05, contrast: 1.1 }));
    }
    case 'Nashville': {
      const source = rgbToUnit(rgb);
      const dark = [247 / 255, 176 / 255, 153 / 255];
      const blueOverlay = [0, 70 / 255, 150 / 255];
      const darkened = blendWithAlpha(source, dark, 0.56, Math.min);
      const sepia = sepiaUnit(darkened, 0.2);
      const adjusted = colorControlsUnit(sepia, { saturation: 1.2, brightness: 0.05, contrast: 1.1 });
      return unitToRgb(blendWithAlpha(adjusted, blueOverlay, 0.4, Math.max));
    }
    case '1977': {
      const source = rgbToUnit(rgb);
      const adjusted = colorControlsUnit(source, { saturation: 1.3, brightness: 0.1, contrast: 1.05 });
      const hueAdjusted = hueAdjustUnit(adjusted, 0.3);
      const screen = blendWithAlpha(
        hueAdjusted,
        [243 / 255, 106 / 255, 188 / 255],
        0.1,
        (sourceChannel, backgroundChannel) => screenChannel(backgroundChannel, sourceChannel)
      );
      const points = [
        { x: 0, y: 0 },
        { x: 0.25, y: 0.20 },
        { x: 0.5, y: 0.5 },
        { x: 0.75, y: 0.80 },
        { x: 1, y: 1 },
      ];
      return unitToRgb(screen.map((value) => toneCurveChannel(value, points)));
    }
    case 'Toaster': {
      const source = rgbToUnit(rgb);
      const adjusted = colorControlsUnit(source, { saturation: 1.0, brightness: 0.01, contrast: 1.1 });
      const radial = radialColorUnit(options);
      return unitToRgb(adjusted.map((value, index) => screenChannel(value, radial[index])));
    }
    case 'Chrome':
      return [clamp(red * 1.18 + 8), clamp(green * 1.1 + 4), clamp(blue * 1.05)];
    case 'Fade':
      return [clamp(mix(red, 236, 0.18)), clamp(mix(green, 236, 0.18)), clamp(mix(blue, 236, 0.18))];
    case 'Instant':
      return [clamp(mix(red * 1.08, 255, 0.1)), clamp(mix(green * 1.02, 222, 0.08)), clamp(blue * 0.92)];
    case 'Process':
      return [clamp(red * 0.95), clamp(green * 1.08 + 4), clamp(blue * 1.18 + 10)];
    case 'Transfer':
      return [clamp(red * 1.05 + 10), clamp(green * 0.98 + 4), clamp(blue * 0.9)];
    case 'Tone':
      return [clamp(Math.pow(red / 255, 0.92) * 255), clamp(Math.pow(green / 255, 0.92) * 255), clamp(Math.pow(blue / 255, 0.92) * 255)];
    case 'Linear':
      return [clamp(Math.pow(red / 255, 1.08) * 255), clamp(Math.pow(green / 255, 1.08) * 255), clamp(Math.pow(blue / 255, 1.08) * 255)];
    case 'Sepia':
      return [
        clamp(red * 0.393 + green * 0.769 + blue * 0.189),
        clamp(red * 0.349 + green * 0.686 + blue * 0.168),
        clamp(red * 0.272 + green * 0.534 + blue * 0.131),
      ];
    case 'Mono':
      return [clamp(gray), clamp(gray), clamp(gray)];
    case 'Noir': {
      const high = gray > 128 ? mix(gray, 255, 0.25) : mix(gray, 0, 0.25);
      return [clamp(high), clamp(high), clamp(high)];
    }
    case 'Tonal': {
      const tonal = mix(gray, 128, 0.12);
      return [clamp(tonal), clamp(tonal), clamp(tonal)];
    }
    default:
      return [clamp(red), clamp(green), clamp(blue)];
  }
}

function textFillColor(layer) {
  if (!layer || layer.style !== 'bg') return (layer && layer.color) || '#111111';
  return layer.color === '#ffffff' ? '#111111' : '#ffffff';
}

function cloneImageData(imageData) {
  return {
    width: imageData.width,
    height: imageData.height,
    data: new Uint8ClampedArray(imageData.data),
  };
}

function pixelateImageData(imageData, blockSize) {
  const output = cloneImageData(imageData);
  const size = Math.max(1, Math.round(blockSize || 1));

  for (let top = 0; top < imageData.height; top += size) {
    for (let left = 0; left < imageData.width; left += size) {
      const right = Math.min(left + size, imageData.width);
      const bottom = Math.min(top + size, imageData.height);
      let red = 0;
      let green = 0;
      let blue = 0;
      let alpha = 0;
      let count = 0;

      for (let y = top; y < bottom; y += 1) {
        for (let x = left; x < right; x += 1) {
          const offset = (y * imageData.width + x) * 4;
          red += imageData.data[offset];
          green += imageData.data[offset + 1];
          blue += imageData.data[offset + 2];
          alpha += imageData.data[offset + 3];
          count += 1;
        }
      }

      red = Math.round(red / count);
      green = Math.round(green / count);
      blue = Math.round(blue / count);
      alpha = Math.round(alpha / count);

      for (let y = top; y < bottom; y += 1) {
        for (let x = left; x < right; x += 1) {
          const offset = (y * imageData.width + x) * 4;
          output.data[offset] = red;
          output.data[offset + 1] = green;
          output.data[offset + 2] = blue;
          output.data[offset + 3] = alpha;
        }
      }
    }
  }

  return output;
}

function distanceToSegmentSquared(point, start, end) {
  const dx = end.x - start.x;
  const dy = end.y - start.y;
  const lengthSquared = dx * dx + dy * dy;

  if (lengthSquared === 0) {
    const sx = point.x - start.x;
    const sy = point.y - start.y;
    return sx * sx + sy * sy;
  }

  const t = Math.max(0, Math.min(1, ((point.x - start.x) * dx + (point.y - start.y) * dy) / lengthSquared));
  const projectionX = start.x + t * dx;
  const projectionY = start.y + t * dy;
  const px = point.x - projectionX;
  const py = point.y - projectionY;
  return px * px + py * py;
}

function isPointInsideStroke(point, points, width) {
  const radiusSquared = Math.pow(Math.max(1, width) / 2, 2);

  if (points.length === 1) {
    return distanceToSegmentSquared(point, points[0], points[0]) <= radiusSquared;
  }

  for (let index = 1; index < points.length; index += 1) {
    if (distanceToSegmentSquared(point, points[index - 1], points[index]) <= radiusSquared) {
      return true;
    }
  }

  return false;
}

function applyMosaicLayersToImageData(imageData, layers, blockSize = 8) {
  const output = cloneImageData(imageData);
  const mosaic = pixelateImageData(imageData, blockSize);

  (layers || []).forEach((layer) => {
    if (!layer || layer.type !== 'mosaic' || !Array.isArray(layer.points) || layer.points.length === 0) return;
    const width = Math.max(1, Number(layer.width || 1));

    for (let y = 0; y < imageData.height; y += 1) {
      for (let x = 0; x < imageData.width; x += 1) {
        if (!isPointInsideStroke({ x, y }, layer.points, width)) continue;
        const offset = (y * imageData.width + x) * 4;
        output.data[offset] = mosaic.data[offset];
        output.data[offset + 1] = mosaic.data[offset + 1];
        output.data[offset + 2] = mosaic.data[offset + 2];
        output.data[offset + 3] = mosaic.data[offset + 3];
      }
    }
  });

  return output;
}

function imageDataToGray(imageData) {
  const { width, height, data } = imageData;
  const pixels = new Uint8ClampedArray(width * height);

  for (let index = 0; index < pixels.length; index += 1) {
    const offset = index * 4;
    const alpha = data[offset + 3];
    let red = data[offset];
    let green = data[offset + 1];
    let blue = data[offset + 2];
    if (alpha < 255) {
      const ratio = alpha / 255;
      red = red * ratio + 255 * (1 - ratio);
      green = green * ratio + 255 * (1 - ratio);
      blue = blue * ratio + 255 * (1 - ratio);
    }
    pixels[index] = Math.round(red * 0.299 + green * 0.587 + blue * 0.114);
  }

  return { width, height, pixels };
}

function grayToImageData(binary) {
  const data = new Uint8ClampedArray(binary.width * binary.height * 4);

  for (let index = 0; index < binary.pixels.length; index += 1) {
    const offset = index * 4;
    const value = binary.pixels[index];
    data[offset] = value;
    data[offset + 1] = value;
    data[offset + 2] = value;
    data[offset + 3] = 255;
  }

  return { width: binary.width, height: binary.height, data };
}

function detectTextEdges(pixels, width, height) {
  const edges = new Array(width * height).fill(false);
  const edgeThreshold = 10;

  for (let y = 1; y < height - 1; y += 1) {
    for (let x = 1; x < width - 1; x += 1) {
      const index = y * width + x;
      const pixel = pixels[index];
      if (
        Math.abs(pixel - pixels[index - 1]) > edgeThreshold ||
        Math.abs(pixel - pixels[index + 1]) > edgeThreshold ||
        Math.abs(pixel - pixels[index - width]) > edgeThreshold ||
        Math.abs(pixel - pixels[index + width]) > edgeThreshold
      ) {
        edges[index] = true;
      }
    }
  }

  return edges;
}

function diffuseError(pixel, error, factor, divisor) {
  return clamp(pixel + Math.trunc(error * factor / divisor));
}

function floydSteinbergDither(source, threshold = 127, isTextMode = false) {
  const gray = source.pixels ? source : imageDataToGray(source);
  const pixels = new Uint8ClampedArray(gray.pixels);
  const edges = isTextMode ? detectTextEdges(pixels, gray.width, gray.height) : null;

  for (let y = 0; y < gray.height; y += 1) {
    for (let x = 0; x < gray.width; x += 1) {
      const index = y * gray.width + x;

      if (edges && edges[index]) {
        pixels[index] = pixels[index] > threshold ? 255 : 0;
        continue;
      }

      const oldPixel = pixels[index];
      const newPixel = oldPixel > threshold ? 255 : 0;
      const error = oldPixel - newPixel;
      pixels[index] = newPixel;

      if (x < gray.width - 1) {
        pixels[index + 1] = diffuseError(pixels[index + 1], error, 7, 16);
      }
      if (y < gray.height - 1) {
        if (x > 0) {
          pixels[index + gray.width - 1] = diffuseError(pixels[index + gray.width - 1], error, 3, 16);
        }
        pixels[index + gray.width] = diffuseError(pixels[index + gray.width], error, 5, 16);
        if (x < gray.width - 1) {
          pixels[index + gray.width + 1] = diffuseError(pixels[index + gray.width + 1], error, 1, 16);
        }
      }
    }
  }

  return { width: gray.width, height: gray.height, pixels };
}

function stuckiDither(source, threshold = 127, isTextMode = false) {
  const gray = source.pixels ? source : imageDataToGray(source);
  const pixels = new Uint8ClampedArray(gray.pixels);
  const edges = isTextMode ? detectTextEdges(pixels, gray.width, gray.height) : null;
  const offsets = [
    [1, 0, 8], [2, 0, 4],
    [-2, 1, 2], [-1, 1, 4], [0, 1, 8], [1, 1, 4], [2, 1, 2],
    [-2, 2, 1], [-1, 2, 2], [0, 2, 4], [1, 2, 2], [2, 2, 1],
  ];

  for (let y = 0; y < gray.height; y += 1) {
    for (let x = 0; x < gray.width; x += 1) {
      const index = y * gray.width + x;

      if (edges && edges[index]) {
        pixels[index] = pixels[index] > threshold ? 255 : 0;
        continue;
      }

      const oldPixel = pixels[index];
      const newPixel = oldPixel > threshold ? 255 : 0;
      const error = oldPixel - newPixel;
      pixels[index] = newPixel;

      offsets.forEach(([dx, dy, factor]) => {
        const targetX = x + dx;
        const targetY = y + dy;
        if (targetX >= 0 && targetX < gray.width && targetY >= 0 && targetY < gray.height) {
          const targetIndex = targetY * gray.width + targetX;
          pixels[targetIndex] = diffuseError(pixels[targetIndex], error, factor, 42);
        }
      });
    }
  }

  return { width: gray.width, height: gray.height, pixels };
}

function jarvisJudiceNinkeDither(source, threshold = 127) {
  const gray = source.pixels ? source : imageDataToGray(source);
  const pixels = new Uint8ClampedArray(gray.pixels);
  const offsets = [
    [1, 0, 7], [2, 0, 5],
    [-2, 1, 3], [-1, 1, 5], [0, 1, 7], [1, 1, 5], [2, 1, 3],
    [-2, 2, 1], [-1, 2, 3], [0, 2, 5], [1, 2, 3], [2, 2, 1],
  ];

  for (let y = 0; y < gray.height; y += 1) {
    for (let x = 0; x < gray.width; x += 1) {
      const index = y * gray.width + x;
      const oldPixel = pixels[index];
      const newPixel = oldPixel > threshold ? 255 : 0;
      const error = oldPixel - newPixel;
      pixels[index] = newPixel;

      offsets.forEach(([dx, dy, factor]) => {
        const targetX = x + dx;
        const targetY = y + dy;
        if (targetX >= 0 && targetX < gray.width && targetY >= 0 && targetY < gray.height) {
          const targetIndex = targetY * gray.width + targetX;
          pixels[targetIndex] = diffuseError(pixels[targetIndex], error, factor, 48);
        }
      });
    }
  }

  return { width: gray.width, height: gray.height, pixels };
}

function packBinaryRows(binary) {
  const rowSize = Math.floor(binary.width / 8);
  const rows = [];

  for (let y = 0; y < binary.height; y += 1) {
    const row = new Uint8Array(rowSize);
    for (let x = 0; x < rowSize * 8; x += 1) {
      const byteIndex = Math.floor(x / 8);
      const bitIndex = 7 - (x % 8);
      if (binary.pixels[y * binary.width + x] === 0) {
        row[byteIndex] |= 1 << bitIndex;
      }
    }
    rows.push(row);
  }

  return rows;
}

function pickDither(mode, source, threshold, isTextMode) {
  return mode === '高质量'
    ? stuckiDither(source, threshold, isTextMode)
    : floydSteinbergDither(source, threshold, isTextMode);
}

module.exports = {
  PRINT_WIDTH,
  adjustPixel,
  applyMosaicLayersToImageData,
  applyNamedFilter,
  sliderAdjustValueToModel,
  modelAdjustValueToSlider,
  normalizeRotation,
  pixelateImageData,
  textFillColor,
  imageDataToGray,
  grayToImageData,
  floydSteinbergDither,
  stuckiDither,
  jarvisJudiceNinkeDither,
  packBinaryRows,
  pickDither,
};

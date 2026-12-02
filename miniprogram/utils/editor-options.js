const DRAW_COLORS = [
  '#ffffff',
  '#111111',
  '#f95051',
  '#f89c3b',
  '#ffc300',
  '#91d300',
  '#00c15e',
  '#10adfe',
  '#1084ec',
  '#6367f0',
  '#7f7f7f',
];

const DEFAULT_DRAW_COLOR = '#f95051';
const DEFAULT_TEXT_COLOR = '#ffffff';
const EDITOR_CANVAS_WIDTH = 384;
const BLANK_IMAGE_SIZE = {
  width: EDITOR_CANVAS_WIDTH,
  height: Math.round(EDITOR_CANVAS_WIDTH * 1.41),
};

const EDITOR_STROKE_WIDTHS = {
  draw: 5,
  mosaic: 25,
};

const ADJUST_TOOLS = [
  { value: 'brightness', label: '亮度' },
  { value: 'contrast', label: '对比度' },
  { value: 'saturation', label: '饱和度' },
];

const EDITOR_TOOLS = [
  { value: 'draw', label: '涂鸦' },
  { value: 'crop', label: '裁剪' },
  { value: 'sticker', label: '贴纸' },
  { value: 'text', label: '文字' },
  { value: 'mosaic', label: '马赛克' },
  { value: 'filter', label: '滤镜' },
  { value: 'adjust', label: '调整' },
];

const CROP_RATIOS = [
  { value: 'custom', label: '自定义', ratio: 0, isCircle: false },
  { value: 'circle', label: '圆形', ratio: 1, isCircle: true },
  { value: '1:1', label: '1 : 1', ratio: 1, isCircle: false },
  { value: '3:4', label: '3 : 4', ratio: 3 / 4, isCircle: false },
  { value: '4:3', label: '4 : 3', ratio: 4 / 3, isCircle: false },
  { value: '2:3', label: '2 : 3', ratio: 2 / 3, isCircle: false },
  { value: '3:2', label: '3 : 2', ratio: 3 / 2, isCircle: false },
  { value: '9:16', label: '9 : 16', ratio: 9 / 16, isCircle: false },
  { value: '16:9', label: '16 : 9', ratio: 16 / 9, isCircle: false },
];

const FILTERS = [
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
];

const FONT_FAMILY_NAMES = [
  'AmericanTypewriter',
  'Avenir-Heavy',
  'ChalkboardSE-Regular',
  'ArialMT',
  'BanglaSangamMN',
  'Liberator',
  'Muncie',
  'Abraham Lincoln',
  'Airship 27',
  'Arvil',
  'Bender',
  'Blanch',
  'Cubano',
  'Franchise',
  'Geared Slab',
];

const FONT_FAMILIES = FONT_FAMILY_NAMES.map((name) => ({
  name,
  value: name,
}));

const FONT_SIZE_RANGE = {
  min: 10,
  max: 100,
  defaultValue: 20,
};

function normalizeTextStickerInput(value) {
  return String(value || '').split(/\r?\n/)[0].trim().slice(0, 100);
}

function imageStickerInitialSize(imageWidth, imageHeight, containerWidth) {
  const maxSide = Number(containerWidth || 0) / 2;
  const minSide = 100;
  const width = Math.max(1, Number(imageWidth || 1));
  const height = Math.max(1, Number(imageHeight || 1));
  const ratio = width / height;
  let stickerWidth;
  let stickerHeight;

  if (ratio >= 1) {
    stickerWidth = Math.min(maxSide, Math.max(minSide, width));
    stickerHeight = stickerWidth / ratio;
  } else {
    stickerHeight = Math.min(maxSide, Math.max(minSide, width));
    stickerWidth = stickerHeight * ratio;
  }

  return {
    width: Math.round(stickerWidth + 40),
    height: Math.round(stickerHeight + 40),
  };
}

function textStickerInitialSize(text, fontSize) {
  const size = Math.max(FONT_SIZE_RANGE.min, Math.min(FONT_SIZE_RANGE.max, Number(fontSize || FONT_SIZE_RANGE.defaultValue)));
  const chars = Array.from(String(text || ''));
  const textWidth = chars.reduce((total, char) => {
    return total + (/[\u4e00-\u9fff\uff00-\uffef]/.test(char) ? size : size * 0.55);
  }, 0);
  return {
    width: Math.max(48, Math.round(textWidth + 20 + 20)),
    height: Math.max(48, Math.round(size + 20 + 20)),
  };
}

module.exports = {
  BLANK_IMAGE_SIZE,
  DEFAULT_DRAW_COLOR,
  DEFAULT_TEXT_COLOR,
  EDITOR_CANVAS_WIDTH,
  ADJUST_TOOLS,
  DRAW_COLORS,
  EDITOR_STROKE_WIDTHS,
  EDITOR_TOOLS,
  CROP_RATIOS,
  FILTERS,
  FONT_FAMILIES,
  FONT_SIZE_RANGE,
  imageStickerInitialSize,
  normalizeTextStickerInput,
  textStickerInitialSize,
};

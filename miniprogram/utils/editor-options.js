const DRAW_COLORS = [
  '#111111',
  '#ffffff',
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
const DEFAULT_TEXT_COLOR = '#111111';

const STICKER_ITEMS = [
  { id: 'sticker_01', src: '/assets/stickers/imageSticker1.png', label: '笑脸' },
  { id: 'sticker_02', src: '/assets/stickers/imageSticker2.png', label: '墨镜' },
  { id: 'sticker_03', src: '/assets/stickers/imageSticker3.png', label: '眨眼' },
  { id: 'sticker_04', src: '/assets/stickers/imageSticker4.png', label: '星星眼' },
  { id: 'sticker_05', src: '/assets/stickers/imageSticker5.png', label: '爱心' },
  { id: 'sticker_06', src: '/assets/stickers/imageSticker6.png', label: '点赞' },
  { id: 'sticker_07', src: '/assets/stickers/imageSticker7.png', label: '星标' },
  { id: 'sticker_08', src: '/assets/stickers/imageSticker8.png', label: '皇冠' },
  { id: 'sticker_09', src: '/assets/stickers/imageSticker9.png', label: 'OK印章' },
  { id: 'sticker_10', src: '/assets/stickers/imageSticker10.png', label: '清单' },
  { id: 'sticker_11', src: '/assets/stickers/imageSticker11.png', label: '重要' },
  { id: 'sticker_12', src: '/assets/stickers/imageSticker12.png', label: '闪电' },
  { id: 'sticker_13', src: '/assets/stickers/imageSticker13.png', label: '咖啡' },
  { id: 'sticker_14', src: '/assets/stickers/imageSticker14.png', label: '猫爪' },
  { id: 'sticker_15', src: '/assets/stickers/imageSticker15.png', label: '纸飞机' },
  { id: 'sticker_16', src: '/assets/stickers/imageSticker16.png', label: '太阳' },
  { id: 'sticker_17', src: '/assets/stickers/imageSticker17.png', label: '气泡' },
  { id: 'sticker_18', src: '/assets/stickers/imageSticker18.png', label: '裁切' },
];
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

const FONT_STYLE_DEFS = [
  {
    value: 'classic-sans',
    name: '经典黑体',
    fontFamily: '"PingFang SC", "Helvetica Neue", Arial, sans-serif',
    fontWeight: '400',
    fontStyle: 'normal',
    letterSpacing: 0,
  },
  {
    value: 'bold-title',
    name: '粗黑标题',
    fontFamily: '"PingFang SC", "Helvetica Neue", Arial, sans-serif',
    fontWeight: '800',
    fontStyle: 'normal',
    letterSpacing: 0,
  },
  {
    value: 'elegant-serif',
    name: '优雅宋体',
    fontFamily: '"Songti SC", "STSong", "SimSun", Georgia, serif',
    fontWeight: '400',
    fontStyle: 'normal',
    letterSpacing: 0,
  },
  {
    value: 'bold-serif',
    name: '粗体宋韵',
    fontFamily: '"Songti SC", "STSong", Georgia, serif',
    fontWeight: '700',
    fontStyle: 'normal',
    letterSpacing: 0,
  },
  {
    value: 'kaiti-script',
    name: '楷体手写',
    fontFamily: '"Kaiti SC", "STKaiti", "KaiTi", "Chalkboard SE", cursive, serif',
    fontWeight: '400',
    fontStyle: 'normal',
    letterSpacing: 0,
  },
  {
    value: 'mono-typewriter',
    name: '等宽打字机',
    fontFamily: 'Menlo, "Courier New", Courier, monospace',
    fontWeight: '500',
    fontStyle: 'normal',
    letterSpacing: 0.5,
  },
  {
    value: 'light-modern',
    name: '纤细无衬线',
    fontFamily: '"PingFang SC", "Helvetica Neue", Arial, sans-serif',
    fontWeight: '200',
    fontStyle: 'normal',
    letterSpacing: 2,
  },
  {
    value: 'vintage-italic',
    name: '复古衬线斜',
    fontFamily: 'Georgia, "Songti SC", "Times New Roman", serif',
    fontWeight: '400',
    fontStyle: 'italic',
    letterSpacing: 0.5,
  },
  {
    value: 'poster-italic',
    name: '粗斜海报',
    fontFamily: '"PingFang SC", "Helvetica Neue", Arial, sans-serif',
    fontWeight: '800',
    fontStyle: 'italic',
    letterSpacing: 0.5,
  },
  {
    value: 'wide-label',
    name: '宽距标签',
    fontFamily: '"PingFang SC", "Helvetica Neue", Arial, sans-serif',
    fontWeight: '600',
    fontStyle: 'normal',
    letterSpacing: 3,
  },
];

const LEGACY_FONT_ALIASES = {
  AmericanTypewriter: 'mono-typewriter',
  'Avenir-Heavy': 'bold-title',
  'ChalkboardSE-Regular': 'kaiti-script',
  ArialMT: 'classic-sans',
};

const DEFAULT_TEXT_FONT = FONT_STYLE_DEFS[0].value;

const FONT_FAMILIES = FONT_STYLE_DEFS.map((item) => ({
  ...item,
  previewStyle:
    `font-family:${item.fontFamily};font-weight:${item.fontWeight};font-style:${item.fontStyle};` +
    (item.letterSpacing ? `letter-spacing:${item.letterSpacing}px;` : ''),
}));

function resolveTextFontSpec(fontValue) {
  const key = LEGACY_FONT_ALIASES[fontValue] || fontValue;
  const found = FONT_FAMILIES.find((item) => item.value === key || item.name === key);
  return found || FONT_FAMILIES[0];
}

function getTextFontLabel(fontValue) {
  return resolveTextFontSpec(fontValue).name;
}

function buildCanvasFontString(fontValue, fontSize = 28) {
  const spec = resolveTextFontSpec(fontValue);
  const size = Math.max(1, Number(fontSize || 28));
  return `${spec.fontStyle} ${spec.fontWeight} ${size}px ${spec.fontFamily}`;
}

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

function textStickerInitialSize(text, fontSize, fontValue) {
  const size = Math.max(FONT_SIZE_RANGE.min, Math.min(FONT_SIZE_RANGE.max, Number(fontSize || FONT_SIZE_RANGE.defaultValue)));
  const chars = Array.from(String(text || ''));
  const spec = resolveTextFontSpec(fontValue);
  const spacing = Number(spec.letterSpacing || 0);
  const textWidth = chars.reduce((total, char) => {
    return total + (/[\u4e00-\u9fff\uff00-\uffef]/.test(char) ? size : size * 0.55);
  }, 0) + Math.max(0, chars.length - 1) * spacing;
  return {
    width: Math.max(48, Math.round(textWidth + 20 + 20)),
    height: Math.max(48, Math.round(size + 20 + 20)),
  };
}

module.exports = {
  BLANK_IMAGE_SIZE,
  DEFAULT_DRAW_COLOR,
  DEFAULT_TEXT_COLOR,
  DEFAULT_TEXT_FONT,
  EDITOR_CANVAS_WIDTH,
  ADJUST_TOOLS,
  DRAW_COLORS,
  EDITOR_STROKE_WIDTHS,
  EDITOR_TOOLS,
  CROP_RATIOS,
  FILTERS,
  FONT_FAMILIES,
  FONT_SIZE_RANGE,
  STICKER_ITEMS,
  resolveTextFontSpec,
  getTextFontLabel,
  buildCanvasFontString,
  imageStickerInitialSize,
  normalizeTextStickerInput,
  textStickerInitialSize,
};

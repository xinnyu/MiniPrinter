const fs = require('fs');
const path = require('path');

const REQUIRED_FILES = [
  'app.js',
  'app.json',
  'app.wxss',
  'sitemap.json',
  'project.config.json',
  'package.json',
  'miniprogram/app.js',
  'miniprogram/app.json',
  'miniprogram/app.wxss',
  'miniprogram/sitemap.json',
  'miniprogram/pages/connect/connect.js',
  'miniprogram/pages/connect/connect.json',
  'miniprogram/pages/connect/connect.wxml',
  'miniprogram/pages/connect/connect.wxss',
  'miniprogram/pages/printer/printer.js',
  'miniprogram/pages/printer/printer.json',
  'miniprogram/pages/printer/printer.wxml',
  'miniprogram/pages/printer/printer.wxss',
  'miniprogram/pages/editor/editor.js',
  'miniprogram/pages/editor/editor.json',
  'miniprogram/pages/editor/editor.wxml',
  'miniprogram/pages/editor/editor.wxss',
  'miniprogram/services/bluetooth.js',
  'miniprogram/utils/canvas.js',
  'miniprogram/utils/editor-options.js',
  'miniprogram/utils/editor-state.js',
  'miniprogram/utils/geometry.js',
  'miniprogram/utils/image.js',
  'miniprogram/utils/protocol.js',
  'miniprogram/utils/ui-state.js',
  'miniprogram/assets/images/printer.png',
];

const REQUIRED_SYMLINKS = [
  ['assets', 'miniprogram/assets'],
  ['pages', 'miniprogram/pages'],
  ['services', 'miniprogram/services'],
  ['utils', 'miniprogram/utils'],
];

function checkStructure(options = {}) {
  const rootDir = options.rootDir || process.cwd();
  const missing = [];

  for (const file of REQUIRED_FILES) {
    if (!fs.existsSync(path.join(rootDir, file))) {
      missing.push(file);
    }
  }

  for (let index = 1; index <= 18; index += 1) {
    const sticker = `miniprogram/assets/stickers/imageSticker${index}.png`;
    if (!fs.existsSync(path.join(rootDir, sticker))) {
      missing.push(sticker);
    }
  }

  for (const [link, target] of REQUIRED_SYMLINKS) {
    const linkPath = path.join(rootDir, link);
    let stat;
    try {
      stat = fs.lstatSync(linkPath);
    } catch (error) {
      missing.push(link);
      continue;
    }
    if (!stat.isSymbolicLink() || fs.readlinkSync(linkPath) !== target) {
      missing.push(`${link} -> ${target}`);
    }
  }

  if (missing.length) {
    throw new Error(`Mini Program structure is incomplete:\n${missing.map((item) => `- ${item}`).join('\n')}`);
  }

  return {
    files: REQUIRED_FILES.length + 18,
    symlinks: REQUIRED_SYMLINKS.length,
  };
}

function main() {
  const result = checkStructure();
  console.log(`Mini Program structure OK: ${result.files} files, ${result.symlinks} symlinks`);
}

if (require.main === module) {
  try {
    main();
  } catch (error) {
    console.error(error.message);
    process.exit(1);
  }
}

module.exports = {
  REQUIRED_FILES,
  REQUIRED_SYMLINKS,
  checkStructure,
};

const fs = require('fs');
const path = require('path');

const MAX_MINIPROGRAM_BYTES = 2 * 1024 * 1024;

function directorySize(dirPath) {
  let total = 0;
  for (const entry of fs.readdirSync(dirPath, { withFileTypes: true })) {
    const entryPath = path.join(dirPath, entry.name);
    if (entry.isDirectory()) {
      total += directorySize(entryPath);
    } else if (entry.isFile()) {
      total += fs.statSync(entryPath).size;
    }
  }
  return total;
}

function formatBytes(bytes) {
  return `${(bytes / 1024).toFixed(1)} KiB`;
}

function checkPackage(options = {}) {
  const rootDir = options.rootDir || process.cwd();
  const miniprogramDir = path.join(rootDir, 'miniprogram');
  const limit = Number(options.limit || process.env.MAX_MINIPROGRAM_BYTES || MAX_MINIPROGRAM_BYTES);
  const size = directorySize(miniprogramDir);
  if (size > limit) {
    throw new Error(`miniprogram package is ${formatBytes(size)}, above ${formatBytes(limit)}`);
  }
  return { size, limit };
}

function main() {
  const result = checkPackage();
  console.log(`miniprogram package size ${formatBytes(result.size)} / ${formatBytes(result.limit)}`);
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
  MAX_MINIPROGRAM_BYTES,
  checkPackage,
  directorySize,
};

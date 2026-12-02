const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');

const CHECK_DIRS = [
  'miniprogram',
  'scripts',
  'tests',
];

const ROOT_JS_FILES = [
  'app.js',
];

function collectJsFiles(dirPath, files = []) {
  for (const entry of fs.readdirSync(dirPath, { withFileTypes: true })) {
    const entryPath = path.join(dirPath, entry.name);
    if (entry.isDirectory()) {
      collectJsFiles(entryPath, files);
    } else if (entry.isFile() && entry.name.endsWith('.js')) {
      files.push(entryPath);
    }
  }
  return files;
}

function jsFiles(rootDir) {
  const files = ROOT_JS_FILES
    .map((file) => path.join(rootDir, file))
    .filter((file) => fs.existsSync(file));

  for (const dir of CHECK_DIRS) {
    const dirPath = path.join(rootDir, dir);
    if (fs.existsSync(dirPath)) {
      collectJsFiles(dirPath, files);
    }
  }

  return files;
}

function checkSyntax(options = {}) {
  const rootDir = options.rootDir || process.cwd();
  const files = jsFiles(rootDir);
  for (const file of files) {
    const result = spawnSync(process.execPath, ['--check', file], {
      cwd: rootDir,
      encoding: 'utf8',
    });
    if (result.status !== 0) {
      const output = `${result.stdout || ''}${result.stderr || ''}`.trim();
      throw new Error(`node --check failed for ${path.relative(rootDir, file)}\n${output}`);
    }
  }
  return { files: files.length };
}

function main() {
  const result = checkSyntax();
  console.log(`JavaScript syntax OK: ${result.files} files`);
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
  CHECK_DIRS,
  ROOT_JS_FILES,
  checkSyntax,
  jsFiles,
};

const fs = require('fs');
const path = require('path');

const JSON_FILES = [
  'app.json',
  'sitemap.json',
  'project.config.json',
  'package.json',
  'miniprogram/app.json',
  'miniprogram/sitemap.json',
  'miniprogram/pages/connect/connect.json',
  'miniprogram/pages/printer/printer.json',
  'miniprogram/pages/editor/editor.json',
];

const OPTIONAL_JSON_FILES = [
  'project.private.config.json',
  'miniprogram/project.private.config.json',
];

function checkJson(options = {}) {
  const rootDir = options.rootDir || process.cwd();
  const parsed = [];
  const candidates = JSON_FILES.concat(
    OPTIONAL_JSON_FILES.filter((file) => fs.existsSync(path.join(rootDir, file)))
  );
  for (const file of candidates) {
    const filePath = path.join(rootDir, file);
    try {
      JSON.parse(fs.readFileSync(filePath, 'utf8'));
      parsed.push(file);
    } catch (error) {
      throw new Error(`Invalid JSON in ${file}: ${error.message}`);
    }
  }
  return { files: parsed.length };
}

function main() {
  const result = checkJson();
  console.log(`JSON config OK: ${result.files} files`);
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
  JSON_FILES,
  checkJson,
};

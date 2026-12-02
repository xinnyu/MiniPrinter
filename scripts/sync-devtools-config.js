const fs = require('fs');
const path = require('path');

const CONFIG_FILES = [
  'project.config.json',
  'project.private.config.json',
];

function readJson(filePath) {
  return JSON.parse(fs.readFileSync(filePath, 'utf8'));
}

function writeJson(filePath, value) {
  fs.writeFileSync(filePath, `${JSON.stringify(value, null, 2)}\n`);
}

function normalizeAppId(appid) {
  return String(appid || '').trim();
}

function envAppId(env = process.env) {
  return normalizeAppId(env.MINIPROGRAM_APPID || env.WECHAT_MINIPROGRAM_APPID);
}

function assertValidAppId(appid) {
  if (!appid) return;
  if (!/^wx[0-9a-f]{16}$/i.test(appid)) {
    throw new Error(`Invalid Mini Program AppID: ${appid}`);
  }
}

function currentAppId(rootDir) {
  for (const fileName of CONFIG_FILES) {
    const filePath = path.join(rootDir, fileName);
    if (!fs.existsSync(filePath)) continue;
    const config = readJson(filePath);
    if (config.appid) return config.appid;
  }
  return '';
}

function readExistingConfigs(rootDir) {
  const configs = new Map();
  for (const fileName of CONFIG_FILES) {
    const filePath = path.join(rootDir, fileName);
    if (!fs.existsSync(filePath)) continue;
    configs.set(filePath, readJson(filePath));
  }
  return configs;
}

function restoreConfigs(configs) {
  configs.forEach((config, filePath) => {
    writeJson(filePath, config);
  });
}

function syncDevtoolsConfig(options = {}) {
  const rootDir = options.rootDir || process.cwd();
  const appid = normalizeAppId(options.appid || envAppId(options.env) || '');
  const effectiveAppId = appid || currentAppId(rootDir);
  assertValidAppId(appid);

  if (options.requireReal && (!effectiveAppId || effectiveAppId === 'touristappid')) {
    throw new Error('Set MINIPROGRAM_APPID=wx... before preview/upload.');
  }

  if (!appid) {
    return {
      appid: effectiveAppId,
      updatedFiles: [],
    };
  }

  const updatedFiles = [];
  for (const fileName of CONFIG_FILES) {
    const filePath = path.join(rootDir, fileName);
    if (!fs.existsSync(filePath)) continue;

    const config = readJson(filePath);
    if (config.appid === appid) continue;

    config.appid = appid;
    writeJson(filePath, config);
    updatedFiles.push(filePath);
  }

  return {
    appid,
    updatedFiles,
  };
}

async function withTemporaryDevtoolsConfig(options, action) {
  const rootDir = options.rootDir || process.cwd();
  const originalConfigs = readExistingConfigs(rootDir);
  const result = syncDevtoolsConfig(options);
  try {
    return await action(result);
  } finally {
    restoreConfigs(originalConfigs);
  }
}

function main() {
  const result = syncDevtoolsConfig({
    requireReal: process.argv.includes('--require-real'),
  });
  if (!result.appid || result.appid === 'touristappid') {
    console.log('Using placeholder AppID touristappid. Set MINIPROGRAM_APPID=wx... before preview/upload.');
    return;
  }
  console.log(`Using Mini Program AppID ${result.appid}`);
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
  syncDevtoolsConfig,
  withTemporaryDevtoolsConfig,
};

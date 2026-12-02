const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');

const { syncDevtoolsConfig, withTemporaryDevtoolsConfig } = require('../scripts/sync-devtools-config');
const { hasDevtoolsCliError } = require('../scripts/run-devtools');

function writeJson(filePath, value) {
  fs.writeFileSync(filePath, `${JSON.stringify(value, null, 2)}\n`);
}

function readJson(filePath) {
  return JSON.parse(fs.readFileSync(filePath, 'utf8'));
}

function makeTempProject() {
  const rootDir = fs.mkdtempSync(path.join(os.tmpdir(), 'miniprinter-config-'));
  writeJson(path.join(rootDir, 'project.config.json'), {
    miniprogramRoot: 'miniprogram/',
    projectname: 'MiniPrinter',
    appid: 'touristappid',
    setting: {
      urlCheck: false,
    },
  });
  writeJson(path.join(rootDir, 'project.private.config.json'), {
    projectname: 'MiniPrinter',
    appid: 'touristappid',
    setting: {
      compileHotReLoad: true,
    },
  });
  return rootDir;
}

function testSyncWritesRealAppIdToBothDevtoolsConfigs() {
  const rootDir = makeTempProject();

  const result = syncDevtoolsConfig({ rootDir, appid: 'wx1234567890abcdef' });

  assert.deepStrictEqual(result, {
    appid: 'wx1234567890abcdef',
    updatedFiles: [
      path.join(rootDir, 'project.config.json'),
      path.join(rootDir, 'project.private.config.json'),
    ],
  });
  assert.strictEqual(readJson(path.join(rootDir, 'project.config.json')).appid, 'wx1234567890abcdef');
  assert.strictEqual(readJson(path.join(rootDir, 'project.private.config.json')).appid, 'wx1234567890abcdef');
  assert.strictEqual(readJson(path.join(rootDir, 'project.config.json')).miniprogramRoot, 'miniprogram/');
}

function testSyncKeepsExistingAppIdWhenNoOverrideIsProvided() {
  const rootDir = makeTempProject();

  const result = syncDevtoolsConfig({ rootDir });

  assert.deepStrictEqual(result, {
    appid: 'touristappid',
    updatedFiles: [],
  });
  assert.strictEqual(readJson(path.join(rootDir, 'project.config.json')).appid, 'touristappid');
  assert.strictEqual(readJson(path.join(rootDir, 'project.private.config.json')).appid, 'touristappid');
}

function testRequireRealAppIdRejectsPlaceholderBeforePreviewOrUpload() {
  const rootDir = makeTempProject();

  assert.throws(
    () => syncDevtoolsConfig({ rootDir, requireReal: true }),
    /Set MINIPROGRAM_APPID=wx\.\.\. before preview\/upload/
  );
}

async function testTemporaryDevtoolsConfigRestoresAfterSuccess() {
  const rootDir = makeTempProject();

  const result = await withTemporaryDevtoolsConfig(
    { rootDir, appid: 'wx1234567890abcdef', requireReal: true },
    async () => ({
      project: readJson(path.join(rootDir, 'project.config.json')).appid,
      privateProject: readJson(path.join(rootDir, 'project.private.config.json')).appid,
    })
  );

  assert.deepStrictEqual(result, {
    project: 'wx1234567890abcdef',
    privateProject: 'wx1234567890abcdef',
  });
  assert.strictEqual(readJson(path.join(rootDir, 'project.config.json')).appid, 'touristappid');
  assert.strictEqual(readJson(path.join(rootDir, 'project.private.config.json')).appid, 'touristappid');
}

async function testTemporaryDevtoolsConfigRestoresAfterFailure() {
  const rootDir = makeTempProject();

  await assert.rejects(
    () => withTemporaryDevtoolsConfig(
      { rootDir, appid: 'wx1234567890abcdef', requireReal: true },
      async () => {
        throw new Error('preview failed');
      }
    ),
    /preview failed/
  );
  assert.strictEqual(readJson(path.join(rootDir, 'project.config.json')).appid, 'touristappid');
  assert.strictEqual(readJson(path.join(rootDir, 'project.private.config.json')).appid, 'touristappid');
}

function testDevtoolsCliErrorOutputIsTreatedAsFailure() {
  assert.strictEqual(hasDevtoolsCliError('✔ open\n'), false);
  assert.strictEqual(hasDevtoolsCliError('{"login":true}\n✔ islogin\n'), false);
  assert.strictEqual(
    hasDevtoolsCliError("✖ Uploading\n[error] { code: 10, message: 'invalid appid' }\n"),
    true
  );
  assert.strictEqual(
    hasDevtoolsCliError('Error: AppID is invalid,invalid appid [rid: 123]\n'),
    true
  );
  assert.strictEqual(
    hasDevtoolsCliError('Error: The appID is not Miniprogram/Minigame type,invalid app type\n'),
    true
  );
}

testSyncWritesRealAppIdToBothDevtoolsConfigs();
testSyncKeepsExistingAppIdWhenNoOverrideIsProvided();
testRequireRealAppIdRejectsPlaceholderBeforePreviewOrUpload();
testDevtoolsCliErrorOutputIsTreatedAsFailure();

(async () => {
  await testTemporaryDevtoolsConfigRestoresAfterSuccess();
  await testTemporaryDevtoolsConfigRestoresAfterFailure();
  console.log('6 devtools config tests passed');
})();

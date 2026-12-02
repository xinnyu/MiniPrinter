const { spawn } = require('child_process');

const DEFAULT_DEVTOOLS_CLI = '/Applications/wechatwebdevtools.app/Contents/MacOS/cli';

function hasDevtoolsCliError(output) {
  return /(^|\n)\s*(✖|\[error\])/i.test(output) ||
    /AppID is invalid|invalid appid|invalid app type|not Miniprogram\/Minigame type/i.test(output);
}

function runDevtools(args, options = {}) {
  const cliPath = options.cliPath || process.env.WECHAT_DEVTOOLS_CLI || DEFAULT_DEVTOOLS_CLI;
  const cwd = options.cwd || process.cwd();

  return new Promise((resolve, reject) => {
    const child = spawn(cliPath, args, {
      cwd,
      env: process.env,
      stdio: ['ignore', 'pipe', 'pipe'],
    });

    let output = '';

    child.stdout.on('data', (chunk) => {
      const text = chunk.toString();
      output += text;
      process.stdout.write(text);
    });

    child.stderr.on('data', (chunk) => {
      const text = chunk.toString();
      output += text;
      process.stderr.write(text);
    });

    child.on('error', reject);

    child.on('close', (code) => {
      if (code !== 0) {
        const error = new Error(`WeChat DevTools CLI exited with code ${code}`);
        error.exitCode = code;
        error.output = output;
        reject(error);
        return;
      }
      if (hasDevtoolsCliError(output)) {
        const error = new Error('WeChat DevTools CLI reported an error in output.');
        error.exitCode = 1;
        error.output = output;
        reject(error);
        return;
      }
      resolve({ code, output });
    });
  });
}

if (require.main === module) {
  runDevtools(process.argv.slice(2)).catch((error) => {
    console.error(error.message);
    process.exit(error.exitCode || 1);
  });
}

module.exports = {
  hasDevtoolsCliError,
  runDevtools,
};

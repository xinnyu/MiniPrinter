const { spawn } = require('child_process');

function runCommand(command, args, options = {}) {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, {
      cwd: options.cwd || process.cwd(),
      env: process.env,
      stdio: 'inherit',
    });

    child.on('error', reject);
    child.on('close', (code) => {
      if (code === 0) {
        resolve();
        return;
      }
      const error = new Error(`${command} ${args.join(' ')} exited with code ${code}`);
      error.exitCode = code;
      reject(error);
    });
  });
}

async function main() {
  const localOnly = process.argv.includes('--local');
  await runCommand('npm', ['run', 'check:json']);
  await runCommand('npm', ['run', 'check:syntax']);
  await runCommand('npm', ['run', 'check:static']);
  await runCommand('npm', ['test']);
  await runCommand('npm', ['run', 'check:structure']);
  await runCommand('npm', ['run', 'check:package']);
  await runCommand('npm', ['run', 'devtools:islogin']);
  if (localOnly) return;
  await runCommand('npm', ['run', 'devtools:preview']);
  if (process.env.VERIFY_UPLOAD === '1') {
    await runCommand('npm', ['run', 'devtools:upload']);
  }
}

if (require.main === module) {
  main().catch((error) => {
    console.error(error.message);
    process.exit(error.exitCode || 1);
  });
}

module.exports = {
  runCommand,
};

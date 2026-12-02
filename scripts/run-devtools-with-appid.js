const { runDevtools } = require('./run-devtools');
const { withTemporaryDevtoolsConfig } = require('./sync-devtools-config');

async function main() {
  const args = process.argv.slice(2);
  await withTemporaryDevtoolsConfig({ requireReal: true }, async (result) => {
    console.log(`Using Mini Program AppID ${result.appid}`);
    await runDevtools(args);
  });
}

if (require.main === module) {
  main().catch((error) => {
    console.error(error.message);
    process.exit(error.exitCode || 1);
  });
}

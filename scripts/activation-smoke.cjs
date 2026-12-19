// Run in Electron so AppKit can process foreground application changes.
const { app } = require('electron');
const path = require('node:path');
const assert = require('node:assert/strict');
const root = path.join(process.env.ASTRA_ASAR || path.join(__dirname, '..'), 'src');
const { plan } = require(path.join(root, 'shared/commands'));
const { execute } = require(path.join(root, 'main/tools/builtins/desktop'));
const { createApplications } = require(path.join(root, 'main/tools/builtins/applications'));
const binding = require(path.join(root, 'main/access.node').replace('/app.asar/', '/app.asar.unpacked/'));

app
  .whenReady()
  .then(async () => {
    const applications = createApplications(binding);
    const failures = [];
    for (const command of ['Open Finder', 'Open Chrome', 'Open Aside', 'Switch to Finder']) {
      const args = plan(command, binding.frontBundle());
      assert.equal(args.action, 'activateApp');
      try {
        const result = await execute(args, { applications }, AbortSignal.timeout(13000));
        assert.ok(result.verified && applications.isFront(args.app));
        console.log('PASS', command);
      } catch (error) {
        failures.push(command);
        console.error('FAIL', command, error.message);
      }
    }
    assert.deepEqual(failures, []);
  })
  .then(() => app.exit(0))
  .catch((error) => {
    console.error(error);
    app.exit(1);
  });

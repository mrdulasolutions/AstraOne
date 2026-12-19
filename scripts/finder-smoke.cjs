'use strict';

const { execFile } = require('node:child_process');
const { promisify } = require('node:util');
const { mkdtemp, writeFile, rm, realpath } = require('node:fs/promises');
const path = require('node:path');
const assert = require('node:assert/strict');
const { plan } = require('../src/shared/commands');
const { finder } = require('../src/main/tools/builtins/finder');
const run = promisify(execFile);

async function verify() {
  if (process.platform !== 'darwin') throw Error('This check needs Finder on macOS.');
  const dir = await mkdtemp(path.join(await realpath(require('node:os').tmpdir()), 'AstraFinder-'));
  const item = path.join(dir, 'Astra’s notes (1).txt');
  const signal = AbortSignal.timeout(32000);
  try {
    await writeFile(item, 'Temporary Finder test');
    for (const [action, prompt, target] of [
      ['openFolder', 'Open ' + dir + ' in Finder', dir],
      ['revealItem', 'Show ' + item + ' in Finder', item],
    ]) {
      const command = plan(prompt);
      assert.deepEqual(command, { action, path: target });
      assert.equal((await finder(command, signal, run)).verified, true);
      console.log('Finder verified', action);
    }
  } finally {
    try {
      await run(
        '/usr/bin/osascript',
        [
          '-e',
          `on run argv
        set scratch to (POSIX file (item 1 of argv)) as alias
        tell application "Finder"
          repeat with w in (get every Finder window whose name is (item 2 of argv))
            if (target of w as alias) is scratch then close w
          end repeat
        end tell
      end run`,
          dir,
          path.basename(dir),
        ],
        { timeout: 5000 },
      );
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  }
}
verify().catch((error) => {
  console.error(error.message);
  process.exitCode = 1;
});

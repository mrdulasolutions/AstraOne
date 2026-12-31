'use strict';
// Opt-in real Mac check. Only the new, unmodified document owned by this call may be closed.
const assert = require('node:assert/strict');
const { promisify } = require('node:util');
const run = promisify(require('node:child_process').execFile);
const commands = require('../src/shared/commands');
const native = require('../src/main/access.node');
const { createApplications } = require('../src/main/tools/builtins/applications');
async function test() {
  commands.setInstalledApps(native.installedApps());
  const { id } = commands.resolve('Pages');
  assert.ok(['com.apple.iWork.Pages', 'com.apple.Pages'].includes(id));
  let created;
  const apps = createApplications(native, async (exe, args, opts) => {
    assert.equal(exe, '/usr/bin/osascript');
    const script = args[1].replace('return "verified"', 'return "verified|" & (createdID as text)');
    assert.notEqual(script, args[1]);
    const result = await run(exe, ['-e', script], opts);
    const parts = result.stdout.trim().split('|');
    if (parts[0] === 'verified' && parts[1]) created = parts[1];
    return { stdout: parts[0] };
  });
  try {
    const plan = commands.plan('Click on blank template in Pages and then click create', id);
    assert.equal(plan.action, 'newDocument');
    const result = await apps.newDocument(AbortSignal.timeout(35000));
    assert.ok(result.verified && created);
    console.log('PASS Pages Blank → Create verified by document and template identity.');
  } finally {
    if (created) {
      const code = `on run argv
      tell application id "${id}"
        repeat with d in documents
          if (id of d as text) is item 1 of argv then
            if modified of d or (count characters of body text of d) > 1 then error "Scratch document changed, left open."
            close d saving no
            return "closed"
          end if
        end repeat
      end tell
      end run`;
      assert.equal(
        (await run('/usr/bin/osascript', ['-e', code, created], { timeout: 6000 })).stdout.trim(),
        'closed',
      );
      console.log('Closed the unmodified test document.');
    }
  }
}
test().catch((err) => {
  console.error(err.stderr ? 'Could not verify unmodified scratch document cleanup.' : err.message);
  process.exitCode = 1;
});

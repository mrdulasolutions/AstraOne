// Isolated run of the settings practice benchmark. No AstraOne startup or user profile.
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const assert = require('node:assert/strict');

// Electron can rewrite preferences after quit. Remove only the folder this
// parent created, and only once the hidden process has fully exited.
if (!process.versions.electron) {
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'astra-practice-'));
  try {
    require('node:child_process').execFileSync(require('electron'), [__filename], {
      env: { ...process.env, ASTRA_PRACTICE_PROFILE: profile },
      stdio: 'inherit',
      timeout: 30000,
    });
  } finally {
    fs.rmSync(profile, { recursive: true, force: true });
  }
  return;
}
const { app, BrowserWindow } = require('electron');
app.setPath('userData', process.env.ASTRA_PRACTICE_PROFILE);
if (process.platform === 'darwin') app.setActivationPolicy('prohibited');
app.commandLine.appendSwitch('disable-background-networking');
app.on('window-all-closed', () => {});
let exposed = false,
  requests = 0;
app.on('browser-window-created', (_event, win) => {
  for (const event of ['show', 'focus'])
    win.once(event, () => {
      exposed = true;
    });
});
global.fetch = async () => {
  requests++;
  throw Error('Unexpected provider request');
};
app
  .whenReady()
  .then(async () => {
    const { runPractice } = require(
      path.join(process.env.ASTRA_ASAR || path.resolve(__dirname, '..'), 'src/main/practice.js'),
    );
    const report = await runPractice();
    console.log(
      JSON.stringify({
        passed: report.passed,
        total: report.total,
        milliseconds: report.elapsedMs,
        ...report.summary,
        timings: report.timings,
      }),
    );
    for (const row of report.rows.filter((row) => !row.passed)) console.log(JSON.stringify(row));
    assert.equal(report.calls, 0);
    assert.equal(report.passed, report.total);
    assert.equal(report.total, 30);
    assert.equal(report.summary.trials, 60);
    assert.equal(report.summary.verified, report.summary.trials);
    assert.equal(report.summary.requests, 74);
    assert.equal(BrowserWindow.getAllWindows().length, 0);
    const abort = new AbortController();
    const pending = runPractice({ signal: abort.signal });
    abort.abort();
    await assert.rejects(pending, { name: 'AbortError' });
    assert.equal(BrowserWindow.getAllWindows().length, 0);
    assert.equal(exposed, false);
    assert.equal(requests, 0);
    app.exit(0);
  })
  .catch((error) => {
    console.error(error);
    app.exit(1);
  });

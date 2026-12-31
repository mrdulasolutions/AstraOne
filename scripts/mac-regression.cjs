'use strict';
// Explicit opt-in only. Never launch these UI checks in CI or on app startup.
const { execFileSync } = require('node:child_process');
const path = require('node:path');
const jxa = (body) =>
  execFileSync('/usr/bin/osascript', ['-l', 'JavaScript', '-e', "ObjC.import('AppKit'); " + body], {
    encoding: 'utf8',
    timeout: 5000,
  }).trim();
if (process.platform !== 'darwin') throw Error('Requires an interactive Mac.');
const original = Number(jxa('$.NSWorkspace.sharedWorkspace.frontmostApplication.processIdentifier'));
if (!Number.isSafeInteger(original) || original <= 0) throw Error('Cannot restore focus.');
try {
  for (const [name, ...args] of [
    ['finder-smoke.cjs'],
    ['pages-document-smoke.cjs'],
    ['display-regression.cjs'],
    ['browser-actions-smoke.cjs', 'Aside', '--primary'],
    ['browser-actions-smoke.cjs', 'Aside', '--primary', '--single'],
    ['browser-actions-smoke.cjs', 'Aside', '--secondary'],
    ['browser-actions-smoke.cjs', 'Aside', '--secondary', '--single'],
  ]) {
    console.log('Checking', name, ...args);
    execFileSync(process.execPath, [path.join(__dirname, name), ...args], { stdio: 'inherit' });
  }
} finally {
  const restored = jxa(
    'const a=$.NSRunningApplication.runningApplicationWithProcessIdentifier(' +
      original +
      ');' +
      'if(a && !a.terminated) a.activateWithOptions(2);delay(0.35);$.NSWorkspace.sharedWorkspace.frontmostApplication.processIdentifier',
  );
  if (Number(restored) !== original) throw Error('Could not confirm return to the original app.');
  console.log('PASS Restored original foreground app');
}

'use strict';

const { signAsync } = require('@electron/osx-sign');
const { resolve } = require('node:path');
const { execFileSync } = require('node:child_process');
const [bundle, identity] = process.argv.slice(2);
if (!bundle || !identity) throw Error('Expected bundle and signing identity.');
const app = resolve(bundle);
const entitlements = resolve(__dirname, '../build/entitlements.mac.plist');

// The installed osx-sign CLI ignores --entitlements. Use its per-file API
// for the parent and keep Electron's specific helper defaults.
async function sign() {
  await signAsync({
    app,
    identity,
    type: 'distribution',
    preAutoEntitlements: false,
    gatekeeperAssess: false,
    strictVerify: true,
    // This signer normalizes a single matcher to an array internally.
    ignore: /\.(pak|asar|bin|dat|icns|nib)$/,
    optionsForFile: (file) => (resolve(file) === app ? { entitlements, hardenedRuntime: true } : {}),
  });
  execFileSync('/usr/bin/codesign', ['--verify', '--deep', '--strict', app]);
  const signed = execFileSync('/usr/bin/codesign', ['-d', '--entitlements', ':-', app], {
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  const grants = JSON.parse(
    execFileSync('/usr/bin/plutil', ['-convert', 'json', '-o', '-', '-'], { input: signed }),
  );
  for (const name of ['com.apple.security.automation.apple-events', 'com.apple.security.device.audio-input']) {
    if (grants[name] !== true) throw Error('Signed application missing ' + name);
  }
  console.log('Verified signed AstraOne with Automation and microphone entitlements.');
}
sign().catch((err) => {
  console.error(err.message);
  process.exitCode = 1;
});

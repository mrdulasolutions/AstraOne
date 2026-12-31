'use strict';
const { join, resolve, dirname } = require('node:path');
const { execFileSync } = require('node:child_process');
const fs = require('node:fs');

function compile() {
  if (process.platform !== 'darwin') return;
  const root = join(__dirname, '..');
  const headers = [
    resolve(dirname(process.execPath), '../include/node'),
    process.env.NODE_HEADERS,
    '/opt/homebrew/include/node',
    '/usr/local/include/node',
  ].find((p) => p && fs.existsSync(join(p, 'node_api.h')));
  if (!headers)
    throw Error('Set NODE_HEADERS to the directory containing node_api.h from your Node installation.');
  const target = join(root, 'src/main/access.node');
  const temp = target + '.' + process.pid;
  try {
    execFileSync(
      'xcrun',
      [
        'clang++',
        '-std=c++17',
        '-bundle',
        '-undefined',
        'dynamic_lookup',
        '-fobjc-arc',
        '-O2',
        '-arch',
        'arm64',
        '-arch',
        'x86_64',
        '-mmacosx-version-min=13.0',
        '-I' + headers,
        '-framework',
        'AppKit',
        '-framework',
        'ApplicationServices',
        '-framework',
        'Vision',
        '-framework',
        'CoreML',
        '-framework',
        'AVFAudio',
        '-framework',
        'ScreenCaptureKit',
        '-framework',
        'CoreImage',
        '-framework',
        'CoreMedia',
        '-framework',
        'CoreVideo',

        join(root, 'native/access.mm'),
        '-o',
        temp,
      ],
      { stdio: 'inherit' },
    );
    fs.renameSync(temp, target);
  } finally {
    fs.rmSync(temp, { force: true });
  }
}
if (require.main === module) compile();
module.exports = async (ctx) => {
  if (ctx.electronPlatformName === 'darwin') compile();
};

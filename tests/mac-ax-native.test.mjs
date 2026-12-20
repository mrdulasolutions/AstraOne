import test from 'node:test';
import { execFileSync } from 'node:child_process';
import { dirname, join, resolve } from 'node:path';
import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';

test(
  'native AX matching, scope, revalidation, observer cleanup and delayed verification',
  {
    skip: process.platform !== 'darwin',
  },
  (t) => {
    const headers = [
      process.env.NODE_HEADERS,
      resolve(dirname(process.execPath), '../include/node'),
      '/opt/homebrew/include/node',
      '/usr/local/include/node',
    ].find((p) => p && existsSync(join(p, 'node_api.h')));
    if (!headers) return t.skip('Node headers unavailable');
    const dir = mkdtempSync(join(tmpdir(), 'astra-ax-'));
    try {
      const exe = join(dir, 'fixture');
      execFileSync('xcrun', [
        'clang++',
        '-std=c++17',
        '-fobjc-arc',
        '-O1',
        '-I' + headers,
        '-framework',
        'AppKit',
        '-framework',
        'ApplicationServices',
        fileURLToPath(new URL('./mac-ax-fixture.mm', import.meta.url)),
        '-o',
        exe,
      ]);
      execFileSync(exe, [], { timeout: 5000, cwd: dir });
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  },
);

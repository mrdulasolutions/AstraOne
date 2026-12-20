import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { checkBundle } from '../scripts/check-mac-architecture.cjs';

test('Static Mac audit catches a wrong-CPU helper anywhere in a universal bundle', {
  skip: process.platform !== 'darwin',
}, (t) => {
  const root = mkdtempSync(join(tmpdir(), 'astra-cpu-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const bin = join(root, 'Contents/MacOS');
  const helpers = join(root, 'Contents/Frameworks/Example.framework/Versions/A/Helpers');
  mkdirSync(bin, { recursive: true });
  mkdirSync(helpers, { recursive: true });
  symlinkSync('A', join(helpers, '../../Current'));
  writeFileSync(join(bin, 'data'), 'plain data');
  assert.throws(() => checkBundle(root, 'arm64'), /Missing/);
  const compile = (name, ...arches) => execFileSync('xcrun', [
    'clang', '-x', 'c', '-c', '-', ...arches.flatMap((cpu) => ['-arch', cpu]), '-o', name,
  ], { input: 'int example(void) {return 1;}' });
  compile(join(bin, 'AstraOne'), 'arm64', 'x86_64');
  const helper = join(helpers, 'Background Service');
  compile(helper, 'x86_64');
  assert.equal(checkBundle(root, 'x64'), 2);
  assert.throws(() => checkBundle(root, 'arm64'), /Background Service lacks arm64/);
  compile(helper, 'arm64');
  assert.equal(checkBundle(root, 'arm64'), 2);
  assert.throws(() => checkBundle(root, 'x64'), /Background Service lacks x86_64/);
  assert.throws(() => checkBundle(root, 'unknown'), /Expected/);
});

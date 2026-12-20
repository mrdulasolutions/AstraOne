'use strict';

// Inspect the bundle statically. Running the other CPU's executable here can
// register the test copy with macOS and trigger a Rosetta compatibility alert.
const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');

const magic = new Set([
  'feedface', 'cefaedfe', 'feedfacf', 'cffaedfe', // Mach-O
  'cafebabe', 'bebafeca', 'cafebabf', 'bfbafeca', // universal
]);

function checkBundle(bundle, arch) {
  const cpu = arch === 'arm64' ? 'arm64' : arch === 'x64' ? 'x86_64' : null;
  if (!cpu) throw Error('Expected arm64 or x64');
  const root = path.resolve(bundle);
  const main = path.join(root, 'Contents/MacOS/AstraOne');
  const header = Buffer.alloc(4);
  let count = 0;
  let foundMain = false;
  function visit(dir) {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const file = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        visit(file);
        continue;
      }
      if (!entry.isFile()) continue; // Framework symlinks point back into the tree.
      const fd = fs.openSync(file, 'r');
      try {
        if (fs.readSync(fd, header, 0, 4, 0) !== 4 || !magic.has(header.toString('hex'))) continue;
      } finally {
        fs.closeSync(fd);
      }
      const slices = execFileSync('/usr/bin/lipo', ['-archs', file], { encoding: 'utf8' }).trim().split(/\s+/);
      if (!slices.includes(cpu))
        throw Error(path.relative(root, file) + ' lacks ' + cpu + ' (found ' + slices.join(', ') + ')');
      if (file === main) foundMain = true;
      count++;
    }
  }
  visit(root);
  if (!foundMain) throw Error('Missing AstraOne Mach-O executable');
  return count;
}

if (require.main === module) {
  const [bundle, arch] = process.argv.slice(2);
  console.log('Verified ' + arch + ' support in ' + checkBundle(bundle, arch) + ' Mach-O files.');
}
module.exports = { checkBundle };

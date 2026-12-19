// Offline checks for files shipped in the app and links published to GitHub.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../', import.meta.url));
const read = (file) => readFileSync(join(root, file), 'utf8');
const pkg = JSON.parse(read('package.json'));
const lock = JSON.parse(read('package-lock.json'));
assert.equal(pkg.license, 'Apache-2.0');
for (const field of ['name', 'license', 'version']) {
  assert.equal(lock.packages[''][field], pkg[field], 'Update package-lock.json for ' + field);
}
// Check the project notice separately so the Apache terms stay byte-for-byte intact.
const attribution = [pkg.productName, pkg.build.copyright, pkg.homepage];
assert.equal(pkg.build.copyright, 'Copyright © 2027 ' + pkg.author.name + '.');
assert.equal(pkg.homepage, pkg.author.url);
assert.ok(read('NOTICE').startsWith(attribution.join('\n') + '\n'), 'NOTICE must match package metadata');
const license = read('LICENSE');
const projectNotice = attribution.join('\n   ');
assert.ok(license.includes(projectNotice), 'Missing AstraOne copyright or website in LICENSE');
const template = license.replace(projectNotice, 'Copyright [yyyy] [name of copyright owner]');
assert.equal(
  createHash('sha256').update(template).digest('hex'),
  'cfc7749b96f63bd31c3c42b5c471bf756814053e847c10f3eb003417bc523d30',
  'Outside the project notice, LICENSE must match https://www.apache.org/licenses/LICENSE-2.0.txt',
);
for (const file of ['LICENSE', 'NOTICE', 'NOTICE.md']) {
  assert.ok(
    pkg.build.extraResources.some((r) => r.from === file),
    'Missing packaged resource ' + file,
  );
  assert.ok(read(file).length);
}
const { background, window: dimensions, contents } = pkg.build.dmg;
assert.equal(contents[1].type, 'link');
assert.equal(contents[1].path, '/Applications');
for (const scale of [1, 2]) {
  const file = scale === 1 ? background : background.replace(/\.png$/, '@2x.png');
  const png = readFileSync(join(root, file));
  assert.equal(png.subarray(0, 8).toString('hex'), '89504e470d0a1a0a', file + ' must be a PNG');
  assert.deepEqual(
    [png.readUInt32BE(16), png.readUInt32BE(20)],
    [dimensions.width * scale, dimensions.height * scale],
    file + ' must match the DMG window. Run npm run art:installer.',
  );
}
const wiki = 'https://github.com/mrdulasolutions/AstraOne/wiki/';
const main = 'https://github.com/mrdulasolutions/AstraOne/blob/main/';
const raw = 'https://raw.githubusercontent.com/mrdulasolutions/AstraOne/main/';
const docs = ['', 'brand', 'docs', 'docs/wiki', '.github', '.github/ISSUE_TEMPLATE'].flatMap((folder) =>
  readdirSync(join(root, folder))
    .filter((f) => f.endsWith('.md'))
    .map((f) => join(folder, f)),
);
for (const file of docs) {
  for (const [, url] of read(file).matchAll(/(?:\]\(|(?:href|src)=")([^")\s]+)/g)) {
    const href = url.split('#')[0];
    if (!href) continue;
    let target;
    if (href.startsWith(wiki)) target = join(root, 'docs/wiki', href.slice(wiki.length) + '.md');
    else if (href.startsWith(main)) target = join(root, href.slice(main.length));
    else if (href.startsWith(raw)) target = join(root, href.slice(raw.length));
    else if (!/^[a-z]+:/i.test(href)) target = resolve(root, dirname(file), href);
    if (target) assert.ok(existsSync(target), file + ' has a broken link to ' + href);
  }
}
console.log('Checked package metadata, license resources and links in ' + docs.length + ' documents.');

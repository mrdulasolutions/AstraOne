// Offline check of direct dependencies only. The lockfile contains npm's
// package license metadata. Review bundled assets and transitive notices separately.
import { readFileSync } from 'node:fs';

const read = (file) => JSON.parse(readFileSync(new URL('../' + file, import.meta.url), 'utf8'));
const pkg = read('package.json');
const { packages } = read('package-lock.json');
const names = Object.keys({ ...pkg.dependencies, ...pkg.devDependencies, ...pkg.optionalDependencies });
const blocked = /\b(?:[AL]?GPL|GNU (?:AFFERO|LESSER|GENERAL PUBLIC))\b/i;

for (const name of names) {
  const entry = packages['node_modules/' + name];
  const license = entry?.license;
  if (!license || typeof license !== 'string' || blocked.test(license)) {
    console.error('Review the direct dependency license for %s (%s)', name, license || 'missing');
    process.exitCode = 1;
  }
}
if (!process.exitCode) console.log('Checked licenses for %d direct dependencies.', names.length);

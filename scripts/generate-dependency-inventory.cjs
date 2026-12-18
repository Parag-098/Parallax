// Generate a deterministic inventory of the production dependency graph in the lockfile.
const fs = require('fs');
const path = require('path');
const lock = JSON.parse(fs.readFileSync('package-lock.json', 'utf8'));
const packages = lock.packages;
if (lock.lockfileVersion !== 3 || !packages?.['']) throw new Error('A v3 npm lockfile is required');

function resolveDependency(parent, name) {
  if (!/^(?:@[a-z0-9._-]+\/)?[a-z0-9._-]+$/i.test(name)) throw new Error('Invalid package name');
  for (let dir = parent; ; dir = path.posix.dirname(dir)) {
    const candidate = (dir === '.' || !dir ? '' : dir + '/') + 'node_modules/' + name;
    if (packages[candidate]) return candidate;
    if (!dir || dir === '.') break;
  }
  return undefined;
}
const found = new Map(), pending = [''];
while (pending.length) {
  const parent = pending.pop(), item = packages[parent];
  const required = { ...item.dependencies, ...item.optionalDependencies };
  // Installed peer dependencies are included when reachable from production packages.
  if (parent) Object.assign(required, item.peerDependencies);
  for (const name of Object.keys(required).sort()) {
    const location = resolveDependency(parent, name);
    if (!location) {
      if (item.optionalDependencies?.[name] || item.peerDependenciesMeta?.[name]?.optional) continue;
      throw new Error('Unresolved production dependency ' + name);
    }
    if (found.has(location)) continue;
    const entry = packages[location];
    if (!entry.version || !entry.license) throw new Error('Incomplete license metadata at ' + location);
    found.set(location, { name: entry.name || name, version: entry.version, license: entry.license,
      integrity: entry.integrity || null, location });
    pending.push(location);
  }
}
const inventory = { formatVersion: 1, source: 'package-lock.json', scope: 'production dependency graph',
  packages: [...found.values()].sort((a, b) => a.location.localeCompare(b.location, 'en')) };
const output = JSON.stringify(inventory, null, 2) + '\n';
const destination = 'docs/licenses/production-dependencies.json';
if (process.argv.includes('--check')) {
  if (fs.readFileSync(destination, 'utf8') !== output) throw new Error('Dependency inventory is out of date');
} else {
  fs.mkdirSync(path.dirname(destination), { recursive: true });
  fs.writeFileSync(destination, output);
}

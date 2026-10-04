/** Compare maintained source to the preserved extracted baseline, never a ZIP. */
import { readFileSync, writeFileSync, readdirSync, statSync, existsSync } from 'node:fs';
import { resolve, join } from 'node:path';
import { createHash } from 'node:crypto';
const root = resolve(import.meta.dirname, '..');
const baseline = join(root, 'evidence/tkt-studio-004a/baseline-source-hashes.json');
const hash = path => createHash('sha256').update(readFileSync(path)).digest('hex');
const old = new Map(JSON.parse(readFileSync(baseline, 'utf8')).workingFiles.map(file => [file.path, file.sha256]));
const changes = [];
for (const name of ['AGENTS.md']) {
  if (!old.has(name) && existsSync(join(root, name))) changes.push({ path: name, status: 'added', currentSha256: hash(join(root, name)) });
}
for (const [name, sha256] of old) {
  const path = join(root, name);
  if (!existsSync(path)) changes.push({ path: name, status: 'removed', baselineSha256: sha256 });
  else if (hash(path) !== sha256) changes.push({ path: name, status: 'modified', baselineSha256: sha256, currentSha256: hash(path) });
}
function visit(folder, prefix) {
  for (const name of readdirSync(folder)) {
    const full = join(folder, name), relative = prefix + '/' + name;
    if (statSync(full).isDirectory()) visit(full, relative);
    else if (!old.has(relative)) changes.push({ path: relative, status: 'added', currentSha256: hash(full) });
  }
}
for (const folder of ['js', 'docs', 'tools', 'tests', 'vendor', 'HANDOFFS']) visit(join(root, folder), folder);
const report = { authority: 'Current extracted 2.2.0 working directory, accepted 004 candidate', baselineFiles: old.size, changes, productionMutation: false, masterPromotion: false };
writeFileSync(join(root, 'evidence/tkt-studio-004a/source-changes.json'), JSON.stringify(report, null, 2));
console.log('Compared extracted baseline:', old.size, 'files; maintained changes:', changes.length);

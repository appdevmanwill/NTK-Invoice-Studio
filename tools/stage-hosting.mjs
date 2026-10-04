import { readFileSync, writeFileSync, mkdirSync, copyFileSync, readdirSync, lstatSync } from 'node:fs';
import { resolve, dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createHash } from 'node:crypto';
import { productionClient } from './production-client.mjs';

export const PUBLIC_FILES = ['index.html', 'app.js', 'styles.css', 'sw.js', 'manifest.webmanifest', 'firebase-config.js', 'icons/icon.svg', 'vendor/firebase/LICENSE', 'vendor/firebase/IDB-LICENSE', 'vendor/firebase/NOTICE.txt',
  ...['cloud', 'local-db', 'repositories', 'data-service', 'sync', 'sync-local', 'merge-policy', 'pull', 'backup', 'quota', 'money', 'ledger', 'insights', 'templates', 'exports', 'ubl', 'studio-ui'].map(n => `js/${n}.js`),
  ...['pdf', 'office', 'sheet', 'zip', 'image', 'qr'].map(n => `vendor/exports/${n}.js`), 'vendor/exports/NOTICE.txt',
  ...['app', 'auth', 'firestore'].map(n => `vendor/firebase/12.19.0/firebase-${n}.js`)];

export function stageHosting(root, { mode = 'production' } = {}) {
  if (!['production', 'development'].includes(mode)) throw new Error('Unknown staging mode.');
  const output = resolve(root, 'hosting-output');
  const walk = dir => readdirSync(dir, { withFileTypes: true }).flatMap(e => e.isDirectory() ? walk(join(dir, e.name)) : [join(dir, e.name)]);
  mkdirSync(output, { recursive: true });
  for (const existing of walk(output)) {
    const name = relative(output, existing).replaceAll('\\', '/');
    if (!PUBLIC_FILES.includes(name) || lstatSync(existing).isSymbolicLink()) throw new Error(`Unexpected Hosting file: ${name}`);
  }
  const machineConfig = readFileSync(join(root, 'firebase-config.js'), 'utf8');
  const projectId = machineConfig.match(/projectId:\s*['"]([^'"]+)['"]/)?.[1];
  if (mode === 'development' && !projectId?.startsWith('demo-')) throw new Error('Development staging requires a synthetic demo-* project.');
  if (mode === 'production' && projectId !== 'ntk-invoice-studio') throw new Error('Production staging requires the authorized ntk-invoice-studio project.');
  const inventory = [];
  for (const name of PUBLIC_FILES) {
    const source = resolve(root, name), target = resolve(output, name);
    if (!source.startsWith(resolve(root) + '\\') && !source.startsWith(resolve(root) + '/')) throw new Error('Source escaped workspace.');
    if (!target.startsWith(output + '\\') && !target.startsWith(output + '/')) throw new Error('Target escaped Hosting output.');
    if (lstatSync(source).isSymbolicLink()) throw new Error('Public symlinks are prohibited.');
    mkdirSync(dirname(target), { recursive: true });
    if (mode === 'production' && ['app.js', 'js/cloud.js'].includes(name)) {
      writeFileSync(target, productionClient(name, readFileSync(source, 'utf8')));
    } else copyFileSync(source, target);
    const bytes = readFileSync(target);
    inventory.push({ path: name, bytes: bytes.length, sha256: createHash('sha256').update(bytes).digest('hex') });
  }
  // Prove relative module dependencies resolve inside the explicit inventory.
  for (const name of PUBLIC_FILES.filter(n => n.endsWith('.js'))) {
    const source = readFileSync(join(root, name), 'utf8');
    for (const m of source.matchAll(/(?:from\s*|import\s*\()['"](\.[^'"]+)['"]/g)) {
      const dependency = relative(root, resolve(root, dirname(name), m[1])).replaceAll('\\', '/');
      if (!PUBLIC_FILES.includes(dependency)) throw new Error(`Missing public dependency: ${name} -> ${dependency}`);
    }
  }
  const config = JSON.parse(readFileSync(join(root, 'firebase.json'), 'utf8'));
  if (config.hosting.public !== 'hosting-output') throw new Error('Hosting must use the staged public directory.');
  const report = { generatedAt: new Date().toISOString(), mode, projectId, public: 'hosting-output', files: inventory,
    excluded: ['audit', 'docs', 'evidence', 'tests', 'tools', 'node_modules', '.git', '.env', '*.zip', '*.sha256', '*.md', 'firestore.rules', 'package*.json'] };
  mkdirSync(join(root, 'evidence', 'reports'), { recursive: true });
  writeFileSync(join(root, 'evidence', 'reports', 'hosting-inventory.json'), JSON.stringify(report, null, 2) + '\n');
  return report;
}
if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
  const report = stageHosting(root, {mode: process.argv.includes('--development') ? 'development' : 'production'});
  console.log(`Staged ${report.files.length} explicitly allowed Hosting files (${report.mode}).`);
}

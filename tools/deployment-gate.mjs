#!/usr/bin/env node
/** Personal Edition local deployment gate: no cloud calls or source mutations.
 * Live Spark/billing/account readback is mandatory separately before deployment.
 */
import { readFileSync, existsSync, mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { join, dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';
import { spawnSync } from 'node:child_process';
const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const require = createRequire(import.meta.url);
const parser = require(require.resolve('espree', { paths: [dirname(require.resolve('eslint/package.json'))] }));
export function readPublicConfig(source) {
  const tree = parser.parse(source, { ecmaVersion: 'latest', sourceType: 'module' });
  if (tree.body.length !== 1) throw new Error('Config must contain only the public firebaseConfig export.');
  const statement = tree.body[0], declaration = statement.declaration;
  const field = declaration?.declarations?.[0];
  if (statement.type !== 'ExportNamedDeclaration' || declaration?.kind !== 'const'
    || declaration.declarations.length !== 1 || field.id.name !== 'firebaseConfig'
    || field.init.type !== 'ObjectExpression') throw new Error('Invalid public config export.');
  const config = {};
  for (const property of field.init.properties) {
    const key = property.key?.name || property.key?.value;
    if (property.type !== 'Property' || property.computed || property.method || property.kind !== 'init'
      || !['apiKey', 'authDomain', 'projectId', 'appId'].includes(key)
      || Object.hasOwn(config, key) || property.value.type !== 'Literal'
      || typeof property.value.value !== 'string') throw new Error('Unexpected, duplicate or non-public config field.');
    config[key] = property.value.value;
  }
  for (const key of ['apiKey', 'authDomain', 'projectId', 'appId']) {
    if (!config[key] || /YOUR_|PRIVATE KEY|service_account/.test(config[key])) throw new Error(`Missing or placeholder public config field: ${key}`);
  }
  return config;
}
export function validateDeployment(directory, project) {
  const problems = [];
  if (!project) problems.push('An explicit --project is REQUIRED.');
  if (project === 'ntk-api-tester') problems.push('Prohibited Firebase project: ntk-api-tester.');
  if (project !== 'ntk-invoice-studio') problems.push('Only ntk-invoice-studio is authorized.');
  try {
    const file = join(directory, 'firebase-config.js');
    if (!existsSync(file)) throw new Error('firebase-config.js is MISSING.');
    const config = readPublicConfig(readFileSync(file, 'utf8'));
    if (config.projectId !== project) problems.push('--project does not match firebase-config.js projectId.');
    if (config.authDomain !== 'ntk-invoice-studio.firebaseapp.com') problems.push('Wrong Authentication domain.');
    if (config.appId !== '1:465152951486:web:d210d3aaca1b4e69ba0aef') problems.push('Wrong registered Web App ID.');
  } catch (error) { problems.push(error.message); }
  try {
    const policy = JSON.parse(readFileSync(join(directory, 'deployment-policy.json'), 'utf8'));
    if (policy.intendedProjectId !== project || policy.requiredPlan !== 'Spark') problems.push('Project policy must pin the intended project and Spark.');
    const rules = readFileSync(join(directory, 'firestore.rules'), 'utf8');
    if (!rules.includes("workspaceId == 'ntk-invoice-studio'") || !rules.includes('isBootstrapMemberCreate')
      || !rules.includes('!exists(markerPath(workspaceId))') || !rules.includes('validGovernedTransition')
      || !rules.includes('match /profiles/{uid}')) problems.push('Required canonical bootstrap, governance or profile protections missing.');
    if (/bootstrapEmailAllowed|ownerEmails|SET-REAL-OWNER/.test(rules)) problems.push('Obsolete owner allowlist in Personal Edition rules.');
    const firebase = JSON.parse(readFileSync(join(directory, 'firebase.json'), 'utf8'));
    for (const key of Object.keys(firebase)) if (!['hosting', 'firestore', 'emulators'].includes(key)) problems.push(`Prohibited backend configuration: ${key}`);
    if (firebase.firestore?.rules !== 'firestore.rules' || firebase.hosting?.public !== 'hosting-output') problems.push('Rules or Hosting wiring invalid.');
    const csp = firebase.hosting?.headers?.flatMap(entry => entry.headers).find(header => header.key === 'Content-Security-Policy')?.value;
    if (!csp) problems.push('CSP header missing.');
    else if (/\*|localhost|127\.0\.0\.1|(?:http|ws):\/\/|recaptcha|firebaseappcheck/.test(csp)) problems.push('Production CSP contains prohibited endpoints.');
    for (const file of ['app.js', 'js/cloud.js', 'sw.js']) {
      const source = readFileSync(join(directory, file), 'utf8');
      if (/initializeAppCheck|ReCaptcha\w+Provider|appCheckSiteKey|firebase-app-check\.js|getFunctions\s*\(|getStorage\s*\(|firebase-functions|@google-cloud\//.test(source)) problems.push(`${file}: prohibited service dependency.`);
    }
  } catch (error) { problems.push(error.message); }
  return problems;
}
function main() {
  const args = process.argv.slice(2), index = args.indexOf('--project');
  const project = index >= 0 ? args[index + 1] : null;
  const problems = validateDeployment(root, project);
  if (args.some(arg => ['--owner', '--set-owner'].includes(arg))) problems.push('Owner mutation is unavailable: Personal Edition uses atomic first-Google bootstrap.');
  if (args.length !== 2 || index !== 0) problems.push('Usage: node tools/deployment-gate.mjs --project ntk-invoice-studio');
  if (problems.length) { console.error('Deployment REFUSED:\n' + problems.join('\n')); process.exit(1); }
  const evidence = join(root, 'evidence'); mkdirSync(evidence, { recursive: true });
  const scratch = mkdtempSync(join(evidence, 'personal-compile-'));
  const rulesPath = join(root, 'firestore.rules'), config = join(scratch, 'firebase.json');
  writeFileSync(config, JSON.stringify({ firestore: { rules: rulesPath }, emulators: {
    firestore: { host: '127.0.0.1', port: 8188 }, ui: { enabled: false }, hub: { port: 4488 }, logging: { port: 4588 }
  } }));
  const result = spawnSync(process.execPath, [require.resolve('firebase-tools/lib/bin/firebase.js'), 'emulators:exec',
    '--only', 'firestore', '--project', 'demo-owner-rules', '--config', config,
    `"${process.execPath}" "${join(root, 'tools', 'compile-owner-rules.mjs')}" "${rulesPath}"`],
    { cwd: root, encoding: 'utf8', timeout: 120000 });
  writeFileSync(join(scratch, 'compile.log'), (result.stdout || '') + (result.stderr || ''));
  if (result.status !== 0) { console.error('Deployment REFUSED: exact Personal Edition rules failed emulator compilation/authorization.'); process.exit(1); }
  console.log(`Deployment gate PASSED: ${project}; Spark policy, exact Web App and compiled first-Google bootstrap rules.`);
  console.log('Live account, billing and service readback must still pass immediately before deployment.');
}
if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main();

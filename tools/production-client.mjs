/**
 * Production-only AST edits. Development source and upstream SDK bytes stay
 * intact. Every expected boundary must be found exactly once (or twice for
 * the two emulator branches), otherwise staging fails closed on source drift.
 * The parser is resolved from ESLint's installed dependency tree.
 */
import { createRequire } from 'node:module';
import { dirname } from 'node:path';
const require = createRequire(import.meta.url);
const parser = require(require.resolve('espree', { paths: [dirname(require.resolve('eslint/package.json'))] }));
const parse = source => parser.parse(source, { ecmaVersion: 'latest', sourceType: 'module', range: true });
function nodes(tree) {
  const result = [];
  const visit = node => {
    if (!node || typeof node !== 'object') return;
    if (node.type) result.push(node);
    for (const [key, value] of Object.entries(node)) {
      if (key === 'range') continue;
      if (Array.isArray(value)) value.forEach(visit);
      else if (value && typeof value === 'object') visit(value);
    }
  };
  visit(tree); return result;
}
export function productionClient(name, source) {
  if (!['app.js', 'js/cloud.js'].includes(name)) return source;
  const tree = parse(source), all = nodes(tree), edits = [];
  const text = node => source.slice(...node.range);
  const select = (label, predicate, count = 1) => {
    const found = all.filter(predicate);
    if (found.length !== count) throw new Error(`Production boundary drift: ${name}: ${label} (${found.length}/${count})`);
    return found;
  };
  const edit = (node, replacement = '') => edits.push({ start: node.range[0], end: node.range[1], replacement });
  const declaration = node => tree.body.find(parent => parent.declaration === node) || node;
  const func = label => select(label, node => node.type === 'FunctionDeclaration' && node.id?.name === label)[0];
  if (name === 'js/cloud.js') {
    edit(declaration(func('emulatorFlagEnabled')), 'export function emulatorFlagEnabled() { return false; }');
    edit(declaration(func('emulatorUidFor')));
    edit(func('fabricateGoogleAssertion'));
    edit(declaration(func('signInEmulatorUser')), 'export async function signInEmulatorUser() { throw new Error("Test sign-in is unavailable in production."); }');
    for (const node of select('emulator branches', node => node.type === 'IfStatement' && text(node.test) === 'cloud.emulator', 2)) edit(node);
    edit(select('emulator assignment', node => node.type === 'AssignmentExpression' && text(node.left) === 'cloud.emulator')[0], 'cloud.emulator = false');
  } else {
    const imports = select('cloud imports', node => node.type === 'ImportDeclaration' && node.source.value === './js/cloud.js')[0];
    const kept = imports.specifiers.filter(spec => !['signInEmulatorUser', 'emulatorFlagEnabled'].includes(spec.local.name));
    if (imports.specifiers.length - kept.length !== 2) throw new Error('Production hook import boundary drift');
    edit(imports, `import { ${kept.map(text).join(', ')} } from './js/cloud.js';`);
    edit(select('QA hook declaration', node => node.type === 'VariableDeclaration' && node.declarations.some(d => d.id.name === '__emulatorHook'))[0]);
    edit(select('QA hook', node => node.type === 'IfStatement' && node.test.name === '__emulatorHook')[0]);
    const sw = select('service worker eligibility', node => node.type === 'VariableDeclarator' && node.id.name === 'swPath')[0];
    edit(sw.init, "location.protocol === 'https:' ? '/sw.js' : null");
  }
  edits.sort((a, b) => b.start - a.start);
  let boundary = source.length;
  for (const { start, end, replacement } of edits) {
    if (end > boundary) throw new Error('Overlapping production edits');
    source = source.slice(0, start) + replacement + source.slice(end);
    boundary = start;
  }
  // Development-only comments also must not suggest available production hooks.
  source = source.replace(/\/\*[\s\S]*?\*\//g, comment => /emulator|debug.token|Automated.QA/i.test(comment) ? '' : comment)
    .replace(/^\s*\/\/.*(?:emulator|Automated.QA|ntk-use-emulators|production builds).*\r?\n/gmi, '');
  parse(source);
  if (/localhost|127\.0\.0\.1|\[::1\]|ntk-use-emulators|ntk-emulator-|__ntkStudio|connectAuthEmulator|connectFirestoreEmulator|fabricateGoogleAssertion|CustomProvider|emulator-signature/.test(source)) {
    throw new Error(`Development execution path remains in ${name}`);
  }
  return source;
}

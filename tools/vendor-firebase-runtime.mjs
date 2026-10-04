/** Pin the three official browser modules and rewrite only sibling imports.
 * Downloads are build-time only; production stays completely same-origin. */
import { mkdirSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { createHash } from 'node:crypto';
const version = '12.19.0', root = resolve(import.meta.dirname, '..');
const destination = resolve(root, 'vendor/firebase', version);
const evidence = resolve(root, 'evidence/tkt-studio-004a/sdk-upstream');
mkdirSync(destination, { recursive: true }); mkdirSync(evidence, { recursive: true });
const records = [];
const sha = bytes => createHash('sha256').update(bytes).digest('hex');
for (const name of ['app', 'auth', 'firestore']) {
  const file = `firebase-${name}.js`, url = `https://www.gstatic.com/firebasejs/${version}/${file}`;
  const response = await fetch(url);
  if (!response.ok) throw new Error(`Official SDK fetch failed: ${response.status} ${url}`);
  const upstream = await response.text();
  const local = upstream.replaceAll(`https://www.gstatic.com/firebasejs/${version}/firebase-app.js`, './firebase-app.js').replace(/^\/\/# sourceMappingURL=.*$/gm, '');
  if (/from\s*['"]https?:|import\s*\(\s*['"]https?:/.test(local)) throw new Error('Unexpected remote SDK module dependency.');
  writeFileSync(resolve(evidence, file), upstream); writeFileSync(resolve(destination, file), local);
  records.push({ file, url, upstreamSha256: sha(upstream), vendoredSha256: sha(local), transformations: ['same-origin firebase-app sibling import', 'omit development source-map URL'] });
}
writeFileSync(resolve(root, 'evidence/tkt-studio-004a/sdk-provenance.json'), JSON.stringify({ version, records }, null, 2) + '\n');
console.log(`Vendored ${records.length} official Firebase ${version} modules.`);

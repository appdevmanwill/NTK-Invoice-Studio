import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { createRequire } from 'node:module';
import { PUBLIC_FILES } from '../../tools/stage-hosting.mjs';
const root = new URL('../../', import.meta.url);
const read = name => readFileSync(new URL(name, root), 'utf8');
test('004A Firebase: declared, locked and browser SDK versions agree; CLI exact pin retained', () => {
  const pkg = JSON.parse(read('package.json')), lock = JSON.parse(read('package-lock.json'));
  assert.equal(pkg.devDependencies.firebase, '12.19.0'); assert.equal(lock.packages['node_modules/firebase'].version, '12.19.0');
  assert.equal(pkg.devDependencies['firebase-tools'], '15.32.1'); assert.equal(lock.packages['node_modules/firebase-tools'].version, '15.32.1');
  assert.match(read('js/cloud.js'), /FIREBASE_JS_VERSION = '12.19.0'/);
});
test('004A Firebase: upstream byte provenance and same-origin transformation are reproducible', () => {
  const report = JSON.parse(read('evidence/tkt-studio-004a/sdk-provenance.json'));
  assert.equal(report.records.length, 3);
  const hash = data => createHash('sha256').update(data).digest('hex');
  for (const r of report.records) {
    const upstream = read('evidence/tkt-studio-004a/sdk-upstream/' + r.file), local = read('vendor/firebase/12.19.0/' + r.file);
    assert.equal(hash(upstream), r.upstreamSha256); assert.equal(hash(local), r.vendoredSha256);
    assert.equal(local, upstream.replaceAll('https://www.gstatic.com/firebasejs/12.19.0/firebase-app.js', './firebase-app.js').replace(/^\/\/# sourceMappingURL=.*$/gm, ''));
    assert.doesNotMatch(local, /from\s*['"]https?:|import\s*\(\s*['"]https?:/);
  }
});
test('004A Firebase: old SDK absent and all three new runtimes cached/staged with notices', () => {
  assert.equal(existsSync(new URL('vendor/firebase/12.4.0', root)), false);
  for (const name of ['app', 'auth', 'firestore']) {
    const path = `vendor/firebase/12.19.0/firebase-${name}.js`;
    assert.ok(PUBLIC_FILES.includes(path)); assert.ok(read('sw.js').includes(path));
  }
  assert.match(read('vendor/firebase/NOTICE.txt'), /12\.19\.0/);
  assert.equal(PUBLIC_FILES.filter(n => /vendor\/firebase\/.*\.js$/.test(n)).length, 3);
});
test('004A dependency hardening: get-uri retains the basic-ftp Client interface with patched parser', () => {
  const require = createRequire(import.meta.url);
  const { Client } = require('basic-ftp'); const client = new Client();
  for (const name of ['access', 'list', 'downloadTo', 'close']) assert.equal(typeof client[name], 'function');
  client.close(); assert.equal(typeof require('get-uri').getUri, 'function');
  assert.equal(JSON.parse(read('package-lock.json')).packages['node_modules/basic-ftp'].version, '6.2.2');
});

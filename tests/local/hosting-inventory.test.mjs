import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,mkdirSync,writeFileSync,readFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {PUBLIC_FILES,stageHosting} from '../../tools/stage-hosting.mjs';
test('Hosting: exact inventory contains the entire SW graph and no review or backend assets',()=>{
  assert.equal(new Set(PUBLIC_FILES).size,PUBLIC_FILES.length);
  for(const name of PUBLIC_FILES)assert.doesNotMatch(name,/(?:^|\/)(?:audit|evidence|tests|docs|tools)|\.(?:zip|sha256|md|rules)$|package/);
  const sw=readFileSync(new URL('../../sw.js',import.meta.url),'utf8');
  const modules=[...sw.matchAll(/['"](?:\.\/|\/)?(js\/[^'"]+|vendor\/[^'"]+)['"]/g)].map(m=>m[1]);
  assert.equal(modules.length,26,'SW graph includes sixteen app modules, three Firebase runtimes and six export bundles');
  for(const name of modules)assert.ok(PUBLIC_FILES.includes(name),name);
  assert.equal(JSON.parse(readFileSync(new URL('../../firebase.json',import.meta.url))).hosting.public,'hosting-output');
});
test('Hosting: a prohibited preexisting asset fails staging before any publish operation',()=>{
  const root=mkdtempSync(join(tmpdir(),'ntk-hosting-'));mkdirSync(join(root,'hosting-output'));writeFileSync(join(root,'hosting-output','firestore.rules'),'private');
  assert.throws(()=>stageHosting(root),/Unexpected Hosting file/);
});

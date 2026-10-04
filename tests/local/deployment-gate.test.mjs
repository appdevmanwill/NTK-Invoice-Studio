/** The legacy owner-mutation cases are superseded by first-Google bootstrap.
 * These cases retain the project, no-partial-mutation, config and Spark boundaries.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, copyFileSync, readFileSync, writeFileSync, rmSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { tmpdir } from 'node:os';
import { spawnSync } from 'node:child_process';
import { validateDeployment, readPublicConfig } from '../../tools/deployment-gate.mjs';
import { validateProfilePatch } from '../../js/cloud.js';
const root = new URL('../../', import.meta.url);
function fixture(check) {
  const dir = mkdtempSync(join(tmpdir(), 'ntk-personal-gate-'));
  try {
    for (const name of ['app.js','js/cloud.js','sw.js','firestore.rules','firebase.json','deployment-policy.json']) {
      mkdirSync(dirname(join(dir,name)),{recursive:true}); copyFileSync(new URL(name,root),join(dir,name));
    }
    writeFileSync(join(dir,'firebase-config.js'), `export const firebaseConfig={apiKey:'synthetic-public',authDomain:'ntk-invoice-studio.firebaseapp.com',projectId:'ntk-invoice-studio',appId:'1:465152951486:web:d210d3aaca1b4e69ba0aef'};`);
    return check(dir);
  } finally { rmSync(dir,{recursive:true,force:true}); }
}
test('Personal gate: valid pinned public config and Spark policy pass without changing Rules',()=>fixture(dir=>{
  const before=readFileSync(join(dir,'firestore.rules'));
  assert.deepEqual(validateDeployment(dir,'ntk-invoice-studio'),[]);
  assert.ok(readFileSync(join(dir,'firestore.rules')).equals(before));
}));
for(const project of [undefined,'another-project','ntk-api-tester']) test(`Personal gate: explicit target ${project} refused`,()=>fixture(dir=>{
  assert.ok(validateDeployment(dir,project).length>0);
}));
for(const field of ['authDomain','projectId','appId']) test(`Personal gate: wrong ${field} refused`,()=>fixture(dir=>{
  const file=join(dir,'firebase-config.js');writeFileSync(file,readFileSync(file,'utf8').replace(new RegExp(field+":'[^']+'"),field+":'other'"));
  assert.ok(validateDeployment(dir,'ntk-invoice-studio').length>0);
}));
test('Personal gate: missing public config refused',()=>fixture(dir=>{
  rmSync(join(dir,'firebase-config.js'));assert.match(validateDeployment(dir,'ntk-invoice-studio').join('\n'),/MISSING/);
}));
for(const backend of ['functions','storage','extensions','run','tasks','scheduler']) test(`Personal gate: prohibited ${backend} refused`,()=>fixture(dir=>{
  const file=join(dir,'firebase.json'),config=JSON.parse(readFileSync(file));config[backend]={};writeFileSync(file,JSON.stringify(config));
  assert.match(validateDeployment(dir,'ntk-invoice-studio').join('\n'),/Prohibited backend/);
}));
test('Personal gate: policy cannot authorize prohibited project or Blaze',()=>fixture(dir=>{
  writeFileSync(join(dir,'deployment-policy.json'),JSON.stringify({intendedProjectId:'ntk-api-tester',requiredPlan:'Blaze'}));
  assert.match(validateDeployment(dir,'ntk-api-tester').join('\n'),/Prohibited Firebase project/);
  assert.match(validateDeployment(dir,'ntk-invoice-studio').join('\n'),/Spark/);
}));
for(const origin of ['https://*.googleapis.com','http://localhost:8080','https://firebaseappcheck.googleapis.com']) test(`Personal gate: CSP expansion ${origin} refused`,()=>fixture(dir=>{
  const file=join(dir,'firebase.json'),config=JSON.parse(readFileSync(file));
  config.hosting.headers.flatMap(e=>e.headers).find(h=>h.key==='Content-Security-Policy').value+='; connect-src '+origin;
  writeFileSync(file,JSON.stringify(config));assert.match(validateDeployment(dir,'ntk-invoice-studio').join('\n'),/prohibited endpoints/);
}));
test('Personal gate: legacy owner mutation refused and source remains byte-identical',()=>{
  const file=new URL('../../firestore.rules',import.meta.url),before=readFileSync(file);
  const result=spawnSync(process.execPath,['tools/deployment-gate.mjs','--project','ntk-invoice-studio','--set-owner','someone@example.com'],{cwd:root,encoding:'utf8'});
  assert.equal(result.status,1);assert.match(result.stderr,/Owner mutation is unavailable/);assert.ok(readFileSync(file).equals(before));
});
for(const source of [
  "export const firebaseConfig={apiKey:'x',projectId:'x',authDomain:'x',appId:'x',appCheckSiteKey:'x'};",
  "export const firebaseConfig={apiKey:'x',projectId:'x',authDomain:'x',appId:'x',private_key:'x'};",
  "export const firebaseConfig={apiKey:'x',projectId:'x',authDomain:'x',appId:'x',projectId:'evil'};",
  "export const firebaseConfig={apiKey:fetch('/secret'),projectId:'x',authDomain:'x',appId:'x'};",
  "export const firebaseConfig={apiKey:'x',projectId:'x',authDomain:'x',appId:'x'};fetch('/unexpected');"
]) test('Public config: unexpected fields, executable values or duplicate declarations refused',()=>assert.throws(()=>readPublicConfig(source)));
test('Profile validation accepts only bounded safe fields',()=>{
  assert.deepEqual(validateProfilePatch({displayName:'NTK',preferredCurrency:'NGN',theme:'dark'}),{displayName:'NTK',preferredCurrency:'NGN',theme:'dark'});
  for(const patch of [{role:'super_admin'},{status:'active'},{uid:'other'},{workspaceId:'other'},{createdAt:'now'},{displayName:'x'.repeat(121)},{preferredCurrency:'ngn'},{theme:'invalid'}]) assert.throws(()=>validateProfilePatch(patch));
});

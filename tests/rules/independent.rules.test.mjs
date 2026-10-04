import test from 'node:test';
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {readFileSync} from 'node:fs';
import {pathToFileURL} from 'node:url';
import 'fake-indexeddb/auto';
import * as local from '../../js/local-db.js';
import {repos,configure} from '../../js/repositories.js';
import * as ds from '../../js/data-service.js';
import {configureSync,syncNow,resolveConflict} from '../../js/sync.js';
import * as quota from '../../js/quota.js';
const req=createRequire(new URL('../../package.json',import.meta.url));
const {initializeTestEnvironment,assertFails}=await import(pathToFileURL(req.resolve('@firebase/rules-unit-testing')));
const fs=await import(pathToFileURL(req.resolve('firebase/firestore')));
const {doc,setDoc,updateDoc,getDoc,getDocs,collection,writeBatch,serverTimestamp,deleteDoc,collectionGroup}=fs;
let env,owner,admin;
const wid='ntk-invoice-studio';const ref=(db,...s)=>doc(db,'workspaces',wid,...s);
const registry=db=>ref(db,'governance','registry');
function envelope(data){return {workspaceId:wid,createdAt:'2026-10-03T00:00:00.000Z',createdBy:'owner',updatedBy:'owner',deletedAt:null,serverUpdatedAt:serverTimestamp(),...data};}
const rawUser={uid:'owner',email:'owner@ntk-hub.test'};
test.before(async()=>{env=await initializeTestEnvironment({projectId:'demo-audit-ntk',firestore:{host:'127.0.0.1',port:8280,rules:readFileSync(new URL('../../firestore.rules',import.meta.url),'utf8')}});});
test.beforeEach(async()=>{
 await env.clearFirestore();await local.closeDb();await new Promise((r,j)=>{const q=indexedDB.deleteDatabase(local.DB_NAME);q.onsuccess=r;q.onerror=j;});
 ds.clearPersistBaseline();configure({deviceId:'audit',workspaceId:wid,actorProvider:()=>rawUser});
 owner=env.authenticatedContext('owner',{email:rawUser.email,firebase:{sign_in_provider:'google.com'},email_verified:true}).firestore();
 admin=env.authenticatedContext('admin',{email:'admin@ntk-hub.test',firebase:{sign_in_provider:'google.com'},email_verified:true}).firestore();
 await env.withSecurityRulesDisabled(async c=>{const db=c.firestore();await setDoc(ref(db),{initialized:true,createdBy:'owner'});await setDoc(registry(db),{initialSuperAdminUid:'owner',superAdminUids:['owner'],superAdminCount:1,lastGovernedUid:'owner',lastGovernedAuditId:'seed'});await setDoc(ref(db,'members','owner'),{uid:'owner',role:'super_admin',status:'active'});await setDoc(ref(db,'members','admin'),{uid:'admin',role:'admin',status:'active'});});
 configureSync({db:owner,mods:fs,getUser:()=>rawUser});
});
test.after(async()=>{await local.closeDb();await env.cleanup();});
function auditPayload(action,target,nonce){return {kind:'governance',action,targetUid:target,actorUid:'owner',actorEmail:rawUser.email,details:{},createdAt:serverTimestamp(),auditEventId:nonce};}
async function govern(status,nonce,newAudit=true){const b=writeBatch(owner);b.update(ref(owner,'members','admin'),{status,lastGovernedUid:'admin',auditEventId:nonce});b.update(registry(owner),{lastGovernedUid:'admin',lastGovernedAuditId:nonce});if(newAudit)b.set(ref(owner,'auditEvents',nonce),auditPayload(status==='active'?'member_reactivated':'member_suspended','admin',nonce));await b.commit();}

test('002E safe regression: replay old suspension nonce and registry pointer without creating an audit',async()=>{
 await govern('suspended','audit-suspend-001');await govern('active','audit-reactivate-002');
 const eventsBefore=await getDocs(collection(owner,'workspaces',wid,'auditEvents'));
 await assertFails(govern('suspended','audit-suspend-001',false));
 assert.equal((await getDoc(ref(owner,'members','admin'))).data().status,'active');
 assert.equal((await getDocs(collection(owner,'workspaces',wid,'auditEvents'))).size,eventsBefore.size);
 console.log('SAFE VERIFIED: nonce replay denied; registry and immutable audit preserved');
});

test('002E safe regression: H05: fabricated member_removed event is denied while membership survives',async()=>{
 const nonce='audit-fake-remove';const b=writeBatch(owner);b.update(registry(owner),{lastGovernedUid:'admin',lastGovernedAuditId:nonce});b.set(ref(owner,'auditEvents',nonce),auditPayload('member_removed','admin',nonce));await assertFails(b.commit());
 assert.equal((await getDoc(ref(owner,'members','admin'))).exists(),true);console.log('SAFE VERIFIED: false removal denied; membership preserved');
});

test('PASS VERIFIED: Admin and Pending direct operations cannot mutate governance/read private business; final owner survives',async()=>{
 await assertFails(updateDoc(ref(admin,'members','admin'),{role:'super_admin'}));await assertFails(updateDoc(registry(admin),{superAdminUids:['admin'],superAdminCount:1}));
 await assertFails(setDoc(ref(admin,'auditEvents','forge'),auditPayload('member_promoted','admin','forge')));
 await assertFails(deleteDoc(ref(owner,'members','owner')));await assertFails(updateDoc(ref(owner,'members','owner'),{status:'suspended'}));
 const pending=env.authenticatedContext('pending',{email:'pending@ntk-hub.test'}).firestore();await assertFails(getDocs(collection(pending,'workspaces',wid,'documents')));await assertFails(getDoc(registry(pending)));
 await assertFails(setDoc(ref(admin,'unknown','x'),{test:true}));await assertFails(deleteDoc(ref(admin,'documents','x')));
 await assertFails(getDocs(collectionGroup(pending,'members')));
});

test('002E safe regression: M03: unverified password identity cannot bootstrap',async()=>{
 await env.clearFirestore();const bad=env.authenticatedContext('password-user',{email:'unverified@ntk-hub.test',email_verified:false,firebase:{sign_in_provider:'password'}}).firestore();
 const b=writeBatch(bad);b.set(ref(bad),{initialized:true,createdAt:serverTimestamp(),createdBy:'password-user'});b.set(registry(bad),{initialSuperAdminUid:'password-user',superAdminUids:['password-user'],superAdminCount:1,lastGovernedUid:'password-user'});b.set(ref(bad,'members','password-user'),{uid:'password-user',role:'super_admin',status:'active'});await assertFails(b.commit());
 console.log('SAFE VERIFIED: unverified password bootstrap denied');
});

async function freshRecord(col,record){await ds.persistState({[col]:[record]});const r=await syncNow({pull:false});assert.equal(r.failed,0);}

for(const [stateKey,col,initial,edited] of [
 ['customers','customers',{id:'race',name:'base'},{id:'race',name:'A'}],
 ['invoices','documents',{id:'race',items:[{qty:1,price:10}]},{id:'race',items:[{qty:2,price:10}]}]
])test(`PASS VERIFIED: real emulator transaction pause ${col} exact snapshot acknowledgement`,async()=>{
 await freshRecord(stateKey,initial);await ds.persistState({[stateKey]:[edited]});
 let pauseResolve,release;const paused=new Promise(r=>pauseResolve=r),gate=new Promise(r=>release=r);let used=false;
 const mods={...fs,runTransaction:(db,callback)=>fs.runTransaction(db,async tx=>{await callback(tx);if(!used){used=true;pauseResolve();await gate;}})};
 configureSync({db:owner,mods,getUser:()=>rawUser});const pending=syncNow({pull:false});await paused;
 const newer=stateKey==='customers'?{...edited,name:'B'}:{...edited,items:[{qty:3,price:10}]};await ds.persistState({[stateKey]:[newer]});release();
 const result=await pending;assert.equal(result.failed,0);const localRecord=await repos[col].getRaw('race');const remote=(await getDoc(ref(owner,col,'race'))).data();
 assert.equal(remote.revision,2);assert.equal(localRecord.revision,3);assert.equal(localRecord.lastSyncedRevision,2);assert.ok(await repos.pendingSync.get(`${col}/race`));
 const retry=await syncNow();assert.equal(retry.failed,0);assert.equal((await getDoc(ref(owner,col,'race'))).data().revision,3);
 console.log('real transaction barrier',col,JSON.stringify({first:result.lastSyncOutcome,retry:retry.lastSyncOutcome,remoteRevision:3}));
});

test('002E safe regression: H03: ordinary second invoice edit ignores server sync metadata',async()=>{
 const invoice={id:'ordinary',items:[{qty:1,price:10}],fxRate:1530};await freshRecord('invoices',invoice);
 await ds.persistState({invoices:[{...invoice,items:[{qty:2,price:10}]}]});const r=await syncNow();
 const conflicts=await repos.conflicts.all();console.log('SAFE VERIFIED: second invoice edit has no metadata conflict',JSON.stringify({result:r,localChanges:Object.keys(conflicts[0]?.localChanges||{}),remoteChanges:Object.keys(conflicts[0]?.remoteChanges||{})}));
 assert.equal(r.conflictCount,0);assert.equal((await getDoc(ref(owner,'documents',invoice.id))).data().items[0].qty,2);
});

test('002E safe regression: H02: server cursor includes a later commit despite older device time',async()=>{
 await setDoc(ref(owner,'customers','future'),envelope({id:'future',name:'Future clock',revision:1,updatedAt:'2099-01-01T00:00:00.000Z'}));
 await syncNow({push:false});
 await setDoc(ref(owner,'customers','late'),envelope({id:'late',name:'Later real commit',revision:1,updatedAt:'2026-10-03T00:00:00.000Z'}));
 await syncNow({push:false});assert.equal((await repos.customers.getRaw('late')).name,'Later real commit');console.log('SAFE VERIFIED: backdated later commit observed');
});

test('PASS VERIFIED: equal timestamps 501 docs cross real cursor page without skipping',async()=>{
 await syncNow({push:false}); // Complete empty migration first: exercise the timestamp/ID query, not a legacy ID sweep.
 const stamp='2026-10-03T01:00:00.000Z';await env.withSecurityRulesDisabled(async ctx=>{const db=ctx.firestore();for(let start=0;start<501;start+=450){const b=writeBatch(db);for(let n=start;n<Math.min(start+450,501);n++)b.set(ref(db,'customers',`tie-${String(n).padStart(4,'0')}`),{id:`tie-${String(n).padStart(4,'0')}`,name:'tie',revision:1,updatedAt:stamp,serverUpdatedAt:new fs.Timestamp(2000000000,0)});await b.commit();}});
 const r=await syncNow({push:false});assert.equal(r.pulledScanned,501);assert.equal((await repos.customers.listRaw()).length,501);
 const repeat=await syncNow({push:false});assert.equal(repeat.pulledScanned,0,'exclusive timestamp/ID cursor does not reread the boundary');
 console.log('SAFE VERIFIED: modern timestamp/ID cursor fetched 501 equal stamps across pages, then scanned zero unchanged records');
});

for(const mode of ['delete','restore'])test(`002E regression: ${mode} during real transaction, default next sync`,async()=>{
 const invoice={id:'delete-restore',items:[{qty:1,price:50}]};await freshRecord('invoices',invoice);
 if(mode==='delete')await ds.persistState({invoices:[{...invoice,items:[{qty:2,price:50}]}]});
 else await ds.persistState({invoices:[]});
 let pausedResolve,release;const paused=new Promise(r=>pausedResolve=r),gate=new Promise(r=>release=r);let once=false;
 const mods={...fs,runTransaction:(db,callback)=>fs.runTransaction(db,async tx=>{await callback(tx);if(!once){once=true;pausedResolve();await gate;}})};
 configureSync({db:owner,mods,getUser:()=>rawUser});const inFlight=syncNow({pull:false});await paused;
 if(mode==='delete')await ds.persistState({invoices:[]});else await ds.persistState({invoices:[invoice]});
 release();await inFlight;const afterAck=await repos.documents.getRaw(invoice.id);assert.equal(afterAck.revision,3);assert.equal(afterAck.lastSyncedRevision,2);assert.ok(await repos.pendingSync.get(`documents/${invoice.id}`));
 const second=await syncNow();const final=await repos.documents.getRaw(invoice.id),remote=(await getDoc(ref(owner,'documents',invoice.id))).data();
 console.log('real delete/restore default-pull',JSON.stringify({mode,second,afterAckDeleted:afterAck.deletedAt,finalDeleted:final.deletedAt,cloudDeleted:remote.deletedAt,finalRevision:final.revision,lastSyncedRevision:final.lastSyncedRevision}));
 assert.equal(second.conflictCount,0);assert.equal(final.revision,3);assert.equal(remote.revision,3);if(mode==='delete'){assert.ok(remote.deletedAt);assert.ok(final.deletedAt)}else{assert.equal(final.deletedAt,null);assert.equal(remote.deletedAt,null);}assert.equal(final.lastSyncedRevision,3);
});

test('002E regression: quota representative workflow measurements (application counters, not billing)',async()=>{
 const st={customers:[],invoices:[]};
 const rows=[];async function measure(name,fn){quota.resetQuota();const result=await fn();const q=quota.quotaReport();rows.push({name,reads:q.reads,writes:q.writes,outcome:result?.lastSyncOutcome,conflicts:result?.conflictCount,healed:result?.healedOrphans});}
 await measure('zero-change empty',()=>syncNow());
 st.customers=[{id:'quota-c',name:'c'}];await ds.persistState(st);await measure('one new customer',()=>syncNow());
 await measure('zero-change with boundary customer',()=>syncNow());
 st.invoices=[{id:'quota-i',items:[{qty:1,price:25}]}];await ds.persistState(st);await measure('one new invoice',()=>syncNow());
 st.customers.push(...Array.from({length:5},(_,i)=>({id:`quota-five-${i}`,name:`c${i}`})));await ds.persistState(st);await measure('five new customers',()=>syncNow());
 await measure('pull after no changes',()=>syncNow({push:false}));
 st.invoices[0].items[0].qty=2;await ds.persistState(st);await measure('one changed invoice',()=>syncNow());
 st.customers=st.customers.filter(x=>x.id!=='quota-five-0');await ds.persistState(st);await measure('delete',()=>syncNow());
 st.customers.push({id:'quota-five-0',name:'c0'});await ds.persistState(st);await measure('restore',()=>syncNow());
 await local.put('customers','quota-orphan',{id:'quota-orphan',name:'orphan',revision:1,lastSyncedRevision:0,updatedAt:'2026-10-03T01:00:00.000Z'});await measure('orphan heal and sync',()=>syncNow());
 for(let n=1;n<=3;n++)await measure(`repeat manual sync ${n}`,()=>syncNow());
 console.log('QUOTA_TABLE',JSON.stringify(rows));
});

test('002E regression: H01: unknown base preserves financial tombstone as conflict',async()=>{
 const record={id:'legacy-tomb',docType:'invoice',items:[{qty:2,price:10}],revision:4,lastSyncedRevision:2,lastSyncedSnapshot:null,syncVersion:1,updatedAt:'2026-10-03T01:00:00.000Z'};
 await local.put('documents',record.id,record);await setDoc(ref(owner,'documents',record.id),envelope({id:record.id,docType:'invoice',items:record.items,revision:5,deletedAt:'2026-10-03T01:01:00.000Z',updatedAt:'2026-10-03T01:01:00.000Z'}));
 const r=await syncNow();const remote=(await getDoc(ref(owner,'documents',record.id))).data();assert.ok(remote.deletedAt);assert.equal(r.conflictCount,1);console.log('real missing-base resurrection',JSON.stringify({revision:remote.revision,deletedAt:remote.deletedAt,outcome:r.lastSyncOutcome}));
});

test('002E regression: B02: real pull preserves a newer local data-service edit',async()=>{
 await freshRecord('customers',{id:'pull-real',name:'Base'});await updateDoc(ref(owner,'customers','pull-real'),{name:'Remote',revision:2,updatedAt:'2026-10-03T01:01:00.000Z',updatedBy:'owner',serverUpdatedAt:serverTimestamp()});
 const original=fs.getDocsFromServer;let edited=false;
 const mods={...fs,getDocsFromServer:async q=>{const snapshot=await original(q);if(!edited&&snapshot.docs.some(d=>d.id==='pull-real')){edited=true;await ds.persistState({customers:[{id:'pull-real',name:'New local edit'}]});}return snapshot;}};
 configureSync({db:owner,mods,getUser:()=>rawUser});await syncNow();assert.equal(edited,true);
 const final=await repos.customers.getRaw('pull-real');assert.equal(final.name,'New local edit');assert.ok(final.revision>final.lastSyncedRevision);assert.equal((await repos.pendingSync.get('customers/pull-real')).state,'conflict');console.log('SAFE VERIFIED: local edit preserved with conflict intent',JSON.stringify({name:final.name,revision:final.revision,lastSyncedRevision:final.lastSyncedRevision}));
});

test('H05: real member removal requires a fresh atomic matching audit',async()=>{
  await assertFails(deleteDoc(ref(owner,'members','admin')));
  const nonce='real-removal-001',b=writeBatch(owner);b.delete(ref(owner,'members','admin'));
  b.update(registry(owner),{lastGovernedUid:'admin',lastGovernedAuditId:nonce});b.set(ref(owner,'auditEvents',nonce),auditPayload('member_removed','admin',nonce));
  await b.commit();assert.equal((await getDoc(ref(owner,'members','admin'))).exists(),false);
  assert.equal((await getDoc(ref(owner,'auditEvents',nonce))).data().action,'member_removed');
});
for(const [name,change] of [
 ['wrong ID',{id:'other'}],['wrong workspace',{workspaceId:'foreign'}],['fractional revision',{revision:1.5}],
 ['zero revision',{revision:0}],['unsafe revision',{revision:9007199254740992}],['bad deletion',{deletedAt:{x:true}}],
 ['client stamp',{serverUpdatedAt:new fs.Timestamp(1,0)}],['wrong actor',{updatedBy:'admin'}]
])test(`Protocol: ${name} cannot create business state`,async()=>{
 const data=envelope({id:'x',name:'Safe',revision:1,updatedAt:'2026-10-03T00:00:00.000Z',...change});
 await assertFails(setDoc(ref(owner,'customers','x'),data));assert.equal((await getDoc(ref(owner,'customers','x'))).exists(),false);
});
test('Protocol: immutable identity and nonadvancing revision cannot overwrite a record',async()=>{
 await freshRecord('customers',{id:'x',name:'Base'});const before=(await getDoc(ref(owner,'customers','x'))).data();
 for(const change of [{revision:1},{revision:2,createdBy:'admin'},{revision:2,createdAt:'2020-01-01T00:00:00.000Z'},{revision:2,id:'other'}]){
  await assertFails(updateDoc(ref(owner,'customers','x'),{...change,updatedBy:'owner',serverUpdatedAt:serverTimestamp()}));
 }
 assert.deepEqual((await getDoc(ref(owner,'customers','x'))).data(),before);
});
for(const mode of ['nested invoice','delete','restore'])test(`B02: real data-service ${mode} during pull remains committed`,async()=>{
 const invoice={id:'pull-race',items:[{qty:1,price:10}]};await freshRecord('invoices',invoice);
 if(mode==='restore'){await ds.persistState({invoices:[]});await syncNow();}
 const before=(await getDoc(ref(owner,'documents',invoice.id))).data();
 await updateDoc(ref(owner,'documents',invoice.id),{items:[{qty:2,price:10}],revision:before.revision+1,updatedAt:'2026-10-03T00:01:00.000Z',updatedBy:'owner',serverUpdatedAt:serverTimestamp()});
 let mutated=false;const mods={...fs,getDocsFromServer:async q=>{
  const snapshot=await fs.getDocsFromServer(q);if(!mutated&&snapshot.docs.some(d=>d.id===invoice.id)){
   mutated=true;await ds.persistState({invoices:mode==='delete'?[]:[{...invoice,items:[{qty:3,price:10}]}]});
  }return snapshot;
 }};configureSync({db:owner,mods,getUser:()=>rawUser});await syncNow();assert.ok(mutated);
 const final=await repos.documents.getRaw(invoice.id);if(mode==='delete')assert.ok(final.deletedAt);else{assert.equal(final.deletedAt,null);assert.equal(final.items[0].qty,3);}
 assert.equal((await repos.pendingSync.get('documents/'+invoice.id)).state,'conflict');
});
test('B02: Keep Cloud rejects a superseding edit during real server read',async()=>{
 await freshRecord('customers',{id:'kc',name:'Base'});await ds.persistState({customers:[{id:'kc',name:'Local'}]});
 await updateDoc(ref(owner,'customers','kc'),{name:'Remote',revision:2,updatedAt:'2026-10-03T00:01:00.000Z',updatedBy:'owner',serverUpdatedAt:serverTimestamp()});await syncNow();
 let mutated=false;configureSync({db:owner,getUser:()=>rawUser,mods:{...fs,getDocFromServer:async r=>{const snapshot=await fs.getDocFromServer(r);if(!mutated){mutated=true;await ds.persistState({customers:[{id:'kc',name:'Newest'}]});}return snapshot;}}});
 await assert.rejects(resolveConflict('customers/kc','cloud'),/Local version changed/);assert.ok(mutated);
 assert.equal((await repos.customers.getRaw('kc')).name,'Newest');assert.equal((await repos.conflicts.get('customers/kc')).status,'unresolved');assert.equal((await repos.pendingSync.get('customers/kc')).state,'conflict');
});
test('B02: auto-merge consumes the newest real edit at the server/IDB boundary',async()=>{
 await freshRecord('customers',{id:'am',name:'Base',phone:'old',note:'old'});
 await updateDoc(ref(owner,'customers','am'),{note:'Remote',revision:2,updatedAt:'2026-10-03T00:01:00.000Z',updatedBy:'owner',serverUpdatedAt:serverTimestamp()});
 let mutated=false;configureSync({db:owner,getUser:()=>rawUser,mods:{...fs,getDocsFromServer:async q=>{const snapshot=await fs.getDocsFromServer(q);if(!mutated&&snapshot.docs.some(d=>d.id==='am')){mutated=true;await ds.persistState({customers:[{id:'am',name:'Base',phone:'Newest',note:'old'}]});}return snapshot;}}});
 const result=await syncNow();assert.ok(mutated);assert.equal(result.conflictCount,0);const remote=(await getDoc(ref(owner,'customers','am'))).data();assert.equal(remote.phone,'Newest');assert.equal(remote.note,'Remote');
});
test('H02: interrupted modern pull replays safely; legacy missing stamp is never hidden',async()=>{
 await syncNow({push:false});
 for(const id of ['a','b'])await setDoc(ref(owner,'customers',id),envelope({id,name:id,revision:1,updatedAt:'2099-01-01T00:00:00.000Z'}));
 const saved=await repos.appSettings.get('pullCursors');let failed=false;
 configureSync({db:owner,getUser:()=>rawUser,mods:{...fs,getDocsFromServer:async q=>{const snap=await fs.getDocsFromServer(q);if(!failed&&snap.docs.some(d=>d.id==='a')){failed=true;throw new Error('interrupted download');}return snap;}}});
 const result=await syncNow({push:false});assert.ok(result.pullError);assert.deepEqual(await repos.appSettings.get('pullCursors'),saved);
 configureSync({db:owner,mods:fs,getUser:()=>rawUser});await syncNow({push:false});assert.equal((await repos.customers.listRaw()).length,2);
 await env.withSecurityRulesDisabled(async c=>setDoc(ref(c.firestore(),'customers','legacy'),{id:'legacy',name:'Legacy',revision:1,updatedAt:'2000-01-01T00:00:00.000Z'}));
 // Migration resets only local cursor, never deletes or recreates cloud records.
 await repos.appSettings.set('pullCursors',{});await syncNow({push:false});assert.equal((await repos.customers.getRaw('legacy')).name,'Legacy');
 assert.equal((await repos.appSettings.get('pullCursors')).customers.legacyComplete,false);
});
test('M07: real cloud field deletion and Keep Cloud cannot resurrect absent fields',async()=>{
 await freshRecord('customers',{id:'remove',name:'Base',note:'old'});
 await updateDoc(ref(owner,'customers','remove'),{note:fs.deleteField(),revision:2,updatedAt:'2026-10-03T00:01:00.000Z',updatedBy:'owner',serverUpdatedAt:serverTimestamp()});await syncNow();assert.equal((await repos.customers.getRaw('remove')).note,undefined);
 await ds.persistState({customers:[{id:'remove',name:'Local'}]});await updateDoc(ref(owner,'customers','remove'),{name:'Remote',revision:3,updatedAt:'2026-10-03T00:02:00.000Z',updatedBy:'owner',serverUpdatedAt:serverTimestamp()});await syncNow();
 await resolveConflict('customers/remove','cloud');assert.equal((await repos.customers.getRaw('remove')).note,undefined);
 await ds.persistState({customers:[{id:'remove',name:'Next'}]});await syncNow();assert.equal((await getDoc(ref(owner,'customers','remove'))).data().note,undefined);
});

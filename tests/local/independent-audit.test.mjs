import test from 'node:test';
import assert from 'node:assert/strict';
import 'fake-indexeddb/auto';
import * as db from '../../js/local-db.js';
import {repos, configure} from '../../js/repositories.js';
import * as ds from '../../js/data-service.js';
import {configureSync,syncNow,healOrphanDirtyRecords} from '../../js/sync.js';
import {createBackup,restoreBackup,validateBackup,canonicalJson} from '../../js/backup.js';
import {fakeFirestore} from './helpers/fake-firestore.mjs';
import {createHash} from 'node:crypto';
const user={uid:'audit-owner',email:'audit@ntk-hub.test'};
let cloud;
const path=(col,id)=>`workspaces/ntk-invoice-studio/${col}/${id}`;
const state=(col,rows)=>({[col]:rows});
test.beforeEach(async()=>{
 await db.closeDb(); await new Promise((ok,no)=>{const r=indexedDB.deleteDatabase(db.DB_NAME);r.onsuccess=ok;r.onerror=no;});
 ds.clearPersistBaseline();configure({deviceId:'audit-a',workspaceId:'ntk-invoice-studio',actorProvider:()=>user});
 cloud=fakeFirestore();configureSync({db:'audit',mods:cloud.mods,getUser:()=>user});
});
test.after(async()=>db.closeDb());
async function seed(col,record){await ds.persistState(state(col,[record]));await syncNow({pull:false});}
function rehash(payload){payload.checksum=createHash('sha256').update(canonicalJson(payload.data)).digest('hex');return payload;}

test('002E regression: B03: ordinary delete/restore roundtrip remains active and conflict-free',async()=>{
 const invoice={id:'inv-restore',items:[{qty:2,price:15,tax:7.5}],fxRate:1530};
 await seed('invoices',invoice);await ds.persistState(state('invoices',[]));await syncNow();
 const tomb=await repos.documents.getRaw(invoice.id);assert.ok(tomb.deletedAt);
 await ds.persistState(state('invoices',[invoice]));
 const restored=await repos.documents.getRaw(invoice.id);assert.equal(restored.revision,tomb.revision+1);assert.equal(restored.deletedAt,null);
 const result=await syncNow();const final=await repos.documents.getRaw(invoice.id);
 console.log('restore proof',JSON.stringify({result,restoredRevision:restored.revision,finalRevision:final.revision,finalDeleted:final.deletedAt,cloudDeleted:cloud.get(path('documents',invoice.id)).deletedAt}));
 assert.equal(final.deletedAt,null);assert.equal(cloud.get(path('documents',invoice.id)).deletedAt,null);
 assert.equal(result.conflictCount,0); assert.ok(final.revision >= restored.revision); assert.equal(final.lastSyncedDeletedAt,null);
});

test('002E regression: H01: unknown-base invoice tombstone requires conflict resolution',async()=>{
 const invoice={id:'inv-legacy',docType:'invoice',items:[{qty:4,price:300}],revision:4,lastSyncedRevision:2,lastSyncedSnapshot:null,syncVersion:1,updatedAt:'2026-10-01T00:00:00.000Z'};
 await db.put('documents',invoice.id,invoice);await healOrphanDirtyRecords();
 cloud.put(path('documents',invoice.id),{...invoice,revision:5,lastSyncedSnapshot:undefined,deletedAt:'2026-10-02T00:00:00.000Z'});
 const result=await syncNow();const final=cloud.get(path('documents',invoice.id));
 console.log('SAFE VERIFIED: unknown-base tombstone conflict',JSON.stringify({result,cloudRevision:final.revision,cloudDeleted:final.deletedAt}));
 assert.ok(final.deletedAt);assert.equal(result.conflictCount,1);assert.equal((await repos.documents.getRaw(invoice.id)).deletedAt,undefined);
});

test('002E regression: B01: invalid restore ID preserves previous data',async()=>{
 await seed('customers',{id:'original',name:'Original'});const b=await createBackup();
 b.data.collections.customers=[{id:'replacement',name:'New',revision:1},{id:{invalid:'key'},name:'Bad',revision:1}];b.counts.customers=2;rehash(b);
 assert.equal((await validateBackup(b)).ok,false);
 await assert.rejects(restoreBackup(b),/Backup rejected/);
 await new Promise(r=>setTimeout(r,20));const rows=await repos.customers.listRaw();console.log('SAFE VERIFIED: rejected restore preserves all previous data',JSON.stringify(rows));
 assert.equal(rows.some(r=>r.id==='original'),true);assert.equal(rows.some(r=>r.id==='replacement'),false);
});

test('002E regression: B02: local edit at pull boundary survives with its intent',async()=>{
 await seed('customers',{id:'pull-race',name:'Base'});
 const old=cloud.get(path('customers','pull-race'));cloud.put(path('customers','pull-race'),{...old,name:'Cloud changed',revision:2,updatedAt:'2026-10-03T09:00:00.000Z'});
 const orig=cloud.mods.getDocsFromServer;let edited=false;
 cloud.mods.getDocsFromServer=async q=>{const captured=await orig(q);if(!edited&&q.base.endsWith('/customers')){edited=true;await ds.persistState(state('customers',[{id:'pull-race',name:'Local edit during pull'}]));}return captured;};
 try{await syncNow();}finally{cloud.mods.getDocsFromServer=orig;}
 assert.equal(edited,true);
 const final=await repos.customers.getRaw('pull-race');console.log('pull race proof',JSON.stringify({final,queue:await repos.pendingSync.all()}));
 assert.equal(final.name,'Local edit during pull');assert.ok(final.revision>final.lastSyncedRevision);assert.equal((await repos.pendingSync.get('customers/pull-race')).state,'conflict');
});

test('002E regression: B02: post-commit edit survives acknowledgement and default next pull',async()=>{
 const invoice={id:'ack-race',items:[{qty:1,price:10}]};await seed('invoices',invoice);
 await ds.persistState(state('invoices',[{...invoice,items:[{qty:2,price:10}]}]));
 cloud.mods.setBarrier('afterCommitBeforeResolve',()=>ds.persistState(state('invoices',[{...invoice,items:[{qty:3,price:10}]}])));
 await syncNow({pull:false});let final=await repos.documents.getRaw(invoice.id);
 assert.equal(final.items[0].qty,3);assert.ok(final.revision>final.lastSyncedRevision);
 const second=await syncNow();final=await repos.documents.getRaw(invoice.id);assert.equal(final.items[0].qty,3);
 assert.equal(second.conflictCount,0);assert.equal(cloud.get(path('documents',invoice.id)).items[0].qty,3);
});

test('002E regression: H06: expense amount and currency changes require conflict',async()=>{
 await seed('expenses',{id:'expense',amount:100,currency:'USD'});
 const old=cloud.get(path('expenses','expense'));await ds.persistState(state('expenses',[{id:'expense',amount:200,currency:'USD'}]));
 cloud.put(path('expenses','expense'),{...old,currency:'NGN',revision:2,updatedAt:'2026-10-03T09:00:00.000Z'});
 const r=await syncNow();const final=cloud.get(path('expenses','expense'));console.log('financial merge proof',JSON.stringify({r,amount:final.amount,currency:final.currency}));
 assert.equal(final.amount,100);assert.equal(final.currency,'NGN');assert.equal(r.conflictCount,1);assert.equal((await repos.expenses.getRaw('expense')).currency,'USD');
});

test('PASS: orphan active, tombstone and nested invoice heal without cloud operations, conflict intent survives',async()=>{
 for(const [col,rec] of [['customers',{id:'active',name:'a'}],['customers',{id:'deleted',name:'d',deletedAt:'2026-10-02T00:00:00.000Z'}],['documents',{id:'nested',items:[{qty:1,price:99}]}]])await db.put(col,rec.id,{...rec,revision:2,lastSyncedRevision:1});
 await repos.pendingSync.set('customers/deleted',{id:'customers/deleted',state:'conflict',intentId:'retain'});
 let calls=0;for(const key of ['getDocsFromServer','getDocFromServer','runTransaction'])cloud.mods[key]=()=>{calls++;throw Error('not allowed');};
 const r=await healOrphanDirtyRecords();assert.equal(r.healed,2);assert.equal(calls,0);assert.equal((await repos.pendingSync.get('customers/deleted')).intentId,'retain');
});

test('PASS: backup checksum, counts, workspace, future schema reject; duplicate import persists dirty intent',async()=>{
 await ds.persistState(state('invoices',[{id:'backup',items:[{qty:1,price:10}]}]));const b=await createBackup();
 for(const mutate of [x=>x.data.business={name:'tampered'},x=>x.counts.documents++,x=>{x.data.workspace.id='other';rehash(x);},x=>x.schemaVersion=999]){const x=structuredClone(b);mutate(x);assert.equal((await validateBackup(x)).ok,false);}
 await restoreBackup(b);await restoreBackup(b);assert.equal((await repos.documents.listRaw()).length,1);assert.equal((await repos.pendingSync.all()).length,1);
});

test('002E regression: B01: scheduling exception after clear aborts the transaction',async()=>{
 await db.put('customers','keep',{id:'keep'});
 await assert.rejects(db.runAtomicWrite([{store:'customers',op:'clear'},{store:'customers',key:'new',value:{id:'new'}},{store:'customers',key:'bad',value:()=>{}}]),{name:'DataCloneError'});
 await new Promise(r=>setTimeout(r,20));assert.deepEqual((await repos.customers.listRaw()).map(x=>x.id),['keep']);
});

test('PASS: failed acknowledgement transaction leaves newer local record and intent intact',async()=>{
 const record={id:'abort-ack',name:'base'};await seed('customers',record);await ds.persistState(state('customers',[{...record,name:'A'}]));
 const original=IDBDatabase.prototype.transaction;let armed=false;
 IDBDatabase.prototype.transaction=function(names,mode,...rest){const tx=original.call(this,names,mode,...rest);if(armed&&mode==='readwrite'&&Array.isArray(names)&&names.includes('customers')&&names.includes('pendingSync')){armed=false;queueMicrotask(()=>tx.abort());}return tx;};
 cloud.mods.setBarrier('afterCommitBeforeResolve',async()=>{await ds.persistState(state('customers',[{...record,name:'B'}]));armed=true;});
 try{const r=await syncNow({pull:false});assert.equal(r.failed,1);}finally{IDBDatabase.prototype.transaction=original;}
 const final=await repos.customers.getRaw(record.id);assert.equal(final.name,'B');assert.equal(final.lastSyncedRevision,1);assert.ok(final.revision>final.lastSyncedRevision);assert.ok(await repos.pendingSync.get('customers/abort-ack'));
});

test('002E regression: M01: finalizer preserves a superseding conflict intent',async()=>{
 await ds.persistState(state('customers',[{id:'conflict-ack',name:'a'}]));
 cloud.mods.setBarrier('afterCommitBeforeResolve',async()=>{const q=await repos.pendingSync.get('customers/conflict-ack');await repos.pendingSync.set(q.id,{...q,intentId:'other-generation',state:'conflict'});await repos.conflicts.set(q.id,{id:q.id,status:'unresolved'});});
 await syncNow({pull:false});assert.equal((await repos.pendingSync.get('customers/conflict-ack')).state,'conflict');assert.equal((await repos.conflicts.get('customers/conflict-ack')).status,'unresolved');
});

test('002E regression: M07: canonical pull removes absent business fields',async()=>{
 await seed('customers',{id:'removed-field',name:'Customer',note:'Old instruction'});
 const remote={...cloud.get(path('customers','removed-field')),revision:2,updatedAt:'2026-10-03T02:00:00.000Z'};delete remote.note;
 cloud.put(path('customers','removed-field'),remote);await syncNow({push:false});const final=await repos.customers.getRaw('removed-field');
 assert.equal(final.note,undefined);assert.equal(final.lastSyncedRevision,final.revision);assert.equal(final.lastSyncedSnapshot.note,undefined);console.log('SAFE VERIFIED: removed cloud field absent locally',JSON.stringify({note:final.note,revision:final.revision,baseContainsNote:'note' in final.lastSyncedSnapshot}));
});

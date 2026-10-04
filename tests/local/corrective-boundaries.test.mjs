import test from 'node:test';
import assert from 'node:assert/strict';
import 'fake-indexeddb/auto';
import * as db from '../../js/local-db.js';
import { repos, configure, businessFieldsOf } from '../../js/repositories.js';
import * as ds from '../../js/data-service.js';
import { configureSync, syncNow, resolveConflict, mergeRemote } from '../../js/sync.js';
import { createBackup, restoreBackup, canonicalJson, validateBackup } from '../../js/backup.js';
import { fakeFirestore } from './helpers/fake-firestore.mjs';
import { createHash } from 'node:crypto';
import { invoiceMoney, currencyExponent, toMinor, formatMoney } from '../../js/money.js';
let cloud;
test.beforeEach(async () => {
  await db.closeDb();
  await new Promise((ok, no) => {const r = indexedDB.deleteDatabase(db.DB_NAME); r.onsuccess=ok; r.onerror=no;});
  configure({deviceId:'corrective',workspaceId:'ntk-invoice-studio',actorProvider:()=>({uid:'owner'})});
  ds.clearPersistBaseline(); cloud=fakeFirestore();configureSync({db:'fake',mods:cloud.mods,getUser:()=>({uid:'owner'})});
});
test.after(async()=>db.closeDb());
const path=(col,id)=>`workspaces/ntk-invoice-studio/${col}/${id}`;
async function seed(key, record) { await ds.persistState({[key]:[record]});await syncNow(); }
function rehash(b) { b.checksum=createHash('sha256').update(canonicalJson(b.data)).digest('hex'); }

for (const [name, mutate] of [
  ['duplicate ID', b=>b.data.collections.customers.push({...b.data.collections.customers[0]})],
  ['later-store object ID', b=>b.data.collections.documents=[{id:{bad:true},revision:1}]],
  ['workspace envelope', b=>b.data.collections.customers[0].workspaceId='foreign'],
  ['future lineage', b=>b.data.collections.customers[0].lastSyncedRevision=100],
  ['invalid deletion', b=>b.data.collections.customers[0].deletedAt={bad:true}],
  ['wrong collection', b=>b.data.collections.customers[0]._collection='payments']
]) test(`B01: ${name} rejects before any write`, async()=>{
  await seed('customers',{id:'original',name:'Keep'});
  await repos.appSettings.set('sentinel',{private:'keep'});
  const b=await createBackup(); mutate(b);
  b.counts=Object.fromEntries(Object.entries(b.data.collections).map(([k,v])=>[k,v.length]));rehash(b);
  const before=await repos.customers.listRaw();await assert.rejects(restoreBackup(b),/Backup rejected/);
  assert.deepEqual(await repos.customers.listRaw(),before);assert.deepEqual(await repos.appSettings.get('sentinel'),{private:'keep'});
});

for (const name of ['DataError','DataCloneError']) test(`B01: synchronous ${name} after scheduled clears/puts aborts every store`,async()=>{
  await db.put('customers','keep',{id:'keep'});await db.put('documents','keep-doc',{id:'keep-doc'});
  const original=IDBObjectStore.prototype.put;
  IDBObjectStore.prototype.put=function(value,key){if(key==='boom')throw new DOMException('injected scheduling failure',name);return original.call(this,value,key);};
  try {await assert.rejects(db.runAtomicWrite([{store:'customers',op:'clear'},{store:'customers',key:'new',value:{id:'new'}},
    {store:'documents',op:'clear'},{store:'documents',key:'boom',value:{id:'boom'}}]),{name});}
  finally {IDBObjectStore.prototype.put=original;}
  assert.deepEqual(await repos.customers.listRaw(),[{id:'keep'}]);assert.deepEqual(await repos.documents.listRaw(),[{id:'keep-doc'}]);
});
test('B01: noncloneable backup fails validation and leaves data intact',async()=>{
  await seed('customers',{id:'keep',name:'Keep'});const b=await createBackup();b.data.business={fn:()=>{}};
  assert.equal((await validateBackup(b)).ok,false);await assert.rejects(restoreBackup(b));assert.equal((await repos.customers.getRaw('keep')).name,'Keep');
});

test('B02: Keep Cloud refuses an edit made during the server read',async()=>{
  await seed('customers',{id:'c',name:'Base'});await ds.persistState({customers:[{id:'c',name:'Local'}]});
  cloud.put(path('customers','c'),{...cloud.get(path('customers','c')),name:'Remote',revision:2});await syncNow();
  const old=cloud.mods.getDocFromServer;let edited=false;
  cloud.mods.getDocFromServer=async ref=>{const snap=await old(ref);if(!edited){edited=true;await ds.persistState({customers:[{id:'c',name:'Newer'}]});}return snap;};
  await assert.rejects(resolveConflict('customers/c','cloud'),/Local version changed/);assert.ok(edited);
  assert.equal((await repos.customers.getRaw('c')).name,'Newer');assert.equal((await repos.pendingSync.get('customers/c')).state,'conflict');
  assert.equal((await repos.conflicts.get('customers/c')).status,'unresolved');
});
test('B02: disjoint merge reads a new local edit at the server/IDB boundary',async()=>{
  await seed('customers',{id:'c',name:'Base',phone:'old',note:'base'});
  cloud.put(path('customers','c'),{...cloud.get(path('customers','c')),note:'remote',revision:2});
  const old=cloud.mods.getDocsFromServer;let edited=false;
  cloud.mods.getDocsFromServer=async q=>{const snap=await old(q);if(!edited&&snap.docs.some(d=>d.id==='c')){edited=true;await ds.persistState({customers:[{id:'c',name:'Base',phone:'new',note:'base'}]});}return snap;};
  const r=await syncNow();assert.ok(edited);assert.equal(r.conflictCount,0);assert.equal(r.autoMerged,1);
  const remote=cloud.get(path('customers','c'));assert.equal(remote.phone,'new');assert.equal(remote.note,'remote');
  assert.equal((await repos.pendingSync.all()).length,0);
});
test('B03: full default active -> delete -> restore is monotonic and clean',async()=>{
  const inv={id:'i',items:[{qty:1,price:50}],currency:'USD'};await seed('invoices',inv);
  await ds.persistState({invoices:[]});assert.equal((await syncNow()).conflictCount,0);
  assert.ok((await repos.documents.getRaw('i')).lastSyncedDeletedAt);
  await ds.persistState({invoices:[inv]});assert.equal((await syncNow()).conflictCount,0);
  const r=await repos.documents.getRaw('i');assert.equal(r.revision,3);assert.equal(r.lastSyncedRevision,3);assert.equal(r.deletedAt,null);
});
test('B03: stale tombstone never lowers a higher confirmed revision',async()=>{
  await seed('customers',{id:'c',name:'Base'});await ds.persistState({customers:[{id:'c',name:'New'}]});await syncNow();
  const before=await repos.customers.getRaw('c');await mergeRemote('customers','c',{...before,revision:1,deletedAt:new Date().toISOString()});
  assert.deepEqual(await repos.customers.getRaw('c'),before);
});

for(const collection of ['products','taxes','recurringProfiles','bankAccounts','payments','documents']) test(`H06: ${collection} coherent money group cannot auto-merge`,async()=>{
  const base={id:'money',amount:100,currency:'USD'};await repos[collection].put(base,{intent:'upsert'});await syncNow();
  await repos[collection].put({...base,amount:200},{intent:'upsert'});
  const remote={...cloud.get(path(collection,'money')),currency:'NGN',revision:2};cloud.put(path(collection,'money'),remote);
  const r=await syncNow();assert.equal(r.conflictCount,1);assert.equal(cloud.get(path(collection,'money')).amount,100);
});
test('M01: every restored dirty intent gets a new generation on retry',async()=>{
  await ds.persistState({customers:[{id:'c',name:'Dirty'}]});const b=await createBackup();await restoreBackup(b);const first=await repos.pendingSync.get('customers/c');
  await restoreBackup(b);assert.notEqual((await repos.pendingSync.get('customers/c')).intentId,first.intentId);
});
test('H03: server/device metadata never enters business content',()=>{
  assert.deepEqual(businessFieldsOf({id:'i',amount:10,syncedAt:{seconds:3},serverUpdatedAt:{seconds:4},lastSyncedDeletedAt:null,deviceId:'d'}),{id:'i',amount:10});
});
for(const [currency,exponent,value,expected] of [['JPY',0,'1.5',2],['NGN',2,'0.015',2],['KWD',3,'0.001',1]]) test(`M04: ${currency} exponent ${exponent} minor units`,()=>{
  assert.equal(currencyExponent(currency),exponent);assert.equal(toMinor(value,currency),expected);
  const t=invoiceMoney({currency,items:[{qty:'1',price:value,tax:'0'}]});assert.equal(t.totalMinor,expected);
});
test('M04: decimal quantity, per-line tax, discount and summation avoid binary drift',()=>{
  const t=invoiceMoney({currency:'USD',items:[{qty:'0.1',price:'0.2',tax:'7.5'},{qty:'3',price:'0.10',tax:'10',discountPercent:'10'}]});
  assert.equal(t.subtotalMinor,29);assert.equal(t.taxMinor,3);assert.equal(t.totalMinor,32);
  assert.match(formatMoney('0.001','KWD'),/0\.001/);
  const max=invoiceMoney({currency:'KWD',items:[{qty:'1',price:'9007199254740.991'}]});assert.equal(max.totalMinor,Number.MAX_SAFE_INTEGER);assert.equal(max.totalDecimal,'9007199254740.991');assert.match(formatMoney(max.totalDecimal,'KWD'),/\.991/);
  const half=invoiceMoney({currency:'USD',items:[{qty:'0.35',price:'0.1'}]});assert.equal(half.totalDecimal,'0.04');
  assert.throws(()=>invoiceMoney({currency:'USD',items:[{qty:1,price:'NaN'}]}));
});

for(const [name,value] of [['cycle',()=>{const a={};a.self=a;return a;}],['BigInt',()=>({value:1n})],['nonfinite',()=>({value:Infinity})]])test(`B01: checksumless ${name} backup fails before mutation`,async()=>{
  await seed('customers',{id:'keep',name:'Preserve'});const before=await repos.customers.listRaw();const b=await createBackup();delete b.checksum;b.data.business=value();
  await assert.rejects(restoreBackup(b),/Backup rejected/);assert.deepEqual(await repos.customers.listRaw(),before);
});
test('H03: stale UI metadata cannot replace the currently acknowledged sync base',async()=>{
  await seed('customers',{id:'c',name:'Base'});const before=await repos.customers.getRaw('c');
  await repos.customers.put({...before,name:'New',lastSyncedSnapshot:{id:'c',name:'Forged'},lastSyncedDeletedAt:'2099-01-01T00:00:00.000Z'});
  const after=await repos.customers.getRaw('c');assert.deepEqual(after.lastSyncedSnapshot,before.lastSyncedSnapshot);assert.equal(after.lastSyncedDeletedAt,before.lastSyncedDeletedAt);
});

import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { initializeTestEnvironment, assertFails, assertSucceeds } from '@firebase/rules-unit-testing';
import { doc, setDoc, getDoc, updateDoc, deleteDoc, writeBatch, serverTimestamp } from 'firebase/firestore';
let env, owner, admin, pending;
const wid = 'ntk-invoice-studio';
const ref = (db, collection, id) => doc(db, 'workspaces', wid, collection, id);
const claims = uid => ({ email: uid + '@test.example', email_verified: true, firebase: { sign_in_provider: 'google.com' } });
const envelope = (id, actor = 'owner') => ({ id, workspaceId: wid, revision: 1, createdAt: '2026-10-04T00:00:00.000Z', createdBy: actor, updatedAt: '2026-10-04T00:00:00.000Z', updatedBy: actor, deletedAt: null, serverUpdatedAt: serverTimestamp() });
const period = actor => ({ ...envelope('period-2026-10', actor), name: 'October', startDate: '2026-10-01', endDate: '2026-10-31', status: 'open', history: [] });
test.before(async () => { env = await initializeTestEnvironment({ projectId: 'demo-product-ntk', firestore: { host: '127.0.0.1', port: 8280, rules: readFileSync(new URL('../../firestore.rules', import.meta.url), 'utf8') } }); });
test.beforeEach(async () => {
  await env.clearFirestore();
  await env.withSecurityRulesDisabled(async ctx => {
    const db = ctx.firestore(); await setDoc(doc(db, 'workspaces', wid), { initialized: true, createdBy: 'owner' });
    await setDoc(ref(db, 'members', 'owner'), { uid: 'owner', role: 'super_admin', status: 'active' });
    await setDoc(ref(db, 'members', 'admin'), { uid: 'admin', role: 'admin', status: 'active' });
    await setDoc(ref(db, 'members', 'pending'), { uid: 'pending', role: 'admin', status: 'pending' });
  });
  owner = env.authenticatedContext('owner', claims('owner')).firestore(); admin = env.authenticatedContext('admin', claims('admin')).firestore(); pending = env.authenticatedContext('pending', claims('pending')).firestore();
});
test.after(async () => env.cleanup());
async function close(db = owner) { await setDoc(ref(db, 'fiscalPeriods', 'period-2026-10'), period(db === admin ? 'admin' : 'owner')); await updateDoc(ref(db, 'fiscalPeriods', 'period-2026-10'), { status: 'closed', revision: 2, updatedBy: db === admin ? 'admin' : 'owner', serverUpdatedAt: serverTimestamp() }); }
function reopen(db, uid, nonce, withAudit = true) {
  const batch = writeBatch(db); batch.update(ref(db, 'fiscalPeriods', 'period-2026-10'), { status: 'open', revision: 3, updatedBy: uid, reopenAuditId: nonce, serverUpdatedAt: serverTimestamp() });
  if (withAudit) batch.set(ref(db, 'auditEvents', nonce), { kind: 'business', action: 'fiscal_period_reopened', targetUid: null, actorUid: uid, actorEmail: uid + '@test.example', details: { periodId: 'period-2026-10', reason: 'Approved reopening' }, createdAt: serverTimestamp() });
  return batch.commit();
}
test('004 Rules: active Admin can open, close then lock a valid calendar period', async () => {
  await assertSucceeds(close(admin)); await assertSucceeds(updateDoc(ref(admin, 'fiscalPeriods', 'period-2026-10'), { status: 'locked', revision: 3, serverUpdatedAt: serverTimestamp() }));
});
test('004 Rules: Pending, unverified and password identities cannot read or create periods', async () => {
  await close(); await assertFails(getDoc(ref(pending, 'fiscalPeriods', 'period-2026-10'))); await assertFails(setDoc(ref(pending, 'fiscalPeriods', 'period-2026-11'), period('pending')));
  for (const [uid, c] of [['unverified', { ...claims('unverified'), email_verified: false }], ['password', { ...claims('password'), firebase: { sign_in_provider: 'password' } }]]) await assertFails(getDoc(ref(env.authenticatedContext(uid, c).firestore(), 'fiscalPeriods', 'period-2026-10')));
});
test('004 Rules: period ID/date schema, direct locked creation, hard delete and date rewriting denied', async () => {
  await assertFails(setDoc(ref(owner, 'fiscalPeriods', 'arbitrary'), { ...period('owner'), id: 'arbitrary' }));
  await assertFails(setDoc(ref(owner, 'fiscalPeriods', 'period-2026-10'), { ...period('owner'), status: 'locked' }));
  await close(); await assertFails(deleteDoc(ref(owner, 'fiscalPeriods', 'period-2026-10'))); await assertFails(updateDoc(ref(owner, 'fiscalPeriods', 'period-2026-10'), { startDate: '2026-10-02', revision: 3, serverUpdatedAt: serverTimestamp() }));
});
test('004 Rules: Admin cannot reopen with forged audit; owner requires linked fresh event', async () => {
  await close(); await assertFails(reopen(admin, 'admin', 'forged')); await assertFails(reopen(owner, 'owner', 'missing', false));
  await assertSucceeds(reopen(owner, 'owner', 'approved'));
  assert.equal((await getDoc(ref(owner, 'fiscalPeriods', 'period-2026-10'))).data().status, 'open');
  await assertFails(updateDoc(ref(owner, 'auditEvents', 'approved'), { details: {} }));
});
test('004 Rules: reopening nonce cannot be replayed', async () => {
  await close(); await reopen(owner, 'owner', 'once'); await updateDoc(ref(owner, 'fiscalPeriods', 'period-2026-10'), { status: 'closed', revision: 4, serverUpdatedAt: serverTimestamp() });
  await assertFails(updateDoc(ref(owner, 'fiscalPeriods', 'period-2026-10'), { status: 'open', revision: 5, reopenAuditId: 'once', serverUpdatedAt: serverTimestamp() }));
});
test('004 Rules: standalone fiscal reopen audits are denied for Admin and Super Admin', async () => {
  await close();
  for (const [db, uid] of [[admin, 'admin'], [owner, 'owner']]) await assertFails(setDoc(ref(db, 'auditEvents', 'standalone-' + uid), { kind: 'business', action: 'fiscal_period_reopened', actorUid: uid, actorEmail: uid + '@test.example', targetUid: uid, details: { periodId: 'period-2026-10', reason: 'Forged' }, createdAt: serverTimestamp() }));
});
test('004 Rules: closing a fiscal period blocks expense creation and moving an old expense out of the period', async () => {
  await setDoc(ref(owner, 'expenses', 'expense'), { ...envelope('expense'), date: '2026-10-04', amount: '10', currency: 'NGN' });
  await close();
  await assertFails(setDoc(ref(owner, 'expenses', 'new'), { ...envelope('new'), date: '2026-10-04', amount: '10', currency: 'NGN' }));
  await assertFails(updateDoc(ref(owner, 'expenses', 'expense'), { date: '2026-11-04', revision: 2, serverUpdatedAt: serverTimestamp() }));
});
const issued = () => ({ ...envelope('invoice'), docType: 'invoice', status: 'issued', currency: 'NGN', number: 'INV-004', items: [{ description: 'Service', qty: '1', price: '100' }], issuedSnapshot: { document: { issueDate: '2026-10-04' }, totals: { totalMinor: 10000 } } });
for (const [name, patch] of [['items', { items: [] }], ['snapshot', { issuedSnapshot: {} }], ['currency', { currency: 'USD' }], ['number', { number: 'FORGED' }], ['tombstone', { deletedAt: '2026-10-04T00:00:00.000Z' }]]) test(`004 Rules: issued ${name} cannot be rewritten`, async () => {
  await setDoc(ref(owner, 'documents', 'invoice'), issued()); await assertFails(updateDoc(ref(owner, 'documents', 'invoice'), { ...patch, revision: 2, serverUpdatedAt: serverTimestamp() }));
});
test('004 Rules: issued status/tags change without altering snapshot; closed period denies issued writes', async () => {
  await setDoc(ref(owner, 'documents', 'invoice'), issued()); await assertSucceeds(updateDoc(ref(owner, 'documents', 'invoice'), { status: 'sent', tags: ['urgent'], revision: 2, serverUpdatedAt: serverTimestamp() }));
  await close(); await assertFails(updateDoc(ref(owner, 'documents', 'invoice'), { status: 'voided', revision: 3, serverUpdatedAt: serverTimestamp() }));
  await assertFails(setDoc(ref(owner, 'documents', 'another'), { ...issued(), id: 'another' }));
});
test('004 Rules: posted payment is immutable; closed fiscal date denies payment creation', async () => {
  const p = { ...envelope('payment'), amount: '100', currency: 'NGN', postedAt: '2026-10-04T00:00:00Z', date: '2026-10-04', allocations: [] };
  await assertSucceeds(setDoc(ref(owner, 'payments', 'payment'), p)); await assertFails(updateDoc(ref(owner, 'payments', 'payment'), { amount: '200', revision: 2, serverUpdatedAt: serverTimestamp() }));
  await close(); await assertFails(setDoc(ref(owner, 'payments', 'another'), { ...p, id: 'another' }));
});

async function lockedMonth(month) {
  const p = { ...period('owner'), ...envelope(`period-2026-${month}`), name: month, startDate: `2026-${month}-01`, endDate: `2026-${month}-${month === '10' ? '31' : '30'}` };
  await setDoc(ref(owner, 'fiscalPeriods', p.id), p);
  await updateDoc(ref(owner, 'fiscalPeriods', p.id), { status: 'closed', revision: 2, serverUpdatedAt: serverTimestamp() });
  await updateDoc(ref(owner, 'fiscalPeriods', p.id), { status: 'locked', revision: 3, serverUpdatedAt: serverTimestamp() });
}
const posting = (id, date = '2026-11-05', kind) => ({ ...envelope(id), date, postedAt: '2026-11-05T00:00:00Z', amount: kind ? '-10' : '10', currency: 'NGN', invoiceId: 'invoice', allocations: [{ invoiceId: 'invoice', amountMinor: kind ? -1000 : 1000 }], ...(kind ? { kind, sourcePaymentId: 'oct-payment' } : {}) });
test('004A Rules: locked October invoice accepts a new November payment and zero-cash credit allocation', async () => {
  await setDoc(ref(owner, 'documents', 'invoice'), issued()); await lockedMonth('10');
  await assertSucceeds(setDoc(ref(owner, 'payments', 'nov-payment'), posting('nov-payment')));
  await assertSucceeds(setDoc(ref(owner, 'payments', 'nov-credit'), { ...posting('nov-credit'), kind: 'credit_allocation', amount: '0', amountMinor: 0, sourcePaymentId: 'prior-credit' }));
  await lockedMonth('11'); await assertFails(setDoc(ref(owner, 'payments', 'locked-payment'), posting('locked-payment')));
});
for (const kind of ['refund', 'reversal']) test(`004A Rules: November ${kind} references October payment; new month must be open`, async () => {
  await setDoc(ref(owner, 'documents', 'invoice'), issued()); const p = posting('oct-payment', '2026-10-15'); await setDoc(ref(owner, 'payments', p.id), p); await lockedMonth('10');
  await assertSucceeds(setDoc(ref(owner, 'payments', 'nov-' + kind), posting('nov-' + kind, '2026-11-05', kind)));
  assert.equal((await getDoc(ref(owner, 'payments', p.id))).data().amount, p.amount);
  await lockedMonth('11'); await assertFails(setDoc(ref(owner, 'payments', 'locked-' + kind), posting('locked-' + kind, '2026-11-06', kind)));
});
for (const type of ['credit_note', 'debit_note', 'write_off']) test(`004A Rules: ${type} uses its own November posting date`, async () => {
  await setDoc(ref(owner, 'documents', 'invoice'), issued()); await lockedMonth('10');
  const note = id => ({ ...issued(), ...envelope(id), docType: type, invoiceId: 'invoice', issueDate: '2026-11-05', issuedSnapshot: { document: { issueDate: '2026-11-05' }, totals: { totalMinor: 1000 } } });
  await assertSucceeds(setDoc(ref(owner, 'documents', type), note(type)));
  await lockedMonth('11'); await assertFails(setDoc(ref(owner, 'documents', 'locked-' + type), note('locked-' + type)));
});
test('004A Rules: sent, tag addition/removal and settled archive do not require historical reopen', async () => {
  await setDoc(ref(owner, 'documents', 'invoice'), issued()); await setDoc(ref(owner, 'payments', 'settlement'), { ...posting('settlement', '2026-10-15'), amount: '100', allocations: [{ invoiceId: 'invoice', amountMinor: 10000 }] }); await lockedMonth('10');
  let revision = 1;
  for (const patch of [{ status: 'sent' }, { tags: ['follow-up'] }, { tags: [] }, { status: 'archived' }]) await assertSucceeds(updateDoc(ref(owner, 'documents', 'invoice'), { ...patch, revision: ++revision, serverUpdatedAt: serverTimestamp() }));
  assert.deepEqual((await getDoc(ref(owner, 'documents', 'invoice'))).data().issuedSnapshot, issued().issuedSnapshot);
});
for (const [name, patch] of [['issue date', { issueDate: '2026-11-05' }], ['tax/FX', { taxRate: '0', fxRate: '999' }], ['party', { customerId: 'other' }], ['bank snapshot', { issuedSnapshot: { document: { issueDate: '2026-10-04' }, business: { bankDetails: 'Changed' } } }], ['draft downgrade', { status: 'draft' }]]) test(`004A Rules: historical ${name} rewrite stays denied after lock`, async () => {
  await setDoc(ref(owner, 'documents', 'invoice'), issued()); await lockedMonth('10');
  await assertFails(updateDoc(ref(owner, 'documents', 'invoice'), { ...patch, revision: 2, serverUpdatedAt: serverTimestamp() }));
});
test('004A Rules: void/reissue lineage require historical reopen', async () => {
  await setDoc(ref(owner, 'documents', 'invoice'), issued()); await lockedMonth('10');
  await assertFails(updateDoc(ref(owner, 'documents', 'invoice'), { status: 'voided', revision: 2, serverUpdatedAt: serverTimestamp() }));
  await assertFails(updateDoc(ref(owner, 'documents', 'invoice'), { reissuedAs: 'new-invoice', revision: 2, serverUpdatedAt: serverTimestamp() }));
});
test('004A Rules: posted payment metadata syncs after closure, financial rewrite and missing new date denied', async () => {
  await setDoc(ref(owner, 'payments', 'old-payment'), posting('old-payment', '2026-10-15')); await lockedMonth('10');
  await assertSucceeds(updateDoc(ref(owner, 'payments', 'old-payment'), { syncVersion: 2, revision: 2, serverUpdatedAt: serverTimestamp() }));
  await assertFails(updateDoc(ref(owner, 'payments', 'old-payment'), { date: '2026-11-05', amount: '999', revision: 3, serverUpdatedAt: serverTimestamp() }));
  await assertFails(setDoc(ref(owner, 'payments', 'missing-date'), { ...envelope('missing-date'), amount: '10' }));
});

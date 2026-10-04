import test from 'node:test';
import assert from 'node:assert/strict';
import 'fake-indexeddb/auto';
import * as db from '../../js/local-db.js';
import { repos, configure } from '../../js/repositories.js';
import * as L from '../../js/ledger.js';
import { createBackup, restoreBackup } from '../../js/backup.js';

test.beforeEach(async () => {
  await db.closeDb(); await new Promise((ok, fail) => { const r = indexedDB.deleteDatabase(db.DB_NAME); r.onsuccess = ok; r.onerror = fail; });
  configure({ workspaceId: 'ntk-invoice-studio', deviceId: '004a', actorProvider: () => ({ uid: 'owner' }) });
  await repos.customers.put({ id: 'customer', name: 'Historical customer' });
});
test.after(async () => db.closeDb());
async function invoice(fields = {}) {
  const draft = await L.saveDraft(L.newDocument('invoice', { customerId: 'customer', currency: 'NGN', issueDate: '2026-10-15', items: [{ id: 'line', description: 'Work', qty: '1', price: '100', tax: '0' }], ...fields }));
  return L.transitionDocument(draft.id, 'issued', { business: { name: 'Original business' } });
}
async function lock(month) {
  const startDate = `2026-${month}-01`, endDate = month === '10' ? '2026-10-31' : '2026-11-30';
  const p = await L.saveFiscalPeriod({ name: month, startDate, endDate });
  await L.closeFiscalPeriod(p.id, 'closed', 'Month end'); await L.closeFiscalPeriod(p.id, 'locked', 'Reviewed');
}
const payment = (doc, date = '2026-11-05', amount = '20') => L.recordPayment({ customerId: 'customer', currency: 'NGN', date, amount, method: 'Bank', allocations: [{ invoiceId: doc.id, amount }] });
const records = async () => ({ documents: await repos.documents.list(), payments: await repos.payments.list() });
test('004A fiscal: locked October invoice accepts a November payment and receipt, snapshot unchanged', async () => {
  const inv = await invoice(); await lock('10'); const p = await payment(inv);
  assert.equal(L.balanceOf(await records(), inv.id).paidMinor, 2000);
  assert.equal((await L.createReceipt(p.id)).issueDate, '2026-11-05');
  assert.deepEqual((await repos.documents.get(inv.id)).issuedSnapshot, inv.issuedSnapshot);
});
test('004A fiscal: locked November blocks November payment atomically', async () => {
  const inv = await invoice(); await lock('10'); await lock('11');
  await assert.rejects(payment(inv), /closed or locked/); assert.equal((await repos.payments.list()).length, 0);
  assert.equal((await repos.documents.list()).length, 1);
});
for (const kind of ['refund', 'reversal']) test(`004A fiscal: November ${kind} references locked October payment without rewriting it`, async () => {
  const inv = await invoice(); const p = await payment(inv, '2026-10-15'); await lock('10');
  await L.adjustPayment(p.id, { kind, amount: '10', reason: 'Current-month correction', date: '2026-11-05' });
  assert.deepEqual(await repos.payments.getRaw(p.id), p);
  assert.equal(L.balanceOf(await records(), inv.id).paidMinor, kind === 'refund' ? 1000 : 0);
});
test('004A fiscal: locked new month rejects refund/reversal', async () => {
  const inv = await invoice(); const p = await payment(inv, '2026-10-15'); await lock('10'); await lock('11');
  for (const kind of ['refund', 'reversal']) await assert.rejects(L.adjustPayment(p.id, { kind, amount: '10', reason: 'Correction', date: '2026-11-05' }), /closed or locked/);
});
for (const type of ['credit_note', 'debit_note', 'write_off']) test(`004A fiscal: November ${type} passes with October locked, fails with November locked`, async () => {
  const inv = await invoice(); await lock('10'); const note = await L.correctionDocument(inv.id, { type, amount: '10', reason: 'November correction', date: '2026-11-05' });
  assert.equal(note.issueDate, '2026-11-05'); assert.deepEqual((await repos.documents.get(inv.id)).issuedSnapshot, inv.issuedSnapshot);
  await lock('11'); await assert.rejects(L.correctionDocument(inv.id, { type, amount: '10', reason: 'Locked correction', date: '2026-11-06' }), /closed or locked/);
});
test('004A fiscal: current-month credit allocation can settle a locked-month invoice', async () => {
  const inv = await invoice(); const p = await L.recordPayment({ customerId: 'customer', currency: 'NGN', date: '2026-10-15', amount: '50', method: 'Cash', allocations: [] }); await lock('10');
  await L.applyUnapplied(p.id, { invoiceId: inv.id, amount: '20', date: '2026-11-05' }); assert.equal(L.balanceOf(await records(), inv.id).paidMinor, 2000);
  await lock('11'); await assert.rejects(L.applyUnapplied(p.id, { invoiceId: inv.id, amount: '5', date: '2026-11-06' }), /closed or locked/);
});
test('004A fiscal: sent, tags, tag removal and archive after settlement do not reopen October', async () => {
  const inv = await invoice(); await payment(inv, '2026-10-15', '100'); await lock('10'); await L.transitionDocument(inv.id, 'sent');
  for (const tags of [['priority'], []]) await L.commitCommand((ledger, put) => { const old = ledger.documents.find(d => d.id === inv.id); put('documents', { ...old, tags }); });
  const archived = await L.transitionDocument(inv.id, 'archived'); assert.equal(archived.status, 'archived'); assert.deepEqual(archived.issuedSnapshot, inv.issuedSnapshot);
});
test('004A integrity: issued financial and posted-payment rewrites fail even through generic local commands', async () => {
  const inv = await invoice(); const p = await payment(inv, '2026-10-15'); await lock('10');
  for (const patch of [{ issueDate: '2026-11-05' }, { items: [] }, { issuedSnapshot: {} }, { status: 'draft' }]) await assert.rejects(L.commitCommand((ledger, put) => put('documents', { ...ledger.documents.find(d => d.id === inv.id), ...patch })), /immutable/);
  await assert.rejects(L.commitCommand((ledger, put) => put('payments', { ...ledger.payments.find(d => d.id === p.id), amount: '999' })), /immutable/);
});
test('004A fiscal: void and reissue require original period open; current correction remains possible', async () => {
  const inv = await invoice(); let revision = await L.cloneDocument(inv.id, { revision: true });
  revision = await L.saveDraft({ ...revision, issueDate: '2026-11-05' });
  await lock('10'); await assert.rejects(L.transitionDocument(inv.id, 'voided', { reason: 'Cancel' }), /closed or locked/);
  await assert.rejects(L.transitionDocument(revision.id, 'issued'), /closed or locked/);
  assert.equal((await repos.documents.get(revision.id)).status, 'draft'); assert.equal((await repos.documents.get(inv.id)).status, 'issued');
  await L.correctionDocument(inv.id, { type: 'credit_note', amount: '100', reason: 'Correct in current month', date: '2026-11-05' });
});
test('004A approval: OFF default permits validated direct issuance', async () => { assert.equal(L.approvalWorkflow(), 'off'); assert.equal((await invoice()).status, 'issued'); });
test('004A approval: one-step setting enforces review and approval and persists in backup', async () => {
  await repos.appSettings.set('settings', { approvalWorkflow: 'one_step' });
  const draft = await L.saveDraft(L.newDocument('invoice', { customerId: 'customer', issueDate: '2026-10-15', items: [{ id: 'line', description: 'Work', qty: '1', price: '100' }] }));
  await assert.rejects(L.transitionDocument(draft.id, 'issued'), /transition/); await L.transitionDocument(draft.id, 'pending_review');
  await assert.rejects(L.transitionDocument(draft.id, 'issued'), /transition/); await L.transitionDocument(draft.id, 'approved'); await L.transitionDocument(draft.id, 'issued');
  const backup = await createBackup(); await repos.appSettings.set('settings', { approvalWorkflow: 'off' }); await restoreBackup(backup);
  assert.equal((await repos.appSettings.get('settings')).approvalWorkflow, 'one_step');
});
test('004A accounts: currency matching default, explicit override and no-account selection', async () => {
  const accounts = [{ id: 'usd', currency: 'USD', default: true }, { id: 'a', currency: 'NGN' }, { id: 'b', currency: 'NGN', default: true }];
  assert.equal(L.paymentAccountFor({ currency: 'NGN' }, accounts).id, 'b'); assert.equal(L.paymentAccountFor({ currency: 'NGN', paymentAccountId: 'a' }, accounts).id, 'a');
  assert.equal(L.paymentAccountFor({ currency: 'NGN', paymentAccountId: null }, accounts), null);
  assert.throws(() => L.paymentAccountFor({ currency: 'NGN', paymentAccountId: 'usd' }, accounts), /matching/);
});
test('004A accounts: exactly the selected account freezes at issuance and survives saved-account edits', async () => {
  await repos.bankAccounts.put({ id: 'a', currency: 'NGN', label: 'First', bank: 'Bank A', details: '111', default: true });
  await repos.bankAccounts.put({ id: 'b', currency: 'NGN', label: 'Selected', bank: 'Bank B', details: '222' });
  const inv = await invoice({ paymentAccountId: 'b' }); assert.equal(inv.paymentAccountId, 'b'); assert.equal(inv.issuedSnapshot.business.bankDetails, 'Selected\nBank B\n222');
  const b = await repos.bankAccounts.get('b'); await repos.bankAccounts.put({ ...b, bank: 'Changed', details: '999' });
  assert.equal((await repos.documents.get(inv.id)).issuedSnapshot.paymentAccount.instructions, '222'); assert.doesNotMatch(inv.issuedSnapshot.business.bankDetails, /Bank A|111/);
  assert.equal((await invoice({ paymentAccountId: null })).issuedSnapshot.business.bankDetails, '');
});

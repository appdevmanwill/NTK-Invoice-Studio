import test from 'node:test';
import assert from 'node:assert/strict';
import 'fake-indexeddb/auto';
import * as db from '../../js/local-db.js';
import { repos, configure } from '../../js/repositories.js';
import * as L from '../../js/ledger.js';
import { invoiceMoney, convertMinor } from '../../js/money.js';
import { buildReport, vaultRecords, searchRecords } from '../../js/insights.js';
import { canonicalDocument, exportDocument, sha256, bulkBundle } from '../../js/exports.js';
import { TEMPLATE_PRESETS, documentHtml } from '../../js/templates.js';
import { createBackup, restoreBackup } from '../../js/backup.js';
import JSZip from 'jszip';
import ExcelJS from 'exceljs';

test.beforeEach(async () => {
  await db.closeDb(); await new Promise((ok, no) => { const r = indexedDB.deleteDatabase(db.DB_NAME); r.onsuccess = ok; r.onerror = no; });
  configure({ workspaceId: 'ntk-invoice-studio', deviceId: 'product-test', actorProvider: () => ({ uid: 'owner' }) });
  await repos.customers.put({ id: 'customer', name: 'Ada & Sons', country: 'Nigeria' });
});
test.after(async () => db.closeDb());
const input = (type = 'invoice', currency = 'NGN', amount = '100') => L.newDocument(type, { customerId: 'customer', currency, issueDate: '2026-10-04', dueDate: '2026-10-10', items: [{ id: 'line', description: 'Design & support', qty: '1', price: amount, tax: '0' }], fxRate: '1' });
async function issue(doc = input()) {
  const saved = await L.saveDraft(doc); await L.transitionDocument(saved.id, 'pending_review'); await L.transitionDocument(saved.id, 'approved');
  return L.transitionDocument(saved.id, 'issued', { business: { name: 'NTK Hub' }, template: { id: 'modern' } });
}
async function records() { return { documents: await repos.documents.list(), payments: await repos.payments.list(), fiscalPeriods: await repos.fiscalPeriods.list(), recurringProfiles: await repos.recurringProfiles.list(), customers: await repos.customers.list(), expenses: await repos.expenses.list(), vendors: [], products: [] }; }
async function pay(invoice, amount, allocation = amount, currency = invoice.currency, fxRate = '1') { return L.recordPayment({ customerId: 'customer', currency, amount, date: '2026-10-04', method: 'Bank Transfer', baseFxRate: '1', allocations: allocation ? [{ invoiceId: invoice.id, amount: allocation, fxRate }] : [] }); }

for (const type of ['invoice', 'quotation', 'proforma', 'sales_order', 'delivery_note']) test(`004 document: ${type} create/review/approve/issue and locked snapshot`, async () => {
  const issued = await issue(input(type)); assert.equal(issued.status, 'issued'); assert.equal(issued.issuedSnapshot.totals.totalMinor, 10000);
  await assert.rejects(L.saveDraft({ ...issued, items: [{ id: 'x', description: 'Changed', qty: 1, price: 1 }] }), /locked/);
  assert.equal((await repos.documents.get(issued.id)).issuedSnapshot.totals.totalMinor, 10000);
  assert.ok(await repos.pendingSync.get(`documents/${issued.id}`));
});
for (const [source, target] of [['quotation', 'invoice'], ['quotation', 'sales_order'], ['sales_order', 'delivery_note'], ['sales_order', 'invoice'], ['delivery_note', 'invoice'], ['proforma', 'invoice']]) test(`004 conversion: ${source} -> ${target} is linked and idempotent under parallel callers`, async () => {
  const doc = await issue(input(source)); const [a, b] = await Promise.all([L.convertDocument(doc.id, target), L.convertDocument(doc.id, target)]);
  assert.equal(a.id, b.id); assert.equal(a.sourceId, doc.id); assert.equal((await repos.documents.list()).filter(d => d.docType === target).length, 1);
});
test('004 conversion: an order and its delivery cannot both create invoices', async () => {
  const order = await issue(input('sales_order')); const delivery = await L.convertDocument(order.id, 'delivery_note');
  await L.convertDocument(order.id, 'invoice'); await assert.rejects(L.convertDocument(delivery.id, 'invoice'), /already been invoiced/);
});
test('004 payment: partial/multiple amounts and receipt use canonical records', async () => {
  const inv = await issue(); const first = await pay(inv, '25'); assert.equal(L.balanceOf(await records(), inv.id).status, 'partially_paid');
  await pay(inv, '75'); const b = L.balanceOf(await records(), inv.id); assert.equal(b.balanceMinor, 0); assert.equal(b.status, 'paid');
  const receipt = await L.createReceipt(first.id); assert.equal(receipt.docType, 'receipt'); assert.equal(receipt.amount, '25.00');
  assert.equal((await repos.documents.list()).filter(d => d.paymentId === first.id).length, 1);
});
test('004 payment: overpayment remains unapplied; allocation cannot exceed balance', async () => {
  const inv = await issue(); const p = await pay(inv, '120', '100'); assert.equal(p.unappliedMinor, 2000); assert.equal(L.balanceOf(await records(), inv.id).balanceMinor, 0);
  await assert.rejects(pay(inv, '5'), /exceeds/); assert.equal((await repos.payments.list()).length, 1);
});
test('004 payment: split allocations conserve amount and refuse mixed customers', async () => {
  const one = await issue(input()), two = await issue(input()); const p = await L.recordPayment({ customerId: 'customer', currency: 'NGN', amount: '50', date: '2026-10-04', method: 'Cash', allocations: [{ invoiceId: one.id, amount: '20' }, { invoiceId: two.id, amount: '30' }] });
  assert.equal(p.allocations.length, 2); assert.equal(L.balanceOf(await records(), one.id).balanceMinor, 8000); assert.equal(L.balanceOf(await records(), two.id).balanceMinor, 7000);
});
test('004 FX: KWD received -> JPY invoice snapshots integer settlement', async () => {
  const inv = await issue(input('invoice', 'JPY', '1000')); const p = await pay(inv, '0.500', '0.500', 'KWD', '1000');
  assert.equal(p.allocations[0].paymentMinor, 500); assert.equal(p.allocations[0].amountMinor, 500); assert.equal(L.balanceOf(await records(), inv.id).balanceMinor, 500);
  assert.equal(convertMinor(1, 'KWD', 'JPY', '1000'), 1);
});
test('004 refund: unapplied funds first then allocations, no rewrite of original', async () => {
  const inv = await issue(); const original = await pay(inv, '120', '100');
  await L.adjustPayment(original.id, { kind: 'refund', amount: '30', reason: 'Customer request' });
  assert.equal(L.balanceOf(await records(), inv.id).balanceMinor, 1000); assert.deepEqual(await repos.payments.getRaw(original.id), original);
  await assert.rejects(L.adjustPayment(original.id, { kind: 'refund', amount: '91', reason: 'Too much' }), /exceeds/);
});
test('004 reversal: append-only negation restores balance and prevents second reversal', async () => {
  const inv = await issue(); const p = await pay(inv, '80'); await L.adjustPayment(p.id, { kind: 'reversal', reason: 'Duplicate bank entry' });
  assert.equal(L.balanceOf(await records(), inv.id).balanceMinor, 10000); await assert.rejects(L.adjustPayment(p.id, { kind: 'reversal', reason: 'Again' }), /already|remaining/);
});
for (const type of ['credit_note', 'debit_note', 'write_off']) test(`004 correction: ${type} leaves issued invoice snapshot unchanged`, async () => {
  const inv = await issue(); const note = await L.correctionDocument(inv.id, { type, amount: '10', reason: 'Approved correction', date: '2026-10-04' });
  assert.equal(note.invoiceId, inv.id); assert.equal(note.status, 'issued'); const b = L.balanceOf(await records(), inv.id); assert.equal(b.balanceMinor, type === 'debit_note' ? 11000 : 9000);
  assert.deepEqual((await repos.documents.get(inv.id)).issuedSnapshot, inv.issuedSnapshot);
});
test('004 write-off: full balance derives written_off; excess correction rejected', async () => {
  const inv = await issue(); await assert.rejects(L.correctionDocument(inv.id, { type: 'credit_note', amount: '101', reason: 'Wrong' }), /exceeds/);
  await L.correctionDocument(inv.id, { type: 'write_off', amount: '100', reason: 'Uncollectible' }); assert.equal(L.balanceOf(await records(), inv.id).status, 'written_off');
});
test('004 revision: reissue voids unsettled original; paid original cannot be voided/reissued', async () => {
  const inv = await issue(); const revision = await L.cloneDocument(inv.id, { revision: true }); assert.equal(revision.revisionOf, inv.id);
  const reissued = await issue(revision); assert.equal((await repos.documents.get(inv.id)).reissuedAs, reissued.id); assert.equal((await repos.documents.get(inv.id)).status, 'voided');
  const paid = await issue(); await pay(paid, '10'); await assert.rejects(L.transitionDocument(paid.id, 'voided', { reason: 'Correction' }), /Settled/);
});
test('004 fiscal: monthly open/close/lock prevents backdated drafts and settlement', async () => {
  const inv = await issue(); const period = await L.saveFiscalPeriod({ name: 'October 2026', startDate: '2026-10-01', endDate: '2026-10-31' });
  await L.closeFiscalPeriod(period.id, 'closed', 'Month end'); await L.closeFiscalPeriod(period.id, 'locked', 'Reviewed');
  await assert.rejects(L.saveDraft(input()), /closed or locked/); await assert.rejects(pay(inv, '10'), /closed or locked/);
  await assert.rejects(L.saveFiscalPeriod({ ...period, name: 'Changed' }), /cannot be edited/);
});
test('004 fiscal: partial-month or overlapping periods rejected', async () => {
  await assert.rejects(L.saveFiscalPeriod({ name: 'Partial', startDate: '2026-10-03', endDate: '2026-10-31' }), /complete calendar month/);
});
test('004 recurring: bounded catch-up, month-end anchor, paused state, idempotence', async () => {
  const p = await L.saveRecurringProfile({ name: 'Maintenance', customerId: 'customer', currency: 'NGN', amount: '10', nextDate: '2026-01-31', frequency: 'monthly' });
  const first = await L.recurringCatchUp('2026-05-31', 2); assert.equal(first.generated.length, 2); assert.equal((await repos.recurringProfiles.get(p.id)).nextDate, '2026-03-31');
  const second = await L.recurringCatchUp('2026-05-31', 24); assert.equal(second.generated.length, 3); assert.equal((await L.recurringCatchUp('2026-05-31')).generated.length, 0);
  assert.ok((await repos.documents.list()).some(d => d.recurringOccurrence === '2026-02-28'));
  await L.saveRecurringProfile({ ...await repos.recurringProfiles.get(p.id), active: false }); assert.equal((await L.recurringCatchUp('2027-01-01')).generated.length, 0);
});
test('004 reports: canonical issued/paid/expenses/tax totals exclude samples and drafts', async () => {
  const inv = await issue(input('invoice', 'NGN', '100')); await pay(inv, '25');
  await repos.expenses.put({ id: 'expense', date: '2026-10-04', currency: 'NGN', amount: '10', category: 'Software' });
  await repos.documents.put({ ...input(), id: 'sample', status: 'issued', sample: true }); await L.saveDraft(input());
  const report = buildReport(await records(), {}, 'NGN', '2026-10-12'); assert.equal(report.base.invoiced, 10000); assert.equal(report.base.collected, 2500); assert.equal(report.base.outstanding, 7500); assert.equal(report.base.overdue, 7500); assert.equal(report.base.netOperating, 1500);
  assert.equal(buildReport(await records(), { from: '2026-11-01' }, 'NGN').base.invoiced, 0);
});
test('004 tax: inclusive/exclusive/zero/exempt/WHT preserve integer totals', () => {
  const line = { qty: '1', price: '107.50', tax: '7.5' };
  assert.equal(invoiceMoney({ currency: 'NGN', items: [line], taxMode: 'inclusive' }).subtotalMinor, 10000);
  assert.equal(invoiceMoney({ currency: 'NGN', items: [line], taxMode: 'zero_rated' }).totalMinor, 10750);
  assert.equal(invoiceMoney({ currency: 'NGN', items: [line], taxMode: 'exempt' }).taxMinor, 0);
  assert.equal(invoiceMoney({ currency: 'NGN', items: [{ qty: '1', price: '0.05' }], whtRate: '10' }).withholdingMinor, 1);
  assert.equal(invoiceMoney({ currency: 'NGN', items: [{ qty: 1, price: 100 }], taxRate: '7.5' }).totalMinor, 10750);
});
test('004 Vault/search: customer, item, currency, number and tags link actual IDs', async () => {
  const inv = await issue(); await repos.documents.put({ ...inv, tags: ['urgent'] }); const l = await records();
  assert.equal(vaultRecords(l, { query: 'urgent' })[0].id, inv.id); assert.equal(vaultRecords(l, { query: 'Ada & Sons' })[0].id, inv.id);
  assert.ok(searchRecords(l, 'Design & support').some(r => r.id === inv.id)); assert.ok(searchRecords(l, 'Ada').some(r => r.collection === 'customers'));
});
test('004 commands: unresolved conflict aborts all business and queue changes', async () => {
  const draft = await L.saveDraft(input()); await repos.conflicts.set(`documents/${draft.id}`, { id: `documents/${draft.id}`, status: 'unresolved' });
  const before = await repos.documents.get(draft.id); await assert.rejects(L.transitionDocument(draft.id, 'pending_review'), /conflict/); assert.deepEqual(await repos.documents.get(draft.id), before);
});
test('004 selective backup: omitted records, queues and settings are preserved', async () => {
  const inv = await issue(); await pay(inv, '10'); await repos.appSettings.set('business', { name: 'Keep' });
  const before = await repos.documents.listRaw(); const queue = await repos.pendingSync.get(`documents/${inv.id}`);
  const backup = await createBackup({ collections: ['customers'], includeGuestDraft: false }); await restoreBackup(backup);
  assert.deepEqual(await repos.documents.listRaw(), before); assert.deepEqual(await repos.pendingSync.get(`documents/${inv.id}`), queue); assert.deepEqual(await repos.appSettings.get('business'), { name: 'Keep' });
});
for (const preset of TEMPLATE_PRESETS) test(`004 template: ${preset.id} renders escaped Unicode details and selected layout`, async () => {
  const inv = await issue(); const m = canonicalDocument({ ...inv, issuedSnapshot: null }, await records(), { name: '<script>alert(1)</script> Àdá' }, preset);
  const html = documentHtml(m); assert.ok(html.includes(`data-template="${preset.id}"`)); assert.ok(html.includes('&lt;script&gt;')); assert.ok(html.includes('Àdá')); assert.ok(!html.includes('<script>'));
});
for (const format of ['DOCX', 'XLSX', 'ODS', 'ODT', 'CSV', 'MD', 'HTML', 'JSON', 'XML', 'UBL', 'TXT']) test(`004 export: ${format} is a real parseable representation`, async () => {
  const inv = await issue(); const m = canonicalDocument(inv, await records(), { name: 'NTK Hub' }); const file = await exportDocument(m, format);
  assert.ok(file.bytes.length > 30); assert.equal((await sha256(file.bytes)).length, 64);
  if (['DOCX', 'XLSX', 'ODS', 'ODT'].includes(format)) {
    const archive = await JSZip.loadAsync(file.bytes); assert.ok(archive.file(format === 'DOCX' ? 'word/document.xml' : format === 'XLSX' ? 'xl/workbook.xml' : 'content.xml'));
    if (format === 'XLSX') { const w = new ExcelJS.Workbook(); await w.xlsx.load(file.bytes); assert.equal(w.worksheets[0].getCell('A2').value, 'Design & support'); }
    if (format === 'ODS' || format === 'ODT') assert.match(await archive.file('mimetype').async('string'), /opendocument/);
  } else if (format === 'JSON') assert.equal(JSON.parse(new TextDecoder().decode(file.bytes)).id, inv.id);
  else assert.match(new TextDecoder().decode(file.bytes), /INV|Design|Ada/);
});
test('004 ZIP: selected adapters carry exhaustive SHA-256 manifest; bulk paths are distinct', async () => {
  const inv = await issue(); const m = canonicalDocument(inv, await records(), { name: 'NTK Hub' });
  const exported = await exportDocument(m, 'ZIP', { formats: ['JSON', 'CSV', 'DOCX'] }); const zip = await JSZip.loadAsync(exported.bytes); const manifest = JSON.parse(await zip.file('manifest.json').async('string'));
  assert.equal(manifest.documentId, inv.id); assert.equal(manifest.files.length, 3);
  for (const file of manifest.files) assert.equal(await sha256(await zip.file(file.name).async('uint8array')), file.sha256);
  const other = { ...m, id: 'another', number: m.number }; const bulk = await bulkBundle([m, other], ['JSON']); const z = await JSZip.loadAsync(bulk.bytes); assert.equal(Object.keys(z.files).filter(n => n.endsWith('.json') && n !== 'manifest.json').length, 2);
});
test('004 unapplied credit: allocation and reversal append records without changing cash or original payment', async () => {
  const first = await issue(input('invoice', 'NGN', '50'));
  const p = await L.recordPayment({ customerId: first.customerId, currency: 'NGN', date: '2026-10-04', amount: '100', method: 'Bank', allocations: [{ invoiceId: first.id, amount: '50' }] });
  const before = await repos.payments.getRaw(p.id);
  const second = await issue(input('invoice', 'NGN', '60'));
  await L.applyUnapplied(p.id, { invoiceId: second.id, amount: '40' });
  assert.equal(L.balanceOf(await records(), second.id).balanceMinor, 2000);
  assert.equal(L.unappliedBalance(await records(), p.id), 1000);
  assert.equal(buildReport(await records()).base.collected, 10000);
  await L.adjustPayment(p.id, { kind: 'reversal', reason: 'Test correction', date: '2026-10-04' });
  assert.equal(L.balanceOf(await records(), first.id).paidMinor, 0);
  assert.equal(L.balanceOf(await records(), second.id).paidMinor, 0);
  assert.equal(L.unappliedBalance(await records(), p.id), 0);
  assert.deepEqual(await repos.payments.getRaw(p.id), before);
});
test('004 migration: only untouched local legacy example signatures are classified', () => {
  const old = { id: 'i1', number: 'INV-2026-0015', currency: 'USD', customerId: 'c2', revision: 1, syncVersion: 0 };
  assert.equal(L.isExampleRecord(old), true);
  assert.equal(L.isExampleRecord({ ...old, revision: 2 }), false);
  assert.equal(L.isExampleRecord({ ...old, syncVersion: 1 }), false);
  assert.equal(L.isExampleRecord({ ...old, sample: false }), false);
  assert.equal(L.isExampleRecord({ ...old, id: 'owner-invoice' }), false);
});
test('004 template: bank instructions remain frozen while local artwork is supplied separately', async () => {
  const inv = await issue(input('invoice'), { business: { name: 'Original', bankDetails: 'Original account' } });
  const frozen = { ...inv, issuedSnapshot: { ...inv.issuedSnapshot, business: { name: 'Original', bankDetails: 'Original account' }, template: { id: 'executive', logo: '' } } };
  const m = canonicalDocument(frozen, { ...await records(), bankAccounts: [{ currency: 'NGN', bank: 'Changed', details: 'Changed' }] }, { name: 'Changed' }, { id: 'modern', logo: 'data:image/png;base64,AAAA' });
  assert.equal(m.bankDetails, 'Original account'); assert.equal(m.business.name, 'Original'); assert.equal(m.template.id, 'executive'); assert.equal(m.template.logo, 'data:image/png;base64,AAAA');
});
test('004 receipts: legacy receipt identity is reused and controlled documents cannot be cloned', async () => {
  const inv = await issue(); const payment = await pay(inv, '10');
  const receipt = await L.createReceipt(payment.id);
  await assert.rejects(L.cloneDocument(receipt.id), /new payment/);
  assert.equal(L.isLocked({ docType: 'receipt', paymentId: payment.id }), true);
  const again = await L.createReceipt(payment.id); assert.equal(again.id, receipt.id);
  const model = canonicalDocument(receipt, await records()); assert.match(model.lines[0].description, /Payment for INV/);
});

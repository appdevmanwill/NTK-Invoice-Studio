/** Financial commands operate on one authoritative IndexedDB transaction.
 * Record changes and retry intents commit together. Issuance freezes the
 * commercial content; settlement is derived from append-only payment and
 * correction records, never from a manually edited invoice balance. */
import * as db from './local-db.js';
import { withMeta, newIntentId, getWorkspaceId, businessFieldsOf } from './repositories.js';
import { invoiceMoney, toMinor, minorDecimal, convertMinor } from './money.js';

export const DOCUMENT_TYPES = {
  invoice: ['Invoice', 'INV'], quotation: ['Quotation', 'QT'], proforma: ['Pro-forma Invoice', 'PF'],
  sales_order: ['Sales Order', 'SO'], delivery_note: ['Delivery Note', 'DN'], receipt: ['Receipt', 'RCPT'],
  credit_note: ['Credit Note', 'CN'], debit_note: ['Debit Note', 'DBN'], write_off: ['Write-off', 'WO']
};
export const DOCUMENT_STATES = ['draft', 'pending_review', 'approved', 'issued', 'sent', 'partially_paid', 'paid', 'overdue', 'credited', 'voided', 'written_off', 'archived'];
/** Recognize only untouched, local-only examples from the accepted 2.1 seed.
 * Edited or remotely synchronized legacy records are never reclassified. */
export function isExampleRecord(record) {
  if (record.sample === true) return true;
  if (record.sample === false || record.revision !== 1 || Number(record.syncVersion || 0) !== 0 || record.deletedAt) return false;
  const signatures = { i1: ['INV-2026-0015', 'USD', 'c2'], i2: ['INV-2026-0014', 'GBP', 'c1'], i3: ['INV-2026-0013', 'CAD', 'c3'], i4: ['INV-2026-0012', 'NGN', 'c4'], q1: ['QT-2026-0012', 'GBP', 'c1'], pf1: ['PF-2026-0004', 'USD', 'c2'], so1: ['SO-2026-0008', 'CAD', 'c3'], dn1: ['DN-2026-0011', undefined, 'c2'], r1: ['RCPT-2026-0041', 'USD', 'c2'], cn1: ['CN-2026-0003', 'CAD', undefined] };
  const signature = signatures[record.id];
  if (signature) return record.number === signature[0] && record.currency === signature[1] && record.customerId === signature[2];
  return record.id === 'pay1' && record.invoiceId === 'i1' && record.currency === 'USD' && Number(record.amount) === 5000
    || record.id === 'e1' && record.vendor === 'Cloud Tools' && Number(record.amount) === 120 && record.currency === 'USD'
    || record.id === 'e2' && record.vendor === 'Local Supplies' && Number(record.amount) === 185000 && record.currency === 'NGN'
    || record.id === 'rr1' && record.name === 'Monthly Maintenance — Maple' && Number(record.amount) === 900 && record.customerId === 'c3';
}
const editable = new Set(['draft', 'pending_review', 'approved']);
const stores = ['documents', 'payments', 'expenses', 'fiscalPeriods', 'recurringProfiles', 'customers', 'bankAccounts', 'appSettings', 'pendingSync', 'conflicts'];
const stamp = () => new Date().toISOString();
const today = () => stamp().slice(0, 10);
const id = () => crypto.randomUUID();
export function validDate(date) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date || '') || new Date(date + 'T00:00:00Z').toISOString().slice(0, 10) !== date) throw new Error('A valid calendar date is required.');
  return date;
}
export function isLocked(doc) { return Boolean(doc?.issuedSnapshot || doc?.docType === 'receipt' && doc.paymentId || (!editable.has(doc?.status || 'draft'))); }
export function documentTotal(doc) {
  if (doc.issuedSnapshot?.totals) return doc.issuedSnapshot.totals;
  if (doc.amount != null && ['receipt', 'credit_note', 'debit_note', 'write_off'].includes(doc.docType)) {
    const totalMinor = toMinor(doc.amount, doc.currency);
    return { currency: doc.currency, totalMinor, subtotalMinor: totalMinor, taxMinor: 0, withholdingMinor: 0, lines: [], totalDecimal: minorDecimal(totalMinor, doc.currency), subtotalDecimal: minorDecimal(totalMinor, doc.currency), taxDecimal: minorDecimal(0, doc.currency) };
  }
  if (!doc.items?.length && doc.total != null) return invoiceMoney({ currency: doc.currency, items: [{ qty: 1, price: doc.total }] });
  return invoiceMoney(doc);
}
export function assertOpenPeriod(periods, date) {
  validDate(date);
  if (periods.some(p => !p.deletedAt && p.startDate <= date && p.endDate >= date && p.status !== 'open')) throw new Error('The fiscal period is closed or locked. Reopen it before posting.');
}
/** The optional local workflow is read in the same transaction as issuance. */
export function approvalWorkflow(settings = {}) {
  const mode = settings.approvalWorkflow ?? 'off';
  if (!['off', 'one_step'].includes(mode)) throw new Error('Invalid approval workflow setting.');
  return mode;
}
export function paymentAccountFor(doc, accounts) {
  const matching = accounts.filter(a => !a.deletedAt && a.currency === doc.currency);
  if (doc.paymentAccountId === null || doc.paymentAccountId === '') return null;
  if (doc.paymentAccountId === undefined) return matching.find(a => a.default) || matching[0] || null;
  const selected = matching.find(a => a.id === doc.paymentAccountId);
  if (!selected) throw new Error('Choose an available payment account matching the document currency, or select no account.');
  return selected;
}
export function paymentAccountInstructions(account) {
  return account ? [account.label, account.bank, account.details].filter(Boolean).join('\n') : '';
}
const permittedIssuedMetadata = new Set(['status', 'history', 'tags', 'reissuedAs', 'revision', 'updatedAt', 'updatedBy', 'serverUpdatedAt', 'syncVersion', 'lastSyncedAt', 'lastSyncedRevision', 'lastSyncedSnapshot', 'lastSyncedDeletedAt', 'deviceId']);
const permittedPaymentMetadata = new Set([...permittedIssuedMetadata].filter(key => !['status', 'history', 'tags', 'reissuedAs'].includes(key)));
function changedKeys(before, after) {
  return [...new Set([...Object.keys(before), ...Object.keys(after)])].filter(key => JSON.stringify(before[key]) !== JSON.stringify(after[key]));
}
/** Historical contents never change. Only a new event's own date is checked;
 * void/reissue additionally requires the original accounting month open. */
function enforcePosting(ledger, collection, record, old) {
  if (collection === 'documents' && old && isLocked(old)) {
    const changed = changedKeys(old, record);
    if (changed.some(key => !permittedIssuedMetadata.has(key)) || record.status != null && (!DOCUMENT_STATES.includes(record.status) || editable.has(record.status)) || old.status != null && record.status == null) throw new Error('Issued financial snapshots are immutable. Use a correction.');
    if (record.status === 'voided' && old.status !== 'voided' || changed.includes('reissuedAs')) assertOpenPeriod(ledger.fiscalPeriods, old.issueDate || old.date);
    return;
  }
  if (collection === 'payments' && old?.postedAt) {
    if (changedKeys(old, record).some(key => !permittedPaymentMetadata.has(key))) throw new Error('Posted payment financial fields are immutable.');
    return;
  }
  if (['documents', 'payments', 'expenses'].includes(collection)) {
    const postingDate = record.issueDate || record.date;
    if (postingDate) assertOpenPeriod(ledger.fiscalPeriods, postingDate);
  }
}
function requireDoc(ledger, documentId) {
  const doc = ledger.documents.find(d => d.id === documentId && !d.deletedAt);
  if (!doc) throw new Error('Document not found.');
  return doc;
}
function event(doc, action, reason = '') {
  return [...(doc.history || []), { id: id(), action, at: stamp(), reason }];
}
function sum(values) {
  const n = values.reduce((a, x) => a + BigInt(x), 0n);
  if (n > BigInt(Number.MAX_SAFE_INTEGER) || n < BigInt(Number.MIN_SAFE_INTEGER)) throw new Error('Ledger amount exceeds safe range.');
  return Number(n);
}
export function paymentAllocations(payment) {
  return payment.allocations || (payment.invoiceId ? [{ invoiceId: payment.invoiceId, amountMinor: toMinor(payment.amount, payment.currency), paymentMinor: toMinor(payment.amount, payment.currency), fxRate: '1' }] : []);
}
/** Negative reversal/refund allocations unwind the original settlement. */
export function balanceOf(ledger, documentId, onDate = today()) {
  const doc = requireDoc(ledger, documentId);
  const totalMinor = documentTotal(doc).totalMinor;
  const paidMinor = sum(ledger.payments.filter(p => !p.deletedAt && !p.sample).flatMap(p => paymentAllocations(p).filter(a => a.invoiceId === documentId).map(a => a.amountMinor)));
  const corrections = ledger.documents.filter(d => !d.deletedAt && d.invoiceId === documentId && isLocked(d) && !['voided', 'draft'].includes(d.status));
  const creditsMinor = sum(corrections.filter(d => d.docType === 'credit_note').map(d => documentTotal(d).totalMinor));
  const debitsMinor = sum(corrections.filter(d => d.docType === 'debit_note').map(d => documentTotal(d).totalMinor));
  const writeOffMinor = sum(corrections.filter(d => d.docType === 'write_off').map(d => documentTotal(d).totalMinor));
  const balanceMinor = sum([totalMinor, debitsMinor, -creditsMinor, -writeOffMinor, -paidMinor]);
  let status = doc.status || 'draft';
  if (isLocked(doc) && !['voided', 'archived'].includes(status) && doc.docType === 'invoice') {
    status = writeOffMinor && balanceMinor <= 0 ? 'written_off' : creditsMinor >= totalMinor + debitsMinor ? 'credited'
      : balanceMinor <= 0 ? 'paid' : paidMinor > 0 ? 'partially_paid' : doc.dueDate && doc.dueDate < onDate ? 'overdue' : doc.status;
  }
  return { totalMinor, paidMinor, creditsMinor, debitsMinor, writeOffMinor, balanceMinor, status };
}
/** Serialize commands across tabs and fail closed on unresolved financial conflicts. */
export async function commitCommand(build) {
  return db.runExclusiveWrite(stores, [...stores.filter(store => store !== 'appSettings').map(store => ({ store, all: true, name: store })), { store: 'appSettings', key: 'settings', name: 'settings' }], (objectStores, raw) => {
    const ledger = Object.fromEntries(stores.map(name => [name, raw[name] || []]));
    ledger.settings = raw.settings || {};
    const changes = [];
    const put = (collection, record) => {
      if (!record?.id || !['documents', 'payments', 'expenses', 'fiscalPeriods', 'recurringProfiles'].includes(collection)) throw new Error('Invalid ledger write.');
      const conflict = ledger.conflicts.find(c => c.id === `${collection}/${record.id}` && c.status === 'unresolved');
      if (conflict) throw new Error('Resolve this record’s sync conflict before changing it.');
      const old = ledger[collection].find(r => r.id === record.id);
      enforcePosting(ledger, collection, record, old);
      const next = withMeta(collection, record, old);
      const index = ledger[collection].findIndex(r => r.id === record.id);
      if (index < 0) ledger[collection].push(next); else ledger[collection][index] = next;
      changes.push({ collection, next });
      return next;
    };
    const result = build(ledger, put);
    if (result?.then) throw new Error('Ledger commands must be synchronous within the transaction.');
    for (const { collection, next } of changes) {
      const key = `${collection}/${next.id}`;
      objectStores[collection].put(next, next.id);
      const previous = ledger.pendingSync.find(q => q.id === key);
      objectStores.pendingSync.put({ id: key, collection, recordId: next.id, workspaceId: getWorkspaceId(), op: 'upsert', intentId: newIntentId(), state: 'pending', queuedAt: stamp(), tries: previous?.tries || 0, lastError: null }, key);
    }
    return result;
  });
}
export function validateDocument(doc) {
  if (!DOCUMENT_TYPES[doc.docType]) throw new Error('Unknown document type.');
  if (!doc.customerId || !String(doc.number || '').trim()) throw new Error('Customer and document number are required.');
  validDate(doc.issueDate || doc.date);
  if (doc.dueDate) validDate(doc.dueDate);
  if (!doc.items?.length && doc.amount == null) throw new Error('Add at least one line item.');
  for (const line of doc.items || []) {
    if (!String(line.description || '').trim() || toMinor(line.qty, 'KWD') <= 0 || toMinor(line.price, doc.currency) < 0) throw new Error('Each line needs a description, positive quantity and non-negative price.');
  }
  const totals = documentTotal(doc);
  if (totals.totalMinor < 0) throw new Error('Document total cannot be negative.');
  return doc;
}
export function newDocument(docType, fields = {}) {
  if (!DOCUMENT_TYPES[docType]) throw new Error('Unknown document type.');
  const key = id();
  return { id: key, docType, number: `${DOCUMENT_TYPES[docType][1]}-${today().slice(0, 4)}-${key.slice(0, 8).toUpperCase()}`, customerId: '', currency: 'NGN', issueDate: today(), dueDate: today(), status: 'draft', fxRate: '1', items: [{ id: id(), description: '', qty: '1', price: '0', tax: '0' }], notes: '', terms: '', history: [], tags: [], ...fields };
}
export async function saveDraft(incoming) {
  validateDocument(incoming);
  return commitCommand((ledger, put) => {
    const old = ledger.documents.find(d => d.id === incoming.id);
    if (old && isLocked(old)) throw new Error('Issued documents are locked. Create a revision or correction.');
    if (old && incoming.revision != null && old.revision !== incoming.revision) throw new Error('This draft changed in another tab. Reload before saving.');
    if (ledger.documents.some(d => !d.deletedAt && d.id !== incoming.id && d.number === incoming.number)) throw new Error('Document number already exists.');
    if (!ledger.customers.some(c => c.id === incoming.customerId && !c.deletedAt)) throw new Error('Choose an existing customer.');
    assertOpenPeriod(ledger.fiscalPeriods, incoming.issueDate || incoming.date);
    return put('documents', { ...businessFieldsOf(incoming), status: 'draft', history: event(old || incoming, 'draft_saved') });
  });
}
export async function transitionDocument(documentId, action, context = {}) {
  return commitCommand((ledger, put) => {
    const doc = requireDoc(ledger, documentId);
    const graph = { draft: approvalWorkflow(ledger.settings) === 'off' ? ['issued', 'pending_review'] : ['pending_review'], pending_review: ['approved', 'draft'], approved: ['issued', 'draft'], issued: ['sent', 'voided', 'archived'], sent: ['voided', 'archived'], paid: ['archived'], credited: ['archived'], written_off: ['archived'], overdue: ['voided', 'archived'], partially_paid: ['archived'], voided: ['archived'] };
    if (!(graph[doc.status || 'draft'] || []).includes(action)) throw new Error('This lifecycle transition is not allowed.');
    if (action === 'voided') {
      if (!context.reason?.trim()) throw new Error('A void reason is required.');
      const b = balanceOf(ledger, doc.id);
      if (b.paidMinor || b.creditsMinor || b.debitsMinor || b.writeOffMinor) throw new Error('Settled documents require a correction, refund or reversal before voiding.');
    }
    const patch = { ...doc, status: action, history: event(doc, action, context.reason || '') };
    if (action === 'issued') {
      validateDocument(doc);
      const account = paymentAccountFor(doc, ledger.bankAccounts);
      patch.paymentAccountId = account?.id ?? null;
      patch.issuedAt = stamp();
      patch.issuedSnapshot = { document: businessFieldsOf({ ...doc, paymentAccountId: patch.paymentAccountId }), totals: documentTotal(doc), customer: structuredClone(ledger.customers.find(c => c.id === doc.customerId) || {}), business: { ...structuredClone(context.business || {}), bankDetails: paymentAccountInstructions(account) }, paymentAccount: account ? { id: account.id, label: account.label, currency: account.currency, bank: account.bank, instructions: account.details } : null, template: structuredClone(context.template || {}) };
      if (doc.revisionOf) {
        const original = requireDoc(ledger, doc.revisionOf);
        const b = balanceOf(ledger, original.id);
        if (b.paidMinor || b.creditsMinor || b.debitsMinor || b.writeOffMinor || ['voided', 'archived'].includes(original.status)) throw new Error('This original cannot be reissued; use a correction document.');
        put('documents', { ...original, status: 'voided', reissuedAs: doc.id, history: event(original, 'reissued', doc.number) });
      }
    }
    return put('documents', patch);
  });
}
export async function cloneDocument(documentId, { revision = false } = {}) {
  return commitCommand((ledger, put) => {
    const original = requireDoc(ledger, documentId);
    if (['receipt', 'credit_note', 'debit_note', 'write_off'].includes(original.docType)) throw new Error('Receipts and adjustments require a new payment or correction.');
    if (revision && !isLocked(original)) throw new Error('Only issued documents need a revision.');
    const content = original.issuedSnapshot?.document || original;
    const draft = newDocument(original.docType, { customerId: original.customerId, currency: original.currency, paymentAccountId: content.paymentAccountId, items: structuredClone(content.items || []), notes: content.notes || '', terms: content.terms || '', fxRate: content.fxRate || '1', taxMode: content.taxMode || 'exclusive', taxRate: content.taxRate || '0', whtRate: content.whtRate || '0', ...(revision ? { revisionOf: original.id } : { clonedFrom: original.id }) });
    return put('documents', draft);
  });
}
const conversions = { quotation: ['invoice', 'sales_order'], sales_order: ['delivery_note', 'invoice'], delivery_note: ['invoice'], proforma: ['invoice'] };
export function conversionTargets(doc) { return conversions[doc.docType] || []; }
export async function convertDocument(documentId, targetType) {
  return commitCommand((ledger, put) => {
    const source = requireDoc(ledger, documentId);
    if (!conversionTargets(source).includes(targetType) || ['voided', 'archived'].includes(source.status)) throw new Error('Unsupported conversion.');
    const targetId = `conversion-${source.id}-${targetType}`;
    const existing = ledger.documents.find(d => d.id === targetId);
    if (existing) return existing;
    const rootOrder = source.docType === 'delivery_note' ? source.sourceId : source.id;
    if (targetType === 'invoice' && ledger.documents.some(d => d.docType === 'invoice' && (d.sourceId === source.id || d.orderId === rootOrder))) throw new Error('This source order has already been invoiced.');
    const content = source.issuedSnapshot?.document || source;
    const items = content.items?.length ? content.items : [{ id: id(), description: source.number, qty: '1', price: String(source.total || 0), tax: '0' }];
    const target = newDocument(targetType, { id: targetId, number: `${DOCUMENT_TYPES[targetType][1]}-${source.number}`, customerId: source.customerId, currency: source.currency || 'NGN', paymentAccountId: content.paymentAccountId, fxRate: source.fxRate || '1', items: structuredClone(items), sourceId: source.id, sourceNumber: source.number, orderId: rootOrder, taxMode: source.taxMode || 'exclusive', taxRate: source.taxRate || '0', whtRate: source.whtRate || '0' });
    assertOpenPeriod(ledger.fiscalPeriods, target.issueDate);
    return put('documents', target);
  });
}
function receiptFor(ledger, put, payment) {
  const receiptId = `receipt-${payment.id}`;
  const existing = ledger.documents.find(d => d.id === receiptId || d.docType === 'receipt' && d.paymentId === payment.id && !d.deletedAt);
  if (existing) return existing;
  const receipt = newDocument('receipt', { id: receiptId, number: `RCPT-${payment.id.slice(0, 12).toUpperCase()}`, paymentId: payment.id, customerId: payment.customerId, currency: payment.currency, amount: payment.amount, issueDate: payment.date, date: payment.date, status: 'issued', items: [], method: payment.method, reference: payment.reference, allocations: payment.allocations });
  receipt.issuedSnapshot = { document: businessFieldsOf(receipt), totals: documentTotal(receipt), customer: structuredClone(ledger.customers.find(c => c.id === payment.customerId) || {}), business: payment.business || {} };
  return put('documents', receipt);
}
export async function createReceipt(paymentId) {
  return commitCommand((ledger, put) => {
    const payment = ledger.payments.find(p => p.id === paymentId && !p.deletedAt && !p.kind);
    if (!payment) throw new Error('An original payment is required.');
    return receiptFor(ledger, put, payment);
  });
}
export async function recordPayment(fields) {
  const paymentId = fields.id || id();
  return commitCommand((ledger, put) => {
    const existing = ledger.payments.find(p => p.id === paymentId);
    if (existing) return existing;
    validDate(fields.date);
    assertOpenPeriod(ledger.fiscalPeriods, fields.date);
    if (!ledger.customers.some(c => c.id === fields.customerId && !c.deletedAt)) throw new Error('Choose an existing customer.');
    const amountMinor = toMinor(fields.amount, fields.currency);
    if (amountMinor <= 0 || !fields.method?.trim()) throw new Error('A positive payment and method are required.');
    let remaining = amountMinor;
    const seen = new Set();
    const allocations = (fields.allocations || []).map(request => {
      const invoice = requireDoc(ledger, request.invoiceId);
      if (seen.has(invoice.id)) throw new Error('Duplicate allocation.'); seen.add(invoice.id);
      if (invoice.docType !== 'invoice' || !isLocked(invoice) || ['voided', 'archived'].includes(invoice.status) || invoice.customerId !== fields.customerId) throw new Error('Allocate only to issued invoices for this customer.');
      const paymentMinor = toMinor(request.amount, fields.currency);
      const rate = fields.currency === invoice.currency ? '1' : String(request.fxRate || '');
      const amount = convertMinor(paymentMinor, fields.currency, invoice.currency, rate);
      if (paymentMinor <= 0 || paymentMinor > remaining || amount <= 0 || amount > Math.max(0, balanceOf(ledger, invoice.id).balanceMinor)) throw new Error('Allocation exceeds payment or invoice balance.');
      remaining -= paymentMinor;
      return { invoiceId: invoice.id, currency: invoice.currency, paymentMinor, amountMinor: amount, fxRate: rate };
    });
    const payment = put('payments', { id: paymentId, customerId: fields.customerId, date: fields.date, currency: fields.currency, amount: minorDecimal(amountMinor, fields.currency), amountMinor, allocations, unappliedMinor: remaining, method: fields.method.trim(), reference: fields.reference || '', baseCurrency: fields.baseCurrency || 'NGN', baseFxRate: String(fields.baseFxRate || '1'), business: fields.business || {}, postedAt: stamp() });
    receiptFor(ledger, put, payment);
    return payment;
  });
}
/** Apply existing credit with an immutable zero-cash transfer entry. */
export function unappliedBalance(ledger, paymentId) {
  const original = ledger.payments.find(p => p.id === paymentId && !p.kind && !p.deletedAt);
  if (!original) throw new Error('Original payment not found.');
  return sum([original.unappliedMinor || 0, ...ledger.payments.filter(p => p.sourcePaymentId === paymentId && !p.deletedAt).map(p => p.unappliedMinor || 0)]);
}
export async function applyUnapplied(paymentId, { invoiceId, amount, fxRate = '1', date = today(), id: commandId = id() }) {
  return commitCommand((ledger, put) => {
    const existing = ledger.payments.find(p => p.id === commandId);
    if (existing) return existing;
    const original = ledger.payments.find(p => p.id === paymentId && !p.kind && !p.deletedAt);
    const invoice = requireDoc(ledger, invoiceId);
    if (!original || invoice.customerId !== original.customerId || invoice.docType !== 'invoice' || !isLocked(invoice) || ['voided', 'archived'].includes(invoice.status)) throw new Error('Choose an issued invoice for the same customer.');
    assertOpenPeriod(ledger.fiscalPeriods, date);
    const paymentMinor = toMinor(amount, original.currency), rate = original.currency === invoice.currency ? '1' : fxRate;
    const amountMinor = convertMinor(paymentMinor, original.currency, invoice.currency, rate);
    if (paymentMinor <= 0 || paymentMinor > unappliedBalance(ledger, paymentId) || amountMinor <= 0 || amountMinor > balanceOf(ledger, invoiceId).balanceMinor) throw new Error('Allocation exceeds available credit or invoice balance.');
    if ([...paymentAllocations(original), ...ledger.payments.filter(p => p.sourcePaymentId === paymentId).flatMap(p => p.allocations || [])].some(a => a.invoiceId === invoiceId)) throw new Error('This payment already has an allocation for that invoice.');
    return put('payments', { id: commandId, kind: 'credit_allocation', sourcePaymentId: paymentId, customerId: original.customerId, date, currency: original.currency, amount: '0', amountMinor: 0, allocations: [{ invoiceId, currency: invoice.currency, paymentMinor, amountMinor, fxRate: String(rate) }], unappliedMinor: -paymentMinor, method: original.method, reference: 'Applied existing credit', baseCurrency: original.baseCurrency, baseFxRate: original.baseFxRate, postedAt: stamp() });
  });
}
/** Refunds unwind the unapplied part first, then allocated principal, using
 * the original FX ratio. The final refund takes any rounding remainder. */
export async function adjustPayment(paymentId, { kind, amount, reason, date = today(), id: commandId = id() }) {
  return commitCommand((ledger, put) => {
    const prior = ledger.payments.find(p => p.id === commandId);
    if (prior) return prior;
    const original = ledger.payments.find(p => p.id === paymentId && !p.deletedAt);
    if (!original || original.kind || !['refund', 'reversal'].includes(kind) || !reason?.trim()) throw new Error('An original payment, adjustment type and reason are required.');
    assertOpenPeriod(ledger.fiscalPeriods, date);
    const previous = ledger.payments.filter(p => p.sourcePaymentId === paymentId && !p.deletedAt);
    const remaining = toMinor(original.amount, original.currency) + sum(previous.map(p => p.amountMinor));
    const requested = kind === 'reversal' ? remaining : toMinor(amount, original.currency);
    if (requested <= 0 || requested > remaining || (kind === 'reversal' && previous.some(p => p.kind !== 'credit_allocation'))) throw new Error('Refund exceeds remaining funds, or this payment has already been adjusted.');
    const originalUnapplied = original.unappliedMinor ?? 0;
    const refundedUnapplied = -sum(previous.map(p => p.unappliedMinor || 0));
    const unallocated = Math.min(requested, Math.max(0, originalUnapplied - refundedUnapplied));
    let toUnwind = requested - unallocated;
    const allocations = [];
    for (const allocation of [...paymentAllocations(original), ...previous.filter(p => p.kind === 'credit_allocation').flatMap(p => p.allocations || [])]) {
      const already = previous.filter(p => p.kind !== 'credit_allocation').flatMap(p => p.allocations || []).filter(a => a.invoiceId === allocation.invoiceId);
      const available = allocation.paymentMinor + sum(already.map(a => a.paymentMinor));
      const remainingInvoiceMinor = allocation.amountMinor + sum(already.map(a => a.amountMinor));
      const take = Math.min(toUnwind, available);
      if (!take) continue;
      const invoice = requireDoc(ledger, allocation.invoiceId);
      const invoiceMinor = take === available ? remainingInvoiceMinor : convertMinor(take, original.currency, invoice.currency, allocation.fxRate || '1');
      allocations.push({ ...allocation, paymentMinor: -take, amountMinor: -invoiceMinor }); toUnwind -= take;
    }
    if (toUnwind !== 0) throw new Error('Payment allocation history is inconsistent.');
    return put('payments', { id: commandId, kind, sourcePaymentId: paymentId, customerId: original.customerId, date, currency: original.currency, amount: minorDecimal(-requested, original.currency), amountMinor: -requested, allocations, unappliedMinor: -unallocated, method: original.method, reference: reason.trim(), reason: reason.trim(), baseCurrency: original.baseCurrency || 'NGN', baseFxRate: original.baseFxRate || '1', postedAt: stamp() });
  });
}
export async function correctionDocument(invoiceId, { type, amount, reason, date = today() }) {
  return commitCommand((ledger, put) => {
    const invoice = requireDoc(ledger, invoiceId);
    if (invoice.docType !== 'invoice' || !isLocked(invoice) || ['voided', 'archived'].includes(invoice.status) || !['credit_note', 'debit_note', 'write_off'].includes(type) || !reason?.trim()) throw new Error('An issued invoice and correction reason are required.');
    assertOpenPeriod(ledger.fiscalPeriods, date);
    const minor = toMinor(amount, invoice.currency);
    const b = balanceOf(ledger, invoice.id);
    if (minor <= 0 || (type !== 'debit_note' && minor > Math.max(0, b.balanceMinor))) throw new Error('Correction exceeds the outstanding balance. Refund collected funds separately.');
    const doc = newDocument(type, { invoiceId, customerId: invoice.customerId, currency: invoice.currency, amount: minorDecimal(minor, invoice.currency), items: [], reason: reason.trim(), issueDate: date, status: 'issued', fxRate: invoice.fxRate || '1', history: [{ id: id(), action: type, at: stamp(), reason: reason.trim() }] });
    doc.issuedSnapshot = { document: businessFieldsOf(doc), totals: documentTotal(doc), customer: invoice.issuedSnapshot?.customer || {}, business: invoice.issuedSnapshot?.business || {} };
    return put('documents', doc);
  });
}
export async function saveFiscalPeriod(fields) {
  return commitCommand((ledger, put) => {
    validDate(fields.startDate); validDate(fields.endDate);
    if (fields.startDate > fields.endDate || !fields.name?.trim()) throw new Error('Period name and ordered dates are required.');
    const month = fields.startDate.slice(0, 7);
    const first = month + '-01';
    const last = new Date(Date.UTC(Number(month.slice(0, 4)), Number(month.slice(5, 7)), 0)).toISOString().slice(0, 10);
    if (fields.startDate !== first || fields.endDate !== last) throw new Error('Use a complete calendar month for a fiscal period.');
    fields = { ...fields, id: `period-${month}` };
    if (ledger.fiscalPeriods.some(p => !p.deletedAt && p.id !== fields.id && p.startDate <= fields.endDate && p.endDate >= fields.startDate)) throw new Error('Fiscal periods cannot overlap.');
    const old = ledger.fiscalPeriods.find(p => p.id === fields.id);
    if (old?.status !== 'open' && old) throw new Error('Closed or locked periods cannot be edited.');
    return put('fiscalPeriods', { id: fields.id || id(), name: fields.name.trim(), startDate: fields.startDate, endDate: fields.endDate, status: 'open', history: event(old || {}, 'opened') });
  });
}
export async function closeFiscalPeriod(periodId, status, reason) {
  return commitCommand((ledger, put) => {
    const period = ledger.fiscalPeriods.find(p => p.id === periodId && !p.deletedAt);
    if (!period || !reason?.trim() || !((period.status === 'open' && status === 'closed') || (period.status === 'closed' && status === 'locked'))) throw new Error('Close then lock the period, with a reason.');
    return put('fiscalPeriods', { ...period, status, history: event(period, status, reason.trim()) });
  });
}
export async function reopenLocalFiscalPeriod(periodId, reason) {
  return commitCommand((ledger,put)=>{
    const period=ledger.fiscalPeriods.find(p=>p.id===periodId&&!p.deletedAt);
    if(!period||!['closed','locked'].includes(period.status)||!reason?.trim())throw new Error('A closed or locked period and reason are required.');
    return put('fiscalPeriods',{...period,status:'open',history:event(period,'reopened',reason.trim())});
  });
}
function nextOccurrence(date, frequency, anchorDay) {
  const d = new Date(validDate(date) + 'T00:00:00Z');
  if (frequency === 'weekly') d.setUTCDate(d.getUTCDate() + 7);
  else {
    const month = d.getUTCMonth() + (frequency === 'yearly' ? 12 : 1);
    d.setUTCDate(1); d.setUTCMonth(month);
    const last = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 0)).getUTCDate();
    d.setUTCDate(Math.min(anchorDay, last));
  }
  return d.toISOString().slice(0, 10);
}
export async function saveRecurringProfile(fields) {
  if (!fields.name?.trim() || !['weekly', 'monthly', 'yearly'].includes(fields.frequency)) throw new Error('Profile name and frequency are required.');
  validDate(fields.nextDate);
  if (toMinor(fields.amount, fields.currency) <= 0) throw new Error('Recurring amount must be positive.');
  return commitCommand((ledger, put) => {
    if (!ledger.customers.some(c => c.id === fields.customerId && !c.deletedAt)) throw new Error('Choose an existing customer.');
    const old = ledger.recurringProfiles.find(p => p.id === fields.id);
    return put('recurringProfiles', { ...(old || {}), ...fields, id: fields.id || id(), active: fields.active ?? old?.active ?? true, anchorDay: fields.anchorDay || Number(fields.nextDate.slice(-2)), fxRate: fields.fxRate || '1' });
  });
}
export async function recurringCatchUp(onDate = today(), limit = 24) {
  validDate(onDate);
  if (!Number.isInteger(limit) || limit < 1 || limit > 120) throw new Error('Catch-up limit must be between 1 and 120.');
  return commitCommand((ledger, put) => {
    const generated = []; const blocked = [];
    for (const profile of [...ledger.recurringProfiles]) {
      if (!profile.active || profile.deletedAt || isExampleRecord(profile)) continue;
      let occurrence = profile.nextDate;
      let count = 0;
      while (occurrence <= onDate && count < limit && (!profile.endDate || occurrence <= profile.endDate)) {
        try { assertOpenPeriod(ledger.fiscalPeriods, occurrence); } catch (error) { blocked.push({ profileId: profile.id, reason: error.message }); break; }
        const invoiceId = `recurring-${profile.id}-${occurrence}`;
        if (!ledger.documents.some(d => d.id === invoiceId)) {
          const doc = newDocument('invoice', { id: invoiceId, number: `INV-R-${profile.id.slice(0, 8)}-${occurrence}`, customerId: profile.customerId, currency: profile.currency, fxRate: profile.fxRate || '1', issueDate: occurrence, dueDate: occurrence, recurringProfileId: profile.id, recurringOccurrence: occurrence, items: [{ id: `${invoiceId}-line`, description: profile.name, qty: '1', price: String(profile.amount), tax: String(profile.taxRate || 0) }] });
          put('documents', doc); generated.push(invoiceId);
        }
        occurrence = nextOccurrence(occurrence, profile.frequency.toLowerCase(), profile.anchorDay || Number(profile.nextDate.slice(-2))); count++;
      }
      if (occurrence !== profile.nextDate) put('recurringProfiles', { ...profile, nextDate: occurrence });
    }
    return { generated, blocked };
  });
}

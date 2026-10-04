/** Canonical read models. No seeded/example records enter accounting totals. */
import { documentTotal, balanceOf, paymentAllocations, isExampleRecord, isLocked } from './ledger.js';
import { toMinor, convertMinor, minorDecimal } from './money.js';

export const STATE_DOCUMENTS = { invoices: 'invoice', quotations: 'quotation', proformas: 'proforma', orders: 'sales_order', deliveries: 'delivery_note', receipts: 'receipt', creditNotes: 'credit_note', debitNotes: 'debit_note', writeOffs: 'write_off' };
export function canonicalLedger(state) {
  const classified = rows => (rows || []).map(r => ({ ...r, sample: isExampleRecord(r) }));
  return { documents: Object.entries(STATE_DOCUMENTS).flatMap(([key, docType]) => classified(state[key]).map(d => ({ ...d, docType }))), payments: classified(state.payments), expenses: classified(state.expenses), customers: state.customers || [], vendors: state.vendors || [], products: state.products || [], recurringProfiles: classified(state.recurring), fiscalPeriods: state.fiscalPeriods || [] };
}
export function matchesFilter(record, filters = {}, ledger = {}) {
  const date = record.issueDate || record.date || record.createdAt?.slice(0, 10) || '';
  if (record.deletedAt || (record.sample && !filters.includeSamples)) return false;
  if (filters.from && date < filters.from || filters.to && date > filters.to) return false;
  if (filters.currency && record.currency !== filters.currency) return false;
  if (filters.customerId && record.customerId !== filters.customerId) return false;
  if (filters.vendorId && record.vendorId !== filters.vendorId && record.vendor !== filters.vendorId) return false;
  if (filters.docType && record.docType !== filters.docType) return false;
  const status = record.docType === 'invoice' ? balanceOf(ledger, record.id, filters.onDate).status : record.status;
  if (filters.status && status !== filters.status || filters.paymentStatus && status !== filters.paymentStatus) return false;
  return true;
}
function add(map, key, amount) {
  const next = (map[key] || 0) + amount;
  if (!Number.isSafeInteger(next)) throw new Error('Report total exceeds safe minor-unit range.');
  map[key] = next;
}
function sum(items) { return items.reduce((a, b) => { const n = a + b; if (!Number.isSafeInteger(n)) throw new Error('Report amount exceeds safe range.'); return n; }, 0); }
export function buildReport(ledger, filters = {}, baseCurrency = 'NGN', onDate = new Date().toISOString().slice(0, 10)) {
  filters = { ...filters, onDate };
  const invoices = ledger.documents.filter(d => d.docType === 'invoice' && isLocked(d) && !['draft', 'pending_review', 'approved', 'voided'].includes(d.status) && matchesFilter(d, filters, ledger));
  const payments = ledger.payments.filter(p => matchesFilter(p, { ...filters, status: '', paymentStatus: '', docType: '' }, ledger));
  const expenses = (ledger.expenses || []).filter(e => matchesFilter(e, { ...filters, status: '', paymentStatus: '', docType: '', customerId: '' }, ledger));
  const buckets = {}; const trends = {}; const customers = {}; const products = {}; const vendors = {}; const categories = {};
  const aging = { current: {}, '1–30': {}, '31–60': {}, '61–90': {}, '90+': {} };
  const missingFx = []; const invoiceRows = [];
  const base = { invoiced: 0, collected: 0, outstanding: 0, overdue: 0, expenses: 0, tax: 0, wht: 0 };
  const bucket = currency => buckets[currency] ||= { currency, invoiced: 0, collected: 0, outstanding: 0, overdue: 0, expenses: 0, tax: 0, wht: 0 };
  const baseValue = (record, minor, name) => {
    if (record.currency === baseCurrency) return minor;
    const rate = record.baseCurrency === baseCurrency ? record.baseFxRate : baseCurrency === 'NGN' ? record.fxRate || record.baseFxRate : null;
    if (!rate) { missingFx.push({ id: record.id, currency: record.currency, metric: name }); return 0; }
    return convertMinor(minor, record.currency, baseCurrency, rate);
  };
  for (const invoice of invoices) {
    const totals = documentTotal(invoice), b = balanceOf(ledger, invoice.id, onDate), c = bucket(invoice.currency);
    const outstanding = Math.max(0, b.balanceMinor), overdue = invoice.dueDate < onDate ? outstanding : 0;
    for (const [name, minor] of Object.entries({ invoiced: b.totalMinor + b.debitsMinor - b.creditsMinor, outstanding, overdue, tax: totals.taxMinor || 0, wht: totals.withholdingMinor || 0 })) {
      c[name] = sum([c[name], minor]); base[name] = sum([base[name], baseValue(invoice, minor, name)]);
    }
    const month = (invoice.issueDate || invoice.date || '').slice(0, 7);
    add(trends, `${month} ${invoice.currency}`, b.totalMinor);
    add(customers, `${invoice.customerId} ${invoice.currency}`, b.totalMinor);
    for (const [index, line] of (invoice.items || invoice.issuedSnapshot?.document?.items || []).entries()) add(products, `${line.productId || line.description} ${invoice.currency}`, totals.lines?.[index]?.amountMinor || 0);
    const age = invoice.dueDate ? Math.floor((Date.parse(onDate) - Date.parse(invoice.dueDate)) / 86400000) : 0;
    add(aging[age <= 0 ? 'current' : age <= 30 ? '1–30' : age <= 60 ? '31–60' : age <= 90 ? '61–90' : '90+'], invoice.currency, outstanding);
    invoiceRows.push({ id: invoice.id, number: invoice.number, customerId: invoice.customerId, currency: invoice.currency, date: invoice.issueDate || invoice.date, totalMinor: b.totalMinor, paidMinor: b.paidMinor, balanceMinor: b.balanceMinor, status: b.status });
  }
  for (const payment of payments) {
    const minor = payment.amountMinor ?? toMinor(payment.amount, payment.currency);
    bucket(payment.currency).collected = sum([bucket(payment.currency).collected, minor]);
    base.collected = sum([base.collected, baseValue(payment, minor, 'collected')]);
  }
  for (const expense of expenses) {
    const minor = toMinor(expense.amount, expense.currency);
    bucket(expense.currency).expenses = sum([bucket(expense.currency).expenses, minor]); base.expenses = sum([base.expenses, baseValue(expense, minor, 'expenses')]);
    add(vendors, `${expense.vendorId || expense.vendor || 'Unspecified'} ${expense.currency}`, minor);
    add(categories, `${expense.category || 'Uncategorized'} ${expense.currency}`, minor);
  }
  base.netOperating = sum([base.collected, -base.expenses]);
  for (const c of Object.values(buckets)) c.netOperating = sum([c.collected, -c.expenses]);
  const unapplied = {};
  for (const payment of payments) add(unapplied, payment.currency, payment.unappliedMinor ?? toMinor(payment.amount, payment.currency) - sum(paymentAllocations(payment).map(a => a.paymentMinor)));
  return { generatedAt: new Date().toISOString(), onDate, baseCurrency, filters, base, currencies: Object.values(buckets), invoiceRows, trends, customers, products, vendors, categories, aging, unapplied, missingFx,
    recentPayments: [...payments].sort((a, b) => b.date.localeCompare(a.date)).slice(0, 20), upcoming: ledger.recurringProfiles.filter(p => p.active && !p.deletedAt && !p.sample).sort((a, b) => a.nextDate.localeCompare(b.nextDate)),
    fxExposure: Object.values(buckets).filter(b => b.currency !== baseCurrency).map(b => ({ currency: b.currency, outstandingMinor: b.outstanding })) };
}
export function vaultRecords(ledger, filters = {}) {
  const rows = [...ledger.documents, ...(ledger.expenses || []).map(e => ({ ...e, docType: 'expense', number: e.number || `EXP-${e.id}`, total: e.amount }))];
  const query = String(filters.query || '').trim().toLocaleLowerCase();
  return rows.filter(r => {
    if (!matchesFilter(r, { ...filters, includeSamples: filters.includeSamples ?? true }, ledger)) return false;
    const c = ledger.customers.find(c => c.id === r.customerId), v = (ledger.vendors || []).find(v => v.id === r.vendorId);
    const total = r.docType === 'expense' ? String(r.amount) : documentTotal(r).totalDecimal;
    const haystack = [r.number, c?.name, c?.country, v?.name, v?.country, r.vendor, total, r.currency, r.status, r.docType, r.issueDate, r.date, ...(r.tags || []), ...(r.items || []).map(i => i.description)].join(' ').toLocaleLowerCase();
    return !query || haystack.includes(query);
  }).sort((a, b) => (b.issueDate || b.date || '').localeCompare(a.issueDate || a.date || '') || a.number.localeCompare(b.number));
}
export function searchRecords(ledger, query) {
  const q = String(query || '').trim().toLocaleLowerCase();
  if (!q) return [];
  const groups = { documents: ledger.documents, customers: ledger.customers, vendors: ledger.vendors || [], products: ledger.products || [], payments: ledger.payments, expenses: ledger.expenses || [] };
  return Object.entries(groups).flatMap(([collection, rows]) => rows.filter(r => !r.deletedAt && JSON.stringify([r.number, r.name, r.reference, r.date, r.currency, r.amount, r.sku, r.email, r.country, r.category, r.vendor, r.items]).toLocaleLowerCase().includes(q)).map(r => ({ collection, id: r.id, label: r.number || r.name || r.reference || r.id, record: r }))).slice(0, 100);
}
export function reportRows(report) {
  return [['Currency', 'Invoiced', 'Collected', 'Outstanding', 'Overdue', 'Expenses', 'Tax', 'WHT', 'Net operating'],
    ...report.currencies.map(c => [c.currency, ...['invoiced', 'collected', 'outstanding', 'overdue', 'expenses', 'tax', 'wht', 'netOperating'].map(k => minorDecimal(c[k], c.currency))]),
    ['Base ' + report.baseCurrency, ...['invoiced', 'collected', 'outstanding', 'overdue', 'expenses', 'tax', 'wht', 'netOperating'].map(k => minorDecimal(report.base[k], report.baseCurrency))]];
}

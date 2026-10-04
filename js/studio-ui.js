/** Product workflows extend the approved shell without a second business DB. */
import * as ledgerCommands from './ledger.js';
import { DOCUMENT_TYPES, DOCUMENT_STATES, newDocument, documentTotal, isLocked, balanceOf, conversionTargets } from './ledger.js';
import { canonicalLedger, buildReport, reportRows, searchRecords, vaultRecords } from './insights.js';
import { canonicalDocument, exportDocument, downloadFile, bulkBundle, xlsxRows, EXPORT_FORMATS } from './exports.js';
import { documentHtml, templateOptions, TEMPLATE_PRESETS, escapeHtml as e } from './templates.js';
import { minorDecimal, formatMoney, toMinor } from './money.js';
import { repos } from './repositories.js';
import { createBackup, saveToRotation } from './backup.js';

const routes = { invoices: 'invoice', quotes: 'quotation', proforma: 'proforma', orders: 'sales_order', delivery: 'delivery_note', receipts: 'receipt', credits: 'credit_note', debits: 'debit_note' };
const routeOf = type => Object.keys(routes).find(key => routes[key] === type) || 'vault';
const currencies = ['NGN', 'USD', 'GBP', 'CAD', 'EUR', 'AUD', 'JPY', 'KWD', 'ZAR'];
const date = () => new Date().toISOString().slice(0, 10);
const button = (label, action, attributes = '', tone = '') => `<button class="btn ${tone}" data-studio="${action}" ${attributes}>${e(label)}</button>`;
const select = (label, name, value, options) => `<div class="field"><label for="studio-${name}">${e(label)}</label><select id="studio-${name}" name="${e(name)}">${options.map(option => { const [key, title] = Array.isArray(option) ? option : [option, option]; return `<option value="${e(key)}" ${key === value ? 'selected' : ''}>${e(title)}</option>`; }).join('')}</select></div>`;
const table = (heads, rows) => `<div class="table-wrap"><table class="data-table"><thead><tr>${heads.map(h => `<th>${e(h)}</th>`).join('')}</tr></thead><tbody>${rows.length ? rows.join('') : `<tr><td colspan="${heads.length}"><div class="empty">No records match.</div></td></tr>`}</tbody></table></div>`;
export function createStudioUI(ctx) {
  const state = () => ctx.state();
  const ledger = () => ({ ...canonicalLedger(state()), bankAccounts: state().bankAccounts || [] });
  const filters = {};
  let selected = new Set(); let editorDraft = null; let editorType = 'invoice'; let undoDraft = null; let saving = false; let saveTimer = null; let editorGeneration = 0; let lastExport = null;
  let draftSave = Promise.resolve();
  function persistDraft(draft) {
    const snapshot = structuredClone(draft);
    draftSave = draftSave.catch(() => {}).then(async () => {
      if (editorDraft?.id === snapshot.id && editorDraft.revision != null) snapshot.revision = editorDraft.revision;
      const saved = await ledgerCommands.saveDraft(snapshot);
      if (editorDraft?.id === saved.id) editorDraft.revision = saved.revision;
      return saved;
    });
    return draftSave;
  }
  const template = () => templateOptions(state().settings.templateOptions || { id: state().settings.template });
  const field = ctx.field;
  const person = id => state().customers.find(c => c.id === id)?.name || 'Unknown customer';
  const money = (minor, currency) => formatMoney(minorDecimal(minor, currency), currency);
  const accountOptions = doc => {
    const accounts = state().bankAccounts.filter(a => !a.deletedAt && a.currency === doc.currency);
    return [['', 'No payment account'], ...accounts.map(a => [a.id, `${a.label} — ${a.bank}`]), ...(doc.paymentAccountId && !accounts.some(a => a.id === doc.paymentAccountId) ? [[doc.paymentAccountId, 'Selected account unavailable — choose another']] : [])];
  };
  const model = document => {
    const source = { ...document, docType: document.docType || 'invoice' };
    if (source.id === 'guest') {
      const g = state()._guest || {};
      const records = ledger(); records.customers = [{ id: source.customerId, name: g.customer, country: g.country, email: g.email }];
      return canonicalDocument(source, records, { name: g.company || 'Your business', address: g.address || '', email: g.businessEmail || '' }, template());
    }
    const assets = state().settings.documentAssets?.[source.id] || template();
    let account = null;
    try { account = ledgerCommands.paymentAccountFor(source, state().bankAccounts); } catch { /* editor exposes an unavailable selection; issuance rejects it */ }
    return canonicalDocument(source, ledger(), { ...state().business, bankDetails: ledgerCommands.paymentAccountInstructions(account) }, { ...template(), logo: assets.logo || '', stamp: assets.stamp || '' });
  };
  const wrap = (title, subtitle, body, actions = '') => ctx.shell(ctx.pageHead(title, subtitle, actions) + body);
  async function refresh() { await ctx.reload(); ctx.render(); }
  async function command(operation) {
    if (saving) return;
    if (!ctx.cloud.user || ctx.cloud.access?.status !== 'active') throw new Error('Active Studio membership is required.');
    saving = true;
    try { const result = await operation(); await refresh(); return result; } finally { saving = false; }
  }
  function openEditor(id = null, type = 'invoice') {
    const found = id ? ledger().documents.find(d => d.id === id) : null;
    if (found && isLocked(found)) return viewDocument(found);
    editorType = found?.docType || type;
    editorDraft = structuredClone(found || newDocument(type, { customerId: state().customers[0]?.id || '', currency: state().customers[0]?.currency || 'NGN', fxRate: '1', baseCurrency: state().business.baseCurrency || 'NGN', baseFxRate: '1', terms: state().business.paymentTerms || '' }));
    if (editorDraft.paymentAccountId === undefined) { editorDraft.paymentAccountMode = 'auto'; editorDraft.paymentAccountId = ledgerCommands.paymentAccountFor(editorDraft, state().bankAccounts)?.id ?? null; }
    else editorDraft.paymentAccountMode ||= editorDraft.paymentAccountId === null ? 'none' : 'selected';
    state()._editingInvoice = editorDraft; editorGeneration++; undoDraft = null;
    return editorHtml();
  }
  function editorHtml() {
    const d = editorDraft; if (!d) return openEditor();
    const types = DOCUMENT_TYPES[d.docType][0];
    const total = documentTotal(d);
    return wrap(`Create / Edit ${types}`, 'Drafts save on this device. Review and issue from the document view.', `<div class="editor-grid"><div class="card editor-panel"><div class="card-body"><form id="docForm"><div class="field-row-3"><div class="field"><label for="invCustomer">Customer</label><select id="invCustomer">${state().customers.map(c => `<option value="${e(c.id)}" ${c.id === d.customerId ? 'selected' : ''}>${e(c.name)}</option>`).join('')}</select></div>${field('Document number', 'invNumber', d.number)}${field('Issue date', 'invIssue', d.issueDate || d.date || date(), 'date')}</div><div class="field-row-3">${field('Due date', 'invDue', d.dueDate || date(), 'date')}${ctx.selectField('Currency', 'invCurrency', d.currency, currencies)}${field(`FX rate to ${state().business.baseCurrency || 'NGN'}`, 'invFx', d.fxRate || '1', 'number', 'min="0.00000001" step="any"')}</div>${select('Payment account', 'paymentAccountId', d.paymentAccountId || '', accountOptions(d))}<div class="field-row-3">${select('Tax mode', 'taxMode', d.taxMode || 'exclusive', ['exclusive', 'inclusive', 'zero_rated', 'exempt'])}${field('Global tax % (blank line rate inherits)', 'taxRate', d.taxRate || '0', 'number', 'min="0" step="any"')}${field('WHT %', 'whtRate', d.whtRate || '0', 'number', 'min="0" max="100" step="any"')}</div><div class="divider"></div><h3>Items</h3><div class="table-wrap"><table class="items-editor"><thead><tr><th>Description</th><th>Qty</th><th>Unit price</th><th>Tax %</th><th>Discount %</th><th></th></tr></thead><tbody id="invItems">${(d.items || []).map(line => `<tr data-item="${e(line.id)}"><td><input aria-label="Item description" data-ifield="description" value="${e(line.description)}"></td><td><input aria-label="Item quantity" data-ifield="qty" type="number" step="any" min="0.001" value="${e(line.qty)}"></td><td><input aria-label="Item unit price" data-ifield="price" type="number" min="0" step="any" value="${e(line.price)}"></td><td><input aria-label="Item tax rate" data-ifield="tax" type="number" min="0" step="any" value="${e(line.tax ?? '')}"></td><td><input aria-label="Item discount" data-ifield="discountPercent" type="number" min="0" max="100" step="any" value="${e(line.discountPercent || 0)}"></td><td>${button('Remove', 'removeLine', `data-id="${e(line.id)}"`)}</td></tr>`).join('')}</tbody></table></div>${button('+ Add item', 'addLine', '', 'soft mt12')}<div class="editor-summary" id="editorSummary"><span>Total</span><b>${money(total.totalMinor, d.currency)}</b></div><div class="field-row">${field('Notes', 'invNotes', d.notes || '')}${field('Terms', 'invTerms', d.terms || '')}</div><p id="draftStatus" role="status" class="small muted">Draft not yet saved.</p></form></div></div><aside class="preview-panel"><div class="card"><div class="card-head"><h3>Live Preview</h3></div><div class="card-body" id="invoicePreview">${documentHtml(model(d))}</div></div></aside></div>`, `<button class="btn" data-route="${routeOf(editorType)}">Cancel</button>${button('Undo local edit', 'undoDraft')}${button('Download', 'exportDraft')}<button class="btn primary" data-action="saveInvoice">Save ${e(types)}</button>`);
  }
  function updateEditor(inputEvent) {
    if (!editorDraft || !document.querySelector('#docForm')) return;
    undoDraft ||= structuredClone(editorDraft);
    const previousCurrency = editorDraft.currency;
    editorDraft.paymentAccountId = document.querySelector('[name=paymentAccountId]')?.value || null;
    if (inputEvent?.target?.name === 'paymentAccountId') editorDraft.paymentAccountMode = editorDraft.paymentAccountId ? 'selected' : 'none';
    const read = name => document.querySelector(`[name="${name}"]`)?.value;
    editorDraft.customerId = document.querySelector('#invCustomer').value;
    for (const [key, name] of [['number', 'invNumber'], ['issueDate', 'invIssue'], ['dueDate', 'invDue'], ['currency', 'invCurrency'], ['fxRate', 'invFx'], ['notes', 'invNotes'], ['terms', 'invTerms'], ['taxMode', 'taxMode'], ['taxRate', 'taxRate'], ['whtRate', 'whtRate']]) editorDraft[key] = read(name) ?? editorDraft[key];
    if (previousCurrency !== editorDraft.currency) {
      if (editorDraft.paymentAccountMode !== 'none') { editorDraft.paymentAccountId = ledgerCommands.paymentAccountFor({ ...editorDraft, paymentAccountId: undefined }, state().bankAccounts)?.id ?? null; editorDraft.paymentAccountMode = 'auto'; }
      const options = accountOptions(editorDraft);
      const control = document.querySelector('[name=paymentAccountId]');
      control.innerHTML = options.map(([value, label]) => `<option value="${e(value)}">${e(label)}</option>`).join('');
      control.value = editorDraft.paymentAccountId || '';
    }
    editorDraft.baseCurrency = state().business.baseCurrency || 'NGN'; editorDraft.baseFxRate = editorDraft.fxRate;
    for (const row of document.querySelectorAll('#invItems [data-item]')) {
      const line = editorDraft.items.find(l => l.id === row.dataset.item);
      for (const input of row.querySelectorAll('[data-ifield]')) {
        if (input.dataset.ifield === 'tax' && input.value === '') delete line.tax; else line[input.dataset.ifield] = input.value;
      }
    }
    try {
      const total = documentTotal(editorDraft);
      document.querySelector('#editorSummary').innerHTML = `<span>Total</span><b>${money(total.totalMinor, editorDraft.currency)}</b>`;
      document.querySelector('#invoicePreview').innerHTML = documentHtml(model(editorDraft));
      document.querySelector('#draftStatus').textContent = 'Unsaved changes';
      clearTimeout(saveTimer); const generation = editorGeneration;
      saveTimer = setTimeout(async () => {
        if (generation !== editorGeneration || !document.querySelector('#docForm')) return;
        try { ledgerCommands.validateDocument(editorDraft); await persistDraft(editorDraft); if (generation !== editorGeneration) return; await ctx.reload(); const status = document.querySelector('#draftStatus'); if (status) status.textContent = 'Draft saved locally'; }
        catch (error) { const status = document.querySelector('#draftStatus'); if (status) status.textContent = 'Not saved: ' + error.message; }
      }, 800);
    } catch (error) { document.querySelector('#draftStatus').textContent = error.message; }
  }
  function viewDocument(d) {
    editorGeneration++; clearTimeout(saveTimer);
    const b = d.docType === 'invoice' ? balanceOf(ledger(), d.id) : null;
    const controlled = ['receipt', 'credit_note', 'debit_note', 'write_off'].includes(d.docType);
    const actions = [button('Export', 'export', `data-id="${e(d.id)}"`), button('Print', 'print', `data-id="${e(d.id)}"`)];
    if (!controlled) actions.push(button('Clone', 'clone', `data-id="${e(d.id)}"`));
    if (isLocked(d) && !controlled) actions.push(button('Create revision', 'revise', `data-id="${e(d.id)}"`)); else if (!isLocked(d)) actions.push(button('Edit draft', 'edit', `data-id="${e(d.id)}"`));
    const transitions = { draft: ledgerCommands.approvalWorkflow(state().settings) === 'off' ? ['issued', 'pending_review'] : ['pending_review'], pending_review: ['approved', 'draft'], approved: ['issued', 'draft'] };
    for (const next of !controlled ? transitions[d.status || 'draft'] || [] : []) actions.push(button(next.replaceAll('_', ' '), 'transition', `data-id="${e(d.id)}" data-next="${next}"`));
    if (isLocked(d) && !['voided', 'archived'].includes(d.status)) actions.push(button('Archive', 'transition', `data-id="${e(d.id)}" data-next="archived"`));
    if (['issued', 'sent', 'overdue'].includes(d.status)) actions.push(button('Void', 'void', `data-id="${e(d.id)}"`));
    if (d.status === 'issued') actions.push(button('Mark sent', 'transition', `data-id="${e(d.id)}" data-next="sent"`));
    for (const target of conversionTargets(d)) actions.push(button(`Convert to ${DOCUMENT_TYPES[target][0]}`, 'convert', `data-id="${e(d.id)}" data-type="${target}"`));
    if (d.docType === 'invoice' && isLocked(d) && !['voided', 'archived'].includes(d.status)) for (const type of ['credit_note', 'debit_note', 'write_off']) actions.push(button(DOCUMENT_TYPES[type][0], 'correction', `data-id="${e(d.id)}" data-type="${type}"`));
    return wrap(`${DOCUMENT_TYPES[d.docType]?.[0] || 'Document'} ${d.number}`, `${isLocked(d) ? 'Issued content is locked. ' : ''}${d.sourceId ? 'Linked source: ' + d.sourceId : ''}`, `<div class="card card-pad">${b ? `<p>Balance: <b>${money(b.balanceMinor, d.currency)}</b> · ${e(b.status)}</p>` : ''}${documentHtml(model(d))}</div><div class="card card-pad mt16"><h3>Revision history</h3>${d.revisionOf ? `<p>Revision of ${e(d.revisionOf)}</p>` : ''}${d.reissuedAs ? `<p>Reissued as ${e(d.reissuedAs)}</p>` : ''}${(d.history || []).map(h => `<p>${e(h.at)} · ${e(h.action)} · ${e(h.reason)}</p>`).join('') || '<p>No recorded changes.</p>'}</div>`, actions.join(''));
  }
  function filterControls(key, types = false) {
    const f = filters[key] || {};
    return `<form class="studio-filters" data-filter-form="${key}">${field('Search', 'query', f.query || '')}${field('From', 'from', f.from || '', 'date')}${field('To', 'to', f.to || '', 'date')}${select('Currency', 'currency', f.currency || '', [['', 'All currencies'], ...currencies])}${select('Status', 'status', f.status || '', [['', 'All statuses'], ...DOCUMENT_STATES])}${select('Customer', 'customerId', f.customerId || '', [['', 'All customers'], ...state().customers.map(c => [c.id, c.name])])}${types ? select('Document type', 'docType', f.docType || '', [['', 'All types'], ...Object.entries(DOCUMENT_TYPES).map(([id, [name]]) => [id, name])]) : ''}${select('Sort', 'sort', f.sort || 'date', ['date', 'number', 'amount'])}<button class="btn" type="submit">Apply filters</button></form>`;
  }
  function documentsPage(route) {
    const type = routes[route], f = filters[route] || {};
    let docs = vaultRecords(ledger(), { ...f, includeSamples: true, docType: type });
    if (f.sort === 'number') docs.sort((a, b) => a.number.localeCompare(b.number));
    if (f.sort === 'amount') docs.sort((a, b) => documentTotal(b).totalMinor - documentTotal(a).totalMinor);
    const rows = docs.map(d => `<tr><td><button class="table-link btn ghost" data-studio="${isLocked(d) ? 'view' : 'edit'}" data-id="${e(d.id)}" ${type === 'invoice' ? `data-edit-invoice="${e(d.id)}"` : ''}>${e(d.number)}</button></td><td>${e(person(d.customerId))}</td><td>${e(d.issueDate || d.date)}</td><td>${e(d.currency || '')}</td><td>${d.currency ? money(documentTotal(d).totalMinor, d.currency) : '—'}</td><td><span class="status">${e(type === 'invoice' ? balanceOf(ledger(), d.id).status : d.status || 'draft')}</span>${d.sample ? ' <span class="chip">Example</span>' : ''}</td><td>${button('Open', 'view', `data-id="${e(d.id)}"`)}</td></tr>`);
    const newButton = type === 'invoice' ? '<button class="btn primary" data-action="newInvoice">+ New Invoice</button>' : type === 'receipt' ? button('Create receipt from payment', 'receipt') : type === 'credit_note' || type === 'debit_note' ? button(`Create ${DOCUMENT_TYPES[type][0]}`, 'correction', `data-type="${type}"`) : button(`+ New ${DOCUMENT_TYPES[type][0]}`, 'newDocument', `data-type="${type}"`);
    return wrap(DOCUMENT_TYPES[type][0] + 's', 'Canonical local records. Example records are labelled and excluded from reports.', `<div class="card"><div class="card-body">${filterControls(route)}</div>${table(['Number', 'Customer', 'Date', 'Currency', 'Amount', 'Status', ''], rows)}</div>`, newButton);
  }
  function reportPage(dashboard = false) {
    const baseCurrency = state().business.baseCurrency || 'NGN', report = buildReport(ledger(), filters.reports || {}, baseCurrency);
    const metrics = [['Total Invoiced', 'invoiced'], ['Collected', 'collected'], ['Outstanding', 'outstanding'], ['Overdue', 'overdue'], ['Expenses', 'expenses'], ['Net operating position', 'netOperating'], ['Tax', 'tax'], ['WHT', 'wht']];
    const mapping = (title, data) => `<div class="card card-pad"><h3>${title}</h3>${Object.entries(data).sort((a, b) => b[1] - a[1]).map(([label, amount]) => { const currency = label.slice(-3); const name = label.slice(0, -4); return `<p>${e(title === 'Top customers' ? person(name) : name)} <b>${money(amount, currency)}</b></p>`; }).join('') || '<p>No activity.</p>'}</div>`;
    return wrap(dashboard ? 'Dashboard' : 'Reports & Analytics', 'Calculated from issued documents, payments and expenses. Examples excluded.', `${dashboard ? '' : `<div class="card card-pad">${filterControls('reports', true)}${select('Vendor', 'reportVendor', filters.reports?.vendorId || '', [['', 'All vendors'], ...state().vendors.map(v => [v.id, v.name])])}${select('Payment status', 'reportPaymentStatus', filters.reports?.paymentStatus || '', [['', 'All payment statuses'], ['paid', 'Paid'], ['partially_paid', 'Partially paid'], ['overdue', 'Overdue']])}</div>`}<div class="grid grid-4 mt16">${metrics.map(([label, key]) => `<div class="card metric-card"><div class="metric-label">${label} (${e(baseCurrency)})</div><div class="metric-value">${money(report.base[key], baseCurrency)}</div></div>`).join('')}</div>${report.missingFx.length ? '<p role="status" class="fx-note">Some records lack an FX snapshot for this base currency. Their original currency totals are available; base totals exclude those records.</p>' : ''}<div class="card mt16">${table(reportRows(report)[0], reportRows(report).slice(1).map(row => `<tr>${row.map(v => `<td>${e(v)}</td>`).join('')}</tr>`))}</div><div class="grid grid-2 mt16">${mapping('Monthly trends', report.trends)}${mapping('Top customers', report.customers)}${mapping('Top products/services', report.products)}${mapping('Vendor spend', report.vendors)}${mapping('Expense categories', report.categories)}${mapping('FX exposure', Object.fromEntries(report.fxExposure.map(x => [`Outstanding ${x.currency}`, x.outstandingMinor])))}</div><div class="card card-pad mt16"><h3>A/R aging</h3>${Object.entries(report.aging).map(([age, data]) => `<p>${e(age)}: ${Object.entries(data).map(([currency, minor]) => money(minor, currency)).join(' · ') || '0'}</p>`).join('')}<h3>Recent payments</h3>${report.recentPayments.map(p => `<p>${e(p.date)} · ${e(person(p.customerId))} · ${e(p.reference)} · ${formatMoney(p.amount, p.currency)}</p>`).join('') || '<p>No payments.</p>'}<h3>Recurring upcoming</h3>${report.upcoming.map(p => `<p>${e(p.name)} · ${e(p.nextDate)} · ${formatMoney(p.amount, p.currency)}</p>`).join('') || '<p>No profiles.</p>'}<h3>Unapplied credit</h3>${Object.entries(report.unapplied).map(([c, amount]) => `<p>${money(amount, c)}</p>`).join('') || '<p>0</p>'}</div>`, dashboard ? '<button class="btn" data-action="newCustomer">+ New Customer</button><button class="btn primary" data-action="newInvoice">+ New Invoice</button>' : ['PDF', 'XLSX', 'CSV', 'JSON'].map(format => button(format, 'exportReport', `data-format="${format}"`)).join(''));
  }
  function vaultPage() {
    const docs = vaultRecords(ledger(), filters.vault || {});
    return wrap('Document Vault', 'Search commercial records, expenses and their source links.', `<div class="card card-pad">${filterControls('vault', true)}<div class="head-actions">${button('Export / ZIP selected', 'bulkExport')}${button('Print selected', 'bulkPrint')}${button('Archive selected', 'bulkArchive')}${button('Tag selected', 'bulkTag')}${button('Select all results', 'selectAll')}</div></div><div class="card mt16">${table(['Select', 'Document', 'Party', 'Date', 'Currency', 'Status', ''], docs.map(d => `<tr><td><input aria-label="Select ${e(d.number)}" type="checkbox" data-select-document="${e(d.id)}" ${selected.has(d.id) ? 'checked' : ''}></td><td>${e(d.number)}</td><td>${e(d.vendor || person(d.customerId))}</td><td>${e(d.issueDate || d.date)}</td><td>${e(d.currency)}</td><td>${e(d.status || '')}</td><td>${button('Open', d.docType === 'expense' ? 'expenseView' : 'view', `data-id="${e(d.id)}"`)}</td></tr>`))}</div>`);
  }
  function paymentForm(invoiceId = '') {
    const records = ledger(), invoice = records.documents.find(d => d.id === invoiceId);
    const invoiceOptions = [['', 'No allocation'], ...records.documents.filter(d => d.docType === 'invoice' && isLocked(d) && !['voided', 'archived'].includes(d.status)).map(d => [d.id, `${d.number} · ${person(d.customerId)} · ${d.currency}`])];
    const body = `<form id="paymentForm">${select('Customer', 'customerId', invoice?.customerId || state().customers[0]?.id, state().customers.map(c => [c.id, c.name]))}<div class="field-row">${field('Amount received', 'amount', '', 'number', 'min="0.001" step="any"')}${ctx.selectField('Currency received', 'currency', invoice?.currency || 'NGN', currencies)}${field('Payment date', 'date', date(), 'date')}</div>${select('Payment method', 'method', 'Bank Transfer', ['Bank Transfer', 'Cash', 'Card', 'Cheque', 'Other'])}${field('Reference', 'reference', '')}${field('FX to base currency', 'baseFxRate', '1', 'number', 'min="0.00000001" step="any"')}<h3>Allocations</h3><p class="small muted">Allocate received currency amounts. Unallocated funds remain customer credit. FX converts received currency to each invoice currency.</p>${[0, 1, 2].map(i => `<div class="field-row-3">${select('Invoice ' + (i + 1), 'invoice' + i, i === 0 ? invoiceId : '', invoiceOptions)}${field('Allocated payment amount', 'allocation' + i, '', 'number', 'min="0" step="any"')}${field('FX to invoice currency', 'fx' + i, '1', 'number', 'min="0.00000001" step="any"')}</div>`).join('')}</form>`;
    ctx.modal('Record Payment', body, button('Record payment & receipt', 'savePayment', '', 'primary')); bind(document);
  }
  function paymentsPage() {
    return wrap('Payments', 'Partial and multiple payments, allocations, unapplied credit, refunds and reversals.', `<div class="card">${table(['Date', 'Customer', 'Amount', 'Method', 'Reference', 'Unapplied', 'Actions'], state().payments.map(p => `<tr><td>${e(p.date)}</td><td>${e(person(p.customerId))}</td><td>${formatMoney(p.amount, p.currency)}</td><td>${e(p.method)}</td><td>${e(p.reference)}</td><td>${money(p.kind ? p.unappliedMinor || 0 : ledgerCommands.unappliedBalance(ledger(), p.id), p.currency)}</td><td>${!p.kind ? button('Receipt', 'paymentReceipt', `data-id="${e(p.id)}"`) + button('Apply credit', 'applyCredit', `data-id="${e(p.id)}"`) + button('Refund', 'refund', `data-id="${e(p.id)}"`) + button('Reverse', 'reverse', `data-id="${e(p.id)}"`) : e(p.kind)}</td></tr>`))}</div>`, button('+ Record Payment', 'payment'));
  }
  function recurringPage() {
    return wrap('Recurring Invoices', 'Client-side catch-up creates draft invoices on open and sync, bounded to 24 occurrences per profile.', `<div class="card">${table(['Profile', 'Customer', 'Currency', 'Amount', 'Next date', 'Frequency', 'Status', ''], state().recurring.map(p => `<tr><td>${e(p.name)}</td><td>${e(person(p.customerId))}</td><td>${e(p.currency)}</td><td>${formatMoney(p.amount, p.currency)}</td><td>${e(p.nextDate)}</td><td>${e(p.frequency)}</td><td>${p.active ? 'Active' : 'Paused'}${p.sample ? ' · Example' : ''}</td><td>${button('Edit', 'recurringEdit', `data-id="${e(p.id)}"`)}${button(p.active ? 'Pause' : 'Resume', 'recurringToggle', `data-id="${e(p.id)}"`)}</td></tr>`))}</div>`, button('+ Recurring Profile', 'recurringEdit') + button('Catch up now', 'catchUp'));
  }
  function recurringForm(record = {}) {
    ctx.modal('Recurring Profile', `<form id="recurringForm">${field('Name', 'name', record.name || '')}${select('Customer', 'customerId', record.customerId || state().customers[0]?.id, state().customers.map(c => [c.id, c.name]))}${ctx.selectField('Currency', 'currency', record.currency || 'NGN', currencies)}${field('Amount', 'amount', record.amount || '', 'number', 'min="0.001" step="any"')}${field('Next date', 'nextDate', record.nextDate || date(), 'date')}${select('Frequency', 'frequency', (record.frequency || 'monthly').toLowerCase(), ['weekly', 'monthly', 'yearly'])}${field('FX to base currency', 'fxRate', record.fxRate || '1', 'number', 'min="0.00000001" step="any"')}<input type="hidden" name="id" value="${e(record.id || '')}"></form>`, button('Save profile', 'saveRecurring', '', 'primary')); bind(document);
  }
  function fiscalPage() {
    return wrap('Fiscal Periods', 'Close then lock periods. Reopening requires a live Super Admin and an immutable audit event.', `<div class="card">${table(['Period', 'Start', 'End', 'Status', 'Actions'], (state().fiscalPeriods || []).map(p => `<tr><td>${e(p.name)}</td><td>${e(p.startDate)}</td><td>${e(p.endDate)}</td><td>${e(p.status)}</td><td>${p.status === 'open' ? button('Close', 'periodClose', `data-id="${e(p.id)}"`) : p.status === 'closed' ? button('Lock', 'periodLock', `data-id="${e(p.id)}"`) : ''}${p.status !== 'open' && ctx.cloud.access?.role === 'super_admin' ? button('Reopen', 'periodReopen', `data-id="${e(p.id)}"`) : ''}</td></tr>`))}</div>`, button('+ Open period', 'periodCreate'));
  }
  function banksPage() {
    return wrap('Bank & Payment Accounts', 'Saved payment instructions by currency.', `<div class="card">${table(['Label', 'Currency', 'Bank', 'Instructions', ''], state().bankAccounts.map(b => `<tr><td>${e(b.label)}</td><td>${e(b.currency)}</td><td>${e(b.bank)}</td><td>${e(b.details)}</td><td>${button('Edit', 'bankEdit', `data-id="${e(b.id)}"`)}</td></tr>`))}</div>`, button('+ Payment account', 'bankEdit'));
  }
  function templatesPage() {
    const t = template();
    if (ctx.cloud.access?.status !== 'active') return `<main class="public-page"><div class="card card-pad"><h1>Document Templates</h1><p>Choose from ten templates when preparing a quick document.</p><div class="template-grid">${TEMPLATE_PRESETS.map(p => `<button class="template-card" data-studio="selectTemplate" data-id="${p.id}"><b>${p.name}</b></button>`).join('')}</div><button class="btn" data-route="quick">Quick Invoice</button><button class="btn" data-route="quickquote">Quick Quotation</button></div></main>`;
    return wrap('Document Templates', 'Ten professional templates. Logo and stamp assets stay on this device.', `<div class="template-grid">${TEMPLATE_PRESETS.map(p => `<button class="template-card ${p.id === t.id ? 'selected' : ''}" data-studio="selectTemplate" data-id="${p.id}"><span class="template-thumb"><span class="tbar" style="background:${p.color}"></span>${'<span class="tline"></span>'.repeat(10)}</span><b>${p.name}</b><span>A4 / Letter</span></button>`).join('')}</div><div class="card card-pad mt16"><form id="templateForm"><div class="field-row-3">${field('Accent', 'color', t.color, 'color')}${select('Font', 'font', t.font, ['Arial', 'Georgia', 'Verdana', 'Times New Roman'])}${select('Page size', 'pageSize', t.pageSize, ['A4', 'Letter'])}</div>${field('Header', 'header', t.header)}${field('Footer', 'footer', t.footer)}${field('Signature', 'signature', t.signature)}${field('Items label', 'itemsLabel', t.labels.items)}${field('Customer label', 'customerLabel', t.labels.customer)}${field('Total label', 'totalLabel', t.labels.total)}<div class="field-row">${['logo', 'stamp'].map(asset => `<div class="field"><label for="asset-${asset}">${asset} image (device-local)</label><input id="asset-${asset}" type="file" accept="image/png,image/jpeg,image/webp" data-asset="${asset}">${button('Clear ' + asset, 'clearAsset', `data-id="${asset}"`)}</div>`).join('')}</div>${Object.entries(t.sections).map(([key, visible]) => `<label class="studio-check"><input type="checkbox" name="section-${key}" ${visible ? 'checked' : ''}> Show ${e(key)}</label>`).join('')}</form>${button('Save template', 'saveTemplate', '', 'primary')}</div>`, '');
  }
  function searchModal(query = '') {
    ctx.modal('Search Studio', `<div class="field"><label for="studio-search">Search records</label><input id="studio-search" value="${e(query)}" autocomplete="off"></div><div id="searchResults" role="status"></div>`, '');
    const input = document.querySelector('#studio-search');
    const update = () => { document.querySelector('#searchResults').innerHTML = searchRecords(ledger(), input.value).map(r => button(`${r.collection}: ${r.label}`, 'searchResult', `data-id="${e(r.id)}" data-collection="${r.collection}"`, 'btn-block')).join('') || '<p>No matching records.</p>'; bind(document.querySelector('#searchResults')); };
    input.oninput = update; update(); input.focus();
  }
  function palette() {
    const publicOnly = ctx.cloud.access?.status !== 'active';
    const commands = publicOnly ? [['Quick Invoice', 'quick'], ['Quick Quotation', 'quickquote'], ['Currency Converter', 'currency'], ['Theme switch', 'theme']] : [['Search', 'search'], ['Create Invoice', 'invoice'], ['Create Quotation', 'quotation'], ['Add Customer', 'customer'], ['Record Payment', 'payment'], ['Reports', 'reports'], ['Sync', 'sync'], ['Backup', 'backup'], ['Theme switch', 'theme']];
    ctx.modal('Command Palette', `<div class="field"><label for="commandQuery">Filter commands</label><input id="commandQuery" autocomplete="off"></div><div id="commandList">${commands.map(([label, action]) => button(label, 'paletteCommand', `data-command="${action}"`, 'btn-block mt8')).join('')}</div>`, ''); bind(document);
    document.querySelector('#commandQuery').oninput = event => { for (const b of document.querySelectorAll('#commandList button')) b.hidden = !b.textContent.toLowerCase().includes(event.target.value.toLowerCase()); };
  }
  function exportModal(doc = null) {
    doc ||= editorDraft || ledger().documents.find(d => d.docType === 'invoice');
    if (!doc) return ctx.toast('Choose a document first.');
    lastExport = structuredClone(doc);
    ctx.modal('Export Document', `<p>Local export of ${e(doc.number)}. No conversion service is required.</p><div class="export-grid">${EXPORT_FORMATS.map(format => `<button class="export-option" data-studio="exportFormat" data-format="${format}"><span class="fileicon">${format}</span><span>${format === 'ZIP' ? 'Download All' : format}</span></button>`).join('')}</div><p id="exportStatus" role="status"></p>`, ''); bind(document);
  }
  function printDocument(doc) {
    const popup = window.open('', '_blank'); if (!popup) throw new Error('Allow the print window to open.');
    popup.document.write(documentHtml(model(doc), { standalone: true })); popup.document.close();
    popup.onload = () => { popup.focus(); popup.print(); }; setTimeout(() => { if (!popup.closed) { popup.focus(); popup.print(); } }, 500);
  }
  async function catchUp() {
    if (ctx.cloud.access?.status !== 'active') return;
    const result = await ledgerCommands.recurringCatchUp(); await ctx.reload();
    if (result.generated.length) ctx.toast(`${result.generated.length} recurring drafts created.`);
    if (result.blocked.length) ctx.toast(result.blocked[0].reason);
    return result;
  }
  function page(route) {
    if (route === 'more') return wrap('More', 'Open any Studio tool.', `<div class="grid grid-2">${ctx.navigation.map(([title, links]) => `<section class="card card-pad"><h3>${e(title)}</h3>${links.map(([route, label]) => `<button class="btn btn-block mt8" data-route="${route}">${e(label)}</button>`).join('')}</section>`).join('')}</div>`);
    if (['customers', 'vendors', 'products', 'expenses'].includes(route)) return recordsPage(route);
    if (routes[route]) return documentsPage(route);
    if (route === 'dashboard') return reportPage(true);
    if (route === 'reports') return reportPage();
    if (route === 'vault') return vaultPage();
    if (route === 'payments') return paymentsPage();
    if (route === 'recurring') return recurringPage();
    if (route === 'templates') return templatesPage();
    if (route === 'fiscal') return fiscalPage();
    if (route === 'banks') return banksPage();
    if (route === 'taxes') return taxesPage();
    if (route === 'invoice-editor') return editorDraft ? editorHtml() : openEditor();
    return null;
  }
  function recordsPage(collection) {
    const f = filters[collection] || {};
    const rows = (state()[collection] || []).filter(r => !r.deletedAt && (!f.query || JSON.stringify([r.name, r.email, r.country, r.sku, r.vendor, r.category]).toLowerCase().includes(f.query.toLowerCase())) && (!f.currency || r.currency === f.currency) && (!f.from || !r.date || r.date >= f.from) && (!f.to || !r.date || r.date <= f.to)).sort((a, b) => f.sort === 'amount' ? Number(b.amount || b.price || 0) - Number(a.amount || a.price || 0) : String(a.name || a.date || '').localeCompare(String(b.name || b.date || '')));
    const action = { customers: 'newCustomer', vendors: 'newVendor', products: 'newProduct', expenses: 'newExpense' }[collection];
    return wrap(collection[0].toUpperCase() + collection.slice(1), 'Saved local records. Filter, inspect, edit or clone a record.', `<div class="card card-pad">${filterControls(collection)}</div><div class="card mt16">${table(['Name / Date', 'Contact / Category', 'Currency', 'Amount / Status', 'Actions'], rows.map(r => `<tr><td>${e(r.name || r.date)}${r.sample ? ' <span class="chip">Example</span>' : ''}</td><td>${e(r.email || r.category || r.sku || '')}</td><td>${e(r.currency)}</td><td>${r.amount != null || r.price != null ? formatMoney(r.amount ?? r.price, r.currency) : e(r.status || 'Active')}</td><td>${button('Details', 'recordView', `data-collection="${collection}" data-id="${e(r.id)}"`)}${button('Edit', 'recordEdit', `data-collection="${collection}" data-id="${e(r.id)}"`)}${button('Clone', 'recordClone', `data-collection="${collection}" data-id="${e(r.id)}"`)}</td></tr>`))}</div>`, `<button class="btn primary" data-action="${action}">+ New ${e(collection === 'customers' ? 'Customer' : collection === 'vendors' ? 'Vendor' : collection === 'products' ? 'Product / Service' : 'Expense')}</button>`);
  }
  function recordForm(collection, record = {}, clone = false) {
    const fields = collection === 'expenses' ? [['Date', 'date', 'date'], ['Vendor', 'vendor'], ['Category', 'category'], ['Amount', 'amount', 'number'], ['FX to base', 'baseFxRate', 'number']] : [['Name', 'name'], ['Email', 'email', 'email'], ['Country', 'country'], ...(collection === 'products' ? [['SKU', 'sku'], ['Price', 'price', 'number'], ['Type', 'type']] : [['Address', 'address'], ['Phone', 'phone']])];
    ctx.modal('Edit ' + collection, `<form id="recordForm" data-collection="${collection}" data-source="${e(clone ? '' : record.id || '')}">${fields.map(([label, key, type]) => field(label, key, record[key] || (key === 'date' ? date() : ''), type || 'text')).join('')}${ctx.selectField('Currency', 'currency', record.currency || 'NGN', currencies)}</form>`, button('Save record', 'saveRecord', '', 'primary')); bind(document);
  }
  function taxesPage() {
    return wrap('Tax Definitions', 'Saved VAT, WHT, custom, zero-rated and exempt rates. Select tax mode and rates in each document.', `<div class="card">${table(['Name', 'Rate %', 'Type', 'Jurisdiction', ''], state().taxes.map(t => `<tr><td>${e(t.name)}</td><td>${e(t.rate)}</td><td>${e(t.type)}</td><td>${e(t.jurisdiction)}</td><td>${button('Edit', 'taxEdit', `data-id="${e(t.id)}"`)}</td></tr>`))}</div>`, button('+ Tax definition', 'taxEdit'));
  }
  function show(html) { document.querySelector('#app').innerHTML = html; ctx.bind(); }
  function values(formId) {
    const form = document.getElementById(formId); if (!form) throw new Error('Form is no longer open.');
    if (!form.reportValidity()) throw new Error('Complete the required fields.');
    return Object.fromEntries(new FormData(form));
  }
  function closeDialogs() { document.querySelectorAll('.modal-backdrop').forEach(d => d.remove()); }
  function reasonModal(title, action, id, extra = '', type = '') {
    ctx.modal(title, `<form id="adjustmentForm">${field('Reason', 'reason', '', 'text', 'required')}${extra}<input type="hidden" name="id" value="${e(id)}"><input type="hidden" name="type" value="${e(type)}"></form>`, button(title, action, '', 'primary')); bind(document);
  }
  async function handle(action, data) {
    const doc = ledger().documents.find(d => d.id === data.id);
    if (['recordEdit', 'recordClone', 'recordView'].includes(action)) {
      const record = state()[data.collection]?.find(r => r.id === data.id); if (!record) throw new Error('Record not found.');
      if (action === 'recordView') { ctx.modal('Record details', `<dl>${Object.entries(record).filter(([key]) => !key.startsWith('_') && !['lastSyncedSnapshot'].includes(key)).map(([key, value]) => `<dt>${e(key)}</dt><dd>${e(typeof value === 'object' ? JSON.stringify(value) : value)}</dd>`).join('')}</dl>`, ''); return; }
      return recordForm(data.collection, record, action === 'recordClone');
    }
    if (action === 'saveRecord') {
      const form = document.querySelector('#recordForm'), collection = form.dataset.collection, f = values('recordForm');
      const old = state()[collection]?.find(r => r.id === form.dataset.source) || {};
      if (collection === 'expenses') { ledgerCommands.assertOpenPeriod(state().fiscalPeriods, f.date); if (toMinor(f.amount, f.currency) <= 0) throw new Error('A positive amount is required.'); }
      else if (!f.name.trim()) throw new Error('Name is required.');
      const record = { ...old, ...f, id: old.id || crypto.randomUUID(), sample: false, baseCurrency: state().business.baseCurrency };
      if (collection === 'expenses') await command(() => ledgerCommands.commitCommand((_l, put) => put('expenses', record)));
      else await repos[collection].put(record, { intent: 'upsert' }); closeDialogs(); await refresh(); return;
    }
    if (action === 'applyCredit') {
      const p = state().payments.find(p => p.id === data.id);
      ctx.modal('Apply unapplied credit', `<form id="creditAllocationForm">${select('Invoice', 'invoiceId', '', ledger().documents.filter(d => d.docType === 'invoice' && d.customerId === p.customerId && isLocked(d) && !['voided', 'archived'].includes(d.status)).map(d => [d.id, d.number]))}${field(`Amount (${p.currency})`, 'amount', '', 'number', 'required min="0.001" step="any"')}${field('FX to invoice currency', 'fxRate', '1', 'number', 'min="0.00000001" step="any"')}<input type="hidden" name="paymentId" value="${e(p.id)}"></form>`, button('Apply credit', 'saveCreditAllocation')); bind(document); return;
    }
    if (action === 'saveCreditAllocation') { const f = values('creditAllocationForm'); await command(() => ledgerCommands.applyUnapplied(f.paymentId, f)); closeDialogs(); return; }
    if (action === 'view') return show(viewDocument(doc));
    if (action === 'edit') return show(openEditor(data.id));
    if (action === 'newDocument') return show(openEditor(null, data.type));
    if (action === 'export') return exportModal(doc);
    if (action === 'print') return printDocument(doc);
    if (action === 'exportDraft') { updateEditor(); return exportModal(editorDraft); }
    if (action === 'addLine' || action === 'removeLine') {
      updateEditor(); if (action === 'addLine') editorDraft.items.push({ id: crypto.randomUUID(), description: '', qty: '1', price: '0' }); else editorDraft.items = editorDraft.items.filter(l => l.id !== data.id);
      return show(editorHtml());
    }
    if (action === 'undoDraft') { if (undoDraft && !isLocked(editorDraft)) { editorDraft = undoDraft; undoDraft = null; clearTimeout(saveTimer); state()._editingInvoice = editorDraft; show(editorHtml()); } return; }
    if (action === 'clone' || action === 'revise') { const next = await command(() => ledgerCommands.cloneDocument(data.id, { revision: action === 'revise' })); return show(openEditor(next.id)); }
    if (action === 'transition') { if (data.next === 'issued') { state().settings.documentAssets ||= {}; state().settings.documentAssets[data.id] = { logo: template().logo, stamp: template().stamp }; await repos.appSettings.set('settings', state().settings); } await command(() => ledgerCommands.transitionDocument(data.id, data.next, { business: state().business, template: { ...template(), logo: '', stamp: '' } })); return show(viewDocument(ledger().documents.find(d => d.id === data.id))); }
    if (action === 'void') return reasonModal('Void document', 'saveVoid', data.id);
    if (action === 'saveVoid') { const f = values('adjustmentForm'); await command(() => ledgerCommands.transitionDocument(f.id, 'voided', { reason: f.reason })); closeDialogs(); return; }
    if (action === 'convert') { const next = await command(() => ledgerCommands.convertDocument(data.id, data.type)); return show(openEditor(next.id)); }
    if (action === 'payment') return paymentForm(data.id || '');
    if (action === 'savePayment') {
      const f = values('paymentForm'); f.id = document.querySelector('#paymentForm').dataset.commandId ||= crypto.randomUUID();
      f.allocations = [0, 1, 2].filter(i => f['invoice' + i] && Number(f['allocation' + i]) > 0).map(i => ({ invoiceId: f['invoice' + i], amount: f['allocation' + i], fxRate: f['fx' + i] }));
      const payment = await command(() => ledgerCommands.recordPayment({ ...f, business: state().business, baseCurrency: state().business.baseCurrency })); closeDialogs(); ctx.toast(`Payment saved. Unapplied: ${money(payment.unappliedMinor, payment.currency)}`); return;
    }
    if (action === 'paymentReceipt') { const receipt = await command(() => ledgerCommands.createReceipt(data.id)); return show(viewDocument(receipt)); }
    if (action === 'receipt') { ctx.modal('Create Receipt', select('Payment', 'receiptPayment', state().payments[0]?.id, state().payments.filter(p => !p.kind).map(p => [p.id, `${p.date} ${p.reference || p.id}`])), button('Create receipt', 'saveReceipt')); bind(document); return; }
    if (action === 'saveReceipt') return handle('paymentReceipt', { id: document.querySelector('[name=receiptPayment]').value });
    if (action === 'refund' || action === 'reverse') { const p = state().payments.find(p => p.id === data.id); return reasonModal(action === 'refund' ? 'Refund payment' : 'Reverse payment', 'savePaymentAdjustment', p.id, field('Posting date', 'date', date(), 'date', 'required') + (action === 'refund' ? field(`Refund amount (${p.currency})`, 'amount', '', 'number', 'required min="0.001" step="any"') : ''), action === 'refund' ? 'refund' : 'reversal'); }
    if (action === 'savePaymentAdjustment') { const f = values('adjustmentForm'); await command(() => ledgerCommands.adjustPayment(f.id, { kind: f.type, amount: f.amount, reason: f.reason, date: f.date })); closeDialogs(); return; }
    if (action === 'correction') {
      const invoiceId = data.id || ledger().documents.find(d => d.docType === 'invoice' && isLocked(d) && !d.sample)?.id;
      const invoice = ledger().documents.find(d => d.id === invoiceId); if (!invoice) throw new Error('Issue an invoice first.');
      return reasonModal(DOCUMENT_TYPES[data.type][0], 'saveCorrection', invoiceId, field('Posting date', 'date', date(), 'date', 'required') + field(`Amount (${invoice.currency})`, 'amount', '', 'number', 'required min="0.001" step="any"'), data.type);
    }
    if (action === 'saveCorrection') { const f = values('adjustmentForm'); const result = await command(() => ledgerCommands.correctionDocument(f.id, { type: f.type, amount: f.amount, reason: f.reason, date: f.date })); closeDialogs(); return show(viewDocument(result)); }
    if (action === 'exportFormat') {
      const status = document.getElementById('exportStatus'); status.textContent = 'Preparing export…';
      const buttons = document.querySelectorAll('[data-studio=exportFormat]'); buttons.forEach(b => b.disabled = true);
      try { const result = await exportDocument(model(lastExport), data.format); downloadFile(result); status.textContent = `Downloaded ${result.name}`; }
      catch (error) { status.textContent = 'Export failed: ' + error.message; throw error; }
      finally { buttons.forEach(b => b.disabled = false); } return;
    }
    if (action === 'exportReport') {
      const report = buildReport(ledger(), filters.reports || {}, state().business.baseCurrency), rows = reportRows(report);
      if (data.format === 'JSON') return downloadFile({ name: 'NTK-Report.json', mime: 'application/json', bytes: new TextEncoder().encode(JSON.stringify(report, null, 2)) });
      if (data.format === 'XLSX') return downloadFile({ name: 'NTK-Report.xlsx', mime: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', bytes: await xlsxRows(rows, 'Reports') });
      if (data.format === 'CSV') return downloadFile({ name: 'NTK-Report.csv', mime: 'text/csv', bytes: new TextEncoder().encode(rows.map(r => r.map(v => '"' + String(v).replaceAll('"', '""') + '"').join(',')).join('\r\n')) });
      const reportModel = { ...model(newDocument('invoice', { number: 'REPORT-' + date(), customerId: '', currency: report.baseCurrency })), title: 'Business Report', customer: { name: 'All selected records' }, lines: rows.slice(1).map(r => ({ description: r.join(' | '), qty: '', unitPriceMinor: 0, taxMinor: 0, amountMinor: 0 })), totals: { subtotalMinor: report.base.invoiced, taxMinor: report.base.tax, withholdingMinor: report.base.wht, totalMinor: report.base.outstanding }, template: { ...template(), labels: { ...template().labels, total: 'Outstanding' } } };
      return downloadFile(await exportDocument(reportModel, 'PDF'));
    }
    if (action === 'selectAll') { selected = new Set(vaultRecords(ledger(), filters.vault || {}).filter(d => d.docType !== 'expense').map(d => d.id)); return ctx.render(); }
    if (action.startsWith('bulk')) {
      const records = ledger().documents.filter(d => selected.has(d.id)); if (!records.length) throw new Error('Select commercial documents first.');
      if (action === 'bulkExport') return downloadFile(await bulkBundle(records.map(model)));
      if (action === 'bulkPrint') { const popup = window.open('', '_blank'); if (!popup) throw new Error('Allow print windows.'); popup.document.write(`<!doctype html><meta charset="utf-8"><style>article{break-after:page}</style>${records.map(d => documentHtml(model(d))).join('')}`); popup.document.close(); setTimeout(() => popup.print(), 500); return; }
      if (action === 'bulkArchive') { for (const d of records) if (!isLocked(d) || ['voided', 'archived'].includes(d.status)) throw new Error('Bulk archive accepts issued active documents only.'); for (const d of records) await ledgerCommands.transitionDocument(d.id, 'archived'); await refresh(); return; }
      if (action === 'bulkTag') { ctx.modal('Tag selected records', `<form id="tagForm">${field('Tag', 'tag', '', 'text', 'required maxlength="80"')}${select('Action', 'operation', 'add', [['add', 'Add tag'], ['remove', 'Remove tag']])}</form>`, button('Apply tag change', 'saveTags')); bind(document); return; }
    }
    if (action === 'saveTags') { const f = values('tagForm'), tag = f.tag.trim(); if (!tag || tag.length > 80 || !['add', 'remove'].includes(f.operation)) throw new Error('Choose a valid tag and action.'); await command(() => ledgerCommands.commitCommand((l, put) => { for (const d of l.documents.filter(d => selected.has(d.id))) put('documents', { ...d, tags: f.operation === 'remove' ? (d.tags || []).filter(t => t !== tag) : [...new Set([...(d.tags || []), tag])] }); })); closeDialogs(); return; }
    if (action === 'recurringEdit') return recurringForm(state().recurring.find(p => p.id === data.id));
    if (action === 'saveRecurring') { await command(() => ledgerCommands.saveRecurringProfile(values('recurringForm'))); closeDialogs(); return; }
    if (action === 'recurringToggle') { const p = state().recurring.find(p => p.id === data.id); await command(() => ledgerCommands.saveRecurringProfile({ ...p, frequency: p.frequency.toLowerCase(), active: !p.active })); return; }
    if (action === 'catchUp') { await catchUp(); ctx.render(); return; }
    if (action === 'periodCreate') { ctx.modal('Open fiscal period', `<form id="periodForm">${field('Name', 'name', '', 'text', 'required')}${field('Start date', 'startDate', date(), 'date')}${field('End date', 'endDate', date(), 'date')}</form>`, button('Open period', 'savePeriod')); bind(document); return; }
    if (action === 'savePeriod') { await command(() => ledgerCommands.saveFiscalPeriod(values('periodForm'))); closeDialogs(); return; }
    if (['periodClose', 'periodLock', 'periodReopen'].includes(action)) return reasonModal(action === 'periodReopen' ? 'Reopen period' : action === 'periodLock' ? 'Lock period' : 'Close period', 'savePeriodStatus', data.id, '', action);
    if (action === 'savePeriodStatus') { const f = values('adjustmentForm'); if (f.type === 'periodReopen') await ctx.reopenPeriod(f.id, f.reason); else await command(() => ledgerCommands.closeFiscalPeriod(f.id, f.type === 'periodClose' ? 'closed' : 'locked', f.reason)); closeDialogs(); await refresh(); return; }
    if (action === 'bankEdit') { const b = state().bankAccounts.find(b => b.id === data.id) || {}; ctx.modal('Payment Account', `<form id="bankForm">${field('Label', 'label', b.label || '', 'text', 'required')}${ctx.selectField('Currency', 'currency', b.currency || 'NGN', currencies)}${field('Bank', 'bank', b.bank || '', 'text', 'required')}${field('Payment instructions', 'details', b.details || '', 'text', 'required')}<input type="hidden" name="id" value="${e(b.id || '')}"></form>`, button('Save account', 'saveBank')); bind(document); return; }
    if (action === 'taxEdit') { const t = state().taxes.find(t => t.id === data.id) || {}; ctx.modal('Tax definition', `<form id="taxForm">${field('Name', 'name', t.name || '', 'text', 'required')}${field('Rate %', 'rate', t.rate || '0', 'number', 'min="0" max="100" step="any"')}${select('Type', 'type', t.type || 'VAT', ['VAT', 'WHT', 'Custom', 'Zero-rated', 'Exempt'])}${field('Jurisdiction', 'jurisdiction', t.jurisdiction || '')}<input type="hidden" name="id" value="${e(t.id || '')}"></form>`, button('Save tax', 'saveTax')); bind(document); return; }
    if (action === 'saveTax') { const f = values('taxForm'); await repos.taxes.put({ ...f, id: f.id || crypto.randomUUID(), active: true }, { intent: 'upsert' }); closeDialogs(); await refresh(); return; }
    if (action === 'saveBank') { const f = values('bankForm'); const b = { ...f, id: f.id || crypto.randomUUID() }; await repos.bankAccounts.put(b, { intent: 'upsert' }); await refresh(); closeDialogs(); return; }
    if (action === 'selectTemplate') { state().settings.template = data.id; state().settings.templateOptions = templateOptions({ ...template(), id: data.id, ...TEMPLATE_PRESETS.find(t => t.id === data.id) }); await ctx.save(); ctx.render(); return; }
    if (action === 'saveTemplate') { const f = values('templateForm'); const sections = Object.fromEntries(Object.keys(template().sections).map(key => [key, Boolean(f['section-' + key])])); state().settings.templateOptions = templateOptions({ ...template(), ...f, sections, labels: { ...template().labels, items: f.itemsLabel, customer: f.customerLabel, total: f.totalLabel } }); await ctx.save(); ctx.toast('Template saved locally.'); return; }
    if (action === 'clearAsset') { state().settings.templateOptions = { ...template(), [data.id]: '' }; await ctx.save(); ctx.render(); return; }
    if (action === 'searchResult') { closeDialogs(); if (data.collection === 'documents') show(viewDocument(ledger().documents.find(d => d.id === data.id))); else { ctx.go(data.collection); const record = (ledger()[data.collection] || []).find(r => r.id === data.id); ctx.modal('Record details', `<dl>${Object.entries(record || {}).filter(([k]) => !['issuedSnapshot', 'lastSyncedSnapshot'].includes(k)).map(([k, v]) => `<dt>${e(k)}</dt><dd>${e(typeof v === 'object' ? JSON.stringify(v) : v)}</dd>`).join('')}</dl>`, ''); } return; }
    if (action === 'expenseView') { const record = state().expenses.find(r => r.id === data.id); ctx.modal('Expense', `<p>${e(record.date)} · ${e(record.vendor)} · ${e(record.category)} · ${formatMoney(record.amount, record.currency)}</p>`, ''); return; }
    if (action === 'paletteCommand') { closeDialogs(); if (data.command === 'search') return searchModal(); if (['invoice', 'quotation'].includes(data.command)) return show(openEditor(null, data.command)); if (data.command === 'customer') { ctx.go('customers'); document.querySelector('[data-action=newCustomer]')?.click(); return; } if (data.command === 'payment') return paymentForm(); if (data.command === 'sync') { ctx.go('backup'); document.querySelector('[data-action=syncNow]')?.click(); return; } if (data.command === 'theme') { const order = ['system', 'light', 'dark']; localStorage.setItem('ntk-theme', order[(order.indexOf(localStorage.getItem('ntk-theme') || 'system') + 1) % 3]); return ctx.render(); } return ctx.go(data.command); }
    if (action === 'selectiveBackup') { ctx.modal('Selective backup', `<form id="selectiveForm">${['customers', 'vendors', 'products', 'documents', 'payments', 'expenses', 'recurringProfiles', 'taxes', 'bankAccounts', 'fiscalPeriods'].map(c => `<label class="studio-check"><input type="checkbox" name="${c}" checked> ${c}</label>`).join('')}</form><p>Selective restore replaces only included collections. Keep documents and payments together for accounting recovery.</p>`, button('Download backup', 'saveSelective')); bind(document); return; }
    if (action === 'saveSelective') { const collections = Object.keys(values('selectiveForm')); if (!collections.length) throw new Error('Select a collection.'); const backup = await createBackup({ collections, includeGuestDraft: false }); await saveToRotation(backup); downloadFile({ name: 'NTK-Selective-Backup-' + date() + '.json', mime: 'application/json', bytes: new TextEncoder().encode(JSON.stringify(backup, null, 2)) }); closeDialogs(); return; }
  }
  function bind(root = document) {
    const newExpense = root.querySelector('[data-action=newExpense]'); if (newExpense) newExpense.onclick = () => recordForm('expenses');
    for (const b of root.querySelectorAll('[data-studio]')) b.onclick = async event => { event.preventDefault(); try { await handle(b.dataset.studio, b.dataset); } catch (error) { ctx.toast(error.message); } };
    for (const input of root.querySelectorAll('[data-select-document]')) input.onchange = () => { if (input.checked) selected.add(input.dataset.selectDocument); else selected.delete(input.dataset.selectDocument); };
    for (const form of root.querySelectorAll('[data-filter-form]')) form.onsubmit = event => { event.preventDefault(); filters[form.dataset.filterForm] = { ...filters[form.dataset.filterForm], ...Object.fromEntries(new FormData(form)) }; ctx.render(); };
    for (const [name, key] of [['reportVendor', 'vendorId'], ['reportPaymentStatus', 'paymentStatus']]) { const input = root.querySelector(`[name=${name}]`); if (input) input.onchange = () => { filters.reports ||= {}; filters.reports[key] = input.value; ctx.render(); }; }
    for (const input of root.querySelectorAll('#docForm input,#docForm select')) input.oninput = updateEditor;
    const save = root.querySelector('[data-action=saveInvoice]');
    if (save && editorDraft) save.onclick = async () => {
      updateEditor(); clearTimeout(saveTimer); editorGeneration++;
      try { const saved = await command(() => persistDraft(editorDraft)); editorDraft.revision = saved.revision; ctx.toast('Document saved locally.'); ctx.go(routeOf(editorType)); } catch (error) { ctx.toast(error.message); }
    };
    const search = root.querySelector('#globalSearch'); if (search) { search.onkeydown = event => { if (event.key === 'Enter') searchModal(search.value); }; }
    for (const input of root.querySelectorAll('[data-asset]')) input.onchange = async () => {
      const file = input.files[0]; if (!file) return;
      if (!['image/png', 'image/jpeg', 'image/webp'].includes(file.type) || file.size > 1000000) return ctx.toast('Choose a PNG/JPEG/WebP image under 1 MB.');
      const dataUrl = await new Promise((resolve, reject) => { const reader = new FileReader(); reader.onload = () => resolve(reader.result); reader.onerror = reject; reader.readAsDataURL(file); });
      state().settings.templateOptions = { ...template(), [input.dataset.asset]: dataUrl }; await ctx.save(); ctx.toast('Image saved on this device.');
    };
  }
  return { page, bind, editor: openEditor, updateEditor, exportModal, model, printDocument, palette, catchUp, paymentForm, handle, documentHtml: doc => documentHtml(model(doc)), exportCore: async (format, doc) => { try { downloadFile(await exportDocument(model(doc), format)); } catch (error) { ctx.toast(error.message); } } };
}

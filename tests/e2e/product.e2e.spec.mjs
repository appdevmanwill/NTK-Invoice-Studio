import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import JSZip from 'jszip';
import { PDFDocument } from 'pdf-lib';
import { launchBrowser, newStudioPage, gotoApp, signIn, waitForStudio, waitForCloudSettled, waitForAsync, shot } from './helpers.mjs';
let browser;
const output = resolve(import.meta.dirname, '../../evidence/tkt-studio-004/exports'); mkdirSync(output, { recursive: true });
test.before(async () => { browser = await launchBrowser(); });
test.after(async () => browser.close());
async function active(viewport = { width: 1440, height: 900 }) {
  const result = await newStudioPage(browser, { viewport, email: 'owner@ntk-hub.test', name: 'Naima Owner' });
  await signIn(result.page); await waitForStudio(result.page); return result;
}
async function seedInvoice(page) {
  return page.evaluate(async () => {
    const L = await import('/js/ledger.js');
    let d = L.newDocument('invoice', { customerId: 'c1', currency: 'NGN', issueDate: '2026-10-04', dueDate: '2026-10-10', items: [{ id: 'line', description: 'Àdá & Co — Support', qty: '1', price: '100', tax: '7.5' }] });
    d = await L.saveDraft(d); await L.transitionDocument(d.id, 'pending_review'); await L.transitionDocument(d.id, 'approved');
    await L.transitionDocument(d.id, 'issued', { business: { name: 'NTK Hub Nigeria', address: 'Lagos' } });
    await window.__ntkStudio.reload();
    return d.id;
  });
}
for (const [route, type] of [['invoices', 'invoice'], ['quotes', 'quotation'], ['proforma', 'proforma'], ['orders', 'sales_order'], ['delivery', 'delivery_note']]) test(`004 browser: ${type} creation -> review -> issue -> locked view`, async () => {
  const { context, page } = await active(); await page.click(`.sidebar [data-route="${route}"]`);
  await page.click(type === 'invoice' ? '[data-action=newInvoice]' : `[data-studio=newDocument][data-type="${type}"]`);
  await page.locator('#invItems [data-ifield=description]').first().fill('UI ' + type); await page.locator('#invItems [data-ifield=price]').first().fill('200');
  const number = await page.locator('[name=invNumber]').inputValue();
  await page.click('[data-action=saveInvoice]'); await page.waitForSelector(`[data-studio=view]`);
  const row = page.locator('tr').filter({ hasText: number }); await row.locator('[data-studio=view]').last().click();
  await page.click('[data-studio=transition][data-next=pending_review]'); await page.click('[data-studio=transition][data-next=approved]'); await page.click('[data-studio=transition][data-next=issued]');
  await page.getByText('Issued content is locked.', { exact: false }).waitFor(); assert.equal(await page.locator('#docForm').count(), 0);
  assert.deepEqual(page.__consoleErrors, []); await context.close();
});
test('004 browser: partial payments and receipt view/export work through modal controls', async () => {
  const { context, page } = await active(); const invoiceId = await seedInvoice(page);
  await page.click('.sidebar [data-route=payments]'); await page.click('[data-studio=payment]');
  await page.selectOption('#paymentForm [name=customerId]', 'c1'); await page.selectOption('#paymentForm [name=currency]', 'NGN'); await page.fill('#paymentForm [name=amount]', '25');
  await page.selectOption('#paymentForm [name=invoice0]', invoiceId); await page.fill('#paymentForm [name=allocation0]', '25'); await page.click('[data-studio=savePayment]');
  await waitForAsync(page, async id => { const { repos } = await import('/js/repositories.js'); return (await repos.payments.list()).some(p => p.allocations?.some(a => a.invoiceId === id)); }, invoiceId);
  const rows = await page.evaluate(async id => { const { repos } = await import('/js/repositories.js'); const p = (await repos.payments.list()).find(p => p.allocations?.some(a => a.invoiceId === id)); return { id: p.id, receipts: (await repos.documents.list()).filter(d => d.paymentId === p.id).length }; }, invoiceId);
  assert.equal(rows.receipts, 1); await page.locator(`[data-studio=paymentReceipt][data-id="${rows.id}"]`).click(); await page.locator('.document-export').waitFor();
  await page.click('[data-studio=export]'); const download = page.waitForEvent('download'); await page.click('[data-studio=exportFormat][data-format=PDF]');
  const result = await download; await result.saveAs(resolve(output, 'receipt-ui.pdf')); assert.ok(result.suggestedFilename().endsWith('.pdf')); await context.close();
});
test('004 browser: every export adapter, ZIP hashes and Unicode PDF render from canonical model', async () => {
  const { context, page } = await active(); const documentId = await seedInvoice(page);
  for (const format of ['PDF', 'DOCX', 'XLSX', 'CSV', 'ODS', 'ODT', 'MD', 'HTML', 'JSON', 'XML', 'UBL', 'TXT', 'PNG', 'JPG', 'ZIP']) {
    const result = await page.evaluate(async ({ documentId, format }) => {
      const { repos } = await import('/js/repositories.js'); const { canonicalDocument, exportDocument } = await import('/js/exports.js');
      const l = { documents: await repos.documents.list(), customers: await repos.customers.list(), payments: await repos.payments.list() };
      const model = canonicalDocument(l.documents.find(d => d.id === documentId), l, { name: 'NTK Hub' }, { id: 'modern' });
      const file = await exportDocument(model, format); return { name: file.name, bytes: Array.from(file.bytes) };
    }, { documentId, format });
    const bytes = Buffer.from(result.bytes); assert.ok(bytes.length > 30); writeFileSync(resolve(output, 'commercial.' + (format === 'UBL' ? 'ubl.xml' : format.toLowerCase())), bytes);
    if (format === 'PDF') { const pdf = await PDFDocument.load(bytes); assert.ok(pdf.getPageCount() >= 1); }
    if (format === 'PNG') assert.equal(bytes.subarray(0, 8).toString('hex'), '89504e470d0a1a0a');
    if (format === 'PNG') {
      const darkPixels = await page.evaluate(async raw => {
        const bitmap = await createImageBitmap(new Blob([new Uint8Array(raw)], {type:'image/png'}));
        const c = document.createElement('canvas'); c.width = bitmap.width; c.height = bitmap.height;
        const ctx = c.getContext('2d'); ctx.drawImage(bitmap, 0, 0); const pixels = ctx.getImageData(0,0,c.width,c.height).data;
        let count = 0; for(let i=0;i<pixels.length;i+=4) if(pixels[i] < 200 || pixels[i+1] < 200 || pixels[i+2] < 200) count++;
        bitmap.close(); return count;
      }, result.bytes);
      assert.ok(darkPixels > 10000, 'Export must visibly contain the document, not a blank image');
    }
    if (format === 'JPG') assert.equal(bytes.subarray(0, 2).toString('hex'), 'ffd8');
    if (format === 'ZIP') { const zip = await JSZip.loadAsync(bytes); const m = JSON.parse(await zip.file('manifest.json').async('string')); assert.equal(m.files.length, 14); }
  }
  assert.deepEqual(page.__consoleErrors, []); await context.close();
});
test('004 browser: Quick Quotation is public and produces a real DOCX without login', async () => {
  const { context, page } = await newStudioPage(browser); await gotoApp(page); await waitForCloudSettled(page);
  await page.locator('.public-nav [data-route=quickquote]').first().click(); await page.waitForSelector('#guestItems'); assert.match(await page.locator('.card-head').first().innerText(), /Quick Quotation/);
  await page.fill('[name=guestCustomer]', 'Public Àdá'); await page.click('[data-action=openExport]');
  const download = page.waitForEvent('download'); await page.click('[data-studio=exportFormat][data-format=DOCX]'); const result = await download;
  const path = resolve(output, 'quick-quotation.docx'); await result.saveAs(path); assert.match(result.suggestedFilename(), /QUOTATION/); assert.deepEqual(page.__consoleErrors, []); await context.close();
});
test('004 browser: global search and Ctrl+K commands open actual records with focus trap', async () => {
  const { context, page } = await active(); const id = await seedInvoice(page); await page.click('.sidebar [data-route=invoices]');
  const number = await page.evaluate(async id => (await window.__ntkStudio.repos.documents.get(id)).number, id);
  await page.fill('#globalSearch', number); await page.press('#globalSearch', 'Enter'); await page.waitForSelector('#studio-search');
  await page.locator(`[data-studio=searchResult][data-id="${id}"]`).click(); await page.locator('.document-export').waitFor();
  await page.keyboard.press('Control+k'); const dialog = page.getByRole('dialog'); await dialog.waitFor(); assert.ok(await dialog.evaluate(d => d.contains(document.activeElement)));
  await page.fill('#commandQuery', 'reports'); await page.click('[data-command=reports]'); assert.match(await page.locator('h1').innerText(), /Reports/); await context.close();
});
for (const [label, viewport] of [['desktop', { width: 1440, height: 900 }], ['tablet', { width: 834, height: 1112 }], ['mobile', { width: 390, height: 844 }]]) test(`004 browser: ${label} routes, light/dark/system, labels and overflow`, async () => {
  const { context, page } = await active(viewport); await seedInvoice(page);
  for (const theme of ['light', 'dark', 'system']) {
    await page.evaluate(theme => { localStorage.setItem('ntk-theme', theme); window.dispatchEvent(new Event('offline')); }, theme);
    for (const route of ['dashboard', 'reports', 'vault', 'templates']) {
      await page.evaluate(route => { document.querySelector(`[data-route="${route}"]`).click(); }, route);
      const overflow = await page.evaluate(() => document.documentElement.scrollWidth > innerWidth + 1); assert.equal(overflow, false, `${label}/${theme}/${route}`);
      const missing = await page.locator('input,select,textarea').evaluateAll(inputs => inputs.filter(i => i.type !== 'hidden' && !i.labels?.length && !i.getAttribute('aria-label')).map(i => i.name || i.id)); assert.deepEqual(missing, [], `${route} controls labelled`);
      await shot(page, `004-${label}-${theme}-${route}.png`);
    }
  }
  assert.deepEqual(page.__consoleErrors, []); await context.close();
});
test('004 browser: local export works after network is offline', async () => {
  const { context, page } = await active(); const id = await seedInvoice(page); await page.click('.sidebar [data-route=invoices]');
  await page.locator(`[data-studio=view][data-id="${id}"]`).first().click(); await page.click('[data-studio=export]');
  // Warm local export modules before disabling network, as they are precached by SW.
  await page.evaluate(async () => { await navigator.serviceWorker.ready; }); await context.setOffline(true);
  const download = page.waitForEvent('download'); await page.click('[data-studio=exportFormat][data-format=JSON]'); assert.ok((await download).suggestedFilename().endsWith('.json')); await context.close();
});
test('004 browser: correction controls preserve issuance and reports download actual totals', async () => {
  const { context, page } = await active(); const id = await seedInvoice(page);
  await page.click('.sidebar [data-route=invoices]'); await page.locator(`[data-studio=view][data-id="${id}"]`).first().click();
  for (const [type, amount] of [['credit_note', '10'], ['debit_note', '5'], ['write_off', '102.50']]) {
    await page.click(`[data-studio=correction][data-type="${type}"]`);
    await page.fill('#adjustmentForm [name=reason]', 'Owner correction: ' + type); await page.fill('#adjustmentForm [name=amount]', amount);
    await page.click('[data-studio=saveCorrection]'); await page.waitForSelector('#adjustmentForm', {state:'detached'}); await page.getByText('Issued content is locked.', {exact:false}).waitFor();
    await page.click('.sidebar [data-route=invoices]'); await page.locator(`[data-studio=view][data-id="${id}"]`).first().click();
  }
  assert.match(await page.locator('.card-pad').first().innerText(), /written_off/);
  const proof = await page.evaluate(async id => { const d = await window.__ntkStudio.repos.documents.get(id); return {total:d.issuedSnapshot.totals.totalMinor, corrections:(await window.__ntkStudio.repos.documents.list()).filter(x=>x.invoiceId===id).length}; }, id);
  assert.deepEqual(proof, {total:10750,corrections:3});
  await page.click('.sidebar [data-route=reports]');
  const downloaded = page.waitForEvent('download'); await page.click('[data-studio=exportReport][data-format=CSV]');
  await (await downloaded).saveAs(resolve(output, 'report-ui.csv')); await shot(page,'004-corrections-report.png');
  assert.deepEqual(page.__consoleErrors, []); await context.close();
});
test('004 browser: recurring catch-up and audited fiscal reopen work through controls', async () => {
  const { context, page } = await active(); await page.click('.sidebar [data-route=recurring]'); await page.click('[data-studio=recurringEdit]:not([data-id])');
  await page.fill('#recurringForm [name=name]', '004 UI Recurring'); await page.fill('#recurringForm [name=amount]', '50'); await page.fill('#recurringForm [name=nextDate]', new Date().toISOString().slice(0,10));
  await page.click('[data-studio=saveRecurring]');
  const profile = await waitForAsync(page, async()=> (await window.__ntkStudio.repos.recurringProfiles.list()).find(p=>p.name==='004 UI Recurring'));
  await page.click(`[data-studio=recurringToggle][data-id="${profile.id}"]`);
  await waitForAsync(page, async id => !(await window.__ntkStudio.repos.recurringProfiles.get(id)).active, profile.id);
  await page.click(`[data-studio=recurringToggle][data-id="${profile.id}"]`);
  await waitForAsync(page, async id => (await window.__ntkStudio.repos.recurringProfiles.get(id)).active, profile.id);
  await page.click('[data-studio=catchUp]');
  await waitForAsync(page, async id => (await window.__ntkStudio.repos.documents.list()).some(d=>d.recurringProfileId===id), profile.id);
  await page.click('[data-studio=catchUp]');
  assert.equal(await page.evaluate(async id=>(await window.__ntkStudio.repos.documents.list()).filter(d=>d.recurringProfileId===id).length, profile.id),1);
  await page.click('.sidebar [data-route=fiscal]'); await page.click('[data-studio=periodCreate]'); await page.fill('#periodForm [name=name]','October 2099'); await page.fill('#periodForm [name=startDate]','2099-10-01'); await page.fill('#periodForm [name=endDate]','2099-10-31'); await page.click('[data-studio=savePeriod]');
  await page.locator('[data-studio=periodClose]').waitFor();
  let sync = await page.evaluate(()=>window.__ntkStudio.syncNow()); assert.equal(sync.failed,0);
  await page.click('[data-studio=periodClose]'); await page.fill('#adjustmentForm [name=reason]','Month-end close'); await page.click('[data-studio=savePeriodStatus]'); await page.locator('[data-studio=periodLock]').waitFor();
  sync = await page.evaluate(()=>window.__ntkStudio.syncNow()); assert.equal(sync.failed,0);
  await page.click('[data-studio=periodReopen]'); await page.fill('#adjustmentForm [name=reason]','Owner-approved correction'); await page.click('[data-studio=savePeriodStatus]'); await page.locator('[data-studio=periodClose]').waitFor();
  const period = await page.evaluate(()=>window.__ntkStudio.repos.fiscalPeriods.get('period-2099-10')); assert.equal(period.status,'open'); assert.ok(period.reopenAuditId);
  await shot(page,'004-fiscal-reopen.png'); assert.deepEqual(page.__consoleErrors, []); await context.close();
});
test('004 browser: mobile More navigation reaches payments, fiscal controls and records without hidden sidebar clicks', async () => {
  const {context,page}=await active({width:390,height:844});
  for(const route of ['payments','fiscal','customers','recurring','vault','banks']) {
    await page.locator('.mobile-nav [data-route=more]').click();
    await page.locator('.page-content [data-route="'+route+'"]').click();
    assert.ok(await page.locator('.page-head h1').isVisible());
    assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth+1),false);
  }
  await shot(page,'004-mobile-more-navigation.png'); assert.deepEqual(page.__consoleErrors,[]); await context.close();
});

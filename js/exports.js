/** One commercial model feeds every local export adapter. */
import { ublXml } from './ubl.js';
export { ublXml } from './ubl.js';
import { documentTotal, DOCUMENT_TYPES, balanceOf } from './ledger.js';
import { toMinor, minorDecimal } from './money.js';
import { documentHtml, templateOptions, escapeHtml } from './templates.js';
export const EXPORT_FORMATS = ['PDF', 'DOCX', 'XLSX', 'CSV', 'ODS', 'ODT', 'MD', 'HTML', 'JSON', 'XML', 'UBL', 'TXT', 'PNG', 'JPG', 'ZIP'];
export const APP_VERSION = '2.2.1';
const textBytes = value => new TextEncoder().encode(value);
const xml = value => escapeHtml(value).replaceAll('&#39;', '&apos;');
const csvCell = value => '"' + String(value ?? '').replace(/^[=+@-]/, "'$&").replaceAll('"', '""') + '"';
export function canonicalDocument(doc, ledger, business = {}, template = {}) {
  const frozen = doc.issuedSnapshot;
  const source = frozen?.document || doc;
  const totals = frozen?.totals || documentTotal(doc);
  const lines = (source.items || []).map((line, index) => ({ description: line.description, qty: String(line.qty), unitPriceMinor: toMinor(line.price, doc.currency), taxMinor: totals.lines?.[index]?.taxMinor || 0, amountMinor: totals.lines?.[index]?.amountMinor || 0 }));
  if (!lines.length) lines.push({ description: source.reason || DOCUMENT_TYPES[doc.docType]?.[0] || 'Document', qty: '1', unitPriceMinor: totals.totalMinor, taxMinor: 0, amountMinor: totals.totalMinor });
  if (doc.docType === 'receipt' && source.allocations?.length) {
    lines.length = 0;
    for (const allocation of source.allocations) {
      const invoice = ledger.documents.find(d => d.id === allocation.invoiceId);
      lines.push({ description: `Payment for ${invoice?.number || allocation.invoiceId}${allocation.currency !== doc.currency ? ` (${allocation.currency} ${minorDecimal(allocation.amountMinor, allocation.currency)} at FX ${allocation.fxRate})` : ''}`, qty: '1', unitPriceMinor: allocation.paymentMinor, taxMinor: 0, amountMinor: allocation.paymentMinor });
    }
    const unapplied = totals.totalMinor - source.allocations.reduce((n, a) => n + a.paymentMinor, 0);
    if (unapplied > 0) lines.push({ description: 'Unapplied customer credit', qty: '1', unitPriceMinor: unapplied, taxMinor: 0, amountMinor: unapplied });
  }
  const customer = frozen?.customer || ledger.customers.find(c => c.id === doc.customerId) || { name: 'Guest Customer' };
  const accounts = (ledger.bankAccounts || []).filter(a => a.currency === doc.currency && !a.deletedAt);
  return { schema: 'ntk-commercial-document/1', appVersion: APP_VERSION, id: doc.id, docType: doc.docType || 'invoice', title: DOCUMENT_TYPES[doc.docType || 'invoice']?.[0] || 'Document', number: doc.number, issueDate: source.issueDate || source.date, dueDate: source.dueDate || '', status: doc.status || 'draft', currency: source.currency, sourceId: source.sourceId || source.invoiceId || source.paymentId || '', sourceNumber: source.sourceNumber || '', customer: structuredClone(customer), business: structuredClone(frozen?.business || business), totals, lines, notes: source.notes || source.reason || '', terms: source.terms || '', reference: source.reference || '', method: source.method || '', bankDetails: frozen?.business?.bankDetails || accounts.map(a => `${a.label}: ${a.bank} ${a.details}`).join('\n') || business.bankDetails || '', template: templateOptions(frozen?.template ? { ...frozen.template, logo: template.logo || '', stamp: template.stamp || '' } : template), balance: doc.docType === 'invoice' && ledger.documents.some(d => d.id === doc.id) ? balanceOf(ledger, doc.id) : null };
}
export function modelRows(model) {
  return [['Description', 'Qty', 'Unit price', 'Tax', 'Amount', 'Currency'], ...model.lines.map(l => [l.description, l.qty, minorDecimal(l.unitPriceMinor, model.currency), minorDecimal(l.taxMinor, model.currency), minorDecimal(l.amountMinor, model.currency), model.currency]), ['Subtotal', '', '', '', minorDecimal(model.totals.subtotalMinor, model.currency), model.currency], ['Tax', '', '', '', minorDecimal(model.totals.taxMinor, model.currency), model.currency], ['WHT', '', '', '', minorDecimal(model.totals.withholdingMinor || 0, model.currency), model.currency], ['Total', '', '', '', minorDecimal(model.totals.totalMinor, model.currency), model.currency], ['Document number', model.number], ['Document type', model.title], ['Issue date', model.issueDate], ['Customer', model.customer.name], ['Business', model.business.name], ['Source', model.sourceNumber || model.sourceId], ['Payment instructions', model.bankDetails], ['Notes', model.notes], ['Terms', model.terms]];
}
async function zipLib() { return (await import('../vendor/exports/zip.js')).default; }
async function raster(model) {
  if (typeof document === 'undefined') throw new Error('Image/PDF export requires a browser.');
  const { toCanvas } = await import('../vendor/exports/image.js');
  const host = document.createElement('div');
  host.style.cssText = 'width:794px;background:#fff';
  const wrapper = document.createElement('div');
  wrapper.style.cssText = 'position:fixed;left:-10000px;top:0;z-index:-1';
  host.innerHTML = documentHtml(model);
  wrapper.append(host); document.body.append(wrapper);
  try {
    await document.fonts.ready;
    await Promise.all([...host.querySelectorAll('img')].map(img => img.decode().catch(() => {})));
    return await toCanvas(host, { pixelRatio: 2, backgroundColor: '#fff', skipFonts: true, width: 794, height: host.scrollHeight });
  } finally { wrapper.remove(); }
}
async function imageBytes(canvas, mime) {
  const blob = await new Promise((resolve, reject) => canvas.toBlob(b => b ? resolve(b) : reject(new Error('Image encoding failed.')), mime, .94));
  return new Uint8Array(await blob.arrayBuffer());
}
async function pdfBytes(model) {
  const { PDFDocument } = await import('../vendor/exports/pdf.js');
  const pdf = await PDFDocument.create();
  const canvas = await raster(model);
  const size = model.template.pageSize === 'Letter' ? [612, 792] : [595.28, 841.89];
  const margin = 24, width = size[0] - margin * 2;
  const sliceHeight = Math.floor((size[1] - margin * 2) * canvas.width / width);
  for (let y = 0; y < canvas.height; y += sliceHeight) {
    const slice = document.createElement('canvas'); slice.width = canvas.width; slice.height = Math.min(sliceHeight, canvas.height - y);
    slice.getContext('2d').drawImage(canvas, 0, y, slice.width, slice.height, 0, 0, slice.width, slice.height);
    const embedded = await pdf.embedPng(await imageBytes(slice, 'image/png'));
    const page = pdf.addPage(size); const height = slice.height * width / slice.width;
    page.drawImage(embedded, { x: margin, y: size[1] - margin - height, width, height });
  }
  pdf.setTitle(`${model.title} ${model.number}`); pdf.setAuthor(model.business.name || 'NTK Invoice Studio');
  return pdf.save();
}
async function docxBytes(model) {
  const { Document, Packer, Paragraph, TextRun, Table, TableRow, TableCell, WidthType, HeadingLevel } = await import('../vendor/exports/office.js');
  const paragraph = text => new Paragraph({ children: [new TextRun({ text: String(text), font: model.template.font })] });
  const table = new Table({ width: { size: 100, type: WidthType.PERCENTAGE }, rows: modelRows(model).map(row => new TableRow({ children: row.map(value => new TableCell({ children: [paragraph(value)] })) })) });
  const doc = new Document({ creator: model.business.name, title: `${model.title} ${model.number}`, sections: [{ properties: { page: { size: model.template.pageSize === 'Letter' ? { width: 12240, height: 15840 } : { width: 11906, height: 16838 } } }, children: [new Paragraph({ text: `${model.title} ${model.number}`, heading: HeadingLevel.HEADING_1 }), paragraph(model.business.name || ''), paragraph(model.business.address || ''), paragraph(`Customer: ${model.customer.name}`), paragraph(`Issue: ${model.issueDate}  Currency: ${model.currency}`), table, paragraph(model.bankDetails), paragraph(model.notes), paragraph(model.terms), paragraph(model.template.footer)] }] });
  return new Uint8Array(await Packer.toArrayBuffer(doc));
}
export async function xlsxRows(rows, title = 'Records') {
  const ExcelJS = (await import('../vendor/exports/sheet.js')).default;
  const workbook = new ExcelJS.Workbook(); const sheet = workbook.addWorksheet(title.slice(0, 31).replace(/[[\]*?:/\\]/g, ' '));
  for (const row of rows) sheet.addRow(row.map(value => String(value ?? '')));
  sheet.getRow(1).font = { bold: true, color: { argb: 'FFFFFFFF' } }; sheet.getRow(1).fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF087CFF' } };
  sheet.columns.forEach(column => { column.width = 24; }); sheet.views = [{ state: 'frozen', ySplit: 1 }];
  return new Uint8Array(await workbook.xlsx.writeBuffer());
}
async function openDocument(model, format) {
  const JSZip = await zipLib(); const zip = new JSZip();
  const isSheet = format === 'ODS';
  const mime = `application/vnd.oasis.opendocument.${isSheet ? 'spreadsheet' : 'text'}`;
  zip.file('mimetype', mime, { compression: 'STORE' });
  const rows = modelRows(model);
  const content = isSheet ? `<office:spreadsheet><table:table table:name="${xml(model.number)}">${rows.map(row => `<table:table-row>${row.map(value => `<table:table-cell office:value-type="string"><text:p>${xml(value)}</text:p></table:table-cell>`).join('')}</table:table-row>`).join('')}</table:table></office:spreadsheet>` : `<office:text>${[model.title + ' ' + model.number, model.business.name, model.customer.name, model.issueDate, ...rows.map(r => r.join(' | ')), model.notes, model.bankDetails].map(v => `<text:p>${xml(v)}</text:p>`).join('')}</office:text>`;
  zip.file('content.xml', `<?xml version="1.0" encoding="UTF-8"?><office:document-content xmlns:office="urn:oasis:names:tc:opendocument:xmlns:office:1.0" xmlns:table="urn:oasis:names:tc:opendocument:xmlns:table:1.0" xmlns:text="urn:oasis:names:tc:opendocument:xmlns:text:1.0" office:version="1.2"><office:body>${content}</office:body></office:document-content>`);
  zip.file('META-INF/manifest.xml', `<?xml version="1.0" encoding="UTF-8"?><manifest:manifest xmlns:manifest="urn:oasis:names:tc:opendocument:xmlns:manifest:1.0" manifest:version="1.2"><manifest:file-entry manifest:full-path="/" manifest:media-type="${mime}"/><manifest:file-entry manifest:full-path="content.xml" manifest:media-type="text/xml"/></manifest:manifest>`);
  return zip.generateAsync({ type: 'uint8array', compression: 'DEFLATE' });
}
export async function sha256(bytes) {
  return [...new Uint8Array(await crypto.subtle.digest('SHA-256', bytes))].map(b => b.toString(16).padStart(2, '0')).join('');
}
export async function exportDocument(model, format, { formats = ['PDF', 'DOCX', 'XLSX', 'CSV', 'ODS', 'ODT', 'MD', 'HTML', 'JSON', 'XML', 'UBL', 'TXT', 'PNG', 'JPG'] } = {}) {
  if (!EXPORT_FORMATS.includes(format)) throw new Error('Unknown export format.');
  const base = String(model.number).replace(/[^a-z0-9._-]+/gi, '-').slice(0, 100) || 'document';
  let bytes, mime, extension = format.toLowerCase();
  if (model.template.sections.qr && !model.qrDataUrl) { const qr = (await import('../vendor/exports/qr.js')).default; model = { ...model, qrDataUrl: await qr.toDataURL(JSON.stringify({ number: model.number, total: model.totals.totalDecimal, currency: model.currency, id: model.id })) }; }
  if (format === 'ZIP') {
    const JSZip = await zipLib(); const zip = new JSZip(); const files = [];
    for (const selected of [...new Set(formats)]) {
      if (selected === 'ZIP' || !EXPORT_FORMATS.includes(selected)) throw new Error('Invalid bundle format.');
      const file = await exportDocument(model, selected); zip.file(file.name, file.bytes); files.push({ name: file.name, bytes: file.bytes.length, sha256: await sha256(file.bytes) });
    }
    zip.file('manifest.json', JSON.stringify({ documentId: model.id, documentNumber: model.number, appVersion: APP_VERSION, exportedAt: new Date().toISOString(), files }, null, 2));
    bytes = await zip.generateAsync({ type: 'uint8array', compression: 'DEFLATE' }); mime = 'application/zip';
  } else if (format === 'PDF') { bytes = await pdfBytes(model); mime = 'application/pdf'; }
  else if (format === 'DOCX') { bytes = await docxBytes(model); mime = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'; }
  else if (format === 'XLSX') { bytes = await xlsxRows(modelRows(model), 'Document'); mime = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'; }
  else if (format === 'ODS' || format === 'ODT') { bytes = await openDocument(model, format); mime = `application/vnd.oasis.opendocument.${format === 'ODS' ? 'spreadsheet' : 'text'}`; }
  else if (format === 'PNG' || format === 'JPG') { mime = format === 'PNG' ? 'image/png' : 'image/jpeg'; bytes = await imageBytes(await raster(model), mime); }
  else if (format === 'HTML') { bytes = textBytes(documentHtml(model, { standalone: true })); mime = 'text/html;charset=utf-8'; }
  else if (format === 'JSON') { bytes = textBytes(JSON.stringify(model, null, 2)); mime = 'application/json'; }
  else if (format === 'CSV') { bytes = textBytes(modelRows(model).map(row => row.map(csvCell).join(',')).join('\r\n')); mime = 'text/csv;charset=utf-8'; }
  else if (format === 'XML' || format === 'UBL') { bytes = textBytes(format === 'UBL' ? ublXml(model) : `<?xml version="1.0" encoding="UTF-8"?><CommercialDocument type="${xml(model.docType)}"><ID>${xml(model.number)}</ID><IssueDate>${xml(model.issueDate)}</IssueDate><Currency>${xml(model.currency)}</Currency><Customer>${xml(model.customer.name)}</Customer><Lines>${model.lines.map(l => `<Line><Description>${xml(l.description)}</Description><Quantity>${xml(l.qty)}</Quantity><Amount>${minorDecimal(l.amountMinor, model.currency)}</Amount></Line>`).join('')}</Lines><PayableAmount>${minorDecimal(model.totals.totalMinor, model.currency)}</PayableAmount></CommercialDocument>`); mime = 'application/xml'; extension = format === 'UBL' ? 'ubl.xml' : 'xml'; }
  else {
    const rows = modelRows(model); const markdown = format === 'MD';
    const content = [`${markdown ? '# ' : ''}${model.title} ${model.number}`, `Customer: ${model.customer.name}`, `Issued: ${model.issueDate}`, '', ...rows.map((r, i) => markdown ? `| ${r.map(v => String(v).replaceAll('|', '\\|').replaceAll('\n', ' ')).join(' | ')} |${i === 0 ? '\n|---|---:|---:|---:|---:|---|' : ''}` : r.join('\t')), '', model.notes, model.bankDetails].join('\n');
    bytes = textBytes(content); mime = markdown ? 'text/markdown;charset=utf-8' : 'text/plain;charset=utf-8';
  }
  return { name: `${base}.${extension}`, bytes: new Uint8Array(bytes), mime };
}
export function downloadFile(file) {
  const blob = new Blob([file.bytes], { type: file.mime }); const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a'); anchor.href = url; anchor.download = file.name; document.body.append(anchor); anchor.click(); anchor.remove(); setTimeout(() => URL.revokeObjectURL(url), 30000);
}
export async function bulkBundle(models, formats = ['PDF', 'JSON']) {
  const JSZip = await zipLib(); const zip = new JSZip(); const files = [];
  for (const model of models) {
    const folder = model.id.replace(/[^a-z0-9_-]/gi, '-');
    for (const format of formats) { const file = await exportDocument(model, format); const name = `${folder}/${file.name}`; zip.file(name, file.bytes); files.push({ documentId: model.id, documentNumber: model.number, name, sha256: await sha256(file.bytes) }); }
  }
  zip.file('manifest.json', JSON.stringify({ appVersion: APP_VERSION, exportedAt: new Date().toISOString(), files }, null, 2));
  return { name: 'NTK-Document-Vault.zip', mime: 'application/zip', bytes: await zip.generateAsync({ type: 'uint8array', compression: 'DEFLATE' }) };
}

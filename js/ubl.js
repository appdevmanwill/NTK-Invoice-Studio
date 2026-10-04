/** UBL 2.1 document-specific adapters. This is interoperable XML, not a
 * jurisdiction-specific tax submission or Peppol compliance claim. */
import { minorDecimal } from './money.js';
import { escapeHtml } from './templates.js';
const x = value => escapeHtml(value ?? '').replaceAll('&#39;', '&apos;');
export function ublXml(model) {
  const root = ({ quotation: 'Quotation', sales_order: 'Order', delivery_note: 'DespatchAdvice', credit_note: 'CreditNote', debit_note: 'DebitNote', receipt: 'ApplicationResponse', write_off: 'ApplicationResponse' })[model.docType] || 'Invoice';
  const basic = (name, value) => `<cbc:${name}>${x(value)}</cbc:${name}>`;
  const amount = (name, minor) => `<cbc:${name} currencyID="${x(model.currency)}">${minorDecimal(minor || 0, model.currency)}</cbc:${name}>`;
  const party = person => `<cac:PartyName>${basic('Name', person.name || '')}</cac:PartyName>`;
  const wrappedParty = (name, person) => `<cac:${name}><cac:Party>${party(person)}</cac:Party></cac:${name}>`;
  const tax = `<cac:TaxTotal>${amount('TaxAmount', model.totals.taxMinor)}</cac:TaxTotal>`;
  const monetary = name => `<cac:${name}>${amount('LineExtensionAmount', model.totals.subtotalMinor)}${amount('TaxExclusiveAmount', model.totals.subtotalMinor)}${amount('TaxInclusiveAmount', model.totals.subtotalMinor + model.totals.taxMinor)}${amount('PayableAmount', model.totals.totalMinor)}</cac:${name}>`;
  const item = line => `<cac:Item>${basic('Name', line.description)}</cac:Item>`;
  const price = line => `<cac:Price>${amount('PriceAmount', line.unitPriceMinor)}</cac:Price>`;
  const lineItem = (line, i) => `<cac:LineItem>${basic('ID', i + 1)}${basic('Quantity', line.qty)}${amount('LineExtensionAmount', line.amountMinor)}${price(line)}${item(line)}</cac:LineItem>`;
  let body = basic('UBLVersionID', '2.1') + basic('ID', model.number) + basic('IssueDate', model.issueDate) + basic('Note', `${model.title}: ${model.notes} Currency ${model.currency}; total ${model.totals.totalDecimal || minorDecimal(model.totals.totalMinor, model.currency)}; WHT ${minorDecimal(model.totals.withholdingMinor || 0, model.currency)}`);
  if (root === 'ApplicationResponse') {
    body += `<cac:SenderParty>${party(model.business)}</cac:SenderParty><cac:ReceiverParty>${party(model.customer)}</cac:ReceiverParty><cac:DocumentResponse><cac:Response>${basic('ReferenceID', model.sourceId || model.id)}${basic('ResponseCode', model.docType === 'receipt' ? 'PAYMENT_RECEIVED' : 'WRITE_OFF')}${basic('Description', model.notes || model.title)}</cac:Response><cac:DocumentReference>${basic('ID', model.sourceNumber || model.sourceId || model.number)}</cac:DocumentReference></cac:DocumentResponse>`;
  } else if (root === 'DespatchAdvice') {
    body += wrappedParty('DespatchSupplierParty', model.business) + wrappedParty('DeliveryCustomerParty', model.customer);
    body += model.lines.map((line, i) => `<cac:DespatchLine>${basic('ID', i + 1)}${basic('DeliveredQuantity', line.qty)}<cac:OrderLineReference>${basic('LineID', i + 1)}</cac:OrderLineReference>${item(line)}</cac:DespatchLine>`).join('');
  } else if (root === 'Quotation' || root === 'Order') {
    body += basic(root === 'Quotation' ? 'PricingCurrencyCode' : 'DocumentCurrencyCode', model.currency);
    body += root === 'Order' ? wrappedParty('BuyerCustomerParty', model.customer) + wrappedParty('SellerSupplierParty', model.business) : wrappedParty('SellerSupplierParty', model.business) + wrappedParty('BuyerCustomerParty', model.customer);
    body += tax + monetary(root === 'Quotation' ? 'QuotedMonetaryTotal' : 'AnticipatedMonetaryTotal');
    body += model.lines.map((line, i) => `<cac:${root === 'Quotation' ? 'QuotationLine' : 'OrderLine'}>${lineItem(line, i)}</cac:${root === 'Quotation' ? 'QuotationLine' : 'OrderLine'}>`).join('');
  } else {
    body += basic('DocumentCurrencyCode', model.currency) + wrappedParty('AccountingSupplierParty', model.business) + wrappedParty('AccountingCustomerParty', model.customer) + tax;
    if (root === 'Invoice' && model.totals.withholdingMinor) body += `<cac:WithholdingTaxTotal>${amount('TaxAmount', model.totals.withholdingMinor)}</cac:WithholdingTaxTotal>`;
    body += monetary(root === 'DebitNote' ? 'RequestedMonetaryTotal' : 'LegalMonetaryTotal');
    const lineName = root === 'CreditNote' ? 'CreditNoteLine' : root === 'DebitNote' ? 'DebitNoteLine' : 'InvoiceLine';
    const quantity = root === 'CreditNote' ? 'CreditedQuantity' : root === 'DebitNote' ? 'DebitedQuantity' : 'InvoicedQuantity';
    body += model.lines.map((line, i) => `<cac:${lineName}>${basic('ID', i + 1)}${basic(quantity, line.qty)}${amount('LineExtensionAmount', line.amountMinor)}${item(line)}${price(line)}</cac:${lineName}>`).join('');
  }
  return `<?xml version="1.0" encoding="UTF-8"?><${root} xmlns="urn:oasis:names:specification:ubl:schema:xsd:${root}-2" xmlns:cac="urn:oasis:names:specification:ubl:schema:xsd:CommonAggregateComponents-2" xmlns:cbc="urn:oasis:names:specification:ubl:schema:xsd:CommonBasicComponents-2">${body}</${root}>`;
}

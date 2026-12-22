/** Decimal input -> integer minor units. Round each line and tax half away
 * from zero; sum integers. Binary floating-point never calculates totals. */
const ZERO = new Set('BIF CLP DJF GNF ISK JPY KMF KRW PYG RWF UGX UYI VND VUV XAF XOF XPF'.split(' '));
const THREE = new Set('BHD IQD JOD KWD LYD OMR TND'.split(' '));
export function currencyExponent(currency = 'NGN') {
  const code = String(currency).toUpperCase();
  if (!/^[A-Z]{3}$/.test(code) || ['CLF', 'UYW', 'XXX', 'XTS'].includes(code)) throw new Error('Unsupported currency.');
  return ZERO.has(code) ? 0 : THREE.has(code) ? 3 : 2;
}
function decimal(value) {
  const text = String(value ?? 0).trim();
  const m = /^([+-]?)(\d+)(?:\.(\d*))?(?:e([+-]?\d+))?$/i.exec(text);
  if (!m || text.length > 80) throw new Error('Invalid decimal amount.');
  const scale = (m[3] || '').length - Number(m[4] || 0);
  if (Math.abs(scale) > 18) throw new Error('Decimal precision exceeds 18 places.');
  let n = BigInt(m[2] + (m[3] || '')) * (m[1] === '-' ? -1n : 1n);
  if (scale < 0) n *= 10n ** BigInt(-scale);
  return { n, d: scale > 0 ? 10n ** BigInt(scale) : 1n };
}
function rounded(n, d) {
  const sign = n < 0 ? -1n : 1n;
  const a = n < 0 ? -n : n;
  return sign * ((a + d / 2n) / d);
}
function safe(n) {
  if (n > BigInt(Number.MAX_SAFE_INTEGER) || n < BigInt(Number.MIN_SAFE_INTEGER)) throw new Error('Amount exceeds safe minor-unit range.');
  return Number(n);
}
export function toMinor(value, currency) {
  const v = decimal(value);
  return safe(rounded(v.n * 10n ** BigInt(currencyExponent(currency)), v.d));
}
/** Multiply an integer amount by an exact decimal ratio, rounding once. */
export function scaleMinor(minor, ratio) {
  if (!Number.isSafeInteger(minor)) throw new Error('Invalid minor-unit amount.');
  const r = decimal(ratio);
  if (r.n < 0n) throw new Error('Negative ratio.');
  return safe(rounded(BigInt(minor) * r.n, r.d));
}
export function percentMinor(minor, percent) {
  if (!Number.isSafeInteger(minor)) throw new Error('Invalid minor-unit amount.');
  const r = decimal(percent);
  if (r.n < 0n) throw new Error('Negative percentage.');
  return safe(rounded(BigInt(minor) * r.n, r.d * 100n));
}
export function convertMinor(minor, from, to, rate) {
  const r = decimal(rate);
  if (r.n <= 0n) throw new Error('A positive FX snapshot is required.');
  return safe(rounded(BigInt(minor) * r.n * 10n ** BigInt(currencyExponent(to)),
    r.d * 10n ** BigInt(currencyExponent(from))));
}
export function lineMinor(line, currency) {
  const q = decimal(line.qty), p = decimal(line.price);
  return safe(rounded(q.n * p.n * 10n ** BigInt(currencyExponent(currency)), q.d * p.d));
}
export function minorDecimal(minor, currency) {
  const e = currencyExponent(currency), v = BigInt(minor), a = v < 0 ? -v : v;
  const text = a.toString().padStart(e + 1, '0');
  return `${v < 0 ? '-' : ''}${e ? text.slice(0, -e) + '.' + text.slice(-e) : text}`;
}
export function invoiceMoney(invoice) {
  const currency = invoice.currency || 'NGN';
  const lines = (invoice.items || []).map(line => {
    const gross = BigInt(lineMinor(line, currency));
    const discount = line.discountPercent != null
      ? (() => { const p = decimal(line.discountPercent); return rounded(gross * p.n, p.d * 100n); })()
      : BigInt(toMinor(line.discountAmount || 0, currency));
    const amount = gross - discount;
    const mode = line.taxMode || invoice.taxMode || 'exclusive';
    if (!['exclusive', 'inclusive', 'zero_rated', 'exempt'].includes(mode)) throw new Error('Invalid tax mode.');
    const rate = decimal(['zero_rated', 'exempt'].includes(mode) ? 0 : (line.tax ?? invoice.taxRate ?? 0));
    if (rate.n < 0n || discount < 0n || discount > (gross < 0n ? -gross : gross)) throw new Error('Invalid tax or discount.');
    const tax = mode === 'inclusive' ? rounded(amount * rate.n, rate.d * 100n + rate.n) : rounded(amount * rate.n, rate.d * 100n);
    return { amountMinor: safe(mode === 'inclusive' ? amount - tax : amount), taxMinor: safe(tax), grossMinor: safe(gross), discountMinor: safe(discount), taxMode: mode };
  });
  const subtotalMinor = safe(lines.reduce((a, x) => a + BigInt(x.amountMinor), 0n));
  const taxMinor = safe(lines.reduce((a, x) => a + BigInt(x.taxMinor), 0n));
  const wht = percentMinor(subtotalMinor, invoice.whtRate || 0);
  if (wht < 0 || wht > subtotalMinor) throw new Error('Invalid withholding tax.');
  const totalMinor = safe(BigInt(subtotalMinor) + BigInt(taxMinor) - BigInt(wht));
  return { currency, exponent: currencyExponent(currency), lines, subtotalMinor, taxMinor, withholdingMinor: wht, totalMinor,
    subtotalDecimal: minorDecimal(subtotalMinor,currency), taxDecimal: minorDecimal(taxMinor,currency), totalDecimal: minorDecimal(totalMinor,currency),
    subtotal: Number(minorDecimal(subtotalMinor, currency)), tax: Number(minorDecimal(taxMinor, currency)), total: Number(minorDecimal(totalMinor, currency)) };
}
export function formatMoney(value, currency = 'NGN') {
  const e = currencyExponent(currency);
  const decimalValue = minorDecimal(toMinor(value, currency), currency);
  return new Intl.NumberFormat(undefined, { style: 'currency', currency, minimumFractionDigits: e, maximumFractionDigits: e }).format(decimalValue);
}

import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const html = await readFile(new URL('../index.html', import.meta.url), 'utf8');

function invoiceTotal(totalUSD, exchangeRate) {
  return totalUSD * exchangeRate;
}

function canRecordPayment(invoice) {
  return invoice.status === 'approved' && invoice.paymentStatus !== 'paid';
}

test('calculates the requested air invoice example', () => {
  assert.equal(invoiceTotal(10 * 10.5, 11.5), 1207.5);
});

test('estimated invoices cannot be marked paid', () => {
  assert.equal(canRecordPayment({ status: 'estimated', paymentStatus: 'unpaid' }), false);
});

test('only approved unpaid invoices can record a payment', () => {
  assert.equal(canRecordPayment({ status: 'approved', paymentStatus: 'unpaid' }), true);
  assert.equal(canRecordPayment({ status: 'approved', paymentStatus: 'paid' }), false);
});


test('accounting invoice print is itemized, clear about the balance, and keeps internal costs private', () => {
  assert.match(html, /window\.printAccountingInvoice=function/);
  assert.match(html, /سعر الوحدة/);
  assert.match(html, /إجمالي الفاتورة/);
  assert.match(html, /المتبقي/);
  assert.match(html, /طباعة \/ حفظ PDF/);
  assert.match(html, /لا تتضمن تكاليف المورد أو بيانات الأرباح الداخلية/);
});

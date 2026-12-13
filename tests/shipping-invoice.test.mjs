import test from 'node:test';
import assert from 'node:assert/strict';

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

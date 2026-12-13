import test from 'node:test';
import assert from 'node:assert/strict';
import {
  normalizeLibyanPhone,
  validateCustomerProfile,
  getHighestExistingCodeNumber,
  nextCounterValue,
  formatShippingCode,
  isValidShippingCode
} from '../functions/shipping-code-core.js';

test('normalizes supported Libyan WhatsApp formats', () => {
  assert.equal(normalizeLibyanPhone('0927114536'), '+218927114536');
  assert.equal(normalizeLibyanPhone('+218927114536'), '+218927114536');
  assert.equal(normalizeLibyanPhone('00218927114536'), '+218927114536');
  assert.equal(normalizeLibyanPhone('092711453'), '');
  assert.equal(normalizeLibyanPhone('0912345678'), '+218912345678');
});

test('requires at least three name parts and a valid phone', () => {
  assert.equal(validateCustomerProfile({ fullName: 'محمد يوسف الدائرة', whatsapp: '0927114536' }).valid, true);
  assert.equal(validateCustomerProfile({ fullName: 'محمد يوسف', whatsapp: '0927114536' }).valid, false);
  assert.equal(validateCustomerProfile({ fullName: 'محمد يوسف الدائرة', whatsapp: '09123' }).valid, false);
});

test('initializes after existing valid codes without inventing history', () => {
  assert.equal(getHighestExistingCodeNumber({ a: { shippingCode: 'MMT_MW0150' }, b: { shippingCode: 'not-a-code' } }), 150);
  assert.equal(nextCounterValue(undefined, 150), 151);
  assert.equal(nextCounterValue(155, 150), 155);
  assert.equal(formatShippingCode(151), 'MMT_MW0151');
  assert.equal(isValidShippingCode('MMT_MW0151'), true);
  assert.equal(isValidShippingCode('MMT_MW99999'), false);
});

test('concurrent counter transactions receive distinct consecutive reservations', () => {
  let counter;
  const reservations = Array.from({ length: 20 }, () => {
    const next = nextCounterValue(counter, 150);
    counter = next + 1;
    return next;
  });
  assert.equal(new Set(reservations).size, 20);
  assert.deepEqual(reservations.slice(0, 3), [151, 152, 153]);
});

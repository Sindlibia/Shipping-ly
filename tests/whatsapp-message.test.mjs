import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const html = await readFile(new URL('../index.html', import.meta.url), 'utf8');
const start = html.indexOf('function buildWhatsAppMessage(order){');
const end = html.indexOf('function normalizeWhatsAppNumber', start);
assert.notEqual(start, -1);
assert.notEqual(end, -1);
const messageBuilder = html.slice(start, end);

test('WhatsApp order text shows the saved final product total without commission or admin pricing language', () => {
  assert.match(messageBuilder, /السعر النهائي للمنتجات \(بدون الشحن\)/);
  assert.match(messageBuilder, /السعر النهائي للوحدة/);
  assert.match(messageBuilder, /order\.total/);
  assert.doesNotMatch(messageBuilder, /يشمل العمولة|عمولة الشركة|تأخذ عمولة/);
  assert.doesNotMatch(messageBuilder, /تعتمدها الإدارة|السعر.{0,20}الإدارة/);
});

test('WhatsApp message includes saved shipping, commission, payment and order metadata', () => {
  assert.match(messageBuilder, /رمز الشحن الشخصي/);
  assert.match(messageBuilder, /order\.commission/);
  assert.match(messageBuilder, /order\.paymentReceiptName/);
  assert.match(messageBuilder, /order\.createdAt/);
});

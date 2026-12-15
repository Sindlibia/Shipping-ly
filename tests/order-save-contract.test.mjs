import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const html = await readFile(new URL('../index.html', import.meta.url), 'utf8');
const rules = JSON.parse(await readFile(new URL('../database.rules.json', import.meta.url), 'utf8')).rules;

test('all authenticated storefront orders use the protected Realtime Database order path', () => {
  assert.doesNotMatch(html, /create1688OrderCallable/);
  assert.match(html, /const newRef=push\(ref\(db,'orders'\)\);await set\(newRef,orderData\)/);
  assert.match(html, /orderId: 'SN-' \+ Date\.now\(\)\.toString\(36\)\.toUpperCase\(\)/);
  assert.match(html, /status: 'pending_admin'/);
});

test('order rules continue restricting new orders to their authenticated owner', () => {
  const orderRules = rules.orders;
  assert.match(orderRules['$orderId']['.write'], /auth\.uid/);
  assert.match(orderRules['$orderId']['.write'], /pending_admin/);
  assert.match(orderRules['$orderId']['.validate'], /newData\.child\('uid'\)\.val\(\) === auth\.uid/);
  assert.match(orderRules['$orderId']['.validate'], /exchangeRates/);
  assert.equal(orderRules['.write'], undefined, 'do not grant blanket writes at /orders');
});

test('admin can reject prohibited goods with a visible reason without deleting the order', () => {
  assert.match(html, /rejectOrderForProhibited/);
  assert.match(html, /status:'rejected_prohibited'/);
  assert.match(html, /rejectionNote/);
  assert.match(html, /سبب الرفض — مواد محظورة/);
  assert.match(html, /rejected_prohibited/);
});

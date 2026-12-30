import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const html = await readFile(new URL('../index.html', import.meta.url), 'utf8');
const backend = await readFile(new URL('../functions/index.js', import.meta.url), 'utf8');
const rules = JSON.parse(await readFile(new URL('../database.rules.json', import.meta.url), 'utf8'));

test('legacy personal shipping-code UI and visibility controls are removed', () => {
  assert.doesNotMatch(html, /admin-shipping-code-visibility-settings|saveShippingCodeVisibilitySettings|admin-hide-shipping-code/);
  assert.doesNotMatch(html, /renderPersonalShippingCode\(\)|customerShippingCode\(/);
  assert.doesNotMatch(html, /رمز الشحن الشخصي|MMT_MW/);
  assert.doesNotMatch(html, /shippingCode:\s*state\.userData/);
  assert.match(html, /customerId/);
});

test('new customer profiles preserve existing legacy code data without assigning new codes', () => {
  assert.match(backend, /Preserve all legacy shippingCode fields and history; new profiles no longer receive one/);
  const start = backend.indexOf('exports.completeCustomerProfile = onCall');
  const end = backend.indexOf('\n\nconst isCustomerIdentificationCode', start);
  const source = backend.slice(start, end);
  assert.doesNotMatch(source, /shippingCode\s*:/);
  assert.match(source, /await userRef\.update\(patch\)/);
});

test('customer identity remains distinct from the retired personal shipping code', () => {
  assert.match(html, /assignCustomerIdentificationCode/);
  assert.match(html, /MM_MW/);
  assert.match(backend, /assignCustomerIdentificationCode = onCall/);
  assert.match(rules.rules.users['$uid']['.write'], /customerId/);
  assert.equal(rules.rules.users['$uid'].customerId['.write'], false);
});

test('tracking is saved under its order and requires a verified customer UID', () => {
  assert.match(html, /orders\/\$\{key\}\/shipmentTracking\/records/);
  assert.match(html, /createOrderTrackingRecord\(\{trackingNumber,uid:order\.uid,orderId:order\.orderId\|\|key/);
  assert.match(html, /notifyCustomer\(order\.uid,'تمت إضافة رقم تتبع لطلبك'/);
  assert.match(html, /ownOrdersTrackingQuery=query\(ref\(db,'orders'\),orderByChild\('uid'\),equalTo\(user\.uid\)\)/);
  assert.match(rules.rules.orders['.read'], /query\.orderByChild === 'uid' && query\.equalTo === auth\.uid/);
  assert.match(rules.rules.orders['$orderId']['.write'], /admins/);
});

test('tracking numbers are checked against other orders and all legacy tracking stores', () => {
  assert.match(html, /get\(ref\(db,'shipmentRecords'\)\)/);
  assert.match(html, /trackingPackages/);
  assert.match(html, /shipmentRecordsSnapshot/);
  assert.match(html, /رقم التتبع موجود بالفعل في سجل الشحن التاريخي/);
  assert.match(backend, /ensureTrackingNumberUnique/);
});

test('customer tracking display is gated until issuance and keeps ownership checks', () => {
  assert.match(html, /if\(canShowOrderTrackingNumbers\(tracking\)\)/);
  assert.match(html, /tracking\.statusIndex<1/);
  assert.match(html, /تاريخ آخر تحديث/);
  assert.match(html, /تم نسخ رقم التتبع/);
  assert.match(rules.rules.trackingPackages['.read'], /query\.orderByChild === 'uid'/);
  assert.match(rules.rules.trackingPackages['.read'], /query\.equalTo === auth\.uid/);
  assert.match(rules.rules.trackingPackages['.write'], /root\.child\('admins'\)/);
});

test('old invoice records remain readable while new invoices use order references', () => {
  assert.match(html, /id="invoice-order-reference"/);
  assert.match(html, /invoice=\{invoiceId,customerUid:uid,orderReference/);
  assert.doesNotMatch(html, /invoice=\{invoiceId,customerUid:uid,shippingCode/);
  const validate = rules.rules.shippingInvoices['$invoiceId']['.validate'];
  assert.match(validate, /orderReference/);
  assert.match(validate, /shippingCode/);
});


test('contrast tokens improve placeholders, keyboard focus, selected state and success text', () => {
  assert.match(html, /--success:#047857/);
  assert.match(html, /input::placeholder,textarea::placeholder/);
  assert.match(html, /body\.dark-mode input::placeholder/);
  assert.match(html, /button:focus-visible/);
  assert.match(html, /\[aria-selected=\"true\"\]/);
});

test('legacy account-deletion callable is disabled and cannot delete customer data', () => {
  const start = backend.indexOf('exports.adminDeleteCustomerWithoutCode = onCall');
  const end = backend.indexOf('\nexports.adminManageShipmentRecord', start);
  const source = backend.slice(start, end);
  assert.notEqual(start, -1);
  assert.match(source, /failed-precondition/);
  assert.doesNotMatch(source, /deleteUser|db\.ref\(\)\.update/);
});

test('invoice notifications use a neutral reference and in-app notification path', () => {
  assert.match(html, /old\.orderReference\|\|old\.shippingCode\|\|id/);
  assert.match(html, /notifyCustomer\(uid,'فاتورة شحن تقديرية'/);
});

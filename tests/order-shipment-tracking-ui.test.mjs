import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const html = await readFile(new URL('../index.html', import.meta.url), 'utf8');
const rules = JSON.parse(await readFile(new URL('../database.rules.json', import.meta.url), 'utf8'));
const worker = await readFile(new URL('../service-worker.js', import.meta.url), 'utf8');
const core = await readFile(new URL('../order-shipment-tracking-core.mjs', import.meta.url), 'utf8');

test('order tracking data is stored as part of the existing order record', () => {
  assert.match(html, /orders\/\$\{key\}\/shipmentTracking/);
  assert.match(html, /orders\/\$\{key\}\/shipmentTracking\/records/);
  assert.match(html, /statusHistory/);
  assert.doesNotMatch(core, /trackingPackages|shipmentRecords/);
});

test('admin order card supports lifecycle status, adding multiple numbers, editing and deleting', () => {
  for (const marker of [
    'orderShipmentTrackingAdminHtml(o)',
    'data-order-tracking-action="save-status"',
    'data-order-tracking-action="add"',
    'data-order-tracking-action="edit"',
    'data-order-tracking-action="delete"',
    'window.saveOrderShipmentTrackingStatus',
    'window.addOrderTrackingNumber',
    'window.editOrderTrackingNumber',
    'window.deleteOrderTrackingNumber'
  ]) assert.ok(html.includes(marker), `missing admin tracking feature: ${marker}`);
  assert.match(html, /if\(!requireAdmin\(\)\)return/);
  assert.match(html, /tracking\.statusIndex<1/);
});

test('customer tracking display is gated until a tracking-issued status and at least one number exist', () => {
  assert.match(html, /card\.appendChild\(buildCustomerOrderShipmentTracking\(o\)\)/);
  assert.match(html, /if\(canShowOrderTrackingNumbers\(tracking\)\)/);
  assert.match(core, /tracking\.statusIndex >= stageByKey\.get\('tracking_issued'\)\.index && tracking\.records\.length > 0/);
  assert.match(html, /أضيف بتاريخ/);
  assert.match(html, /تاريخ آخر تحديث/);
  assert.match(html, /تم نسخ رقم التتبع/);
});

test('adding a tracking number targets its customer and sends an in-app notification', () => {
  assert.match(html, /createOrderTrackingRecord\(\{trackingNumber,uid:order\.uid,orderId:order\.orderId\|\|key,actorUid:state\.user\.uid,now\}\)/);
  assert.match(html, /notifyCustomer\(order\.uid,'تمت إضافة رقم تتبع لطلبك'/);
  assert.match(html, /تحديث حالة الشحنة/);
});

test('existing Firebase rules keep orders owner-readable and administrator-writable', () => {
  const orders = rules.rules.orders;
  assert.match(orders['.read'], /query\.orderByChild === 'uid' && query\.equalTo === auth\.uid/);
  assert.match(orders['$orderId']['.write'], /admins/);
  assert.match(orders['$orderId']['.write'], /auth\.uid/);
});

test('tracking core is included in service-worker precache for mobile updates', () => {
  assert.match(worker, /order-shipment-tracking-core\.mjs/);
  assert.match(worker, /sanad-pwa-v38/);
  assert.match(html, /service-worker\.js\?v=38/);
});

test('admin order search module is available in the offline cache', () => {
  assert.match(worker, /admin-orders-search-core\.mjs/);
});

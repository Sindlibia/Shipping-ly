import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { filterAdminOrdersByQuery, normalizeAdminOrderSearchValue } from '../admin-orders-search-core.mjs';

const html = await readFile(new URL('../index.html', import.meta.url), 'utf8');
const worker = await readFile(new URL('../service-worker.js', import.meta.url), 'utf8');

const orders = [
  { fbKey: 'firebase-order-001', orderId: 'SD-2026-001', uid: 'customer-a', customer: { name: 'محمد العماري', phone: '+218 91 123-4567' } },
  { fbKey: 'firebase-order-002', orderId: 'SD-2026-002', uid: 'customer-b', customer: { name: 'سالم مفتاح', phone: '092 765 4321' } }
];

test('admin order search matches customer names, order IDs, phone numbers and account IDs', () => {
  assert.deepEqual(filterAdminOrdersByQuery(orders, 'محمد'), [orders[0]]);
  assert.deepEqual(filterAdminOrdersByQuery(orders, 'SD 2026 002'), [orders[1]]);
  assert.deepEqual(filterAdminOrdersByQuery(orders, '0911234567'), [orders[0]]);
  assert.deepEqual(filterAdminOrdersByQuery(orders, 'customer-b'), [orders[1]]);
});

test('admin order search accepts Arabic and Persian numerals and ignores phone formatting', () => {
  assert.equal(normalizeAdminOrderSearchValue('٠٩١ ١٢٣-٤٥٦٧'), '091 123-4567');
  assert.deepEqual(filterAdminOrdersByQuery(orders, '٠٩١١٢٣٤٥٦٧'), [orders[0]]);
  assert.deepEqual(filterAdminOrdersByQuery(orders, '۰۹۲۷۶۵۴۳۲۱'), [orders[1]]);
});

test('admin order search matches common Arabic and Persian letter variants', () => {
  const mixedScriptOrders = [
    { fbKey: 'arabic-letters', customer: { name: 'محمد علي مكي' } },
    { fbKey: 'persian-letters', customer: { name: 'محمد علی مکی' } }
  ];
  assert.deepEqual(filterAdminOrdersByQuery(mixedScriptOrders, 'محمد علي مكي'), mixedScriptOrders);
  assert.deepEqual(filterAdminOrdersByQuery(mixedScriptOrders, 'محمد علی مکی'), mixedScriptOrders);
});

test('cached search fields refresh when searchable order data changes', () => {
  const mutableOrder = { orderId: 'SD-CHANGE', customer: { name: 'مريم', phone: '0911111111' } };
  assert.deepEqual(filterAdminOrdersByQuery([mutableOrder], 'مريم'), [mutableOrder]);
  mutableOrder.customer.name = 'فاطمة';
  mutableOrder.customer.phone = '0922222222';
  assert.deepEqual(filterAdminOrdersByQuery([mutableOrder], 'مريم'), []);
  assert.deepEqual(filterAdminOrdersByQuery([mutableOrder], 'فاطمة'), [mutableOrder]);
  assert.deepEqual(filterAdminOrdersByQuery([mutableOrder], '0922222222'), [mutableOrder]);
});

test('empty queries preserve all orders and unmatched queries return no orders without mutation', () => {
  assert.equal(filterAdminOrdersByQuery(orders, '  '), orders);
  assert.deepEqual(filterAdminOrdersByQuery(orders, 'اسم غير موجود'), []);
  assert.equal(orders.length, 2);
});

test('admin orders panel exposes live search and clear controls and renders filtered results', () => {
  assert.match(html, /id="admin-orders-search" type="search"/);
  assert.match(html, /oninput="filterAdminOrders\(\)"/);
  assert.match(html, /onclick="clearAdminOrdersSearch\(\)"/);
  assert.match(html, /filterAdminOrdersByQuery\(allOrders/);
  assert.match(html, /window\.clearAdminOrdersSearch/);
  assert.match(worker, /admin-orders-search-core\.mjs/);
  assert.match(worker, /sanad-pwa-v37/);
  assert.match(html, /service-worker\.js\?v=37/);
});

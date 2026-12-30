import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const html = readFileSync(new URL('../index.html', import.meta.url), 'utf8');
const rules = JSON.parse(readFileSync(new URL('../database.rules.json', import.meta.url), 'utf8'));

test('customer shipment timeline is query-limited to the authenticated UID and renders independent records', () => {
  assert.match(html, /query\(ref\(db, 'shipmentRecords'\), orderByChild\('uid'\), equalTo\(user\.uid\)\)/);
  assert.match(html, /function renderCustomerShipmentRecords\(/);
  assert.match(html, /customer-shipment-list/);
  assert.match(html, /history\.forEach\(event=>/);
  assert.match(html, /SHIPMENT_STAGES/);
});

test('new shipment records are disabled while historical records remain editable by administrators', async () => {
  const backend = await import('node:fs/promises').then(({ readFile }) => readFile(new URL('../functions/index.js', import.meta.url), 'utf8'));
  assert.match(html, /httpsCallable\(functions, 'adminManageShipmentRecord'\)/);
  assert.match(backend, /if \(action === 'create'\)[\s\S]*?throw new HttpsError\('failed-precondition'/);
  assert.match(html, /window\.saveShipmentRecord=async function/);
  assert.match(html, /action:'updateStatus'/);
  assert.match(html, /viewShipmentRecordHistory/);
  assert.match(html, /admin-panel-shipments/);
});

test('public shipment records remain separate from supplier tracking and are only client-readable through UID query', () => {
  const shipment = rules.rules.shipmentRecords;
  assert.match(shipment['.read'], /query\.orderByChild === 'uid'/);
  assert.match(shipment['.read'], /query\.equalTo === auth\.uid/);
  assert.match(shipment['.write'], /admins/);
  assert.deepEqual(shipment['.indexOn'], ['uid', 'personalCode', 'createdAt', 'updatedAt']);
  assert.ok(rules.rules.trackingPackages);
  assert.ok(!rules.rules.shipmentRecords['.read'].includes('trackingPackages'));
});

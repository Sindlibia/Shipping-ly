import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
const html=await readFile(new URL('../index.html',import.meta.url),'utf8');
const rules=JSON.parse(await readFile(new URL('../database.rules.json',import.meta.url),'utf8'));
test('customer IDs are issued transactionally from 0152, idempotently, and independently of legacy shipping codes',()=>{
 assert.match(html,/runTransaction\(ref\(db,'customerIdSequence'\)/);
 assert.match(html,/Number\(current\|\|152\)\+1/);
 assert.match(html,/MM_MW\$\{String\(number\)\.padStart\(4,'0'\)\}/);
 assert.match(html,/customerId/);
 assert.match(html,/MMT_MW/);
 assert.match(rules.rules.users['$uid']['.write'],/customerId/);
 assert.match(rules.rules.users['$uid'].customerId['.validate'],/customerIdByUid/);
 assert.match(rules.rules.customerIdByUid['$uid']['.write'],/auth.uid === \$uid/);
 assert.match(rules.rules.customerIdByCode['$code']['.write'],/!data.exists\(\)/);
 assert.match(rules.rules.customerIdByUid['$uid']['.read'], /auth\.uid === \$uid/);
});
test('admin directory renders only name, phone and customer ID',()=>{
 assert.match(html,/دليل أرقام العملاء/);
 assert.match(html,/u\.fullName\|\|u\.displayName/);
 assert.match(html,/u\.phone\|\|u\.whatsapp/);
 assert.match(html,/u\.customerId/);
});
test('manual shipment tracking code is stored on shipment records and shown to customers in My Orders',()=>{
 assert.match(html,/id="shipment-record-tracking-code"/);
 assert.match(html,/trackingCode,updatedAt:Date\.now\(\),updatedBy:state\.user\.uid/);
 assert.match(html,/renderOrdersShipmentTracking\(items\)/);
 assert.match(html,/Shipment Tracking:/);
 assert.match(rules.rules.shipmentRecords['$shipmentId'].trackingCode['.validate'],/length <= 120/);
});

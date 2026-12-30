import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
const html=await readFile(new URL('../index.html',import.meta.url),'utf8');
const rules=JSON.parse(await readFile(new URL('../database.rules.json',import.meta.url),'utf8'));
const functions=await readFile(new URL('../functions/index.js',import.meta.url),'utf8');
test('customer IDs are allocated idempotently by the trusted callable and independently of legacy shipping codes',()=>{
	 assert.match(html,/httpsCallable\(functions, 'assignCustomerIdentificationCode'\)/);
	 assert.match(html,/await assignCustomerIdentificationCodeCallable\(\{\}\)/);
	 assert.doesNotMatch(html,/runTransaction\(ref\(db,'customerIdSequence'\)/);
	 assert.match(html,/MM_MW\[0-9\]\{4\}/);
	 assert.match(html,/customerId/);
	 assert.doesNotMatch(html,/MMT_MW/);
	 assert.match(rules.rules.users['$uid']['.write'],/customerId/);
	 assert.equal(rules.rules.users['$uid'].customerId['.write'],false);
	 assert.match(rules.rules.users['$uid'].customerId['.validate'],/customerIdByUid/);
	 assert.equal(rules.rules.customerIdSequence['.read'],false);
	 assert.equal(rules.rules.customerIdSequence['.write'],false);
	 assert.equal(rules.rules.customerIdByUid['$uid']['.write'],false);
	 assert.equal(rules.rules.customerIdByCode['$code']['.write'],false);
	 assert.match(rules.rules.customerIdByUid['$uid']['.read'], /auth\.uid === \$uid/);
});
test('customer ID callable requires authentication and reserves the counter, code, and UID transactionally',()=>{
	 const start=functions.indexOf("exports.assignCustomerIdentificationCode = onCall");
	 const end=functions.indexOf('\nfunction requireAdmin',start);
	 const source=functions.slice(start,end);
	 assert.notEqual(start,-1);
	 assert.match(source,/if \(!request\.auth/);
	 assert.match(source,/counterRef\.transaction/);
	 assert.match(source,/codeRef\.transaction/);
	 assert.match(source,/uidRef\.transaction/);
	 assert.match(source,/alreadyAssigned: true/);
	 assert.match(source,/resource-exhausted/);
});
test('admin directory renders only name, phone and customer ID',()=>{
 assert.match(html,/window\.loadCustomerIdDirectory=async function/);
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

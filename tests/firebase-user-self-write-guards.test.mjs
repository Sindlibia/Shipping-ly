import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { assertAdminRule } from './admin-rule-assertions.mjs';

const rules = JSON.parse(await readFile(new URL('../database.rules.json', import.meta.url), 'utf8'));
const userRules = rules.rules.users.$uid;
const userWrite = userRules['.write'];
const selfWrite = 'auth != null && auth.uid === $uid';

const protectedInitialFields = [
  'accountStatus', 'disabledAt', 'disabledBy', 'disableReason', 'archivedAt', 'archivedBy',
  'restoredAt', 'restoredBy', 'deletedAt', 'deletedBy', 'whatsappVerified', 'role',
  'isAdmin', 'admin', 'permissions', 'shippingCode', 'shippingCodeHistory',
  'shippingCodeAssignedAt', 'shippingCodeUpdatedAt', 'shippingCodeUpdatedBy', 'customerId',
];

test('database remains denied by default', () => {
  assert.equal(rules.rules['.read'], false);
  assert.equal(rules.rules['.write'], false);
});

test('whole-profile customer writes are limited to first-time profile creation', () => {
  assertAdminRule(userWrite, 'user profile rule keeps the explicit Firebase administrator check');
  assert.ok(userWrite.includes('!data.exists()'), 'customer whole-profile writes must only create a missing profile');
  assert.ok(userWrite.includes("newData.child('createdAt').isNumber()"), 'initial profile requires a valid creation time');
  for (const field of protectedInitialFields) {
    assert.ok(userWrite.includes(`!newData.child('${field}').exists()`), `initial profile must not set protected field ${field}`);
  }
});

test('customer self-writes are restricted to the supported profile fields and wishlist', () => {
  for (const field of ['displayName', 'email', 'phone', 'lastLogin', 'wishlist', 'fullName', 'whatsapp']) {
    assert.equal(userRules[field]['.write'], selfWrite, `expected owner-only child write for ${field}`);
  }
});

test('account, verification, admin, and shipping-code fields do not have customer write grants', () => {
  for (const field of ['accountStatus', 'disabledAt', 'disabledBy', 'disableReason', 'role', 'isAdmin', 'admin', 'permissions']) {
    assert.equal(userRules[field]?.['.write'], undefined, `customer must not receive a write grant for ${field}`);
  }
  for (const field of ['whatsappVerified', 'shippingCode', 'shippingCodeHistory', 'shippingCodeAssignedAt']) {
    assert.equal(userRules[field]['.write'], undefined, `customer must not receive a write grant for ${field}`);
  }
});

test('customer ID and allocation maps are server-owned, while the customer cannot write the counter', () => {
	 assert.equal(userRules.customerId['.write'], false);
	 assert.equal(rules.rules.customerIdSequence['.write'], false);
	 assert.equal(rules.rules.customerIdSequence['.read'], false);
	 assert.equal(rules.rules.customerIdByUid.$uid['.write'], false);
	 assert.equal(rules.rules.customerIdByCode.$code['.write'], false);
	 assert.ok(userRules.customerId['.validate'].includes("root.child('customerIdByUid').child($uid)"));
});

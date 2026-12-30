import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { buildAdminCustomerLookup, buildAdminShippingCodeRows } from '../shipping-code-admin-core.mjs';

const html = await readFile(new URL('../index.html', import.meta.url), 'utf8');
const backend = await readFile(new URL('../functions/index.js', import.meta.url), 'utf8');

const scenarios = [
  {
    name: 'الحقول الحالية داخل users',
    users: { u1: { fullName: 'أحمد علي', whatsapp: '0910000001', shippingCode: 'MMT_MW1001' } },
    codes: {}, uid: 'u1', expected: ['أحمد علي', '0910000001', 'MMT_MW1001']
  },
  {
    name: 'الحقول الشخصية البديلة',
    users: { u2: { displayName: 'سالم محمد', phoneNumber: '0910000002', personalShippingCode: 'MMT_MW1002' } },
    codes: {}, uid: 'u2', expected: ['سالم محمد', '0910000002', 'MMT_MW1002']
  },
  {
    name: 'كود مرتبط في shippingCodes فقط وبـ userId قديم',
    users: {},
    codes: { MMT_MW1003: { userId: 'u3', name: 'مريم سالم', phone: '0910000003', active: true } },
    uid: 'u3', expected: ['مريم سالم', '0910000003', 'MMT_MW1003']
  },
  {
    name: 'الحساب القديم يستفيد من سجل الكود مع ملف ناقص',
    users: { u4: { email: 'old@example.com' } },
    codes: { MMT_MW1004: { customerUid: 'u4', fullName: 'حساب قديم', whatsapp: '0910000004', active: true } },
    uid: 'u4', expected: ['حساب قديم', '0910000004', 'MMT_MW1004']
  },
  {
    name: 'الكود التاريخي غير النشط لا يصبح كوداً حالياً',
    users: { u5: { fullName: 'حساب تاريخي', personalShippingCode: 'MMT_MW1005' } },
    codes: { MMT_MW1005: { uid: 'u5', active: false, status: 'historical-unlinked' } },
    uid: 'u5', expected: ['حساب تاريخي', '—', 'MMT_MW1005']
  }
];

test('lookup remains compatible with old and new customer identity fields', () => {
  for (const scenario of scenarios) {
    const customer = buildAdminCustomerLookup(scenario.users, scenario.codes)[scenario.uid];
    assert.deepEqual([customer.fullName, customer.phone, customer.shippingCode], scenario.expected, scenario.name);
  }
});

test('code rows retain records that exist only in the legacy code index', () => {
  const rows = buildAdminShippingCodeRows({}, { MMT_MW1006: { customerId: 'u6', displayName: 'عميل قديم', phoneNumber: '0910000006', active: true } });
  assert.deepEqual(rows.find(row => row.uid === 'u6') && [rows.find(row => row.uid === 'u6').fullName, rows.find(row => row.uid === 'u6').whatsapp, rows.find(row => row.uid === 'u6').code], ['عميل قديم', '0910000006', 'MMT_MW1006']);
});

test('admin dashboard enriches missing database profiles from Firebase Auth', () => {
  assert.match(backend, /exports\.adminListCustomerAccounts = onCall/);
  assert.match(backend, /getAuth\(\)\.listUsers\(1000/);
  assert.match(backend, /await requireAdmin\(request\)/);
  assert.match(backend, /source: 'firebase-auth'/);
  assert.match(backend, /source: 'database-fallback'/);
  assert.match(backend, /authUnavailable: true/);
  assert.match(backend, /using users fallback/);
  assert.match(html, /adminListCustomerAccountsCallable/);
  assert.match(html, /source: 'database-only'/);
  assert.doesNotMatch(html, /httpsCallable\(functions, 'adminListCustomerAccounts'\)/);
  assert.match(html, /enrichAdminUsersFromAuth/);
  assert.match(html, /authAccountsResult/);
  assert.match(html, /authAccountsResult\.data\?\.accounts/);
});

test('historical account identity remains available to admin tools without showing personal codes', () => {
  assert.match(html, /trackingUid=item\.uid\|\|item\.userId\|\|item\.customerUid\|\|item\.customerId/);
  assert.match(html, /customerPhone:customer\.phone/);
  assert.doesNotMatch(html, /personalCode:item\.personalCode/);
  assert.doesNotMatch(html, /MMT_MW/);
});

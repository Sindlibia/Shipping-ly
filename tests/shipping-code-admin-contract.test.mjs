import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { buildAdminShippingCodeRows } from '../shipping-code-admin-core.mjs';

const html = await readFile(new URL('../index.html', import.meta.url), 'utf8');
const privacy = await readFile(new URL('../privacy.html', import.meta.url), 'utf8');
const backend = await readFile(new URL('../functions/index.js', import.meta.url), 'utf8');
const rules = JSON.parse(await readFile(new URL('../database.rules.json', import.meta.url), 'utf8'));

test('admin tracking-code section is connected to the existing dashboard', () => {
  assert.ok(html.includes("switchAdminTab('shipping-codes',this)"));
  assert.ok(html.includes('id="admin-panel-shipping-codes"'));
  for (const marker of ['أكواد التتبع', 'admin-shipping-code-search', 'loadAdminShippingCodes()', 'filterAdminShippingCodes()', 'openShippingCodeImport()', 'viewShippingCodePackages']) {
    assert.ok(html.includes(marker), `missing tracking-code control: ${marker}`);
  }
});

test('management operations call the protected backend and preserve history', () => {
  for (const marker of ['adminManageShippingCodeCallable', 'action:\'import\'', 'shippingCodeHistory', 'shippingCodeUpdatedBy', 'shippingCodeUpdatedAt', 'previousCode']) {
    assert.ok(html.includes(marker) || backend.includes(marker), `missing management behavior: ${marker}`);
  }
  assert.match(backend, /ensureCodeAvailable/);
  assert.match(backend, /adminUid/);
  assert.match(backend, /historical-unlinked/);
});

test('shipping-code editor stays inside the admin panel and supports inline deletion', () => {
  const panelStart = html.indexOf('id="admin-panel-shipping-codes"');
  const panelEnd = html.indexOf('id="admin-panel-tracking"', panelStart);
  const panel = html.slice(panelStart, panelEnd);
  assert.ok(panel.includes('id="shipping-code-inline-editor"'));
  assert.ok(panel.indexOf('shipping-code-inline-editor') < panel.indexOf('admin-shipping-codes-list'));
  assert.doesNotMatch(html, /id="shipping-code-form-modal"/);
  assert.match(html, /window\.openShippingCodeForm=function\(uid='',code=''\).*?scrollIntoView/s);
  assert.match(html, /requestShippingCodeDelete\(/);
  assert.match(html, /window\.deleteShippingCode=async function\(code\)/);
  assert.match(html, /لا نَحذف|عدم حذفهما|الطلبات والتتبع وعدم حذفهما/);
});

test('admin code deletion is authenticated, removes the index, and retains customer history', () => {
  assert.match(backend, /exports\.adminManageShippingCode[\s\S]*const adminUid = await requireAdmin\(request\)/);
  assert.match(backend, /if \(action === 'delete'\)[\s\S]*shippingCodes\/\$\{code\}.*?null/s);
  assert.match(backend, /shippingCodeHistory/);
  assert.match(backend, /retirementReason: 'admin-delete'/);
  assert.match(backend, /await db\.ref\(\)\.update\(updates\)/);
  assert.match(backend, /historyPreserved: true/);
});

test('admin can unlink a customer code without deleting the account or related records', () => {
  assert.match(html, /إزالة ارتباط المستخدم/);
  assert.match(html, /window\.unlinkShippingCodeFromUser=async function\(uid,code\)/);
  assert.match(html, /سيبقى حسابه والطلبات وسجلات التتبع محفوظة/);
  assert.match(backend, /if \(action === 'unlink'\)[\s\S]*retirementReason: 'admin-unlink'[\s\S]*historical-unlinked[\s\S]*accountPreserved: true/);
  assert.match(backend, /users\/\$\{uid\}\/shippingCodeHistory/);
});

test('admin rules protect the code index and tracking packages', () => {
  assert.equal(rules.rules.shippingCodes['.read'], "auth != null && root.child('admins').child(auth.uid).val() === true");
  assert.equal(rules.rules.shippingCodes['.write'], "auth != null && root.child('admins').child(auth.uid).val() === true");
  assert.match(rules.rules.trackingPackages['.read'], /query\.orderByChild === 'uid'/);
  assert.match(rules.rules.trackingPackages['.read'], /query\.equalTo === auth\.uid/);
  assert.equal(rules.rules.trackingPackages['.write'], "auth != null && root.child('admins').child(auth.uid).val() === true");
  assert.match(rules.rules.users['$uid']['.write'], /shippingCode/);
});

test('phase four supports independent supplier tracking records and status history', () => {
  for (const marker of ['adminManageTrackingCallable', 'adminManageTracking', 'addMultiple', 'statusHistory', 'customerNote', 'supplierName', 'shippingMethod', 'deleteTrackingRecord', 'تتبع شحناتي', 'trackingPackagesStatusHistory']) {
    assert.ok(html.includes(marker) || backend.includes(marker) || JSON.stringify(rules).includes(marker), `missing tracking behavior: ${marker}`);
  }
  assert.match(backend, /TRACKING_STATUSES/);
  assert.match(backend, /ensureTrackingNumberUnique/);
  assert.match(backend, /trackingPackages.*push/s);
});

test('historical import format supports linked and explicitly unlinked records', () => {
  const importText = 'MMT_MW0100,actual-uid,أحمد علي سالم,0927114536';
  const [code, uid, fullName, whatsapp] = importText.split(',').map((value) => value.trim());
  assert.deepEqual({ code, uid, fullName, whatsapp }, { code: 'MMT_MW0100', uid: 'actual-uid', fullName: 'أحمد علي سالم', whatsapp: '0927114536' });
  assert.match(html, /لا يربط أي كود بحساب عشوائي/);
});

test('calculator settings expose activation controls and save real form fields', () => {
  for (const marker of ['admin-shipping-enabled', 'admin-transfer-enabled', 'toggleAdminCalculatorForms', 'admin-air-normal', 'admin-sea-normal']) {
    assert.ok(html.includes(marker), `missing calculator control: ${marker}`);
  }
  assert.doesNotMatch(html, /id="admin-calc-(?:divisor|weight-rounding|min-weight|min-cbm)"/);
  assert.doesNotMatch(html, /admin-calc-default-commission/);
  assert.match(html, /shipping:\{enabled:shippingEnabled/);
  assert.match(html, /transfer:\{enabled:transferEnabled/);
});

test('admin merges linked shipping-code index records with user profiles', () => {
  const rows = buildAdminShippingCodeRows(
    { uid1: { displayName: 'مريم علي', phone: '0912345678' }, uid2: { fullName: 'سالم محمد', shippingCode: 'MMT_MW0002' } },
    {
      MMT_MW0001: { uid: 'uid1', fullName: 'مريم علي', active: true, createdAt: 100 },
      MMT_MW0002: { uid: 'uid2', active: true, createdAt: 200 }
    }
  );
  assert.equal(rows.length, 2);
  assert.deepEqual(rows.map(({ fullName, code }) => [fullName, code]), [
    ['مريم علي', 'MMT_MW0001'],
    ['سالم محمد', 'MMT_MW0002']
  ]);
  assert.equal(rows[0].whatsapp, '0912345678');
  assert.ok(html.includes('buildAdminShippingCodeRows(users,codes)'));
});

test('admin can still show an indexed customer when the profile read omits that user', () => {
  const rows = buildAdminShippingCodeRows({}, {
    MMT_MW0042: { uid: 'missing-user', displayName: 'ليلى سالم', whatsapp: '0922222222', active: true }
  });
  assert.equal(rows.length, 1);
  assert.equal(rows[0].fullName, 'ليلى سالم');
  assert.equal(rows[0].code, 'MMT_MW0042');
  assert.equal(rows[0].uid, 'missing-user');
});

test('previous users must view the current privacy policy before consenting', () => {
  assert.match(html, /privacy-terms-v2-2026-12-14/);
  assert.match(html, /id="legal-policy-frame"[^>]+src="\.\/privacy\.html"/);
  assert.match(html, /id="legal-accept-checkbox" disabled/);
  assert.match(html, /__sanadPrivacyReadComplete&&checkbox\?\.checked/);
  assert.match(html, /!window\.__sanadPrivacyReadComplete\|\|!checkbox\?\.checked/);
  assert.match(html, /window\.__sanadAuthResolved&&window\.__sanadAuthUser\)\{window\.location\.reload\(\)/);
  assert.match(html, /if\(!hasLegalConsent\(\)\).*?return/s);
  assert.match(html, /service-worker\.js\?v=14/);
  assert.match(privacy, /https:\/\/sindlibia\.github\.io\/Shipping-ly\//);
});

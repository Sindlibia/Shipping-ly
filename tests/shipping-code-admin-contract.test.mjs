import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { buildAdminCustomerLookup, buildAdminShippingCodeRows } from '../shipping-code-admin-core.mjs';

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
  for (const marker of ['admin-shipping-enabled', 'toggleAdminCalculatorForms', 'admin-air-normal', 'admin-sea-normal']) {
    assert.ok(html.includes(marker), `missing calculator control: ${marker}`);
  }
  assert.match(html, /data-admin-tab="remittance-calculator"/);
  assert.match(html, /id="admin-panel-remittance-calculator"/);
  assert.match(html, /id="admin-transfer-enabled"/);
  assert.doesNotMatch(html, /id="admin-calc-(?:divisor|weight-rounding|min-weight|min-cbm)"/);
  assert.doesNotMatch(html, /admin-calc-default-commission/);
  assert.match(html, /const shippingEnabled=\$\('admin-shipping-enabled'\)\?\.checked===true/);
  assert.match(html, /await set\(ref\(db,'calculators\/shipping'\),cfg\)/);
  assert.match(html, /set\(ref\(db,'calculators\/remittance'\),cfg\)/);
  assert.doesNotMatch(html, /set\(ref\(db,'calculators\/transfer',cfg/);
});

test('shipping code list loads customer data even when ancillary order or package reads fail', () => {
  assert.match(html, /Promise\.allSettled\(\[\s*get\(ref\(db,'users'\)\),get\(ref\(db,'shippingCodes'\)\),get\(ref\(db,'orders'\)\),get\(ref\(db,'trackingPackages'\)\)/);
  assert.match(html, /adminShippingCodeRows=buildAdminShippingCodeRows\(users,codes\)/);
  assert.match(html, /window\.__adminOrders=Object\.values\(valueOf\(ordersResult\)\|\|\{\}\)/);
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

test('privacy agreement requires the current policy to be read and accepted before login', () => {
  assert.match(html, /id="login-legal-accept"[^>]+onchange="handleLegalConsentChange\(\)"/);
  assert.match(html, /href="\.\/privacy\.html">قراءة السياسة كاملة ثم العودة للتطبيق/);
  assert.doesNotMatch(html, /id="legal-consent-screen"|id="legal-policy-frame"/);
  assert.match(html, /window\.requireLegalConsent=function/);
  assert.match(html, /if\(!window\.requireLegalConsent\(\)\)return/);
  assert.match(html, /if\(!hasLegalConsent\(\)\).*?login-screen.*?classList\.remove/s);
  assert.match(html, /sanad_privacy_policy_read_version/);
  assert.match(privacy, /recordPolicyReadAtEnd/);
  assert.match(html, /service-worker\.js\?v=30/);
  assert.match(privacy, /https:\/\/sindlibia\.github\.io\/Shipping-ly\//);
});

test('admin tracking list uses resilient sources and displays customer name, phone, and code', () => {
  assert.match(html, /Promise\.allSettled\(\[get\(ref\(db,'trackingPackages'\)\),get\(ref\(db,'users'\)\),get\(ref\(db,'shippingCodes'\)\),adminListCustomerAccountsCallable\(\)\]\)/);
  assert.match(html, /customerPhone:customer\.phone/);
  assert.match(html, /<small>هاتف العميل<\/small>/);
  assert.match(html, /item\.shippingCode\|\|item\.personalShippingCode\|\|customer\.shippingCode/);
});

test('tracking record deletion uses an in-panel confirmation instead of native confirm', () => {
  assert.match(html, /requestTrackingRecordDelete/);
  assert.match(html, /cancelTrackingRecordDelete/);
  assert.match(html, /pendingTrackingRecordDelete!==String\(packageId\)/);
  assert.doesNotMatch(html, /deleteTrackingRecord=function\(packageId\)\{[^}]*confirm\(/);
  assert.match(backend, /if \(action === 'delete'\)[\s\S]*trackingPackages\/\$\{packageId\}[\s\S]*await packageRef\.remove\(\)/);
});

test('online user presence is self-writable and administrator-readable only', () => {
  assert.match(html, /onDisconnect\(sessionRef\)\.remove\(\)/);
  assert.match(html, /startAdminPresenceCount/);
  assert.match(html, /المستخدمون المتصلون الآن/);
  assert.equal(rules.rules.presence['.read'], "auth != null && root.child('admins').child(auth.uid).val() === true");
  assert.equal(rules.rules.presence['$uid']['.write'], "auth != null && auth.uid === $uid");
  assert.match(rules.rules.presence['$uid']['.read'], /auth.uid === \$uid/);
});

test('customer lookup supports historical name and phone fields with an indexed shipping code', () => {
  const lookup = buildAdminCustomerLookup({ uid3: { customerName: 'خالد علي', phoneNumber: '0911111111' } }, { MMT_MW0033: { uid: 'uid3', active: true } });
  assert.deepEqual(lookup.uid3, { uid: 'uid3', fullName: 'خالد علي', phone: '0911111111', shippingCode: 'MMT_MW0033' });
});

test('admin can delete only a selected no-code customer account and retains historical records', () => {
  assert.match(html, /حذف حساب بلا كود/);
  assert.match(html, /requestNoCodeCustomerDelete/);
  assert.match(html, /deleteNoCodeCustomerAccount/);
  assert.match(html, /سيُحذف تسجيل الدخول وملف العميل/);
  assert.match(html, /تُحفظ الطلبات وسجلات التتبع والشحن كما هي/);
  assert.match(backend, /exports\.adminDeleteCustomerWithoutCode = onCall[\s\S]*const adminUid = await requireAdmin\(request\)/);
  assert.match(backend, /adminSnapshot\.val\(\) === true/);
  assert.match(backend, /user\.shippingCode \|\| user\.personalShippingCode \|\| activeLinkedCode/);
  assert.match(backend, /getAuth\(\)\.deleteUser\(uid\)/);
  assert.match(backend, /\[`users\/\$\{uid\}`\]: null/);
  assert.match(backend, /\[`adminDeletedCustomerAccounts\/\$\{uid\}`\]: archive/);
  assert.match(backend, /ordersAndTrackingPreserved: true/);
  assert.equal(rules.rules.adminDeletedCustomerAccounts['.write'], false);
  assert.match(rules.rules.adminDeletedCustomerAccounts['.read'], /root\.child\('admins'\)/);
});


test('active customer list hides archived codes by default and supports explicit history view', () => {
  assert.match(html, /admin-shipping-code-show-archived/);
  assert.match(html, /showArchived/);
  assert.match(html, /visibleRows=adminShippingCodeRows\.filter/);
});

test('customer identity and tracking count are keyed to the account, not regenerated at login', () => {
  assert.match(html, /buildAdminShippingCodeRows\(users,codes\)/);
  assert.match(html, /shipping-code-admin-core\.mjs/);
  assert.match(html, /trackingCounts\[row\.uid\]\|\|0/);
  assert.match(html, /row\.trackingCount \?\? packages\.length/);
  assert.match(backend, /Idempotent: never generate a new code/);
  assert.match(backend, /retiredAt/);
  assert.match(backend, /profile-recovery/);
});


test('protected administration account cannot be archived or deleted', () => {
  assert.match(html, /protectedAdmin/);
  assert.match(html, /حساب الإدارة المحمي لا يمكن أرشفته/);
  assert.match(backend, /PROTECTED_ADMIN_EMAIL = 'waleedabodia1994@gmail.com'/);
  assert.match(backend, /حساب الإدارة المحمي لا يمكن حذفه أو أرشفته/);
  assert.match(rules.rules.users['$uid']['.write'], /waleedabodia1994@gmail\.com/);
});

test('profile completion handles concurrent assignment and hides technical internal errors', () => {
  assert.match(backend, /concurrent request may have committed the code first/);
  assert.match(html, /تعذر حفظ البيانات الآن/);
  assert.doesNotMatch(html, /profileCompletionError\(error\?\.message\)/);
});

test('admin UI converts Firebase internal and permission errors to Arabic messages', () => {
  const source = html.match(/^function humanizeSanadError[\s\S]*?^\}/m)?.[0];
  assert.ok(source, 'shared Firebase error formatter exists');
  const humanize = new Function(`${source}\nreturn humanizeSanadError`)();
  assert.match(humanize('internal'), /خلل داخلي/);
  assert.match(humanize({ code: 'functions/internal' }), /خلل داخلي/);
  assert.match(humanize({ code: 'database/permission-denied' }), /صلاحية/);
  assert.equal(humanize({ message: 'تعذر إكمال العملية' }), 'تعذر إكمال العملية');
  assert.match(html, /function showToast\(msg,type='default',soundCue=null\)\{msg=humanizeSanadError\(msg/);
  assert.doesNotMatch(html, /status\.textContent=error\?\.message\|\|error\?\.code/);
});

test('orders expose the shipping stages without a return-request workflow', () => {
  for (const marker of ['قيد التجهيز', 'وصل لمخزن الصين', 'في طريقها الى ليبيا', 'وصلت مقر الشركة', 'updateOrderStatus', 'stat-users']) {
    assert.ok(html.includes(marker), `missing order workflow marker: ${marker}`);
  }
  assert.doesNotMatch(html, /requestOrderReturn|requestOrderReturnCallable|openReturnWhatsApp/);
  assert.doesNotMatch(backend, /exports\.requestOrderReturn/);
  assert.match(html, /productImageCandidates\(orderImageSource\)\[0\]/);
  assert.match(html, /firstItem\.name/);
});

test('manual shipping-code UI and backend accept safe custom codes across assignment, import, display and tracking', () => {
  assert.match(html, /id="shipping-code-form-code"[^>]*maxlength="64"/);
  assert.match(html, /function isSafeManualShippingCode\(value\)/);
  assert.match(html, /window\.saveShippingCodeForm=async function\(\).*?isSafeManualShippingCode\(code\)/s);
  assert.match(html, /window\.requestShippingCodeDelete=function\(code\).*?isSafeManualShippingCode\(code\)/s);
  assert.match(html, /window\.requestShippingCodeUnlink=function\(uid,code\).*?isSafeManualShippingCode\(code\)/s);
  assert.match(html, /record=>!isSafeManualShippingCode\(record\.code\)/);
  assert.match(html, /const valid=isSafeManualShippingCode\(code\)/);
  assert.match(backend, /function cleanManualCode\(value\)[\s\S]*?isValidShippingCode\(code\)/);
  assert.match(backend, /from 1 to 64|1 إلى 64/);
  assert.doesNotMatch(html, /\^MMT_MW\\d\{4\}\$/);
  assert.doesNotMatch(backend, /shippingCode = String\(record\.shippingCode \|\| ''\)\.trim\(\)\.toUpperCase\(\)/);
});

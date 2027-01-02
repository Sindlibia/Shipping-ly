import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { countUniqueNotificationViews, isNotificationForUser } from '../notification-core.mjs';

const html = await readFile(new URL('../index.html', import.meta.url), 'utf8');
const rules = JSON.parse(await readFile(new URL('../database.rules.json', import.meta.url), 'utf8'));
const sw = await readFile(new URL('../service-worker.js', import.meta.url), 'utf8');
const readme = await readFile(new URL('../README.md', import.meta.url), 'utf8');

test('counts only unique, valid view receipts and never exposes their identities', () => {
  assert.equal(countUniqueNotificationViews({ userA: { viewedAt: 100 }, userB: { viewedAt: 200 } }), 2);
  assert.equal(countUniqueNotificationViews({ userA: { viewedAt: 100 }, invalid: { viewedAt: 0 }, malformed: null }), 1);
  assert.equal(countUniqueNotificationViews(null), 0);
  assert.equal(countUniqueNotificationViews(['not-a-receipt-map']), 0);
});

test('notification targeting preserves broadcast and targeted-user behavior', () => {
  assert.equal(isNotificationForUser({ audience: 'all' }, 'userA'), true);
  assert.equal(isNotificationForUser({ targetUid: 'userA' }, 'userA'), true);
  assert.equal(isNotificationForUser({ targetUid: 'userA' }, 'userB'), false);
  assert.equal(isNotificationForUser({ targetUids: ['userA'] }, 'userA'), true);
  assert.equal(isNotificationForUser({ targetUids: ['userA'] }, 'userB'), false);
});

test('view receipts are private to their owner and readable by admins only', () => {
  const viewRule = rules.rules['app-notification-views']['$noticeId'];
  assert.match(viewRule['.read'], /admins/);
  assert.match(viewRule['$uid']['.write'], /auth\.uid === \$uid/);
  assert.match(viewRule['$uid']['.write'], /viewsEnabledAt/);
  assert.match(viewRule['$uid']['.write'], /status/);
  assert.match(viewRule['$uid']['.write'], /targetUid/);
  assert.match(viewRule['$uid']['.write'], /targetUidsByUid/);
  assert.match(viewRule['$uid']['.validate'], /viewedAt/);
  assert.doesNotMatch(viewRule['$uid']['.validate'], /numChildren/);
});

test('admin notifications show a count only and delete the notice with its receipts', () => {
  assert.match(html, /app-notification-views\/\$\{id\}/);
  assert.match(html, /countUniqueNotificationViews\(viewSnap\.exists\(\)\?viewSnap\.val\(\):\{\}\)/);
  assert.match(html, /title='عدد المشاهدات الفريدة فقط؛ لا تُعرض أسماء أو معرفات المستخدمين'/);
  assert.match(html, /window\.deleteAdminNotification/);
  assert.match(html, /\[`app-notifications\/\$\{id\}`\]:null/);
  assert.match(html, /\[`app-notification-views\/\$\{id\}`\]:null/);
  assert.match(html, /viewsEnabledAt:now/);
  assert.match(html, /targetUidsByUid:\{\[uid\]:true\}/);
  assert.match(html, /onValue\(ref\(db,`app-notification-views\/\$\{id\}`\)/);
  assert.match(html, /adminNotificationViewUnsubscribes/);
});

test('service worker caches the notification module and uses a bumped cache version', () => {
  assert.match(sw, /sanad-pwa-v40/);
  assert.match(sw, /notification-core\.mjs/);
  assert.match(sw, /admin-orders-search-core\.mjs/);
  assert.match(sw, /new Request\(url, \{ cache: 'reload' \}\)/);
  assert.match(sw, /pathname\.endsWith\('\.mjs'\)/);
  assert.match(sw, /cache:'no-store'/);
});

test('documentation explains privacy and separate Firebase rules publishing', () => {
  assert.match(readme, /لا تكشف أسماء المستخدمين أو UIDs/);
  assert.match(readme, /إيصالات المشاهدة وقراءة العدادات وحذفها/);
});

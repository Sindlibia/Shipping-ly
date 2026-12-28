import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const [html, privacy, worker] = await Promise.all([
  readFile(new URL('../index.html', import.meta.url), 'utf8'),
  readFile(new URL('../privacy.html', import.meta.url), 'utf8'),
  readFile(new URL('../service-worker.js', import.meta.url), 'utf8')
]);

test('email and phone entry buttons remain clickable and consent failures are visible', () => {
  assert.match(html, /auth-email[^>]*onclick="showLoginStep\('email'\)"/);
  assert.match(html, /تسجيل الدخول برقم الهاتف غير متاح من داخل التطبيق حالياً/);
  assert.doesNotMatch(html, /auth-phone[^>]*onclick="showLoginStep\('phone'\)"/);
  assert.match(html, /window\.showLoginStep=window\.showLoginStep\|\|function\(step\)/);
  assert.doesNotMatch(html, /button\.disabled=!allowed/);
  assert.match(html, /للدخول، اقرأ سياسة الخصوصية كاملة/);
  assert.match(html, /window\.submitEmailAuth=window\.submitEmailAuth\|\|authModuleUnavailable/);
  assert.match(html, /window\.loginWithPhone=window\.loginWithPhone\|\|authModuleUnavailable/);
  assert.match(html, /signInWithPhoneNumber\(auth,phone,phoneRecaptchaVerifier\)/);
});

test('Firebase authentication module contains only one requireAdmin declaration', () => {
  const authModule = html.match(/<script type="module">([\s\S]*?)<\/script>/)?.[1] || '';
  const declarations = authModule.match(/\bfunction\s+requireAdmin\s*\(/g) || [];
  assert.equal(declarations.length, 1, 'duplicate top-level declarations prevent the whole ES module from starting');
  assert.match(authModule, /state\.adminPermissionResolved && state\.isAdmin === true/);
});

test('reading and accepting the current privacy policy is required before authentication', () => {
  assert.match(html, /sanad_privacy_policy_read_version/);
  assert.match(html, /window\.sanadHasLegalConsent=\(\)=>hasConsent\(\)&&hasReadPolicy\(\)/);
  assert.match(privacy, /recordPolicyReadAtEnd/);
  assert.match(privacy, /localStorage\.setItem\('sanad_privacy_policy_read_version', legalVersion\)/);
  assert.match(privacy, /https:\/\/sindlibia\.github\.io\/Shipping-ly\//);
  assert.match(privacy, /target="_top" rel="noopener">العودة إلى تطبيق سند/);
});

test('logout signs out without a blocking confirm and reports success or failure', () => {
  const start = html.indexOf('window.doLogout = async function(button){');
  const end = html.indexOf("document.getElementById('phone-input')", start);
  assert.notEqual(start, -1);
  assert.notEqual(end, -1);
  const logout = html.slice(start, end);
  assert.doesNotMatch(logout, /confirm\(/);
  assert.match(logout, /await signOut\(auth\)/);
  assert.match(logout, /تم تسجيل الخروج بنجاح/);
  assert.match(logout, /تعذر تسجيل الخروج/);
});

test('auth state cleanup isolates unsubscribe failures so they cannot block sign-out UI', () => {
  assert.match(html, /for\(const unsubscribe of state\.listeners\.splice\(0\)\)\{try\{unsubscribe&&unsubscribe\(\)\}catch\(error\)/);
  assert.match(html, /try\{stopUserPresence\(\)\}catch\(error\)/);
  assert.match(html, /try\{stopAdminPresenceCount\(\)\}catch\(error\)/);
});

test('service-worker updates refresh a stale page once after a new controller takes over', () => {
  assert.match(html, /navigator\.serviceWorker\.addEventListener\('controllerchange'/);
  assert.match(html, /sanad-pwa-refreshed:\$\{nextController\.scriptURL\}/);
  assert.match(html, /window\.location\.reload\(\)/);
});

test('service worker version changes to deliver the fix to installed phones', () => {
  assert.match(html, /service-worker\.js\?v=38/);
  assert.match(worker, /sanad-pwa-v38/);
});

test('admin order search is scoped to the dashboard orders panel', () => {
  assert.match(html, /id="admin-panel-orders"[\s\S]*?id="admin-orders-search"/);
});

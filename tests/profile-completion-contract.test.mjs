import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const html = await readFile(new URL('../index.html', import.meta.url), 'utf8');
const backend = await readFile(new URL('../functions/index.js', import.meta.url), 'utf8');

test('profile completion modal and all post-login entry points are removed', () => {
  assert.match(html, /id="login-screen"/);
  assert.doesNotMatch(html, /id="guest-login-btn"/);
  assert.match(html, /auth-email[^>]*onclick="showLoginStep\('email'\)"/);
  assert.match(html, /تسجيل الدخول برقم الهاتف غير متاح من داخل التطبيق حالياً/);
  assert.doesNotMatch(html, /auth-phone[^>]*onclick="showLoginStep\('phone'\)"/);
  assert.doesNotMatch(html, /profile-completion-modal|profile-completion-cta|showProfileCompletion|openProfileCompletion|submitProfileCompletion/);
  assert.doesNotMatch(html, /renderPersonalShippingCode\(\)|admin-shipping-code-visibility-settings/);
});

test('email/password registration validates required profile name and WhatsApp fields', () => {
  assert.match(html, /id="signup-full-name"/);
  assert.match(html, /id="signup-whatsapp"/);
  assert.match(html, /if\(!fullName\|\|!whatsapp\)return showLoginError/);
  assert.match(html, /if\(fullName\.split\(\/\\s\+\/u\)\.filter\(Boolean\)\.length<3\)/);
  assert.match(html, /if\(!normalizePhoneNumber\(whatsapp\)\)return showLoginError/);
  assert.match(html, /await completeCustomerProfile\(fullName,whatsapp\)/);
  assert.match(html, /signInWithPhoneNumber\(auth,phone,phoneRecaptchaVerifier\)/);
});

test('profile completion updates profile fields while preserving existing legacy values', () => {
  const start = backend.indexOf('exports.completeCustomerProfile = onCall');
  const end = backend.indexOf('\n\nconst isCustomerIdentificationCode', start);
  const callable = backend.slice(start, end);
  assert.notEqual(start, -1);
  assert.match(callable, /await userRef\.update\(patch\)/);
  assert.match(callable, /Preserve all legacy shippingCode fields and history/);
  assert.doesNotMatch(callable, /shippingCode\s*:/);
  assert.doesNotMatch(callable, /shippingCodeHistory\s*:/);
});

test('new customer IDs are preserved separately from legacy shipping codes', () => {
  assert.match(backend, /assignCustomerIdentificationCode = onCall/);
  assert.match(backend, /MM_MW\[0-9\]\{4\}/);
  assert.match(html, /customerId/);
  assert.doesNotMatch(html, /shippingCode:\s*state\.userData/);
});

test('local account archive does not force a Firebase sign-out during login', () => {
  assert.match(html, /local account archive flag found/);
  assert.doesNotMatch(html, /if\(state\.userData\.accountStatus==='disabled'\)\{[\s\S]*?await signOut\(auth\)/);
});

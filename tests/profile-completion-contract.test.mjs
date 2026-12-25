import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const html = await readFile(new URL('../index.html', import.meta.url), 'utf8');

test('profile completion modal and all post-login entry points are removed', () => {
  assert.match(html, /id="login-screen"/);
  assert.doesNotMatch(html, /id="guest-login-btn"/);
  assert.match(html, /auth-email[^>]*onclick="showLoginStep\('email'\)"/);
  assert.match(html, /تسجيل الدخول برقم الهاتف غير متاح من داخل التطبيق حالياً/);
  assert.doesNotMatch(html, /auth-phone[^>]*onclick="showLoginStep\('phone'\)"/);
  assert.doesNotMatch(html, /profile-completion-modal|profile-completion-cta|showProfileCompletion|openProfileCompletion|submitProfileCompletion/);
  assert.match(html, /const code=state\.userData\?\.shippingCode\|\|state\.userData\?\.personalShippingCode\|\|state\.userData\?\.personalCode/);
});

test('email/password registration requires the profile name and WhatsApp fields used by profile completion', () => {
  assert.match(html, /id="signup-full-name"/);
  assert.match(html, /id="signup-whatsapp"/);
  assert.match(html, /if\(!fullName\|\|!whatsapp\)return showLoginError/);
  assert.match(html, /if\(fullName\.split\(\/\\s\+\/u\)\.filter\(Boolean\)\.length<3\)/);
  assert.match(html, /if\(!normalizePhoneNumber\(whatsapp\)\)return showLoginError/);
  assert.match(html, /await completeCustomerProfile\(fullName,whatsapp\)/);
  assert.match(html, /signInWithPhoneNumber\(auth,phone,phoneRecaptchaVerifier\)/);
});


test('local account archive does not force a Firebase sign-out during login', () => {
  assert.match(html, /local account archive flag found/);
  assert.doesNotMatch(html, /if\(state\.userData\.accountStatus==='disabled'\)\{[\s\S]*?await signOut\(auth\)/);
});


test('protected developer admin is restored from a previous local archive on login', () => {
  assert.match(html, /isProtectedAdmin/);
  assert.match(html, /accountStatus:'active'/);
  assert.match(html, /استعادة حساب الإدارة/);
});


test('shipping-code visibility is an administrator setting and does not remove stored codes', () => {
  assert.match(html, /id="admin-hide-shipping-code"/);
  assert.match(html, /settings\/shippingCodeVisibility/);
  assert.match(html, /saveShippingCodeVisibilitySettings/);
  assert.match(html, /function applyShippingCodeVisibility/);
  assert.match(html, /customerShippingCode\(i\.shippingCode\)/);
  assert.match(html, /customerShippingCode\(record\.personalCode/);
  assert.match(html, /shippingCodeVisibilitySnap/);
  assert.doesNotMatch(html, /state\.userData\.shippingCode\s*=\s*null/);
});

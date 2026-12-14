import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const html = await readFile(new URL('../index.html', import.meta.url), 'utf8');

test('profile completion modal and all post-login entry points are removed', () => {
  assert.match(html, /id="login-screen"/);
  assert.doesNotMatch(html, /id="guest-login-btn"/);
  assert.match(html, /auth-email[^>]*onclick="showLoginStep\('email'\)"/);
  assert.match(html, /auth-phone[^>]*onclick="showLoginStep\('phone'\)"/);
  assert.doesNotMatch(html, /profile-completion-modal|profile-completion-cta|showProfileCompletion|openProfileCompletion|submitProfileCompletion/);
  assert.match(html, /const code=state\.userData\?\.shippingCode;if\(!code\)\{showToast\(/);
});

test('new email-account registration still requires name and WhatsApp', () => {
  assert.match(html, /id="signup-full-name"/);
  assert.match(html, /id="signup-whatsapp"/);
  assert.match(html, /if\(emailMode==='signup'\)\{\s*if\(fullName\.split\(\/\\s\+\/u\)\.filter\(Boolean\)\.length<3\)/);
  assert.match(html, /if\(!normalizePhoneNumber\(whatsapp\)\)return showLoginError\('أدخل رقم واتساب ليبي صحيحاً\.'\)/);
  assert.match(html, /await completeCustomerProfile\(fullName,whatsapp\)/);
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

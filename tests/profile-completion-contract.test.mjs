import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const html = await readFile(new URL('../index.html', import.meta.url), 'utf8');

test('profile completion is optional during sign-in and available from the shipping-code card', () => {
  const phoneSignIn = html.slice(html.indexOf('window.confirmPhoneCode'), html.indexOf('window.doLogout'));
  const authStateHandler = html.slice(html.indexOf('onAuthStateChanged(auth'), html.indexOf('function updateProfileDisplay()'));

  assert.doesNotMatch(phoneSignIn, /showProfileCompletion\(\)/);
  assert.doesNotMatch(authStateHandler, /showProfileCompletion\(\)/);
  assert.match(html, /id="profile-completion-cta"[^>]*onclick="openProfileCompletion\(\)"/);
  assert.match(html, /window\.openProfileCompletion=function\(\)/);
  assert.match(html, /window\.copyShippingCodeValue=async function\(button\)\{\s*const code=state\.userData\?\.shippingCode;if\(!code\)\{showProfileCompletion\(\);return\}/);
});

test('new email-account registration still collects profile details and creates the shipping code', () => {
  assert.match(html, /if\(emailMode==='signup'\)\{\s*if\(fullName\.split\(\/\\s\+\/u\)\.filter\(Boolean\)\.length<3\)/);
  assert.match(html, /await completeCustomerProfile\(fullName,whatsapp\)/);
});

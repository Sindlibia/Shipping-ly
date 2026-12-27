import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const html = await readFile(new URL('../index.html', import.meta.url), 'utf8');

test('admin navigation adds concise context without removing current sections or actions', () => {
  assert.match(html, /id="admin-navigation-hint"/);
  for (const tab of ['orders','invoices','accounting','shipping-codes','tracking','shipments','products','bulk-import','banners','notifications','sanad-bot','calculators','remittance-calculator','shipping-profit','china-warehouse','settings']) {
    assert.match(html, new RegExp(`data-admin-tab="${tab}"`));
  }
  assert.match(html, /filterAdminCategory\('operations'\)/);
  assert.match(html, /filterAdminCategory\('store'\)/);
  assert.match(html, /filterAdminCategory\('settings'\)/);
});

test('admin permission check starts before slow profile work and a pending access click opens after verified success', () => {
  const authStart=html.indexOf('onAuthStateChanged(auth, async (user) =>');
  const authEnd=html.indexOf('function updateProfileDisplay()',authStart);
  const authFlow=html.slice(authStart,authEnd);
  const permissionStart=authFlow.indexOf('state.adminPermissionPromise=withTimeout(get(ref(db,`admins/${permissionUid}`))');
  const profileRead=authFlow.indexOf('withTimeout(get(ref(db, `users/${user.uid}`))');
  assert.ok(permissionStart>=0&&profileRead>permissionStart,'the Firebase admin check must begin before user profile reads and ID assignment');
  assert.match(authFlow,/await state\.adminPermissionPromise/);
  assert.match(authFlow,/state\.adminPermissionResolved=true/);
  const accessStart=html.indexOf('window.requestAdminAccess = function(){');
  const accessEnd=html.indexOf('window.closeAdmin = function()',accessStart);
  const access=html.slice(accessStart,accessEnd);
  assert.match(access,/state\.adminOpenPending=true/,'one click should be retained while verification is in flight');
  assert.match(authFlow,/if\(state\.adminOpenPending\)\{state\.adminOpenPending=false;if\(state\.isAdmin\)window\.openAdmin\?\.\(\)/,'the panel auto-opens as soon as Firebase confirms admin access');
});

test('header admin shortcut calls the guarded access request and is revealed only for Firebase-confirmed admins', () => {
  assert.match(html, /class="header-icon hidden"[^>]*id="admin-header-entry"/);
  assert.match(html, /id="admin-header-entry"[^>]*onclick="requestAdminAccess\(\)"/);
  const update = html.match(/function updateAdminUI\(\)\{([^\n]+)\}/)?.[1] || '';
  assert.match(update, /if\(state\.isAdmin\).*?headerEntry\?\.classList\.remove\('hidden'\)/);
  assert.match(update, /else if\(state\.adminPermissionResolved\).*?headerEntry\?\.classList\.add\('hidden'\)/);
});

test('cart and admin order cards try available product and SKU images before the local fallback', () => {
  assert.match(html, /function productImageCandidates\(product\)/);
  assert.match(html, /product\?\.skuVariant\?\.imgUrl/);
  assert.match(html, /product\?\.originalProduct\?\.images/);
  assert.match(html, /attachProductImageFallback\(el\.querySelector\('\.cart-item-img'\),item\)/);
  assert.match(html, /productImageCandidates\(adminOrderImageSource\)\[0\]/);
  assert.match(html, /attachProductImageFallback\(el\.querySelector\('\.admin-order-product-img'\),adminOrderImageSource\)/);
});

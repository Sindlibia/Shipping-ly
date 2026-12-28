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
  const permissionStart=authFlow.indexOf('runAdminPermissionCheck(permissionUid,3)');
  const profileRead=authFlow.indexOf('withTimeout(get(ref(db, `users/${user.uid}`))');
  assert.ok(permissionStart>=0&&profileRead>permissionStart,'the Firebase admin check must begin before user profile reads and ID assignment');
  assert.match(authFlow,/await state\.adminPermissionPromise/);
  assert.match(html,/function runAdminPermissionCheck\(uid,attempts=3\)/);
  assert.match(html,/adminSnap\.exists\(\)&&isAdminRecord\(adminSnap\.val\(\)\)/);
  assert.match(html,/for\(let attempt=1;attempt<=attempts;attempt\+\+\)/);
  assert.doesNotMatch(authFlow,/state\.isAdmin\s*=\s*localStorage/,'cached admin hints must never grant access');
  const accessStart=html.indexOf('window.requestAdminAccess = function(){');
  const accessEnd=html.indexOf('window.closeAdmin = function()',accessStart);
  const access=html.slice(accessStart,accessEnd);
  assert.match(access,/state\.adminOpenPending=true/,'one click should be retained while verification is in flight');
  assert.match(html,/if\(state\.adminOpenPending\)\{state\.adminOpenPending=false;if\(state\.isAdmin\)window\.openAdmin\?\.\(\)/,'the panel auto-opens as soon as Firebase confirms admin access');
});

test('header admin shortcut calls the guarded access request and is revealed only for Firebase-confirmed admins', () => {
  assert.match(html, /class="header-icon hidden"[^>]*id="admin-header-entry"/);
  assert.match(html, /id="admin-header-entry"[^>]*onclick="requestAdminAccess\(\)"/);
  const update = html.match(/function updateAdminUI\(\)\{([^\n]+)\}/)?.[1] || '';
  assert.match(update, /verified=state\.user&&state\.adminPermissionResolved&&state\.isAdmin===true/);
  assert.match(update, /retryAvailable=!!state\.user&&\(!state\.adminPermissionResolved\|\|!!state\.adminPermissionError\)/);
  assert.match(update, /headerEntry\?\.classList\.toggle\('hidden',!verified&&!retryAvailable\)/);
  assert.match(html,/if\(state\.adminPermissionError\)\{state\.adminOpenPending=true;state\.adminPermissionResolved=false;state\.adminPermissionError=null;updateAdminUI\(\);.*?runAdminPermissionCheck\(state\.user\.uid,3\)/);
});

test('cart and admin order cards try available product and SKU images before the local fallback', () => {
  assert.match(html, /function productImageCandidates\(product\)/);
  assert.match(html, /source\?\.image_url/);
  assert.match(html, /source\?\.mainImage/);
  assert.match(html, /source\?\.picUrl/);
  assert.match(html, /attachProductImageFallback\(el\.querySelector\('\.cart-item-img'\),item\)/);
  assert.match(html, /getAdminOrderImageSource\(o\.items,state\.products\)/);
  assert.match(html, /attachProductImageFallback\(el\.querySelector\('\.admin-order-product-img'\),adminOrderImageSource\)/);
});

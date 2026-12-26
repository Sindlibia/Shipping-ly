import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const html = await readFile(new URL('../index.html', import.meta.url), 'utf8');
const rules = JSON.parse(await readFile(new URL('../database.rules.json', import.meta.url), 'utf8'));
const warehouseRules = rules.rules.settings.chinaWarehouse;

const address = '佛山市南海区里水镇里和路得胜段99号 B1号仓库';
const phone1 = '+8617620978040';
const phone2 = '+8613268383710';

test('homepage keeps the existing shopping surface and adds the requested contiguous phase-one blocks', () => {
  for (const marker of ['id="home-search"', 'id="home-products"', 'id="screen-stores"', 'id="screen-cart"', 'id="screen-orders"', 'id="screen-account"']) {
    assert.ok(html.includes(marker), `existing feature missing: ${marker}`);
  }
  const search = html.indexOf('id="home-main-search-title"');
  const air = html.indexOf("openShippingInfo('air')");
  const sea = html.indexOf("openShippingInfo('sea')");
  const warehouse = html.indexOf('id="china-warehouse-card"');
  assert.ok(search >= 0 && search < air && air < warehouse, 'homepage search and shipping blocks are not in the required order');
  assert.ok(sea > air && sea < warehouse, 'sea option is missing from the shipping options block');
  assert.ok(!html.includes('id="home-order-link-cta"'));
  assert.ok(!html.includes('الطريقة الأساسية: اطلب المنتج برابطه'));
  assert.ok(html.includes('id="home-search" placeholder="اسم المنتج أو رابط 1688 / Taobao"'));
  assert.ok(html.includes("id=\"nav-stores\" onclick=\"showScreen('screen-stores')\""));
  assert.ok(!html.includes('#screen-home .quick-access'));
});

test('warehouse card contains exact initial data and working copy handlers', () => {
  assert.ok(html.includes(address));
  assert.ok(html.includes(phone1));
  assert.ok(html.includes(phone2));
  assert.ok(html.includes('onclick="copyWarehouseValue(this)"'));
  assert.ok(html.includes('window.copyWarehouseValue=async function'));
  assert.ok(html.includes("window.openShippingInfo=function(method)"));
  assert.ok(html.includes("showScreen('screen-calculators')"));
});

test('admin section supports authorized edit, preview, save, and dynamic loading', () => {
  for (const fragment of [
    'China Warehouse Settings',
    'id="admin-warehouse-address"',
    'id="admin-warehouse-phone-1"',
    'id="admin-warehouse-phone-2"',
    'previewChinaWarehouseSettings()',
    'saveChinaWarehouseSettings()',
    "ref(db,'settings/chinaWarehouse')",
    'if(!requireAdmin())return'
  ]) assert.ok(html.includes(fragment), `missing admin integration: ${fragment}`);
});

test('database rules allow authenticated reads and administrator-only writes with bounded fields', () => {
  assert.equal(warehouseRules['.read'], 'auth != null');
  assert.equal(warehouseRules['.write'], "auth != null && root.child('admins').child(auth.uid).val() === true");
  assert.match(warehouseRules['.validate'], /address/);
  assert.match(warehouseRules['.validate'], /phone1/);
  assert.match(warehouseRules['.validate'], /phone2/);
  assert.match(warehouseRules['.validate'], /length <= 240/);
  assert.match(warehouseRules['.validate'], /length <= 30/);
});

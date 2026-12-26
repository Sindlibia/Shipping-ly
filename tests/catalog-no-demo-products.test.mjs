import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const html = await readFile(new URL('../index.html', import.meta.url), 'utf8');
const worker = await readFile(new URL('../cloudflare/worker.js', import.meta.url), 'utf8');
const functions = await readFile(new URL('../functions/index.js', import.meta.url), 'utf8');
const rules = JSON.parse(await readFile(new URL('../database.rules.json', import.meta.url), 'utf8'));

test('no demo product catalog or admin control can repopulate an empty store', () => {
  assert.doesNotMatch(html, /DEMO_PRODUCTS|seedData\s*\(|بيانات افتراضية/);
  assert.match(html, /state\.products\s*=\s*productEntries\.filter/);
  assert.match(html, /const cachedProducts\s*=\s*readCachedProducts\(\)/);
  assert.match(html, /!isLegacyDemoProduct\(p\)/);
  assert.match(html, /onValue\(ref\(db,'products'\), snap => \{[\s\S]*?isLegacyDemoProduct[\s\S]*?state\.products=entries\.filter/);
});

test('known legacy demo products are hidden by exact signature and never deleted from Firebase', () => {
  assert.match(html, /LEGACY_DEMO_PRODUCT_SIGNATURES = new Map\(\[/);
  for (const id of ['1', '2', '3', '4', '5', '6']) {
    assert.match(html, new RegExp(`\\['${id}', \\[`));
  }
  assert.match(html, /Boolean\(signature&&String\(product\?\.name\|\|'\'\)===signature\[0\]&&String\(product\?\.image\|\|'\'\)===signature\[1\]\)/);
  assert.match(html, /hiddenDemoEntries = productEntries\.filter/);
  assert.match(html, /productEntries\.filter\(\(\[key\]\)=>!hiddenDemoKeys\.has\(String\(key\)\)\)/);
  assert.match(html, /hiddenDemoEntries=entries\.filter/);
  assert.match(html, /entries\.filter\(\(\[key\]\)=>!hiddenDemoKeys\.has\(String\(key\)\)\)/);
  assert.match(html, /records are deliberately preserved/);
  assert.doesNotMatch(html, /remove\(ref\(db,`products\/\$\{key\}`\)\)/);
});

test('UAD Worker verifies Firebase tokens and supports authenticated search and image search', () => {
  assert.match(worker, /crypto\.subtle\.verify\('RSASSA-PKCS1-v1_5'/);
  assert.match(worker, /securetoken@system\.gserviceaccount\.com/);
  assert.doesNotMatch(worker, /const decodeJwt\s*=/);
  assert.match(worker, /normaliseItemForApp\(result, channel, url \|\| canonicalUadItemUrl\(goodsId, channel\), goodsId\)/);
  assert.match(worker, /descriptionHtml: description\.slice\(0, 40000\), specifications: specs/);
  assert.match(worker, /function normaliseRecords\(payload, channel\)/);
  assert.match(worker, /url: sourceUrl,/);
  assert.match(worker, /https:\/\/item\.taobao\.com\/item\.htm\?id=/);
  assert.match(worker, /https:\/\/detail\.1688\.com\/offer\/\$\{encodeURIComponent\(goodsId\)\}\.html/);
  assert.match(worker, /action === 'imageSearch'/);
  assert.match(worker, /UAD_API_KEY/);
});

test('opening a store does not trigger paid default searches for either source', () => {
  assert.doesNotMatch(html, /autoLoadedStoreChannels\.has\(s\)/);
  assert.doesNotMatch(html, /currentStore==='taobao'\?'女装':'wireless headphones'/);
  assert.match(html, /const request=\+\+storeSearchRequestSequence,keyword=String\(\$\('store-search'\)\?\.value\|\|''\)\.trim\(\)/);
  assert.match(html, /p\.store===currentStore/);
});

test('Weidian can be saved and loaded for details-only synchronization, not search', () => {
  assert.match(html, /product-sync-market-weidian[\s\S]{0,120}includes\('weidian'\)/);
  assert.match(html, /product-sync-market-weidian[\s\S]{0,80}\?\['weidian'\]/);
  assert.match(html, /UAD v2 موثق لتفاصيل المنتج فقط؛ لا بحث كلمات أو صور/);
  assert.match(worker, /function itemChannelNumber\(value\)/);
  assert.match(worker, /if \(channel === 'weidian' \|\| channel === '3'\) return 3/);
  assert.doesNotMatch(worker.slice(worker.indexOf('function channelNumber'), worker.indexOf('function itemChannelNumber')), /weidian|channel === '3'/);
  assert.match(worker, /let channel = action === 'imageSearch' \? 2 : \['syncItem', 'item'\]\.includes\(action\) \? itemChannelNumber\(input\.channel\) : channelNumber\(input\.channel\)/);
  assert.match(worker, /action === 'syncItem'[\s\S]*?\['1688\.com', 'taobao\.com', 'tmall\.com', 'weidian\.com'\]/);
});

test('UAD sync remains admin-only and sync records/settings are client-write protected', () => {
  assert.match(worker, /\['status', 'test', 'monitor', 'prefill', 'syncItem'\]\.includes\(action\)/);
  assert.match(worker, /const admin = await isAdmin\(request, claims\)/);
  assert.match(worker, /if \(!admin\) return responseJson\(\{ error: 'admin_required'/);
  for (const path of ['product_sync', 'product_sync_lock', 'sync_logs', 'product_price_history', 'sync_settings', 'marketplace_settings']) {
    assert.equal(rules.rules[path]?.['.read'], false, `${path} must not be client-readable`);
    assert.equal(rules.rules[path]?.['.write'], false, `${path} must not be client-writable`);
  }
  assert.equal(rules.rules.settings.productSyncVisibility['.write'], false);
  assert.equal(rules.rules.uad_saved_products['.read'], "auth != null && root.child('admins').child(auth.uid).val() === true");
  assert.equal(rules.rules.uad_saved_products['.write'], "auth != null && root.child('admins').child(auth.uid).val() === true");
  assert.doesNotMatch(functions, /settings\/uadStarsApiKey|saveKey/);
});

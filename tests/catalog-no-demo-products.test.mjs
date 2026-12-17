import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const html = await readFile(new URL('../index.html', import.meta.url), 'utf8');
const worker = await readFile(new URL('../cloudflare/worker.js', import.meta.url), 'utf8');

test('no demo product catalog or admin control can repopulate an empty store', () => {
  assert.doesNotMatch(html, /DEMO_PRODUCTS|seedData\s*\(|بيانات افتراضية/);
  assert.match(html, /state\.products\s*=\s*productEntries\.filter/);
  assert.match(html, /const cachedProducts\s*=\s*readCachedProducts\(\)/);
  assert.match(html, /!isLegacyDemoProduct\(p\)/);
  assert.match(html, /onValue\(ref\(db,'products'\), snap => \{[\s\S]*?isLegacyDemoProduct[\s\S]*?state\.products=entries\.filter/);
});

test('legacy cleanup is restricted to the six known keys and exact name/image pairs', () => {
  assert.match(html, /LEGACY_DEMO_PRODUCT_SIGNATURES = new Map\(\[/);
  for (const id of ['1', '2', '3', '4', '5', '6']) {
    assert.match(html, new RegExp(`\\['${id}', \\[`));
  }
  assert.match(html, /Boolean\(signature&&String\(product\?\.name\|\|'\'\)===signature\[0\]&&String\(product\?\.image\|\|'\'\)===signature\[1\]\)/);
  assert.match(html, /legacyDemoEntries\.map\(\(\[key\]\)=>remove\(ref\(db,`products\/\$\{key\}`\)\)/);
  assert.match(html, /legacy demo cleanup requires admin permission/);
});

test('UAD Worker verifies Firebase tokens and supports authenticated search and image search', () => {
  assert.match(worker, /crypto\.subtle\.verify\('RSASSA-PKCS1-v1_5'/);
  assert.match(worker, /securetoken@system\.gserviceaccount\.com/);
  assert.doesNotMatch(worker, /const decodeJwt\s*=/);
  assert.match(worker, /product: normaliseItemForApp\(result, channel\)/);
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
  assert.match(html, /const keyword=\(\$\('store-search'\)\?\.value\|\|''\)\.trim\(\)/);
  assert.match(html, /p\.store===currentStore/);
});

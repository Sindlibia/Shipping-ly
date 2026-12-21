'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const core = require('../functions/bulk-import-scheduler-core');

test('accepts HTTPS product URLs from the two import platforms and rejects unsafe targets', () => {
  assert.equal(core.validateProductUrl('https://detail.1688.com/offer/123.html').platform, '1688');
  assert.equal(core.validateProductUrl('https://item.taobao.com/item.htm?id=123').platform, 'taobao');
  assert.equal(core.validateProductUrl('http://127.0.0.1/admin').valid, false);
  assert.equal(core.validateProductUrl('https://evil1688.com/product').valid, false);
  assert.equal(core.validateProductUrl('https://user:pass@taobao.com/item').valid, false);
});

test('extracts original product text, image and CNY range without selecting a guessed price', () => {
  const page = `# Product title\n<meta property="og:image" content="https://img.example.com/item.jpg">\n价格：¥18-29\n颜色：黑色，白色\n`;
  const result = core.extractProductData(page, 'https://item.taobao.com/item.htm?id=1', 'taobao');
  assert.equal(result.name, 'Product title');
  assert.equal(result.priceCNY, null);
  assert.equal(result.priceMinCNY, 18);
  assert.equal(result.priceMaxCNY, 29);
  assert.equal(result.priceStatus, 'range');
  assert.equal(result.image, 'https://img.example.com/item.jpg');
  assert.match(result.originalProduct.colors, /黑色/);
  assert.equal(result.imageValidated, false);
});

test('reads CNY Product JSON-LD offers and preserves structured descriptions', () => {
  const page = `<script type="application/ld+json">{"@type":"Product","name":"实物产品","description":"商品描述","image":"https://cdn.example.com/p.jpg","offers":{"priceCurrency":"CNY","price":"19.50"}}</script>`;
  const result = core.extractProductData(page, 'https://detail.1688.com/offer/123.html', '1688');
  assert.equal(result.priceStatus, 'single');
  assert.equal(result.priceCNY, 19.5);
  assert.equal(result.originalProduct.name, '实物产品');
  assert.equal(result.description, '商品描述');
});

test('marks structured and visible price conflicts ambiguous rather than selecting one', () => {
  const page = `<script type="application/ld+json">{"@type":"Product","name":"商品","offers":{"priceCurrency":"CNY","price":"19.50"}}</script><div>售价 ¥21</div>`;
  const result = core.extractProductData(page, 'https://detail.1688.com/offer/123.html', '1688');
  assert.equal(result.priceCNY, null);
  assert.equal(result.priceStatus, 'ambiguous');
  assert.equal(result.priceMinCNY, 19.5);
  assert.equal(result.priceMaxCNY, 21);
});

test('marks multiple displayed prices ambiguous and defaults schedule disabled', () => {
  const result = core.extractProductData('售价 ¥10\n起批价 ¥8', 'https://item.taobao.com/item.htm?id=1', 'taobao');
  assert.equal(result.priceCNY, null);
  assert.equal(result.priceStatus, 'ambiguous');
  const settings = core.normalizeSettings();
  assert.equal(settings.enabled, false);
  assert.equal(settings.intervalMinutes, 1440);
  assert.equal(settings.batchSize, 2);
});

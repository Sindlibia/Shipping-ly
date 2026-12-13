import test from 'node:test';
import assert from 'node:assert/strict';
import {
  extractBulkProductData,
  isBulkProductReady,
  normalizeBulkImageUrl,
  parseBulkPrice
} from '../bulk-import-core.mjs';

test('normalizes CDN URLs without dropping signed/query parameters', () => {
  const url = normalizeBulkImageUrl('//img.alicdn.com/item/photo.avif?x-oss-process=image/resize,w_800&auth_key=abc');
  assert.equal(url, 'https://img.alicdn.com/item/photo.avif?x-oss-process=image/resize,w_800&auth_key=abc');
  assert.equal(normalizeBulkImageUrl('https://img.alicdn.com/photo.jpg?sig=abc.'), 'https://img.alicdn.com/photo.jpg?sig=abc.');
  assert.equal(normalizeBulkImageUrl('javascript:alert(1)'), '');
});

test('extracts images from markdown, lazy HTML attributes, and protocol-relative URLs', () => {
  const parsed = extractBulkProductData([
    '# حقيبة جلدية',
    '<img data-src="//img.alicdn.com/item/main.webp?token=1">',
    '![detail](https://cbu01.alicdn.com/item/detail.jpg?x=2)',
    '¥ 129.50'
  ].join('\n\n'), { url: 'https://detail.1688.com/offer/1.html', platform: '1688' });
  assert.equal(parsed.image, 'https://img.alicdn.com/item/main.webp?token=1');
  assert.equal(parsed.images.length, 2);
  assert.equal(parsed.name, 'حقيبة جلدية');
});

test('does not invent a product title or a missing price', () => {
  const parsed = extractBulkProductData('![image](https://img.alicdn.com/item/photo.jpg)', { url: 'https://item.taobao.com/item.htm?id=1', platform: 'taobao' });
  assert.equal(parsed.name, '');
  assert.equal(parsed.priceCNY, null);
  assert.equal(parsed.priceStatus, 'missing');
  assert.equal(isBulkProductReady({ ...parsed, imageValidated: true }), false);
});

test('accepts a single explicit CNY amount and rejects ranges or ambiguity', () => {
  assert.equal(parseBulkPrice('السعر الحالي ¥ 1,299.99').priceCNY, 1299.99);
  assert.equal(parseBulkPrice('السعر ¥19 - 39').priceStatus, 'range');
  assert.equal(parseBulkPrice('¥19 و ¥39').priceStatus, 'ambiguous');
  assert.equal(parseBulkPrice('$12 USD').priceStatus, 'missing');
  assert.equal(parseBulkPrice('¥0').priceStatus, 'missing');
});

test('preserves Chinese variant/specification source text for separate translation', () => {
  const parsed = extractBulkProductData([
    '# 女式皮包',
    '颜色：黑色、棕色',
    '尺码：小号、大号',
    '材质：牛皮',
    '型号：AB-12',
    '¥ 88'
  ].join('\n'), { url: 'https://item.taobao.com/item.htm?id=5', platform: 'taobao' });
  assert.equal(parsed.colors, '黑色、棕色');
  assert.equal(parsed.sizes, '小号、大号');
  assert.match(parsed.specifications, /型号：AB-12/);
  assert.equal(parsed.materials, '牛皮');
  assert.equal(parsed.priceCNY, 88);
});

test('publish readiness requires positive reviewed price and validated image', () => {
  const base = { name: 'منتج', priceCNY: 88, priceStatus: 'single', image: 'https://img.alicdn.com/p.jpg', imageValidated: true };
  assert.equal(isBulkProductReady(base), true);
  assert.equal(isBulkProductReady({ ...base, priceCNY: 0 }), false);
  assert.equal(isBulkProductReady({ ...base, imageValidated: false }), false);
  assert.equal(isBulkProductReady({ ...base, priceStatus: 'range', priceCNY: null }), false);
});

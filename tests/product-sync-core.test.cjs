'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const core = require('../functions/product-sync-core');

test('accepts only source URLs that map to documented UAD marketplace channels', () => {
  assert.deepEqual(core.sourceDescriptor({ store: '1688', sourceUrl: 'https://detail.1688.com/offer/123.html' }).channel, 1);
  assert.deepEqual(core.sourceDescriptor({ store: 'taobao', url: 'https://item.taobao.com/item.htm?id=opaque' }).channel, 2);
  const tmall = core.sourceDescriptor({ store: 'tmall', sourceUrl: 'https://detail.tmall.com/item.htm?id=opaque' });
  assert.equal(tmall.channel, 2);
  assert.equal(tmall.marketplace, 'tmall');
  assert.equal(tmall.capability, 'details_only');
  assert.equal(core.sourceDescriptor({ store: 'taobao', sourceUrl: 'https://detail.tmall.com/item.htm?id=legacy' }).marketplace, 'taobao');
  const weidian = core.sourceDescriptor({ store: 'weidian', sourceUrl: 'https://weidian.com/item.html?itemID=opaque' });
  assert.equal(weidian.channel, 3);
  assert.equal(weidian.capability, 'details_only');
  assert.equal(weidian.supported, true);
  for (const store of ['Alibaba', 'AliExpress', 'Pinduoduo']) {
    assert.equal(core.sourceDescriptor({ store, sourceUrl: 'https://example.com/product/1' }).supported, false);
  }
  assert.equal(core.sourceDescriptor({ store: 'weidian', sourceUrl: 'https://weidian.com/item.html?id=1' }).supported, true);
  assert.equal(core.sourceDescriptor({ store: 'taobao', sourceUrl: 'https://detail.1688.com/offer/1.html' }).reason, 'store_url_mismatch');
  assert.equal(core.sourceDescriptor({ store: '1688', sourceUrl: 'http://detail.1688.com/offer/1.html' }).supported, false);
});

test('price validation uses fixed decimal units and ignores invalid or zero source prices', () => {
  assert.equal(core.decimalUnits('12.3456'), 123456);
  assert.equal(core.decimalUnits('12.34567'), 123457);
  assert.equal(core.decimalUnits(null), null);
  assert.equal(core.decimalUnits(0), null);
  assert.equal(core.decimalUnits('invalid'), null);
});

test('missing source fields preserve prior data and product identity', () => {
  const existing = { id: 42, name: 'old', priceCNY: 10.25, image: 'https://old.example/image.jpg', stock: 7, store: '1688', sourceUrl: 'https://detail.1688.com/offer/42.html', skuDetails: { variants: [{ name: 'red' }] } };
  const result = core.buildProductPatch(existing, { priceCNY: null, name: '', image: '', images: [], stock: null }, 1000);
  assert.equal(result.patch.priceCNY, undefined);
  assert.equal(result.patch.name, undefined);
  assert.equal(result.patch.image, undefined);
  assert.equal(result.patch.stock, undefined);
  assert.equal(result.patch.id, undefined);
  assert.equal(result.patch.store, undefined);
  assert.deepEqual(existing.skuDetails.variants[0], { name: 'red' });
  assert.equal(result.availability, 'unknown');
});

test('valid source fields update only their fields and preserve IDs/curated values', () => {
  const existing = { id: 42, category: 'الملابس', priceCNY: 10, costPriceCNY: 8, store: '1688', originalProduct: { curated: true } };
  const result = core.buildProductPatch(existing, { id: '999', name: 'new', priceCNY: 11.2, image: 'https://cdn.example/p.jpg', images: ['https://cdn.example/p.jpg'], stock: 3, originalProduct: { goodsId: 'x' } }, 1234);
  assert.equal(result.patch.priceCNY, 11.2);
  assert.equal(result.priceChanged, true);
  assert.equal(result.previousPrice, 10);
  assert.equal(result.currentPrice, 11.2);
  assert.equal(result.patch.id, undefined);
  assert.equal(result.patch.category, undefined);
  assert.equal(result.patch.costPriceCNY, undefined);
  assert.deepEqual(result.patch.originalProduct, { curated: true, goodsId: 'x' });
  assert.equal(result.patch.availabilityStatus, 'available');
});

test('zero stock is an explicit unavailable result; absent stock stays unknown', () => {
  assert.equal(core.availabilityFromStock(0), 'unavailable');
  assert.equal(core.availabilityFromStock(3), 'available');
  assert.equal(core.availabilityFromStock(null), 'unknown');
  assert.equal(core.buildProductPatch({}, { stock: null }, 1, { autoHideUnavailable: true }).patch.syncHidden, undefined);
  assert.equal(core.buildProductPatch({}, { stock: 0 }, 1, { autoHideUnavailable: true }).patch.syncHidden, true);
});

test('settings are normalized to safe limits and exclude unsupported marketplaces', () => {
  const settings = core.normalizeSettings({ intervalMinutes: 15, batchSize: 100, retryAttempts: 10, enabledMarketplaces: ['1688', 'alibaba', 'taobao', 'tmall'] });
  assert.equal(settings.intervalMinutes, 60);
  assert.equal(settings.batchSize, 12);
  assert.equal(settings.retryAttempts, 3);
  assert.deepEqual(settings.enabledMarketplaces.sort(), ['1688', 'taobao', 'tmall']);
});

test('paid upstream errors are not retried; only proven pre-UAD Worker failures are retryable', () => {
  assert.equal(core.isRetryableStatus(401), false);
  assert.equal(core.isRetryableStatus(402), false);
  assert.equal(core.isRetryableStatus(404), false);
  assert.equal(core.isRetryableStatus(429, 'daily_limit'), false);
  assert.equal(core.isRetryableStatus(502), false, '502 may have been charged by UAD');
  assert.equal(core.isRetryableStatus(504), false, 'timeout may happen after UAD received the paid request');
  assert.equal(core.isRetryableStatus(503), false, 'generic 503 has no proof that UAD was not called');
  assert.equal(core.isRetryableStatus(503, 'kv_unavailable'), true);
  assert.equal(core.isRetryableStatus(503, 'admin_check_unavailable'), true);
});

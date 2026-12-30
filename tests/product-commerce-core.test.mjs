import test from 'node:test';
import assert from 'node:assert/strict';
import { confirmedUnitPrice, isVariantAvailable, validateOrderItems, parseStructuredField } from '../product-commerce-core.mjs';

test('uses the selected Taobao/1688 SKU source price and never inherits the product base price', () => {
  const product = { store: 'taobao', priceCNY: 99, sourcePriceCNY: 99 };
  assert.equal(confirmedUnitPrice(product, { skuId: 'sku-a', discountPrice: 0, price: 12.5 }), 12.5);
  assert.equal(confirmedUnitPrice(product, { skuId: 'sku-no-price' }), null);
  assert.equal(confirmedUnitPrice({ priceCNY: -1, sourcePriceCNY: 0 }), null);
  assert.equal(confirmedUnitPrice({ priceCNY: 8 }), 8);
});

test('does not allow an explicit unavailable/zero-stock SKU', () => {
  assert.equal(isVariantAvailable({ stock: 0 }), false);
  assert.equal(isVariantAvailable({ inventory: '0' }), false);
  assert.equal(isVariantAvailable({ stock: 2 }), true);
  assert.equal(isVariantAvailable({ stock: null }), true, 'unknown stock is not mislabeled as zero');
});

test('order validation rejects missing/negative price, invalid quantity, exhausted or insufficient stock', () => {
  const valid = { store: '1688', priceCNY: 15, sourcePriceCNY: 10, qty: 2, skuVariant: { stock: 3 } };
  assert.deepEqual(validateOrderItems([valid]), { valid: true, index: -1, reason: '' });
  assert.equal(validateOrderItems([{ ...valid, priceCNY: -2 }]).reason, 'price');
  assert.equal(validateOrderItems([{ ...valid, qty: 0.5 }]).reason, 'quantity');
  assert.equal(validateOrderItems([{ ...valid, qty: 4 }]).reason, 'stock');
  assert.equal(validateOrderItems([{ ...valid, skuVariant: { stock: 0 } }]).reason, 'stock');
  assert.equal(validateOrderItems([{ ...valid, sourcePriceCNY: null }]).reason, 'source_price');
  assert.equal(validateOrderItems([]).reason, 'empty');
});

test('structured file fields preserve JSON objects and arrays without coercion', () => {
  const variants = [{ skuId: 'sku-a', price: 8, stock: 2, imgUrl: 'https://img.example/a.jpg' }];
  assert.deepEqual(parseStructuredField(JSON.stringify(variants)), variants);
  assert.deepEqual(parseStructuredField(variants), variants);
  assert.equal(parseStructuredField('not-json'), 'not-json');
});

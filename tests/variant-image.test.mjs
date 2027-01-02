import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { variantImageUrl } from '../variant-image-core.mjs';

const product = { originalProduct: { properties: [{ propId: 1, valuesList: [{ valueId: 10, valueName: 'أحمر', imageUrl: 'https://img.example/red.jpg' }, { valueId: 11, valueName: 'أزرق', imageUrl: 'https://img.example/blue.jpg' }] }] } };

test('uses the SKU picture, otherwise the colour picture from the source properties', () => {
  assert.equal(variantImageUrl({ imgUrl: 'https://img.example/sku.jpg' }, product), 'https://img.example/sku.jpg');
  assert.equal(variantImageUrl({ valueIds: ['1:11'] }, product), 'https://img.example/blue.jpg');
  assert.equal(variantImageUrl({ variantSpecs: { 'اللون': 'أحمر' } }, product), 'https://img.example/red.jpg');
  assert.equal(variantImageUrl({ valueIds: ['2:99'] }, product), '');
});

test('the app and offline cache use the module', () => {
  assert.match(fs.readFileSync('index.html', 'utf8'), /showGalleryImage\(\$\('detail-gallery'\)/);
  assert.match(fs.readFileSync('service-worker.js', 'utf8'), /variant-image-core\.mjs/);
});

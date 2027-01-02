import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { variantImageUrl, colorChoices, closestVariant } from '../variant-image-core.mjs';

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

test('builds one comparable card per colour from the real source shape and keeps the chosen size', () => {
  const real = { originalProduct: { properties: [
    { propId: '1627207', valuesList: [{ valueId: '1', valueName: '卡其色', valueNameEn: 'khaki', picUrl: null }, { valueId: '2', valueName: '棕色', valueNameEn: 'brown', picUrl: null }] },
    { propId: '20509', valuesList: [{ valueId: 'S', valueName: 'S' }, { valueId: 'M', valueName: 'M' }] }
  ] } };
  const sku = (color, size, img) => ({ valueIds: [`1627207:${color}`, `20509:${size}`], imgUrl: img });
  const variants = [sku(1, 'S', 'https://i.example/k.jpg'), sku(1, 'M', 'https://i.example/k.jpg'), sku(2, 'S', 'https://i.example/b.jpg'), sku(2, 'M', 'https://i.example/b.jpg')];
  const cards = colorChoices(variants, real);
  assert.deepEqual(cards.map(card => card.name), ['khaki', 'brown']);
  assert.equal(closestVariant(cards[1].variants, variants[1]), variants[3]);
});

test('colours without a source photo still become one named card each', () => {
  const product = { originalProduct: { properties: [{ propId: 'c', propNameEn: 'Color', valuesList: [{ valueId: '1', valueName: 'red' }, { valueId: '2', valueName: 'blue' }] }] } };
  const variants = ['1', '1', '2'].map(id => ({ valueIds: [`c:${id}`] }));
  assert.deepEqual(colorChoices(variants, product).map(card => [card.name, card.variants.length]), [['red', 2], ['blue', 1]]);
});

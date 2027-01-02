import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { sizeLabel } from '../variant-image-core.mjs';

const html = fs.readFileSync('index.html', 'utf8');

test('every customer sees the source site yuan and dollar price', () => {
  const block = html.slice(html.indexOf('function updateDetailPrice(){'), html.indexOf('window.updateGalleryDots'));
  assert.match(block, /سعر الموقع الأصلي: يوان: \$\{original\.cny\} \| دولار: \$\{original\.usd\}/);
  assert.match(block, /original=formatCurrency\(resolved\.minCNY\)/);
  const delivery = html.slice(html.indexOf('function renderSourceDelivery'), html.indexOf('function updateDetailPrice'));
  assert.doesNotMatch(delivery, /isAdmin/);
});

test('size chips show only what differs under one photo', () => {
  const product = { originalProduct: { properties: [{ propId: 'c', valuesList: [{ valueId: '1', valueName: 'red' }] }, { propId: 's', valuesList: [{ valueId: 'S', valueName: 'S' }, { valueId: 'M', valueName: 'M' }] }] } };
  const variants = [{ valueIds: ['c:1', 's:S'] }, { valueIds: ['c:1', 's:M'] }];
  assert.equal(sizeLabel(variants[1], variants, product), 'M');
});

test('lists and cart also show the source yuan price', () => {
  assert.match(html, /class="price-source">سعر الموقع: \$\{Number\(sourceYuan\)/);
  assert.match(html, /cartSourceText\(\[item\]\)/);
  assert.match(html, /summary-total-sub'\)\.textContent = cartSourceText\(/);
});

import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

// Source image hosts can refuse requests that carry another site as referrer.
test('product images are requested without a referrer', () => {
  const html = fs.readFileSync('index.html', 'utf8');
  for (const pattern of [/class="cart-item-img" referrerpolicy="no-referrer"/, /class="my-order-product-img" referrerpolicy="no-referrer"/, /id="zoom-img" referrerpolicy="no-referrer"/, /el\.referrerPolicy='no-referrer';el\.src = img/]) assert.match(html, pattern);
  assert.doesNotMatch(html, /createElement\('img'\);(image\.src=(imageUrl;image\.alt=''|choice)|img\.src=url)/);
  assert.match(fs.readFileSync('variant-image-core.mjs', 'utf8'), /referrerPolicy='no-referrer';image\.src=url/);
});

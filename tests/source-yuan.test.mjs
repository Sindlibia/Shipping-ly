import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

const html = fs.readFileSync('index.html', 'utf8');
const source = html.slice(html.indexOf('function renderSourceYuan'), html.indexOf('function updateDetailPrice'));
const render = (isAdmin, originalProduct) => {
  const box = { hidden: true, textContent: '' };
  const numberOrNull = value => value === null || value === undefined || value === '' || !Number.isFinite(Number(value)) ? null : Number(value);
  new Function('$', 'state', 'currentProduct', 'numberOrNull', `${source};renderSourceYuan({minCNY:100,maxCNY:100})`)(() => box, { isAdmin }, { originalProduct }, numberOrNull);
  return box;
};

test('admin sees the source yuan price plus the source domestic delivery', () => {
  const box = render(true, { deliveryPrice: 8, deliveryPriceCurrency: 'CNY' });
  assert.equal(box.hidden, false);
  assert.match(box.textContent, /100\.00 يوان[\s\S]*8\.00 يوان[\s\S]*108\.00 يوان/);
  assert.match(render(true, {}).textContent, /ما بعتهش/);
});

test('customers never see the source price line', () => {
  const box = render(false, { deliveryPrice: 8 });
  assert.equal(box.hidden, true);
  assert.equal(box.textContent, '');
});

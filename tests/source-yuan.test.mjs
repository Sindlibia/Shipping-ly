import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { sizeLabel } from '../variant-image-core.mjs';

const html = fs.readFileSync('index.html', 'utf8');

const helpers = (rateCNY, storeDomesticCNY) => {
  const start = html.indexOf('function sourceDelivery');
  return new Function('state', 'storeDomesticCNY', `${html.slice(start, html.indexOf('function storeSellPrice', start))};return {sourcePriceText,cartSourceText};`)({ rateCNY }, storeDomesticCNY);
};

test('source price adds domestic delivery from the source, else the admin estimate', () => {
  const { sourcePriceText, cartSourceText } = helpers(6, 10);
  assert.equal(sourcePriceText({}, 580), 'سعر الموقع: 590.00 يوان\nبالدولار: 98.33 $\nشامل توصيل داخلي 10.00 يوان (تقديري)');
  assert.match(sourcePriceText({ originalProduct: { deliveryPrice: 20, deliveryPriceCurrency: 'CNY' } }, 580), /^سعر الموقع: 600\.00 يوان[\s\S]*توصيل داخلي 20\.00 يوان$/);
  // Shape sent by the real source: delivery in yuan, its dollar conversion in the "currency" field.
  const real = { originalProduct: { deliveryPrice: 5, deliveryPriceCurrency: '0.8' } };
  assert.match(sourcePriceText(real, 25), /^سعر الموقع: 30\.00 يوان[\s\S]*توصيل داخلي 5\.00 يوان$/);
  assert.match(cartSourceText([{ ...real, sourcePriceCNY: 25, qty: 2 }]), /55\.00 يوان/);
  assert.match(cartSourceText([{ sourcePriceCNY: 580, qty: 2 }]), /1180\.00 يوان • 196\.67 \$/);
  assert.match(helpers(6, 0).sourcePriceText({}, 580), /التوصيل الداخلي يحدده البائع/);
});

test('lists, product page and cart all use the source price helpers', () => {
  assert.match(html, /class="price-source">\$\{sourcePriceText\(p,sourceYuan\)\}/);
  assert.match(html, /subNode\.textContent=`\$\{sourcePriceText\(/);
  assert.match(html, /cartSourceText\(\[item\]\)/);
});

test('size chips show only what differs under one photo', () => {
  const product = { originalProduct: { properties: [{ propId: 'c', valuesList: [{ valueId: '1', valueName: 'red' }] }, { propId: 's', valuesList: [{ valueId: 'S', valueName: 'S' }, { valueId: 'M', valueName: 'M' }] }] } };
  const variants = [{ valueIds: ['c:1', 's:S'] }, { valueIds: ['c:1', 's:M'] }];
  assert.equal(sizeLabel(variants[1], variants, product), 'M');
});


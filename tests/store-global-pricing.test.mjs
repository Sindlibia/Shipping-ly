import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

const html = fs.readFileSync(new URL('../index.html', import.meta.url), 'utf8');
const start = html.indexOf('function storeFixedCNY()');
const end = html.indexOf('function reprice1688Cart()', start);
const build = new Function('state', `let store1688CommissionPercent=0,storeMarkupFixedLYD=0,storeDomesticCNY=0;
const numberOrNull=v=>v===null||v===undefined||v===''||!Number.isFinite(Number(v))?null:Number(v);
${html.slice(start, end)}
return {storeSellPrice,applyStorePricingSettings};`);

test('sale price = source + percent + China delivery + fixed LYD amount', () => {
  const { storeSellPrice, applyStorePricingSettings } = build({ rateLYD: 10, rateCNY: 7 });
  assert.equal(storeSellPrice(100), 100);
  applyStorePricingSettings({ commissionPercent: 10, fixedLYD: 5, domesticCNY: 8 });
  assert.ok(Math.abs(storeSellPrice(100) - (110 + 8 + 3.5)) < 1e-9);
  assert.equal(storeSellPrice(null), null);
  assert.equal(storeSellPrice(0), null);
});

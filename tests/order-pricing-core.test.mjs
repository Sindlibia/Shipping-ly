import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { createRequire } from 'node:module';

const { checkOrderPrice } = createRequire(import.meta.url)('../functions/order-pricing-core.js');
const context = { products: { k1: { id: 'p1', priceCNY: 100 } }, pricing: { commissionPercent: 10, fixedLYD: 5, domesticCNY: 8 }, rates: { rateLYD: 10, rateCNY: 7 } };
const order = total => ({ items: [{ id: 'p1', qty: 2 }], total: { rawLyd: total } });

test('server recomputes the order total and flags a tampered price', () => {
  assert.equal(checkOrderPrice(order(347.14), context).status, 'ok');
  const forged = checkOrderPrice(order(10), context);
  assert.equal(forged.status, 'mismatch');
  assert.equal(forged.serverTotalLYD, 347.14);
});

test('products without a stored source price are never marked verified', () => {
  assert.equal(checkOrderPrice({ items: [{ id: 'live', qty: 1 }], total: { rawLyd: 1 } }, context).status, 'unverified');
});

test('customers cannot write the price check or the invoice payment state', () => {
  const rules = JSON.parse(fs.readFileSync(new URL('../database.rules.json', import.meta.url), 'utf8'));
  for (const key of ['priceCheck', 'invoice']) assert.match(rules.rules.orders.$orderId[key]['.validate'], /admins/);
});

import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

const html = readFileSync(new URL('../index.html', import.meta.url), 'utf8');
const start = html.indexOf('function calculateShippingEstimate(');
const end = html.indexOf('\nwindow.calculateSanadShipping=', start);
assert.notEqual(start, -1, 'shipping estimate function exists');
assert.notEqual(end, -1, 'shipping estimate function ends before its DOM wrapper');
const calculateShippingEstimate = new Function(`${html.slice(start, end)}\nreturn calculateShippingEstimate;`)();

test('air freight uses total gross weight times the category rate without old floors or volumetric weight', () => {
  const quote = calculateShippingEstimate({
    method: 'air',
    category: { airPricePerKg: 10 },
    settings: {
      airUsdToLyd: 5,
      volumetricDivisor: 100,
      minChargeableWeight: 10,
      weightRounding: 5,
      airMinimumCharge: 100,
    },
    weightKg: 0.5,
  });

  assert.equal(quote.amount, 0.5);
  assert.equal(quote.totalUSD, 5);
  assert.equal(quote.totalLYD, 25);
});

test('sea freight accepts a directly entered CBM and applies no minimum CBM or minimum charge', () => {
  const quote = calculateShippingEstimate({
    method: 'sea',
    category: { seaPricePerCbm: 165 },
    settings: { seaUsdToLyd: 1, minCbm: 10, seaMinimumCharge: 99999 },
    inputMode: 'cbm',
    cbm: 1.2,
  });

  assert.equal(quote.totalCbm, 1.2);
  assert.equal(quote.totalUSD, 198);
  assert.equal(quote.totalLYD, 198);
});

test('sea freight calculates total CBM from carton dimensions and carton count', () => {
  const quote = calculateShippingEstimate({
    method: 'sea',
    category: { seaPricePerCbm: 165 },
    settings: { seaUsdToLyd: 1 },
    inputMode: 'dimensions',
    lengthCm: 60,
    widthCm: 50,
    heightCm: 40,
    quantity: 10,
  });

  assert.equal(quote.boxCbm, 0.12);
  assert.equal(quote.totalCbm, 1.2);
  assert.equal(quote.totalUSD, 198);
});

test('air and sea calculations reject missing or non-positive user input', () => {
  const air = calculateShippingEstimate({
    method: 'air', category: { airPricePerKg: 10 }, settings: { airUsdToLyd: 5 }, weightKg: 0,
  });
  const sea = calculateShippingEstimate({
    method: 'sea', category: { seaPricePerCbm: 165 }, settings: { seaUsdToLyd: 1 },
    inputMode: 'cbm', cbm: 0,
  });

  assert.match(air.error, /الوزن الإجمالي/);
  assert.match(sea.error, /الحجم الكلي/);
});

test('shipping quote exposes company cost and profit when configured', () => {
  const quote = calculateShippingEstimate({ method: 'air', category: { airPricePerKg: 10.5, companyAirPricePerKg: 10 }, settings: { airUsdToLyd: 12 }, weightKg: 10 });
  assert.equal(quote.totalUSD, 105);
  assert.equal(quote.companyTotalUSD, 100);
  assert.equal(quote.profitUSD, 5);
  assert.equal(quote.profitPercent, 5);
});

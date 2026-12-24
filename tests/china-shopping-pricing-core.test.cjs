'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { calculateChinaShoppingQuote, validateSettings } = require('../functions/china-shopping-pricing-core');

function config(overrides = {}) {
  return {
    version: 7,
    commissionTiers: [{ minCNY: '0', maxCNY: '10000', percent: '10' }],
    exchangeRates: { CNY_LYD: '0.5' },
    chinaShopping: {
      enabled: true,
      marketplaceFees: {
        '1688': { enabled: true, fixedCNY: '3', percent: '2' },
        taobao: { enabled: false }
      },
      serviceFees: { enabled: true, fixedCNY: '5', percent: '1' },
      profit: { enabled: true, fixedCNY: '2', percent: '3' }
    },
    ...overrides
  };
}

const input = { marketplace: '1688', unitPriceCNY: '100', quantity: '2', domesticDeliveryCNY: '10', priceStatus: 'single' };

test('quote uses accounting tiers, configured marketplace/service fees, profit and current FX only', () => {
  const result = calculateChinaShoppingQuote(input, config());
  assert.equal(result.complete, true);
  assert.equal(result.needsAdminConfirmation, true);
  assert.equal(result.productSubtotalCNY, '200.0000');
  assert.equal(result.domesticDeliveryCNY, '10.0000');
  assert.equal(result.purchaseCommissionCNY, '21.0000');
  assert.equal(result.marketplaceFeeCNY, '7.6200');
  assert.equal(result.serviceFeeCNY, '7.3862');
  assert.equal(result.configuredProfitCNY, '9.3802');
  assert.equal(result.totalCNY, '255.3864');
  assert.equal(result.totalLYD, '127.6932');
  assert.equal(result.shippingIncluded, false);
  assert.equal(result.configVersion, 7);
});

test('missing rate, commission tier or feature configuration never produces a made-up quote', () => {
  const noDomesticDelivery = calculateChinaShoppingQuote({ ...input, domesticDeliveryCNY: undefined }, config());
  assert.equal(noDomesticDelivery.complete, false);
  assert.match(noDomesticDelivery.missing.join(' '), /التوصيل المحلي غير معروفة/);

  const missingFeature = calculateChinaShoppingQuote(input, { commissionTiers: config().commissionTiers });
  assert.equal(missingFeature.complete, false);
  assert.match(missingFeature.missing.join(' '), /غير مفعلة/);

  const noFx = calculateChinaShoppingQuote(input, config({ exchangeRates: {} }));
  assert.equal(noFx.complete, false);
  assert.match(noFx.missing.join(' '), /سعر CNY/);

  const noTier = calculateChinaShoppingQuote({ ...input, unitPriceCNY: '20000' }, config());
  assert.equal(noTier.complete, false);
  assert.match(noTier.missing.join(' '), /شريحة عمولة/);
});

test('a source price range is not collapsed into one assumed number', () => {
  const result = calculateChinaShoppingQuote({ ...input, priceStatus: 'range', unitPriceCNY: '100' }, config());
  assert.equal(result.complete, false);
  assert.match(result.missing.join(' '), /نطاق السعر/);
});

test('Taobao quote can use a separate explicitly disabled platform fee', () => {
  const result = calculateChinaShoppingQuote({ ...input, marketplace: 'Taobao' }, config());
  assert.equal(result.complete, true);
  assert.equal(result.marketplaceFeeCNY, '0.0000');
});

test('missing marketplace settings are rejected and percentages cannot exceed 100', () => {
  assert.throws(() => validateSettings({ chinaShopping: { enabled: true, marketplaceFees: { '1688': { enabled: true, fixedCNY: '0', percent: '101' }, taobao: { enabled: false } }, serviceFees: { enabled: false }, profit: { enabled: false } } }), /100%/);
  const result = calculateChinaShoppingQuote(input, config({ chinaShopping: { enabled: true, marketplaceFees: {}, serviceFees: { enabled: false }, profit: { enabled: false } } }));
  assert.equal(result.complete, false);
  assert.match(result.missing.join(' '), /حالة رسوم 1688 غير محددة/);
});

test('CNY can convert through configured CNY-to-USD and USD-to-LYD rates', () => {
  const cfg = config({ exchangeRates: { CNY_USD: '0.14', USD_LYD: '5' } });
  const result = calculateChinaShoppingQuote(input, cfg);
  assert.equal(result.complete, true);
  assert.deepEqual(result.fxPath, ['CNY_USD', 'USD_LYD']);
  assert.equal(result.totalUSD, '35.7541');
  assert.equal(result.totalLYD, '178.7705');
});

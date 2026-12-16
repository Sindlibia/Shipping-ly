import test from 'node:test';
import assert from 'node:assert/strict';
import { calculateRemittance, resolveRemittanceEnabledResults } from '../remittance-calculator-core.mjs';

const exampleRates = {
  usdDeliveryPerCny: '0.1571',
  lydCashPerCny: '1.8473',
  lydBankPerCny: '1.894'
};

test('infers legacy remittance outputs from saved positive rates and respects explicit off switches', () => {
  const rates = { usdDeliveryPerCny: '0.1571', lydCashPerCny: '1.8473' };
  const flags = resolveRemittanceEnabledResults(rates);
  assert.deepEqual(flags, { usdDelivery: true, lydCash: true, lydBank: false });
  const quote = calculateRemittance({ amountCNY: '100', rates, enabledResults: flags });
  assert.equal(quote.valid, true);
  assert.deepEqual(Object.keys(quote.results), ['usdDelivery', 'lydCash']);
  assert.equal(quote.results.lydCash.value, '184.73');

  assert.deepEqual(resolveRemittanceEnabledResults(exampleRates, { usdDelivery: false }), {
    usdDelivery: false,
    lydCash: true,
    lydBank: true
  });
});

test('calculates all three independent outputs from CNY using direct rates', () => {
  const quote = calculateRemittance({ amountCNY: '100', rates: exampleRates });
  assert.equal(quote.valid, true);
  assert.deepEqual(quote.errors, []);
  assert.deepEqual(Object.keys(quote.results), ['usdDelivery', 'lydCash', 'lydBank']);
  assert.equal(quote.results.usdDelivery.value, '15.71');
  assert.equal(quote.results.usdDelivery.formatted, '15.71 USD');
  assert.equal(quote.results.usdDelivery.currency, 'USD');
  assert.equal(quote.results.usdDelivery.units, 'USD');
  assert.equal(quote.results.usdDelivery.rate, '0.1571');
  assert.equal(quote.results.usdDelivery.rateUnits, 'USD/CNY');
  assert.equal(quote.results.usdDelivery.formula, '100 CNY × 0.1571 USD/CNY = 15.71 USD');
  assert.equal(quote.results.lydCash.value, '184.73');
  assert.equal(quote.results.lydCash.currency, 'LYD');
  assert.equal(quote.results.lydBank.value, '189.40');
  assert.equal(quote.results.lydBank.rate, '1.894');
});

test('rounds exact decimal products half up at the configured precision', () => {
  const rates = { usdDeliveryPerCny: '0.005', lydCashPerCny: '1.005', lydBankPerCny: '9.995' };
  const quote = calculateRemittance({ amountCNY: '1', rates, decimalPlaces: 2 });
  assert.equal(quote.valid, true);
  assert.equal(quote.results.usdDelivery.value, '0.01');
  assert.equal(quote.results.lydCash.value, '1.01');
  assert.equal(quote.results.lydBank.value, '10.00');

  const precise = calculateRemittance({
    amountCNY: '0.1',
    rates: { usdDeliveryPerCny: '0.2' },
    enabledResults: { usdDelivery: true, lydCash: false, lydBank: false },
    decimalPlaces: 3
  });
  assert.equal(precise.results.usdDelivery.value, '0.020');
});

test('rejects missing, non-positive, non-numeric, and non-CNY-style amount values', () => {
  for (const amountCNY of [undefined, null, '', 'abc', '$10', '0', '-1', NaN, Infinity]) {
    const quote = calculateRemittance({ amountCNY, rates: exampleRates });
    assert.equal(quote.valid, false, `expected ${String(amountCNY)} to be invalid`);
    assert.ok(quote.errors.some((error) => error.includes('amountCNY')));
    assert.deepEqual(quote.results, {});
  }
});

test('requires a positive configured multiplier only for each enabled result', () => {
  const missing = calculateRemittance({ amountCNY: '100', rates: { usdDeliveryPerCny: '0.1571' } });
  assert.equal(missing.valid, false);
  assert.ok(missing.errors.some((error) => error.includes('lydCashPerCny')));
  assert.ok(missing.errors.some((error) => error.includes('lydBankPerCny')));

  for (const rate of ['0', '-1', 'not-a-rate', undefined]) {
    const quote = calculateRemittance({
      amountCNY: '2',
      rates: { usdDeliveryPerCny: rate },
      enabledResults: { usdDelivery: true, lydCash: false, lydBank: false }
    });
    assert.equal(quote.valid, false);
    assert.ok(quote.errors.some((error) => error.includes('usdDeliveryPerCny')));
  }
});

test('enforces optional inclusive CNY limits and validates their configuration', () => {
  const atLimits = calculateRemittance({
    amountCNY: '10.00', rates: exampleRates, minAmountCNY: '10', maxAmountCNY: '10.0'
  });
  assert.equal(atLimits.valid, true);

  const below = calculateRemittance({ amountCNY: '9.99', rates: exampleRates, minAmountCNY: '10' });
  assert.equal(below.valid, false);
  assert.ok(below.errors.some((error) => error.includes('below minAmountCNY')));

  const above = calculateRemittance({ amountCNY: '10.01', rates: exampleRates, maxAmountCNY: '10' });
  assert.equal(above.valid, false);
  assert.ok(above.errors.some((error) => error.includes('above maxAmountCNY')));

  const reversed = calculateRemittance({ amountCNY: '10', rates: exampleRates, minAmountCNY: '20', maxAmountCNY: '10' });
  assert.equal(reversed.valid, false);
  assert.ok(reversed.errors.some((error) => error.includes('must not exceed')));
});

test('omits disabled results and does not require their rates', () => {
  const quote = calculateRemittance({
    amountCNY: '100',
    rates: { lydCashPerCny: '1.8473' },
    enabledResults: { usdDelivery: false, lydCash: true, lydBank: false }
  });
  assert.equal(quote.valid, true);
  assert.deepEqual(Object.keys(quote.results), ['lydCash']);
  assert.equal(quote.results.lydCash.value, '184.73');
  assert.equal('usdDelivery' in quote.results, false);
  assert.equal('lydBank' in quote.results, false);
});

test('validates decimal precision and can return whole-unit output', () => {
  const whole = calculateRemittance({ amountCNY: '1', rates: exampleRates, decimalPlaces: 0 });
  assert.equal(whole.valid, true);
  assert.equal(whole.results.usdDelivery.value, '0');
  assert.equal(whole.results.lydCash.value, '2');

  for (const decimalPlaces of [-1, 1.5, 101, '2']) {
    const quote = calculateRemittance({ amountCNY: '1', rates: exampleRates, decimalPlaces });
    assert.equal(quote.valid, false);
    assert.ok(quote.errors.some((error) => error.includes('decimalPlaces')));
  }
});

import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { calculateShippingProfit } from '../shipping-profit-core.mjs';

const html = await readFile(new URL('../index.html', import.meta.url), 'utf8');
const rules = JSON.parse(await readFile(new URL('../database.rules.json', import.meta.url), 'utf8'));

test('calculates air freight profit from LYD per kilogram, excluding purchases', () => {
  const result = calculateShippingProfit({ method: 'air', quantity: '12.5', mukhtarRate: '8', sanadRate: '11.2' });
  assert.deepEqual(result, {
    valid: true,
    method: 'air',
    unit: 'كجم',
    quantity: 12.5,
    mukhtarRate: 8,
    sanadRate: 11.2,
    mukhtarCost: 100,
    sanadRevenue: 140,
    profit: 40,
    resultType: 'profit'
  });
});

test('calculates sea freight profit from LYD per CBM and keeps losses visible', () => {
  const result = calculateShippingProfit({ method: 'sea', quantity: '1.25', mukhtarRate: '420', sanadRate: '400' });
  assert.equal(result.valid, true);
  assert.equal(result.unit, 'CBM');
  assert.equal(result.mukhtarCost, 525);
  assert.equal(result.sanadRevenue, 500);
  assert.equal(result.profit, -25);
  assert.equal(result.resultType, 'loss');
});

test('rejects missing, zero, invalid method, or invalid prices without inventing a result', () => {
  for (const input of [
    { method: 'air', quantity: 0, mukhtarRate: 5, sanadRate: 6 },
    { method: 'sea', quantity: 1, mukhtarRate: '', sanadRate: 6 },
    { method: 'sea', quantity: 1, mukhtarRate: 5, sanadRate: 0 },
    { method: 'road', quantity: 1, mukhtarRate: 5, sanadRate: 6 }
  ]) {
    const result = calculateShippingProfit(input);
    assert.equal(result.valid, false);
    assert.equal('profit' in result, false);
    assert.ok(result.error);
  }
});

test('exposes a private admin shipping-profit settings and calculator panel', () => {
  for (const marker of [
    'admin-panel-shipping-profit',
    'admin-tab-shipping-profit',
    'admin-profit-air-mukhtar',
    'admin-profit-air-sanad',
    'admin-profit-sea-mukhtar',
    'admin-profit-sea-sanad',
    'saveShippingProfitSettings',
    'calculateAdminShippingProfit',
    'calculators/shippingProfit',
    'لا يشمل قيمة المشتريات'
  ]) assert.ok(html.includes(marker), `missing shipping-profit feature: ${marker}`);
  assert.equal(rules.rules.calculators.shippingProfit['.read'], "auth != null && root.child('admins').child(auth.uid).val() === true");
  assert.equal(rules.rules.calculators.shippingProfit['.write'], "auth != null && root.child('admins').child(auth.uid).val() === true");
});

test('loads and saves shipping-profit rates independently when the admin tab is opened', () => {
  assert.match(html, /if\(tab === 'shipping-profit'\) loadShippingProfitSettings\(\)/);
  assert.match(html, /get\(ref\(db,'calculators\/shippingProfit'\)\)/);
  assert.match(html, /set\(ref\(db,'calculators\/shippingProfit'\),config\)/);
  assert.match(html, /updatedBy:state\.user\.uid/);
});

test('remittance UI resolves legacy enabled outputs from saved positive rates', () => {
  assert.match(html, /import \{ calculateRemittance, resolveRemittanceEnabledResults \} from/);
  assert.match(html, /flags=resolveRemittanceEnabledResults\(rates,settings\.enabledResults\|\|\{\}\)/);
  assert.match(html, /calculateRemittance\(\{amountCNY:raw,rates:settings\.rates\|\|\{\},enabledResults:flags/);
});

import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { calculateShippingProfit, calculateShippingBreakdown } from '../shipping-profit-core.mjs';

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

test('air breakdown keeps Mokhtar, personal profit, customer revenue, and transport cost independent', () => {
  const result = calculateShippingBreakdown({ method: 'air', quantity: '5', mukhtarRate: '10', personalProfitRate: '1', transportationCostRate: '8.75' });
  assert.equal(result.customerRatePerUnit, 11);
  assert.equal(result.mukhtarAmount, 50);
  assert.equal(result.personalProfit, 5);
  assert.equal(result.customerRevenue, 55);
  assert.equal(result.transportationCost, 43.75);
});

test('sea breakdown supports decimal CBM and keeps its unit-rate set independent', () => {
  const result = calculateShippingBreakdown({ method: 'sea', quantity: '2', mukhtarRate: '215', personalProfitRate: '5' });
  assert.equal(result.unit, 'CBM');
  assert.equal(result.customerRatePerUnit, 220);
  assert.equal(result.mukhtarAmount, 430);
  assert.equal(result.personalProfit, 10);
  assert.equal(result.customerRevenue, 440);
  assert.equal(result.transportationCost, null);
  assert.equal(calculateShippingBreakdown({ method: 'sea', quantity: '0.25', mukhtarRate: '215', personalProfitRate: '5' }).customerRevenue, 55);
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

test('stores independent USD unit rates by shipping method and category for admins', () => {
  for (const marker of [
    'shippingUnitPricing/${method}/${category}',
    'mukhtarRatePerUnit:mukhtar',
    'personalProfitPerUnit:personal',
    'transportationCostPerUnit=transport',
    "unit:method==='air'?'KG':'CBM'",
    'applyShippingUnitPricingToInvoice',
    'configVersion:Number(unitConfig.version||0)'
  ]) assert.ok(html.includes(marker), `missing independent shipping rate behavior: ${marker}`);
  const pricing = rules.rules.shippingUnitPricing;
  assert.equal(pricing['.read'], "auth != null && root.child('admins').child(auth.uid).val() === true");
  assert.equal(pricing['.write'], "auth != null && root.child('admins').child(auth.uid).val() === true");
  assert.ok(pricing['$method'] && pricing['$method']['$category']);
});

test('keeps invoice internal price details in admin-only storage and renders the split in admin invoices', () => {
  assert.equal(rules.rules.shippingInvoiceDetails['.read'], "auth != null && root.child('admins').child(auth.uid).val() === true");
  assert.equal(rules.rules.shippingInvoiceDetails['.write'], "auth != null && root.child('admins').child(auth.uid).val() === true");
  assert.match(html, /get\(ref\(db,'shippingInvoiceDetails'\)\)/);
  assert.match(html, /حصة مختار/);
  assert.match(html, /ربحي الشخصي/);
  assert.match(html, /تكلفة النقل الفعلية/);
  assert.match(html, /grossMarginAfterTransportationUSD/);
  assert.match(html, /shippingInvoices\/\$\{invoiceId\}/);
  assert.match(html, /shippingInvoiceDetails\/\$\{invoiceId\}/);
});

test('removes duplicate air pricing controls and loads saved prices when invoices open', () => {
  for (const id of ['admin-air-normal','admin-air-copy','admin-air-electronics','admin-air-phones','admin-air-cosmetics','admin-air-medical']) {
    assert.equal((html.match(new RegExp(`id="${id}"`, 'g')) || []).length, 1, `duplicate or missing control: ${id}`);
  }
  assert.match(html, /if\(tab === 'invoices'\) loadAdminInvoices\(\)/);
});

test('remittance UI resolves legacy enabled outputs from saved positive rates', () => {
  assert.match(html, /import \{ calculateRemittance, resolveRemittanceEnabledResults \} from/);
  assert.match(html, /flags=resolveRemittanceEnabledResults\(rates,settings\.enabledResults\|\|\{\}\)/);
  assert.match(html, /calculateRemittance\(\{amountCNY:raw,rates:settings\.rates\|\|\{\},enabledResults:flags/);
});

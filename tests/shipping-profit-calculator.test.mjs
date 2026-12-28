import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { assertAdminRule } from './admin-rule-assertions.mjs';
import { calculateShippingProfit, calculateShippingBreakdown, calculateShippingRateDifference, calculateShippingProfitTotals, buildShippingProfitCategoryPatch, SHIPPING_PROFIT_CATEGORIES } from '../shipping-profit-core.mjs';

const html = await readFile(new URL('../index.html', import.meta.url), 'utf8');
const rules = JSON.parse(await readFile(new URL('../database.rules.json', import.meta.url), 'utf8'));
const core = await readFile(new URL('../shipping-profit-core.mjs', import.meta.url), 'utf8');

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

test('defines only the requested air and sea COSCO categories', () => {
  assert.deepEqual(SHIPPING_PROFIT_CATEGORIES.air.map(({ label }) => label), ['عادية', 'كوبي', 'إلكترونيات', 'هواتف محمولة', 'مستحضرات تجميل', 'بضائع طبية']);
  assert.deepEqual(SHIPPING_PROFIT_CATEGORIES.sea.map(({ label }) => label), ['عادية', 'كوبي', 'مستحضرات تجميل', 'بضائع ثقيلة']);
});

test('calculates USD per-kilogram difference and shipment totals', () => {
  assert.deepEqual(calculateShippingRateDifference({ mukhtarPrice: '10', sanadPrice: '10.50' }), {
    valid: true, mukhtarPrice: 10, sanadPrice: 10.5, difference: 0.5
  });
  assert.deepEqual(calculateShippingProfitTotals({ weight: '5', mukhtarPrice: '10', sanadPrice: '10.50' }), {
    valid: true, weight: 5, mukhtarPrice: 10, sanadPrice: 10.5, differencePerKg: 0.5, mukhtarCost: 50, sanadRevenue: 52.5, profit: 2.5
  });
  assert.equal(calculateShippingProfitTotals({ weight: '0.5', mukhtarPrice: '10', sanadPrice: '10.50' }).profit, 0.25);
  assert.equal(calculateShippingRateDifference({ mukhtarPrice: 12, sanadPrice: 10 }).difference, -2);
});

test('rejects invalid USD rates and non-positive calculation weight', () => {
  assert.equal(calculateShippingRateDifference({ mukhtarPrice: '', sanadPrice: 10 }).valid, false);
  assert.equal(calculateShippingRateDifference({ mukhtarPrice: -1, sanadPrice: 10 }).valid, false);
  assert.equal(calculateShippingProfitTotals({ weight: 0, mukhtarPrice: 10, sanadPrice: 10.5 }).valid, false);
});

test('saves one manually edited rate without changing blank, other-method, or legacy values', () => {
  const existing = {
    air: { mukhtarRateLYDPerKg: 8, sanadRateLYDPerKg: 11 },
    sea: { mukhtarRateLYDPerCbm: 400, sanadRateLYDPerCbm: 500 },
    updatedAt: 100,
    updatedBy: 'legacy-admin',
    categoryRates: {
      air: { normal: { mukhtarUsdPerKg: 9, sanadUsdPerKg: 10, updatedAt: 100, updatedBy: 'admin-old' }, updatedAt: 100, updatedBy: 'admin-old' },
      sea: { heavy: { mukhtarUsdPerKg: 22, sanadUsdPerKg: 24, updatedAt: 200, updatedBy: 'admin-sea' }, updatedAt: 200, updatedBy: 'admin-sea' }
    }
  };
  const prepared = buildShippingProfitCategoryPatch({
    method: 'air',
    values: { normal: { mukhtar: '10', sanad: '' }, copy: { mukhtar: '', sanad: '' } },
    settings: existing,
    actorUid: 'admin-new',
    now: 300
  });
  assert.equal(prepared.changed, 1);
  assert.deepEqual(prepared.updates, {
    'categoryRates/air/normal/mukhtarUsdPerKg': 10,
    'categoryRates/air/normal/updatedAt': 300,
    'categoryRates/air/normal/updatedBy': 'admin-new',
    'categoryRates/air/updatedAt': 300,
    'categoryRates/air/updatedBy': 'admin-new'
  });
  assert.equal(prepared.settings.categoryRates.air.normal.mukhtarUsdPerKg, 10);
  assert.equal(prepared.settings.categoryRates.air.normal.sanadUsdPerKg, 10);
  assert.deepEqual(prepared.settings.categoryRates.sea, existing.categoryRates.sea);
  assert.deepEqual(prepared.settings.air, existing.air);
  assert.deepEqual(prepared.settings.sea, existing.sea);
  assert.equal(prepared.settings.updatedBy, 'legacy-admin');
});

test('rejects invalid method, invalid manual prices, and empty saves without producing a patch', () => {
  const base = { actorUid: 'admin-1', now: 100 };
  assert.throws(() => buildShippingProfitCategoryPatch({ ...base, method: 'road', values: { normal: { mukhtar: 1 } } }), /اختر الجوي أو البحري/);
  assert.throws(() => buildShippingProfitCategoryPatch({ ...base, method: 'air', values: { normal: { mukhtar: '-1' } } }), /سعر مختار/);
  assert.throws(() => buildShippingProfitCategoryPatch({ ...base, method: 'air', values: {} }), /الحقول الفارغة/);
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

test('exposes exactly the requested three-column admin pricing cards and USD calculator', () => {
  for (const marker of [
    'admin-panel-shipping-profit',
    'admin-tab-shipping-profit',
    'shipping-profit-air-categories',
    'shipping-profit-sea-categories',
    'سعر مختار',
    'سعر سند',
    'الفرق',
    'USD / KG',
    'الشحن البحري — COSCO',
    'shipping-profit-calc-weight',
    'shipping-profit-calc-result',
    'saveShippingProfitSettings',
    'calculateAdminShippingProfit',
    'calculators/shippingProfit',
    'لا تتغير به أسعار الزبائن أو أرباح المشتريات'
  ]) assert.ok(html.includes(marker), `missing shipping-profit feature: ${marker}`);
  assert.match(html, /SHIPPING_PROFIT_CATEGORIES\[method\]\.map\(category/);
  assert.match(html, /grid-template-columns:repeat\(3,minmax\(0,1fr\)\)/);
  assertAdminRule(rules.rules.calculators.shippingProfit['.read']);
  assertAdminRule(rules.rules.calculators.shippingProfit['.write']);
});

test('loads and saves selected USD category prices without replacing existing Firebase values', () => {
  assert.match(html, /if\(tab === 'shipping-profit'\) loadShippingProfitSettings\(\)/);
  assert.match(html, /get\(ref\(db,'calculators\/shippingProfit'\)\)/);
  assert.match(html, /update\(ref\(db,'calculators\/shippingProfit'\),updates\)/);
  assert.match(core, /categoryRates\/\$\{method\}\/\$\{category\.id\}\/\$\{key\}/);
  assert.match(html, /buildShippingProfitCategoryPatch\(\{method,values,settings:adminShippingProfitSettings\|\|\{\},actorUid:state\.user\.uid/);
  assert.match(html, /adminShippingProfitSettings=nextSettings/);
  const validation=rules.rules.calculators.shippingProfit['.validate'];
  assert.match(validation, /categoryRates\/air\/updatedBy/);
  assert.match(validation, /categoryRates\/sea\/updatedBy/);
  assert.match(validation, /mukhtarRateLYDPerKg/);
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
  assertAdminRule(pricing['.read']);
  assertAdminRule(pricing['.write']);
  assert.ok(pricing['$method'] && pricing['$method']['$category']);
});

test('keeps invoice internal price details in admin-only storage and renders the split in admin invoices', () => {
  assertAdminRule(rules.rules.shippingInvoiceDetails['.read']);
  assertAdminRule(rules.rules.shippingInvoiceDetails['.write']);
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

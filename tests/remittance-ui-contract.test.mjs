import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const html = readFileSync(new URL('../index.html', import.meta.url), 'utf8');
const transferStart = html.indexOf('<div class="calc-panel" id="calculator-transfer-panel">');
const transferEnd = html.indexOf('\n</section>', transferStart);
const transferPanel = html.slice(transferStart, transferEnd);
const refreshCalculatorStart = html.indexOf('function refreshCalculatorUI(){');
const refreshCalculatorEnd = html.indexOf('window.switchCalculator=', refreshCalculatorStart);
const refreshCalculator = html.slice(refreshCalculatorStart, refreshCalculatorEnd);
const remittanceSaveStart = html.indexOf('window.saveRemittanceCalculatorSettings=async function(){');
const remittanceSaveEnd = html.indexOf('let adminShippingCodeRows=', remittanceSaveStart);
const remittanceSave = html.slice(remittanceSaveStart, remittanceSaveEnd);
const shippingSaveStart = html.indexOf('window.saveCalculatorAdminSettings=async function(){');
const shippingSaveEnd = html.indexOf('function refreshRemittanceAdminSummary', shippingSaveStart);
const shippingSave = html.slice(shippingSaveStart, shippingSaveEnd);

test('the remittance input is CNY-only and updates results as the amount changes', () => {
  assert.ok(transferStart >= 0, 'transfer calculator panel exists');
  assert.match(transferPanel, /id="calc-transfer-amount"[^>]*type="number"/);
  assert.match(transferPanel, /oninput="calculateSanadTransfer\(\)"/);
  assert.doesNotMatch(transferPanel, /<select|calc-transfer-currency|calc-transfer-method/);
  assert.doesNotMatch(transferPanel, /value="USD"|value="LYD"/);
});

test('the panel exposes exactly three named result cards and expandable calculation details', () => {
  for (const id of ['transfer-card-usd', 'transfer-card-cash', 'transfer-card-bank']) {
    assert.equal((transferPanel.match(new RegExp(`id="${id}"`, 'g')) || []).length, 1);
  }
  assert.match(transferPanel, /دولار تسليم ليبيا/);
  assert.match(transferPanel, /دينار كاش/);
  assert.match(transferPanel, /دينار حوالة مصرفية/);
  assert.match(transferPanel, /<details id="transfer-calculation-details"/);
  assert.match(transferPanel, /transfer-detail-amount/);
  assert.match(transferPanel, /transfer-detail-usd-rate/);
  assert.match(transferPanel, /transfer-detail-cash-rate/);
  assert.match(transferPanel, /transfer-detail-bank-rate/);
});

test('the remittance input remains visible when pricing is disabled or incomplete', () => {
  assert.ok(refreshCalculatorStart >= 0, 'calculator UI refresh function exists');
  assert.match(refreshCalculator, /transfer-calculator-form.*style\.display='block'/);
  assert.doesNotMatch(refreshCalculator, /transfer-calculator-form.*transferReady\?'block':'none'/);
  assert.match(refreshCalculator, /إعدادات الحوالة غير مكتملة|لم تعتمد الإدارة أسعار الحوالات بعد/);
});

test('the admin form exposes direct rates, limits, precision, active summary, and output toggles', () => {
  for (const id of [
    'admin-remittance-usd-rate', 'admin-remittance-cash-rate', 'admin-remittance-bank-rate',
    'admin-remittance-min', 'admin-remittance-max', 'admin-remittance-decimals',
    'admin-transfer-enabled', 'admin-remittance-show-usd',
    'admin-remittance-show-cash', 'admin-remittance-show-bank', 'admin-remittance-active-summary'
  ]) {
    assert.match(html, new RegExp(`id="${id}"`), `${id} control exists`);
  }
  assert.doesNotMatch(html, /id="admin-remittance-enabled"/);
  assert.match(remittanceSave, /const cfg=\{enabled:remittanceEnabled,maintenance:current\.maintenance===true,settings:\{rates:/);
  assert.match(remittanceSave, /admin-transfer-enabled/);
  assert.match(html, /set\(ref\(db,'calculators\/remittance'\),cfg\)/);
  assert.match(html, /onValue\(ref\(db,'calculators\/remittance'/);
  assert.match(html, /remittance-calculator-core\.mjs/);
});

test('remittance settings save separately from shipping and subscribe to their own Firebase path', () => {
  assert.ok(remittanceSaveStart >= 0, 'remittance save function exists');
  assert.match(remittanceSave, /set\(ref\(db,'calculators\/remittance'\),cfg\)/);
  assert.doesNotMatch(remittanceSave, /calculators\/shipping/);
  assert.match(shippingSave, /set\(ref\(db,'calculators\/shipping'\),cfg\)/);
  assert.doesNotMatch(shippingSave, /calculators\/remittance/);
  assert.match(html, /onValue\(ref\(db,'calculators\/shipping'/);
  assert.doesNotMatch(html, /onValue\(ref\(db,'calculators'\)/);
  assert.match(html, /onclick="saveRemittanceCalculatorSettings\(\)"/);
  assert.match(html, /onclick="saveCalculatorAdminSettings\(\)"/);
});

test('the existing shipping calculator panel and newer admin features remain present', () => {
  assert.match(html, /id="calculator-shipping-panel"/);
  assert.match(html, /id="calc-shipping-method"/);
  assert.match(html, /window\.calculateSanadShipping=function\(\)/);
  assert.match(html, /loadAdminShipmentRecords/);
  assert.match(html, /buildAdminShippingCodeRows/);
});

import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const html = await readFile(new URL('../index.html', import.meta.url), 'utf8');

test('calculator admin exposes the shipping editor and keeps remittance settings out of the dashboard', () => {
  assert.match(html, /id="admin-shipping-calculator-editor"/);
  assert.match(html, /focusCalculatorEditor\('shipping'\)/);
  assert.doesNotMatch(html, /focusCalculatorEditor\('remittance'\)/);
  assert.doesNotMatch(html, /id="admin-remittance-calculator-editor"/);
  assert.match(html, /window\.focusCalculatorEditor=function/);
  assert.match(html, /loadCalculatorAdminForm\(\);const editor=\$\(target\);/);
});

test('daily inventory invoice is printable and uses saved costs only', () => {
  assert.match(html, /printAdminDailyProfitInvoice\(\)/);
  assert.match(html, /window\.printAdminDailyProfitInvoice=function/);
  assert.match(html, /rejected_prohibited/);
  assert.match(html, /item\.costPriceCNY\?\?item\.basePriceCNY\?\?product\?\.costPriceCNY/);
  assert.match(html, /منتجات ناقصة التكلفة — لم يتم التخمين/);
  assert.match(html, /CNY \/ \$\$\{/);
  assert.match(html, /الطلبات/);
  assert.match(html, /تكلفة الشراء/);
});

import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const html = await readFile(new URL('../index.html', import.meta.url), 'utf8');

test('admin navigation adds concise context without removing current sections or actions', () => {
  assert.match(html, /id="admin-navigation-hint"/);
  for (const tab of ['orders','invoices','accounting','shipping-codes','tracking','shipments','products','bulk-import','banners','notifications','sanad-bot','calculators','remittance-calculator','shipping-profit','china-warehouse','settings']) {
    assert.match(html, new RegExp(`data-admin-tab="${tab}"`));
  }
  assert.match(html, /filterAdminCategory\('operations'\)/);
  assert.match(html, /filterAdminCategory\('store'\)/);
  assert.match(html, /filterAdminCategory\('settings'\)/);
});

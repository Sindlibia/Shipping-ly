import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { readFile } from 'node:fs/promises';

const html = await readFile(new URL('../index.html', import.meta.url), 'utf8');
const lines = html.split('\n');
const start = lines.findIndex((line) => line.startsWith('function normalizeProductStore(value)'));
assert.notEqual(start, -1, 'admin store filter helpers should exist in index.html');
const helperSource = lines.slice(start, start + 2).join('\n');
const { normalizeProductStore, filterAdminProductList } = vm.runInNewContext(`${helperSource}\n({normalizeProductStore,filterAdminProductList})`);

const products = [
  { name: 'قميص قطني', category: 'أزياء', store: '1688' },
  { name: 'سماعة لاسلكية', category: 'إلكترونيات', store: 'taobao' },
  { name: 'حقيبة سفر', category: 'أزياء', store: 'taobao' },
  { name: 'منتج قديم', category: 'منزل' },
];
const names = (...args) => Array.from(filterAdminProductList(...args), (product) => product.name);

test('store normalization distinguishes the two stores and marks missing values', () => {
  assert.equal(normalizeProductStore('1688'), '1688');
  assert.equal(normalizeProductStore('Taobao'), 'taobao');
  assert.equal(normalizeProductStore(undefined), 'unknown');
});

test('admin product list filters by selected store and searches name or category', () => {
  assert.deepEqual(names(products, '1688'), ['قميص قطني']);
  assert.deepEqual(names(products, 'taobao', 'حقيبة'), ['حقيبة سفر']);
  assert.deepEqual(names(products, '1688', 'أزياء'), ['قميص قطني']);
  assert.deepEqual(names(products, 'all'), products.map((p) => p.name));
  assert.deepEqual(names(null, 'all'), []);
});

test('admin product controls expose filtering and reflect store context', () => {
  assert.match(html, /id="admin-products-search"[^>]*oninput="loadAdminProducts\(\)"/);
  assert.match(html, /id="admin-products-store-filter"[^>]*onchange="loadAdminProducts\(\)"/);
  assert.match(html, /selectedStore=\$\('admin-products-store-filter'\)/);
  assert.match(html, /إضافة منتج إلى \$\{store\}/);
});

test('admin keeps original purchase cost separate from customer price and supports daily stock report', () => {
  assert.match(html, /id="product-form-cost"/);
  assert.match(html, /costPriceCNY/);
  assert.match(html, /costPriceCNY: i\.costPriceCNY \?\? i\.sourcePriceCNY \?\? null/);
  assert.match(html, /id="admin-profit-date"/);
  assert.match(html, /renderAdminDailyProfit/);
  assert.match(html, /الربح التقديري/);
});

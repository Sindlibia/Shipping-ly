import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { runInNewContext } from 'node:vm';

const html = await readFile(new URL('../index.html', import.meta.url), 'utf8');

test('admin order card formats the creation date and time and handles missing legacy timestamps', () => {
  const helperMatch = html.match(/function formatAdminOrderDateTime\(value\)\{[\s\S]*?\n\}/);
  assert.ok(helperMatch, 'date/time formatter should exist');
  const format = runInNewContext(`(${helperMatch[0]})`, { Date, Intl });
  assert.equal(format(undefined), 'غير متوفر');
  assert.equal(format(0), 'غير متوفر');
  assert.equal(format('not-a-date'), 'غير متوفر');
  assert.notEqual(format(Date.UTC(2026, 11, 16, 20, 1)), 'غير متوفر');
  assert.match(html, /تاريخ ووقت الطلب: \$\{adminCodeEscape\(orderDateTime\)\}/);
  assert.match(html, /formatAdminOrderDateTime\(o\.createdAt\)/);
});

test('customer order progress and admin options expose the requested shipment stages in order', () => {
  const expectedStages = ['تم استلام الطلب', 'قيد التجهيز', 'وصل لمخزن الصين', 'في طريقها الى ليبيا', 'وصلت مقر الشركة', 'تم التوصيل'];
  const timelineMatch = html.match(/const CUSTOMER_ORDER_TIMELINE = \[([^\]]+)\]/);
  assert.ok(timelineMatch, 'customer timeline stages should be declared');
  const stages = runInNewContext(`[${timelineMatch[1]}]`);
  assert.deepEqual(Array.from(stages), expectedStages);

  const indexMatch = html.match(/const CUSTOMER_ORDER_TIMELINE_INDEX = \{([^}]+)\}/);
  assert.ok(indexMatch, 'order states should map to timeline positions');
  const indexes = runInNewContext(`({${indexMatch[1]}})`);
  assert.equal(indexes.processing, 1);
  assert.equal(indexes.arrived_china, 2);
  assert.equal(indexes.shipped, 3);
  assert.equal(indexes.arrived_company, 4);
  assert.equal(indexes.delivered, 5);

  for (const status of ['arrived_china', 'shipped', 'arrived_company']) {
    assert.match(html, new RegExp(`(?:statusLabels|statusText)[^\\n]*${status}`));
  }
  assert.match(html, /CUSTOMER_ORDER_TIMELINE\.map\(/);
});

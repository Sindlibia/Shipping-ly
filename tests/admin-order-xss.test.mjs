import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const html = await readFile(new URL('../index.html', import.meta.url), 'utf8');
const rules = JSON.parse(await readFile(new URL('../database.rules.json', import.meta.url), 'utf8'));
const cardStart = html.indexOf('const displayOrderId=adminCodeEscape');
const cardEnd = html.indexOf('c.appendChild(el);', cardStart);
const cardSource = html.slice(cardStart, cardEnd);
const trackingStart = html.indexOf('function orderShipmentTrackingAdminHtml');
const trackingEnd = html.indexOf('\nasync function getAdminOrderForTracking', trackingStart);
const trackingSource = html.slice(trackingStart, trackingEnd);

test('admin order card escapes untrusted order ID and amount before inserting them into HTML', () => {
  assert.notEqual(cardStart, -1, 'order card template must exist');
  assert.notEqual(cardEnd, -1, 'order card template must have a closing insertion boundary');
  assert.match(cardSource, /adminCodeEscape\(String\(o\.orderId\|\|o\.fbKey\|\|''\)/);
  assert.match(cardSource, /adminCodeEscape\(o\.total\?\.lyd\|\|'0'\)/);
  assert.match(cardSource, /adminCodeEscape\(firstItem\.name\|\|'منتج غير محدد'\)/);
  assert.match(cardSource, /adminCodeEscape\(o\.customer\?\.name\|\|'—'\)/);
});

test('order controls use event listeners and never interpolate a customer-controlled Firebase key into inline handlers', () => {
  assert.doesNotMatch(cardSource, /\bon(?:click|change)\s*=/i);
  assert.match(cardSource, /addEventListener\('change'/);
  assert.match(cardSource, /addEventListener\('click'/);
  assert.doesNotMatch(cardSource, /\$\{\s*o\.fbKey\s*\}/);
});

test('tracking markup embedded in order cards escapes saved tracking values and contains no inline handlers', () => {
  assert.notEqual(trackingStart, -1, 'tracking card helper must exist');
  assert.notEqual(trackingEnd, -1, 'tracking card helper must have a closing boundary');
  assert.match(trackingSource, /adminCodeEscape\(record\.trackingNumber\)/);
  assert.match(trackingSource, /adminCodeEscape\(record\.id\)/);
  assert.doesNotMatch(trackingSource, /\bon(?:click|change)\s*=/i);
});

test('new customer-created order keys are constrained to safe Firebase push-key characters', () => {
  const writeRule = rules.rules.orders.$orderId['.write'];
  assert.match(writeRule, /\$orderId\.matches\(\/\^\[A-Za-z0-9_-\]\{1,120\}\$\/\)/);
});

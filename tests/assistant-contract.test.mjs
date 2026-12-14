import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const html = await readFile(new URL('../index.html', import.meta.url), 'utf8');

test('SANAD assistant has an accessible professional chat surface', () => {
  for (const marker of [
    'id="sanad-assistant-fab"',
    'id="sanad-assistant-panel"',
    'role="dialog"',
    'id="sanad-assistant-messages"',
    'id="sanad-assistant-form"',
    'id="sanad-assistant-input"',
    'data-assistant-question="شنو الفرق بين الشحن الجوي والبحري؟"',
    'data-assistant-question="شنو المواد المحظورة؟"',
    'window.sanadAssistant={answer,ask'
  ]) assert.ok(html.includes(marker), `missing assistant marker: ${marker}`);
});

test('assistant answers operational customer questions without a backend dependency', () => {
  for (const marker of [
    'الشحن الجوي ✈️',
    'الشحن البحري 🚢',
    '佛山市南海区里水镇里和路得胜段99号 B1号仓库',
    '1688 أو تاوباو',
    '0914114181',
    'افتح قسم «احسبها»',
    'لا تستخدم كوداً تجريبياً'
  ]) assert.ok(html.includes(marker), `missing assistant answer content: ${marker}`);
});

test('prohibited-items question renders the user-provided image with zoom action', () => {
  assert.ok(html.includes("const prohibitedImage='./assets/prohibited-items-bot.png'"));
  assert.ok(html.includes('هذه صورة قائمة المواد المحظورة'));
  assert.ok(html.includes('window.openZoom?.(prohibitedImage)'));
  assert.ok(html.includes('صورة المواد المحظورة في الشحن الجوي والبحري'));
});

test('assistant keeps the existing shopping, cart, orders, and account surfaces', () => {
  for (const marker of ['id="screen-home"', 'id="screen-stores"', 'id="screen-cart"', 'id="screen-orders"', 'id="screen-account"', 'id="home-products"']) {
    assert.ok(html.includes(marker), `existing feature missing: ${marker}`);
  }
});

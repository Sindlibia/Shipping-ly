import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const html = await readFile(new URL('../index.html', import.meta.url), 'utf8');

test('customer number is hidden from the account UI while customer identity remains supported internally', () => {
  assert.doesNotMatch(html, /id="customer-id-card"|id="customer-id-value"/);
  assert.match(html, /state\.userData\?\.customerId/);
  assert.match(html, /assignCustomerIdentificationCodeCallable/);
});

test('SANAD BOT fills the viewport and has a clearly labelled return-to-app control', () => {
  assert.match(html, /id="sanad-bot-modal"[^>]*aria-label="محادثة SANAD BOT"/);
  assert.match(html, /aria-label="إغلاق المحادثة والعودة للتطبيق"/);
  assert.match(html, /#sanad-bot-modal\{[^}]*height:100dvh/);
  assert.match(html, /#sanad-bot-modal \.modal-card\{[^}]*width:100vw!important[^}]*height:100dvh!important/);
  assert.match(html, /#sanad-bot-messages\+div\+div\{[^}]*overflow-x:auto/);
});

test('bottom navigation vertically centers its items and keeps the active marker inside the bar', () => {
  assert.match(html, /\.bottom-nav\{[^}]*align-items:center/);
  assert.match(html, /\.nav-item\{[^}]*min-height:56px[^}]*justify-content:center/);
  assert.match(html, /\.nav-item\.active::after\{[^}]*bottom:2px/);
});

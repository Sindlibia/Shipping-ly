import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

test('home offers show the same price the cart charges, with no invented discount', () => {
  const html = fs.readFileSync('index.html', 'utf8');
  const block = html.slice(html.indexOf('function renderFlash(){'), html.indexOf('let flashSec'));
  assert.match(block, /storeSellPrice|get1688FinalPrice/);
  assert.doesNotMatch(block, /0\.8|fp-old/);
});

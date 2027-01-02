import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

const source = fs.readFileSync(new URL('../cloudflare/worker.js', import.meta.url), 'utf8');
const start = source.indexOf('const TAOBAO_SHORT_HOSTS');
const end = source.indexOf('function extractTaobaoUrlFromText');
const { taobaoItemIdFromUrl, canonicalTaobaoUrl } = new Function(`${source.slice(start, end)}; return { taobaoItemIdFromUrl, canonicalTaobaoUrl };`)();

test('official Taobao mobile destinations resolve to the canonical item URL', () => {
  for (const url of [
    'https://a.m.taobao.com/i654321987012.htm?price=1',
    'https://new.m.taobao.com/detail.htm?id=654321987012',
    'https://main.m.taobao.com/detail/index.html?id=654321987012',
    'https://m.intl.taobao.com/detail/detail.html?id=654321987012',
    'https://world.taobao.com/item/654321987012.htm'
  ]) assert.equal(canonicalTaobaoUrl(url), 'https://item.taobao.com/item.htm?id=654321987012', url);
});

test('look-alike hosts stay rejected', () => {
  assert.equal(taobaoItemIdFromUrl('https://a.m.taobao.com.example.com/i654321987012.htm'), '');
  assert.equal(taobaoItemIdFromUrl('http://a.m.taobao.com/i654321987012.htm'), '');
});

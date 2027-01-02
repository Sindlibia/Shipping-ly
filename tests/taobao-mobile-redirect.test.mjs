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

test('a truncated page yields the item only when its link arrived whole', () => {
  const from = source.indexOf('function decode1688ShareResponse');
  const decode = source.slice(from, source.indexOf('\n}', from) + 2);
  const helperStart = source.indexOf('function taobaoUrlFromPartialBody');
  const helper = source.slice(helperStart, source.indexOf('async function resolveTaobaoShortUrl'));
  const find = new Function(`${source.slice(start, end)}; ${decode}; ${helper}; return taobaoUrlFromPartialBody;`)();
  assert.equal(find("<script>var url = 'https://item.taobao.com/item.htm?id=654321987012'; var x"), 'https://item.taobao.com/item.htm?id=654321987012');
  assert.equal(find("<script>var url = 'https://item.taobao.com/item.htm?id=6543219"), '');
  assert.equal(find(undefined), '');
});

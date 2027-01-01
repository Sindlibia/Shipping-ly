import test from 'node:test';
import assert from 'node:assert/strict';
import { extractTaobaoShortUrlFromText, normalizeTaobaoShortUrl } from '../taobao-short-link-core.mjs';

const sharedMessage = '【淘宝】7天无理由退货 https://e.tb.cn/h.QZFrS6Bo0xaKeAP?tk=M2mm6tRGJQN HU006 「男女防水男士棉拖鞋冬季棉鞋男新款加绒加厚包跟厚底防滑保暖外穿」 点击链接直接打开 或者 淘宝搜索直接打开';

test('extracts the Taobao short URL and preserves its tk token from a full Chinese share message', () => {
  assert.equal(extractTaobaoShortUrlFromText(sharedMessage), 'https://e.tb.cn/h.QZFrS6Bo0xaKeAP?tk=M2mm6tRGJQN');
  assert.deepEqual(normalizeTaobaoShortUrl(sharedMessage), {
    valid: true,
    url: 'https://e.tb.cn/h.QZFrS6Bo0xaKeAP?tk=M2mm6tRGJQN',
    platform: 'taobao',
    channel: 2
  });
});

test('accepts only known Taobao short-link hosts and valid h.* paths', () => {
  assert.equal(normalizeTaobaoShortUrl('http://m.tb.cn/h.AbC_123?tk=xyz').url, 'https://m.tb.cn/h.AbC_123?tk=xyz');
  assert.equal(normalizeTaobaoShortUrl('https://evil.example/h.QZFrS6Bo0xaKeAP'), null);
  assert.equal(normalizeTaobaoShortUrl('https://e.tb.cn/redirect?url=https://item.taobao.com/item.htm?id=123456'), null);
  assert.equal(normalizeTaobaoShortUrl('https://user:pass@e.tb.cn/h.QZFrS6Bo0xaKeAP'), null);
});

test('returns the first valid Taobao short link and strips pasted closing punctuation', () => {
  assert.equal(extractTaobaoShortUrlFromText('رابط: (https://e.tb.cn/h.QZFrS6Bo0xaKeAP?tk=abc) ثم نص'), 'https://e.tb.cn/h.QZFrS6Bo0xaKeAP?tk=abc');
  assert.equal(extractTaobaoShortUrlFromText('￥M2mm6tRGJQN￥'), '');
});

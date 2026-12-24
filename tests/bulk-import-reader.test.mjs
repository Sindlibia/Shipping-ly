import test from 'node:test';
import assert from 'node:assert/strict';
import { extractBulkProductData } from '../bulk-import-core.mjs';
import { readBulkProductSource } from '../bulk-import-reader.mjs';

const item = { url: 'https://item.taobao.com/item.htm?id=42', platform: 'taobao' };

function reply(body, status = 200) {
  return new Response(body, { status, headers: { 'content-type': 'text/html; charset=utf-8' } });
}

test('requests source HTTPS as HTML and falls back to browser rendering when product fields are missing', async () => {
  const requests = [];
  const fetchImpl = async (url, options) => {
    requests.push({ url, headers: options.headers });
    if (options.headers['X-Engine'] === 'direct') return reply('<html><head><title>旅行收纳包</title></head><body><h1>旅行收纳包</h1></body></html>');
    return reply(`<html><head>
      <meta property="og:title" content="旅行收纳包">
      <meta property="og:image" content="https://img.alicdn.com/item/bag.jpg">
      <meta property="product:price:currency" content="CNY">
      <meta property="product:price:amount" content="68.50">
    </head><body><h1>旅行收纳包</h1></body></html>`);
  };
  const data = await readBulkProductSource({ url: item.url, item, extract: extractBulkProductData, fetchImpl, allowBrowserRendering: true });
  assert.equal(requests.length, 2);
  assert.equal(requests[0].url, `https://r.jina.ai/${item.url}`);
  assert.equal(requests[0].headers['X-Return-Format'], 'html');
  assert.equal(requests[1].headers['X-Engine'], 'browser');
  assert.equal(data.name, '旅行收纳包');
  assert.equal(data.priceCNY, 68.5);
  assert.equal(data.priceStatus, 'single');
  assert.equal(data.image, 'https://img.alicdn.com/item/bag.jpg');
  assert.equal(data.extractionReaderEngine, 'browser');
});

test('conflicting direct and rendered prices remain ambiguous instead of being guessed', async () => {
  const fetchImpl = async (_url, options) => options.headers['X-Engine'] === 'direct'
    ? reply('<html><head><title>商品</title></head><body><h1>商品</h1><span>¥ 10</span></body></html>')
    : reply('<html><head><title>商品</title><meta property="og:image" content="https://img.alicdn.com/item/main.jpg"></head><body><h1>商品</h1><span>¥ 20</span></body></html>');
  const data = await readBulkProductSource({ url: item.url, item, extract: extractBulkProductData, fetchImpl, allowBrowserRendering: true });
  assert.equal(data.priceStatus, 'ambiguous');
  assert.equal(data.priceCNY, null);
  assert.equal(data.priceMinCNY, 10);
  assert.equal(data.priceMaxCNY, 20);
  assert.equal(data.images.length, 1);
});

test('keeps richer rendered metadata when the source price is unchanged', async () => {
  const fetchImpl = async (_url, options) => options.headers['X-Engine'] === 'direct'
    ? reply('<html><head><title>商品</title></head><body><span>¥ 10</span></body></html>')
    : reply('<html><head><title>商品</title><meta property="og:image" content="https://img.alicdn.com/item/main.jpg"><meta property="og:description" content="تفاصيل إضافية من الصفحة"></head><body><span>¥ 10</span></body></html>');
  const data = await readBulkProductSource({ url: item.url, item, extract: extractBulkProductData, fetchImpl, allowBrowserRendering: true });
  assert.equal(data.priceCNY, 10);
  assert.equal(data.description, 'تفاصيل إضافية من الصفحة');
  assert.equal(data.image, 'https://img.alicdn.com/item/main.jpg');
});

test('does not call Jina browser rendering without a securely configured API-key proxy', async () => {
  let calls = 0;
  const data = await readBulkProductSource({
    url: item.url,
    item,
    extract: extractBulkProductData,
    fetchImpl: async () => { calls++; return reply('<html><head><title>منتج</title></head><body></body></html>'); }
  });
  assert.equal(calls, 1);
  assert.equal(data.extractionReaderEngine, 'direct');
  assert.match(data.extractionWarning, /مفتاح API خلف وسيط آمن/);
});

test('stops on CAPTCHA or platform denial without attempting another engine', async () => {
  let calls = 0;
  await assert.rejects(
    readBulkProductSource({
      url: item.url,
      item,
      extract: extractBulkProductData,
      fetchImpl: async () => { calls++; return reply('<html>captcha verify you are human</html>'); }
    }),
    /CAPTCHA/
  );
  assert.equal(calls, 1);
});

test('recognizes real 1688 challenge and Taobao login gates even when returned with HTTP 200', async () => {
  for (const body of [
    '<html><body><!-- rgv587_flag:sm --><script>window._config_={"action":"deny"}</script><a href="https://bixi.alicdn.com/punish/punish"></a></body></html>',
    '<html><script>var jump="https://item.taobao.com/wow/z/app/tbpc/pc-detail-ssr-2025/home/_____tmd_____/page/login_jump"</script><a href="https://login.taobao.com/member/login.jhtml?redirectURL=x"></a></html>'
  ]) {
    let calls = 0;
    await assert.rejects(
      readBulkProductSource({
        url: item.url,
        item,
        extract: extractBulkProductData,
        allowBrowserRendering: true,
        fetchImpl: async () => { calls++; return reply(body, 200); }
      }),
      /CAPTCHA/
    );
    assert.equal(calls, 1, 'blocked pages must not trigger another extraction mode');
  }
});

test('stops on HTTP 403 and does not retry a blocked source through browser mode', async () => {
  let calls = 0;
  await assert.rejects(
    readBulkProductSource({ url: item.url, item, extract: extractBulkProductData, fetchImpl: async () => { calls++; return reply('', 403); } }),
    /رفض الطلب \(403\)/
  );
  assert.equal(calls, 1);
});

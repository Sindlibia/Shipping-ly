import test from 'node:test';
import assert from 'node:assert/strict';
import { webcrypto } from 'node:crypto';
import workerModule from '../cloudflare/worker.js';

const worker = workerModule;
const encoder = new TextEncoder();
const base64url = value => Buffer.from(value).toString('base64url');

async function makeSigner() {
  const pair = await webcrypto.subtle.generateKey({
    name: 'RSASSA-PKCS1-v1_5', modulusLength: 2048,
    publicExponent: new Uint8Array([1, 0, 1]), hash: 'SHA-256'
  }, true, ['sign', 'verify']);
  const jwk = await webcrypto.subtle.exportKey('jwk', pair.publicKey);
  Object.assign(jwk, { kid: 'runtime-test-key', alg: 'RS256', use: 'sig' });
  return {
    jwk,
    async token(uid) {
      const now = Math.floor(Date.now() / 1000);
      const header = base64url(JSON.stringify({ alg: 'RS256', typ: 'JWT', kid: 'runtime-test-key' }));
      const payload = base64url(JSON.stringify({
        iss: 'https://securetoken.google.com/air-and-sea-freight-bill',
        aud: 'air-and-sea-freight-bill', sub: uid, user_id: uid,
        iat: now, auth_time: now, exp: now + 3600,
        email: uid.includes('admin') ? 'waleedabodia1994@gmail.com' : 'customer@example.com', email_verified: true
      }));
      const signingInput = `${header}.${payload}`;
      const signature = await webcrypto.subtle.sign('RSASSA-PKCS1-v1_5', pair.privateKey, encoder.encode(signingInput));
      return `${signingInput}.${base64url(signature)}`;
    }
  };
}
let sharedSignerPromise;
async function sharedSigner() { if (!sharedSignerPromise) sharedSignerPromise = makeSigner(); return sharedSignerPromise; }

class MemoryKV {
  constructor() { this.values = new Map(); }
  async get(key, type) {
    const value = this.values.get(key);
    if (value == null) return null;
    return type === 'json' ? JSON.parse(value) : value;
  }
  async put(key, value) { this.values.set(key, String(value)); }
  async delete(key) { this.values.delete(key); }
  async list({ prefix = '', limit = 1000 } = {}) { return { keys: [...this.values.keys()].filter(key => key.startsWith(prefix)).slice(0, limit).map(name => ({ name })) }; }
}

test('Worker status checks KV without UAD and search/item/image results are shared-cache hits', async () => {
  const signer = await sharedSigner();
  const kv = new MemoryKV();
  const env = { UAD_API_KEY: 'runtime-test-secret', UAD_CACHE: kv, UAD_DAILY_LIMIT: '300' };
  const originalFetch = globalThis.fetch;
  const calls = { search: 0, image: 0, item: 0 };
  const adminUids = new Set(['admin-status', 'sync-admin', 'prefill-admin']);
  let adminReads = 0;
  let lastItemUrl = '';
  let lastItemChannel = null;
  let lastItemGoodsId = '';
  let qrReads = 0, shareQrReads = 0, mobileFallbackDesktop = 0, mobileFallbackMobile = 0, taobaoShortReads = 0, taobaoReaderFallbackFetches = 0;
  let mismatchNextItem = false, missingIdentityNextItem = false;
  let failPrimaryTranslation = false;
  let failAllTranslation = false;
  let failGoogleTranslation = false;
  const translationCalls = [];
  globalThis.fetch = async (input, init = {}) => {
    const url = String(input);
    if (url.startsWith('https://e.tb.cn/h.QZFrS6Bo0xaKeAP?tk=')) {
      taobaoShortReads++;
      assert.equal(init.redirect, 'manual', 'Taobao short links must never be automatically followed');
      return new Response(null, { status: 302, headers: { location: 'https://item.taobao.com/item.htm?id=654321987012' } });
    }
    if (url === 'https://e.tb.cn/h.reader1' || url === 'https://m.tb.cn/h.reader1') {
      const fallbackHtml = "<script>var url = 'https://item.taobao.com/item.htm?id=654321987013';</script>";
      taobaoReaderFallbackFetches++;
      if (taobaoReaderFallbackFetches > 1) {
      assert.equal(init.redirect, 'manual', 'the independent Taobao retry must preserve redirect validation');
      assert.equal(init.headers['accept-encoding'], 'identity', 'the retry requests an uncompressed response body');
      if (taobaoReaderFallbackFetches < 4) {
        return {
          status: 200, ok: true, headers: new Headers({ 'content-length': String(new TextEncoder().encode(fallbackHtml).byteLength) }),
          body: { getReader() { return { read: async () => { throw new TypeError('simulated transient stream failure'); } }; } }
        };
      }
      return new Response(fallbackHtml, { status: 200, headers: { 'content-length': String(new TextEncoder().encode(fallbackHtml).byteLength) } });
      }
      const headers = new Headers({ 'content-length': String(new TextEncoder().encode(fallbackHtml).byteLength) });
      return {
        status: 200, ok: true, headers,
        body: { getReader() { return { read: async () => { throw new TypeError('simulated stream failure'); } }; } }
      };
    }
    if (url === 'https://e.tb.cn/h.login01') return new Response(null, { status: 302, headers: { location: 'https://login.taobao.com/member/login.jhtml?redirectURL=https%3A%2F%2Fitem.taobao.com%2Fitem.htm%3Fid%3D654321987012' } });
    if (url === 'https://e.tb.cn/h.unsafe1') return new Response(null, { status: 302, headers: { location: 'https://evil.example/item.htm?id=654321987012' } });
    if (url === 'https://qr.1688.com/s/dOGXwqFp') {
      qrReads++;
      assert.equal(init.method, 'GET');
      assert.equal(init.redirect, 'manual', 'QR resolution must not follow untrusted redirects');
      return new Response('wireless1688://ma.m.1688.com/plugin?url=https%3A%2F%2Fm.1688.com%2Foffer%2F1102001089888.html%3Fshare_token%3Dtest', { status: 200, headers: { 'content-type': 'text/plain;charset=GBK' } });
    }
    if (url === 'https://qr.1688.com/s/ia7DjytP') {
      shareQrReads++;
      return new Response(null, { status: 302, headers: { location: 'https://m.1688.com/offer/1109075459003.html?share_token=mobile' } });
    }
    if (url === 'https://qr.1688.com/s/mobile-only') {
      const userAgent = new Headers(init.headers).get('user-agent') || '';
      if (/Android/.test(userAgent)) {
        mobileFallbackMobile++;
        return new Response('wireless1688://ma.m.1688.com/plugin?url=https%3A%2F%2Fm.1688.com%2Foffer%2F1109075459005.html', { status: 200 });
      }
      mobileFallbackDesktop++;
      return new Response('Forbidden', { status: 403 });
    }
    if (url === 'https://qr.1688.com/s/non-numeric') return new Response('https://detail.1688.com/offer/not-a-number.html', { status: 200 });
    if (url === 'https://qr.1688.com/s/html-escaped') return new Response('<meta http-equiv="refresh" content="0;url=https://m.1688.com/offer/1109075459010.html?from=share&amp;x=1">', { status: 200, headers: { 'content-type': 'text/html' } });
    if (url === 'https://qr.1688.com/s/json-escaped') return new Response(String.raw`{"target":"https:\/\/detail.1688.com\/offer\/1109075459011.html?from=share"}`, { status: 200, headers: { 'content-type': 'application/json' } });
    if (url === 'https://qr.1688.com/s/encoded-target') return new Response('{"url":"https%3A%2F%2Fm.1688.com%2Foffer%2F1109075459012.html%3Ffrom%3Dshare"}', { status: 200, headers: { 'content-type': 'application/json' } });
    if (url === 'https://qr.1688.com/s/trusted-landing') return new Response(null, { status: 302, headers: { location: 'https://m.1688.com/share/product?token=opaque' } });
    if (url === 'https://m.1688.com/share/product?token=opaque') return new Response('{"target":"https%3A%2F%2Fdetail.1688.com%2Foffer%2F1109075459013.html"}', { status: 200 });
    if (url === 'https://qr.1688.com/s/unrelated-digits') return new Response('This landing page has unrelated number 1109075459999 but no product URL.', { status: 200 });
    if (url === 'https://qr.1688.com/s/captcha') return new Response('captcha: verify you are human', { status: 200 });
    if (url === 'https://qr.1688.com/s/auth-required') return new Response('请先登录后查看商品', { status: 200 });
    if (url === 'https://qr.1688.com/s/oversized') return new Response('x'.repeat(512 * 1024 + 1), { status: 200 });
    if (url === 'https://qr.1688.com/s/multi') return new Response(null, { status: 302, headers: { location: '/s/multi-next' } });
    if (url === 'https://qr.1688.com/s/multi-next') return new Response(null, { status: 302, headers: { location: 'https://detail.1688.com/offer/998877665544.html' } });
    if (url === 'https://qr.1688.com/s/unsafe-hop') return new Response(null, { status: 302, headers: { location: 'https://evil.example/offer/998877665544.html' } });
    if (url === 'https://www.googleapis.com/service_accounts/v1/jwk/securetoken@system.gserviceaccount.com') {
      return new Response(JSON.stringify({ keys: [signer.jwk] }), { status: 200, headers: { 'content-type': 'application/json' } });
    }
    if (url.startsWith('https://air-and-sea-freight-bill-default-rtdb.asia-southeast1.firebasedatabase.app/admins/')) {
      adminReads++;
      const endpoint = new URL(url);
      assert.equal(init.method, undefined, 'RTDB role lookup uses authenticated GET');
      assert.ok(endpoint.searchParams.get('auth'), 'Firebase ID token must be passed to the RTDB REST API');
      const uid = decodeURIComponent(endpoint.pathname.split('/').at(-1).replace(/\.json$/, ''));
      return new Response(JSON.stringify(adminUids.has(uid)), { status: 200, headers: { 'content-type': 'application/json' } });
    }
    if (url.startsWith('https://translate.googleapis.com/translate_a/single') || url.startsWith('https://translate.google.com/translate_a/single')) {
      const parsed = new URL(url), source = parsed.searchParams.get('q') || '';
      translationCalls.push({ host: parsed.hostname, sl: parsed.searchParams.get('sl'), source });
      if (failAllTranslation || failGoogleTranslation) return new Response('', { status: 429 });
      if (parsed.hostname === 'translate.googleapis.com' && failPrimaryTranslation) return new Response('', { status: 503 });
      return new Response(JSON.stringify([[ [`مترجم ${source.replaceAll('红色','أحمر')}`, source, null, null] ]]), { status: 200, headers: { 'content-type': 'application/json' } });
    }
    if (url.startsWith('https://api.mymemory.translated.net/get')) {
      const parsed = new URL(url), source = parsed.searchParams.get('q') || '';
      if (failAllTranslation) return new Response('', { status: 429 });
      return new Response(JSON.stringify({ responseStatus: 200, responseData: { translatedText: `مترجم ${source.replaceAll('红色','أحمر')}` } }), { status: 200, headers: { 'content-type': 'application/json' } });
    }
    if (url.startsWith('https://services.uadstars.com/api/v2/')) {
      assert.ok(!url.includes('/api/v2//'), `malformed UAD endpoint: ${url}`);
      const path = url.split('/').at(-1);
      const params = new URLSearchParams(init.body);
      assert.equal(init.method, 'POST');
      assert.equal(new Headers(init.headers).get('X-API-Key'), 'runtime-test-secret');
      assert.equal(new Headers(init.headers).get('content-type'), 'application/x-www-form-urlencoded');
      if (path === 'search') {
        calls.search++;
        return new Response(JSON.stringify({ ok: true, requestId: `search-${calls.search}`, usage: { units: 3 }, page: { current: 1, pages: 1, total: 1 }, data: { records: [{ goodsId: `g-${params.get('keyword')}`, title: 'Real item', image: 'https://img.example/item.jpg', price: '12', discountPrice: '10', inventory: 7 }] } }), { status: 200 });
      }
      if (path === 'image') {
        calls.image++;
        assert.equal(params.get('channel'), '2', 'UAD image search must always use the Taobao channel');
        return new Response(JSON.stringify({ ok: true, requestId: `image-${calls.image}`, imageId: params.get('imageId'), usage: { units: 5 }, page: { current: 1, pages: 1, total: 1 }, data: { records: [{ goodsId: 'photo-1', title: 'Photo match', image: 'https://img.example/photo.jpg', price: '8', discountPrice: '7', inventory: 2 }] } }), { status: 200 });
      }
      if (path === 'item') {
        calls.item++;
        lastItemUrl = params.get('url') || '';
        if (lastItemUrl) {
          assert.equal(params.has('channel'), false, 'UAD URL requests must omit channel; UAD infers the platform from the URL');
          const host = new URL(lastItemUrl).hostname.toLowerCase();
          lastItemChannel = host === 'weidian.com' || host.endsWith('.weidian.com') ? 3 : host.includes('taobao.com') || host.includes('tmall.com') ? 2 : 1;
        } else {
          assert.equal(params.has('goodsId'), true, 'goodsId lookups must include a goodsId');
          lastItemGoodsId = params.get('goodsId');
          lastItemChannel = Number(params.get('channel'));
        }
        if (mismatchNextItem) {
          mismatchNextItem = false;
          return new Response(JSON.stringify({ ok: true, requestId: `item-${calls.item}`, usage: { units: 1 }, data: { goodsId: '1109075459007', title: 'Mismatched item', images: ['https://img.example/detail.jpg'], price: 9, detailUrl: lastItemUrl, skuList: [] } }), { status: 200 });
        }
        if (missingIdentityNextItem) {
          missingIdentityNextItem = false;
          return new Response(JSON.stringify({ ok: true, requestId: `item-${calls.item}`, usage: { units: 1 }, data: { title: 'Unverified item', images: ['https://img.example/detail.jpg'], price: 9, detailUrl: '', skuList: [] } }), { status: 200 });
        }
        if (!lastItemUrl && lastItemChannel === 2 && lastItemGoodsId === 'opaque-taobao-goods-77') {
          return new Response(JSON.stringify({ ok: true, requestId: `item-${calls.item}`, usage: { units: 1 }, data: {
            goodsId: lastItemGoodsId, title: '女士休闲鞋', titleEn: 'Women casual shoes', images: ['https://img.example/taobao-shoe.jpg'],
            price: 15, stock: 88, salesVolume: 320, minBuyCount: 2, shopId: 'shop-77', shopName: '淘宝鞋店', shopNameEn: 'Taobao Shoe Shop',
            deliveryPrice: 5, supportReturns: 1, detailUrl: '',
            properties: [
              { propId: '1627207', propName: '颜色', propNameEn: 'Color', valuesList: [{ valueId: '28320', valueName: '红色', valueNameEn: 'Red', picUrl: 'https://img.example/red.jpg' }] },
              { propId: '20509', propName: '尺码', propNameEn: 'Size', valuesList: [{ valueId: '28315', valueName: '大码', valueNameEn: 'L' }] }
            ],
            propertiesVOList: [{ propName: '货号', propNameEn: 'Item number', valueName: '鞋-77', valueNameEn: 'Shoe-77' }],
            skuList: [{ skuId: 'sku-red-l', stock: 8, price: 18, discountPrice: 16, valueIds: ['1627207:28320', '20509:28315'], specId: 'spec-77', imgUrl: 'https://img.example/red.jpg' }]
          } }), { status: 200 });
        }
        if (lastItemChannel === 3) {
          return new Response(JSON.stringify({ ok: true, requestId: `item-${calls.item}`, usage: { units: 1 }, data: { goodsId: 'weidian-1', title: 'Weidian partial detail', price: 11.5, detailUrl: 'https://weidian.com/item.html?itemID=weidian-1', inventory: null } }), { status: 200 });
        }
        if (lastItemUrl.includes('/offer/1900000000001.html')) {
          return new Response(JSON.stringify({ ok: true, requestId: `item-${calls.item}`, usage: { units: 1 }, data: { goodsId: '1900000000001', title: 'Variable SKU item', images: ['https://img.example/range.jpg'], price: 10, detailUrl: lastItemUrl, skuList: [{ price: 10 }, { price: 20 }] } }), { status: 200 });
        }
        if (lastItemUrl.includes('/offer/1900000000002.html')) {
          return new Response(JSON.stringify({ ok: true, requestId: `item-${calls.item}`, usage: { units: 1 }, data: { goodsId: '1900000000002', title: 'Valid SKU price', price: 0, detailUrl: lastItemUrl, skuList: [{ skuId: 'one', discountPrice: 0, price: 12 }] } }), { status: 200 });
        }
        const itemId = lastItemUrl.match(/\/offer\/([^/.]+)/)?.[1] || new URL(lastItemUrl || 'https://x.invalid/').searchParams.get('id') || 'item-1';
        return new Response(JSON.stringify({ ok: true, requestId: `item-${calls.item}`, usage: { units: 1 }, data: { goodsId: itemId, title: 'Item detail', titleEn: 'Item detail', images: ['https://img.example/detail.jpg'], price: 9, detailUrl: lastItemUrl || `https://detail.1688.com/offer/${itemId}.html`, skuList: [] } }), { status: 200 });
      }
    }
    throw new Error(`Unexpected fetch: ${url}`);
  };

  async function call(action, uid, fields = {}) {
    const token = await signer.token(uid);
    const response = await worker.fetch(new Request('https://sanad-uad-proxy.test/', {
      method: 'POST',
      headers: { origin: 'https://sindlibia.github.io', authorization: `Bearer ${token}`, 'content-type': 'application/json' },
      body: JSON.stringify({ action, ...fields })
    }), env);
    return { status: response.status, body: await response.json() };
  }

  try {
    const status = await call('status', 'admin-status');
    assert.equal(status.status, 200);
    assert.equal(status.body.configured, true);
    assert.equal(status.body.cacheConfigured, true);
    assert.equal(status.body.cacheHealthy, true);
    assert.equal(status.body.usage.units, 0);
    assert.deepEqual(calls, { search: 0, image: 0, item: 0 });
    const translation = await call('translate', 'ordinary-customer', { texts: ['black', 'wall mounted cable organizer', 'اللون: red / 红色'] });
    assert.equal(translation.status, 200);
    assert.deepEqual(translation.body.translations.map(item => item.text), ['مترجم black', 'مترجم wall mounted cable organizer', 'مترجم اللون: red / أحمر']);
    assert.ok(translationCalls.some(call => call.sl === 'zh-CN' && call.source.includes('ZXQARABIC000ZXQ')), 'Chinese-English mixed source must be translated once with Arabic masked');
    assert.ok(translation.body.translations[2].text.includes('اللون:'), 'the original Arabic label must be restored exactly');
    failPrimaryTranslation = true;
    const fallbackTranslation = await call('translate', 'translation-fallback-user', { text: 'Fallback English product title' });
    assert.equal(fallbackTranslation.status, 200);
    assert.ok(translationCalls.some(call => call.host === 'translate.google.com'), 'the secondary Google domain must be attempted after the primary fails');
    failPrimaryTranslation = false;
    failGoogleTranslation = true;
    const backupTranslation = await call('translate', 'translation-backup-user', { text: 'Backup provider title' });
    assert.equal(backupTranslation.status, 200);
    assert.equal(backupTranslation.body.translations[0].failed, undefined, 'MyMemory must rescue an outage of both Google domains');
    failGoogleTranslation = false;
    failAllTranslation = true;
    const failedTranslation = await call('translate', 'translation-failure-code-user', { text: 'Provider failure test' });
    assert.equal(failedTranslation.status, 200);
    assert.equal(failedTranslation.body.translations[0].failed, true);
    assert.equal(failedTranslation.body.translations[0].failureCode, 'provider_http_429');
    failAllTranslation = false;
    assert.equal(translation.body.usage.units, 0, 'translation must never consume UAD units');
    assert.deepEqual(calls, { search: 0, image: 0, item: 0 }, 'translation must not call UAD');
    for (let batch = 0; batch < 4; batch++) {
      const permitted = await call('translate', 'translation-limit-user', { texts: Array.from({ length: 30 }, (_, index) => `phrase ${batch}-${index}`) });
      assert.equal(permitted.status, 200);
    }
    const cachedAfterLimit = await call('translate', 'translation-limit-user', { text: 'black' });
    assert.equal(cachedAfterLimit.status, 200, 'a shared cached translation must not be blocked by the fresh-translation quota');
    assert.equal(cachedAfterLimit.body.translations[0].cached, true);
    const limitedTranslation = await call('translate', 'translation-limit-user', { text: 'one extra phrase' });
    assert.equal(limitedTranslation.status, 429, 'translation requests have an independent per-user limit');
    assert.equal(limitedTranslation.body.error, 'translation_rate_limit');
    assert.deepEqual(calls, { search: 0, image: 0, item: 0 }, 'rate-limited translation must never call UAD');
    const deniedStatus = await call('status', 'ordinary-customer');
    assert.equal(deniedStatus.status, 403, 'an authenticated non-admin must be denied by the RTDB admins record');
    assert.equal(deniedStatus.body.error, 'admin_required');
    assert.ok(adminReads >= 2, 'both admin and non-admin permissions must be checked in RTDB');

    const first = await call('search', 'search-user', { keyword: 'desk lamp', channel: 1, page: 1, pageSize: 20 });
    assert.equal(first.status, 200);
    assert.equal(first.body.cached, false);
    assert.equal(first.body.usage.units, 3);
    assert.equal(first.body.records[0].goodsId, 'g-desk lamp');
    const repeat = await call('search', 'search-user', { keyword: 'desk lamp', channel: 1, page: 1, pageSize: 20 });
    assert.equal(repeat.status, 200);
    assert.equal(repeat.body.cached, true);
    assert.equal(repeat.body.usage.units, 0);
    assert.equal(calls.search, 1);

    for (let i = 2; i <= 6; i++) {
      const result = await call('search', 'search-user', { keyword: `query ${i}`, channel: 1, page: 1, pageSize: 20 });
      assert.equal(result.status, 200, `uncached request ${i} should still be within 20 units/minute`);
    }
    const limited = await call('search', 'search-user', { keyword: 'query 7', channel: 1, page: 1, pageSize: 20 });
    assert.equal(limited.status, 429);
    assert.equal(calls.search, 6, 'rate-limited request must not reach UAD');

    const image = await call('imageSearch', 'image-user', { imageId: 'verified-image-id', channel: 1, page: 1, pageSize: 20 });
    const imageRepeat = await call('imageSearch', 'image-user', { imageId: 'verified-image-id', channel: 1, page: 1, pageSize: 20 });
    assert.equal(image.status, 200);
    assert.equal(image.body.cached, false);
    assert.equal(image.body.usage.units, 5);
    assert.equal(imageRepeat.body.cached, true);
    assert.equal(imageRepeat.body.usage.units, 0);
    assert.equal(calls.image, 1);

    const monitor = await call('monitor', 'admin-status');
    assert.equal(monitor.status, 200);
    assert.equal(monitor.body.backend.status, 'ok');
    assert.equal(monitor.body.worker.status, 'ok');
    assert.ok(Array.isArray(monitor.body.monitor.events));
    assert.ok(monitor.body.monitor.lastSuccess, 'monitor should report a successful mocked UAD request');
    assert.ok([...kv.values.keys()].some(key => key.startsWith('uad:monitor:event:')));

    const item = await call('item', 'item-user', { url: 'https://detail.1688.com/offer/1109075459001.html', channel: 1 });
    const itemRepeat = await call('item', 'item-user', { url: 'https://detail.1688.com/offer/1109075459001.html', channel: 1 });
    assert.equal(item.status, 200);
    assert.equal(item.body.cached, false);
    assert.equal(item.body.usage.units, 1);
    assert.equal(item.body.product.sourceUrl, 'https://detail.1688.com/offer/1109075459001.html');
    assert.equal(itemRepeat.body.cached, true);
    assert.equal(itemRepeat.body.usage.units, 0);
    assert.equal(calls.item, 1);
    const directItem = await call('item', 'direct-item-user', { url: 'https://detail.1688.com/offer/1109075459004.html', channel: 1 });
    assert.equal(directItem.status, 200);
    assert.equal(lastItemUrl, 'https://detail.1688.com/offer/1109075459004.html', 'the canonical source URL must be POSTed directly to /item');
    assert.equal(directItem.body.product.id, '1109075459004');
    const qrItem = await call('item', 'qr-item-user', { url: 'https://qr.1688.com/s/dOGXwqFp', channel: 1 });
    assert.equal(qrItem.status, 200, JSON.stringify(qrItem.body));
    assert.equal(qrReads, 1, 'the official 1688 short-link host should be resolved exactly once');
    assert.equal(lastItemUrl, 'https://detail.1688.com/offer/1102001089888.html', 'verified short links must become canonical URLs before reaching UAD');
    assert.equal(qrItem.body.product.id, '1102001089888');
    const fullShare = await call('item', 'full-share-user', { url: '【极速退款、七天无理由退货...】复制￥FYXKthZ00l9af￥，打开【手机阿里】查看：https://qr.1688.com/s/ia7DjytP CZ0817', channel: 1 });
    assert.equal(fullShare.status, 200, JSON.stringify(fullShare.body));
    assert.equal(shareQrReads, 1, 'a complete Chinese share payload should resolve its embedded QR URL');
    assert.equal(lastItemUrl, 'https://detail.1688.com/offer/1109075459003.html');
    assert.equal(fullShare.body.product.id, '1109075459003');
    const taobaoShare = await call('item', 'taobao-share-user', { url: '【淘宝】7天无理由退货 https://e.tb.cn/h.QZFrS6Bo0xaKeAP?tk=M2mm6tRGJQN HU006 「男女防水男士棉拖鞋」 点击链接直接打开', channel: 1 });
    assert.equal(taobaoShare.status, 200, JSON.stringify(taobaoShare.body));
    assert.equal(taobaoShortReads, 1);
    assert.equal(lastItemUrl, 'https://item.taobao.com/item.htm?id=654321987012', 'only the verified canonical product URL should reach UAD');
    assert.equal(lastItemChannel, 2, 'Taobao must auto-select channel 2 even if the client supplied 1688');
    assert.equal(taobaoShare.body.product.id, '654321987012');
    const taobaoReaderFallback = await call('item', 'taobao-reader-fallback-user', { url: 'https://e.tb.cn/h.reader1', channel: 2 });
    assert.equal(taobaoReaderFallback.status, 200, JSON.stringify(taobaoReaderFallback.body));
    assert.equal(taobaoReaderFallbackFetches, 4, 'multiple fresh uncompressed fetches must recover after transient response-stream failures');
    assert.equal(lastItemUrl, 'https://item.taobao.com/item.htm?id=654321987013');
    assert.equal(taobaoReaderFallback.body.product.id, '654321987013');
    const beforeTaobaoAuth = calls.item;
    const taobaoAuth = await call('item', 'taobao-auth-user', { url: 'https://e.tb.cn/h.login01', channel: 2 });
    assert.equal(taobaoAuth.status, 403);
    assert.equal(taobaoAuth.body.error, 'product_requires_authentication');
    assert.equal(taobaoAuth.body.usage.units, 0);
    const taobaoUnsafe = await call('item', 'taobao-unsafe-user', { url: 'https://e.tb.cn/h.unsafe1', channel: 2 });
    assert.equal(taobaoUnsafe.status, 502);
    assert.equal(taobaoUnsafe.body.error, 'taobao_short_resolution_failed');
    assert.equal(taobaoUnsafe.body.usage.units, 0);
    assert.equal(calls.item, beforeTaobaoAuth, 'authentication and untrusted redirects must not consume UAD calls');
    const mobileFallback = await call('item', 'mobile-fallback-user', { url: 'https://qr.1688.com/s/mobile-only', channel: 1 });
    assert.equal(mobileFallback.status, 200, JSON.stringify(mobileFallback.body));
    assert.equal(mobileFallbackDesktop, 1);
    assert.equal(mobileFallbackMobile, 1, 'the alternate attempt must send mobile-compatible headers');
    assert.equal(lastItemUrl, 'https://detail.1688.com/offer/1109075459005.html');
    const beforeCodeOnly = calls.item;
    const codeOnly = await call('item', 'copy-code-only-user', { url: '复制￥FYXKthZ00l9af￥', channel: 1 });
    assert.equal(codeOnly.status, 400);
    assert.equal(codeOnly.body.error, 'share_code_requires_app_verification');
    assert.equal(codeOnly.body.usage.units, 0);
    assert.equal(calls.item, beforeCodeOnly, 'copy codes must never be forwarded to UAD as IDs or URLs');
    const malformedQr = await call('item', 'non-numeric-qr-user', { url: 'https://qr.1688.com/s/non-numeric', channel: 1 });
    assert.equal(malformedQr.status, 404);
    assert.equal(malformedQr.body.error, 'qr_product_not_found');
    assert.equal(malformedQr.body.usage.units, 0);
    const beforeOversized = calls.item;
    const oversizedQr = await call('item', 'oversized-qr-user', { url: 'https://qr.1688.com/s/oversized', channel: 1 });
    assert.equal(oversizedQr.status, 502);
    assert.equal(oversizedQr.body.error, 'qr_response_too_large');
    assert.equal(oversizedQr.body.usage.units, 0);
    assert.equal(calls.item, beforeOversized, 'oversized redirect pages must be rejected before UAD');
    const authQr = await call('item', 'auth-qr-user', { url: 'https://qr.1688.com/s/auth-required', channel: 1 });
    assert.equal(authQr.status, 403);
    assert.equal(authQr.body.error, 'product_requires_authentication');
    assert.equal(authQr.body.usage.units, 0);
    const unsafeQr = await call('item', 'unsafe-qr-user', { url: 'https://qr.1688.com/s/../../evil' });
    assert.equal(unsafeQr.status, 400, 'QR path traversal must be rejected');
    const malformedDirect = await call('item', 'malformed-direct-user', { url: 'https://detail.1688.com/offer/not-a-number.html', channel: 1 });
    assert.equal(malformedDirect.status, 400);
    assert.equal(malformedDirect.body.error, 'unsupported_share_format');
    assert.equal(qrReads, 1, 'invalid QR paths must not be fetched');
    const multiHopQr = await call('item', 'multi-hop-qr-user', { url: 'https://qr.1688.com/s/multi' });
    assert.equal(multiHopQr.status, 200, 'trusted QR redirects may follow several hops');
    assert.equal(lastItemUrl, 'https://detail.1688.com/offer/998877665544.html');
    const beforeUnsafeRedirect = calls.item;
    const unsafeHopQr = await call('item', 'unsafe-hop-qr-user', { url: 'https://qr.1688.com/s/unsafe-hop' });
    assert.equal(unsafeHopQr.status, 502, 'redirects to untrusted hosts must not be followed');
    assert.equal(unsafeHopQr.body.error, 'qr_resolution_failed');
    assert.equal(unsafeHopQr.body.usage.units, 0);
    assert.equal(calls.item, beforeUnsafeRedirect, 'short-link resolution failures must never call UAD');
    assert.equal(lastItemUrl, 'https://detail.1688.com/offer/998877665544.html', 'the unsafe target must never be sent to UAD');
    assert.equal(directItem.body.requestId, 'item-2');
    for (const [shortCode, offerId] of [['html-escaped','1109075459010'],['json-escaped','1109075459011'],['encoded-target','1109075459012'],['trusted-landing','1109075459013']]) {
      const resolved = await call('item', `qr-${shortCode}-user`, { url: `https://qr.1688.com/s/${shortCode}` });
      assert.equal(resolved.status, 200, `${shortCode} target should resolve: ${JSON.stringify(resolved.body)}`);
      assert.equal(resolved.body.product.id, offerId);
      assert.equal(lastItemUrl, `https://detail.1688.com/offer/${offerId}.html`);
    }
    const callsBeforeUnrelated = calls.item;
    const unrelatedDigits = await call('item', 'unrelated-page-digits-user', { url: 'https://qr.1688.com/s/unrelated-digits' });
    assert.equal(unrelatedDigits.status, 404);
    assert.equal(unrelatedDigits.body.error, 'qr_product_not_found');
    assert.equal(calls.item, callsBeforeUnrelated, 'unrelated numbers in a landing page must never be used as product IDs');
    const callsBeforeCaptcha = calls.item;
    const captcha = await call('item', 'captcha-qr-user', { url: 'https://qr.1688.com/s/captcha' });
    assert.equal(captcha.status, 502);
    assert.equal(captcha.body.error, 'qr_access_blocked');
    assert.equal(calls.item, callsBeforeCaptcha, 'blocked share pages must not reach UAD');
    const rangedItem = await call('item', 'item-range-user', { url: 'https://detail.1688.com/offer/1900000000001.html', channel: 1 });
    assert.equal(rangedItem.body.product.priceCNY, null, 'a lowest SKU must not be guessed as the product price');
    assert.equal(rangedItem.body.product.priceMinCNY, 10);
    assert.equal(rangedItem.body.product.priceMaxCNY, 20);
    assert.equal(rangedItem.body.product.priceVariesBySku, true);
    assert.equal(rangedItem.body.product.sourcePriceCNY, null);
    const zeroDiscountItem = await call('item', 'zero-discount-user', { url: 'https://detail.1688.com/offer/1900000000002.html', channel: 1 });
    assert.equal(zeroDiscountItem.status, 200);
    assert.equal(zeroDiscountItem.body.product.priceCNY, 12, 'use the positive SKU price when discountPrice is zero');
    assert.equal(zeroDiscountItem.body.product.priceMinCNY, 12);
    assert.equal(zeroDiscountItem.body.product.priceMaxCNY, 12);
    mismatchNextItem = true;
    const mismatchedItem = await call('item', 'mismatched-item-user', { url: 'https://detail.1688.com/offer/1109075459006.html', channel: 1 });
    assert.equal(mismatchedItem.status, 409);
    assert.equal(mismatchedItem.body.error, 'item_identity_mismatch');
    assert.equal(mismatchedItem.body.usage.units, 1, 'a provider mismatch is rejected but accurately records the provider call');
    missingIdentityNextItem = true;
    const unverifiedItem = await call('item', 'unverified-item-user', { url: 'https://detail.1688.com/offer/1109075459008.html', channel: 1 });
    assert.equal(unverifiedItem.status, 409);
    assert.equal(unverifiedItem.body.error, 'item_identity_unverified');
    assert.equal(unverifiedItem.body.usage.units, 1);
    const taobaoItem = await call('item', 'taobao-link-user', { url: 'https://item.taobao.com/item.htm?id=tao-1', channel: 1 });
    assert.equal(taobaoItem.status, 200);
    assert.equal(lastItemChannel, 2, 'the source hostname must select Taobao channel even when the client sent channel 1');
    assert.equal(taobaoItem.body.product.store, 'taobao');

    const opaqueTaobaoItem = await call('item', 'opaque-taobao-user', { goodsId: 'opaque-taobao-goods-77', channel: 2 });
    assert.equal(opaqueTaobaoItem.status, 200);
    assert.equal(lastItemUrl, '', 'opaque Taobao item lookup must use goodsId, not require a public URL');
    assert.equal(lastItemGoodsId, 'opaque-taobao-goods-77');
    assert.equal(lastItemChannel, 2);
    assert.equal(opaqueTaobaoItem.body.product.sourceUrl, 'https://item.taobao.com/item.htm?id=opaque-taobao-goods-77');
    assert.equal(opaqueTaobaoItem.body.product.shopName, 'Taobao Shoe Shop');
    assert.equal(opaqueTaobaoItem.body.product.minOrderQuantity, 2);
    assert.deepEqual(opaqueTaobaoItem.body.product.colors, ['Red']);
    assert.deepEqual(opaqueTaobaoItem.body.product.sizes, ['L']);
    assert.equal(opaqueTaobaoItem.body.product.skuList[0].skuId, 'sku-red-l');
    assert.deepEqual(opaqueTaobaoItem.body.product.variantAxes[0].variantSpecs, { Color: 'Red', Size: 'L' });

    const beforeDeniedSync = calls.item;
    const deniedSync = await call('syncItem', 'sync-customer', { url: 'https://weidian.com/item.html?itemID=weidian-1', channel: 3 });
    assert.equal(deniedSync.status, 403, 'non-admin sync must be rejected before the upstream request');
    assert.equal(calls.item, beforeDeniedSync);
    const weidian = await call('syncItem', 'sync-admin', { url: 'https://weidian.com/item.html?itemID=weidian-1', channel: 3 });
    assert.equal(weidian.status, 200);
    assert.equal(weidian.body.product.name, 'Weidian partial detail');
    assert.equal(weidian.body.product.priceCNY, 11.5);
    assert.equal(weidian.body.product.stock, undefined, 'missing stock must remain unknown, not become zero');
    assert.equal(weidian.body.product.image, undefined, 'missing image must not be invented');
    assert.equal(weidian.body.usage.units, 1);
    assert.equal(calls.item, beforeDeniedSync + 1);
    const weidianSearch = await call('search', 'search-user', { keyword: 'some product', channel: 3, page: 1, pageSize: 20 });
    const weidianImageSearch = await call('imageSearch', 'image-user', { imageId: 'some-image', channel: 3, page: 1, pageSize: 20 });
    assert.equal(weidianSearch.status, 400, 'channel 3 must not be accepted by keyword search');
    assert.equal(weidianImageSearch.status, 200, 'image search is always routed through documented Taobao channel 2');
    assert.equal(weidianImageSearch.body.records[0].channel, 2);

    const keys = [...kv.values.keys()];
    assert.ok(keys.some(key => key.startsWith('uad:search:')));
    assert.ok(keys.some(key => key.startsWith('uad:image:')));
    assert.ok(keys.some(key => key.startsWith('uad:item:')));
    const callsBeforePrefill = calls.search;
    const preview = await call('prefill', 'prefill-admin', { keywords: ['desk organizer'], channels: [2], pages: [1], pageSize: 10 });
    assert.equal(preview.status, 200);
    assert.equal(preview.body.confirmed, false);
    assert.equal(preview.body.estimateUnits, 3);
    assert.equal(calls.search, callsBeforePrefill, 'prefill estimate must not call UAD');
    const filled = await call('prefill', 'prefill-admin', { keywords: ['desk organizer'], channels: [2], pages: [1], pageSize: 10, confirm: true, expectedUnits: 3 });
    assert.equal(filled.status, 200);
    assert.equal(filled.body.filled, 1);
    assert.equal(filled.body.usage.units, 3);
    assert.equal(calls.search, callsBeforePrefill + 1);
    const cachedPreview = await call('prefill', 'prefill-admin', { keywords: ['desk organizer'], channels: [2], pages: [1], pageSize: 10 });
    assert.equal(cachedPreview.body.estimateUnits, 0);
    assert.equal(kv.values.get(`uad:daily:${new Date().toISOString().slice(0, 10)}`), '50');
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('malformed JSON is classified as client error and is not reported as UAD failure', async () => {
  const signer = await sharedSigner();
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async input => {
    const url = String(input);
    if (url === 'https://www.googleapis.com/service_accounts/v1/jwk/securetoken@system.gserviceaccount.com') return new Response(JSON.stringify({ keys: [signer.jwk] }), { status: 200 });
    throw new Error(`Unexpected fetch: ${url}`);
  };
  try {
    const token = await signer.token('bad-json-user');
    const response = await worker.fetch(new Request('https://sanad-uad-proxy.test/', { method: 'POST', headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' }, body: '{not-json' }), { UAD_API_KEY: 'runtime-test-secret' });
    const body = await response.json();
    assert.equal(response.status, 400);
    assert.equal(body.error, 'invalid_json');
    assert.equal(body.message, 'صيغة JSON للطلب غير صالحة.');
  } finally { globalThis.fetch = originalFetch; }
});

test('requests proceed above the former 300-unit daily cap and transient UAD 502 responses are not cached', async () => {
  const signer = await sharedSigner();
  const kv = new MemoryKV();
  const env = { UAD_API_KEY: 'runtime-test-secret', UAD_CACHE: kv, UAD_DAILY_LIMIT: '300' };
  const dailyKey = `uad:daily:${new Date().toISOString().slice(0, 10)}`;
  await kv.put(dailyKey, '300');
  const originalFetch = globalThis.fetch;
  let upstreamCalls = 0;
  globalThis.fetch = async input => {
    const url = String(input);
    if (url === 'https://www.googleapis.com/service_accounts/v1/jwk/securetoken@system.gserviceaccount.com') return new Response(JSON.stringify({ keys: [signer.jwk] }), { status: 200 });
    if (url.startsWith('https://services.uadstars.com/api/v2/search')) {
      upstreamCalls++;
      if (upstreamCalls === 1) return new Response(JSON.stringify({ ok: false, requestId: 'uad-502-test-req', message: 'temporary upstream failure' }), { status: 502 });
      return new Response(JSON.stringify({ ok: true, requestId: 'uad-recovered', usage: { units: 3 }, page: { current: 1, pages: 1, total: 1 }, data: { records: [{ goodsId: 'recovered-1', title: 'Real recovered item', price: '12', image: 'https://img.example/recovered.jpg' }] } }), { status: 200 });
    }
    throw new Error(`Unexpected fetch: ${url}`);
  };
  async function search() {
    const token = await signer.token('transient-uad-user');
    const response = await worker.fetch(new Request('https://sanad-uad-proxy.test/', { method: 'POST', headers: { origin: 'https://sindlibia.github.io', authorization: `Bearer ${token}`, 'content-type': 'application/json' }, body: JSON.stringify({ action: 'search', keyword: 'recovery lamp', channel: 1 }) }), env);
    return { status: response.status, body: await response.json() };
  }
  try {
    const failed = await search();
    assert.equal(failed.status, 502);
    assert.equal(failed.body.requestId, 'uad-502-test-req');
    assert.equal([...kv.values.keys()].some(key => key.startsWith('uad:search:')), false, 'failed provider responses must not be cached');
    const recovered = await search();
    assert.equal(recovered.status, 200, 'retry must reach UAD instead of returning the previous cached 502');
    assert.equal(recovered.body.cached, false);
    assert.equal(recovered.body.records[0].goodsId, 'recovered-1');
    assert.equal(Number(await kv.get(dailyKey)), 306, 'usage continues to be tracked above 300 without blocking calls');
    assert.equal(upstreamCalls, 2);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

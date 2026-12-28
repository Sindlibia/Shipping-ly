import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const worker = await readFile(new URL('../cloudflare/worker.js', import.meta.url), 'utf8');
const workerRuntime = (await import(`data:text/javascript;base64,${Buffer.from(worker).toString('base64')}`)).default;

test('admin test/status/monitor actions inspect Worker and KV without calling UAD', () => {
  const actions = worker.slice(worker.indexOf("if (action === 'status' || action === 'test' || action === 'monitor')"), worker.indexOf("if (action === 'prefill')"));
  assert.match(actions, /Boolean\(env\.UAD_API_KEY\)/);
  assert.doesNotMatch(actions, /callUad\(/);
  assert.match(actions, /logRequest\(env, action, true, 0/);
  assert.match(actions, /readMonitorData\(kv\)/);
});

test('CORS accepts SANAD custom domains and the legacy Pages origin while rejecting other origins', async () => {
  for (const origin of ['https://sindlibia.shop', 'https://www.sindlibia.shop', 'https://sindlibia.github.io']) {
    const response = await workerRuntime.fetch(new Request('https://worker.test/', { method: 'OPTIONS', headers: { origin } }), {});
    assert.equal(response.status, 204);
    assert.equal(response.headers.get('access-control-allow-origin'), origin);
    assert.match(response.headers.get('access-control-allow-methods'), /POST/);
  }
  const blocked = await workerRuntime.fetch(new Request('https://worker.test/', { method: 'OPTIONS', headers: { origin: 'https://evil.example' } }), {});
  assert.equal(blocked.status, 403);
});

test('search validation caps pages and emits application-normalized records', () => {
  assert.match(worker, /n > 60/);
  assert.match(worker, /n > 100/);
  assert.match(worker, /keyword\.length < 2/);
  assert.match(worker, /priceCNY:r\.priceCNY,discountPriceCNY:r\.discountPriceCNY/);
  assert.match(worker, /image:r\.image,images:r\.images/);
  assert.match(worker, /priceMinCNY:r\.priceMinCNY,priceMaxCNY:r\.priceMaxCNY/);
  assert.match(worker, /current: Math\.max[\s\S]*?pages: Math\.max/);
});

test('search record normalization collects alternate image URLs and rejects zero as a sellable price', () => {
  const normalizer = worker.slice(worker.indexOf('function normaliseSearchRecord'), worker.indexOf('function normalisePage'));
  assert.match(normalizer, /record\.image, record\.mainImage, record\.imageUrl, record\.picUrl, record\.imgUrl/);
  assert.match(normalizer, /Number\(value\) > 0 \? Number\(value\) : null/);
  assert.match(normalizer, /priceMinCNY: positivePrice\(record\.priceMinCNY\)/);
  assert.match(normalizer, /images,\s*url: sourceUrl/);
});

test('Tmall is details-only: item requests allow channel 2 while keyword/image search reject Tmall as a channel alias', () => {
  assert.match(worker, /if \(channel === 'tmall'\) return 2/);
  assert.match(worker, /function channelNumber\(value\)[\s\S]*?channel === 'taobao'[\s\S]*?throw Object\.assign/);
  assert.match(worker, /\['syncItem', 'item'\]\.includes\(action\) \? itemChannelNumber\(input\.channel\) : channelNumber\(input\.channel\)/);
  assert.match(worker, /sourceHost\.endsWith\('\.tmall\.com'\) \? 'tmall'/);
});

test('UAD calls time out and reject malformed success payloads without defaulting unknown inventory to zero', () => {
  assert.match(worker, /AbortSignal\.timeout\(UAD_TIMEOUT_MS\)/);
  assert.match(worker, /payload\?\.ok !== true/);
  assert.match(worker, /if \(!Array\.isArray\(records\)\)/);
  assert.match(worker, /function normaliseStock\(value\)[\s\S]*?return null/);
  assert.match(worker, /stock: normaliseStock\(record\.inventory \?\? record\.stock\)/);
});

test('cache is optional, uses hashed search and item keys, never persists UAD errors, and has no daily quota', () => {
  assert.match(worker, /env\.UAD_CACHE \|\| env\.CACHE \|\| null/);
  assert.match(worker, /uad:search:\$\{await hashKey/);
  assert.match(worker, /uad:item:\$\{await hashKey/);
  assert.doesNotMatch(worker, /CACHE_ERROR_TTL/);
  assert.match(worker, /hit\?\.payload\?\.__error/);
  assert.match(worker, /await kv\.delete\(key\)/);
  assert.doesNotMatch(worker, /UAD_DAILY_LIMIT|DEFAULT_DAILY_UNIT_LIMIT|daily_limit/);
  assert.match(worker, /enforceUserRateLimit\(uid, units\)/);
  assert.doesNotMatch(worker, /inFlight/);
});

test('admin privilege is read from the Firebase RTDB admins record using the verified ID token', () => {
  assert.match(worker, /admins\/\$\{encodeURIComponent\(claims\.sub\)\}\.json/);
  assert.match(worker, /searchParams\.set\('auth', authorization\.slice\(7\)\)/);
  assert.match(worker, /admin === null[\s\S]*?admin_check_unavailable/);
  assert.match(worker, /if \(!admin\)[\s\S]*?admin_required/);
});

test('image search uses a hashed shared cache and reports zero units on cache hits', () => {
  assert.match(worker, /uad:image:\$\{await hashKey/);
  assert.match(worker, /imageFingerprint = await hashKey/);
  assert.match(worker, /cachedUad\(env, key, CACHE_SEARCH_TTL, 5/);
  assert.match(worker, /units: cached\.cached \? 0 : 5/);
  assert.match(worker, /base64ImageBytes\(image\) > 6 \* 1024 \* 1024/);
});

test('normalized product details include sourceUrl required by the admin import flow', () => {
  assert.match(worker, /url: product\.url, sourceUrl: product\.sourceUrl/);
  assert.match(worker, /priceMinCNY: product\.priceMinCNY, priceMaxCNY: product\.priceMaxCNY/);
  assert.match(worker, /priceVariesBySku/);
  assert.match(worker, /uniqueSkuPrices\.length > 1/);
});

test('item and syncItem match UAD parameter rules: URL alone or goodsId with channel', () => {
  const item = worker.slice(worker.indexOf("if (action === 'item')"), worker.indexOf("return responseJson({ error: 'unknown_action'"));
  const syncItem = worker.slice(worker.indexOf("if (action === 'syncItem')"), worker.indexOf("if (action === 'search')"));
  assert.match(item, /const params = url \? \{ url \} : \{ goodsId, channel \}/);
  assert.match(syncItem, /const params = url \? \{ url \} : \{ goodsId, channel \}/);
  assert.match(item, /callUad\('\/item', params, env\)/);
  assert.match(item, /requestId: result\.requestId \|\| null/);
  assert.match(worker, /requestId: error\.requestId \|\| null/);
});

test('cache hits bypass rate limiting and concurrent misses do not share Worker request promises', async () => {
  const start = worker.indexOf('async function cachedUad');
  const end = worker.indexOf('function normaliseItemForApp', start);
  const cached = worker.slice(start, end);
  assert.ok(cached.indexOf('if (hit)') < cached.indexOf('enforceUserRateLimit(uid, units)'));
  assert.doesNotMatch(cached, /inFlight/);
  const records = new Map();
  const kv = {
    async get(key, type) { const value = records.get(key); return type === 'json' && value ? JSON.parse(value) : value ?? null; },
    async put(key, value) { records.set(key, String(value)); },
    async delete(key) { records.delete(key); }
  };
  const cachedUad = new Function('cacheBinding', 'enforceUserRateLimit', 'cleanText', `${cached}; return cachedUad;`)(() => kv, () => {}, value => String(value));
  let loaderCalls = 0;
  const loader = async () => { loaderCalls++; await new Promise(resolve => setTimeout(resolve, 5)); return { ok: true, data: { goodsId: '123' } }; };
  const results = await Promise.all([
    cachedUad({ UAD_CACHE: kv }, 'same-key', 60, 1, 'user-a', loader),
    cachedUad({ UAD_CACHE: kv }, 'same-key', 60, 1, 'user-b', loader)
  ]);
  assert.equal(loaderCalls, 2, 'independent requests must not await a Promise owned by another Worker request');
  assert.deepEqual(results.map(result => result.cached), [false, false]);
  assert.ok(results.every(result => result.payload.data.goodsId === '123'));
});

test('admin status/test/monitor probe KV without calling UAD and return zero usage', () => {
  const actions = worker.slice(worker.indexOf("if (action === 'status' || action === 'test' || action === 'monitor')"), worker.indexOf("if (action === 'prefill')"));
  assert.match(actions, /cacheConfigured: Boolean\(kv\)/);
  assert.match(actions, /cacheHealthy/);
  assert.doesNotMatch(actions, /callUad\(/);
  assert.match(actions, /usage: \{ units: 0/);
});

test('admin prefill estimates cost without UAD and requires confirmation against the latest cache state', () => {
  assert.match(worker, /\['status', 'test', 'monitor', 'prefill', 'syncItem'\]\.includes\(action\)/);
  const prefill = worker.slice(worker.indexOf("if (action === 'prefill')"), worker.indexOf("const channel = \['syncItem', 'item'\]\.includes(action)"));
  assert.match(prefill, /estimateUnits = uncachedPages \* 3/);
  assert.match(prefill, /if \(input\.confirm !== true\)/);
  assert.match(prefill, /Number\(input\.expectedUnits\) !== estimateUnits/);
  assert.match(prefill, /callUad\('\/search'/);
  assert.match(prefill, /tasks\.length > 6/);
});

test('logs include action, cache state, units, and daily usage', () => {
  assert.match(worker, /JSON\.stringify\(event\)/);
  assert.match(worker, /action,[\s\S]*?status: Number\(details\.status\)/);
  assert.match(worker, /cached: Boolean\(cached\)/);
  assert.match(worker, /units: Math\.max\(0, Number\(units\) \|\| 0\)/);
  assert.match(worker, /dailyUsed: dailyUsed \?\? null/);
  assert.match(worker, /logRequest\(env, action, cached\.cached/);
  assert.doesNotMatch(worker, /uad:monitor:last-(?:success|error)/);
});

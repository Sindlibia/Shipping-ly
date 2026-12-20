import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const worker = await readFile(new URL('../cloudflare/worker.js', import.meta.url), 'utf8');

test('admin test/status actions only inspect configured secret and never call UAD', () => {
  const actions = worker.slice(worker.indexOf("if (action === 'status' || action === 'test')"), worker.indexOf("if (action === 'prefill')"));
  assert.match(actions, /Boolean\(env\.UAD_API_KEY\)/);
  assert.doesNotMatch(actions, /callUad\(/);
  assert.match(actions, /logRequest\(action, true, 0/);
});

test('search validation caps pages and emits application-normalized records', () => {
  assert.match(worker, /n > 60/);
  assert.match(worker, /n > 100/);
  assert.match(worker, /keyword\.length < 2/);
  assert.match(worker, /priceCNY:r\.priceCNY,discountPriceCNY:r\.discountPriceCNY/);
  assert.match(worker, /current: Math\.max[\s\S]*?pages: Math\.max/);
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

test('cache is optional, uses hashed search and item keys, with short failure TTL and daily budget', () => {
  assert.match(worker, /env\.UAD_CACHE \|\| env\.CACHE \|\| null/);
  assert.match(worker, /uad:search:\$\{await hashKey/);
  assert.match(worker, /uad:item:\$\{await hashKey/);
  assert.match(worker, /CACHE_ERROR_TTL = 5 \* 60/);
  assert.match(worker, /UAD_DAILY_LIMIT/);
  assert.match(worker, /inFlight\.has\(key\)/);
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
});

test('cache hits and single-flight joins return before per-user rate limiting', () => {
  const cached = worker.slice(worker.indexOf('async function cachedUad'), worker.indexOf('function normaliseItemForApp'));
  assert.ok(cached.indexOf('if (hit)') < cached.indexOf('enforceUserRateLimit(uid, units)'));
  assert.ok(cached.indexOf('if (inFlight.has(key))') < cached.indexOf('enforceUserRateLimit(uid, units)'));
});

test('admin status/test probe KV without calling UAD and return zero usage', () => {
  const actions = worker.slice(worker.indexOf("if (action === 'status' || action === 'test')"), worker.indexOf("if (action === 'prefill')"));
  assert.match(actions, /cacheConfigured: Boolean\(kv\)/);
  assert.match(actions, /cacheHealthy/);
  assert.doesNotMatch(actions, /callUad\(/);
  assert.match(actions, /usage: \{ units: 0/);
});

test('admin prefill estimates cost without UAD and requires confirmation against the latest cache state', () => {
  assert.match(worker, /\['status', 'test', 'prefill', 'syncItem'\]\.includes\(action\)/);
  const prefill = worker.slice(worker.indexOf("if (action === 'prefill')"), worker.indexOf("const channel = \['syncItem', 'item'\]\.includes(action)"));
  assert.match(prefill, /estimateUnits = uncachedPages \* 3/);
  assert.match(prefill, /if \(input\.confirm !== true\)/);
  assert.match(prefill, /Number\(input\.expectedUnits\) !== estimateUnits/);
  assert.match(prefill, /callUad\('\/search'/);
  assert.match(prefill, /tasks\.length > 6/);
});

test('logs include action, cache state, units, and daily usage', () => {
  assert.match(worker, /JSON\.stringify\(\{ action, cached: Boolean\(cached\), units, dailyUsed \}\)/);
  assert.match(worker, /logRequest\(action, cached\.cached/);
});

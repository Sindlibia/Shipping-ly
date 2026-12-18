import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const worker = await readFile(new URL('../cloudflare/worker.js', import.meta.url), 'utf8');

test('admin test/status actions only inspect configured secret and never call UAD', () => {
  const actions = worker.slice(worker.indexOf("if (action === 'status' || action === 'test')"), worker.indexOf('const channel = channelNumber(input.channel);', worker.indexOf("if (action === 'status' || action === 'test')")));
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

test('logs include action, cache state, units, and daily usage', () => {
  assert.match(worker, /JSON\.stringify\(\{ action, cached: Boolean\(cached\), units, dailyUsed \}\)/);
  assert.match(worker, /logRequest\(action, cached\.cached/);
});

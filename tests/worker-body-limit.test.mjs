import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const worker = await readFile(new URL('../cloudflare/worker.js', import.meta.url), 'utf8');
const start = worker.indexOf('async function readJsonBodyLimited');
const end = worker.indexOf('\nfunction responseJson', start);
assert.notEqual(start, -1, 'bounded JSON reader must exist');
assert.notEqual(end, -1, 'bounded JSON reader must end before response helper');
const boundedReaderSource = worker.slice(start, end);
const readJsonBodyLimited = new Function(`${boundedReaderSource}; return readJsonBodyLimited;`)();

test('bounded Worker reader parses valid JSON under the byte cap', async () => {
  const request = new Request('https://worker.test/', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ action: 'item', url: 'https://detail.1688.com/offer/123456.html' })
  });
  assert.deepEqual(await readJsonBodyLimited(request, 1024), {
    action: 'item',
    url: 'https://detail.1688.com/offer/123456.html'
  });
});

test('bounded Worker reader rejects actual streamed bodies over the cap before JSON parsing', async () => {
  const request = new Request('https://worker.test/', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ data: 'x'.repeat(2048) })
  });
  await assert.rejects(readJsonBodyLimited(request, 1024), error => error.status === 413 && error.code === 'request_body_too_large' && error.uadNotCalled === true);
});

test('bounded Worker reader rejects an oversized declared content length before consuming the body', async () => {
  const request = new Request('https://worker.test/', {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'content-length': '2048' },
    body: '{}'
  });
  await assert.rejects(readJsonBodyLimited(request, 1024), error => error.status === 413 && error.uadNotCalled === true);
  assert.match(worker, /MAX_REQUEST_BODY_BYTES = 10 \* 1024 \* 1024/);
  assert.match(worker, /await readJsonBodyLimited\(request\)/);
  assert.doesNotMatch(worker, /await request\.json\(\)/);
});

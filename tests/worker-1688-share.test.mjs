import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

const source = fs.readFileSync('cloudflare/worker.js', 'utf8');
const take = name => { const start = source.indexOf(`function ${name}(`); return source.slice(start, source.indexOf('\n}\n', start) + 3); };
const find = new Function('trusted1688Host', 'canonical1688Url', 'extract1688UrlFromText', `${take('decode1688ShareResponse')}${take('canonical1688TargetInShareResponse')};return canonical1688TargetInShareResponse;`)(
  host => host === '1688.com' || host.endsWith('.1688.com'),
  value => { const id = String(value).match(/1688\.com\/offer\/(\d{6,30})/)?.[1] || String(value).match(/[?&]offerId=(\d{6,30})/)?.[1]; return id ? `https://detail.1688.com/offer/${id}.html` : ''; },
  value => String(value).match(/https:\/\/[^\s"'<>]*1688\.com[^\s"'<>]*/)?.[0] || ''
);
const expected = 'https://detail.1688.com/offer/745678901234.html';

test('finds the offer in the escaped forms a 1688 share page can use', () => {
  for (const page of [
    'var url="https:\\u002F\\u002Fdetail.1688.com\\u002Foffer\\u002F745678901234.html"',
    'location="https:\\x2F\\x2Fdetail.1688.com\\x2Foffer\\x2F745678901234.html"',
    'href="https&#58;&#47;&#47;detail.1688.com/offer/745678901234.html"',
    '<a href="wireless1688://open?targetUrl=https%3A%2F%2Fm.1688.com%2Foffer%2F745678901234.html">'
  ]) assert.equal(find(page, 'https://qr.1688.com/s/abc'), expected, page);
});

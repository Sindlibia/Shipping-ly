import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const html = readFileSync(new URL('../index.html', import.meta.url), 'utf8');

function extractFunction(name) {
  const start = html.indexOf(`function ${name}(`);
  assert.notEqual(start, -1, `function ${name} exists`);
  const open = html.indexOf('{', start);
  let depth = 0;
  let quote = '';
  let escaped = false;
  for (let i = open; i < html.length; i += 1) {
    const char = html[i];
    if (quote) {
      if (escaped) escaped = false;
      else if (char === '\\') escaped = true;
      else if (char === quote) quote = '';
      continue;
    }
    if (char === '"' || char === "'" || char === '`') {
      quote = char;
      continue;
    }
    if (char === '{') depth += 1;
    if (char === '}') {
      depth -= 1;
      if (depth === 0) return html.slice(start, i + 1);
    }
  }
  assert.fail(`function ${name} has balanced braces`);
}

const imageFunctions = [
  'safeProductImageUrl',
  'productImageCandidates',
  'getAdminOrderImageSource',
  'attachProductImageFallback',
].map(extractFunction).join('\n');
const imageApi = new Function('location', `${imageFunctions}\nreturn { productImageCandidates, getAdminOrderImageSource, attachProductImageFallback };`)({
  href: 'https://sindlibia.shop/',
});

function fakeImage(src = '', { complete = false, naturalWidth = 0 } = {}) {
  let current = src;
  const classes = [];
  return {
    complete,
    naturalWidth,
    referrerPolicy: '',
    decoding: '',
    classList: { add: (name) => classes.push(name) },
    classes,
    get currentSrc() {
      return current ? new URL(current, 'https://sindlibia.shop/').href : '';
    },
    get src() {
      return current ? new URL(current, 'https://sindlibia.shop/').href : '';
    },
    set src(value) {
      current = value;
    },
    getAttribute(name) {
      return name === 'src' && current ? current : null;
    },
  };
}

test('product image candidates include alternate provider field names and normalize HTTP URLs', () => {
  const candidates = imageApi.productImageCandidates({
    image_url: 'http://cdn.example/image-url.jpg',
    mainImage: { src: 'https://cdn.example/main.jpg' },
    picUrl: 'https://cdn.example/pic.jpg',
    skuVariant: { skuImage: 'https://cdn.example/sku.jpg' },
  });

  assert.deepEqual(candidates, [
    'https://cdn.example/sku.jpg',
    'https://cdn.example/image-url.jpg',
    'https://cdn.example/main.jpg',
    'https://cdn.example/pic.jpg',
  ]);
});

test('an empty order image does not override the matching catalog image', () => {
  const source = imageApi.getAdminOrderImageSource(
    [{ id: 'order-item-key', goodsId: 'offer-42', image: '', images: [] }],
    [{ id: 'catalog-key', goodsId: 'offer-42', image: 'https://cdn.example/catalog.jpg', images: [] }],
  );

  assert.equal(source.image, 'https://cdn.example/catalog.jpg');
  assert.ok(source.images.includes('https://cdn.example/catalog.jpg'));
});

test('a later order item can supply an image when the first item has none', () => {
  const source = imageApi.getAdminOrderImageSource(
    [{ id: 'without-image', image: '' }, { id: 'with-image', picUrl: 'https://cdn.example/second.jpg' }],
    [],
  );

  assert.equal(source.image, 'https://cdn.example/second.jpg');
});

test('a previously failed first image immediately advances to the next valid candidate', () => {
  const image = fakeImage('https://cdn.example/broken.jpg', { complete: true, naturalWidth: 0 });

  imageApi.attachProductImageFallback(image, {
    image: 'https://cdn.example/broken.jpg',
    image_url: 'https://cdn.example/good.jpg',
  });

  assert.equal(image.referrerPolicy, 'no-referrer');
  assert.equal(image.decoding, 'async');
  assert.equal(image.src, 'https://cdn.example/good.jpg');
});

test('admin order and catalog cards attach the shared fallback after rendering', () => {
  assert.match(html, /getAdminOrderImageSource\(o\.items,state\.products\)/);
  assert.match(html, /<img class="admin-order-product-img"/);
  assert.match(html, /attachProductImageFallback\(el\.querySelector\('\.admin-order-product-img'\),adminOrderImageSource\)/);
  assert.match(html, /<img class="admin-product-image"/);
  assert.match(html, /attachProductImageFallback\(el\.querySelector\('\.admin-product-image'\),product\)/);
  assert.match(html, /uadStarsSearchRows\.forEach\(\(row,index\)=>attachProductImageFallback/);
  assert.match(html, /uadStarsSavedRows\.forEach\(\(row,index\)=>attachProductImageFallback/);
});

import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { runInNewContext } from 'node:vm';

const html = await readFile(new URL('../index.html', import.meta.url), 'utf8');
const commerceCore = await readFile(new URL('../product-commerce-core.mjs', import.meta.url), 'utf8');
const rules = JSON.parse(await readFile(new URL('../database.rules.json', import.meta.url), 'utf8')).rules;

test('all authenticated storefront orders use the protected Realtime Database order path', () => {
  assert.doesNotMatch(html, /create1688OrderCallable/);
  assert.match(html, /const newRef=push\(ref\(db,'orders'\)\);await set\(newRef,orderData\)/);
  assert.match(html, /orderId: 'SN-' \+ Date\.now\(\)\.toString\(36\)\.toUpperCase\(\)/);
  assert.match(html, /status: 'pending_admin'/);
});

test('checkout revalidates positive confirmed source prices, integer quantities and available stock before saving', () => {
  const start=html.indexOf('window.confirmOrder = async function(){');
  const end=html.indexOf('// ============ ORDERS ============',start);
  const checkout=html.slice(start,end);
  assert.match(checkout,/validateOrderItems\(cart\)/);
  assert.ok(checkout.indexOf('validateOrderItems(cart)') < checkout.indexOf('const orderData ='), 'invalid cart must be rejected before order payload construction');
  assert.match(html,/import \{[^}]*validateOrderItems[^}]*\} from "\.\/product-commerce-core\.mjs"/);
  assert.match(commerceCore,/export function validateOrderItems\(items\)/);
  assert.match(commerceCore,/reason: 'source_price'/);
  assert.match(commerceCore,/reason: 'stock'/);
});

test('order rules continue restricting new orders to their authenticated owner', () => {
  const orderRules = rules.orders;
  assert.match(orderRules['$orderId']['.write'], /auth\.uid/);
  assert.match(orderRules['$orderId']['.write'], /pending_admin/);
  assert.match(orderRules['$orderId']['.validate'], /newData\.child\('uid'\)\.val\(\) === auth\.uid/);
  assert.match(orderRules['$orderId']['.validate'], /exchangeRates/);
  assert.equal(orderRules['.write'], undefined, 'do not grant blanket writes at /orders');
});

test('admin can reject prohibited goods with a visible reason without deleting the order', () => {
  assert.match(html, /rejectOrderForProhibited/);
  assert.match(html, /status:'rejected_prohibited'/);
  assert.match(html, /rejectionNote/);
  assert.match(html, /سبب الرفض — مواد محظورة/);
  assert.match(html, /rejected_prohibited/);
});

test('WhatsApp confirmation includes available product and order details without missing-value dashes', () => {
  const match = html.match(/function buildWhatsAppMessage\(order\)\{([\s\S]*?)\n\}\nfunction normalizeWhatsAppNumber/);
  assert.ok(match, 'WhatsApp message builder should remain available');
  const buildMessage = runInNewContext(`(${match[0].replace(/\nfunction normalizeWhatsAppNumber[\s\S]*$/, '')})`, {
    formatCurrency: value => ({ cny: `${value.toFixed(2)} CNY`, usd: `${(value / 7).toFixed(2)} USD`, lyd: `${(value * 0.7).toFixed(2)} LYD` })
  });
  const message = buildMessage({
    orderId: 'SN-TEST', customer: { name: 'عميل تجريبي', phone: '0910000000', city: 'طرابلس', address: 'العنوان' },
    items: [{ name: 'حقيبة', store: '1688', goodsId: 'GOODS-22', color: 'أحمر', size: 'كبير', skuId: 'SKU-1', qty: 2, priceCNY: 10, basePriceCNY: 8,
      skuVariant: { variantSpecs: { اللون: 'أحمر', الخامة: 'قطن', المقاس: 'كبير' } }, specifications: 'الخامة: قطن • النقشة: سادة',
      productProperties: [{ name: 'الخامة', values: ['قطن', 'بوليستر'] }], description: 'حقيبة قماشية للاستعمال اليومي', shopName: 'متجر تجريبي', stock: 17, minOrderQuantity: 2,
      url: 'https://detail.1688.com/item/1.html', image: 'https://example.com/item.jpg', images: ['https://example.com/item.jpg', 'https://example.com/item-2.jpg'] }],
    shippingMethod: 'air', subtotal: { cny: '20.00 CNY', lyd: '14.00 LYD' }, discount: { cny: '0.00 CNY', lyd: '0.00 LYD' },
    total: { cny: '20.00 CNY', usd: '2.86 USD', lyd: '14.00 LYD' }, paymentMethod: 'bank_transfer'
  });
  for (const detail of ['SN-TEST', 'عميل تجريبي', '0910000000', 'معرّف المنتج: GOODS-22', 'اللون المحدد: أحمر', 'المقاس المحدد: كبير',
    'المواصفات المختارة: اللون: أحمر | الخامة: قطن | المقاس: كبير', 'مواصفات المنتج: الخامة: قطن • النقشة: سادة', 'الخامة: قطن، بوليستر',
    'تفاصيل إضافية: حقيبة قماشية للاستعمال اليومي', 'متجر/المورد: متجر تجريبي', 'المخزون الظاهر: 17', 'الحد الأدنى للطلب: 2', 'SKU-1', 'الكمية: 2',
    '10.00 CNY', 'إجمالي هذا المنتج: 20.00 CNY', 'السعر الظاهر من المصدر: 8 CNY', 'https://detail.1688.com/item/1.html',
    'https://example.com/item.jpg', 'https://example.com/item-2.jpg', 'السعر النهائي للمنتجات (بدون الشحن)', '20.00 CNY', '14.00 LYD']) {
    assert.ok(message.includes(detail), `WhatsApp message should include ${detail}`);
  }
  assert.doesNotMatch(message, /(?:اللون|المقاس|المتجر|المدينة|العنوان):\s*[—-]/);
  assert.doesNotMatch(message, /(?:اللون|المقاس|المتجر|المدينة|العنوان):\s*(?:—|-|افتراضي|غير محدد)/);
});

test('WhatsApp message omits unavailable product options rather than showing placeholders', () => {
  const match = html.match(/function buildWhatsAppMessage\(order\)\{([\s\S]*?)\n\}\nfunction normalizeWhatsAppNumber/);
  assert.ok(match);
  const buildMessage = runInNewContext(`(${match[0].replace(/\nfunction normalizeWhatsAppNumber[\s\S]*$/, '')})`, {
    formatCurrency: value => ({ cny: `${value} CNY`, usd: '', lyd: '' })
  });
  const message = buildMessage({ items: [{ name: 'منتج بلا متغيرات', color: '', size: '—', store: '', qty: 1, priceCNY: 5 }], total: {} });
  assert.match(message, /منتج بلا متغيرات/);
  assert.match(message, /الكمية: 1/);
  const itemDetails = message.split('*تفاصيل المنتجات*')[1].split('تكلفة الشحن')[0];
  assert.doesNotMatch(itemDetails, /اللون:|المقاس:|المتجر:|—|افتراضي/);
});

test('stored order items do not replace absent product selections or store with defaults', () => {
  assert.match(html, /goodsId:i\.goodsId\|\|i\.originalProduct\?\.goodsId\|\|''/);
  assert.match(html, /sourceUrl:i\.sourceUrl\|\|i\.url\|\|''/);
  assert.match(html, /color:i\.color\|\|''/);
  assert.match(html, /size:i\.size\|\|''/);
  assert.match(html, /skuId:i\.skuId\|\|''/);
  assert.match(html, /store:i\.store\|\|''/);
  assert.doesNotMatch(html, /color: i\.color \|\| 'افتراضي'/);
});

test('saved order retains product description and source specification options for WhatsApp', () => {
  assert.match(html, /skuVariant:i\.skuVariant\|\|i\.selectedVariant\|\|null/);
  assert.match(html, /specifications:i\.specifications\|\|''/);
  assert.match(html, /description:i\.description\|\|i\.descriptionText\|\|i\.originalProduct\?\.description\|\|''/);
  assert.match(html, /productProperties:\(Array\.isArray\(i\.originalProduct\?\.properties\)\?i\.originalProduct\.properties:Array\.isArray\(i\.productProperties\)\?i\.productProperties:\[\]\)/);
});

test('My Orders resolves product images from saved SKU, order image arrays, and catalog fallback', () => {
  assert.match(html, /image:productImageCandidates\(i\)\[0\]\|\|i\.image\|\|i\.images\?\.\[0\]/);
  assert.match(html, /images:\[\.\.\.new Set\(\[\.\.\.\(Array\.isArray\(i\.images\)\?i\.images:\[\]\),\.\.\.productImageCandidates\(i\)\]\)\]/);
  assert.match(html, /const orderImageSource=\{\.\.\.catalogImageProduct,\.\.\.\(firstItem\|\|\{\}\)\}/);
  assert.match(html, /productImageCandidates\(orderImageSource\)\[0\]/);
  assert.match(html, /attachProductImageFallback\(card\.querySelector\('\.my-order-product-img'\),orderImageSource\)/);
});

import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const html = await readFile(new URL('../index.html', import.meta.url), 'utf8');
const start = html.indexOf('function buildWhatsAppMessage(order){');
const end = html.indexOf('function normalizeWhatsAppNumber', start);
assert.notEqual(start, -1);
assert.notEqual(end, -1);
const messageBuilder = html.slice(start, end);

test('WhatsApp order text shows the saved final product total without commission or admin pricing language', () => {
  assert.match(messageBuilder, /السعر النهائي للمنتجات \(بدون الشحن\)/);
  assert.match(messageBuilder, /السعر النهائي للوحدة/);
  assert.match(messageBuilder, /order\.total/);
  assert.doesNotMatch(messageBuilder, /يشمل العمولة|عمولة الشركة|تأخذ عمولة/);
  assert.doesNotMatch(messageBuilder, /تعتمدها الإدارة|السعر.{0,20}الإدارة/);
});

test('WhatsApp message includes shipping, payment and order metadata without exposing commission', () => {
  assert.doesNotMatch(messageBuilder, /رمز الشحن الشخصي/);
  assert.doesNotMatch(messageBuilder, /عمولة|commission/i);
  assert.match(messageBuilder, /السعر النهائي للمنتجات/);
  assert.match(messageBuilder, /order\.paymentReceiptName/);
  assert.match(messageBuilder, /order\.createdAt/);
  assert.match(html, /commission: \{rate: commRate, amount: formatCurrency\(orderCommCNY\)\}/, 'internal order accounting remains stored');
});

test('WhatsApp product details include only the selected color and requested quantity, not every available color', () => {
  const formatCurrency = (value) => ({ cny: `${value} CNY`, usd: '', lyd: '' });
  const buildMessage = new Function('formatCurrency', `${messageBuilder}; return buildWhatsAppMessage;`)(formatCurrency);
  const message = buildMessage({
    items: [{
      name: 'قميص',
      color: 'أحمر',
      size: 'XL',
      qty: 3,
      priceCNY: 12,
      productProperties: [
        { name: 'اللون', values: ['أحمر', 'أزرق', 'أسود'] },
        { name: 'الخامة', values: ['قطن', 'بوليستر'] }
      ],
      specifications: 'الخامة: قطن'
    }]
  });

  assert.match(message, /اللون المحدد: أحمر/);
  assert.match(message, /المقاس المحدد: XL/);
  assert.match(message, /الكمية: 3/);
  assert.match(message, /مواصفات المنتج: الخامة: قطن/);
  assert.match(message, /الخامة: قطن، بوليستر/);
  assert.doesNotMatch(message, /اللون: أحمر، أزرق، أسود/);
  assert.doesNotMatch(message, /أزرق|أسود/);
});

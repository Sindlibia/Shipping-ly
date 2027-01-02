import test from 'node:test';
import assert from 'node:assert/strict';
import { orderInvoiceHtml, orderTotalLYD, summarizeOrderInvoices, whatsappUrl } from '../invoice-core.mjs';

const order = { orderId: 'SN-1', customer: { name: '<b>علي</b>', phone: '0912345678' }, exchangeRates: { rateCNY: 7, rateLYD: 10 },
  items: [{ name: 'قميص', priceCNY: 70, sourcePriceCNY: 50, qty: 2 }], total: { rawLyd: 200 } };

test('invoice shows sale totals, escapes customer text and hides the source price', () => {
  const html = orderInvoiceHtml(order);
  assert.equal(orderTotalLYD(order), 200);
  assert.ok(html.includes('100.00') && html.includes('200.00'));
  assert.ok(!html.includes('<b>علي</b>'));
  assert.ok(!html.includes('71.43'));
});

test('summary separates paid from unpaid and skips cancelled orders', () => {
  const paid = { ...order, invoice: { paymentStatus: 'paid' } };
  assert.deepEqual(summarizeOrderInvoices([order, paid, { ...order, status: 'cancelled' }]), { count: 2, total: 400, paid: 200, unpaid: 200 });
});

test('local Libyan numbers become international WhatsApp numbers', () => {
  assert.ok(whatsappUrl('091-234 5678', 'x').startsWith('https://wa.me/218912345678?'));
});

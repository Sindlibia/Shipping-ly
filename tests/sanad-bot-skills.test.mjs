import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { liveAnswer, parseWeightKg, parseCbm, parseYuan, suggestQuestions } from '../sanad-bot-skills.mjs';
import { DEFAULT_KNOWLEDGE_BASE, classifyIntent, matchKnowledge } from '../sanad-bot-core.mjs';

const data = {
  orders: [{ orderId: 'SND-1001', status: 'shipped' }], tracking: [], customerId: 'MM_MW0001', shippingEnabled: true,
  estimate: (method, amount) => [{ name: 'عادي', totalUSD: amount * 10, totalLYD: amount * 70 }],
  transfer: amount => ({ lines: [`دينار كاش: ${amount * 2} د.ل`] })
};

test('parses amounts written with Arabic digits and decimals', () => {
  assert.equal(parseWeightKg('بكم ٢٫٥ كيلو جوي'), 2.5);
  assert.equal(parseCbm('0.5 cbm بحري'), 0.5);
  assert.equal(parseYuan('حول 500 يوان'), 500);
});

test('prices a shipment and a transfer from live settings', () => {
  assert.match(liveAnswer('قداش 3 كيلو جوي؟', data).text, /30\.00 \$/);
  assert.match(liveAnswer('شحن بحري 2 متر مكعب', data).text, /CBM بحري/);
  assert.match(liveAnswer('قداش 500 يوان بالدينار', data).text, /1000 د\.ل/);
  assert.equal(liveAnswer('كم سعر الشحن الجوي؟', data), null);
});

test('answers about the customer own orders without hijacking how-to questions', () => {
  assert.match(liveAnswer('وين طلبي؟', data).text, /SND-1001/);
  assert.match(liveAnswer('SND-1001', data).text, /في طريقها/);
  assert.match(liveAnswer('رقم العميل متاعي', data).text, /MM_MW0001/);
  assert.equal(liveAnswer('كيف نطلب من تاوباو؟', data), null);
});

test('a greeting containing سلام is not a goodbye, and unsure answers offer suggestions', () => {
  assert.equal(classifyIntent('السلام عليكم'), 'GREETING');
  assert.equal(classifyIntent('يا خوي السلام عليكم'), 'UNKNOWN');
  assert.equal(classifyIntent('مع السلامة'), 'GOODBYE');
  assert.ok(suggestQuestions(matchKnowledge('الشحن', DEFAULT_KNOWLEDGE_BASE)).length > 0);
});

test('the app wires the live answers, chips and offline cache', () => {
  const html = fs.readFileSync('index.html', 'utf8');
  assert.match(html, /liveAnswer\(question,botLiveData\(\)\)/);
  assert.match(fs.readFileSync('service-worker.js', 'utf8'), /sanad-bot-skills\.mjs/);
});

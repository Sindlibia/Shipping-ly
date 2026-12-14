import test from 'node:test';
import assert from 'node:assert/strict';
import { DEFAULT_KNOWLEDGE_BASE, matchKnowledge, normalizeArabic, contextualQuestion } from '../sanad-bot-core.mjs';

test('SANAD BOT normalizes common Arabic variants', () => {
  assert.equal(normalizeArabic('إيه؟ الشـحن البحري!'), 'ايه الشحن البحري');
});

test('SANAD BOT matches Libyan alternatives without exact sentence matching', () => {
  const result = matchKnowledge('شنو ممنوع نشحن؟', DEFAULT_KNOWLEDGE_BASE);
  assert.equal(result.match?.id, 'prohibited');
  assert.ok(result.confidence >= 0.38);
});

test('SANAD BOT refuses weak or ambiguous matches', () => {
  const result = matchKnowledge('السلام عليكم', DEFAULT_KNOWLEDGE_BASE);
  assert.equal(result.match, null);
});

test('SANAD BOT keeps short follow-up context', () => {
  assert.equal(contextualQuestion('والبحري؟', 'كم سعر الشحن'), 'كم سعر الشحن والبحري');
});

test('SANAD BOT answers company, service, warehouse, ordering, payment, timing, and customer-code questions', () => {
  for (const [question, expected] of [
    ['من نحن في شركة سند؟', 'about'],
    ['شنو خدمات سند؟', 'services'],
    ['ما مدة الشحن الجوي والبحري؟', 'shipping-time'],
    ['شنو عنوان مستودع الصين؟', 'warehouse'],
    ['كيف نطلب من 1688 وتاوباو؟', 'ordering'],
    ['كيف ندفع ونرسل وصل الحوالة؟', 'payment'],
    ['وين نلقى كودي؟', 'personal-code'],
    ['كيف نحسب تكلفة الشحن؟', 'calculator'],
    ['كيف نتابع طلبي وشحنتي؟', 'orders']
  ]) {
    const result = matchKnowledge(question, DEFAULT_KNOWLEDGE_BASE);
    assert.equal(result.match?.id, expected, `unexpected match for: ${question}`);
  }
});

test('SANAD BOT explains how to use every customer-facing app section', () => {
  for (const [question, expected] of [
    ['كيف نستخدم تطبيق سند؟', 'app-guide'],
    ['شنو الموجود في الرئيسية؟', 'home-section'],
    ['كيف نستخدم قسم المتاجر؟', 'stores-section'],
    ['كيف أفتح تفاصيل المنتج وأضيفه للسلة؟', 'product-details'],
    ['كيف نستخدم سلة المشتريات؟', 'cart-section'],
    ['كيف نستخدم قسم احسبها؟', 'calculators-section'],
    ['ماذا يوجد في قسم طلباتي؟', 'orders-section'],
    ['ما فائدة قسم حسابي؟', 'account-section'],
    ['كيف نستخدم المفضلة؟', 'wishlist-section'],
    ['كيف نبحث عن منتج داخل التطبيق؟', 'search-section'],
    ['كيف نثبت تطبيق سند على الهاتف؟', 'install-section']
  ]) {
    const result = matchKnowledge(question, DEFAULT_KNOWLEDGE_BASE);
    assert.equal(result.match?.id, expected, `unexpected section match for: ${question}`);
  }
});

import { classifyIntent, hasNegation, createConversationContext, updateConversationContext } from '../sanad-bot-core.mjs';

test('SANAD BOT normalizes Libyan dialect variants and Arabic digits', () => {
  assert.equal(normalizeArabic('قديش هلبا توا؟'), 'كم كثير الان');
  assert.equal(normalizeArabic('وين الطلبـية؟'), 'اين الطلبية');
  assert.equal(normalizeArabic('السعر ١٥٠ دينار'), 'السعر 150 دينار');
});

test('SANAD BOT preserves Libyan negation and distinguishes intent signals', () => {
  assert.equal(normalizeArabic('مش نبي نشحن'), 'مش اريد نشحن');
  assert.equal(hasNegation('ما نبيش نشحن'), true);
  assert.equal(hasNegation('نبي نشحن'), false);
  assert.equal(classifyIntent('قداش سعر الشحن الجوي؟'), 'SHIPPING_PRICE');
  assert.equal(classifyIntent('شن المواد المحظورة؟'), 'PROHIBITED_ITEMS');
  for (const [question, intent] of [
    ['شن تقدم سند؟', 'COMPANY_SERVICES'],
    ['كيف نشتري من تاوباو؟', 'TAOBAO'],
    ['نبي نطلب من 1688', 'PLATFORM_1688'],
    ['هل تفحصوا المنتج؟', 'PRODUCT_INSPECTION'],
    ['هل تجمعوا الطرود؟', 'PRODUCT_CONSOLIDATION'],
    ['شن طريقة الدفع؟', 'PAYMENT']
  ]) assert.equal(classifyIntent(question), intent, `unexpected intent for: ${question}`);
});

test('SANAD BOT maintains conversational context and confidence levels', () => {
  let context = createConversationContext();
  const first = matchKnowledge('قداش سعر الشحن الجوي؟', DEFAULT_KNOWLEDGE_BASE);
  context = updateConversationContext(context, 'قداش سعر الشحن الجوي؟', first);
  assert.equal(context.lastIntent, 'SHIPPING_PRICE');
  assert.equal(context.lastTopic, 'الشحن الجوي');
  context = updateConversationContext(context, 'والبحري؟', matchKnowledge('والبحري؟', DEFAULT_KNOWLEDGE_BASE));
  assert.equal(context.turns.length, 2);
  assert.ok(['high', 'medium', 'low'].includes(first.confidenceLevel));
  assert.equal(matchKnowledge('سؤال غير مفهوم تماماً', DEFAULT_KNOWLEDGE_BASE).confidenceLevel, 'low');
});

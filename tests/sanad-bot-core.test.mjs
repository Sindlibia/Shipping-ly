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

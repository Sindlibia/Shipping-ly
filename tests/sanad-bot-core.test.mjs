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

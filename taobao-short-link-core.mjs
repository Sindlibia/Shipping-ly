const SHORT_LINK_PATTERN = /(?:https?:\/\/)?(?:e|m)\.tb\.cn\/h\.[A-Za-z0-9_-]{6,100}\/?(?:\?[^\s<>"'，。；、）》】”’\x28\x29\x5b\x5d\x7b\x7d!！\p{Extended_Pictographic}]*)?/giu;
const TRAILING_PUNCTUATION = /[.,，。；、!！?？;；:：…）》】”’\x29\x5d\x7d]+$/u;
const ALLOWED_HOSTS = new Set(['e.tb.cn', 'm.tb.cn']);

function validateShortLink(candidate) {
  try {
    const url = new URL(/^https?:\/\//i.test(candidate) ? candidate : `https://${candidate}`);
    const host = url.hostname.toLowerCase();
    if (!ALLOWED_HOSTS.has(host) || url.username || url.password || !/^\/h\.[A-Za-z0-9_-]{6,100}\/?$/.test(url.pathname)) return null;
    if (!['http:', 'https:'].includes(url.protocol)) return null;
    url.protocol = 'https:';
    url.hash = '';
    return url.href;
  } catch (_) {
    return null;
  }
}

export function extractTaobaoShortUrlFromText(value) {
  const text = String(value ?? '').replace(/[\u200B-\u200D\uFEFF]/g, '');
  for (const match of text.matchAll(SHORT_LINK_PATTERN)) {
    if (match.index > 0 && /[A-Za-z0-9._@-]/.test(text[match.index - 1])) continue;
    const candidate = match[0].replace(TRAILING_PUNCTUATION, '').trim();
    const normalized = validateShortLink(candidate);
    if (normalized) return normalized;
  }
  return '';
}

export function normalizeTaobaoShortUrl(value) {
  const url = extractTaobaoShortUrlFromText(value);
  return url ? { valid: true, url, platform: 'taobao', channel: 2 } : null;
}

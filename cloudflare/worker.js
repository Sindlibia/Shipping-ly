const PRIMARY_ORIGIN = 'https://sindlibia.shop';
const ALLOWED_ORIGINS = new Set(['https://sindlibia.shop', 'https://www.sindlibia.shop', 'https://sindlibia.github.io']);
const FIREBASE_PROJECT_ID = 'air-and-sea-freight-bill';
const FIREBASE_DATABASE_URL = 'https://air-and-sea-freight-bill-default-rtdb.asia-southeast1.firebasedatabase.app';
const UAD_BASE = 'https://services.uadstars.com/api/v2';
const FIREBASE_JWKS_URL = 'https://www.googleapis.com/service_accounts/v1/jwk/securetoken@system.gserviceaccount.com';
const RATE_WINDOW_MS = 60 * 1000;
const RATE_LIMIT_UNITS = 20;
const UAD_TIMEOUT_MS = 15_000;
const CACHE_SEARCH_TTL = 24 * 60 * 60;
const CACHE_ITEM_TTL = 7 * 24 * 60 * 60;
const CACHE_SYNC_ITEM_TTL = 55 * 60;

let jwksCache = { expiresAt: 0, keys: [] };
const userRateLimits = new Map();
const userTranslationLimits = new Map();

const MAX_REQUEST_BODY_BYTES = 10 * 1024 * 1024;
async function readJsonBodyLimited(request, limit = MAX_REQUEST_BODY_BYTES) {
  const tooLarge = () => Object.assign(new Error('حجم الطلب أكبر من المسموح.'), { status: 413, code: 'request_body_too_large', uadNotCalled: true });
  if (Number(request.headers.get('content-length')) > limit) throw tooLarge();
  const chunks = [];
  let size = 0;
  if (request.body) {
    const reader = request.body.getReader();
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > limit) { await reader.cancel().catch(() => {}); throw tooLarge(); }
      chunks.push(value);
    }
  }
  const bytes = new Uint8Array(size);
  let offset = 0;
  for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.byteLength; }
  return JSON.parse(new TextDecoder().decode(bytes));
}

function responseJson(data, status = 200, origin = PRIMARY_ORIGIN) {
  return new Response(JSON.stringify(data), { status, headers: {
    'content-type': 'application/json;charset=utf-8',
    'access-control-allow-origin': origin,
    'access-control-allow-headers': 'content-type, authorization',
    'access-control-allow-methods': 'POST, OPTIONS',
    'vary': 'Origin', 'cache-control': 'no-store'
  }});
}

function decodeBase64Url(value) {
  const normalized = value.replace(/-/g, '+').replace(/_/g, '/');
  return Uint8Array.from(atob(normalized + '='.repeat((4 - normalized.length % 4) % 4)), c => c.charCodeAt(0));
}
function decodeJsonPart(value) {
  return JSON.parse(new TextDecoder().decode(decodeBase64Url(value)));
}
async function firebaseKeys() {
  if (Date.now() < jwksCache.expiresAt && jwksCache.keys.length) return jwksCache.keys;
  const response = await fetch(FIREBASE_JWKS_URL, { cf: { cacheTtl: 3600, cacheEverything: true } });
  if (!response.ok) throw new Error('firebase_keys_unavailable');
  const keys = (await response.json()).keys || [];
  if (!keys.length) throw new Error('firebase_keys_unavailable');
  jwksCache = { keys, expiresAt: Date.now() + 50 * 60 * 1000 };
  return keys;
}
async function verifyFirebaseToken(request) {
  const authorization = request.headers.get('authorization') || '';
  if (!authorization.startsWith('Bearer ')) return null;
  try {
    const token = authorization.slice(7);
    const parts = token.split('.');
    if (parts.length !== 3) return null;
    const header = decodeJsonPart(parts[0]);
    const claims = decodeJsonPart(parts[1]);
    const now = Math.floor(Date.now() / 1000);
    if (header.alg !== 'RS256' || !header.kid || claims.iss !== `https://securetoken.google.com/${FIREBASE_PROJECT_ID}` || claims.aud !== FIREBASE_PROJECT_ID || !claims.sub || claims.sub !== claims.user_id || claims.exp <= now || claims.iat > now || claims.auth_time > now) return null;
    const jwk = (await firebaseKeys()).find(key => key.kid === header.kid && key.kty === 'RSA' && key.alg === 'RS256');
    if (!jwk) return null;
    const publicKey = await crypto.subtle.importKey('jwk', jwk, { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' }, false, ['verify']);
    const valid = await crypto.subtle.verify('RSASSA-PKCS1-v1_5', publicKey, decodeBase64Url(parts[2]), new TextEncoder().encode(`${parts[0]}.${parts[1]}`));
    return valid ? claims : null;
  } catch (_) { return null; }
}
async function isAdmin(request, claims) {
  const authorization = request.headers.get('authorization') || '';
  if (!claims?.sub || !authorization.startsWith('Bearer ')) return false;
  try {
    const endpoint = new URL(`${FIREBASE_DATABASE_URL}/admins/${encodeURIComponent(claims.sub)}.json`);
    endpoint.searchParams.set('auth', authorization.slice(7));
    const response = await fetch(endpoint.toString(), { signal: AbortSignal.timeout(5000) });
    if (response.status === 401 || response.status === 403) return false;
    if (!response.ok) return null;
    return isAdminRecord(await response.json());
  } catch (_) { return null; }
}
function isAdminRecord(value) {
  const roles = ['admin', 'administrator', 'manager', 'superadmin', 'مدير', 'مدير النظام'];
  if (value === true) return true;
  if (typeof value === 'string') return roles.includes(value.trim().toLowerCase());
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const role = typeof value.role === 'string' ? value.role.trim().toLowerCase() : '';
  return roles.includes(role) || value.isAdmin === true || value.admin === true || value.permissions?.admin === true;
}

const MAX_1688_QR_BODY_BYTES = 512 * 1024;
function itemLinkError(code, message, status = 400, uadNotCalled = true) {
  return Object.assign(new Error(message), { code, status, uadNotCalled });
}
function trusted1688Host(host) { return host === '1688.com' || host.endsWith('.1688.com'); }
function offerIdFrom1688Url(value) {
  try {
    const parsed = value instanceof URL ? value : new URL(value);
    if (parsed.protocol !== 'https:' || !trusted1688Host(parsed.hostname.toLowerCase()) || parsed.username || parsed.password) return '';
    const pathId = parsed.pathname.match(/^\/offer\/(\d{6,30})(?:\.html?)?\/?$/i)?.[1];
    const queryId = parsed.searchParams.get('offerId') || parsed.searchParams.get('offer_id') || parsed.searchParams.get('goodsId') || parsed.searchParams.get('id');
    const id = pathId || (/^\d{6,30}$/.test(queryId || '') ? queryId : '');
    return id || '';
  } catch (_) { return ''; }
}
function canonical1688Url(value) {
  const offerId = offerIdFrom1688Url(value);
  return offerId ? `https://detail.1688.com/offer/${offerId}.html` : '';
}
const TAOBAO_SHORT_HOSTS = new Set(['e.tb.cn', 'm.tb.cn']);
const TAOBAO_PRODUCT_HOSTS = new Set(['item.taobao.com', 'h5.m.taobao.com', 'm.taobao.com', 'a.m.taobao.com', 'new.m.taobao.com', 'main.m.taobao.com', 'm.intl.taobao.com', 'world.taobao.com', 'detail.tmall.com', 'detail.m.tmall.com']);
function trustedTaobaoShortHost(host) { return TAOBAO_SHORT_HOSTS.has(String(host || '').toLowerCase()); }
function trustedTaobaoProductHost(host) { return TAOBAO_PRODUCT_HOSTS.has(String(host || '').toLowerCase()); }
function taobaoItemIdFromUrl(value) {
  try {
    const parsed = value instanceof URL ? value : new URL(value);
    if (parsed.protocol !== 'https:' || !trustedTaobaoProductHost(parsed.hostname.toLowerCase()) || parsed.username || parsed.password) return '';
    const queryId = parsed.searchParams.get('id') || parsed.searchParams.get('itemId') || parsed.searchParams.get('itemID') || parsed.searchParams.get('item_id') || parsed.searchParams.get('goodsId');
    const pathId = parsed.pathname.match(/(?:\/(?:item|product)\/|^\/i)(\d{6,30})(?:\.html?)?\/?$/i)?.[1];
    const id = pathId || queryId;
    return /^\d{6,30}$/.test(id || '') ? id : '';
  } catch (_) { return ''; }
}
function canonicalTaobaoUrl(value) {
  const id = taobaoItemIdFromUrl(value);
  if (!id) return '';
  const host = value instanceof URL ? value.hostname.toLowerCase() : (() => { try { return new URL(value).hostname.toLowerCase(); } catch (_) { return ''; } })();
  return host.endsWith('tmall.com') ? `https://detail.tmall.com/item.htm?id=${id}` : `https://item.taobao.com/item.htm?id=${id}`;
}
function extractTaobaoUrlFromText(value) {
  const text = String(value || '').replace(/[\u200B-\u200D\uFEFF]/g, '');
  const pattern = /(?:https?:\/\/)?(?:e|m)\.tb\.cn\/h\.[A-Za-z0-9_-]{6,100}\/?(?:\?[^\s<>"'，。；、）》】”’\x28\x29\x5b\x5d\x7b\x7d!！\p{Extended_Pictographic}]*)?/giu;
  for (const match of text.matchAll(pattern)) {
    const candidate = match[0].replace(/[.,，。；、!！?？;；:：…）》】”’\x29\x5d\x7d]+$/u, '');
    try {
      const parsed = new URL(/^https?:\/\//i.test(candidate) ? candidate : `https://${candidate}`);
      if (parsed.protocol === 'https:' && trustedTaobaoShortHost(parsed.hostname) && /^\/h\.[A-Za-z0-9_-]{6,100}\/?$/.test(parsed.pathname) && !parsed.username && !parsed.password) return parsed.href;
    } catch (_) {}
  }
  return '';
}
function shareCodeFromText(value) {
  for (const match of String(value || '').matchAll(/[￥¥]\s*([A-Za-z0-9_-]{6,64})\s*[￥¥]/gu)) {
    if (/[A-Za-z]/.test(match[1])) return match[1];
  }
  return '';
}
function extract1688UrlFromText(value) {
  const text = String(value || '').replace(/[\u200B-\u200D\uFEFF]/g, '');
  const pattern = /(?:https?:\/\/)?(?:qr\.1688\.com\/s\/[A-Za-z0-9_-]{3,80}\/?|(?:[a-z0-9-]+\.)*1688\.com\/[^\s<>"'，。；、）》】”’\x28\x29\x5b\x5d\x7b\x7d!！\p{Extended_Pictographic}]*)/giu;
  for (const match of text.matchAll(pattern)) {
    const candidate = match[0].replace(/[.,，。；、!！?？;；:：…）》】”’\x29\x5d\x7d]+$/u, '');
    try {
      const parsed = new URL(/^https?:\/\//i.test(candidate) ? candidate : `https://${candidate}`);
      const host = parsed.hostname.toLowerCase();
      if (parsed.username || parsed.password || !(host === 'qr.1688.com' || trusted1688Host(host))) continue;
      parsed.protocol = 'https:';
      if (host === 'qr.1688.com' && !/^\/s\/[A-Za-z0-9_-]{3,80}\/?$/.test(parsed.pathname)) continue;
      return parsed.href;
    } catch (_) {}
  }
  return '';
}
async function readBoundedText(response, limit = MAX_1688_QR_BODY_BYTES) {
  const contentLength = Number(response.headers.get('content-length'));
  if (Number.isFinite(contentLength) && contentLength > limit) throw itemLinkError('qr_response_too_large', 'صفحة المشاركة أكبر من الحد الآمن للقراءة.', 502);
  if (!response.body?.getReader) {
    const text = await response.text();
    if (new TextEncoder().encode(text).byteLength > limit) throw itemLinkError('qr_response_too_large', 'صفحة المشاركة أكبر من الحد الآمن للقراءة.', 502);
    return text;
  }
  const reader = response.body.getReader(), decoder = new TextDecoder();
  let total = 0, text = '';
  while (true) {
    let chunk;
    try { chunk = await reader.read(); }
    catch (readError) { readError.partialText = text; throw readError; }
    const { value, done } = chunk;
    if (done) break;
    total += value.byteLength;
    if (total > limit) { try { await reader.cancel(); } catch (_) {} throw itemLinkError('qr_response_too_large', 'صفحة المشاركة أكبر من الحد الآمن للقراءة.', 502); }
    text += decoder.decode(value, { stream: true });
  }
  return text + decoder.decode();
}
function loginRequiredPage(text, host = '') {
  return /^(?:login|passport|auth)\./i.test(host) || /请先登录|请登录|登录后查看|login required|sign in to continue/i.test(String(text || ''));
}
async function resolve1688QrUrl(value) {
  let shortUrl;
  try { shortUrl = new URL(value); } catch (_) { throw itemLinkError('invalid_qr_url', 'رابط QR من 1688 غير صالح.', 400); }
  if (shortUrl.protocol !== 'https:' || shortUrl.hostname.toLowerCase() !== 'qr.1688.com' || !/^\/s\/[A-Za-z0-9_-]{3,80}\/?$/.test(shortUrl.pathname) || shortUrl.username || shortUrl.password) throw itemLinkError('invalid_qr_url', 'رابط QR من 1688 غير صالح.', 400);
  let current = new URL(`https://qr.1688.com${shortUrl.pathname}`);
  const profiles = [
    { accept: 'text/html,application/xhtml+xml,application/json,text/plain,*/*', 'user-agent': 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36' },
    { accept: 'text/html,application/xhtml+xml,application/json,text/plain,*/*', 'user-agent': 'Mozilla/5.0 (Linux; Android 12; Mobile) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Mobile Safari/537.36', 'accept-language': 'zh-CN,zh;q=0.9,en;q=0.7', referer: 'https://m.1688.com/' }
  ];
  let lastBodyLength = 0;
  for (let hop = 0; hop < 5; hop++) {
    let next = null, lastStatus = 0;
    for (const headers of profiles) {
      let response;
      try { response = await fetch(current.href, { method: 'GET', redirect: 'manual', headers, signal: AbortSignal.timeout(8000) }); }
      catch (_) { if (headers === profiles[0]) continue; throw itemLinkError('qr_resolution_failed', 'تعذر حل رابط 1688 القصير الآن؛ أعد المحاولة أو الصق الرابط المباشر.', 502); }
      lastStatus = response.status;
      if (response.status >= 300 && response.status < 400) {
        const location = response.headers.get('location') || '';
        let target; try { target = new URL(location, current); } catch (_) {}
        const host = target?.hostname.toLowerCase() || '';
        if (!target || target.protocol !== 'https:' || target.username || target.password || !(host === 'qr.1688.com' || trusted1688Host(host))) throw itemLinkError('qr_resolution_failed', 'تعذر حل رابط 1688 القصير: وجهة إعادة التوجيه غير موثوقة.', 502);
        if (loginRequiredPage('', host)) throw itemLinkError('product_requires_authentication', 'صفحة المنتج تتطلب تسجيل الدخول إلى 1688؛ افتح الرابط في التطبيق أو سجّل الدخول ثم أعد المحاولة.', 403);
        const canonical = canonical1688Url(target);
        if (canonical) return canonical;
        if (host === 'qr.1688.com' && /^\/s\/[A-Za-z0-9_-]{3,80}\/?$/.test(target.pathname)) { next = new URL(`https://qr.1688.com${target.pathname}`); break; }
        // صفحة وسيطة على نطاق 1688 موثوق: نتابعها (بحد أقصى 5 قفزات)
        next = target; break;
      }
      let body = '';
      try { body = await readBoundedText(response); }
      catch (error) { if (headers === profiles[0] && error.code === 'qr_response_too_large') continue; throw error; }
      lastBodyLength = body.length;
      body = decode1688ShareResponse(body);
      if (loginRequiredPage(body, current.hostname)) throw itemLinkError('product_requires_authentication', 'صفحة المنتج تتطلب تسجيل الدخول إلى 1688؛ افتح الرابط في التطبيق أو سجّل الدخول ثم أعد المحاولة.', 403);
      if (/验证码|人机验证|访问过于频繁|captcha|verify you are human/i.test(body)) throw itemLinkError('qr_access_blocked', 'منع 1688 فتح صفحة المشاركة آلياً؛ افتح الرابط من تطبيق 1688 ثم أعد المحاولة.', 502);
      if (!response.ok) { if (headers === profiles[0]) continue; break; }
      const canonical = canonical1688TargetInShareResponse(body, current.href);
      if (canonical) return canonical;
      if (headers === profiles[0]) continue;
      break;
    }
    if (next) { current = next; continue; }
    if (lastStatus === 404) throw itemLinkError('product_unavailable', 'رابط المشاركة أو المنتج لم يعد متاحاً على 1688.', 404);
    if (lastStatus === 401) throw itemLinkError('product_requires_authentication', 'صفحة المنتج تتطلب تسجيل الدخول إلى 1688؛ افتح الرابط في التطبيق أو سجّل الدخول ثم أعد المحاولة.', 403);
    if (lastStatus === 403) throw itemLinkError('qr_resolution_failed', 'رفض 1688 فتح رابط المشاركة آلياً؛ جرّب إعادة المحاولة أو افتح الرابط في التطبيق.', 502);
    if (lastStatus >= 500) throw itemLinkError('qr_resolution_failed', 'تعذر حل رابط 1688 القصير الآن؛ أعد المحاولة بعد قليل.', 502);
    break;
  }
  // Logged for diagnosis only: where the resolver stopped, without the link or the page content.
  throw Object.assign(itemLinkError('qr_product_not_found', 'لم نعثر على رقم عرض 1688 صالح داخل رابط المشاركة؛ تأكد من أن الرابط كامل وغير منتهي.', 404), { internalReason: ('no_offer_' + current.hostname.replace(/[^a-z0-9]/gi, '_') + '_' + lastBodyLength).slice(0, 80) });
}
function decode1688ShareResponse(value) {
  return String(value || '')
    .replace(/\\u00(2f|3a|26)/gi, (_, hex) => String.fromCharCode(parseInt(hex, 16)))
    .replace(/\\x(2f|3a|26)/gi, (_, hex) => String.fromCharCode(parseInt(hex, 16)))
    .replace(/\\\//g, '/')
    .replace(/&amp;|&#0*38;|&#x0*26;/gi, '&')
    .replace(/&quot;|&#0*34;|&#x0*22;/gi, '"')
    .replace(/&apos;|&#0*39;|&#x0*27;/gi, "'")
    .replace(/&lt;|&#0*60;|&#x0*3c;/gi, '<')
    .replace(/&gt;|&#0*62;|&#x0*3e;/gi, '>')
    .replace(/&#(x[0-9a-f]{1,6}|[0-9]{1,7});?/gi, (_, code) => {
      const point = code[0].toLowerCase() === 'x' ? parseInt(code.slice(1), 16) : Number(code);
      return Number.isInteger(point) && point > 0 && point <= 0x10ffff ? String.fromCodePoint(point) : '';
    })
    .replace(/\\u0026/gi, '&');
}
function canonical1688TargetInShareResponse(value, currentUrl) {
  const text = decode1688ShareResponse(value);
  const candidates = [];
  for (const match of text.matchAll(/https?%3a(?:%2f){2}[^\s"'<>]{1,1200}/gi)) {
    try { candidates.push(decodeURIComponent(match[0])); } catch (_) {}
  }
  for (const appLink of text.match(/wireless1688:\/\/[^\s"'<>]+/gi) || []) {
    try {
      const appUrl = new URL(appLink);
      for (const [key, target] of appUrl.searchParams) {
        if (/^(?:url|target|targeturl|redirecturl|itemurl)$/i.test(key)) candidates.push(target);
      }
    } catch (_) {}
  }
  const literal = extract1688UrlFromText(text);
  if (literal) candidates.push(literal);
  for (const candidate of candidates) {
    for (const variant of [candidate, (() => { try { return decodeURIComponent(candidate); } catch (_) { return ''; } })()]) {
      if (!variant) continue;
      const canonical = canonical1688Url(variant);
      if (canonical) return canonical;
    }
  }
  const relativeOffer = text.match(/(\/offer\/\d{6,30}(?:\.html?)?)(?=[?#"'\s<]|$)/i)?.[1];
  if (relativeOffer) {
    try {
      const base = new URL(currentUrl);
      if (trusted1688Host(base.hostname.toLowerCase())) return canonical1688Url(new URL(relativeOffer, base));
    } catch (_) {}
  }
  return '';
}
// A stream that breaks mid-page may already hold the product link. Drop the unterminated tail so a cut-off item id is never accepted.
function taobaoUrlFromPartialBody(partialText) {
  const body = decode1688ShareResponse(partialText).replace(/[^\s"'<>]*$/, '');
  for (const match of body.matchAll(/https?:\/\/[^\s"'<>]+/gi)) {
    const canonical = canonicalTaobaoUrl(match[0]);
    if (canonical) return canonical;
  }
  return '';
}
async function resolveTaobaoShortUrl(value) {
  let shortUrl;
  try { shortUrl = new URL(value); } catch (_) { throw itemLinkError('invalid_taobao_short_url', 'رابط Taobao المختصر غير صالح.', 400); }
  if (shortUrl.protocol !== 'https:' || !trustedTaobaoShortHost(shortUrl.hostname.toLowerCase()) || !/^\/h\.[A-Za-z0-9_-]{6,100}\/?$/.test(shortUrl.pathname) || shortUrl.username || shortUrl.password) throw itemLinkError('invalid_taobao_short_url', 'رابط Taobao المختصر غير صالح.', 400);
  let current = new URL(`https://${shortUrl.hostname.toLowerCase()}${shortUrl.pathname}${shortUrl.search}`);
  const headers = { accept: 'text/html,application/xhtml+xml,application/json,text/plain,*/*', 'user-agent': 'Mozilla/5.0 (Linux; Android 12; Mobile) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Mobile Safari/537.36', 'accept-language': 'zh-CN,zh;q=0.9,en;q=0.7' };
  for (let hop = 0; hop < 5; hop++) {
    let response;
    try { response = await fetch(current.href, { method: 'GET', redirect: 'manual', headers, signal: AbortSignal.timeout(8000) }); }
    catch (_) { throw itemLinkError('taobao_short_resolution_failed', 'تعذر حل رابط Taobao المختصر الآن؛ أعد المحاولة بعد قليل.', 502); }
    if (response.status >= 300 && response.status < 400) {
      const location = response.headers.get('location') || '';
      let target; try { target = new URL(location, current); } catch (_) {}
      if (!target || target.protocol !== 'https:' || target.username || target.password) throw itemLinkError('taobao_short_resolution_failed', 'تعذر حل رابط Taobao المختصر إلى وجهة آمنة.', 502);
      const host = target.hostname.toLowerCase();
      if (/^(?:login|passport|auth)\./i.test(host)) throw itemLinkError('product_requires_authentication', 'رابط Taobao يحوّل إلى صفحة تسجيل دخول أو تحقق؛ افتحه في تطبيق Taobao ثم أعد المحاولة.', 403);
      const canonical = canonicalTaobaoUrl(target);
      if (canonical) return canonical;
      if (trustedTaobaoShortHost(host) && /^\/h\.[A-Za-z0-9_-]{6,100}\/?$/.test(target.pathname)) { current = new URL(`https://${host}${target.pathname}${target.search}`); continue; }
      if (!trustedTaobaoProductHost(host)) throw itemLinkError('taobao_short_resolution_failed', 'رفضنا رابط Taobao لأن وجهة التحويل ليست من نطاقات المنتج الموثوقة.', 502);
      current = target;
      continue;
    }
    if (response.status === 401 || response.status === 403) throw itemLinkError('product_requires_authentication', 'رابط Taobao يتطلب تسجيل الدخول أو التحقق داخل التطبيق؛ افتحه في Taobao ثم أعد المحاولة.', 403);
    if (response.status === 404) throw itemLinkError('product_unavailable', 'رابط Taobao المختصر أو المنتج لم يعد متاحاً.', 404);
    let body;
    try { body = decode1688ShareResponse(await readBoundedText(response, 256 * 1024)); }
    catch (error) {
      if (error.code) {
        if (error.code === 'qr_response_too_large') throw itemLinkError('taobao_response_too_large', 'صفحة تحويل Taobao أكبر من الحد الآمن للقراءة.', 502);
        throw error;
      }
      const partialHit = taobaoUrlFromPartialBody(error.partialText);
      if (partialHit) return partialHit;
      let retryResponse;
      let recoveredBody = false, redirected = false, lastRetryError = null;
      let lastRetryStage = 'fetch', lastRetryStatus = null;
      for (let attempt = 0; attempt < 3; attempt++) {
        if (attempt) await new Promise(resolve => setTimeout(resolve, 180 * attempt));
        const retryUrl = attempt === 2 && current.hostname.toLowerCase() === 'e.tb.cn'
          ? new URL(`https://m.tb.cn${current.pathname}${current.search}`)
          : current;
        try {
          retryResponse = await fetch(retryUrl.href, { method: 'GET', redirect: 'manual', headers: { ...headers, 'accept-encoding': 'identity', 'cache-control': 'no-cache' }, signal: AbortSignal.timeout(5000) });
        } catch (retryFetchError) { lastRetryStage = 'fetch'; lastRetryError = retryFetchError; continue; }
        if (retryResponse.status === 401 || retryResponse.status === 403) throw itemLinkError('product_requires_authentication', 'رابط Taobao يتطلب تسجيل الدخول أو التحقق داخل التطبيق؛ افتحه في Taobao ثم أعد المحاولة.', 403);
        if (retryResponse.status === 404) throw itemLinkError('product_unavailable', 'رابط Taobao المختصر أو المنتج لم يعد متاحاً.', 404);
        if (retryResponse.status >= 300 && retryResponse.status < 400) {
          const location = retryResponse.headers.get('location') || '';
          let target; try { target = new URL(location, current); } catch (_) {}
          if (!target || target.protocol !== 'https:' || target.username || target.password) throw itemLinkError('taobao_short_resolution_failed', 'تعذر حل رابط Taobao المختصر إلى وجهة آمنة.', 502);
          const host = target.hostname.toLowerCase();
          if (/^(?:login|passport|auth)\./i.test(host)) throw itemLinkError('product_requires_authentication', 'رابط Taobao يحوّل إلى صفحة تسجيل دخول أو تحقق؛ افتحه في Taobao ثم أعد المحاولة.', 403);
          const canonical = canonicalTaobaoUrl(target);
          if (canonical) return canonical;
          if (trustedTaobaoShortHost(host) && /^\/h\.[A-Za-z0-9_-]{6,100}\/?$/.test(target.pathname)) { current = new URL(`https://${host}${target.pathname}${target.search}`); redirected = true; break; }
          if (!trustedTaobaoProductHost(host)) throw itemLinkError('taobao_short_resolution_failed', 'رفضنا رابط Taobao لأن وجهة التحويل ليست من نطاقات المنتج الموثوقة.', 502);
          current = target; redirected = true; break;
        }
        if (!retryResponse.ok) { lastRetryStage = 'http'; lastRetryStatus = retryResponse.status; lastRetryError = new Error(`taobao_retry_http_${retryResponse.status}`); continue; }
        try { body = decode1688ShareResponse(await readBoundedText(retryResponse, 256 * 1024)); recoveredBody = true; break; }
        catch (retryReadError) {
          if (retryReadError.code === 'qr_response_too_large') throw itemLinkError('taobao_response_too_large', 'صفحة تحويل Taobao أكبر من الحد الآمن للقراءة.', 502);
          lastRetryStage = 'body'; lastRetryError = retryReadError;
          const retryHit = taobaoUrlFromPartialBody(retryReadError.partialText);
          if (retryHit) return retryHit;
        }
      }
      if (redirected) continue;
      if (!recoveredBody) {
        const internalReason = lastRetryStage === 'http'
          ? `taobao_retry_http_${lastRetryStatus || 0}`
          : `taobao_retry_${lastRetryStage}_${lastRetryError?.name === 'TypeError' ? 'typeerror' : 'other'}`;
        throw Object.assign(itemLinkError('taobao_short_resolution_failed', 'تعذر قراءة صفحة تحويل Taobao بأمان.', 502), { internalReason });
      }
    }
        if (loginRequiredPage(body, current.hostname)) throw itemLinkError('product_requires_authentication', 'رابط Taobao يتطلب تسجيل الدخول أو التحقق داخل التطبيق؛ افتحه في Taobao ثم أعد المحاولة.', 403);
    if (/验证码|人机验证|访问过于频繁|captcha|verify you are human/i.test(body)) throw itemLinkError('taobao_access_blocked', 'Taobao طلب تحققاً داخل التطبيق؛ افتح الرابط هناك ثم أعد المحاولة.', 403);
    const candidates = [];
    for (const match of body.matchAll(/https?%3a(?:%2f){2}[^\s\"'<>]{1,1200}/gi)) { try { candidates.push(decodeURIComponent(match[0])); } catch (_) {} }
    for (const match of body.matchAll(/https?:\/\/[^\s\"'<>]+/gi)) candidates.push(match[0].replace(/&amp;/gi, '&'));
    for (const candidate of candidates) {
      const canonical = canonicalTaobaoUrl(candidate);
      if (canonical) return canonical;
      try {
        const target = new URL(candidate);
        if (/^(?:login|passport|auth)\./i.test(target.hostname)) throw itemLinkError('product_requires_authentication', 'رابط Taobao يحوّل إلى صفحة تسجيل دخول أو تحقق؛ افتحه في تطبيق Taobao ثم أعد المحاولة.', 403);
      } catch (error) { if (error?.code === 'product_requires_authentication') throw error; }
    }
    if (!response.ok) throw itemLinkError('taobao_short_resolution_failed', 'تعذر فتح رابط Taobao المختصر؛ أعد المحاولة أو افتح الرابط في التطبيق.', 502);
    throw itemLinkError('taobao_product_not_found', 'لم نعثر على معرّف منتج Taobao صالح في وجهة الرابط المختصر.', 404);
  }
  throw itemLinkError('taobao_short_resolution_failed', 'تجاوز رابط Taobao الحد الآمن لعدد التحويلات.', 502);
}
function goodsIdFromItemUrl(value) {
  try {
    const parsed = new URL(value), host = parsed.hostname.toLowerCase().replace(/^www\./, '');
    if (trusted1688Host(host)) return offerIdFrom1688Url(parsed);
    const queryId = parsed.searchParams.get('id') || parsed.searchParams.get('itemID') || parsed.searchParams.get('itemId') || parsed.searchParams.get('goodsId');
    if (queryId) return cleanText(queryId, 300);
    const item = parsed.pathname.match(/\/([^/]+)\.html$/i);
    return item?.[1] ? cleanText(item[1], 300) : '';
  } catch (_) { return ''; }
}
function canonicalUadItemUrl(goodsId, channel) {
  if (!goodsId) return '';
  return Number(channel) === 2
    ? `https://item.taobao.com/item.htm?id=${encodeURIComponent(goodsId)}`
    : Number(channel) === 3
      ? `https://weidian.com/item.html?itemID=${encodeURIComponent(goodsId)}`
      : `https://detail.1688.com/offer/${encodeURIComponent(goodsId)}.html`;
}
function cleanText(value, max = 200) { return String(value ?? '').trim().slice(0, max); }
function channelNumber(value) {
  const channel = String(value ?? '').trim().toLowerCase();
  if (!channel || channel === '1688' || channel === '1') return 1;
  if (channel === 'taobao' || channel === '2') return 2;
  throw Object.assign(new Error('المنصة غير مدعومة. اختر 1688 أو تاوباو.'), { status: 400 });
}
async function translationCacheKey(source) { return `uad:translation:${await hashKey(JSON.stringify(['ar', source]))}`; }
function isUsableArabicTranslation(value) { const text = String(value || ''); return /[\u0600-\u06FF]/.test(text) && !/[\u3400-\u4DBF\u4E00-\u9FFF\u3040-\u30FF\uAC00-\uD7AF]/.test(text); }
async function translateTextToArabic(text, env) {
  const source = cleanText(text, 800);
  const containsArabic = /[\u0600-\u06FF]/.test(source);
  const containsUntranslatedScript = /[A-Za-z\u3400-\u4DBF\u4E00-\u9FFF\u3040-\u30FF\uAC00-\uD7AF]/.test(source);
  if (!source || (containsArabic && !containsUntranslatedScript)) return { text: source, cached: true };
  const kv = cacheBinding(env);
  const key = await translationCacheKey(source);
  if (kv) {
    try { const cached = await kv.get(key); if (cached && isUsableArabicTranslation(cached)) return { text: cached, cached: true }; if (cached) await kv.delete(key); } catch (_) {}
  }
  const arabicTokens = [];
  const masked = source.replace(/[\u0600-\u06FF][\u0600-\u06FF\u064B-\u065F\u0670\u06D6-\u06ED\s،؛:,.!?()\[\]{}-]*/g, value => {
    const token = `ZXQARABIC${String(arabicTokens.length).padStart(3, '0')}ZXQ`;
    arabicTokens.push({ token, value });
    return token;
  });
  const hasHan = /[\u3400-\u4DBF\u4E00-\u9FFF]/.test(masked);
  const hasLatin = /[A-Za-z]{2,}/.test(masked.replace(/ZXQARABIC\d+ZXQ/g, ''));
  // Arabic is masked above, so language detection is no longer biased by Arabic labels.
  // Prefer Chinese when Han text exists; do not translate the whole result twice.
  const languages = [hasHan ? 'zh-CN' : hasLatin ? 'en' : 'auto'];
  const translateOnce = async (input, language) => {
    let lastError;
    for (const host of ['translate.googleapis.com', 'translate.google.com']) {
      try {
        const endpoint = new URL(`https://${host}/translate_a/single`);
        endpoint.searchParams.set('client', 'gtx'); endpoint.searchParams.set('sl', language);
        endpoint.searchParams.set('tl', 'ar'); endpoint.searchParams.set('dt', 't'); endpoint.searchParams.set('q', input);
        const response = await fetch(endpoint, { signal: AbortSignal.timeout(10000), headers: { accept: 'application/json' } });
        if (!response.ok) throw new Error(`translation_http_${response.status}`);
        const payload = await response.json();
        const translated = Array.isArray(payload?.[0]) ? payload[0].map(part => part?.[0] || '').join('').trim() : '';
        if (!translated) throw new Error('translation_empty');
        if (!isUsableArabicTranslation(translated)) throw new Error('translation_incomplete');
        return translated;
      } catch (error) { lastError = error; }
    }
    try {
      const endpoint = new URL('https://api.mymemory.translated.net/get');
      endpoint.searchParams.set('q', input);
      endpoint.searchParams.set('langpair', `${language === 'zh-CN' ? 'zh-CN' : 'en'}|ar`);
      const response = await fetch(endpoint, { signal: AbortSignal.timeout(10000), headers: { accept: 'application/json' } });
      if (!response.ok) throw new Error(`translation_http_${response.status}`);
      const payload = await response.json();
      if (Number(payload?.responseStatus) !== 200) throw new Error(`translation_http_${Number(payload?.responseStatus) || 502}`);
      const translated = String(payload?.responseData?.translatedText || '').trim();
      if (!translated) throw new Error('translation_empty');
      if (!isUsableArabicTranslation(translated)) throw new Error('translation_incomplete');
      return translated;
    } catch (error) { lastError = error; }
    throw lastError || new Error('translation_unavailable');
  };
  try {
    let translated = masked;
    for (const language of languages) {
      translated = await translateOnce(translated, language);
    }
    for (const { token, value } of arabicTokens) {
      if (!translated.includes(token)) return { text: source, cached: false, failed: true, failureCode: 'placeholder_missing' };
      translated = translated.split(token).join(value);
    }
    if (!isUsableArabicTranslation(translated)) return { text: source, cached: false, failed: true, failureCode: 'arabic_missing' };
    if (kv) { try { await kv.put(key, translated, { expirationTtl: 30 * 24 * 60 * 60 }); } catch (_) {} }
    return { text: translated, cached: false };
  } catch (error) {
    const message = String(error?.message || '');
    const status = message.match(/^translation_http_(\d{3})$/)?.[1];
    const failureCode = status ? `provider_http_${status}` : message === 'translation_empty' ? 'empty_response' : ['TimeoutError', 'AbortError'].includes(error?.name) ? 'timeout' : 'provider_error';
    return { text: source, cached: false, failed: true, failureCode };
  }
}
async function translateTextsToArabic(texts, env, uid) {
  const unique = [...new Set(texts.map(value => cleanText(value, 800)))];
  const kv = cacheBinding(env);
  const cacheStates = await Promise.all(unique.map(async source => {
    const containsArabic = /[\u0600-\u06FF]/.test(source);
    const containsUntranslatedScript = /[A-Za-z\u3400-\u4DBF\u4E00-\u9FFF\u3040-\u30FF\uAC00-\uD7AF]/.test(source);
    if (!source || (containsArabic && !containsUntranslatedScript)) return { miss: false };
    let cached = false;
    if (kv) { try { const key=await translationCacheKey(source),value=await kv.get(key);cached=Boolean(value&&isUsableArabicTranslation(value));if(value&&!cached)await kv.delete(key); } catch (_) {} }
    return { miss: !cached, source };
  }));
  const misses = cacheStates.filter(state => state.miss).map(state => state.source);
  if (misses.length) enforceTranslationRateLimit(uid, misses.length);
  const resultsBySource = new Map(); let cursor = 0;
  await Promise.all(Array.from({ length: Math.min(4, unique.length) }, async () => {
    while (cursor < unique.length) { const index = cursor++, source = unique[index]; resultsBySource.set(source, await translateTextToArabic(source, env)); }
  }));
  return texts.map(value => resultsBySource.get(cleanText(value, 800)) || { text: cleanText(value, 800), cached: true });
}
function itemChannelNumber(value) {
  const channel = String(value ?? '').trim().toLowerCase();
  if (channel === 'weidian' || channel === '3') return 3;
  if (channel === 'tmall') return 2;
  return channelNumber(value);
}
function enforceUserRateLimit(uid, units) {
  const now = Date.now();
  let entry = userRateLimits.get(uid);
  if (!entry || now - entry.startedAt >= RATE_WINDOW_MS) entry = { startedAt: now, units: 0 };
  if (entry.units + units > RATE_LIMIT_UNITS) throw Object.assign(new Error('وصلت للحد المؤقت لطلبات البحث. حاول مرة أخرى بعد دقيقة.'), { status: 429 });
  entry.units += units;
  userRateLimits.set(uid, entry);
  if (userRateLimits.size > 2000) {
    for (const [key, value] of userRateLimits) if (now - value.startedAt >= RATE_WINDOW_MS) userRateLimits.delete(key);
  }
}
function enforceTranslationRateLimit(uid, count) {
  const now = Date.now(); let entry = userTranslationLimits.get(uid);
  if (!entry || now - entry.startedAt >= RATE_WINDOW_MS) entry = { startedAt: now, count: 0 };
  if (entry.count + count > 120) throw Object.assign(new Error('وصلت للحد المؤقت لترجمة تفاصيل المنتجات. انتظر دقيقة ثم حاول مرة أخرى.'), { status: 429, code: 'translation_rate_limit' });
  entry.count += count; userTranslationLimits.set(uid, entry);
  if (userTranslationLimits.size > 2000) for (const [key, value] of userTranslationLimits) if (now - value.startedAt >= RATE_WINDOW_MS) userTranslationLimits.delete(key);
}
async function callUad(path, params, env) {
  if (!env.UAD_API_KEY) throw Object.assign(new Error('Secret UAD_API_KEY غير مربوط في Worker.'), { status: 503, code: 'uad_secret_missing' });
  const body = new URLSearchParams();
  for (const [key, value] of Object.entries(params || {})) if (value !== undefined && value !== null && value !== '') body.set(key, String(value));
  let upstream;
  try { upstream = await fetch(`${UAD_BASE}/${String(path).replace(/^\/+/, '')}`, { method: 'POST', headers: { 'X-API-Key': env.UAD_API_KEY, 'content-type': 'application/x-www-form-urlencoded' }, body, signal: AbortSignal.timeout(UAD_TIMEOUT_MS) }); }
  catch (cause) {
    const timedOut = cause?.name === 'TimeoutError' || cause?.name === 'AbortError';
    throw Object.assign(new Error(timedOut ? 'انتهت مهلة الاتصال بخدمة UAD.' : 'تعذر الوصول إلى مزود UAD.'), { status: timedOut ? 504 : 502, code: timedOut ? 'uad_timeout' : 'uad_network_error', cause });
  }
  let payload = {};
  try { payload = await upstream.json(); } catch (_) {}
  if (!upstream.ok || payload.ok === false) {
    const error = new Error(cleanText(payload.message || `UAD_HTTP_${upstream.status}`, 220));
    error.status = upstream.status;
    error.code = cleanText(payload.error || payload.code || `uad_http_${upstream.status}`, 100);
    error.requestId = payload.requestId || null;
    error.usage = payload.usage || null;
    throw error;
  }
  if (payload?.ok !== true || !payload.data || typeof payload.data !== 'object' || Array.isArray(payload.data)) {
    throw Object.assign(new Error('UAD أعاد استجابة غير مكتملة أو بصيغة غير متوقعة.'), { status: 502, code: 'invalid_uad_response', requestId: payload?.requestId || null });
  }
  return payload;
}
function normaliseStock(value) {
  if (value === null || value === undefined || value === '') return null;
  const stock = Number(value);
  return Number.isFinite(stock) && stock >= 0 ? stock : null;
}
function firstPositivePrice(...values) {
  for (const value of values) {
    if (value === null || value === undefined || value === '') continue;
    const price = Number(value);
    if (Number.isFinite(price) && price > 0) return price;
  }
  return null;
}
function normaliseSearchRecord(record, channel) {
  if (!record || !(record.goodsId || record.id)) return null;
  const goodsId = String(record.goodsId || record.id);
  const positivePrice = value => value === null || value === undefined || value === '' ? null : (Number.isFinite(Number(value)) && Number(value) > 0 ? Number(value) : null);
  const price = positivePrice(record.price);
  const discountPrice = positivePrice(record.discountPrice);
  const rawImages = [record.image, record.mainImage, record.imageUrl, record.picUrl, record.imgUrl, ...(Array.isArray(record.images) ? record.images : [])];
  const images = [...new Set(rawImages.map(value => typeof value === 'string' ? value : value?.url || value?.src || value?.image || '').map(value => cleanText(value, 2000)).filter(Boolean))].slice(0, 12);
  const candidateUrl = cleanText(record.url || record.detailUrl || record.detail_url || '', 2000);
  let sourceUrl = '';
  if (candidateUrl) {
    try {
      const parsed = new URL(candidateUrl);
      const host = parsed.hostname.toLowerCase().replace(/^www\./, '');
      if (parsed.protocol === 'https:' && ['1688.com', 'taobao.com', 'tmall.com'].some(domain => host === domain || host.endsWith(`.${domain}`))) sourceUrl = parsed.href;
    } catch (_) {}
  }
  if (!sourceUrl) sourceUrl = channel === 2
    ? `https://item.taobao.com/item.htm?id=${encodeURIComponent(goodsId)}`
    : `https://detail.1688.com/offer/${encodeURIComponent(goodsId)}.html`;
  return {
    goodsId,
    title: cleanText(record.title || record.titleEn || record.name || ''),
    image: images[0] || '',
    images,
    url: sourceUrl,
    sourceUrl,
    priceCNY: price,
    priceCurrency: Number.isFinite(Number(record.priceCurrency)) ? Number(record.priceCurrency) : null,
    discountPriceCNY: discountPrice,
    priceMinCNY: positivePrice(record.priceMinCNY),
    priceMaxCNY: positivePrice(record.priceMaxCNY),
    stock: normaliseStock(record.inventory ?? record.stock),
    store: channel === 2 ? 'taobao' : '1688', channel,
    monthSold: Number(record.monthSold) || 0, goodsLabelType: record.goodsLabelType ?? null
  };
}
function normalisePage(payload, requestedPage, pageSize) {
  const page = payload?.page && typeof payload.page === 'object' ? payload.page : {};
  const data = payload?.data || {};
  return {
    current: Math.max(1, Number(page.current ?? data.current ?? requestedPage) || requestedPage),
    pageSize: Math.max(1, Number(page.pageSize ?? data.size ?? pageSize) || pageSize),
    pages: Math.max(1, Number(page.pages ?? data.pages ?? 1) || 1),
    total: Math.max(0, Number(page.total ?? data.total ?? 0) || 0)
  };
}
function normaliseItem(payload, channel, fallbackUrl = '', fallbackGoodsId = '') {
  const data = payload?.data?.product || payload?.data || payload?.product || payload || {};
  const rawSkus = Array.isArray(data.skuList) ? data.skuList.slice(0, 400) : [];
  const properties = Array.isArray(data.properties) ? data.properties.slice(0, 100) : [];
  const propertyValue = (property, valueId) => {
    const found = (property.valuesList || property.valueList || []).find(item => String(item.valueId ?? item.id ?? '') === String(valueId));
    return found?.valueNameEn || found?.valueName || found?.name || String(valueId);
  };
  const variants = rawSkus.map(sku => {
    const specs = {};
    for (const key of Array.isArray(sku.valueIds) ? sku.valueIds : []) {
      const [propId, valueId] = String(key).split(':');
      const property = properties.find(item => String(item.propId ?? '') === propId);
      if (property) specs[property.propNameEn || property.propName || propId] = propertyValue(property, valueId);
    }
    const embedded = sku.variantSpecs ?? sku.attributes ?? sku.axes ?? sku.properties ?? sku.props;
    if (embedded && typeof embedded === 'object') {
      const entries = Array.isArray(embedded)
        ? embedded.map(item => [item?.name || item?.label || item?.key, item?.value || item?.text || item?.val])
        : Object.entries(embedded);
      for (const [name, value] of entries) if (name && value != null && String(value).trim()) specs[String(name)] = String(value?.value ?? value?.name ?? value).trim();
    }
    return { ...sku, variantSpecs: specs, image: sku.imgUrl || sku.image || '', stock: sku.stock ?? sku.inventory ?? null };
  });
  const valuesFor = pattern => properties.filter(property => pattern.test(`${property.propName || ''} ${property.propNameEn || ''}`)).flatMap(property => (property.valuesList || property.valueList || []).map(value => typeof value === 'object' ? value.valueNameEn || value.valueName || value.name : value).filter(Boolean)).slice(0, 40);
  const skuPrices = rawSkus.map(sku => firstPositivePrice(sku.discountPrice, sku.price, sku.priceCNY, sku.unitPrice)).filter(price => price !== null);
  const uniqueSkuPrices = [...new Set(skuPrices.map(price => Number(price.toFixed(4))))];
  const listedPrice = firstPositivePrice(data.price, data.priceCNY, data.salePrice);
  const priceMinCNY = uniqueSkuPrices.length ? Math.min(...uniqueSkuPrices) : null;
  const priceMaxCNY = uniqueSkuPrices.length ? Math.max(...uniqueSkuPrices) : null;
  const priceVariesBySku = uniqueSkuPrices.length > 1;
  const priceCNY = priceVariesBySku ? null : listedPrice ?? (uniqueSkuPrices.length === 1 ? uniqueSkuPrices[0] : null);
  const images = Array.isArray(data.images) ? data.images.filter(Boolean).map(String).slice(0, 20) : [];
  const image = String(data.image || data.mainImage || data.picUrl || images[0] || '');
  if (image && !images.includes(image)) images.unshift(image);
  const sourceUrl = cleanText(payload?.sourceUrl || data.detailUrl || data.sourceUrl || data.url || fallbackUrl || '', 2000);
  const goodsId = cleanText(data.goodsId || payload?.goodsId || fallbackGoodsId || goodsIdFromItemUrl(sourceUrl), 300);
  const name = cleanText(data.titleEn || data.title || data.name || '', 200);
  if (!goodsId || (!sourceUrl && !fallbackGoodsId)) throw Object.assign(new Error('لم تُرجع UAD Stars معرّف المنتج أو رابطه.'), { status: 502, code: 'invalid_item_identity' });
  let sourceHost = '';
  try { sourceHost = new URL(sourceUrl).hostname.toLowerCase(); } catch (_) {}
  const store = channel === 3 ? 'weidian' : channel === 2 ? (sourceHost === 'tmall.com' || sourceHost.endsWith('.tmall.com') ? 'tmall' : 'taobao') : '1688';
  const specs = Array.isArray(data.propertiesVOList) ? data.propertiesVOList.slice(0, 100).map(property => {
    const label = property.propNameEn && property.propName && property.propNameEn !== property.propName ? `${property.propNameEn} (${property.propName})` : property.propNameEn || property.propName || property.name || '';
    const value = property.valueNameEn && property.valueName && property.valueNameEn !== property.valueName ? `${property.valueNameEn} (${property.valueName})` : property.valueNameEn || property.valueName || property.value || '';
    return label && value ? `${label}: ${value}` : '';
  }).filter(Boolean).join('\n') : '';
  const description = typeof data.description === 'string' ? data.description : '';
  const deliveryPrice = data.deliveryPrice == null || data.deliveryPrice === '' ? null : Number(data.deliveryPrice);
  const salesVolume = data.salesVolume == null || data.salesVolume === '' ? null : Number(data.salesVolume);
  const originalProduct = {
    uadStars: true, goodsId, channel, sourceUrl,
    title: cleanText(data.title || data.name || '', 500),
    titleEn: cleanText(data.titleEn || '', 500),
    shopId: cleanText(data.shopId || '', 200),
    shopName: cleanText(data.shopName || '', 200),
    shopNameEn: cleanText(data.shopNameEn || '', 200),
    salesVolume: Number.isFinite(salesVolume) ? salesVolume : null,
    stock: normaliseStock(data.stock ?? data.inventory),
    deliveryPrice: Number.isFinite(deliveryPrice) && deliveryPrice >= 0 ? deliveryPrice : null,
    deliveryPriceCurrency: cleanText(data.deliveryPriceCurrency || '', 20) || null,
    supportReturns: data.supportReturns ?? null,
    goodsLabelType: data.goodsLabelType ?? null,
    showSizeGuide: data.showSizeGuide ?? null,
    categoryName: cleanText(data.categoryName || '', 200),
    properties,
    propertiesVOList: Array.isArray(data.propertiesVOList) ? data.propertiesVOList.slice(0, 100) : [],
    skuList: rawSkus
  };
  return {
    id: goodsId, goodsId, name,
    description: cleanText(data.title || (description ? description.replace(/<[^>]*>/g, ' ') : name), 1000),
    descriptionHtml: description.slice(0, 40000), specifications: specs,
    priceCNY, priceMinCNY, priceMaxCNY, priceVariesBySku, sourcePriceCNY: priceVariesBySku ? null : priceCNY, currency: 'CNY', image, images, url: sourceUrl, sourceUrl,
    store, category: cleanText(data.categoryName || 'منتجات مستوردة', 100),
    stock: normaliseStock(data.stock ?? data.inventory), salesVolume: originalProduct.salesVolume,
    minOrderQuantity: Math.max(1, Number(data.minBuyCount ?? data.minOrderQuantity ?? 1) || 1),
    deliveryPrice: originalProduct.deliveryPrice, deliveryPriceCurrency: originalProduct.deliveryPriceCurrency,
    supportReturns: originalProduct.supportReturns, shopId: originalProduct.shopId, shopName: originalProduct.shopNameEn || originalProduct.shopName,
    colors: valuesFor(/color|colour|颜色|顏色|لون/i), sizes: valuesFor(/size|尺码|尺寸|المقاس|مقاس/i),
    skuDetails: { variants },
    originalProduct,
    translation: { titleEn: cleanText(data.titleEn || '', 500) }, importedAt: Date.now(), uadDetailsLoaded: true
  };
}
function normaliseRecords(payload, channel) {
  const records = payload?.data?.records;
  if (!Array.isArray(records)) throw Object.assign(new Error('UAD returned an invalid product list.'), { status: 502 });
  return records.map(row => normaliseSearchRecord(row, channel)).filter(Boolean);
}
function searchPageSize(value) { const n = Number(value ?? 20); if (!Number.isInteger(n) || n < 1 || n > 60) throw Object.assign(new Error('حجم الصفحة يجب أن يكون بين 1 و60.'), { status: 400 }); return n; }
function requestedPage(value) { const n = Number(value ?? 1); if (!Number.isInteger(n) || n < 1 || n > 100) throw Object.assign(new Error('رقم الصفحة يجب أن يكون بين 1 و100.'), { status: 400 }); return n; }
async function hashKey(text) { const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text)); return [...new Uint8Array(digest)].map(x => x.toString(16).padStart(2, '0')).join(''); }
function base64ImageBytes(image) { const value = String(image || '').split(',').pop().replace(/\s/g, ''); const padding = value.endsWith('==') ? 2 : value.endsWith('=') ? 1 : 0; return Math.max(0, Math.floor(value.length * 3 / 4) - padding); }
function cacheBinding(env) { return env.UAD_CACHE || env.CACHE || null; }
async function cachedUad(env, key, ttl, units, uid, loader) {
  const kv = cacheBinding(env); const day = new Date().toISOString().slice(0, 10); const dailyKey = 'uad:daily:' + day;
  if (kv) {
    let hit;
    try { hit = await kv.get(key, 'json'); }
    catch (_) { throw Object.assign(new Error('تعذر الوصول إلى كاش Cloudflare KV؛ لم يُرسل طلب إلى UAD.'), { status: 503, code: 'kv_unavailable' }); }
    if (hit?.payload?.__error) {
      try { await kv.delete(key); } catch (_) {}
    } else if (hit) {
      let dailyUsed = Number(hit.dailyUsed || 0);
      try { dailyUsed = Number(await kv.get(dailyKey) || dailyUsed); } catch (_) {}
      return { payload: hit.payload, cached: true, dailyUsed };
    }
  }
  // Never retain Promises in module-global state: concurrent Cloudflare Worker
  // requests cannot safely settle promises created by an already-finished request.
  let dailyUsed = 0; let current = 0;
  if (kv) {
    try { current = Number(await kv.get(dailyKey) || 0); }
    catch (_) { throw Object.assign(new Error('تعذر قراءة عداد الاستهلاك من KV؛ لم يُرسل طلب إلى UAD.'), { status: 503, code: 'kv_unavailable' }); }
  }
  enforceUserRateLimit(uid, units);
  try {
    const payload = await loader();
    const reportedUnits = Number(payload?.usage?.units);
    const chargedUnits = Number.isFinite(reportedUnits) && reportedUnits >= 0 ? reportedUnits : units;
    dailyUsed = kv ? current + chargedUnits : 0;
    if (kv) {
      try {
        await kv.put(dailyKey, String(dailyUsed), { expirationTtl: 48 * 60 * 60 });
        await kv.put(key, JSON.stringify({ payload, dailyUsed }), { expirationTtl: ttl });
      } catch (error) { console.error(JSON.stringify({ action: 'cache_write', error: cleanText(error?.message, 160) })); }
    }
    return { payload, cached: false, dailyUsed };
  } catch (error) {
    const reportedUnits = Number(error?.usage?.units);
    const chargedUnits = Number.isFinite(reportedUnits) && reportedUnits >= 0 ? reportedUnits : [404, 502, 504].includes(error.status) ? units : 0;
    dailyUsed = kv ? current + chargedUnits : 0;
    if (kv && chargedUnits > 0) {
      try { await kv.put(dailyKey, String(dailyUsed), { expirationTtl: 48 * 60 * 60 }); } catch (_) {}
    }
    error.dailyUsed = dailyUsed;
    throw error;
  }
}
function normaliseItemForApp(payload, channel, fallbackUrl = '', fallbackGoodsId = '') { const product = normaliseItem(payload, channel, fallbackUrl, fallbackGoodsId); return { id: product.id, goodsId: product.goodsId, name: product.name, nameEn: product.translation?.titleEn || product.name, originalTitle: product.originalProduct?.title || '', descriptionText: product.description, descriptionHtml: product.descriptionHtml, specifications: product.specifications, images: product.images, image: product.image, priceCNY: product.priceCNY, priceMinCNY: product.priceMinCNY, priceMaxCNY: product.priceMaxCNY, priceVariesBySku: product.priceVariesBySku, sourcePriceCNY: product.sourcePriceCNY, stock: product.stock, salesVolume: product.salesVolume, minOrderQuantity: product.minOrderQuantity, deliveryPrice: product.deliveryPrice, deliveryPriceCurrency: product.deliveryPriceCurrency, supportReturns: product.supportReturns, shopId: product.shopId, shopName: product.shopName, skuList: product.originalProduct?.skuList || [], variantAxes: product.skuDetails?.variants || [], description: product.descriptionHtml || product.description, url: product.url, sourceUrl: product.sourceUrl, store: product.store, category: product.category, colors: product.colors, sizes: product.sizes, originalProduct: product.originalProduct, translation: product.translation, importedAt: product.importedAt, uadDetailsLoaded: true }; }
async function logRequest(env, action, cached, units, dailyUsed, details = {}) {
  const event = {
    traceId: details.traceId || crypto.randomUUID(), at: Date.now(), action,
    status: Number(details.status) || 200, responseMs: Number(details.responseMs) || 0,
    cached: Boolean(cached), units: Math.max(0, Number(units) || 0), dailyUsed: dailyUsed ?? null,
    providerRequestId: cleanText(details.providerRequestId || '', 100) || null,
    upstreamStatus: Number(details.upstreamStatus) || null,
    errorCode: cleanText(details.errorCode || '', 100) || null,
    internalReason: /^[a-z0-9_]{1,80}$/i.test(String(details.internalReason || '')) ? String(details.internalReason) : null,
    message: safeMonitorMessage(details.message || '') || null
  };
  console.log(JSON.stringify(event));
  const kv = cacheBinding(env);
  if (!kv) return event;
  try {
    const reverseTime = String(9_999_999_999_999 - event.at).padStart(13, '0');
    await kv.put(`uad:monitor:event:${reverseTime}:${event.traceId}`, JSON.stringify(event), { expirationTtl: 7 * 24 * 60 * 60 });
  } catch (_) {}
  return event;
}
function safeMonitorMessage(value) {
  return cleanText(value, 240)
    .replace(/cbk_[A-Za-z0-9._-]+/gi, '[مخفي]')
    .replace(/Bearer\s+\S+/gi, '[رمز مخفي]')
    .replace(/(?:api[_-]?key|access[_-]?token|secret)\s*[:=]\s*[^\s,;]+/gi, '[بيانات سرية مخفية]')
    .replace(/https?:\/\/\S+/gi, '[رابط مخفي]');
}
async function readMonitorData(kv) {
  if (!kv) return { lastSuccess: null, lastError: null, events: [] };
  try {
    const listed = await kv.list({ prefix: 'uad:monitor:event:', limit: 40 });
    const keys = (listed?.keys || []).sort((a, b) => a.name.localeCompare(b.name));
    const events = (await Promise.all(keys.map(key => kv.get(key.name, 'json')))).filter(Boolean);
    const lastSuccess = events.find(event => event.status < 400 && !event.cached && ['item', 'search', 'imageSearch'].includes(event.action)) || null;
    const lastError = events.find(event => event.status >= 400 && ['item', 'search', 'imageSearch'].includes(event.action)) || null;
    return { lastSuccess, lastError, events: events.slice(0, 20) };
  } catch (_) { return { lastSuccess: null, lastError: null, events: [], unavailable: true }; }
}
function normaliseItemForSync(payload, channel) {
  const data = payload?.data?.product || payload?.data || payload?.product || {};
  const rawSkus = Array.isArray(data.skuList) ? data.skuList : [];
  const skuPrices = rawSkus.map(sku => firstPositivePrice(sku.discountPrice, sku.price, sku.priceCNY, sku.unitPrice)).filter(price => price !== null);
  const uniqueSkuPrices = [...new Set(skuPrices.map(price => Number(price.toFixed(4))))];
  const listedPrice = firstPositivePrice(data.price, data.priceCNY, data.salePrice);
  const priceVariesBySku = uniqueSkuPrices.length > 1;
  const priceCNY = priceVariesBySku ? null : listedPrice ?? (uniqueSkuPrices.length === 1 ? uniqueSkuPrices[0] : null);
  const images = Array.isArray(data.images) ? [...new Set(data.images.filter(value => typeof value === 'string' && value.trim()).map(value => value.trim()))].slice(0, 30) : [];
  const image = String(data.image || data.mainImage || data.picUrl || images[0] || '').trim();
  if (image && !images.includes(image)) images.unshift(image);
  const stock = normaliseStock(data.stock ?? data.inventory);
  const name = cleanText(data.titleEn || data.title || data.name || '', 200);
  const sourceUrl = cleanText(payload?.sourceUrl || data.detailUrl || data.sourceUrl || data.url || '', 2000);
  if (!name && priceCNY === null && !image && stock === null && !rawSkus.length) throw Object.assign(new Error('UAD returned no usable product fields.'), { status: 502, code: 'invalid_item_response' });
  const properties = Array.isArray(data.properties) ? data.properties : [];
  const description = typeof data.description === 'string' ? data.description : '';
  return {
    id: String(data.goodsId || payload?.goodsId || ''),
    ...(name ? { name } : {}), ...(priceCNY !== null ? { priceCNY } : {}),
    ...(uniqueSkuPrices.length ? { priceMinCNY: Math.min(...uniqueSkuPrices), priceMaxCNY: Math.max(...uniqueSkuPrices), priceVariesBySku } : {}),
    ...(image ? { image } : {}), ...(images.length ? { images } : {}),
    ...(stock !== null ? { stock } : {}),
    ...(description ? { description: cleanText(description.replace(/<[^>]*>/g, ' '), 5000), descriptionHtml: description.slice(0, 40000) } : {}),
    ...(sourceUrl ? { sourceUrl } : {}),
    ...(Number(data.minBuyCount) >= 1 ? { minOrderQuantity: Number(data.minBuyCount) } : {}),
    ...(rawSkus.length ? { skuDetails: { variants: rawSkus.slice(0, 400) } } : {}),
    ...(properties.length ? { originalProduct: { goodsId: String(data.goodsId || ''), channel, properties: properties.slice(0, 100), skuList: rawSkus.slice(0, 400) } } : {})
  };
}

export default {
  async fetch(request, env) {
    const requestOrigin = request.headers.get('origin');
    const responseOrigin = requestOrigin && ALLOWED_ORIGINS.has(requestOrigin) ? requestOrigin : PRIMARY_ORIGIN;
    if (requestOrigin && !ALLOWED_ORIGINS.has(requestOrigin)) return responseJson({ error: 'origin_not_allowed' }, 403, responseOrigin);
    if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: { 'access-control-allow-origin': responseOrigin, 'access-control-allow-headers': 'content-type, authorization', 'access-control-allow-methods': 'POST, OPTIONS', 'access-control-max-age': '86400', vary: 'Origin' } });
    if (request.method !== 'POST') return responseJson({ error: 'method_not_allowed' }, 405);
    const traceId = crypto.randomUUID();
    const requestStartedAt = Date.now();
    const claims = await verifyFirebaseToken(request);
    if (!claims) return responseJson({ error: 'unauthorized', message: 'سجل الدخول بحسابك لاستخدام بحث المنتجات.' }, 401);
    let action = '';
    try {
      const input = await readJsonBodyLimited(request);
      action = String(input.action || '');
      if (['status', 'test', 'monitor', 'prefill', 'syncItem'].includes(action)) {
        const admin = await isAdmin(request, claims);
        if (admin === null) return responseJson({ error: 'admin_check_unavailable', message: 'تعذر التحقق من صلاحية المدير في Firebase؛ لم يتم تنفيذ العملية.' }, 503);
        if (!admin) return responseJson({ error: 'admin_required', message: 'هذه العملية متاحة للمدير فقط.' }, 403);
      }
      if (action === 'status' || action === 'test' || action === 'monitor') {
        const configured = Boolean(env.UAD_API_KEY); const kv = cacheBinding(env); let cacheHealthy = false;
        let dailyUsed = null;
        if (kv) {
          const probe = `uad:health:${crypto.randomUUID()}`;
          try { await kv.put(probe, 'ok', { expirationTtl: 60 }); cacheHealthy = (await kv.get(probe)) === 'ok'; await kv.delete(probe); } catch (_) { try { await kv.delete(probe); } catch (_) {} }
          try { dailyUsed = Number(await kv.get(`uad:daily:${new Date().toISOString().slice(0, 10)}`) || 0); } catch (_) {}
        }
        await logRequest(env, action, true, 0, dailyUsed, { traceId, responseMs: Date.now() - requestStartedAt, status: 200 });
        const monitor = action === 'monitor' ? await readMonitorData(kv) : undefined;
        return responseJson({ ok: true, traceId, responseMs: Date.now() - requestStartedAt, configured, cacheConfigured: Boolean(kv), cacheHealthy, message: configured ? 'تم فحص الإعدادات؛ لم يتم إرسال طلب إلى UAD.' : 'مفتاح الخدمة غير مضبوط؛ لم يتم إرسال طلب إلى UAD.', usage: { units: 0, dailyUsed }, ...(monitor ? { backend: { status: 'ok', checkedAt: Date.now() }, worker: { status: 'ok', checkedAt: Date.now() }, monitor } : {}) });
      }
      if (action === 'prefill') {
        const kv = cacheBinding(env);
        if (!kv) return responseJson({ error: 'kv_required', message: 'لا يمكن تسخين الكاش قبل ربط UAD_CACHE.' }, 503);
        const rawKeywords = Array.isArray(input.keywords) ? input.keywords : String(input.keywords || '').split(/[\n,،]+/);
        const keywords = [...new Set(rawKeywords.map(value => cleanText(value, 100)).filter(value => value.length >= 2))];
        const channels = [...new Set((Array.isArray(input.channels) ? input.channels : [input.channel ?? 1]).map(channelNumber))];
        const pages = [...new Set((Array.isArray(input.pages) ? input.pages : [1]).map(requestedPage))];
        const pageSize = searchPageSize(input.pageSize);
        const tasks = keywords.flatMap(keyword => channels.flatMap(channel => pages.map(page => ({ keyword, channel, page, pageSize }))));
        if (!tasks.length || tasks.length > 6) return responseJson({ error: 'invalid_prefill', message: 'اختر من 1 إلى 6 صفحات بحث لتسخينها في كل دفعة.' }, 400);
        const cacheKeys = await Promise.all(tasks.map(async task => `uad:search:${await hashKey(JSON.stringify(['search', task.keyword, task.channel, task.page, task.pageSize]))}`));
        let cachedPages = 0;
        try { for (const key of cacheKeys) if (await kv.get(key, 'json')) cachedPages++; }
        catch (_) { return responseJson({ error: 'kv_unavailable', message: 'تعذر فحص مساحة KV؛ لم يُرسل طلب إلى UAD.' }, 503); }
        const uncachedPages = tasks.length - cachedPages; const estimateUnits = uncachedPages * 3;
        const current = Number(await kv.get(`uad:daily:${new Date().toISOString().slice(0, 10)}`) || 0);
        if (input.confirm !== true) return responseJson({ ok: true, confirmed: false, tasks: tasks.length, cachedPages, uncachedPages, estimateUnits, dailyUsed: current, message: 'هذا تقدير فقط ولم يتم إرسال طلب إلى UAD. لا يفرض Worker حداً يومياً للوحدات.' });
        if (Number(input.expectedUnits) !== estimateUnits) return responseJson({ error: 'prefill_estimate_changed', confirmed: false, tasks: tasks.length, cachedPages, uncachedPages, estimateUnits, dailyUsed: current, message: 'تغيرت حالة الكاش منذ التقدير. راجع عدد الوحدات وأكّد من جديد.' }, 409);
        let filled = 0; let cacheHits = 0; let units = 0; const failures = [];
        for (const [index, task] of tasks.entries()) {
          try {
            const result = await cachedUad(env, cacheKeys[index], CACHE_SEARCH_TTL, 3, String(claims.sub), () => callUad('/search', task, env));
            if (result.payload.__error) throw Object.assign(new Error(result.payload.__error.message), result.payload.__error);
            filled++; if (result.cached) cacheHits++; else units += 3;
          } catch (error) {
            failures.push({ keyword: task.keyword, channel: task.channel, page: task.page, error: error.code || `uad_${error.status || 502}`, message: cleanText(error.message, 220) });
            if (error.status === 429 || error.status === 503) break;
          }
        }
        const dailyUsed = Number(await kv.get(`uad:daily:${new Date().toISOString().slice(0, 10)}`) || current);
        await logRequest(env, action, cacheHits === tasks.length, units, dailyUsed, { traceId, responseMs: Date.now() - requestStartedAt, status: failures.length ? 207 : 200, errorCode: failures[0]?.error || null });
        return responseJson({ ok: true, traceId, responseMs: Date.now() - requestStartedAt, confirmed: true, tasks: tasks.length, filled, cacheHits, failures, cached: units === 0, usage: { units, dailyUsed } });
      }
      if (action === 'translate') {
        const texts = Array.isArray(input.texts) ? input.texts.slice(0, 30).map(value => cleanText(value, 800)) : [cleanText(input.text, 800)];
        if (texts.some(value => !value) || texts.reduce((sum, value) => sum + value.length, 0) > 12000) return responseJson({ error: 'invalid_translation', message: 'نص الترجمة غير صالح أو أطول من الحد المسموح.' }, 400);
        const translations = await translateTextsToArabic(texts, env, String(claims.sub));
        return responseJson({ translations, usage: { units: 0 }, message: 'ترجمة مستقلة؛ لم يتم إرسال أي طلب إلى UAD.' });
      }
      let channel = action === 'imageSearch' ? 2 : ['syncItem', 'item'].includes(action) ? itemChannelNumber(input.channel) : channelNumber(input.channel);
      if (action === 'item' && input.url) {
        try {
          const host = new URL(String(input.url)).hostname.toLowerCase().replace(/^www\./, '');
          if (host === '1688.com' || host.endsWith('.1688.com')) channel = 1;
          else if (host === 'taobao.com' || host.endsWith('.taobao.com') || host === 'tmall.com' || host.endsWith('.tmall.com')) channel = 2;
          else if (host === 'weidian.com' || host.endsWith('.weidian.com')) channel = 3;
        } catch (_) {}
      }
      if (action === 'syncItem') {
        if (!input.url && !input.goodsId) return responseJson({ error: 'invalid_item', message: 'رابط المنتج أو goodsId مطلوب.' }, 400);
        const url = input.url ? cleanText(input.url, 2000) : '';
        if (url) {
          let parsed;
          try { parsed = new URL(url); } catch (_) { return responseJson({ error: 'invalid_item_url', message: 'رابط المنتج غير صالح.' }, 400); }
          const host = parsed.hostname.toLowerCase().replace(/^www\./, '');
          if (parsed.protocol !== 'https:' || !['1688.com', 'taobao.com', 'tmall.com', 'weidian.com'].some(domain => host === domain || host.endsWith(`.${domain}`))) return responseJson({ error: 'unsupported_item_url', message: 'الرابط لازم يكون من 1688 أو تاوباو أو Tmall أو Weidian.' }, 400);
        }
        const goodsId = cleanText(input.goodsId, 300);
        if (!url && !/^[A-Za-z0-9_-]{1,100}$/.test(goodsId)) return responseJson({ error: 'invalid_item', message: 'معرّف المنتج غير صالح.' }, 400);
        const params = url ? { url } : { goodsId, channel };
        const key = `uad:sync-item:${await hashKey(JSON.stringify(['syncItem', url || goodsId, channel]))}`;
        const cached = await cachedUad(env, key, CACHE_SYNC_ITEM_TTL, 1, String(claims.sub), () => callUad('/item', params, env));
        if (cached.payload.__error) throw Object.assign(new Error(cached.payload.__error.message), cached.payload.__error, { cached: cached.cached, dailyUsed: cached.dailyUsed });
        const result = cached.payload;
        await logRequest(env, action, cached.cached, cached.cached ? 0 : 1, cached.dailyUsed, { traceId, providerRequestId: result.requestId, responseMs: Date.now() - requestStartedAt, status: 200, marketplace: channel === 2 ? 'taobao' : '1688' });
        return responseJson({ requestId: result.requestId || null, traceId, responseMs: Date.now() - requestStartedAt, cached: cached.cached, usage: { ...(result.usage || {}), units: cached.cached ? 0 : 1, dailyUsed: cached.dailyUsed }, product: normaliseItemForSync(result, channel) });
      }
      if (action === 'search') {
        const keyword = cleanText(input.keyword, 100);
        if (keyword.length < 2) return responseJson({ error: 'invalid_keyword', message: 'اكتب كلمتين على الأقل للبحث.' }, 400);
        const page = requestedPage(input.page);
        const pageSize = searchPageSize(input.pageSize);
        const key = `uad:search:${await hashKey(JSON.stringify(['search', keyword, channel, page, pageSize]))}`;
        const cached = await cachedUad(env, key, CACHE_SEARCH_TTL, 3, String(claims.sub), () => callUad('/search', { keyword, channel, page, pageSize }, env));
        if (cached.payload.__error) throw Object.assign(new Error(cached.payload.__error.message), cached.payload.__error, { cached: cached.cached, dailyUsed: cached.dailyUsed });
        const result = cached.payload; const records = normaliseRecords(result, channel).map(r => ({ goodsId:r.goodsId,title:r.title,image:r.image,images:r.images,priceCNY:r.priceCNY,discountPriceCNY:r.discountPriceCNY,priceMinCNY:r.priceMinCNY,priceMaxCNY:r.priceMaxCNY,monthSold:r.monthSold,stock:r.stock,channel:r.channel,url:r.url }));
        await logRequest(env, action, cached.cached, cached.cached ? 0 : 3, cached.dailyUsed, { traceId, providerRequestId: result.requestId, responseMs: Date.now() - requestStartedAt, status: 200, marketplace: channel === 2 ? 'taobao' : '1688' });
        return responseJson({ requestId: result.requestId || null, traceId, responseMs: Date.now() - requestStartedAt, cached: cached.cached, usage: { ...(result.usage || {}), units: cached.cached ? 0 : 3, dailyUsed: cached.dailyUsed }, page: normalisePage(result, page, pageSize), records });
      }
      if (action === 'imageSearch') {
        const imageId = cleanText(input.imageId, 200);
        const image = typeof input.image === 'string' ? input.image.trim() : '';
        if (!imageId && !image) return responseJson({ error: 'image_required', message: 'اختر صورة للبحث.' }, 400);
        if (image && base64ImageBytes(image) > 6 * 1024 * 1024) return responseJson({ error: 'image_too_large', message: 'حجم الصورة يتجاوز الحد الموثق تقريباً (6 ميغابايت). اختر صورة أصغر.' }, 413);
        const page = requestedPage(input.page);
        const pageSize = searchPageSize(input.pageSize);
        const params = { channel, page, pageSize };
        if (imageId) params.imageId = imageId; else params.image = image;
        const imageFingerprint = await hashKey(imageId ? `id:${imageId}` : `image:${image}`);
        const key = `uad:image:${await hashKey(JSON.stringify(['imageSearch', imageFingerprint, channel, page, pageSize]))}`;
        const cached = await cachedUad(env, key, CACHE_SEARCH_TTL, 5, String(claims.sub), () => callUad('/search/image', params, env));
        if (cached.payload.__error) throw Object.assign(new Error(cached.payload.__error.message), cached.payload.__error, { cached: cached.cached, dailyUsed: cached.dailyUsed });
        const result = cached.payload;
        await logRequest(env, action, cached.cached, cached.cached ? 0 : 5, cached.dailyUsed, { traceId, providerRequestId: result.requestId, responseMs: Date.now() - requestStartedAt, status: 200, marketplace: 'taobao' });
        return responseJson({ requestId: result.requestId || null, traceId, responseMs: Date.now() - requestStartedAt, cached: cached.cached, usage: { ...(result.usage || {}), units: cached.cached ? 0 : 5, dailyUsed: cached.dailyUsed }, imageId: result.imageId || imageId || null, page: normalisePage(result, page, pageSize), records: normaliseRecords(result, channel) });
      }
      if (action === 'item') {
        if (!input.url && !input.goodsId) throw itemLinkError('invalid_item', 'رابط المنتج أو معرّف المنتج مطلوب.', 400);
        const rawUrl = typeof input.url === 'string' ? input.url.slice(0, 4000).trim() : '';
        let url = '', expected1688OfferId = '', expectedTaobaoItemId = '';
        if (rawUrl) {
          url = extract1688UrlFromText(rawUrl) || extractTaobaoUrlFromText(rawUrl);
          if (!url) {
            try { url = new URL(rawUrl).href; }
            catch (_) {
              if (shareCodeFromText(rawUrl)) throw itemLinkError('share_code_requires_app_verification', 'رمز المشاركة وحده يتطلب التحقق داخل تطبيق 1688؛ الصق رابط QR أو رابط المنتج من رسالة المشاركة.', 400);
              throw itemLinkError('unsupported_share_format', 'صيغة المشاركة غير مدعومة؛ الصق رابط المنتج أو رسالة المشاركة التي تحتوي على رابط مختصر.', 400);
            }
          }
          let parsed;
          try { parsed = new URL(url); } catch (_) { throw itemLinkError('invalid_item_url', 'رابط المنتج غير صالح.', 400); }
          const host = parsed.hostname.toLowerCase().replace(/^www\./, '');
          if (host === 'qr.1688.com') {
            channel = 1;
            url = await resolve1688QrUrl(parsed.href);
            expected1688OfferId = goodsIdFromItemUrl(url);
          } else if (trusted1688Host(host)) {
            channel = 1;
            expected1688OfferId = offerIdFrom1688Url(parsed);
            if (!expected1688OfferId) throw itemLinkError('unsupported_share_format', 'رابط 1688 لا يحتوي على رقم عرض رقمي صالح.', 400);
            url = `https://detail.1688.com/offer/${expected1688OfferId}.html`;
          } else if (trustedTaobaoShortHost(host)) {
            channel = 2;
            url = await resolveTaobaoShortUrl(parsed.href);
            expectedTaobaoItemId = taobaoItemIdFromUrl(url);
            if (!expectedTaobaoItemId) throw itemLinkError('taobao_product_not_found', 'لم نعثر على معرّف منتج Taobao صالح في وجهة الرابط المختصر.', 404);
          } else if (trustedTaobaoProductHost(host)) {
            channel = 2;
            expectedTaobaoItemId = taobaoItemIdFromUrl(parsed);
            url = parsed.href;
          } else if (parsed.protocol !== 'https:' || !['weidian.com'].some(domain => host === domain || host.endsWith(`.${domain}`))) {
            throw itemLinkError('unsupported_item_url', 'الرابط لازم يكون من 1688 أو Taobao أو Tmall أو Weidian.', 400);
          } else channel = 3;
        }
        const suppliedGoodsId = cleanText(input.goodsId, 300);
        const goodsId = expected1688OfferId || expectedTaobaoItemId || suppliedGoodsId || goodsIdFromItemUrl(url);
        if (channel === 1 && !/^[0-9]{6,30}$/.test(goodsId)) throw itemLinkError('invalid_item', 'معرّف عرض 1688 يجب أن يكون رقمياً وصالحاً.', 400);
        if (!url && !/^[A-Za-z0-9_-]{1,100}$/.test(goodsId)) throw itemLinkError('invalid_item', 'رابط المنتج أو معرّف المنتج غير صالح.', 400);
        const params = url ? { url } : { goodsId, channel };
        const key = `uad:item:${await hashKey(JSON.stringify(['item', url || goodsId, channel]))}`;
        const cached = await cachedUad(env, key, CACHE_ITEM_TTL, 1, String(claims.sub), () => callUad('/item', params, env));
        if (cached.payload.__error) throw Object.assign(new Error(cached.payload.__error.message), cached.payload.__error, { cached: cached.cached, dailyUsed: cached.dailyUsed });
        const result = cached.payload;
        if (expected1688OfferId) {
          const returned = result?.data?.product || result?.data || result?.product || {};
          const returnedGoodsId = cleanText(returned.goodsId || returned.id || '', 300);
          const returnedUrl = returned.detailUrl || returned.sourceUrl || returned.url || result.sourceUrl || '';
          const returnedUrlId = returnedUrl ? goodsIdFromItemUrl(returnedUrl) : '';
          if (!returnedGoodsId && !returnedUrlId) {
            const unverified = itemLinkError('item_identity_unverified', 'لم يُرجع مزود البيانات معرّف عرض يمكن التحقق منه؛ لم يتم استيراد المنتج.', 409, false);
            Object.assign(unverified, { requestId: result.requestId || null, cached: cached.cached, dailyUsed: cached.dailyUsed, usage: { units: cached.cached ? 0 : 1 } });
            throw unverified;
          }
          if ((returnedGoodsId && returnedGoodsId !== expected1688OfferId) || (returnedUrlId && returnedUrlId !== expected1688OfferId)) {
            const mismatch = itemLinkError('item_identity_mismatch', 'رفضنا استيراد المنتج لأن معرّفه الذي أعاده مزود البيانات لا يطابق عرض 1688 المطلوب.', 409, false);
            Object.assign(mismatch, { requestId: result.requestId || null, cached: cached.cached, dailyUsed: cached.dailyUsed, usage: { units: cached.cached ? 0 : 1 } });
            throw mismatch;
          }
        }
        if (expectedTaobaoItemId) {
          const returned = result?.data?.product || result?.data || result?.product || {};
          const returnedGoodsId = cleanText(returned.goodsId || returned.id || '', 300);
          const returnedUrl = returned.detailUrl || returned.sourceUrl || returned.url || result.sourceUrl || '';
          const returnedUrlId = returnedUrl ? taobaoItemIdFromUrl(returnedUrl) : '';
          if (!returnedGoodsId && !returnedUrlId) {
            const unverified = itemLinkError('item_identity_unverified', 'لم يُرجع مزود البيانات معرّف منتج Taobao يمكن التحقق منه؛ لم يتم استيراد المنتج.', 409, false);
            Object.assign(unverified, { requestId: result.requestId || null, cached: cached.cached, dailyUsed: cached.dailyUsed, usage: { units: cached.cached ? 0 : 1 } });
            throw unverified;
          }
          if ((returnedGoodsId && returnedGoodsId !== expectedTaobaoItemId) || (returnedUrlId && returnedUrlId !== expectedTaobaoItemId)) {
            const mismatch = itemLinkError('item_identity_mismatch', 'رفضنا استيراد المنتج لأن معرّفه الذي أعاده مزود البيانات لا يطابق منتج Taobao المطلوب.', 409, false);
            Object.assign(mismatch, { requestId: result.requestId || null, cached: cached.cached, dailyUsed: cached.dailyUsed, usage: { units: cached.cached ? 0 : 1 } });
            throw mismatch;
          }
        }
        let product;
        try { product = normaliseItemForApp(result, channel, url || canonicalUadItemUrl(goodsId, channel), goodsId); }
        catch (error) { error.requestId ||= result.requestId || null; throw error; }
        await logRequest(env, action, cached.cached, cached.cached ? 0 : 1, cached.dailyUsed, { traceId, providerRequestId: result.requestId, responseMs: Date.now() - requestStartedAt, status: 200, marketplace: product.store });
        return responseJson({ requestId: result.requestId || null, traceId, responseMs: Date.now() - requestStartedAt, cached: cached.cached, usage: { ...(result.usage || {}), units: cached.cached ? 0 : 1, dailyUsed: cached.dailyUsed }, product });
      }
      return responseJson({ error: 'unknown_action' }, 400);
    } catch (error) {
      const timeout = error?.name === 'TimeoutError' || error?.name === 'AbortError';
      const badJson = error?.name === 'SyntaxError' && !action;
      const status = badJson ? 400 : [400,401,402,403,404,409,413,429,503,504].includes(error.status) ? error.status : timeout ? 504 : 502;
      const messages = {401:'مفتاح UAD غير صالح أو غير مخوّل.',402:'رصيد/حد وحدات UAD غير كافٍ.',403:'صفحة المنتج تتطلب التحقق أو تسجيل الدخول عبر تطبيق 1688.',404:'لم يُعثر على المنتج أو النتيجة.',409:'تعذر التحقق من هوية المنتج؛ لم يتم استيراده.',429:'تجاوزت حد الطلبات المؤقت؛ حاول لاحقاً.',503:'تعذر الوصول إلى خدمة التخزين أو التحقق مؤقتاً؛ لم يُرسل الطلب إلى UAD عند فشل KV.',504:'انتهت مهلة الاتصال بمزود UAD. أعد المحاولة بعد قليل.',502:'أعاد مزود UAD خطأ أو بيانات غير مكتملة.'};
      const linkMessages = {invalid_taobao_short_url:'رابط Taobao المختصر غير صالح.',taobao_short_resolution_failed:'تعذر حل رابط Taobao المختصر؛ أعد المحاولة أو افتح الرابط في التطبيق.',taobao_product_not_found:'لم نعثر على منتج Taobao صالح في الرابط المختصر.',taobao_access_blocked:'Taobao طلب تحققاً داخل التطبيق؛ افتح الرابط هناك ثم أعد المحاولة.',share_code_requires_app_verification:'رمز المشاركة وحده يتطلب التحقق داخل تطبيق 1688؛ الصق رابط QR أو رابط المنتج من رسالة المشاركة.',unsupported_share_format:'صيغة المشاركة غير مدعومة؛ الصق رابط المنتج أو رسالة 1688 التي تحتوي على رابط QR.',qr_access_blocked:'منع 1688 فتح صفحة المشاركة آلياً؛ افتح الرابط من تطبيق 1688 ثم أعد المحاولة.',qr_resolution_failed:'تعذر حل رابط 1688 القصير؛ أعد المحاولة أو الصق الرابط المباشر.',qr_product_not_found:'لم نعثر على رقم عرض 1688 صالح داخل رابط المشاركة؛ تأكد من أن الرابط كامل وغير منتهي.',product_unavailable:'رابط المشاركة أو المنتج لم يعد متاحاً على 1688.',product_requires_authentication:'الرابط يتطلب تسجيل الدخول أو التحقق داخل تطبيق المتجر؛ افتحه في التطبيق ثم أعد المحاولة.',item_identity_mismatch:'رفضنا استيراد المنتج لأن معرّفه الذي أعاده مزود البيانات لا يطابق عرض 1688 المطلوب.',item_identity_unverified:'لم يُرجع مزود البيانات معرّف عرض يمكن التحقق منه؛ لم يتم استيراد المنتج.'};
      const cachedError = Boolean(error.cached); const errorUnits = error.uadNotCalled ? 0 : cachedError ? 0 : Number(error.usage?.units) || ([404,502,504].includes(status) ? (action === 'search' ? 3 : action === 'imageSearch' ? 5 : 1) : 0);
      await logRequest(env, action || 'invalid_request', cachedError, errorUnits, error.dailyUsed ?? null, { traceId, responseMs: Date.now() - requestStartedAt, status, upstreamStatus: error.status, providerRequestId: error.requestId, errorCode: badJson ? 'invalid_json' : error.code || `uad_${status}`, internalReason: error.internalReason, message: badJson ? 'صيغة JSON للطلب غير صالحة.' : error.message });
      const providerMessage = cleanText(error.message || '', 220);
      const message = badJson ? 'صيغة JSON للطلب غير صالحة.' : linkMessages[error.code] || (error.code === 'uad_secret_missing' ? providerMessage : status === 502 && providerMessage ? `خطأ من UAD: ${providerMessage}` : messages[status] || providerMessage || 'تعذر الاتصال بخدمة UAD Stars.');
      return responseJson({ error: badJson ? 'invalid_json' : error.code || `uad_${status}`, cached: cachedError, message, requestId: error.requestId || null, traceId, responseMs: Date.now() - requestStartedAt, upstreamStatus: error.status || null, usage: { ...(error.usage || {}), units: errorUnits, dailyUsed: error.dailyUsed ?? null } }, status);
    }
  }
};

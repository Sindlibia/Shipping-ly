const ALLOWED_ORIGIN = 'https://sindlibia.github.io';
const FIREBASE_PROJECT_ID = 'air-and-sea-freight-bill';
const ADMIN_EMAIL = 'waleedabodia1994@gmail.com';
const UAD_BASE = 'https://services.uadstars.com/api/v2';
const FIREBASE_JWKS_URL = 'https://www.googleapis.com/service_accounts/v1/jwk/securetoken@system.gserviceaccount.com';
let jwksCache = { expiresAt: 0, keys: [] };

function responseJson(data, status = 200, origin = ALLOWED_ORIGIN) {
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
async function isAuthorized(request) {
  const authorization = request.headers.get('authorization') || '';
  if (!authorization.startsWith('Bearer ')) return false;
  try {
    const token = authorization.slice(7);
    const parts = token.split('.');
    if (parts.length !== 3) return false;
    const header = decodeJsonPart(parts[0]);
    const claims = decodeJsonPart(parts[1]);
    const now = Math.floor(Date.now() / 1000);
    if (header.alg !== 'RS256' || !header.kid || claims.iss !== `https://securetoken.google.com/${FIREBASE_PROJECT_ID}` || claims.aud !== FIREBASE_PROJECT_ID || !claims.sub || claims.sub !== claims.user_id || claims.exp <= now || claims.iat > now || claims.auth_time > now) return false;
    const jwk = (await firebaseKeys()).find(key => key.kid === header.kid && key.kty === 'RSA' && key.alg === 'RS256');
    if (!jwk) return false;
    const publicKey = await crypto.subtle.importKey('jwk', jwk, { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' }, false, ['verify']);
    const valid = await crypto.subtle.verify('RSASSA-PKCS1-v1_5', publicKey, decodeBase64Url(parts[2]), new TextEncoder().encode(`${parts[0]}.${parts[1]}`));
    if (!valid) return false;
    return claims.admin === true || claims.role === 'admin' || (claims.email_verified === true && String(claims.email || '').toLowerCase() === ADMIN_EMAIL);
  } catch (_) { return false; }
}
function cleanText(value, max = 200) { return String(value ?? '').trim().slice(0, max); }
function channelNumber(value) { const valueText = String(value ?? '').toLowerCase(); return valueText === 'taobao' || valueText === '2' ? 2 : 1; }
async function callUad(path, params, env) {
  if (!env.UAD_API_KEY) throw new Error('UAD_API_KEY_NOT_CONFIGURED');
  const body = new URLSearchParams();
  for (const [key, value] of Object.entries(params || {})) if (value !== undefined && value !== null && value !== '') body.set(key, String(value));
  const upstream = await fetch(`${UAD_BASE}/${path}`, { method: 'POST', headers: { 'X-API-Key': env.UAD_API_KEY, 'content-type': 'application/x-www-form-urlencoded' }, body });
  let payload = {};
  try { payload = await upstream.json(); } catch (_) {}
  if (!upstream.ok || payload.ok === false) {
    const error = new Error(cleanText(payload.message || `UAD_HTTP_${upstream.status}`, 220));
    error.status = upstream.status;
    throw error;
  }
  return payload;
}
function normaliseSearchRecord(record, channel) {
  if (!record || !(record.goodsId || record.id)) return null;
  const price = Number(record.price);
  return { goodsId: String(record.goodsId || record.id), title: cleanText(record.title || record.titleEn || record.name || 'منتج بدون اسم'), image: cleanText(record.image || record.mainImage || record.picUrl || '', 2000), priceCNY: Number.isFinite(price) && price >= 0 ? price : null, priceUSD: Number.isFinite(Number(record.priceCurrency)) ? Number(record.priceCurrency) : null, stock: Number.isFinite(Number(record.inventory ?? record.stock)) ? Number(record.inventory ?? record.stock) : 0, store: channel === 2 ? 'taobao' : '1688', channel, monthSold: Number(record.monthSold) || 0 };
}
function normaliseItem(payload, channel) {
  const data = payload?.data?.product || payload?.data || payload?.product || payload || {};
  const skus = Array.isArray(data.skuList) ? data.skuList : [];
  const skuPrices = skus.map(sku => Number(sku.price)).filter(price => Number.isFinite(price) && price >= 0);
  const listedPrice = Number(data.price);
  const priceCNY = Number.isFinite(listedPrice) && listedPrice > 0 ? listedPrice : skuPrices.length ? Math.min(...skuPrices) : NaN;
  const images = Array.isArray(data.images) ? data.images.filter(Boolean).map(String).slice(0, 20) : [];
  const image = String(data.image || data.mainImage || data.picUrl || images[0] || '');
  if (image && !images.includes(image)) images.unshift(image);
  const sourceUrl = cleanText(data.detailUrl || data.sourceUrl || data.url || payload.sourceUrl || '', 2000);
  const name = cleanText(data.titleEn || data.title || data.name || '', 200);
  if (!name || !Number.isFinite(priceCNY) || priceCNY < 0 || !image || !sourceUrl) throw new Error('لم تُرجع UAD Stars اسماً وسعراً وصورة ورابطاً صالحاً للمنتج.');
  const store = channel === 2 ? 'taobao' : '1688';
  return { id: String(data.goodsId || payload.goodsId || Date.now()), name, description: cleanText(data.title || data.description?.replace(/<[^>]*>/g, ' ') || name, 1000), priceCNY, currency: 'CNY', image, images, url: sourceUrl, sourceUrl, store, category: cleanText(data.categoryName || 'منتجات مستوردة', 100), stock: Number.isFinite(Number(data.stock ?? data.inventory)) ? Number(data.stock ?? data.inventory) : 0, originalProduct: { uadStars: true, goodsId: String(data.goodsId || payload.goodsId || ''), channel, shopName: cleanText(data.shopName || '', 160), skuList: skus.slice(0, 100) }, translation: { titleEn: cleanText(data.titleEn || '', 200) }, importedAt: Date.now() };
}
export default {
  async fetch(request, env) {
    const requestOrigin = request.headers.get('origin');
    if (requestOrigin && requestOrigin !== ALLOWED_ORIGIN) return responseJson({ error: 'origin_not_allowed' }, 403, ALLOWED_ORIGIN);
    if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: { 'access-control-allow-origin': ALLOWED_ORIGIN, 'access-control-allow-headers': 'content-type, authorization', 'access-control-allow-methods': 'POST, OPTIONS', 'access-control-max-age': '86400', vary: 'Origin' } });
    if (request.method !== 'POST') return responseJson({ error: 'method_not_allowed' }, 405);
    if (!await isAuthorized(request)) return responseJson({ error: 'unauthorized' }, 401);
    try {
      const input = await request.json();
      const action = String(input.action || '');
      if (action === 'status') return responseJson({ ok: true, configured: Boolean(env.UAD_API_KEY) });
      if (action === 'test') {
        const result = await callUad('/search', { keyword: 'shoes', channel: channelNumber(input.channel), page: 1, pageSize: 1 }, env);
        return responseJson({ ok: true, configured: true, requestId: result.requestId || null, count: Array.isArray(result?.data?.records) ? result.data.records.length : 0, usage: result.usage || null });
      }
      const channel = channelNumber(input.channel);
      if (action === 'search') {
        const keyword = cleanText(input.keyword, 100);
        if (keyword.length < 2) return responseJson({ error: 'invalid_keyword', message: 'اكتب كلمتين على الأقل للبحث.' }, 400);
        const page = Math.min(100, Math.max(1, Number(input.page) || 1));
        const pageSize = Math.min(20, Math.max(1, Number(input.pageSize) || 10));
        const result = await callUad('/search', { keyword, channel, page, pageSize }, env);
        const records = result?.data?.records || result?.records || [];
        return responseJson({ requestId: result.requestId || null, page: result.page || page, usage: result.usage || null, records: (Array.isArray(records) ? records : []).map(row => normaliseSearchRecord(row, channel)).filter(Boolean) });
      }
      if (action === 'item') {
        const params = { channel };
        if (input.url) params.url = cleanText(input.url, 2000);
        else if (input.goodsId) params.goodsId = cleanText(input.goodsId, 300);
        else return responseJson({ error: 'invalid_item', message: 'رابط المنتج أو goodsId مطلوب.' }, 400);
        const result = await callUad('/item', params, env);
        return responseJson({ requestId: result.requestId || null, usage: result.usage || null, product: normaliseItem(result, channel) });
      }
      return responseJson({ error: 'unknown_action' }, 400);
    } catch (error) {
      const status = error.status === 401 ? 502 : error.status === 402 ? 402 : error.status === 429 ? 429 : 502;
      return responseJson({ error: 'upstream_error', message: cleanText(error.message || 'تعذر الاتصال بخدمة UAD Stars.', 240) }, status);
    }
  }
};

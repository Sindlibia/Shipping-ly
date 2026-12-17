const ALLOWED_ORIGIN = 'https://sindlibia.github.io';
const FIREBASE_PROJECT_ID = 'air-and-sea-freight-bill';
const ADMIN_EMAIL = 'waleedabodia1994@gmail.com';
const UAD_BASE = 'https://services.uadstars.com/api/v2';
const FIREBASE_JWKS_URL = 'https://www.googleapis.com/service_accounts/v1/jwk/securetoken@system.gserviceaccount.com';
const RATE_WINDOW_MS = 60 * 1000;
const RATE_LIMIT_UNITS = 20;
let jwksCache = { expiresAt: 0, keys: [] };
const userRateLimits = new Map();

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
function isAdmin(claims) {
  return claims?.admin === true || claims?.role === 'admin' || (claims?.email_verified === true && String(claims?.email || '').toLowerCase() === ADMIN_EMAIL);
}
function cleanText(value, max = 200) { return String(value ?? '').trim().slice(0, max); }
function channelNumber(value) {
  const channel = String(value ?? '').trim().toLowerCase();
  if (!channel || channel === '1688' || channel === '1') return 1;
  if (channel === 'taobao' || channel === 'tmall' || channel === '2') return 2;
  throw Object.assign(new Error('المنصة غير مدعومة. اختر 1688 أو تاوباو.'), { status: 400 });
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
    error.requestId = payload.requestId || null;
    error.usage = payload.usage || null;
    throw error;
  }
  return payload;
}
function normaliseSearchRecord(record, channel) {
  if (!record || !(record.goodsId || record.id)) return null;
  const goodsId = String(record.goodsId || record.id);
  const price = Number(record.price);
  const discountPrice = Number(record.discountPrice);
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
    title: cleanText(record.title || record.titleEn || record.name || 'منتج بدون اسم'),
    image: cleanText(record.image || record.mainImage || record.picUrl || '', 2000),
    url: sourceUrl,
    sourceUrl,
    priceCNY: Number.isFinite(price) && price >= 0 ? price : null,
    priceCurrency: Number.isFinite(Number(record.priceCurrency)) ? Number(record.priceCurrency) : null,
    discountPriceCNY: Number.isFinite(discountPrice) && discountPrice >= 0 ? discountPrice : null,
    stock: Number.isFinite(Number(record.inventory ?? record.stock)) ? Number(record.inventory ?? record.stock) : 0,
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
function normaliseItem(payload, channel) {
  const data = payload?.data?.product || payload?.data || payload?.product || payload || {};
  const rawSkus = Array.isArray(data.skuList) ? data.skuList : [];
  const properties = Array.isArray(data.properties) ? data.properties : [];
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
    return { ...sku, variantSpecs: specs, image: sku.imgUrl || sku.image || '', stock: sku.stock ?? sku.inventory ?? null };
  });
  const valuesFor = pattern => properties.filter(property => pattern.test(`${property.propName || ''} ${property.propNameEn || ''}`)).flatMap(property => (property.valuesList || property.valueList || []).map(value => value.valueNameEn || value.valueName || value.name).filter(Boolean)).slice(0, 40);
  const skuPrices = rawSkus.map(sku => Number(sku.discountPrice ?? sku.price)).filter(price => Number.isFinite(price) && price >= 0);
  const listedPrice = Number(data.price);
  const priceCNY = Number.isFinite(listedPrice) && listedPrice > 0 ? listedPrice : skuPrices.length ? Math.min(...skuPrices) : NaN;
  const images = Array.isArray(data.images) ? data.images.filter(Boolean).map(String).slice(0, 20) : [];
  const image = String(data.image || data.mainImage || data.picUrl || images[0] || '');
  if (image && !images.includes(image)) images.unshift(image);
  const sourceUrl = cleanText(payload?.sourceUrl || data.detailUrl || data.sourceUrl || data.url || '', 2000);
  const name = cleanText(data.titleEn || data.title || data.name || '', 200);
  if (!name || !Number.isFinite(priceCNY) || priceCNY < 0 || !image || !sourceUrl) throw new Error('لم تُرجع UAD Stars اسماً وسعراً وصورة ورابطاً صالحاً للمنتج.');
  const store = channel === 2 ? 'taobao' : '1688';
  const specs = Array.isArray(data.propertiesVOList) ? data.propertiesVOList.map(property => `${property.propName || property.name || ''}: ${property.valueName || property.value || ''}`).filter(value => !value.startsWith(': ')).join('\n') : '';
  const description = typeof data.description === 'string' ? data.description : '';
  return {
    id: String(data.goodsId || payload?.goodsId || Date.now()), name,
    description: cleanText(data.title || (description ? description.replace(/<[^>]*>/g, ' ') : name), 1000),
    descriptionHtml: description.slice(0, 40000), specifications: specs,
    priceCNY, sourcePriceCNY: priceCNY, currency: 'CNY', image, images, url: sourceUrl, sourceUrl,
    store, category: cleanText(data.categoryName || 'منتجات مستوردة', 100),
    stock: Number.isFinite(Number(data.stock ?? data.inventory)) ? Number(data.stock ?? data.inventory) : 0,
    minOrderQuantity: Math.max(1, Number(data.minBuyCount ?? data.minOrderQuantity ?? 1) || 1),
    colors: valuesFor(/color|colour|颜色|顏色|لون/i), sizes: valuesFor(/size|尺码|尺寸|المقاس|مقاس/i),
    skuDetails: { variants: variants.slice(0, 400) },
    originalProduct: { uadStars: true, goodsId: String(data.goodsId || payload?.goodsId || ''), channel, shopName: cleanText(data.shopNameEn || data.shopName || '', 160), properties: properties.slice(0, 100), skuList: rawSkus.slice(0, 400) },
    translation: { titleEn: cleanText(data.titleEn || '', 200) }, importedAt: Date.now(), uadDetailsLoaded: true
  };
}
function normaliseRecords(payload, channel) {
  const records = payload?.data?.records || payload?.records || [];
  return (Array.isArray(records) ? records : []).map(row => normaliseSearchRecord(row, channel)).filter(Boolean);
}
function searchPageSize(value) { return Math.min(60, Math.max(1, Number(value) || 20)); }
function requestedPage(value) { return Math.min(100, Math.max(1, Number(value) || 1)); }

export default {
  async fetch(request, env) {
    const requestOrigin = request.headers.get('origin');
    if (requestOrigin && requestOrigin !== ALLOWED_ORIGIN) return responseJson({ error: 'origin_not_allowed' }, 403, ALLOWED_ORIGIN);
    if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: { 'access-control-allow-origin': ALLOWED_ORIGIN, 'access-control-allow-headers': 'content-type, authorization', 'access-control-allow-methods': 'POST, OPTIONS', 'access-control-max-age': '86400', vary: 'Origin' } });
    if (request.method !== 'POST') return responseJson({ error: 'method_not_allowed' }, 405);
    const claims = await verifyFirebaseToken(request);
    if (!claims) return responseJson({ error: 'unauthorized', message: 'سجل الدخول بحسابك لاستخدام بحث المنتجات.' }, 401);
    try {
      const input = await request.json();
      const action = String(input.action || '');
      if (['status', 'test'].includes(action) && !isAdmin(claims)) return responseJson({ error: 'admin_required', message: 'هذه العملية متاحة للمدير فقط.' }, 403);
      if (action === 'status') return responseJson({ ok: true, configured: Boolean(env.UAD_API_KEY) });
      if (action === 'test') {
        const channel = channelNumber(input.channel);
        const result = await callUad('/search', { keyword: 'shoes', channel, page: 1, pageSize: 1 }, env);
        return responseJson({ ok: true, configured: true, requestId: result.requestId || null, count: normaliseRecords(result, channel).length, usage: result.usage || null });
      }
      const channel = channelNumber(input.channel);
      if (action === 'search') {
        const keyword = cleanText(input.keyword, 100);
        if (keyword.length < 2) return responseJson({ error: 'invalid_keyword', message: 'اكتب كلمتين على الأقل للبحث.' }, 400);
        const page = requestedPage(input.page);
        const pageSize = searchPageSize(input.pageSize);
        enforceUserRateLimit(String(claims.sub), 3);
        const result = await callUad('/search', { keyword, channel, page, pageSize }, env);
        return responseJson({ requestId: result.requestId || null, usage: result.usage || null, page: normalisePage(result, page, pageSize), records: (Array.isArray(result?.data?.records) ? result.data.records : []).map(row => normaliseSearchRecord(row, channel)).filter(Boolean) });
      }
      if (action === 'imageSearch') {
        const imageId = cleanText(input.imageId, 200);
        const image = typeof input.image === 'string' ? input.image.trim() : '';
        if (!imageId && !image) return responseJson({ error: 'image_required', message: 'اختر صورة للبحث.' }, 400);
        if (image.length > 6 * 1024 * 1024) return responseJson({ error: 'image_too_large', message: 'حجم الصورة المرسلة أكبر من الحد الموثق تقريباً (6 ميغابايت). اختر صورة أصغر.' }, 413);
        const page = requestedPage(input.page);
        const pageSize = searchPageSize(input.pageSize);
        enforceUserRateLimit(String(claims.sub), 5);
        const params = { channel, page, pageSize };
        if (imageId) params.imageId = imageId; else params.image = image;
        const result = await callUad('/search/image', params, env);
        return responseJson({ requestId: result.requestId || null, usage: result.usage || null, imageId: result.imageId || imageId || null, page: normalisePage(result, page, pageSize), records: normaliseRecords(result, channel) });
      }
      if (action === 'item') {
        if (!input.url && !input.goodsId) return responseJson({ error: 'invalid_item', message: 'رابط المنتج أو goodsId مطلوب.' }, 400);
        const url = input.url ? cleanText(input.url, 2000) : '';
        if (url) {
          let parsed;
          try { parsed = new URL(url); } catch (_) { return responseJson({ error: 'invalid_item_url', message: 'رابط المنتج غير صالح.' }, 400); }
          const host = parsed.hostname.toLowerCase().replace(/^www\./, '');
          if (parsed.protocol !== 'https:' || !['1688.com', 'taobao.com', 'tmall.com'].some(domain => host === domain || host.endsWith(`.${domain}`))) return responseJson({ error: 'unsupported_item_url', message: 'الرابط لازم يكون من 1688 أو تاوباو أو Tmall.' }, 400);
        }
        enforceUserRateLimit(String(claims.sub), 1);
        const params = { channel };
        if (url) params.url = url; else params.goodsId = cleanText(input.goodsId, 300);
        const result = await callUad('/item', params, env);
        return responseJson({ requestId: result.requestId || null, usage: result.usage || null, product: normaliseItem(result, channel) });
      }
      return responseJson({ error: 'unknown_action' }, 400);
    } catch (error) {
      const status = error.status === 400 ? 400 : error.status === 401 ? 502 : error.status === 402 ? 402 : error.status === 413 ? 413 : error.status === 429 ? 429 : 502;
      return responseJson({ error: error.status === 429 ? 'rate_limited' : 'upstream_error', message: cleanText(error.message || 'تعذر الاتصال بخدمة UAD Stars.', 240), requestId: error.requestId || null, usage: error.usage || null }, status);
    }
  }
};

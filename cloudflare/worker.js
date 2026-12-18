const ALLOWED_ORIGIN = 'https://sindlibia.github.io';
const FIREBASE_PROJECT_ID = 'air-and-sea-freight-bill';
const ADMIN_EMAIL = 'waleedabodia1994@gmail.com';
const UAD_BASE = 'https://services.uadstars.com/api/v2';
const FIREBASE_JWKS_URL = 'https://www.googleapis.com/service_accounts/v1/jwk/securetoken@system.gserviceaccount.com';
const RATE_WINDOW_MS = 60 * 1000;
const RATE_LIMIT_UNITS = 20;
const DEFAULT_DAILY_UNIT_LIMIT = 300;
const UAD_TIMEOUT_MS = 15_000;
const CACHE_SEARCH_TTL = 24 * 60 * 60;
const CACHE_ITEM_TTL = 7 * 24 * 60 * 60;
const CACHE_ERROR_TTL = 5 * 60;
const inFlight = new Map();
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
  const upstream = await fetch(`${UAD_BASE}/${path}`, { method: 'POST', headers: { 'X-API-Key': env.UAD_API_KEY, 'content-type': 'application/x-www-form-urlencoded' }, body, signal: AbortSignal.timeout(UAD_TIMEOUT_MS) });
  let payload = {};
  try { payload = await upstream.json(); } catch (_) {}
  if (!upstream.ok || payload.ok === false) {
    const error = new Error(cleanText(payload.message || `UAD_HTTP_${upstream.status}`, 220));
    error.status = upstream.status;
    error.requestId = payload.requestId || null;
    error.usage = payload.usage || null;
    throw error;
  }
  if (payload?.ok !== true || !payload.data || typeof payload.data !== 'object' || Array.isArray(payload.data)) {
    throw Object.assign(new Error('UAD returned an invalid response.'), { status: 502 });
  }
  return payload;
}
function normaliseStock(value) {
  if (value === null || value === undefined || value === '') return null;
  const stock = Number(value);
  return Number.isFinite(stock) && stock >= 0 ? stock : null;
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
    stock: normaliseStock(data.stock ?? data.inventory),
    minOrderQuantity: Math.max(1, Number(data.minBuyCount ?? data.minOrderQuantity ?? 1) || 1),
    colors: valuesFor(/color|colour|颜色|顏色|لون/i), sizes: valuesFor(/size|尺码|尺寸|المقاس|مقاس/i),
    skuDetails: { variants: variants.slice(0, 400) },
    originalProduct: { uadStars: true, goodsId: String(data.goodsId || payload?.goodsId || ''), channel, shopName: cleanText(data.shopNameEn || data.shopName || '', 160), properties: properties.slice(0, 100), skuList: rawSkus.slice(0, 400) },
    translation: { titleEn: cleanText(data.titleEn || '', 200) }, importedAt: Date.now(), uadDetailsLoaded: true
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
function cacheBinding(env) { return env.UAD_CACHE || env.CACHE || null; }
async function cachedUad(env, key, ttl, units, action, loader) {
  const kv = cacheBinding(env); const day = new Date().toISOString().slice(0, 10);
  if (kv) { const hit = await kv.get(key, 'json'); if (hit) return { payload: hit.payload, cached: true, dailyUsed: Number(hit.dailyUsed || 0) }; }
  if (inFlight.has(key)) return { ...(await inFlight.get(key)), cached: true };
  const promise = (async () => {
    let dailyUsed = 0;
    if (kv) { const dailyKey = `uad:daily:${day}`; const current = Number(await kv.get(dailyKey) || 0); const limit = Math.max(0, Number(env.UAD_DAILY_LIMIT) || DEFAULT_DAILY_UNIT_LIMIT); if (current + units > limit) throw Object.assign(new Error('تم بلوغ الحد اليومي لاستهلاك البحث. حاول غداً.'), { status: 429, code: 'daily_limit' }); }
    try { const payload = await loader(); dailyUsed = kv ? Number(await kv.get(`uad:daily:${day}`) || 0) + units : 0; if (kv) { await kv.put(`uad:daily:${day}`, String(dailyUsed), { expirationTtl: 48 * 60 * 60 }); await kv.put(key, JSON.stringify({ payload, dailyUsed }), { expirationTtl: ttl }); } return { payload, cached: false, dailyUsed }; }
    catch (error) { if (kv && [404, 502].includes(error.status)) await kv.put(key, JSON.stringify({ payload: { __error: { status: error.status, message: error.message, requestId: error.requestId || null } }, dailyUsed }), { expirationTtl: CACHE_ERROR_TTL }); throw error; }
  })();
  inFlight.set(key, promise); try { return await promise; } finally { inFlight.delete(key); }
}
function normaliseItemForApp(payload, channel) { const product = normaliseItem(payload, channel); return { id: product.id, name: product.name, nameEn: product.translation?.titleEn || product.name, images: product.images, priceCNY: product.priceCNY, minOrderQuantity: product.minOrderQuantity, skuList: product.originalProduct?.skuList || [], variantAxes: product.skuDetails?.variants || [], description: product.descriptionHtml || product.description, shopName: product.originalProduct?.shopName || '', url: product.url, store: product.store }; }
function logRequest(action, cached, units, dailyUsed) { console.log(JSON.stringify({ action, cached: Boolean(cached), units, dailyUsed })); }

export default {
  async fetch(request, env) {
    const requestOrigin = request.headers.get('origin');
    if (requestOrigin && requestOrigin !== ALLOWED_ORIGIN) return responseJson({ error: 'origin_not_allowed' }, 403, ALLOWED_ORIGIN);
    if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: { 'access-control-allow-origin': ALLOWED_ORIGIN, 'access-control-allow-headers': 'content-type, authorization', 'access-control-allow-methods': 'POST, OPTIONS', 'access-control-max-age': '86400', vary: 'Origin' } });
    if (request.method !== 'POST') return responseJson({ error: 'method_not_allowed' }, 405);
    const claims = await verifyFirebaseToken(request);
    if (!claims) return responseJson({ error: 'unauthorized', message: 'سجل الدخول بحسابك لاستخدام بحث المنتجات.' }, 401);
    let action = '';
    try {
      const input = await request.json();
      action = String(input.action || '');
      if (['status', 'test'].includes(action) && !isAdmin(claims)) return responseJson({ error: 'admin_required', message: 'هذه العملية متاحة للمدير فقط.' }, 403);
      if (action === 'status' || action === 'test') { const configured = Boolean(env.UAD_API_KEY); logRequest(action, true, 0, null); return responseJson({ ok: true, configured, message: configured ? 'مفتاح الخدمة مضبوط؛ لم يتم إرسال طلب إلى UAD.' : 'مفتاح الخدمة غير مضبوط؛ لم يتم إرسال طلب إلى UAD.', usage: { units: 0, dailyUsed: null } }); }
      const channel = channelNumber(input.channel);
      if (action === 'search') {
        const keyword = cleanText(input.keyword, 100);
        if (keyword.length < 2) return responseJson({ error: 'invalid_keyword', message: 'اكتب كلمتين على الأقل للبحث.' }, 400);
        const page = requestedPage(input.page);
        const pageSize = searchPageSize(input.pageSize);
        enforceUserRateLimit(String(claims.sub), 3);
        const key = `uad:search:${await hashKey(JSON.stringify(['search', keyword, channel, page, pageSize]))}`;
        const cached = await cachedUad(env, key, CACHE_SEARCH_TTL, 3, action, () => callUad('/search', { keyword, channel, page, pageSize }, env));
        if (cached.payload.__error) throw Object.assign(new Error(cached.payload.__error.message), cached.payload.__error);
        const result = cached.payload; const records = normaliseRecords(result, channel).map(r => ({ goodsId:r.goodsId,title:r.title,image:r.image,priceCNY:r.priceCNY,discountPriceCNY:r.discountPriceCNY,monthSold:r.monthSold,stock:r.stock,channel:r.channel,url:r.url }));
        logRequest(action, cached.cached, cached.cached ? 0 : 3, cached.dailyUsed);
        return responseJson({ requestId: result.requestId || null, cached: cached.cached, usage: { ...(result.usage || {}), units: cached.cached ? 0 : 3, dailyUsed: cached.dailyUsed }, page: normalisePage(result, page, pageSize), records });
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
        logRequest(action, false, 5, null);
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
        const goodsId = cleanText(input.goodsId, 300);
        if (!url && !/^[A-Za-z0-9_-]{1,100}$/.test(goodsId)) return responseJson({ error: 'invalid_item', message: 'معرّف المنتج غير صالح.' }, 400);
        enforceUserRateLimit(String(claims.sub), 1);
        const params = { channel }; if (url) params.url = url; else params.goodsId = goodsId;
        const key = `uad:item:${await hashKey(JSON.stringify(['item', url || goodsId, channel]))}`;
        const cached = await cachedUad(env, key, CACHE_ITEM_TTL, 1, action, () => callUad('/item', params, env));
        if (cached.payload.__error) throw Object.assign(new Error(cached.payload.__error.message), cached.payload.__error);
        const result = cached.payload; logRequest(action, cached.cached, cached.cached ? 0 : 1, cached.dailyUsed);
        return responseJson({ requestId: result.requestId || null, cached: cached.cached, usage: { ...(result.usage || {}), units: cached.cached ? 0 : 1, dailyUsed: cached.dailyUsed }, product: normaliseItemForApp(result, channel) });
      }
      return responseJson({ error: 'unknown_action' }, 400);
    } catch (error) {
      const status = [400,401,402,404,413,429,502].includes(error.status) ? error.status : 502;
      const messages = {401:'مفتاح UAD غير صالح أو غير مخوّل.',402:'رصيد/حد وحدات UAD غير كافٍ.',404:'لم يُعثر على المنتج أو النتيجة.',429:error.code === 'daily_limit' ? error.message : 'تجاوزت حد الطلبات المؤقت؛ حاول لاحقاً.',502:'تعذر الاتصال بخدمة UAD حالياً.'};
      logRequest(action, false, error.status === 404 ? 1 : 0, null);
      return responseJson({ error: error.code || `uad_${error.status || 502}`, message: messages[error.status] || cleanText(error.message || 'تعذر الاتصال بخدمة UAD Stars.', 240), requestId: error.requestId || null, usage: { ...(error.usage || {}), dailyUsed: null } }, status);
    }
  }
};

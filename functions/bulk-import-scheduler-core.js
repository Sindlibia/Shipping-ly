'use strict';

const PRODUCT_HOSTS = Object.freeze(['1688.com', 'taobao.com']);
const TEXT_FIELDS = Object.freeze(['name', 'description', 'colors', 'sizes', 'materials', 'features', 'specifications', 'category']);
const PRICE_TOKEN = String.raw`(?:\d{1,3}(?:,\d{3})+|\d+)(?:\.\d+)?`;

function validateProductUrl(value) {
  if (typeof value !== 'string' || !value.trim() || value.trim().length > 2048) return { valid: false, reason: 'invalid_url' };
  try {
    const url = new URL(value.trim());
    const host = url.hostname.toLowerCase().replace(/^www\./, '');
    const platform = PRODUCT_HOSTS.find(domain => host === domain || host.endsWith(`.${domain}`));
    if (url.protocol !== 'https:' || !platform || url.username || url.password || (url.port && url.port !== '443')) return { valid: false, reason: 'unsupported_or_unsafe_url' };
    url.hash = '';
    return { valid: true, url: url.href, platform: platform === '1688.com' ? '1688' : 'taobao' };
  } catch (_) { return { valid: false, reason: 'invalid_url' }; }
}

function decode(value) {
  return String(value ?? '').replace(/&amp;/gi, '&').replace(/&quot;/gi, '"').replace(/&#39;|&apos;/gi, "'").replace(/&nbsp;/gi, ' ').replace(/&yen;/gi, '¥').replace(/&lt;/gi, '<').replace(/&gt;/gi, '>').replace(/&#(\d+);/g, (_, n) => { const cp = Number(n); return cp > 0 && cp <= 0x10ffff ? String.fromCodePoint(cp) : _; }).replace(/&#x([\da-f]+);/gi, (_, n) => { const cp = Number.parseInt(n, 16); return cp > 0 && cp <= 0x10ffff ? String.fromCodePoint(cp) : _; });
}
function hasChineseText(value) { return /[\u3400-\u9fff]/.test(String(value ?? '')); }
function safeImage(value) {
  const text = decode(value).trim();
  try { const url = new URL(text.startsWith('//') ? `https:${text}` : text); if (!['https:', 'http:'].includes(url.protocol) || url.username || url.password) return ''; if (url.protocol === 'http:') url.protocol = 'https:'; return url.href; } catch (_) { return ''; }
}
function parsePrice(text) {
  const source = decode(text).replace(/[，]/g, ',').replace(/[－—–～]/g, '-');
  const found = new Map();
  const expressions = [new RegExp(String.raw`(?:¥|￥|RMB\b|CNY\b|人民币)\s*(${PRICE_TOKEN})(?:\s*(?:-|~|至|到)\s*(?:¥|￥|RMB\b|CNY\b|人民币)?\s*(${PRICE_TOKEN}))?`, 'giu'), new RegExp(String.raw`(${PRICE_TOKEN})\s*(?:元|人民币)`, 'giu'), new RegExp(String.raw`(?:价格|售价|活动价|起批价|price)\s*[:：]?\s*(?:¥|￥|RMB\b|CNY\b|人民币)?\s*(${PRICE_TOKEN})(?:\s*(?:-|~|至|到)\s*(?:¥|￥|RMB\b|CNY\b|人民币)?\s*(${PRICE_TOKEN}))?`, 'giu')];
  for (const regex of expressions) for (const match of source.matchAll(regex)) {
    const min = Number(String(match[1] || '').replace(/,/g, ''));
    const max = Number(String(match[2] || '').replace(/,/g, ''));
    if (min > 0 && Number.isFinite(min)) { const a = Number.isFinite(max) && max > 0 ? Math.min(min, max) : min; const b = Number.isFinite(max) && max > 0 ? Math.max(min, max) : min; found.set(`${a}:${b}`, [a, b]); }
  }
  const values = [...found.values()];
  if (!values.length) return { priceCNY: null, priceMinCNY: null, priceMaxCNY: null, priceStatus: 'missing' };
  const min = Math.min(...values.map(row => row[0])); const max = Math.max(...values.map(row => row[1]));
  if (values.length > 1) return { priceCNY: null, priceMinCNY: min, priceMaxCNY: max, priceStatus: 'ambiguous' };
  if (min !== max) return { priceCNY: null, priceMinCNY: min, priceMaxCNY: max, priceStatus: 'range' };
  return { priceCNY: min, priceMinCNY: min, priceMaxCNY: max, priceStatus: 'single' };
}
function parseMeta(text) {
  const meta = {};
  for (const tag of String(text).matchAll(/<meta\b[^>]*>/gi)) {
    const attrs = {};
    for (const match of tag[0].matchAll(/\s([^\s=/>]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+)))?/g)) attrs[match[1].toLowerCase()] = decode(match[2] ?? match[3] ?? match[4] ?? '');
    const key = String(attrs.property || attrs.name || attrs.itemprop || '').toLowerCase();
    if (key && attrs.content && !meta[key]) meta[key] = attrs.content.trim();
  }
  return meta;
}
function metaPrice(meta) {
  const currency = String(meta['product:price:currency'] || meta['og:price:currency'] || '').trim().toUpperCase();
  if (!['CNY', 'RMB', 'CN¥', '¥', '元', '人民币'].includes(currency)) return { priceCNY: null, priceMinCNY: null, priceMaxCNY: null, priceStatus: 'missing' };
  const value = Number(meta['product:price:amount'] || meta['og:price:amount'] || meta.price);
  const low = Number(meta['product:price:min'] || meta['og:price:min']);
  const high = Number(meta['product:price:max'] || meta['og:price:max']);
  if (low > 0 && high > 0 && low !== high) return { priceCNY: null, priceMinCNY: Math.min(low, high), priceMaxCNY: Math.max(low, high), priceStatus: 'range' };
  if (value > 0 && Number.isFinite(value)) return { priceCNY: value, priceMinCNY: value, priceMaxCNY: value, priceStatus: 'single' };
  return { priceCNY: null, priceMinCNY: null, priceMaxCNY: null, priceStatus: 'missing' };
}
function mergePriceData(left, right) {
  if (!left || left.priceStatus === 'missing') return right;
  if (!right || right.priceStatus === 'missing') return left;
  if (left.priceStatus === right.priceStatus && left.priceMinCNY === right.priceMinCNY && left.priceMaxCNY === right.priceMaxCNY) return left;
  const bounds = [left, right].flatMap(item => [Number(item.priceMinCNY), Number(item.priceMaxCNY)]).filter(value => Number.isFinite(value) && value > 0);
  return bounds.length ? { priceCNY: null, priceMinCNY: Math.min(...bounds), priceMaxCNY: Math.max(...bounds), priceStatus: 'ambiguous' } : { priceCNY: null, priceMinCNY: null, priceMaxCNY: null, priceStatus: 'ambiguous' };
}
function parseJsonLd(text) {
  const items = [];
  for (const match of String(text).matchAll(/<script\b[^>]*type\s*=\s*["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi)) {
    try {
      const root = JSON.parse(decode(match[1]));
      const walk = (value, depth = 0) => {
        if (!value || typeof value !== 'object' || depth > 8) return;
        if (Array.isArray(value)) { value.forEach(child => walk(child, depth + 1)); return; }
        const types = Array.isArray(value['@type']) ? value['@type'] : [value['@type']];
        if (types.some(type => ['product', 'productgroup'].includes(String(type || '').toLowerCase()))) items.push(value);
        Object.values(value).forEach(child => { if (child && typeof child === 'object') walk(child, depth + 1); });
      };
      walk(root);
    } catch (_) { /* Ignore malformed page JSON-LD. */ }
  }
  return items;
}
function extractProductData(markdown, url, platform) {
  const text = decode(String(markdown || '').slice(0, 1_500_000));
  const meta = parseMeta(text);
  const products = parseJsonLd(text);
  const product = products.find(item => item.name || item.image || item.offers) || {};
  const variants = Array.isArray(product.hasVariant) ? product.hasVariant : product.hasVariant ? [product.hasVariant] : [];
  const productSet = [product, ...variants.filter(item => item && typeof item === 'object')];
  const title = String(product.name || meta['og:title'] || meta['twitter:title'] || meta.title || (text.match(/^\s*#\s+(.+)$/m) || text.match(/^\s*Title:\s*(.+)$/im) || text.match(/<title[^>]*>([^<]+)<\/title>/i) || [])[1] || '').trim().slice(0, 200);
  const images = [];
  for (const item of productSet) for (const image of (Array.isArray(item.image) ? item.image : [item.image])) {
    const urlValue = typeof image === 'string' ? image : image?.url || image?.contentUrl;
    const parsed = safeImage(urlValue); if (parsed && !images.includes(parsed)) images.push(parsed);
  }
  for (const candidate of [meta['og:image'], meta['twitter:image']]) { const parsed = safeImage(candidate); if (parsed && !images.includes(parsed)) images.push(parsed); }
  for (const match of text.matchAll(/!\[[^\]]*\]\((https?:\/\/[^\s)]+|\/\/[^\s)]+)[^)]*\)/gi)) { const parsed = safeImage(match[1]); if (parsed && !images.includes(parsed)) images.push(parsed); }
  for (const tag of text.matchAll(/<(?:img|source)\b[^>]*>/gi)) for (const attr of tag[0].matchAll(/\b(?:src|data-src|data-original|data-ks-lazyload|data-zoom-image|srcset)\s*=\s*["']([^"']+)["']/gi)) {
    const candidate = attr[1].split(',')[0].trim().split(/\s+/)[0]; const parsed = safeImage(candidate);
    if (parsed && !images.includes(parsed)) images.push(parsed);
  }
  const offers = productSet.flatMap(item => Array.isArray(item.offers) ? item.offers : item.offers ? [item.offers] : []);
  const offerPrices = [];
  for (const offer of offers) {
    const currency = String(offer?.priceCurrency || '').toUpperCase();
    if (!['CNY', 'RMB', 'CN¥', '¥', '元', '人民币'].includes(currency)) continue;
    const low = Number(offer.lowPrice || offer.priceSpecification?.minPrice); const high = Number(offer.highPrice || offer.priceSpecification?.maxPrice); const price = Number(offer.price || offer.priceSpecification?.price);
    if (low > 0 && high > 0) offerPrices.push([Math.min(low, high), Math.max(low, high)]); else if (price > 0) offerPrices.push([price, price]);
  }
  let structuredPrice = { priceCNY: null, priceMinCNY: null, priceMaxCNY: null, priceStatus: 'missing' };
  if (offerPrices.length) {
    const unique = [...new Set(offerPrices.map(row => `${row[0]}:${row[1]}`))].map(value => value.split(':').map(Number));
    const low = Math.min(...unique.map(row => row[0])); const high = Math.max(...unique.map(row => row[1]));
    structuredPrice = unique.length > 1 ? { priceCNY: null, priceMinCNY: low, priceMaxCNY: high, priceStatus: 'ambiguous' } : low !== high ? { priceCNY: null, priceMinCNY: low, priceMaxCNY: high, priceStatus: 'range' } : { priceCNY: low, priceMinCNY: low, priceMaxCNY: high, priceStatus: 'single' };
  }
  const price = mergePriceData(mergePriceData(structuredPrice, metaPrice(meta)), parsePrice(text));
  const description = String(product.description || meta['og:description'] || meta.description || '').trim().slice(0, 1800);
  const plainLines = text.split(/\r?\n/).map(line => line.replace(/^[-*#>\s]+/, '').trim()).filter(Boolean);
  const findField = regex => plainLines.find(line => regex.test(line))?.replace(/^.*?[:：]\s*/, '').slice(0, 1000) || '';
  const specifications = [...new Set(plainLines.filter(line => /^(?:品牌|型号|货号|材质|材料|面料|成分|风格|功能|特点|产品参数|商品参数|规格参数|规格|重量|尺寸|适用|工艺|model|material|features?|specifications?)\s*[:：]/i.test(line)))].slice(0, 30).join('\n').slice(0, 6000);
  const originalProduct = {
    name: title, description,
    colors: findField(/(?:颜色|色系|颜色分类|colors?)\s*[:：]/i),
    sizes: findField(/(?:尺码|尺寸|sizes?)\s*[:：]/i),
    materials: findField(/(?:材质|材料|面料|成分|material)\s*[:：]/i),
    features: findField(/(?:特点|卖点|特征|功能|features?)\s*[:：]/i),
    specifications, category: findField(/(?:类目|分类|category)\s*[:：]/i),
    ...price, currency: 'CNY', image: images[0] || '', images: images.slice(0, 12), url, store: platform
  };
  return { ...originalProduct, url, sourceUrl: url, store: platform, imageValidated: false, originalProduct };
}
function normalizeSettings(input = {}, current = {}) {
  const interval = Number(input.intervalMinutes ?? current.intervalMinutes ?? 1440);
  const batch = Number(input.batchSize ?? current.batchSize ?? 2);
  const retry = Number(input.retryAttempts ?? current.retryAttempts ?? 2);
  return {
    enabled: input.enabled === undefined ? current.enabled === true : input.enabled === true,
    intervalMinutes: Number.isInteger(interval) ? Math.max(60, Math.min(1440, interval)) : 1440,
    batchSize: Number.isInteger(batch) ? Math.max(1, Math.min(3, batch)) : 2,
    retryAttempts: Number.isInteger(retry) ? Math.max(0, Math.min(3, retry)) : 2,
    updatedAt: Number(input.updatedAt || Date.now())
  };
}

module.exports = { PRODUCT_HOSTS, TEXT_FIELDS, validateProductUrl, hasChineseText, parsePrice, parseMeta, extractProductData, normalizeSettings };

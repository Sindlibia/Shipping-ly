'use strict';

const SUPPORTED_MARKETPLACES = Object.freeze({
  '1688': { channel: 1, hosts: ['1688.com'], uad: 'details+search+image_search' },
  taobao: { channel: 2, hosts: ['taobao.com', 'tmall.com'], uad: 'details+search+image_search' },
  tmall: { channel: 2, hosts: ['tmall.com'], uad: 'details_only' },
  weidian: { channel: 3, hosts: ['weidian.com'], uad: 'details_only' }
});
const REQUESTED_MARKETPLACES = Object.freeze(['1688', 'taobao', 'tmall', 'weidian', 'alibaba', 'aliexpress', 'pinduoduo']);
const AVAILABILITY = Object.freeze(['available', 'unavailable', 'temporarily_unavailable', 'unknown', 'checking']);

function sourceDescriptor(product) {
  if (!product || typeof product !== 'object') return { supported: false, status: 'unknown', reason: 'invalid_product' };
  const rawUrl = String(product.sourceUrl || product.url || product.originalProduct?.sourceUrl || product.originalProduct?.url || '').trim();
  if (!rawUrl) return { supported: false, status: 'unknown', reason: 'source_url_missing' };
  let parsed;
  try { parsed = new URL(rawUrl); } catch (_) { return { supported: false, status: 'unknown', reason: 'invalid_source_url' }; }
  if (parsed.protocol !== 'https:') return { supported: false, status: 'unknown', reason: 'source_url_not_https' };
  const host = parsed.hostname.toLowerCase().replace(/^www\./, '');
  const currentStore = String(product.store || '').toLowerCase();
  const hostIsTmall = host === 'tmall.com' || host.endsWith('.tmall.com');
  const detectedMarketplace = hostIsTmall && currentStore === 'tmall' ? 'tmall' : hostIsTmall ? 'taobao' : null;
  const detected = detectedMarketplace ? [detectedMarketplace, SUPPORTED_MARKETPLACES[detectedMarketplace]] : Object.entries(SUPPORTED_MARKETPLACES).find(([, config]) => config.hosts.some(domain => host === domain || host.endsWith(`.${domain}`)));
  if (!detected) return { supported: false, status: 'unknown', marketplace: String(product.store || 'unknown').toLowerCase(), reason: 'marketplace_not_supported_by_uad' };
  const [marketplace, config] = detected;
  if (currentStore && currentStore !== marketplace) return { supported: false, status: 'unknown', marketplace, reason: 'store_url_mismatch' };
  return { supported: true, marketplace, channel: config.channel, url: parsed.href, capability: config.uad };
}

function decimalUnits(value, scale = 10000) {
  if (value === null || value === undefined || value === '') return null;
  const number = Number(value);
  if (!Number.isFinite(number) || number <= 0) return null;
  return Math.round(number * scale);
}

function validatedHttpUrl(value) {
  if (typeof value !== 'string' || !value.trim()) return null;
  try {
    const parsed = new URL(value.trim());
    return parsed.protocol === 'https:' || parsed.protocol === 'http:' ? parsed.href : null;
  } catch (_) { return null; }
}

function availabilityFromStock(stock) {
  if (stock === null || stock === undefined || stock === '') return 'unknown';
  const value = Number(stock);
  if (!Number.isFinite(value) || value < 0) return 'unknown';
  return value === 0 ? 'unavailable' : 'available';
}

function buildProductPatch(existing, sourceProduct, now, { autoHideUnavailable = false } = {}) {
  const oldProduct = existing && typeof existing === 'object' ? existing : {};
  const source = sourceProduct && typeof sourceProduct === 'object' ? sourceProduct : {};
  const patch = {};
  const beforePrice = decimalUnits(oldProduct.priceCNY);
  const nextPrice = decimalUnits(source.priceCNY);
  let priceChanged = false;

  if (nextPrice !== null) {
    const normalized = Number((nextPrice / 10000).toFixed(4));
    patch.priceCNY = normalized;
    patch.sourcePriceCNY = normalized;
    priceChanged = beforePrice !== null && beforePrice !== nextPrice;
  }
  if (typeof source.name === 'string' && source.name.trim() && source.name.trim().length <= 200) patch.name = source.name.trim();
  const image = validatedHttpUrl(source.image);
  if (image) patch.image = image;
  if (Array.isArray(source.images)) {
    const images = [...new Set(source.images.map(validatedHttpUrl).filter(Boolean))].slice(0, 30);
    if (images.length) patch.images = images;
  }
  if (typeof source.description === 'string' && source.description.trim()) patch.description = source.description.trim().slice(0, 5000);
  if (typeof source.descriptionHtml === 'string' && source.descriptionHtml.trim()) patch.descriptionHtml = source.descriptionHtml.slice(0, 40000);
  if (typeof source.specifications === 'string' && source.specifications.trim()) patch.specifications = source.specifications.slice(0, 12000);
  if (source.stock !== null && source.stock !== undefined && source.stock !== '') {
    const stock = Number(source.stock);
    if (Number.isFinite(stock) && stock >= 0) patch.stock = stock;
  }
  if (Number.isFinite(Number(source.minOrderQuantity)) && Number(source.minOrderQuantity) >= 1) patch.minOrderQuantity = Math.floor(Number(source.minOrderQuantity));
  if (Array.isArray(source.colors) && source.colors.length) patch.colors = source.colors.slice(0, 40);
  if (Array.isArray(source.sizes) && source.sizes.length) patch.sizes = source.sizes.slice(0, 40);
  if (source.skuDetails && Array.isArray(source.skuDetails.variants) && source.skuDetails.variants.length) patch.skuDetails = source.skuDetails;
  if (source.originalProduct && typeof source.originalProduct === 'object') {
    patch.originalProduct = { ...(oldProduct.originalProduct || {}), ...source.originalProduct };
  }

  const availability = availabilityFromStock(source.stock);
  if (availability !== 'unknown') {
    patch.availabilityStatus = availability;
    if (autoHideUnavailable) patch.syncHidden = availability === 'unavailable';
    else if (availability === 'available' && oldProduct.syncHidden === true) patch.syncHidden = false;
  }
  patch.lastSourceSyncAt = now;
  return { patch, priceChanged, previousPrice: beforePrice === null ? null : Number((beforePrice / 10000).toFixed(4)), currentPrice: nextPrice === null ? null : Number((nextPrice / 10000).toFixed(4)), availability };
}

function normalizeSettings(input, current = {}) {
  const source = input && typeof input === 'object' ? input : {};
  const previous = current && typeof current === 'object' ? current : {};
  const intervalMinutes = Number(source.intervalMinutes ?? previous.intervalMinutes ?? 60);
  const batchSize = Number(source.batchSize ?? previous.batchSize ?? 6);
  const retryAttempts = Number(source.retryAttempts ?? previous.retryAttempts ?? 2);
  const requested = Array.isArray(source.enabledMarketplaces) ? source.enabledMarketplaces : (Array.isArray(previous.enabledMarketplaces) ? previous.enabledMarketplaces : ['1688', 'taobao']);
  return {
    autoEnabled: source.autoEnabled === undefined ? previous.autoEnabled !== false : source.autoEnabled === true,
    paused: source.paused === undefined ? previous.paused === true : source.paused === true,
    intervalMinutes: Number.isInteger(intervalMinutes) ? Math.max(60, Math.min(1440, intervalMinutes)) : 60,
    batchSize: Number.isInteger(batchSize) ? Math.max(1, Math.min(12, batchSize)) : 6,
    retryAttempts: Number.isInteger(retryAttempts) ? Math.max(0, Math.min(3, retryAttempts)) : 2,
    autoHideUnavailable: source.autoHideUnavailable === undefined ? previous.autoHideUnavailable === true : source.autoHideUnavailable === true,
    enabledMarketplaces: [...new Set(requested.map(value => String(value).toLowerCase()).filter(value => Object.hasOwn(SUPPORTED_MARKETPLACES, value)))]
  };
}

function isRetryableStatus(status, code = '') {
  // Retrying a 5xx after /item may call a paid endpoint twice. Retry only
  // errors whose Worker contract proves the request stopped before UAD.
  return Number(status) === 503 && ['kv_unavailable', 'admin_check_unavailable'].includes(String(code));
}

module.exports = {
  SUPPORTED_MARKETPLACES,
  REQUESTED_MARKETPLACES,
  AVAILABILITY,
  sourceDescriptor,
  decimalUnits,
  availabilityFromStock,
  buildProductPatch,
  normalizeSettings,
  isRetryableStatus
};

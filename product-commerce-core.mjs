export function confirmedUnitPrice(product, variant = null) {
  const candidates = variant
    ? [variant.discountPrice, variant.discountPriceCNY, variant.priceCNY, variant.price, variant.unitPrice, variant.unit_price, variant.salePrice]
    : [product?.sourcePriceCNY, product?.priceCNY, product?.price, product?.unitPrice];
  for (const raw of candidates) {
    if (raw === null || raw === undefined || String(raw).trim() === '') continue;
    const value = typeof raw === 'number' ? raw : Number(String(raw).replace(/[￥¥,\s]/g, ''));
    if (Number.isFinite(value) && value > 0) return value;
  }
  return null;
}

export function isVariantAvailable(variant) {
  if (!variant || typeof variant !== 'object') return true;
  const raw = variant.stock ?? variant.inventory ?? variant.quantity;
  if (raw === null || raw === undefined || String(raw).trim() === '') return true;
  const stock = Number(raw);
  return Number.isFinite(stock) && stock > 0;
}

export function validateOrderItems(items) {
  if (!Array.isArray(items) || !items.length) return { valid: false, index: -1, reason: 'empty' };
  for (let index = 0; index < items.length; index++) {
    const item = items[index] || {};
    const price = Number(item.priceCNY ?? item.price);
    const quantity = Number(item.qty);
    if (!Number.isFinite(price) || price <= 0) return { valid: false, index, reason: 'price' };
    if (!Number.isInteger(quantity) || quantity <= 0) return { valid: false, index, reason: 'quantity' };
    const stockRaw = item.skuVariant?.stock ?? item.skuVariant?.inventory ?? item.stock;
    if (stockRaw !== null && stockRaw !== undefined && String(stockRaw).trim() !== '') {
      const stock = Number(stockRaw);
      if (!Number.isFinite(stock) || stock < 0 || stock < quantity) return { valid: false, index, reason: 'stock' };
    }
    const base = Number(item.sourcePriceCNY ?? item.basePriceCNY);
    if ((item.store === '1688' || item.store === 'taobao' || item.store === 'tmall') && (!Number.isFinite(base) || base <= 0)) {
      return { valid: false, index, reason: 'source_price' };
    }
  }
  return { valid: true, index: -1, reason: '' };
}

export function parseStructuredField(value) {
  if (value === null || value === undefined || value === '') return null;
  if (typeof value === 'object') return value;
  const text = String(value).trim();
  if (!text) return null;
  try { return JSON.parse(text); } catch (_) { return value; }
}

'use strict';
// إعادة حساب سعر الطلب في السيرفر من منتجات قاعدة البيانات وإعدادات التسعيرة.

const positive = value => (Number.isFinite(Number(value)) && Number(value) > 0 ? Number(value) : null);
const first = (...values) => values.map(positive).find(value => value !== null) ?? null;
const clamp = (value, max) => Math.max(0, Math.min(max, Number(value) || 0));

function sourcePriceCNY(product, item) {
  const variants = [product?.skuDetails?.variants, product?.variantAxes, product?.skuList].find(list => Array.isArray(list) && list.length) || [];
  if (variants.length) {
    const sku = String(item.skuId || '');
    const variant = sku && variants.find(v => String(v.skuId || v.sku || '') === sku);
    if (!variant) return null;
    const own = first(variant.discountPrice, variant.priceCNY, variant.price, variant.unitPrice, variant.salePrice);
    if (own !== null) return own;
  }
  const qty = Number(item.qty) || 1;
  const tier = (Array.isArray(product?.quantityPrices) ? product.quantityPrices : [])
    .map(t => ({ min: Number(t.minQuantity ?? t.quantity ?? t.qty ?? t.from) || 0, price: first(t.priceCNY, t.price, t.unitPrice) }))
    .filter(t => t.price !== null && t.min <= qty)
    .sort((a, b) => b.min - a.min)[0];
  if (tier) return tier.price;
  return variants.length ? null : first(product?.priceCNY, product?.price, product?.unitPrice);
}

function findProduct(products, item) {
  const wanted = [item.id, item.goodsId].filter(Boolean).map(String);
  return Object.entries(products || {}).find(([key, p]) => [key, p?.id, p?.goodsId, p?.sourceProductId].some(v => v && wanted.includes(String(v))))?.[1] || null;
}

function checkOrderPrice(order, { products, pricing, rates }) {
  const items = Object.values(order?.items || {});
  const rateCNY = positive(rates?.rateCNY), rateLYD = positive(rates?.rateLYD);
  if (!items.length || !rateCNY || !rateLYD) return { status: 'unverified', reason: 'missing_items_or_rates' };
  const fixedCNY = clamp(pricing?.fixedLYD, 100000) / rateLYD * rateCNY;
  let totalCNY = 0, unverified = 0;
  for (const item of items) {
    const qty = Number(item.qty);
    const product = findProduct(products, item);
    const source = product ? sourcePriceCNY(product, item) : null;
    if (!Number.isInteger(qty) || qty <= 0) return { status: 'mismatch', reason: 'invalid_quantity' };
    if (source === null) { unverified += 1; continue; }
    totalCNY += (source * (1 + clamp(pricing?.commissionPercent, 100) / 100) + clamp(pricing?.domesticCNY, 100000) + fixedCNY) * qty;
  }
  if (unverified) return { status: 'unverified', reason: 'source_price_not_in_database', unverifiedItems: unverified };
  const serverTotalLYD = Math.round(totalCNY / rateCNY * rateLYD * 100) / 100;
  const clientTotalLYD = Number(order?.total?.rawLyd) || 0;
  const status = Math.abs(serverTotalLYD - clientTotalLYD) <= Math.max(0.5, serverTotalLYD * 0.01) ? 'ok' : 'mismatch';
  return { status, serverTotalLYD, clientTotalLYD };
}

module.exports = { checkOrderPrice, sourcePriceCNY };

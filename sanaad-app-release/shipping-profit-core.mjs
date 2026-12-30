const SHIPPING_UNITS = Object.freeze({ air: 'كجم', sea: 'CBM' });

export const SHIPPING_PROFIT_CATEGORIES = Object.freeze({
  air: Object.freeze([
    Object.freeze({ id: 'normal', label: 'عادية' }),
    Object.freeze({ id: 'copy', label: 'كوبي' }),
    Object.freeze({ id: 'electronics', label: 'إلكترونيات' }),
    Object.freeze({ id: 'phones', label: 'هواتف محمولة' }),
    Object.freeze({ id: 'cosmetics', label: 'مستحضرات تجميل' }),
    Object.freeze({ id: 'medical', label: 'بضائع طبية' })
  ]),
  sea: Object.freeze([
    Object.freeze({ id: 'normal', label: 'عادية' }),
    Object.freeze({ id: 'copy', label: 'كوبي' }),
    Object.freeze({ id: 'cosmetics', label: 'مستحضرات تجميل' }),
    Object.freeze({ id: 'heavy', label: 'بضائع ثقيلة' })
  ])
});

function nonNegativeNumber(value) {
  if (value === null || value === undefined || String(value).trim() === '') return null;
  const number = Number(value);
  return Number.isFinite(number) && number >= 0 ? number : null;
}

export function calculateShippingRateDifference({ mukhtarPrice, sanadPrice } = {}) {
  const mukhtar = nonNegativeNumber(mukhtarPrice);
  const sanad = nonNegativeNumber(sanadPrice);
  if (mukhtar === null || sanad === null) return { valid: false, error: 'أدخل سعري مختار وسند بالدولار.' };
  return {
    valid: true,
    mukhtarPrice: roundMoney(mukhtar),
    sanadPrice: roundMoney(sanad),
    difference: roundMoney(sanad - mukhtar)
  };
}

export function calculateShippingProfitTotals({ weight, mukhtarPrice, sanadPrice } = {}) {
  const amount = nonNegativeNumber(weight);
  if (amount === null || amount <= 0) return { valid: false, error: 'أدخل وزناً أكبر من صفر بالكيلوجرام.' };
  const rates = calculateShippingRateDifference({ mukhtarPrice, sanadPrice });
  if (!rates.valid) return rates;
  return {
    valid: true,
    weight: amount,
    mukhtarPrice: rates.mukhtarPrice,
    sanadPrice: rates.sanadPrice,
    differencePerKg: rates.difference,
    mukhtarCost: roundMoney(amount * rates.mukhtarPrice),
    sanadRevenue: roundMoney(amount * rates.sanadPrice),
    profit: roundMoney(amount * rates.difference)
  };
}

export function buildShippingProfitCategoryPatch({ method, values, settings = {}, actorUid, now } = {}) {
  if (method !== 'air' && method !== 'sea') throw new Error('اختر الجوي أو البحري لحفظ أسعاره بشكل مستقل.');
  const categories = SHIPPING_PROFIT_CATEGORIES[method];
  if (!actorUid || !Number.isFinite(now) || now <= 0) throw new Error('بيانات حفظ أسعار الشحن غير صالحة.');

  const updates = {};
  const priorCategoryRates = settings?.categoryRates || {};
  const priorMethodRates = priorCategoryRates[method] || {};
  const nextMethodRates = { ...priorMethodRates };
  let changed = 0;

  for (const category of categories) {
    const priorRecord = priorMethodRates[category.id] || {};
    const nextRecord = { ...priorRecord };
    let changedRecord = false;
    for (const [side, key] of [['mukhtar', 'mukhtarUsdPerKg'], ['sanad', 'sanadUsdPerKg']]) {
      const raw = values?.[category.id]?.[side];
      if (raw === null || raw === undefined || String(raw).trim() === '') continue;
      const price = nonNegativeNumber(raw);
      if (price === null) throw new Error(`سعر ${side === 'mukhtar' ? 'مختار' : 'سند'} لفئة «${category.label}» يجب أن يكون صفرًا أو أكثر.`);
      const roundedPrice = roundMoney(price);
      updates[`categoryRates/${method}/${category.id}/${key}`] = roundedPrice;
      nextRecord[key] = roundedPrice;
      changed += 1;
      changedRecord = true;
    }
    if (changedRecord) {
      nextRecord.updatedAt = now;
      nextRecord.updatedBy = String(actorUid);
      nextMethodRates[category.id] = nextRecord;
      updates[`categoryRates/${method}/${category.id}/updatedAt`] = now;
      updates[`categoryRates/${method}/${category.id}/updatedBy`] = String(actorUid);
    }
  }

  if (!changed) throw new Error('مافيش أسعار جديدة للحفظ؛ الحقول الفارغة تظل كما هي وما تمسحش السعر المحفوظ.');
  updates[`categoryRates/${method}/updatedAt`] = now;
  updates[`categoryRates/${method}/updatedBy`] = String(actorUid);
  const nextSettings = {
    ...settings,
    categoryRates: {
      ...priorCategoryRates,
      [method]: { ...nextMethodRates, updatedAt: now, updatedBy: String(actorUid) }
    }
  };
  return { updates, settings: nextSettings, changed };
}

function positiveNumber(value) {
  if (value === null || value === undefined || String(value).trim() === '') return null;
  const number = Number(value);
  return Number.isFinite(number) && number > 0 ? number : null;
}

function roundMoney(value) {
  return Math.round((value + Math.sign(value) * Number.EPSILON) * 100) / 100;
}

export function calculateShippingProfit({ method, quantity, mukhtarRate, sanadRate } = {}) {
  const unit = SHIPPING_UNITS[method];
  if (!unit) return { valid: false, error: 'اختر طريقة شحن صحيحة.' };

  const amount = positiveNumber(quantity);
  if (amount === null) return { valid: false, error: method === 'air' ? 'أدخل وزناً صحيحاً أكبر من صفر بالكيلوجرام.' : 'أدخل حجماً صحيحاً أكبر من صفر بالمتر المكعب (CBM).' };

  const costRate = positiveNumber(mukhtarRate);
  if (costRate === null) return { valid: false, error: 'سعر شركة مختار المحفوظ غير صالح.' };
  const saleRate = positiveNumber(sanadRate);
  if (saleRate === null) return { valid: false, error: 'سعر شركة سند المحفوظ غير صالح.' };

  const mukhtarCost = roundMoney(amount * costRate);
  const sanadRevenue = roundMoney(amount * saleRate);
  const profit = roundMoney(sanadRevenue - mukhtarCost);
  return {
    valid: true,
    method,
    unit,
    quantity: amount,
    mukhtarRate: costRate,
    sanadRate: saleRate,
    mukhtarCost,
    sanadRevenue,
    profit,
    resultType: profit < 0 ? 'loss' : 'profit'
  };
}

function decimal4(value) {
  const number = Number(value);
  if (!Number.isFinite(number)) return null;
  return Math.round((number + Math.sign(number) * Number.EPSILON) * 10000) / 10000;
}

export function calculateShippingBreakdown({ method, quantity, mukhtarRate, personalProfitRate, transportationCostRate } = {}) {
  const unit = SHIPPING_UNITS[method];
  if (!unit) return { valid: false, error: 'اختر طريقة شحن صحيحة.' };
  const amount = decimal4(quantity), mukhtar = decimal4(mukhtarRate), personal = decimal4(personalProfitRate);
  if (amount === null || amount <= 0) return { valid: false, error: method === 'air' ? 'أدخل وزناً صحيحاً أكبر من صفر بالكيلوجرام.' : 'أدخل حجماً صحيحاً أكبر من صفر بالمتر المكعب (CBM).' };
  if (mukhtar === null || mukhtar <= 0) return { valid: false, error: 'أدخل حصة مختار لكل وحدة.' };
  if (personal === null || personal < 0) return { valid: false, error: 'أدخل ربحك الشخصي لكل وحدة (صفر أو أكثر).' };
  const transport = transportationCostRate === null || transportationCostRate === undefined || String(transportationCostRate).trim() === '' ? null : decimal4(transportationCostRate);
  if (transport !== null && transport < 0) return { valid: false, error: 'تكلفة النقل الفعلية لا يمكن أن تكون سالبة.' };
  const customerRate = decimal4(mukhtar + personal);
  const mukhtarTotal = decimal4(amount * mukhtar), personalTotal = decimal4(amount * personal), customerTotal = decimal4(amount * customerRate);
  const transportationTotal = transport === null ? null : decimal4(amount * transport);
  return { valid: true, method, unit, quantity: amount, mukhtarRatePerUnit: mukhtar, personalProfitRatePerUnit: personal, customerRatePerUnit: customerRate, transportationCostRatePerUnit: transport, mukhtarAmount: mukhtarTotal, personalProfit: personalTotal, customerRevenue: customerTotal, transportationCost: transportationTotal, grossMarginAfterTransportation: transportationTotal === null ? null : decimal4(customerTotal - transportationTotal) };
}

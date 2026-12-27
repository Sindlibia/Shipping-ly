const SHIPPING_UNITS = Object.freeze({ air: 'كجم', sea: 'CBM' });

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

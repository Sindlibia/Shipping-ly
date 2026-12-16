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

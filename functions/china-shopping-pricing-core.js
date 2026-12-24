'use strict';

const accounting = require('./accounting-core');
const MARKETPLACES = Object.freeze(['1688', 'taobao']);

function nonnegativeConfigured(value, label) {
  if (value === undefined || value === null || value === '') throw new Error(`${label} غير مهيأ.`);
  return accounting.nonnegative(String(value), label);
}

function validateFeeGroup(group, label, { percentage = true } = {}) {
  if (!group || typeof group !== 'object' || typeof group.enabled !== 'boolean') {
    throw new Error(`حالة ${label} غير محددة في إعدادات التسعير.`);
  }
  if (!group.enabled) return;
  nonnegativeConfigured(group.fixedCNY, `${label} الثابت باليوان`);
  if (percentage) {
    const rate = nonnegativeConfigured(group.percent, `نسبة ${label}`);
    if (accounting.units(rate) > accounting.units('100')) throw new Error(`نسبة ${label} لا يمكن أن تتجاوز 100%.`);
  }
  if (group.minimumCNY !== undefined && group.minimumCNY !== null && group.minimumCNY !== '') {
    nonnegativeConfigured(group.minimumCNY, `الحد الأدنى لـ${label}`);
  }
}

function validateSettings(config = {}) {
  const settings = config.chinaShopping;
  if (settings === undefined) return true;
  if (!settings || typeof settings !== 'object' || typeof settings.enabled !== 'boolean') {
    throw new Error('فعّل أو عطّل تسعير الطلبات عبر الروابط صراحةً.');
  }
  if (!settings.enabled) return true;
  const marketplaces = settings.marketplaceFees;
  if (!marketplaces || typeof marketplaces !== 'object') throw new Error('رسوم المنصات غير مهيأة.');
  for (const marketplace of MARKETPLACES) {
    const fee = marketplaces[marketplace];
    if (!fee || typeof fee.enabled !== 'boolean') throw new Error(`حالة رسوم ${marketplace} غير محددة.`);
    if (fee.enabled) validateFeeGroup(fee, `رسوم ${marketplace}`);
  }
  validateFeeGroup(settings.serviceFees, 'رسوم خدمة سند');
  validateFeeGroup(settings.profit, 'الربح');
  return true;
}

function feeAmount(baseCNY, fee, label) {
  if (!fee.enabled) return '0.0000';
  const fixed = nonnegativeConfigured(fee.fixedCNY, `${label} الثابت باليوان`);
  const percent = nonnegativeConfigured(fee.percent, `نسبة ${label}`);
  const percentageAmount = accounting.divide(accounting.multiply(baseCNY, percent), '100');
  let amount = accounting.add(fixed, percentageAmount);
  if (fee.minimumCNY !== undefined && fee.minimumCNY !== null && fee.minimumCNY !== '') {
    const minimum = accounting.units(nonnegativeConfigured(fee.minimumCNY, `الحد الأدنى لـ${label}`));
    if (amount < minimum) amount = minimum;
  }
  return accounting.decimal(amount);
}

function convertCnyToLyd(amountCNY, rates = {}) {
  if (rates.CNY_LYD !== undefined && rates.CNY_LYD !== null && rates.CNY_LYD !== '') {
    const fx = accounting.makeFxSnapshot(rates, 'CNY', 'LYD');
    return { amountLYD: accounting.convert(amountCNY, fx), path: ['CNY_LYD'] };
  }
  if (rates.CNY_USD !== undefined && rates.CNY_USD !== null && rates.CNY_USD !== ''
    && rates.USD_LYD !== undefined && rates.USD_LYD !== null && rates.USD_LYD !== '') {
    const usd = accounting.convert(amountCNY, accounting.makeFxSnapshot(rates, 'CNY', 'USD'));
    const lyd = accounting.convert(usd, accounting.makeFxSnapshot(rates, 'USD', 'LYD'));
    return { amountLYD: lyd, amountUSD: usd, path: ['CNY_USD', 'USD_LYD'] };
  }
  return null;
}

function calculateChinaShoppingQuote(input = {}, config = {}) {
  const missing = [];
  const marketplace = String(input.marketplace || '').trim().toLowerCase();
  if (!MARKETPLACES.includes(marketplace)) throw new Error('اختر 1688 أو Taobao.');
  const status = String(input.priceStatus || '').trim();
  if (!['single', 'manual', 'admin_confirmed'].includes(status)) {
    return { complete: false, needsAdminConfirmation: true, missing: ['سعر وحدة مؤكد؛ نطاق السعر أو السعر غير المتاح لا يكفي لحساب رقم واحد.'], configVersion: Number(config.version || 0) };
  }
  if (!config.chinaShopping?.enabled) {
    return { complete: false, needsAdminConfirmation: true, missing: ['إعدادات تسعير الطلبات عبر الروابط غير مفعلة من الإدارة.'], configVersion: Number(config.version || 0) };
  }
  try { validateSettings(config); } catch (error) {
    return { complete: false, needsAdminConfirmation: true, missing: [error.message], configVersion: Number(config.version || 0) };
  }

  let unitPriceCNY;
  let quantity;
  let domesticDeliveryCNY;
  if (input.domesticDeliveryCNY === undefined || input.domesticDeliveryCNY === null || input.domesticDeliveryCNY === '') {
    return { complete: false, needsAdminConfirmation: true, missing: ['تكلفة التوصيل المحلي غير معروفة؛ أدخل قيمة المورد بعد التأكد أو 0 إذا أكد عدم وجودها.'], configVersion: Number(config.version || 0) };
  }
  try {
    unitPriceCNY = accounting.positive(input.unitPriceCNY, 'سعر الوحدة باليوان');
    quantity = accounting.positive(input.quantity ?? '1', 'الكمية');
    domesticDeliveryCNY = accounting.nonnegative(input.domesticDeliveryCNY, 'التوصيل المحلي');
  } catch (error) { throw new Error(error.message); }
  const quantityNumber = Number(quantity);
  if (!Number.isInteger(quantityNumber) || quantityNumber > 5000) throw new Error('الكمية يجب أن تكون عدداً صحيحاً بين 1 و5000.');

  const purchase = accounting.calculatePurchasing({
    unitPriceCNY,
    quantity,
    domesticDeliveryCNY,
    commissionTiers: Array.isArray(config.commissionTiers) ? config.commissionTiers : []
  });
  if (!purchase.complete) missing.push('شريحة عمولة شراء تغطي قيمة الطلب في إعدادات المحاسبة.');

  const marketFee = config.chinaShopping.marketplaceFees[marketplace];
  const serviceFees = config.chinaShopping.serviceFees;
  const profit = config.chinaShopping.profit;
  for (const [value, label] of [[marketFee, `رسوم ${marketplace}`], [serviceFees, 'رسوم خدمة سند'], [profit, 'الربح']]) {
    if (!value || typeof value.enabled !== 'boolean') missing.push(`${label} غير مهيأ.`);
  }
  const rates = config.exchangeRates || {};
  let converted = null;
  if (purchase.complete && !missing.some((x) => /غير مهيأ/.test(x))) {
    const commissionCNY = purchase.commissionCNY;
    const baseForMarketFee = accounting.add(purchase.totalCostCNY, commissionCNY);
    const marketplaceFeeCNY = feeAmount(baseForMarketFee, marketFee, `رسوم ${marketplace}`);
    const baseForService = accounting.add(baseForMarketFee, marketplaceFeeCNY);
    const serviceFeeCNY = feeAmount(baseForService, serviceFees, 'رسوم خدمة سند');
    const baseForProfit = accounting.add(baseForService, serviceFeeCNY);
    const profitCNY = feeAmount(baseForProfit, profit, 'الربح');
    const totalCNY = accounting.decimal(accounting.add(baseForProfit, profitCNY));
    converted = convertCnyToLyd(totalCNY, rates);
    if (!converted) missing.push('سعر CNY→LYD أو المعدلان CNY→USD وUSD→LYD في إعدادات المحاسبة.');
    else {
      return {
        complete: true,
        needsAdminConfirmation: true,
        marketplace,
        currency: 'CNY',
        productSubtotalCNY: purchase.productSubtotalCNY,
        domesticDeliveryCNY: purchase.domesticDeliveryCNY,
        purchaseCommissionCNY: purchase.commissionCNY,
        marketplaceFeeCNY,
        serviceFeeCNY,
        configuredProfitCNY: profitCNY,
        totalCNY,
        totalUSD: converted.amountUSD || null,
        totalLYD: converted.amountLYD,
        fxPath: converted.path,
        shippingIncluded: false,
        shippingNote: 'الشحن غير محسوب؛ يضاف بعد معرفة الوزن أو الحجم وفئة الشحن المعتمدة.',
        configVersion: Number(config.version || 0)
      };
    }
  }
  return { complete: false, needsAdminConfirmation: true, missing, configVersion: Number(config.version || 0) };
}

module.exports = { MARKETPLACES, validateSettings, calculateChinaShoppingQuote };

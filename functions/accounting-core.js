'use strict';
const SCALE = 10000n;
function units(value, label = 'المبلغ') {
  if (typeof value === 'bigint') return value;
  const text = String(value ?? '').trim();
  if (!/^-?\d+(?:\.\d{1,8})?$/.test(text)) throw new Error(`${label} غير صالح.`);
  const neg = text.startsWith('-'); const raw = neg ? text.slice(1) : text;
  const [whole, frac = ''] = raw.split('.');
  const n = BigInt(whole) * SCALE + BigInt((frac + '0000').slice(0, 4)) + (frac.length > 4 && Number(frac[4]) >= 5 ? 1n : 0n);
  return neg ? -n : n;
}
function decimal(v) { const n = typeof v === 'bigint' ? v : units(v); const neg = n < 0n; const a = neg ? -n : n; return `${neg ? '-' : ''}${a / SCALE}.${String(a % SCALE).padStart(4, '0')}`; }
function multiply(a, b) { return (units(a) * units(b) + SCALE / 2n) / SCALE; }
function divide(a, b) { const d = units(b); if (!d) throw new Error('لا يمكن القسمة على صفر.'); const n = units(a) * SCALE; const absD = d < 0n ? -d : d; return ((n < 0n) !== (d < 0n) ? n - absD / 2n : n + absD / 2n) / d; }
function add(...v) { return v.reduce((s, x) => s + units(x), 0n); }
function subtract(a, b) { return units(a) - units(b); }
function positive(v, label) { const n = units(v, label); if (n <= 0n) throw new Error(`${label} يجب أن يكون أكبر من صفر.`); return decimal(n); }
function nonnegative(v, label) { const n = units(v, label); if (n < 0n) throw new Error(`${label} لا يمكن أن يكون سالباً.`); return decimal(n); }
const CURRENCIES = ['CNY', 'USD', 'LYD'];
function calculateShipping({ method, quantity, supplierRate, sellingRate }) {
  const q = nonnegative(quantity, 'الوزن أو الحجم');
  if (!supplierRate || !sellingRate) return { complete: false, missing: [!supplierRate && 'تكلفة المورد', !sellingRate && 'سعر العميل'].filter(Boolean) };
  const supplier = positive(supplierRate, 'تكلفة المورد'); const selling = positive(sellingRate, 'سعر العميل');
  return { complete: true, method, quantity: q, customerRevenue: decimal(multiply(q, selling)), supplierCost: decimal(multiply(q, supplier)), profit: decimal(multiply(q, subtract(selling, supplier))) };
}
function calculateShippingBreakdown({ method, quantity, transportationCostRate = null, mukhtarRate, personalProfitRate }) {
  if (!['air', 'sea'].includes(method)) throw new Error('طريقة الشحن غير صالحة.');
  const q = positive(quantity, method === 'air' ? 'الوزن بالكيلوجرام' : 'الحجم بالمتر المكعب');
  if (mukhtarRate === undefined || mukhtarRate === null || String(mukhtarRate).trim() === '') throw new Error('حصة مختار لكل وحدة غير مهيأة.');
  if (personalProfitRate === undefined || personalProfitRate === null || String(personalProfitRate).trim() === '') throw new Error('الربح الشخصي لكل وحدة غير مهيأ.');
  const mukhtar = positive(mukhtarRate, 'حصة مختار لكل وحدة');
  const personal = nonnegative(personalProfitRate, 'الربح الشخصي لكل وحدة');
  const customerRate = add(mukhtar, personal);
  const transportation = transportationCostRate === undefined || transportationCostRate === null || String(transportationCostRate).trim() === ''
    ? null : nonnegative(transportationCostRate, 'تكلفة النقل الفعلية لكل وحدة');
  return {
    complete: true, method, unit: method === 'air' ? 'KG' : 'CBM', quantity: q,
    mukhtarRatePerUnit: decimal(mukhtar), personalProfitRatePerUnit: decimal(personal), customerRatePerUnit: decimal(customerRate),
    transportationCostRatePerUnit: transportation === null ? null : decimal(transportation),
    mukhtarAmount: decimal(multiply(q, mukhtar)), personalProfit: decimal(multiply(q, personal)), customerRevenue: decimal(multiply(q, customerRate)),
    transportationCost: transportation === null ? null : decimal(multiply(q, transportation)),
    grossMarginAfterTransportation: transportation === null ? null : decimal(subtract(multiply(q, customerRate), multiply(q, transportation)))
  };
}
function calculatePurchasing({ unitPriceCNY, quantity, domesticDeliveryCNY = '0', commissionTiers = [] }) {
  const subtotal = multiply(positive(unitPriceCNY, 'سعر الوحدة'), positive(quantity, 'الكمية'));
  const delivery = units(nonnegative(domesticDeliveryCNY, 'التوصيل المحلي')); const cost = subtotal + delivery;
  const tier = [...commissionTiers].sort((a, b) => units(a.minCNY) < units(b.minCNY) ? -1 : 1).find((t) => cost >= units(t.minCNY) && (t.maxCNY == null || cost <= units(t.maxCNY)));
  if (!tier || tier.percent === undefined || tier.percent === null) return { complete: false, requiresConfiguration: true, productSubtotalCNY: decimal(subtotal), domesticDeliveryCNY: decimal(delivery), totalCostCNY: decimal(cost), commissionCNY: null, finalCustomerPriceCNY: null };
  const commission = divide(multiply(decimal(cost), String(tier.percent)), '100');
  return { complete: true, productSubtotalCNY: decimal(subtotal), domesticDeliveryCNY: decimal(delivery), totalCostCNY: decimal(cost), commissionPercent: String(tier.percent), commissionCNY: decimal(commission), finalCustomerPriceCNY: decimal(cost + commission) };
}
function buildPurchaseAccountingRecord(input, { rates, configVersion = 0, actorUid, id, createdAt, dateKey }) {
  const productName = String(input.productName || '').trim();
  if (!productName || productName.length > 240) throw new Error('اسم المنتج مطلوب وبحد أقصى 240 حرفاً.');
  const quantity = positive(input.quantity, 'الكمية');
  const unitPriceCNY = nonnegative(input.unitPriceCNY, 'سعر الوحدة');
  const productSubtotalCNY = decimal(multiply(quantity, unitPriceCNY));
  const domesticDeliveryCNY = nonnegative(input.domesticDeliveryCNY ?? '0', 'التوصيل المحلي');
  const otherCostCNY = nonnegative(input.otherCostCNY ?? '0', 'التكاليف الأخرى');
  const totalCostCNY = decimal(add(productSubtotalCNY, domesticDeliveryCNY, otherCostCNY));
  const customerPriceCNY = positive(input.customerPriceCNY, 'سعر العميل');
  const mukhtarShareCNY = nonnegative(input.mukhtarShareCNY, 'حصة مختار');
  const collectedCNY = nonnegative(input.collectedCNY, 'المبلغ المحصل');
  if (units(collectedCNY) > units(customerPriceCNY)) throw new Error('المبلغ المحصل يتجاوز سعر العميل.');
  const personalProfitCNY = decimal(subtract(subtract(customerPriceCNY, totalCostCNY), mukhtarShareCNY));
  const fxRates = rates || {};
  if (fxRates.PURCHASE_CNY_USD === undefined || fxRates.PURCHASE_CNY_USD === null || fxRates.PURCHASE_CNY_USD === '' || fxRates.PURCHASE_CNY_LYD === undefined || fxRates.PURCHASE_CNY_LYD === null || fxRates.PURCHASE_CNY_LYD === '') throw new Error('معدلا سعر الصرف للشراء PURCHASE_CNY_USD وPURCHASE_CNY_LYD غير مهيئين.');
  const fxSnapshot = {
    purchaseCNYtoUSD: makeFxSnapshot({ CNY_USD: fxRates.PURCHASE_CNY_USD }, 'CNY', 'USD'),
    purchaseCNYtoLYD: makeFxSnapshot({ CNY_LYD: fxRates.PURCHASE_CNY_LYD }, 'CNY', 'LYD')
  };
  return {
    id, purchaseNo: `PUR-${String(id).slice(-10).toUpperCase()}`, type: 'purchase', productName,
    productUrl: String(input.productUrl || '').trim().slice(0, 1500), orderId: String(input.orderId || '').trim().slice(0, 120),
    customerUid: String(input.customerUid || '').trim().slice(0, 128), quantity, currency: 'CNY', unitPriceCNY,
    productSubtotalCNY, domesticDeliveryCNY, otherCostCNY, totalCostCNY, customerPriceCNY,
    mukhtarShareCNY, personalProfitCNY, collectedCNY, balanceCNY: decimal(subtract(customerPriceCNY, collectedCNY)),
    paymentStatus: units(collectedCNY) === 0n ? 'unpaid' : units(collectedCNY) === units(customerPriceCNY) ? 'paid' : 'partial',
    totalCostUSDSnapshot: convert(totalCostCNY, fxSnapshot.purchaseCNYtoUSD), totalCostLYDSnapshot: convert(totalCostCNY, fxSnapshot.purchaseCNYtoLYD),
    customerPriceUSDSnapshot: convert(customerPriceCNY, fxSnapshot.purchaseCNYtoUSD), customerPriceLYDSnapshot: convert(customerPriceCNY, fxSnapshot.purchaseCNYtoLYD),
    personalProfitUSDSnapshot: convert(personalProfitCNY, fxSnapshot.purchaseCNYtoUSD), personalProfitLYDSnapshot: convert(personalProfitCNY, fxSnapshot.purchaseCNYtoLYD),
    payments: units(collectedCNY) > 0n ? { initial: { id: 'initial', amount: collectedCNY, currency: 'CNY', method: 'collection-at-purchase', reference: '', paidAt: Number(createdAt), dateKey, recordedBy: String(actorUid || '') } } : {},
    fxSnapshot, configVersion: Number(configVersion || 0), createdAt: Number(createdAt), dateKey,
    recordedBy: String(actorUid || ''), notes: String(input.notes || '').slice(0, 1000)
  };
}
function validatePurchaseOrderLink(order, customerUid) {
  if (!order || typeof order !== 'object') throw new Error('الطلب المرتبط غير موجود؛ حدّث قائمة الطلبات وحاول مجدداً.');
  if (!String(customerUid || '').trim() || String(order.uid || '').trim() !== String(customerUid).trim()) throw new Error('الطلب المرتبط لا يخص العميل المحدد.');
  return true;
}
function summarizePurchases(purchases, dateKey) {
  const rows = (purchases || []).filter((x) => (x.dateKey || tripoliDateKey(x.createdAt || 0)) === dateKey);
  const sum = (key) => decimal(rows.reduce((total, x) => total + units(x[key] || '0'), 0n));
  const collection = decimal((purchases || []).reduce((total, purchase) => total + Object.values(purchase.payments || {}).filter((payment) => payment.dateKey === dateKey).reduce((subtotal, payment) => subtotal + units(payment.amount || '0'), 0n), 0n));
  return { date: dateKey, count: rows.length, costCNY: sum('totalCostCNY'), customerRevenueCNY: sum('customerPriceCNY'),
    mukhtarShareCNY: sum('mukhtarShareCNY'), personalProfitCNY: sum('personalProfitCNY'), collectedCNY: collection,
    customerBalanceCNY: sum('balanceCNY'), purchaseIds: rows.map((x) => x.id) };
}
function invoiceBalance(total, paid) { const r = units(total) - units(paid); if (r < 0n) throw new Error('إجمالي المدفوعات يتجاوز قيمة الفاتورة.'); return { total: decimal(units(total)), paid: decimal(units(paid)), balance: decimal(r), paymentStatus: r === 0n ? 'paid' : units(paid) > 0n ? 'partial' : 'unpaid' }; }
function makeFxSnapshot(rates, sourceCurrency, destinationCurrency) {
  if (!CURRENCIES.includes(sourceCurrency) || !CURRENCIES.includes(destinationCurrency)) throw new Error('العملة غير مدعومة.');
  if (sourceCurrency === destinationCurrency) return { sourceCurrency, destinationCurrency, rate: '1.0000', rates: { ...rates } };
  const key = `${sourceCurrency}_${destinationCurrency}`; const rate = rates?.[key];
  if (rate === undefined || rate === null || units(rate) <= 0n) throw new Error(`سعر الصرف ${key} غير مهيأ؛ يلزم إدخاله من الإدارة.`);
  return { sourceCurrency, destinationCurrency, rate: positive(rate, `سعر ${key}`), rates: { ...rates } };
}
function convert(amount, fx) { return decimal(multiply(amount, fx.rate)); }
function tripoliDateKey(value) { const date = new Date(Number(value)); return new Intl.DateTimeFormat('en-CA', { timeZone: 'Africa/Tripoli', year: 'numeric', month: '2-digit', day: '2-digit' }).format(date); }
function summarizeDay(records, dateKey) {
  const day = (x) => x.dateKey || tripoliDateKey(x.createdAt || x.date || 0);
  const invoices = records.invoices.filter((x) => day(x) === dateKey);
  const payments = records.payments.filter((x) => day(x) === dateKey);
  const expenses = records.expenses.filter((x) => day(x) === dateKey);
  const sum = (items, fn) => decimal(items.reduce((s, x) => s + units(fn(x) || '0'), 0n));
  const byCurrency = Object.fromEntries(CURRENCIES.map((currency) => {
    const currInvoices = invoices.filter((x) => x.currency === currency);
    const currPayments = payments.filter((x) => x.currency === currency);
    const currExpenses = expenses.filter((x) => x.currency === currency);
    const revenue = sum(currInvoices, (x) => x.totalAmount);
    const directCosts = sum(currInvoices, (x) => x.internal?.currency === currency ? x.internal.totalDirectCost : '0');
    const expenseTotal = sum(currExpenses, (x) => x.amount);
    return [currency, { revenue, directCosts, expenses: expenseTotal, collected: sum(currPayments, (x) => x.amount),
      customerBalances: sum(currInvoices, (x) => x.balance), grossProfit: decimal(units(revenue) - units(directCosts)),
      netProfit: decimal(units(revenue) - units(directCosts) - units(expenseTotal)) }];
  }));
  return { date: dateKey, invoiceCount: invoices.length, paymentCount: payments.length, expenseCount: expenses.length,
    byCurrency, invoiceIds: invoices.map((x) => x.id), paymentIds: payments.map((x) => x.id), expenseIds: expenses.map((x) => x.id) };
}
module.exports = { SCALE: String(SCALE), units, decimal, multiply, divide, add, subtract, positive, nonnegative, CURRENCIES, calculateShipping, calculateShippingBreakdown, calculatePurchasing, buildPurchaseAccountingRecord, validatePurchaseOrderLink, summarizePurchases, invoiceBalance, makeFxSnapshot, convert, tripoliDateKey, summarizeDay };

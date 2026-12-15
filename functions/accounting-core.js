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
function calculatePurchasing({ unitPriceCNY, quantity, domesticDeliveryCNY = '0', commissionTiers = [] }) {
  const subtotal = multiply(positive(unitPriceCNY, 'سعر الوحدة'), positive(quantity, 'الكمية'));
  const delivery = units(nonnegative(domesticDeliveryCNY, 'التوصيل المحلي')); const cost = subtotal + delivery;
  const tier = [...commissionTiers].sort((a, b) => units(a.minCNY) < units(b.minCNY) ? -1 : 1).find((t) => cost >= units(t.minCNY) && (t.maxCNY == null || cost <= units(t.maxCNY)));
  if (!tier || tier.percent === undefined || tier.percent === null) return { complete: false, requiresConfiguration: true, productSubtotalCNY: decimal(subtotal), domesticDeliveryCNY: decimal(delivery), totalCostCNY: decimal(cost), commissionCNY: null, finalCustomerPriceCNY: null };
  const commission = divide(multiply(decimal(cost), String(tier.percent)), '100');
  return { complete: true, productSubtotalCNY: decimal(subtotal), domesticDeliveryCNY: decimal(delivery), totalCostCNY: decimal(cost), commissionPercent: String(tier.percent), commissionCNY: decimal(commission), finalCustomerPriceCNY: decimal(cost + commission) };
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
module.exports = { SCALE: String(SCALE), units, decimal, multiply, divide, add, subtract, positive, nonnegative, CURRENCIES, calculateShipping, calculatePurchasing, invoiceBalance, makeFxSnapshot, convert, tripoliDateKey, summarizeDay };

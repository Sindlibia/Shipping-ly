import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const a = require('../functions/accounting-core.js');

test('air freight acceptance example: $1,050 revenue, $1,000 cost, $50 profit', () => {
  assert.deepEqual(a.calculateShipping({method:'air',quantity:'100',supplierRate:'10',sellingRate:'10.50'}), {complete:true,method:'air',quantity:'100.0000',customerRevenue:'1050.0000',supplierCost:'1000.0000',profit:'50.0000'});
});
test('sea freight acceptance example: $2,200 revenue, $2,150 cost, $50 profit', () => {
  assert.equal(a.calculateShipping({method:'sea',quantity:'10',supplierRate:'215',sellingRate:'220'}).profit,'50.0000');
});
test('air shipment separates Mokhtar share, personal profit, customer amount, and unrelated transport cost', () => {
  const result=a.calculateShippingBreakdown({method:'air',quantity:'5',mukhtarRate:'10',personalProfitRate:'1',transportationCostRate:'7.25'});
  assert.equal(result.mukhtarAmount,'50.0000'); assert.equal(result.personalProfit,'5.0000'); assert.equal(result.customerRevenue,'55.0000');
  assert.equal(result.transportationCost,'36.2500'); assert.equal(result.grossMarginAfterTransportation,'18.7500');
});
test('sea shipment supports fractional CBM without mixing air units or rates', () => {
  const result=a.calculateShippingBreakdown({method:'sea',quantity:'0.25',mukhtarRate:'215',personalProfitRate:'5',transportationCostRate:'220'});
  assert.equal(result.unit,'CBM'); assert.equal(result.mukhtarAmount,'53.7500'); assert.equal(result.personalProfit,'1.2500'); assert.equal(result.customerRevenue,'55.0000'); assert.equal(result.transportationCost,'55.0000');
});
test('split shipping rates reject missing shares and negative personal profit', () => {
  assert.throws(()=>a.calculateShippingBreakdown({method:'air',quantity:'1',mukhtarRate:'10'}),/الربح الشخصي/);
  assert.throws(()=>a.calculateShippingBreakdown({method:'sea',quantity:'1',mukhtarRate:'215',personalProfitRate:'-1'}),/سالباً/);
});
test('purchasing commission uses cost including domestic delivery; tier 10%', () => {
  const result=a.calculatePurchasing({unitPriceCNY:'1000',quantity:'1',domesticDeliveryCNY:'100',commissionTiers:[{minCNY:'1',maxCNY:'1000',percent:'15'},{minCNY:'1000.0001',maxCNY:'10000',percent:'10'}]});
  assert.equal(result.totalCostCNY,'1100.0000'); assert.equal(result.commissionCNY,'110.0000'); assert.equal(result.finalCustomerPriceCNY,'1210.0000');
});
test('missing commission above configured ceiling requires configuration, not invented commission', () => {
  assert.equal(a.calculatePurchasing({unitPriceCNY:'100001',quantity:'1',commissionTiers:[{minCNY:'1',maxCNY:'100000',percent:'3'}]}).requiresConfiguration,true);
});
test('FX snapshots reject missing rates and remain immutable values', () => {
  assert.throws(()=>a.makeFxSnapshot({},'USD','LYD'),/غير مهيأ/);
  const snapshot=a.makeFxSnapshot({USD_LYD:'5.25'},'USD','LYD');
  assert.equal(a.convert('10',snapshot),'52.5000');
});
test('partial payment balance and status are accurate', () => {
  assert.deepEqual(a.invoiceBalance('1000','400'),{total:'1000.0000',paid:'400.0000',balance:'600.0000',paymentStatus:'partial'});
});
test('fixed point arithmetic avoids binary floating error', () => {
  assert.equal(a.decimal(a.add('0.1','0.2')),'0.3000');
});

test('daily close keeps currencies separate and snapshots profit/debt totals per currency', () => {
  const report = a.summarizeDay({
    invoices: [
      {id:'i1',dateKey:'2026-12-15',currency:'USD',totalAmount:'100',balance:'60',internal:{totalDirectCost:'70',currency:'USD'}},
      {id:'i2',dateKey:'2026-12-15',currency:'LYD',totalAmount:'50',balance:'50'}
    ],
    payments: [{id:'p1',dateKey:'2026-12-15',currency:'USD',amount:'40'}],
    expenses: [{id:'e1',dateKey:'2026-12-15',currency:'USD',amount:'5'}]
  }, '2026-12-15');
  assert.equal(report.invoiceCount,2);
  assert.equal(report.byCurrency.USD.revenue,'100.0000');
  assert.equal(report.byCurrency.USD.collected,'40.0000');
  assert.equal(report.byCurrency.USD.customerBalances,'60.0000');
  assert.equal(report.byCurrency.USD.netProfit,'25.0000');
  assert.equal(report.byCurrency.LYD.revenue,'50.0000');
});

test('purchase accounting records real cost, Mokhtar share, personal profit, collection, and scoped FX snapshots', () => {
  const record = a.buildPurchaseAccountingRecord({
    productName: 'منتج فعلي', customerUid: 'customer-1', quantity: '2', unitPriceCNY: '100',
    domesticDeliveryCNY: '10', otherCostCNY: '5', customerPriceCNY: '250', mukhtarShareCNY: '20', collectedCNY: '100'
  }, { rates: { PURCHASE_CNY_USD: '0.14', PURCHASE_CNY_LYD: '0.75' }, configVersion: 4, actorUid: 'admin-1', id: 'purchase-test-1', createdAt: 1000, dateKey: '2026-12-27' });
  assert.equal(record.totalCostCNY, '215.0000');
  assert.equal(record.personalProfitCNY, '15.0000');
  assert.equal(record.balanceCNY, '150.0000');
  assert.equal(record.paymentStatus, 'partial');
  assert.equal(record.fxSnapshot.purchaseCNYtoUSD.rate, '0.1400');
  assert.equal(record.fxSnapshot.purchaseCNYtoLYD.rate, '0.7500');
  assert.equal(record.totalCostUSDSnapshot, '30.1000');
  assert.equal(record.totalCostLYDSnapshot, '161.2500');
  assert.equal(record.personalProfitUSDSnapshot, '2.1000');
  assert.equal(record.configVersion, 4);
  const summary = a.summarizePurchases([record], '2026-12-27');
  assert.equal(summary.count, 1);
  assert.equal(summary.mukhtarShareCNY, '20.0000');
  assert.equal(summary.personalProfitCNY, '15.0000');
  assert.equal(summary.collectedCNY, '100.0000');
  const laterPayment = { ...record, payments: { ...record.payments, later: { id: 'later', amount: '20', dateKey: '2026-12-28' } } };
  assert.equal(a.summarizePurchases([laterPayment], '2026-12-27').collectedCNY, '100.0000');
  assert.equal(a.summarizePurchases([laterPayment], '2026-12-28').collectedCNY, '20.0000');
});

test('purchase accounting refuses incomplete FX, overcollection, and invalid shares rather than inventing values', () => {
  const base = { productName: 'منتج', quantity: '1', unitPriceCNY: '10', customerPriceCNY: '12', mukhtarShareCNY: '1', collectedCNY: '0' };
  const meta = { rates: {}, actorUid: 'admin', id: 'purchase-1', createdAt: 1, dateKey: '2026-12-27' };
  assert.throws(() => a.buildPurchaseAccountingRecord(base, meta), /سعر الصرف/);
  assert.throws(() => a.buildPurchaseAccountingRecord({ ...base, collectedCNY: '13' }, { ...meta, rates: { PURCHASE_CNY_USD: '0.14', PURCHASE_CNY_LYD: '0.75' } }), /يتجاوز سعر العميل/);
  assert.throws(() => a.buildPurchaseAccountingRecord({ ...base, mukhtarShareCNY: '-1' }, { ...meta, rates: { PURCHASE_CNY_USD: '0.14', PURCHASE_CNY_LYD: '0.75' } }), /سالباً/);
});

test('purchase-order linking requires an existing order owned by the selected customer', () => {
  assert.equal(a.validatePurchaseOrderLink({ uid: 'customer-1', orderId: 'SN-1' }, 'customer-1'), true);
  assert.throws(() => a.validatePurchaseOrderLink(null, 'customer-1'), /غير موجود/);
  assert.throws(() => a.validatePurchaseOrderLink({ uid: 'customer-2' }, 'customer-1'), /لا يخص العميل/);
});

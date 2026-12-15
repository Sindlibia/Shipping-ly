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

'use strict';
const { onCall, HttpsError } = require('firebase-functions/v2/https');
const crypto = require('node:crypto');
const accounting = require('./accounting-core');
const chinaShoppingPricing = require('./china-shopping-pricing-core');
const { isAdminRecord } = require('./admin-permissions');

module.exports = (db) => {
  async function actorFor(request) {
    if (!request.auth || request.auth.token?.firebase?.sign_in_provider === 'anonymous') throw new HttpsError('unauthenticated', 'سجّل الدخول لمتابعة العملية المالية.');
    const uid = request.auth.uid;
    const [admin, role] = await Promise.all([db.ref(`admins/${uid}`).once('value'), db.ref(`accountingRoles/${uid}`).once('value')]);
    const roleValue = role.val(); const isAdmin = isAdminRecord(admin.val());
    if (!isAdmin && !['employee', 'accountant'].includes(roleValue?.role || roleValue)) throw new HttpsError('permission-denied', 'لا توجد صلاحية محاسبية لهذا الحساب.');
    return { uid, isAdmin, role: isAdmin ? 'admin' : (roleValue?.role || roleValue) };
  }
  function dateKey(value = Date.now()) {
    if (typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value)) return value;
    const n = Number(value); if (!Number.isFinite(n)) throw new HttpsError('invalid-argument', 'التاريخ غير صالح.');
    return accounting.tripoliDateKey(n);
  }
  async function dayOpen(key) { if ((await db.ref(`financialAccounting/closings/${key}`).once('value')).exists()) throw new HttpsError('failed-precondition', 'هذا اليوم مقفل؛ سجّل تسوية موثقة بدلاً من تعديل السجل المقفل.'); }
  function customerCopy(invoice) {
    const { internal, audit, payments, ...pub } = invoice;
    if (payments) pub.payments = Object.fromEntries(Object.entries(payments).map(([id, p]) => [id, { amount: p.amount, currency: p.currency, method: p.method, reference: p.reference, paidAt: p.paidAt }]));
    return pub;
  }
  const wrap = (fn) => onCall({ region: 'europe-west1' }, async (request) => { try { return await fn(request); } catch (e) { if (e instanceof HttpsError) throw e; throw new HttpsError('failed-precondition', e?.message || 'تعذر تنفيذ العملية المحاسبية.'); } });
  const api = {};

  api.accountingGetData = wrap(async (request) => {
    const actor = await actorFor(request);
    const [cfg, isnap, esnap, csnap, psnap] = await Promise.all([
      db.ref('financialAccounting/config').once('value'), db.ref('financialAccounting/invoices').once('value'),
      actor.isAdmin ? db.ref('financialAccounting/expenses').once('value') : Promise.resolve(null),
      actor.isAdmin ? db.ref('financialAccounting/closings').once('value') : Promise.resolve(null),
      actor.isAdmin ? db.ref('financialAccounting/purchases').once('value') : Promise.resolve(null)
    ]);
    const invoices = Object.entries(isnap.val() || {}).filter(([, x]) => actor.isAdmin || x.createdBy === actor.uid).map(([id, x]) => {
      const item = { id, ...x }; if (!actor.isAdmin) delete item.internal; return item;
    }).sort((a, b) => b.createdAt - a.createdAt);
    const payments = invoices.flatMap((i) => Object.values(i.payments || {}).map((p) => ({ ...p, invoiceId: i.id, invoiceNo: i.invoiceNo, customerUid: i.customerUid })));
    const expenses = actor.isAdmin ? Object.entries(esnap?.val() || {}).map(([id, x]) => ({ id, ...x })) : [];
    const purchases = actor.isAdmin ? Object.entries(psnap?.val() || {}).map(([id, x]) => ({ id, ...x })).sort((a, b) => b.createdAt - a.createdAt) : [];
    const reportDate = dateKey(request.data?.date || Date.now());
    const summary = accounting.summarizeDay({ invoices, payments, expenses }, reportDate);
    const purchaseSummary = actor.isAdmin ? accounting.summarizePurchases(purchases, reportDate) : null;
    return { config: actor.isAdmin ? cfg.val() || {} : {}, invoices, payments, expenses, purchases,
      closings: actor.isAdmin ? csnap?.val() || {} : {}, role: actor.role, summary, purchaseSummary };
  });

  api.accountingSaveConfig = wrap(async (request) => {
    const actor = await actorFor(request); if (!actor.isAdmin) throw new HttpsError('permission-denied', 'تعديل الإعدادات للمدير فقط.');
    const input = request.data?.config; if (!input || typeof input !== 'object') throw new HttpsError('invalid-argument', 'الإعدادات غير صالحة.');
    let previous = null;
    const result = await db.ref('financialAccounting/config').transaction((current) => {
      previous = current || null; const next = { ...input, version: Number(current?.version || 0) + 1, updatedAt: Date.now(), updatedBy: actor.uid };
      next.categories = next.categories && typeof next.categories === 'object' ? next.categories : {};
      next.expenseCategories = next.expenseCategories && typeof next.expenseCategories === 'object' ? next.expenseCategories : {};
      next.commissionTiers = Array.isArray(next.commissionTiers) ? next.commissionTiers : [];
      next.exchangeRates = next.exchangeRates && typeof next.exchangeRates === 'object' ? next.exchangeRates : {};
      for (const [k, v] of Object.entries(next.exchangeRates)) accounting.positive(v, `سعر الصرف ${k}`);
      for (const t of next.commissionTiers) {
        accounting.nonnegative(t.minCNY, 'حد العمولة'); if (t.maxCNY != null) accounting.nonnegative(t.maxCNY, 'حد العمولة الأعلى');
        if (t.percent != null && (accounting.units(t.percent) < 0n || accounting.units(t.percent) > accounting.units('100'))) throw new Error('نسبة العمولة يجب أن تكون بين صفر و100.');
      }
      chinaShoppingPricing.validateSettings(next);
      return next;
    });
    if (!result.committed) throw new HttpsError('aborted', 'تعذر حفظ الإعدادات.');
    const next = result.snapshot.val(); const history = db.ref('financialAccounting/configHistory').push(); const log = db.ref('financialAccounting/audit').push();
    await db.ref().update({ [`financialAccounting/configHistory/${history.key}`]: { previous, next, reason: String(request.data?.reason || '').slice(0, 500), changedAt: next.updatedAt, changedBy: actor.uid }, [`financialAccounting/audit/${log.key}`]: { action: 'config-updated', previous, next, reason: String(request.data?.reason || '').slice(0, 500), actorUid: actor.uid, at: next.updatedAt } });
    return { version: next.version, updatedAt: next.updatedAt };
  });

  api.accountingCreateInvoice = wrap(async (request) => {
    const actor = await actorFor(request); const d = request.data || {}; const uid = String(d.customerUid || '').trim(); const currency = String(d.currency || 'LYD').toUpperCase();
    if (!uid || uid.length > 128 || !accounting.CURRENCIES.includes(currency)) throw new HttpsError('invalid-argument', 'بيانات العميل أو العملة غير صالحة.');
    const userSnap = await db.ref(`users/${uid}`).once('value'); if (!userSnap.exists()) throw new HttpsError('not-found', 'حساب العميل غير موجود.');
    if (!Array.isArray(d.items) || !d.items.length || d.items.length > 100) throw new HttpsError('invalid-argument', 'الفاتورة تحتاج بنوداً صالحة.');
    let total = 0n;
    const items = d.items.map((x) => {
      const amount = accounting.nonnegative(x.amount, 'قيمة البند'); const quantity = accounting.positive(x.quantity ?? '1', 'الكمية'); const unitPrice = accounting.nonnegative(x.unitPrice ?? x.amount, 'سعر الوحدة');
      if (accounting.multiply(quantity, unitPrice) !== accounting.units(amount)) throw new Error('قيمة البند لا تطابق الكمية × سعر الوحدة.');
      total += accounting.units(amount); return { description: String(x.description || '').slice(0, 240), quantity, unitPrice, amount, currency, image: String(x.image || '').slice(0, 1500), sourceUrl: String(x.sourceUrl || '').slice(0, 1500) };
    });
    if (total <= 0n) throw new HttpsError('invalid-argument', 'قيمة الفاتورة يجب أن تكون أكبر من صفر.');
    const cfg = (await db.ref('financialAccounting/config').once('value')).val() || {}; const fx = accounting.makeFxSnapshot(cfg.exchangeRates || {}, currency, 'LYD');
    const createdAt = Date.now(); const businessDate = dateKey(createdAt); await dayOpen(businessDate);
    let number; const counter = await db.ref('financialAccounting/nextInvoiceSequence').transaction((v) => { number = Number(v || 0) + 1; return number; });
    if (!counter.committed) throw new HttpsError('aborted', 'تعذر حجز رقم فاتورة فريد.');
    const invoiceRef = db.ref('financialAccounting/invoices').push(); const u = userSnap.val() || {}; const invoiceNo = `SAN-${String(number).padStart(7, '0')}`;
    const invoice = { id: invoiceRef.key, invoiceNo, customerUid: uid, customerName: String(d.customerName || u.fullName || u.displayName || '').slice(0, 120), customerPhone: String(d.customerPhone || u.whatsapp || u.phone || '').slice(0, 40), reference: String(d.reference || '').slice(0, 120), description: String(d.description || '').slice(0, 500), items, currency, totalAmount: accounting.decimal(total), paidAmount: '0.0000', balance: accounting.decimal(total), paymentStatus: 'unpaid', status: 'issued', createdAt, createdBy: actor.uid, dateKey: businessDate, exchangeRateSnapshot: fx, totalLYDSnapshot: accounting.convert(accounting.decimal(total), fx), configVersion: Number(cfg.version || 0), audit: { createdAt, createdBy: actor.uid } };
    if (actor.isAdmin && d.internal) invoice.internal = { totalDirectCost: accounting.nonnegative(d.internal.totalDirectCost || '0', 'التكلفة الداخلية'), currency, supplierCost: String(d.internal.supplierCost || '').slice(0, 100), notes: String(d.internal.notes || '').slice(0, 1000) };
    const log = db.ref('financialAccounting/audit').push(); await db.ref().update({ [`financialAccounting/invoices/${invoiceRef.key}`]: invoice, [`customerInvoices/${uid}/${invoiceRef.key}`]: customerCopy(invoice), [`financialAccounting/audit/${log.key}`]: { action: 'invoice-created', invoiceId: invoiceRef.key, invoiceNo, actorUid: actor.uid, at: createdAt } });
    return customerCopy(invoice);
  });

  api.accountingRecordPayment = wrap(async (request) => {
    const actor = await actorFor(request); const d = request.data || {}; const id = String(d.invoiceId || '').trim(); const idem = String(d.idempotencyKey || '').trim();
    if (!id || !idem || idem.length > 120) throw new HttpsError('invalid-argument', 'رقم الفاتورة ومعرّف فريد للدفعة مطلوبان.');
    const now = Date.now(); const key = dateKey(now); await dayOpen(key); const amount = accounting.positive(d.amount, 'مبلغ الدفعة'); const currency = String(d.currency || '').toUpperCase(); const paymentRef = db.ref('financialAccounting/invoices').push(); let reason = '';
    const ref = db.ref(`financialAccounting/invoices/${id}`);
    const tx = await ref.transaction((invoice) => {
      if (!invoice) { reason = 'الفاتورة غير موجودة.'; return; }
      if (invoice.status !== 'issued') { reason = 'الفاتورة ليست مفتوحة للدفع.'; return; }
      if (invoice.currency !== currency) { reason = 'عملة الدفعة يجب أن تطابق عملة الفاتورة.'; return; }
      const pays = invoice.payments || {}; if (Object.values(pays).some((p) => p.idempotencyKey === idem)) return invoice;
      const paid = accounting.units(invoice.paidAmount || '0') + accounting.units(amount); if (paid > accounting.units(invoice.totalAmount)) { reason = 'الدفعة تتجاوز الرصيد.'; return; }
      const balance = accounting.invoiceBalance(invoice.totalAmount, accounting.decimal(paid));
      return { ...invoice, paidAmount: balance.paid, balance: balance.balance, paymentStatus: balance.paymentStatus, payments: { ...pays, [paymentRef.key]: { id: paymentRef.key, amount, currency, method: String(d.method || 'unspecified').slice(0, 50), reference: String(d.reference || '').slice(0, 120), notes: String(d.notes || '').slice(0, 500), paidAt: now, dateKey: key, recordedBy: actor.uid, idempotencyKey: idem } } };
    });
    if (reason) throw new HttpsError('failed-precondition', reason); if (!tx.committed) throw new HttpsError('aborted', 'تعذر حفظ الدفعة.');
    const invoice = tx.snapshot.val(); const payment = Object.values(invoice.payments || {}).find((p) => p.idempotencyKey === idem); if (!payment) throw new HttpsError('internal', 'تعذر العثور على إيصال الدفعة.');
    const log = db.ref('financialAccounting/audit').push(); await db.ref().update({ [`customerInvoices/${invoice.customerUid}/${id}`]: customerCopy(invoice), [`financialAccounting/audit/${log.key}`]: { action: 'payment-recorded', invoiceId: id, paymentId: payment.id, actorUid: actor.uid, at: now } });
    return { payment, invoice: customerCopy(invoice) };
  });

  api.accountingRecordExpense = wrap(async (request) => {
    const actor = await actorFor(request); const d = request.data || {}; const cfg = (await db.ref('financialAccounting/config').once('value')).val() || {}; const category = String(d.category || '').trim();
    if (!category || !cfg.expenseCategories?.[category] || cfg.expenseCategories[category].active === false) throw new HttpsError('failed-precondition', 'اختر فئة مصروف مهيأة ونشطة من الإدارة.');
    const currency = String(d.currency || '').toUpperCase(); if (!accounting.CURRENCIES.includes(currency)) throw new HttpsError('invalid-argument', 'العملة يجب أن تكون CNY أو USD أو LYD.');
    const date = Number(d.date) || Date.now(); const key = dateKey(date); await dayOpen(key); const amount = accounting.positive(d.amount, 'قيمة المصروف'); const fx = accounting.makeFxSnapshot(cfg.exchangeRates || {}, currency, 'LYD');
    const ref = db.ref('financialAccounting/expenses').push(); const createdAt = Date.now(); const item = { id: ref.key, category, description: String(d.description || '').slice(0, 500), notes: String(d.notes || '').slice(0, 1000), amount, currency, amountLYDSnapshot: accounting.convert(amount, fx), fxSnapshot: fx, date, createdAt, dateKey: key, association: { type: String(d.associationType || 'general').slice(0, 40), id: String(d.associationId || '').slice(0, 120) }, recordedBy: actor.uid, receiptUrl: String(d.receiptUrl || '').slice(0, 1500) };
    const log = db.ref('financialAccounting/audit').push(); await db.ref().update({ [`financialAccounting/expenses/${ref.key}`]: item, [`financialAccounting/audit/${log.key}`]: { action: 'expense-recorded', expenseId: ref.key, actorUid: actor.uid, at: createdAt } }); return item;
  });

  api.accountingRecordPurchase = wrap(async (request) => {
    const actor = await actorFor(request);
    if (!actor.isAdmin) throw new HttpsError('permission-denied', 'تسجيل تفاصيل تكلفة الشراء وحصة مختار للمدير فقط.');
    const d = request.data || {}; const idem = String(d.idempotencyKey || '').trim();
    if (!/^[A-Za-z0-9_-]{8,120}$/.test(idem)) throw new HttpsError('invalid-argument', 'معرّف العملية غير صالح.');
    const uid = String(d.customerUid || '').trim();
    if (!uid || uid.length > 128) throw new HttpsError('invalid-argument', 'معرّف العميل مطلوب.');
    if (!(await db.ref(`users/${uid}`).once('value')).exists()) throw new HttpsError('not-found', 'حساب العميل غير موجود.');
    const orderId = String(d.orderId || '').trim();
    if (orderId && !/^[A-Za-z0-9_-]{1,120}$/.test(orderId)) throw new HttpsError('invalid-argument', 'معرّف الطلب غير صالح.');
    let linkedOrder = null;
    if (orderId) {
      linkedOrder = (await db.ref(`orders/${orderId}`).once('value')).val();
      try { accounting.validatePurchaseOrderLink(linkedOrder, uid); }
      catch (error) { throw new HttpsError('failed-precondition', error.message); }
    }
    const now = Date.now(); const key = dateKey(now); await dayOpen(key);
    const cfg = (await db.ref('financialAccounting/config').once('value')).val() || {};
    const id = `purchase-${Buffer.from(idem).toString('base64url')}`;
    const record = accounting.buildPurchaseAccountingRecord({ ...d, customerUid: uid }, { rates: cfg.exchangeRates || {}, configVersion: cfg.version || 0, actorUid: actor.uid, id, createdAt: now, dateKey: key });
    if (linkedOrder) record.orderDisplayId = String(linkedOrder.orderId || orderId).slice(0, 120);
    record.customerName = String(d.customerName || '').trim().slice(0, 120);
    record.payloadDigest = crypto.createHash('sha256').update(JSON.stringify({ customerUid: uid, productName: record.productName, productUrl: record.productUrl,
      orderId: record.orderId, quantity: record.quantity, unitPriceCNY: record.unitPriceCNY, domesticDeliveryCNY: record.domesticDeliveryCNY,
      otherCostCNY: record.otherCostCNY, customerPriceCNY: record.customerPriceCNY, mukhtarShareCNY: record.mukhtarShareCNY,
      collectedCNY: record.collectedCNY, notes: record.notes })).digest('hex');
    const tx = await db.ref(`financialAccounting/purchases/${id}`).transaction((current) => current || record);
    const saved = tx.snapshot.val();
    if (saved?.payloadDigest !== record.payloadDigest) throw new HttpsError('already-exists', 'استُخدم معرّف العملية لبيانات شراء مختلفة.');
    if (!tx.committed) return saved;
    const log = db.ref('financialAccounting/audit').push();
    await log.set({ action: 'purchase-recorded', purchaseId: id, purchaseNo: record.purchaseNo, actorUid: actor.uid, at: now });
    return saved;
  });

  api.accountingRecordPurchasePayment = wrap(async (request) => {
    const actor = await actorFor(request);
    if (!actor.isAdmin) throw new HttpsError('permission-denied', 'تسجيل دفعات الشراء للمدير فقط.');
    const d = request.data || {}; const purchaseId = String(d.purchaseId || '').trim(); const idem = String(d.idempotencyKey || '').trim();
    if (!/^purchase-[A-Za-z0-9_-]{8,180}$/.test(purchaseId) || !/^[A-Za-z0-9_-]{8,120}$/.test(idem)) throw new HttpsError('invalid-argument', 'معرّف الشراء أو الدفعة غير صالح.');
    const amount = accounting.positive(d.amount, 'مبلغ الدفعة'); const now = Date.now(); const key = dateKey(now); await dayOpen(key);
    const paymentId = `payment-${Buffer.from(idem).toString('base64url')}`;
    const method = String(d.method || 'unspecified').trim().slice(0, 50); const reference = String(d.reference || '').trim().slice(0, 120);
    const digest = crypto.createHash('sha256').update(JSON.stringify({ amount, method, reference })).digest('hex');
    let reason = ''; let duplicate = false;
    const ref = db.ref(`financialAccounting/purchases/${purchaseId}`);
    const tx = await ref.transaction((purchase) => {
      reason = ''; duplicate = false;
      if (!purchase) { reason = 'عملية الشراء غير موجودة.'; return; }
      const payments = purchase.payments || {}; const prior = payments[paymentId];
      if (prior) { if (prior.payloadDigest === digest) duplicate = true; else reason = 'استُخدم معرّف الدفعة لبيانات مختلفة.'; return; }
      const balance = accounting.units(purchase.balanceCNY || '0');
      if (accounting.units(amount) > balance) { reason = 'الدفعة تتجاوز رصيد عملية الشراء.'; return; }
      const collected = accounting.decimal(accounting.units(purchase.collectedCNY || '0') + accounting.units(amount));
      const remaining = accounting.decimal(balance - accounting.units(amount));
      const payment = { id: paymentId, amount, currency: 'CNY', method, reference, paidAt: now, dateKey: key, recordedBy: actor.uid, idempotencyKey: idem, payloadDigest: digest };
      return { ...purchase, collectedCNY: collected, balanceCNY: remaining, paymentStatus: accounting.units(remaining) === 0n ? 'paid' : 'partial', payments: { ...payments, [paymentId]: payment } };
    });
    if (reason) throw new HttpsError('failed-precondition', reason);
    const purchase = tx.snapshot.val();
    if (!purchase) throw new HttpsError('not-found', 'عملية الشراء غير موجودة.');
    if (!tx.committed && !duplicate) throw new HttpsError('aborted', 'تعذر حفظ دفعة الشراء.');
    const payment = purchase.payments?.[paymentId];
    if (!payment || payment.payloadDigest !== digest) throw new HttpsError('already-exists', 'استُخدم معرّف الدفعة لبيانات مختلفة.');
    if (!duplicate) { const log = db.ref('financialAccounting/audit').push(); await log.set({ action: 'purchase-payment-recorded', purchaseId, paymentId, actorUid: actor.uid, at: now }); }
    return { purchase, payment };
  });

  api.accountingCloseDay = wrap(async (request) => {
    const actor = await actorFor(request); if (!actor.isAdmin) throw new HttpsError('permission-denied', 'الإقفال اليومي للمدير فقط.'); const key = dateKey(request.data?.date);
    const closeRef = db.ref(`financialAccounting/closings/${key}`); if ((await closeRef.once('value')).exists()) throw new HttpsError('already-exists', 'اليوم مقفل سابقاً؛ لا يُستبدل الإقفال.');
    const [isnap, esnap, psnap] = await Promise.all([db.ref('financialAccounting/invoices').once('value'), db.ref('financialAccounting/expenses').once('value'), db.ref('financialAccounting/purchases').once('value')]);
    const invoices = Object.entries(isnap.val() || {}).map(([id, x]) => ({ id, ...x })); const purchases = Object.entries(psnap.val() || {}).map(([id, x]) => ({ id, ...x })); const records = { invoices, payments: invoices.flatMap((i) => Object.values(i.payments || {}).map((p) => ({ ...p, invoiceId: i.id }))), expenses: Object.entries(esnap.val() || {}).map(([id, x]) => ({ id, ...x })) };
    const summary = accounting.summarizeDay(records, key); const purchasePayments = purchases.flatMap((purchase) => Object.values(purchase.payments || {}).filter((payment) => payment.dateKey === key).map((payment) => ({ ...payment, purchaseId: purchase.id }))); const snapshot = { ...summary, purchaseSummary: accounting.summarizePurchases(purchases, key), includedPurchases: purchases.filter((x) => x.dateKey === key), includedPurchasePayments: purchasePayments, closedAt: Date.now(), closedBy: actor.uid, notes: String(request.data?.notes || '').slice(0, 1000), includedInvoices: invoices.filter((x) => x.dateKey === key), includedPayments: records.payments.filter((x) => x.dateKey === key), includedExpenses: records.expenses.filter((x) => x.dateKey === key) };
    let existed = false; const tx = await closeRef.transaction((current) => { if (current) { existed = true; return; } return snapshot; }); if (!tx.committed) throw new HttpsError(existed ? 'already-exists' : 'aborted', existed ? 'اليوم مقفل مسبقاً.' : 'تعذر حفظ الإقفال.');
    const log = db.ref('financialAccounting/audit').push(); await log.set({ action: 'daily-close-created', dateKey: key, actorUid: actor.uid, at: snapshot.closedAt }); return tx.snapshot.val();
  });

  api.accountingCalculateShipping = wrap(async (request) => {
    const actor = await actorFor(request); if (!actor.isAdmin) throw new HttpsError('permission-denied', 'تكلفة المورد والربح للمدير فقط.'); const { method, category, quantity } = request.data || {};
    if (!['air', 'sea'].includes(method) || typeof category !== 'string' || !/^[a-z0-9_-]{1,60}$/.test(category)) throw new HttpsError('invalid-argument', 'حدد طريقة وفئة شحن صحيحتين.');
    const unitEntry = (await db.ref(`shippingUnitPricing/${method}/${category}`).once('value')).val();
    if (unitEntry && unitEntry.mukhtarRatePerUnit !== undefined && unitEntry.personalProfitPerUnit !== undefined) {
      const breakdown = accounting.calculateShippingBreakdown({ method, quantity, mukhtarRate: unitEntry.mukhtarRatePerUnit, personalProfitRate: unitEntry.personalProfitPerUnit, transportationCostRate: unitEntry.transportationCostPerUnit ?? null });
      return { ...breakdown, category, currency: 'USD', configVersion: Number(unitEntry.version || 0), supplierCost: breakdown.transportationCost, profit: breakdown.personalProfit, priceSnapshot: { mukhtarSharePerUnit: breakdown.mukhtarRatePerUnit, personalProfitPerUnit: breakdown.personalProfitRatePerUnit, customerPricePerUnit: breakdown.customerRatePerUnit, transportationCostPerUnit: breakdown.transportationCostRatePerUnit, version: Number(unitEntry.version || 0) } };
    }
    const cfg = (await db.ref('financialAccounting/config').once('value')).val() || {}; const entry = cfg.categories?.[method]?.[category];
    if (!entry || entry.active === false) return { complete: false, missing: ['فئة الشحن أو أسعارها غير مهيأة'] };
    const splitRatesConfigured = entry.mukhtarSharePerUnit !== undefined && entry.mukhtarSharePerUnit !== null && entry.personalProfitPerUnit !== undefined && entry.personalProfitPerUnit !== null;
    if (!splitRatesConfigured) return { ...accounting.calculateShipping({ method, quantity, supplierRate: entry.supplierCostPerUnit, sellingRate: entry.sellingPricePerUnit }), category, unit: entry.unit || (method === 'air' ? 'KG' : 'CBM'), currency: entry.currency || 'USD', configVersion: Number(cfg.version || 0), priceSnapshot: { supplierCostPerUnit: entry.supplierCostPerUnit || null, sellingPricePerUnit: entry.sellingPricePerUnit || null } };
    const breakdown = accounting.calculateShippingBreakdown({ method, quantity, mukhtarRate: entry.mukhtarSharePerUnit, personalProfitRate: entry.personalProfitPerUnit, transportationCostRate: entry.transportationCostPerUnit ?? entry.supplierCostPerUnit ?? null });
    return { ...breakdown, category, currency: entry.currency || 'USD', configVersion: Number(cfg.version || 0), supplierCost: breakdown.transportationCost, profit: breakdown.personalProfit, priceSnapshot: { mukhtarSharePerUnit: breakdown.mukhtarRatePerUnit, personalProfitPerUnit: breakdown.personalProfitRatePerUnit, customerPricePerUnit: breakdown.customerRatePerUnit, transportationCostPerUnit: breakdown.transportationCostRatePerUnit } };
  });
  api.accountingCalculatePurchasing = wrap(async (request) => {
    const actor = await actorFor(request); if (!actor.isAdmin) throw new HttpsError('permission-denied', 'تفاصيل التكلفة والعمولة للمدير فقط.'); const cfg = (await db.ref('financialAccounting/config').once('value')).val() || {};
    const result = accounting.calculatePurchasing({ ...request.data, commissionTiers: cfg.commissionTiers || [] }); const rates = cfg.exchangeRates || {}; const converted = { CNY: result.finalCustomerPriceCNY || null, USD: null, LYD: null }; const missingRates = [];
    for (const [c, key] of [['USD', 'CNY_USD'], ['LYD', 'CNY_LYD']]) { if (converted.CNY === null) break; if (!rates[key]) missingRates.push(key); else converted[c] = accounting.convert(converted.CNY, accounting.makeFxSnapshot(rates, 'CNY', c)); }
    return { ...result, converted, missingRates, configVersion: Number(cfg.version || 0) };
  });
  api.accountingQuoteChinaProduct = wrap(async (request) => {
    if (!request.auth || request.auth.token?.firebase?.sign_in_provider === 'anonymous') throw new HttpsError('unauthenticated', 'سجّل الدخول لحساب تكلفة الطلب.');
    const cfg = (await db.ref('financialAccounting/config').once('value')).val() || {};
    return chinaShoppingPricing.calculateChinaShoppingQuote(request.data || {}, cfg);
  });
  api.accountingSetRole = wrap(async (request) => {
    const actor = await actorFor(request); if (!actor.isAdmin) throw new HttpsError('permission-denied', 'إدارة الصلاحيات للمدير فقط.'); const uid = String(request.data?.uid || '').trim(); const role = String(request.data?.role || '').trim();
    if (!uid || uid.length > 128 || uid === actor.uid || !['employee', 'accountant', 'none'].includes(role)) throw new HttpsError('invalid-argument', 'UID أو الدور غير صالح.'); if ((await db.ref(`admins/${uid}`).once('value')).val() === true) throw new HttpsError('failed-precondition', 'حساب المدير محمي.');
    const ref = db.ref(`accountingRoles/${uid}`); const previous = (await ref.once('value')).val() || null; const now = Date.now(); if (role === 'none') await ref.remove(); else await ref.set({ role, updatedAt: now, updatedBy: actor.uid });
    const log = db.ref('financialAccounting/audit').push(); await log.set({ action: 'accounting-role-changed', targetUid: uid, previous, next: role === 'none' ? null : role, actorUid: actor.uid, at: now }); return { uid, role, updatedAt: now };
  });
  return api;
};

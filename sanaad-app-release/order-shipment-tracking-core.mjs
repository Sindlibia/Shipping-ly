export const ORDER_SHIPMENT_TRACKING_STAGES = Object.freeze([
  { key: 'awaiting_purchase', label: 'بانتظار الشراء' },
  { key: 'purchased', label: 'تم شراء المنتج' },
  { key: 'tracking_issued', label: 'تم إصدار رقم التتبع' },
  { key: 'to_china_warehouse', label: 'في طريقه إلى مستودع الصين' },
  { key: 'at_china_warehouse', label: 'وصل إلى مستودع الصين' },
  { key: 'shipped_to_libya', label: 'تم شحنه إلى ليبيا' },
  { key: 'arrived_in_libya', label: 'وصل إلى ليبيا' },
  { key: 'ready_for_pickup', label: 'جاهز للاستلام' }
]);

const stageByKey = new Map(ORDER_SHIPMENT_TRACKING_STAGES.map((stage, index) => [stage.key, { ...stage, index }]));

export function normalizeOrderShipmentTracking(orderOrTracking = {}) {
  const tracking = orderOrTracking?.shipmentTracking || orderOrTracking || {};
  const stage = stageByKey.get(String(tracking.statusKey || '')) || stageByKey.get('awaiting_purchase');
  const records = Object.entries(tracking.records || {})
    .filter(([, record]) => record && typeof record === 'object' && String(record.trackingNumber || '').trim())
    .map(([id, record]) => ({ ...record, id, trackingNumber: String(record.trackingNumber).trim() }))
    .sort((a, b) => Number(a.createdAt || 0) - Number(b.createdAt || 0));
  return { ...tracking, statusKey: stage.key, statusLabel: stage.label, statusIndex: stage.index, records };
}

export function canShowOrderTrackingNumbers(orderOrTracking = {}) {
  const tracking = normalizeOrderShipmentTracking(orderOrTracking);
  return tracking.statusIndex >= stageByKey.get('tracking_issued').index && tracking.records.length > 0;
}

export function createOrderTrackingRecord({ trackingNumber, uid, orderId, actorUid, now }) {
  const cleanNumber = String(trackingNumber || '').trim();
  if (!cleanNumber) throw new Error('أدخل رقم التتبع.');
  if (cleanNumber.length > 120) throw new Error('رقم التتبع يجب ألا يتجاوز 120 حرفاً.');
  if (!uid || !orderId || !actorUid) throw new Error('تعذر ربط رقم التتبع بالطلب والزبون.');
  if (!Number.isFinite(now) || now <= 0) throw new Error('وقت إضافة رقم التتبع غير صالح.');
  return { trackingNumber: cleanNumber, uid: String(uid), orderId: String(orderId), createdAt: now, createdBy: String(actorUid), updatedAt: now, updatedBy: String(actorUid) };
}

export function updateOrderTrackingRecord(record, { trackingNumber, actorUid, now }) {
  if (!record || typeof record !== 'object') throw new Error('رقم التتبع غير موجود.');
  const cleanNumber = String(trackingNumber || '').trim();
  if (!cleanNumber) throw new Error('اكتب رقم تتبع صحيحاً.');
  if (cleanNumber.length > 120) throw new Error('رقم التتبع يجب ألا يتجاوز 120 حرفاً.');
  if (!actorUid || !Number.isFinite(now) || now <= 0) throw new Error('بيانات تعديل رقم التتبع غير صالحة.');
  return { ...record, trackingNumber: cleanNumber, updatedAt: now, updatedBy: String(actorUid) };
}

export function getOrderShipmentTrackingStageAfterRemoval(orderOrTracking = {}, removedRecordId) {
  const tracking = normalizeOrderShipmentTracking(orderOrTracking);
  const remaining = tracking.records.filter((record) => record.id !== String(removedRecordId));
  if (!remaining.length && tracking.statusIndex >= stageByKey.get('tracking_issued').index) return stageByKey.get('purchased');
  return stageByKey.get(tracking.statusKey);
}

export function getOrderShipmentTrackingStage(statusKey) {
  return stageByKey.get(String(statusKey || '')) || stageByKey.get('awaiting_purchase');
}

export function isValidOrderShipmentTrackingStage(statusKey) {
  return stageByKey.has(String(statusKey || ''));
}

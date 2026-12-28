import test from 'node:test';
import assert from 'node:assert/strict';
import {
  ORDER_SHIPMENT_TRACKING_STAGES,
  canShowOrderTrackingNumbers,
  createOrderTrackingRecord,
  getOrderShipmentTrackingStage,
  getOrderShipmentTrackingStageAfterRemoval,
  isValidOrderShipmentTrackingStage,
  normalizeOrderShipmentTracking,
  updateOrderTrackingRecord
} from '../order-shipment-tracking-core.mjs';

test('defines the eight requested order shipment stages in order', () => {
  assert.deepEqual(ORDER_SHIPMENT_TRACKING_STAGES.map((stage) => stage.label), [
    'بانتظار الشراء',
    'تم شراء المنتج',
    'تم إصدار رقم التتبع',
    'في طريقه إلى مستودع الصين',
    'وصل إلى مستودع الصين',
    'تم شحنه إلى ليبيا',
    'وصل إلى ليبيا',
    'جاهز للاستلام'
  ]);
});

test('keeps tracking numbers hidden until a number exists and tracking has been issued', () => {
  const number = { trackingNumber: 'TRACK-100', createdAt: 20 };
  assert.equal(canShowOrderTrackingNumbers({ statusKey: 'awaiting_purchase', records: { a: number } }), false);
  assert.equal(canShowOrderTrackingNumbers({ statusKey: 'purchased', records: { a: number } }), false);
  assert.equal(canShowOrderTrackingNumbers({ statusKey: 'tracking_issued', records: {} }), false);
  assert.equal(canShowOrderTrackingNumbers({ statusKey: 'tracking_issued', records: { a: number } }), true);
});

test('normalizes keyed records, removes blank entries, and sorts records by creation date', () => {
  const tracking = normalizeOrderShipmentTracking({ shipmentTracking: {
    statusKey: 'at_china_warehouse',
    records: {
      later: { trackingNumber: ' LATE ', createdAt: 30 },
      blank: { trackingNumber: '  ', createdAt: 10 },
      earlier: { trackingNumber: 'EARLY', createdAt: 20 }
    }
  } });
  assert.equal(tracking.statusLabel, 'وصل إلى مستودع الصين');
  assert.deepEqual(tracking.records.map((record) => [record.id, record.trackingNumber]), [['earlier', 'EARLY'], ['later', 'LATE']]);
});

test('creates tracking records bound to both order and customer and rejects invalid data', () => {
  const record = createOrderTrackingRecord({ trackingNumber: '  TRACK-99  ', uid: 'customer-1', orderId: 'order-1', actorUid: 'admin-1', now: 100 });
  assert.deepEqual(record, { trackingNumber: 'TRACK-99', uid: 'customer-1', orderId: 'order-1', createdAt: 100, createdBy: 'admin-1', updatedAt: 100, updatedBy: 'admin-1' });
  assert.throws(() => createOrderTrackingRecord({ trackingNumber: '  ', uid: 'customer-1', orderId: 'order-1', actorUid: 'admin-1', now: 100 }), /أدخل رقم التتبع/);
  assert.throws(() => createOrderTrackingRecord({ trackingNumber: 'x'.repeat(121), uid: 'customer-1', orderId: 'order-1', actorUid: 'admin-1', now: 100 }), /120 حرفاً/);
});

test('edits a tracking number while preserving order/customer binding and original creation date', () => {
  const original = createOrderTrackingRecord({ trackingNumber: 'OLD-1', uid: 'customer-1', orderId: 'order-1', actorUid: 'admin-1', now: 100 });
  const edited = updateOrderTrackingRecord(original, { trackingNumber: ' NEW-2 ', actorUid: 'admin-2', now: 200 });
  assert.deepEqual(edited, { ...original, trackingNumber: 'NEW-2', updatedAt: 200, updatedBy: 'admin-2' });
  assert.equal(edited.createdAt, 100);
  assert.throws(() => updateOrderTrackingRecord(original, { trackingNumber: ' ', actorUid: 'admin-2', now: 200 }), /رقم تتبع صحيحاً/);
});

test('deleting the last tracking number hides it and returns status to purchased; other records preserve status', () => {
  const oneRecord = { statusKey: 'ready_for_pickup', records: { only: { trackingNumber: 'TRACK-1', createdAt: 10 } } };
  const afterLastRemoval = getOrderShipmentTrackingStageAfterRemoval(oneRecord, 'only');
  assert.equal(afterLastRemoval.key, 'purchased');
  assert.equal(canShowOrderTrackingNumbers({ statusKey: afterLastRemoval.key, records: {} }), false);

  const multipleRecords = { statusKey: 'ready_for_pickup', records: { first: { trackingNumber: 'TRACK-1' }, second: { trackingNumber: 'TRACK-2' } } };
  assert.equal(getOrderShipmentTrackingStageAfterRemoval(multipleRecords, 'first').key, 'ready_for_pickup');
  assert.equal(canShowOrderTrackingNumbers(multipleRecords), true);
});

test('validates and resolves shipment status keys safely', () => {
  assert.equal(isValidOrderShipmentTrackingStage('ready_for_pickup'), true);
  assert.equal(isValidOrderShipmentTrackingStage('unexpected'), false);
  assert.equal(getOrderShipmentTrackingStage('unexpected').key, 'awaiting_purchase');
});

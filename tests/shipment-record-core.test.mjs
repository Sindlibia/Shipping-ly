import { createRequire } from 'node:module';
import test from 'node:test';
import assert from 'node:assert/strict';

const require = createRequire(import.meta.url);
const { STATUSES, createRecord, applyUpdate } = require('../functions/shipment-record-core.js');

function initial(id, uid = 'customer-1', personalCode = 'MMT_MW0151', adminUid = 'admin-1') {
  return createRecord({ shipmentId: id, uid, personalCode, reference: 'REF-1', adminUid, now: 100, eventId: `${id}-created` });
}

test('shipment lifecycle advances through every status in the prescribed order', () => {
  let record = initial('shipment-1');
  assert.equal(record.status, STATUSES[0]);
  for (let i = 1; i < STATUSES.length; i += 1) {
    record = applyUpdate(record, { status: STATUSES[i], updatedBy: 'admin-2', now: 100 + i, eventId: `event-${i}` });
    assert.equal(record.status, STATUSES[i]);
    assert.equal(record.history[`event-${i}`].action, 'status-update');
    assert.equal(record.history[`event-${i}`].updatedBy, 'admin-2');
  }
  assert.equal(Object.keys(record.history).length, STATUSES.length);
  assert.equal(record.status, 'تم تسليم الشحنة للزبون.');
});

test('status correction can return to an earlier stage without changing prior events', () => {
  const original = initial('shipment-2');
  const priorEvent = original.history['shipment-2-created'];
  const advanced = applyUpdate(original, { status: STATUSES[5], updatedBy: 'admin-2', now: 200, eventId: 'advanced' });
  const corrected = applyUpdate(advanced, { status: STATUSES[2], correction: true, updatedBy: 'admin-3', now: 300, eventId: 'correction' });
  assert.equal(corrected.status, STATUSES[2]);
  assert.equal(corrected.history.correction.action, 'status-correction');
  assert.deepEqual(corrected.history['shipment-2-created'], priorEvent);
  assert.deepEqual(corrected.history.advanced, advanced.history.advanced);
});

test('note-only update retains status and creates a note-update event', () => {
  const original = initial('shipment-3');
  const updated = applyUpdate(original, { customerNote: 'يرجى التواصل قبل التسليم', updatedBy: 'admin-2', now: 150, eventId: 'note' });
  assert.equal(updated.status, original.status);
  assert.equal(updated.history.note.action, 'note-update');
  assert.equal(updated.history.note.note, 'يرجى التواصل قبل التسليم');
  assert.equal(updated.history.note.status, original.status);
  assert.deepEqual(updated.history['shipment-3-created'], original.history['shipment-3-created']);
});

test('separate shipment records remain independent', () => {
  const first = initial('shipment-a');
  const second = initial('shipment-b', 'customer-2', 'MMT_MW0152');
  const updatedFirst = applyUpdate(first, { status: STATUSES[1], updatedBy: 'admin-2', now: 200, eventId: 'first-event' });
  assert.equal(updatedFirst.status, STATUSES[1]);
  assert.equal(second.status, STATUSES[0]);
  assert.deepEqual(Object.keys(second.history), ['shipment-b-created']);
});

test('updates preserve uid and personalCode while attributing admin identity', () => {
  const original = initial('shipment-4', 'customer-9', 'MMT_MW0999', 'creator-admin');
  const updated = applyUpdate(original, { status: STATUSES[1], updatedBy: 'editor-admin', now: 250, eventId: 'edit' });
  assert.equal(updated.uid, 'customer-9');
  assert.equal(updated.personalCode, 'MMT_MW0999');
  assert.equal(updated.createdBy, 'creator-admin');
  assert.equal(updated.updatedBy, 'editor-admin');
  assert.equal(updated.history.edit.updatedBy, 'editor-admin');
});

test('shipment statuses use the customer-facing lifecycle requested by SANAD', () => {
  assert.deepEqual(STATUSES, [
    'تم تسجيل الشحنة.',
    'في انتظار وصول البضاعة إلى مخازن الصين.',
    'وصلت إلى مخازن الشركة في الصين.',
    'جاهزة للشحن.',
    'تم شحنها من الصين.',
    'وصلت الشحنة إلى ليبيا.',
    'وصلت إلى مخازن شركة سند في طرابلس.',
    'جاهزة للاستلام.',
    'تم تسليم الشحنة للزبون.'
  ]);
});

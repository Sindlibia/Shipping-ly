const STATUSES = [
  'تم تسجيل الشحنة.',
  'في انتظار وصول البضاعة إلى مخازن الصين.',
  'وصلت إلى مخازن الشركة في الصين.',
  'جاهزة للشحن.',
  'تم شحنها من الصين.',
  'وصلت الشحنة إلى ليبيا.',
  'وصلت إلى مخازن شركة سند في طرابلس.',
  'جاهزة للاستلام.',
  'تم تسليم الشحنة للزبون.'
];

const LEGACY_STATUSES = [
  'تم تسجيل كود الشحنة.',
  'وصلت البضاعة إلى مخازن الصين.',
  'تم فحص البضاعة واستلامها.',
  'تم شحن البضاعة من الصين.',
  'الشحنة في الطريق إلى ليبيا.'
];

function isValidStatus(status) {
  return STATUSES.includes(status) || LEGACY_STATUSES.includes(status);
}

function createRecord({ shipmentId, uid, personalCode, reference = '', adminUid, now, eventId }) {
  if (!shipmentId || !uid || !personalCode || !adminUid || !eventId) throw new Error('بيانات إنشاء سجل الشحنة غير مكتملة.');
  if (String(reference).trim().length > 80) throw new Error('مرجع الشحنة يتجاوز 80 حرفاً.');
  if (!Number.isFinite(now)) throw new Error('وقت إنشاء سجل الشحنة غير صالح.');
  const status = STATUSES[0];
  const note = '';
  return {
    shipmentId, uid, personalCode,
    ...(String(reference).trim() ? { reference: String(reference).trim() } : {}),
    status, createdAt: now, createdBy: adminUid, updatedAt: now, updatedBy: adminUid,
    history: { [eventId]: { status, updatedAt: now, updatedBy: adminUid, action: 'created', note } }
  };
}

function createEvent({ status, updatedAt, updatedBy, action, note = '' }) {
  if (!isValidStatus(status)) throw new Error('حالة الشحنة غير معتمدة.');
  if (!Number.isFinite(updatedAt) || !updatedBy || !['created', 'status-update', 'status-correction', 'note-update'].includes(action)) throw new Error('بيانات حدث سجل الشحنة غير صالحة.');
  const cleanNote = String(note);
  if (cleanNote.length > 1200) throw new Error('ملاحظة العميل تتجاوز 1200 حرف.');
  return { status, updatedAt, updatedBy, action, note: cleanNote };
}

function applyUpdate(current, { status, customerNote, correction = false, updatedBy, now, eventId }) {
  if (!current || typeof current !== 'object') throw new Error('سجل الشحنة غير موجود.');
  if (!updatedBy || !eventId || !Number.isFinite(now)) throw new Error('بيانات تحديث سجل الشحنة غير صالحة.');
  const hasStatus = status !== undefined && status !== null;
  if (hasStatus && !isValidStatus(status)) throw new Error('حالة الشحنة غير معتمدة.');
  if (correction && !hasStatus) throw new Error('تصحيح الحالة يتطلب تحديد حالة جديدة.');
  const note = customerNote === undefined ? '' : String(customerNote);
  if (note.length > 1200) throw new Error('ملاحظة العميل تتجاوز 1200 حرف.');
  const nextStatus = hasStatus ? status : current.status;
  const action = hasStatus ? (correction ? 'status-correction' : 'status-update') : 'note-update';
  const event = createEvent({ status: nextStatus, updatedAt: now, updatedBy, action, note });
  return {
    ...current, status: nextStatus, updatedAt: now, updatedBy,
    history: { ...(current.history || {}), [eventId]: event }
  };
}

module.exports = { STATUSES, isValidStatus, createRecord, createEvent, applyUpdate };

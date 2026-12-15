const { onCall, HttpsError } = require('firebase-functions/v2/https');
const { initializeApp } = require('firebase-admin/app');
const { getDatabase } = require('firebase-admin/database');
const { getAuth } = require('firebase-admin/auth');
const {
  validateCustomerProfile,
  getHighestExistingCodeNumber,
  nextCounterValue,
  formatShippingCode,
  isValidShippingCode
} = require('./shipping-code-core');
const { STATUSES: SHIPMENT_STATUSES, createRecord: createShipmentRecord, applyUpdate: applyShipmentUpdate } = require('./shipment-record-core');

initializeApp({
  databaseURL: process.env.DATABASE_URL || 'https://air-and-sea-freight-bill-default-rtdb.asia-southeast1.firebasedatabase.app'
});

const db = getDatabase();
const PROTECTED_ADMIN_EMAIL = 'waleedabodia1994@gmail.com';

exports.completeCustomerProfile = onCall({ region: 'europe-west1' }, async (request) => {
  if (!request.auth || request.auth.token?.firebase?.sign_in_provider === 'anonymous') {
    throw new HttpsError('unauthenticated', 'يجب تسجيل الدخول بحساب عميل قبل إكمال البيانات.');
  }

  const uid = request.auth.uid;
  const profile = validateCustomerProfile(request.data || {});
  if (!profile.valid) {
    throw new HttpsError('invalid-argument', Object.values(profile.errors).filter(Boolean).join(' '));
  }

  const userRef = db.ref(`users/${uid}`);
  const userSnapshot = await userRef.once('value');
  const existing = userSnapshot.val() || {};

  // Idempotent: never generate a new code for a customer who already has one.
  if (existing.shippingCode) {
    return { shippingCode: existing.shippingCode, fullName: existing.fullName || existing.displayName || profile.fullName, whatsapp: existing.whatsapp || profile.whatsapp, alreadyAssigned: true };
  }

  // Recover a previously assigned, non-retired code if a partial profile write
  // removed only the current pointer. Explicitly unlinked/deleted codes carry
  // retiredAt and must never be silently assigned again on login.
  const historyEntries = Object.entries(existing.shippingCodeHistory || {})
    .filter(([code, entry]) => isValidShippingCode(code) && entry && !entry.retiredAt)
    .sort((a, b) => (b[1].assignedAt || 0) - (a[1].assignedAt || 0));
  if (historyEntries.length) {
    const recoveredCode = historyEntries[0][0];
    const recoveredAt = historyEntries[0][1].assignedAt || Date.now();
    const recoveredUser = { ...existing, fullName: existing.fullName || profile.fullName, displayName: existing.displayName || existing.fullName || profile.fullName, whatsapp: existing.whatsapp || profile.whatsapp, shippingCode: recoveredCode, shippingCodeAssignedAt: recoveredAt };
    await userRef.set(recoveredUser);
    await db.ref(`shippingCodes/${recoveredCode}`).update({ uid, code: recoveredCode, active: true, status: 'active', createdAt: recoveredAt, fullName: recoveredUser.fullName || '', whatsapp: recoveredUser.whatsapp || '', updatedAt: Date.now(), updatedBy: 'profile-recovery' });
    return { shippingCode: recoveredCode, fullName: recoveredUser.fullName, whatsapp: recoveredUser.whatsapp, alreadyAssigned: true, recovered: true };
  }

  // Read current users once to protect initialization from inventing historical assignments.
  const usersSnapshot = await db.ref('users').once('value');
  const highestExisting = getHighestExistingCodeNumber(usersSnapshot.val() || {});
  const counterRef = db.ref('shippingCodeSequence/nextNumber');
  let reservedNumber = null;

  const result = await counterRef.transaction((current) => {
    const next = nextCounterValue(current, highestExisting);
    reservedNumber = next;
    return next + 1;
  });
  if (!result.committed || !Number.isInteger(reservedNumber)) {
    throw new HttpsError('aborted', 'تعذر حجز كود الشحن، حاول مرة أخرى.');
  }

  const shippingCode = formatShippingCode(reservedNumber);
  const now = Date.now();
  const userUpdate = {
    fullName: profile.fullName,
    displayName: profile.fullName,
    whatsapp: profile.whatsapp,
    whatsappVerified: false,
    shippingCode,
    shippingCodeAssignedAt: now,
    shippingCodeHistory: {
      [shippingCode]: { assignedAt: now, source: 'automatic-registration' }
    }
  };

  try {
    await userRef.transaction((current) => {
      const value = current || {};
      if (value.shippingCode) return; // another request won the race
      return { ...value, ...userUpdate };
    });
    const finalSnapshot = await userRef.once('value');
    const finalUser = finalSnapshot.val() || {};
    // A concurrent request may have committed the code first. Treat that as
    // a successful idempotent completion instead of surfacing an INTERNAL
    // error to the customer.
    if (finalUser.shippingCode && finalUser.shippingCode !== shippingCode) {
      return { shippingCode: finalUser.shippingCode, fullName: finalUser.fullName || profile.fullName, whatsapp: finalUser.whatsapp || profile.whatsapp, alreadyAssigned: true };
    }
    if (!finalUser.shippingCode) throw new Error('Profile write was not committed');
    await db.ref(`shippingCodes/${finalUser.shippingCode}`).set({
      code: finalUser.shippingCode, uid, active: true, status: 'active',
      createdAt: finalUser.shippingCodeAssignedAt || now, updatedAt: Date.now(),
      updatedBy: 'automatic-registration', fullName: finalUser.fullName || '', whatsapp: finalUser.whatsapp || ''
    });
    return { shippingCode: finalUser.shippingCode, fullName: finalUser.fullName, whatsapp: finalUser.whatsapp, alreadyAssigned: finalUser.shippingCode !== shippingCode };
  } catch (error) {
    // The number remains reserved rather than being reused, preventing duplicates after a partial failure.
    console.error('completeCustomerProfile failed after reservation', { uid, shippingCode, error });
    throw new HttpsError('internal', 'تم حفظ البيانات جزئياً؛ تواصل مع الإدارة لإكمال تخصيص الكود.');
  }
});

exports.requestOrderReturn = onCall({ region: 'europe-west1' }, async (request) => {
  if (!request.auth || request.auth.token?.firebase?.sign_in_provider === 'anonymous') {
    throw new HttpsError('unauthenticated', 'يجب تسجيل الدخول لطلب الاسترجاع.');
  }
  const orderId = String(request.data?.orderId || '').trim();
  if (!orderId) throw new HttpsError('invalid-argument', 'رقم الطلب مطلوب.');
  const orderRef = db.ref(`orders/${orderId}`);
  const snapshot = await orderRef.once('value');
  if (!snapshot.exists()) throw new HttpsError('not-found', 'الطلب غير موجود.');
  const order = snapshot.val() || {};
  if (order.uid !== request.auth.uid) throw new HttpsError('permission-denied', 'لا تملك صلاحية هذا الطلب.');
  if (!['pending_admin', 'processing'].includes(order.status)) {
    throw new HttpsError('failed-precondition', 'يمكن طلب الاسترجاع قبل شحن الطلب إلى ليبيا فقط.');
  }
  const now = Date.now();
  await orderRef.update({ status: 'return_requested', returnRequestedAt: now, returnRequestedBy: request.auth.uid, statusUpdatedAt: now, statusUpdatedBy: request.auth.uid });
  return { orderId, status: 'return_requested', returnRequestedAt: now };
});

function requireAdmin(request) {
  if (!request.auth || request.auth.token?.firebase?.sign_in_provider === 'anonymous') {
    throw new HttpsError('unauthenticated', 'يجب تسجيل الدخول بحساب إداري.');
  }
  return db.ref(`admins/${request.auth.uid}`).once('value').then((snapshot) => {
    if (snapshot.val() !== true) throw new HttpsError('permission-denied', 'هذه العملية للمشرفين فقط.');
    return request.auth.uid;
  });
}

// Some accounts created before profile completion was introduced have an Auth
// record but no complete users/{uid} profile. This is an admin-only read used
// to enrich the dashboard; it never changes or deletes customer data.
exports.adminListCustomerAccounts = onCall({ region: 'europe-west1' }, async (request) => {
  await requireAdmin(request);
  try {
    const accounts = [];
    let pageToken;
    do {
      const page = await getAuth().listUsers(1000, pageToken);
      for (const user of page.users) {
        accounts.push({
          uid: user.uid,
          email: user.email || '',
          fullName: user.displayName || '',
          whatsapp: user.phoneNumber || '',
          createdAt: user.metadata?.creationTime ? Date.parse(user.metadata.creationTime) : null,
          disabled: user.disabled === true
        });
      }
      pageToken = page.pageToken;
    } while (pageToken);
    return { accounts, source: 'firebase-auth' };
  } catch (error) {
    // Auth listing can fail when the Identity Toolkit API is temporarily
    // unavailable or the deployed service account lacks the Auth viewer role.
    // Keep the admin dashboard usable from the existing database profiles and
    // never manufacture historical accounts or alter any customer record.
    console.error('adminListCustomerAccounts Auth listing failed; using users fallback', {
      code: error?.code || 'unknown',
      message: error?.message || String(error)
    });
    const usersSnapshot = await db.ref('users').once('value');
    const users = usersSnapshot.val() || {};
    const accounts = Object.entries(users)
      .filter(([, user]) => user && typeof user === 'object')
      .map(([uid, user]) => ({
        uid,
        email: user.email || '',
        fullName: user.fullName || user.displayName || '',
        whatsapp: user.whatsapp || user.phoneNumber || '',
        createdAt: user.createdAt || null,
        disabled: user.disabled === true || user.accountStatus === 'disabled'
      }));
    return {
      accounts,
      source: 'database-fallback',
      authUnavailable: true
    };
  }
});

function cleanManualCode(value) {
  const code = String(value || '').trim().toUpperCase();
  if (!isValidShippingCode(code)) throw new HttpsError('invalid-argument', 'الكود يجب أن يكون بصيغة MMT_MW0000.');
  return code;
}

async function ensureCodeAvailable(code, uid) {
  const indexed = await db.ref(`shippingCodes/${code}`).once('value');
  if (indexed.exists() && indexed.val()?.uid && indexed.val().uid !== uid) {
    throw new HttpsError('already-exists', 'هذا الكود مرتبط بحساب آخر.');
  }
  const users = (await db.ref('users').once('value')).val() || {};
  const owner = Object.entries(users).find(([id, user]) => id !== uid && user?.shippingCode === code);
  if (owner) throw new HttpsError('already-exists', 'هذا الكود مرتبط بحساب آخر.');
}

async function assignCodeToCustomer({ uid, code, adminUid, reason = 'admin-assignment', source = 'manual' }) {
  const userRef = db.ref(`users/${uid}`);
  const userSnapshot = await userRef.once('value');
  if (!userSnapshot.exists()) throw new HttpsError('not-found', 'حساب العميل غير موجود.');
  const user = userSnapshot.val() || {};
  await ensureCodeAvailable(code, uid);
  const now = Date.now();
  const codeRef = db.ref(`shippingCodes/${code}`);
  const reservation = await codeRef.transaction((current) => {
    if (current?.uid && current.uid !== uid) return;
    return { ...(current || {}), code, uid, active: true, status: 'pending-assignment', reservedAt: now, reservedBy: adminUid };
  });
  if (!reservation.committed || reservation.snapshot.val()?.uid !== uid) {
    throw new HttpsError('already-exists', 'هذا الكود مرتبط بحساب آخر.');
  }
  const oldCode = user.shippingCode || '';
  const history = { ...(user.shippingCodeHistory || {}) };
  if (oldCode && oldCode !== code) history[oldCode] = { ...(history[oldCode] || {}), retiredAt: now, retiredBy: adminUid, replacedBy: code };
  history[code] = { ...(history[code] || {}), assignedAt: history[code]?.assignedAt || now, assignedBy: adminUid, source, reason };
  const userResult = await userRef.transaction((current) => {
    if (!current) return;
    if (current.shippingCode && current.shippingCode !== oldCode) return;
    return { ...current, shippingCode: code, shippingCodeAssignedAt: history[code].assignedAt, shippingCodeUpdatedAt: now, shippingCodeUpdatedBy: adminUid, shippingCodeHistory: history };
  });
  if (!userResult.committed) throw new HttpsError('aborted', 'تغير حساب العميل أثناء التعديل؛ أعد المحاولة.');
  const updates = {};
  if (oldCode && oldCode !== code) updates[`shippingCodes/${oldCode}`] = { code: oldCode, uid, active: false, updatedAt: now, updatedBy: adminUid, status: 'historical' };
  updates[`shippingCodes/${code}`] = { uid, active: true, code, createdAt: history[code].assignedAt, updatedAt: now, updatedBy: adminUid, source, fullName: user.fullName || user.displayName || '', whatsapp: user.whatsapp || '' };
  await db.ref().update(updates);
  return { uid, code, previousCode: oldCode || null, updatedAt: now };
}

exports.adminManageShippingCode = onCall({ region: 'europe-west1' }, async (request) => {
  const adminUid = await requireAdmin(request);
  const data = request.data || {};
  const action = String(data.action || '');
  if (action === 'assign' || action === 'edit' || action === 'create') {
    const code = cleanManualCode(data.code);
    if (!data.uid) {
      await ensureCodeAvailable(code, null);
      const now = Date.now();
      const existing = await db.ref(`shippingCodes/${code}`).once('value');
      if (existing.exists() && existing.val()?.uid) throw new HttpsError('already-exists', 'هذا الكود مرتبط بحساب آخر.');
      await db.ref(`shippingCodes/${code}`).transaction((current) => current || { code, active: false, status: 'historical-unlinked', createdAt: now, createdBy: adminUid, source: data.source || 'manual', label: String(data.label || '').slice(0, 160) });
      return { code, unlinked: true };
    }
    return assignCodeToCustomer({ uid: String(data.uid), code, adminUid, source: data.source || 'manual', reason: data.reason || action });
  }
  if (action === 'unlink') {
    const code = cleanManualCode(data.code);
    const uid = String(data.uid || '');
    if (!uid) throw new HttpsError('invalid-argument', 'معرّف المستخدم مطلوب لإزالة ارتباط الكود.');
    const [userSnapshot, codeSnapshot] = await Promise.all([
      db.ref(`users/${uid}`).once('value'),
      db.ref(`shippingCodes/${code}`).once('value')
    ]);
    if (!userSnapshot.exists()) throw new HttpsError('not-found', 'حساب العميل غير موجود.');
    const user = userSnapshot.val() || {};
    if (user.shippingCode !== code) throw new HttpsError('failed-precondition', 'هذا الكود لم يعد مرتبطاً بحساب العميل؛ حدّث القائمة وحاول مجدداً.');
    const now = Date.now();
    const history = { ...(user.shippingCodeHistory || {}) };
    history[code] = {
      ...(history[code] || {}),
      assignedAt: history[code]?.assignedAt || user.shippingCodeAssignedAt || now,
      retiredAt: now,
      retiredBy: adminUid,
      retirementReason: 'admin-unlink'
    };
    const codeEntry = codeSnapshot.val() || {};
    await db.ref().update({
      [`users/${uid}/shippingCode`]: null,
      [`users/${uid}/shippingCodeAssignedAt`]: null,
      [`users/${uid}/shippingCodeUpdatedAt`]: now,
      [`users/${uid}/shippingCodeUpdatedBy`]: adminUid,
      [`users/${uid}/shippingCodeHistory`]: history,
      [`shippingCodes/${code}`]: {
        ...codeEntry,
        code,
        uid: null,
        active: false,
        status: 'historical-unlinked',
        label: codeEntry.label || user.fullName || user.displayName || '',
        whatsapp: codeEntry.whatsapp || user.whatsapp || user.phone || '',
        updatedAt: now,
        updatedBy: adminUid
      }
    });
    return { uid, code, unlinked: true, historyPreserved: true, accountPreserved: true };
  }
  if (action === 'delete') {
    const code = cleanManualCode(data.code);
    const [codeSnapshot, usersSnapshot] = await Promise.all([
      db.ref(`shippingCodes/${code}`).once('value'),
      db.ref('users').once('value')
    ]);
    const users = usersSnapshot.val() || {};
    const owners = Object.entries(users).filter(([, user]) => user?.shippingCode === code);
    if (owners.length > 1) throw new HttpsError('failed-precondition', 'هذا الكود مرتبط بأكثر من حساب؛ راجع سجلات العملاء قبل الحذف.');
    if (!codeSnapshot.exists() && owners.length === 0) throw new HttpsError('not-found', 'كود الشحن غير موجود.');

    const updates = { [`shippingCodes/${code}`]: null };
    if (owners.length === 1) {
      const [uid, user] = owners[0];
      const now = Date.now();
      const history = { ...(user.shippingCodeHistory || {}) };
      history[code] = {
        ...(history[code] || {}),
        assignedAt: history[code]?.assignedAt || user.shippingCodeAssignedAt || now,
        retiredAt: now,
        retiredBy: adminUid,
        retirementReason: 'admin-delete'
      };
      updates[`users/${uid}/shippingCode`] = null;
      updates[`users/${uid}/shippingCodeAssignedAt`] = null;
      updates[`users/${uid}/shippingCodeUpdatedAt`] = now;
      updates[`users/${uid}/shippingCodeUpdatedBy`] = adminUid;
      updates[`users/${uid}/shippingCodeHistory`] = history;
    }
    await db.ref().update(updates);
    return { code, deleted: true, uid: owners[0]?.[0] || null, historyPreserved: true };
  }
  if (action === 'import') {
    if (!Array.isArray(data.records) || data.records.length > 500) throw new HttpsError('invalid-argument', 'ملف الاستيراد غير صالح أو يتجاوز 500 سجلاً.');
    const results = [];
    for (const record of data.records) {
      const code = cleanManualCode(record.code);
      if (record.uid) results.push(await assignCodeToCustomer({ uid: String(record.uid), code, adminUid, source: 'historical-import', reason: 'historical-import' }));
      else {
        await ensureCodeAvailable(code, null);
        const now = Date.now();
        await db.ref(`shippingCodes/${code}`).transaction((current) => current || { code, active: false, status: 'historical-unlinked', createdAt: now, createdBy: adminUid, source: 'historical-import', label: String(record.fullName || record.label || '').slice(0, 160), whatsapp: String(record.whatsapp || '').slice(0, 30) });
        results.push({ code, unlinked: true });
      }
    }
    return { imported: results.length, results };
  }
  throw new HttpsError('invalid-argument', 'عملية إدارة غير معروفة.');
});

exports.adminDeleteCustomerWithoutCode = onCall({ region: 'europe-west1' }, async (request) => {
  const adminUid = await requireAdmin(request);
  const uid = String(request.data?.uid || '').trim();
  if (!uid || uid.length > 128) throw new HttpsError('invalid-argument', 'معرّف حساب العميل غير صالح.');
  if (uid === adminUid) throw new HttpsError('permission-denied', 'لا يمكن حذف حساب المدير الذي يستخدم لوحة الإدارة.');

  const [adminSnapshot, userSnapshot, linkedCodesSnapshot] = await Promise.all([
    db.ref(`admins/${uid}`).once('value'),
    db.ref(`users/${uid}`).once('value'),
    db.ref('shippingCodes').orderByChild('uid').equalTo(uid).once('value')
  ]);
  if (adminSnapshot.val() === true) throw new HttpsError('permission-denied', 'حساب المدير محمي ولا يمكن حذفه من هذه القائمة.');
  if (!userSnapshot.exists()) throw new HttpsError('not-found', 'ملف العميل غير موجود أو حُذف مسبقاً.');
  const user = userSnapshot.val() || {};
  if (String(user.email || '').trim().toLowerCase() === PROTECTED_ADMIN_EMAIL) {
    throw new HttpsError('permission-denied', 'حساب الإدارة المحمي لا يمكن حذفه أو أرشفته.');
  }
  const activeLinkedCode = Object.values(linkedCodesSnapshot.val() || {}).some((record) => record && record.active !== false && record.status !== 'historical-unlinked');
  if (user.shippingCode || user.personalShippingCode || activeLinkedCode) {
    throw new HttpsError('failed-precondition', 'لدى هذا الحساب كود شحن مرتبط؛ حدّث القائمة ولا يمكن حذفه من فئة بلا كود.');
  }

  try {
    await getAuth().deleteUser(uid);
  } catch (error) {
    if (error.code !== 'auth/user-not-found') {
      console.error('adminDeleteCustomerWithoutCode auth deletion failed', { uid, error });
      throw new HttpsError('internal', 'تعذر حذف حساب تسجيل الدخول. لم يُحذف ملف العميل.');
    }
  }

  const deletedAt = Date.now();
  const archive = {
    uid,
    deletedAt,
    deletedBy: adminUid,
    reason: 'customer-account-without-active-shipping-code',
    shippingCodeHistory: user.shippingCodeHistory || {},
    ordersAndTrackingPreserved: true
  };
  try {
    await db.ref().update({
      [`users/${uid}`]: null,
      [`adminDeletedCustomerAccounts/${uid}`]: archive
    });
  } catch (error) {
    console.error('adminDeleteCustomerWithoutCode profile deletion failed after Auth deletion', { uid, error });
    throw new HttpsError('internal', 'حُذف تسجيل الدخول، لكن تعذر أرشفة الملف؛ أعد المحاولة لإكمال التنظيف.');
  }
  return { uid, deleted: true, shippingCodeHistoryArchived: true, ordersAndTrackingPreserved: true };
});

exports.adminManageShipmentRecord = onCall({ region: 'europe-west1' }, async (request) => {
  const adminUid = await requireAdmin(request);
  const data = request.data || {};
  const action = String(data.action || '');

  if (action === 'create') {
    const uid = String(data.uid || '').trim();
    const personalCode = String(data.personalCode || '').trim();
    if (!uid || !personalCode) throw new HttpsError('invalid-argument', 'معرّف العميل والكود الشخصي مطلوبان.');
    const userSnapshot = await db.ref(`users/${uid}`).once('value');
    if (!userSnapshot.exists()) throw new HttpsError('not-found', 'حساب العميل غير موجود.');
    if (userSnapshot.val()?.shippingCode !== personalCode) throw new HttpsError('failed-precondition', 'الكود الشخصي لا يطابق كود حساب العميل.');
    const recordRef = db.ref('shipmentRecords').push();
    const eventId = db.ref(`shipmentRecords/${recordRef.key}/history`).push().key;
    const now = Date.now();
    let record;
    try {
      record = createShipmentRecord({ shipmentId: recordRef.key, uid, personalCode, reference: data.reference, adminUid, now, eventId });
    } catch (error) {
      throw new HttpsError('invalid-argument', error.message);
    }
    await recordRef.set(record);
    return record;
  }

  if (action === 'updateStatus') {
    const shipmentId = String(data.shipmentId || '').trim();
    if (!shipmentId || /[.#$\[\]/]/.test(shipmentId)) throw new HttpsError('invalid-argument', 'معرّف سجل الشحنة غير صالح.');
    if (Object.prototype.hasOwnProperty.call(data, 'uid') || Object.prototype.hasOwnProperty.call(data, 'personalCode')) {
      throw new HttpsError('invalid-argument', 'لا يمكن تغيير العميل أو الكود الشخصي في سجل الشحنة.');
    }
    const hasStatus = data.status !== undefined && data.status !== null;
    if (!hasStatus && data.customerNote === undefined) throw new HttpsError('invalid-argument', 'أرسل حالة جديدة أو ملاحظة للعميل.');
    if (hasStatus && !SHIPMENT_STATUSES.includes(data.status)) throw new HttpsError('invalid-argument', 'حالة الشحنة غير معتمدة.');
    if (typeof data.correction !== 'undefined' && typeof data.correction !== 'boolean') throw new HttpsError('invalid-argument', 'قيمة تصحيح الحالة غير صالحة.');
    const note = data.customerNote === undefined ? undefined : String(data.customerNote);
    if (note !== undefined && note.length > 1200) throw new HttpsError('invalid-argument', 'ملاحظة العميل يجب ألا تتجاوز 1200 حرف.');
    const recordRef = db.ref(`shipmentRecords/${shipmentId}`);
    const eventId = db.ref(`shipmentRecords/${shipmentId}/history`).push().key;
    const now = Date.now();
    let validationError = null;
    const result = await recordRef.transaction((current) => {
      if (!current) return;
      try {
        validationError = null;
        return applyShipmentUpdate(current, { status: data.status, customerNote: note, correction: data.correction === true, updatedBy: adminUid, now, eventId });
      } catch (error) {
        validationError = error;
        return;
      }
    });
    if (validationError) throw new HttpsError('invalid-argument', validationError.message);
    if (!result.committed) {
      const snapshot = await recordRef.once('value');
      if (!snapshot.exists()) throw new HttpsError('not-found', 'سجل الشحنة غير موجود.');
      throw new HttpsError('aborted', 'تعذر تحديث سجل الشحنة؛ أعد المحاولة.');
    }
    return result.snapshot.val();
  }
  throw new HttpsError('invalid-argument', 'عملية إدارة سجل الشحنة غير معروفة.');
});

const TRACKING_STATUSES = [
  'تم تجهيز الطلب لدى المورد.',
  'تم شحن الطلب من المورد.',
  'الشحنة في الطريق إلى مخازن الصين.',
  'وصلت الشحنة إلى مخازن الشركة في الصين.',
  'تم استلام الشحنة وتسجيلها.'
];

function cleanTrackingStatus(value) {
  const status = String(value || TRACKING_STATUSES[0]).trim();
  if (!TRACKING_STATUSES.includes(status)) throw new HttpsError('invalid-argument', 'حالة التتبع غير معتمدة.');
  return status;
}

function cleanShippingMethod(value) {
  const method = String(value || 'unknown').trim().toLowerCase();
  if (!['air', 'sea', 'unknown'].includes(method)) throw new HttpsError('invalid-argument', 'طريقة الشحن غير صالحة.');
  return method;
}

async function validateTrackingOwner(uid, shippingCode) {
  const userSnapshot = await db.ref(`users/${uid}`).once('value');
  if (!userSnapshot.exists()) throw new HttpsError('not-found', 'حساب العميل غير موجود.');
  const user = userSnapshot.val() || {};
  if (!user.shippingCode || user.shippingCode !== shippingCode) throw new HttpsError('failed-precondition', 'كود الشحن لا يطابق حساب العميل.');
  return user;
}

async function ensureTrackingNumberUnique(trackingNumber, packageId = '') {
  const snapshot = await db.ref('trackingPackages').once('value');
  const duplicate = Object.entries(snapshot.val() || {}).find(([id, record]) => id !== packageId && String(record?.trackingNumber || '').toLowerCase() === trackingNumber.toLowerCase());
  if (duplicate) throw new HttpsError('already-exists', 'رقم التتبع مستخدم في سجل آخر.');
}

async function createTrackingRecord(record, adminUid) {
  const uid = String(record.uid || '').trim();
  const trackingNumber = String(record.trackingNumber || '').trim();
  if (!uid || !trackingNumber || trackingNumber.length > 120) throw new HttpsError('invalid-argument', 'UID ورقم التتبع مطلوبان.');
  const shippingCode = String(record.shippingCode || '').trim().toUpperCase();
  const user = await validateTrackingOwner(uid, shippingCode);
  await ensureTrackingNumberUnique(trackingNumber);
  const status = cleanTrackingStatus(record.status);
  const shippingMethod = cleanShippingMethod(record.shippingMethod);
  const now = Date.now();
  const packageRef = db.ref('trackingPackages').push();
  const historyRef = db.ref('trackingPackagesStatusHistory').push();
  const tracking = {
    packageId: packageRef.key,
    uid,
    shippingCode,
    supplierName: String(record.supplierName || '').trim().slice(0, 160),
    trackingNumber,
    shippingMethod,
    createdAt: now,
    updatedAt: now,
    status,
    customerNote: String(record.customerNote || '').trim().slice(0, 1000),
    administratorNotes: String(record.administratorNotes || '').trim().slice(0, 2000),
    createdBy: adminUid,
    updatedBy: adminUid,
    statusHistory: { [historyRef.key]: { status, changedAt: now, changedBy: adminUid } }
  };
  await packageRef.set(tracking);
  return { ...tracking, customerName: user.fullName || user.displayName || '' };
}

exports.adminManageTracking = onCall({ region: 'europe-west1' }, async (request) => {
  const adminUid = await requireAdmin(request);
  const data = request.data || {};
  const action = String(data.action || '');
  if (action === 'add') return createTrackingRecord(data, adminUid);
  if (action === 'addMultiple') {
    if (!Array.isArray(data.records) || data.records.length < 1 || data.records.length > 100) throw new HttpsError('invalid-argument', 'قائمة أرقام التتبع غير صالحة.');
    const records = [];
    for (const record of data.records) records.push(await createTrackingRecord(record, adminUid));
    return { records, added: records.length };
  }
  if (action === 'update') {
    const packageId = String(data.packageId || '').trim();
    if (!packageId) throw new HttpsError('invalid-argument', 'معرف سجل التتبع مطلوب.');
    const packageRef = db.ref(`trackingPackages/${packageId}`);
    const snapshot = await packageRef.once('value');
    if (!snapshot.exists()) throw new HttpsError('not-found', 'سجل التتبع غير موجود.');
    const current = snapshot.val();
    const nextTrackingNumber = String(data.trackingNumber ?? current.trackingNumber).trim();
    if (!nextTrackingNumber || nextTrackingNumber.length > 120) throw new HttpsError('invalid-argument', 'رقم التتبع غير صالح.');
    if (nextTrackingNumber.toLowerCase() !== String(current.trackingNumber).toLowerCase()) await ensureTrackingNumberUnique(nextTrackingNumber, packageId);
    const nextStatus = cleanTrackingStatus(data.status ?? current.status);
    const now = Date.now();
    const next = {
      ...current,
      trackingNumber: nextTrackingNumber,
      supplierName: String(data.supplierName ?? current.supplierName ?? '').trim().slice(0, 160),
      shippingMethod: cleanShippingMethod(data.shippingMethod ?? current.shippingMethod),
      customerNote: String(data.customerNote ?? current.customerNote ?? '').trim().slice(0, 1000),
      administratorNotes: String(data.administratorNotes ?? current.administratorNotes ?? '').trim().slice(0, 2000),
      status: nextStatus,
      updatedAt: now,
      updatedBy: adminUid,
      statusHistory: { ...(current.statusHistory || {}) }
    };
    if (nextStatus !== current.status) {
      const historyKey = db.ref('trackingPackagesStatusHistory').push().key;
      next.statusHistory[historyKey] = { status: nextStatus, changedAt: now, changedBy: adminUid };
    }
    await packageRef.set(next);
    return next;
  }
  if (action === 'delete') {
    const packageId = String(data.packageId || '').trim();
    if (!packageId) throw new HttpsError('invalid-argument', 'معرف سجل التتبع مطلوب.');
    const packageRef = db.ref(`trackingPackages/${packageId}`);
    const snapshot = await packageRef.once('value');
    if (!snapshot.exists()) throw new HttpsError('not-found', 'سجل التتبع غير موجود.');
    await packageRef.remove();
    return { packageId, deleted: true };
  }
  throw new HttpsError('invalid-argument', 'عملية التتبع غير معروفة.');
});

Object.assign(exports, require('./accounting-functions')(db));

const { onCall, HttpsError } = require('firebase-functions/v2/https');
const { onSchedule } = require('firebase-functions/v2/scheduler');
const { initializeApp } = require('firebase-admin/app');
const { getDatabase } = require('firebase-admin/database');
const { getAuth } = require('firebase-admin/auth');
const { createHash } = require('node:crypto');
const {
  validateCustomerProfile,
  getHighestExistingCodeNumber,
  nextCounterValue,
  formatShippingCode,
  isValidShippingCode
} = require('./shipping-code-core');
const { STATUSES: SHIPMENT_STATUSES, createRecord: createShipmentRecord, applyUpdate: applyShipmentUpdate } = require('./shipment-record-core');
const productSyncCore = require('./product-sync-core');
const bulkImportScheduleCore = require('./bulk-import-scheduler-core');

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
  const code = String(value ?? '').trim();
  if (!isValidShippingCode(code)) throw new HttpsError('invalid-argument', 'أدخل كوداً من 1 إلى 64 حرفاً، من دون / أو . أو $ أو # أو الأقواس المربعة أو علامات الاقتباس أو الشرطة العكسية.');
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
  const shippingCode = String(record.shippingCode || '').trim();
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

// Legacy callable retained only to return a clear disabled response; no UAD key is read or stored in RTDB.
exports.adminManageUadStars = onCall({ region: 'europe-west1', timeoutSeconds: 60 }, async (request) => {
  await requireAdmin(request);
  throw new HttpsError('failed-precondition', 'تم إيقاف التكامل القديم. مسارات UAD تمر عبر Cloudflare Worker فقط.');
});

// Product synchronization is coordinated by Firebase Admin SDK. The UAD key
// remains exclusively in the existing Cloudflare Worker secret; scheduled
// functions obtain a short-lived Firebase ID token for the verified SANAD
// administrator and send only product URLs to the Worker.
const PRODUCT_SYNC_WORKER_URL = 'https://sanad-uad-proxy.ansbnabwsby.workers.dev';
const FIREBASE_WEB_API_KEY = 'AIzaSyAAvgBbnACerHCfva3UDzR9J65cR8Wmu98'; // public Firebase web config key, not a UAD credential
const PRODUCT_SYNC_SETTINGS_PATH = 'sync_settings';
const PRODUCT_SYNC_LOCK_PATH = 'product_sync_lock';
const PRODUCT_SYNC_RUN_BUDGET_MS = 7 * 60 * 1000;

function syncCleanMessage(value) {
  return String(value || 'تعذر إكمال فحص المنتج.').replace(/cbk_[A-Za-z0-9._-]+/g, '[مخفي]').slice(0, 240);
}

async function getVerifiedAdminWorkerToken() {
  const user = await getAuth().getUserByEmail(PROTECTED_ADMIN_EMAIL);
  if (!user.emailVerified) throw new Error('sync_admin_email_not_verified');
  const adminFlag = await db.ref(`admins/${user.uid}`).once('value');
  if (adminFlag.val() !== true) throw new Error('sync_admin_not_authorized');
  const customToken = await getAuth().createCustomToken(user.uid);
  const response = await fetch(`https://identitytoolkit.googleapis.com/v1/accounts:signInWithCustomToken?key=${FIREBASE_WEB_API_KEY}`, {
    method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ token: customToken, returnSecureToken: true }),
    signal: AbortSignal.timeout(15000)
  });
  const payload = await response.json().catch(() => ({}));
  if (!response.ok || typeof payload.idToken !== 'string') throw new Error('sync_admin_id_token_exchange_failed');
  return payload.idToken;
}

async function callSyncWorker(idToken, descriptor) {
  const response = await fetch(PRODUCT_SYNC_WORKER_URL, {
    method: 'POST',
    headers: { 'content-type': 'application/json', authorization: `Bearer ${idToken}` },
    body: JSON.stringify({ action: 'syncItem', url: descriptor.url, channel: descriptor.channel }),
    signal: AbortSignal.timeout(20000)
  });
  const payload = await response.json().catch(() => ({}));
  if (!response.ok || payload.error) {
    const error = new Error(syncCleanMessage(payload.message || payload.error || `Worker HTTP ${response.status}`));
    error.status = response.status;
    error.code = String(payload.error || 'worker_error');
    error.requestId = payload.requestId || null;
    throw error;
  }
  if (!payload.product || typeof payload.product !== 'object') {
    const error = new Error('استجابة تفاصيل المنتج من Worker غير مكتملة.');
    error.status = 502;
    error.code = 'invalid_worker_response';
    throw error;
  }
  return payload;
}

async function acquireProductSyncLock(owner) {
  const now = Date.now();
  const result = await db.ref(PRODUCT_SYNC_LOCK_PATH).transaction((current) => {
    if (current?.leaseUntil > now) return;
    return { owner, startedAt: now, leaseUntil: now + 15 * 60 * 1000 };
  });
  return result.committed && result.snapshot.val()?.owner === owner;
}

async function releaseProductSyncLock(owner) {
  await db.ref(PRODUCT_SYNC_LOCK_PATH).transaction((current) => current?.owner === owner ? null : undefined);
}

function eligibleSyncProduct(product, settings) {
  const descriptor = productSyncCore.sourceDescriptor(product);
  return descriptor.supported && settings.enabledMarketplaces.includes(descriptor.marketplace) ? descriptor : null;
}

async function runProductSyncBatch({ trigger = 'manual', productId = null, retryOnly = false, adminIdToken = null } = {}) {
  const now = Date.now();
  const owner = `${trigger}_${now}_${require('node:crypto').randomUUID().slice(0, 8)}`;
  const lockAcquired = await acquireProductSyncLock(owner);
  if (!lockAcquired) return { acquired: false, status: 'already_running', message: 'توجد مزامنة أخرى قيد التنفيذ.' };

  const settingsRef = db.ref(PRODUCT_SYNC_SETTINGS_PATH);
  const storedSettings = (await settingsRef.once('value')).val() || {};
  const settings = productSyncCore.normalizeSettings(storedSettings, storedSettings);
  if (trigger === 'scheduled') {
    if (!settings.autoEnabled || settings.paused) {
      await releaseProductSyncLock(owner);
      return { acquired: false, status: 'paused' };
    }
    const dueAt = Number(storedSettings.lastScheduledAt || 0) + settings.intervalMinutes * 60 * 1000;
    if (storedSettings.lastScheduledAt && now < dueAt) {
      await releaseProductSyncLock(owner);
      return { acquired: false, status: 'not_due', nextScheduledAt: dueAt };
    }
  }

  const runId = `run_${now}_${owner.slice(-8)}`;
  let finalResult;
  try {
    const idToken = adminIdToken || await getVerifiedAdminWorkerToken();
    const products = (await db.ref('products').once('value')).val() || {};
    const allProductEntries = Object.entries(products).filter(([, product]) => product && typeof product === 'object');
    let entries = [...allProductEntries];
    const unsupportedMarketplaceCount = allProductEntries.filter(([, product]) => !productSyncCore.sourceDescriptor(product).supported).length;
    const syncStates = (await db.ref('product_sync').once('value')).val() || {};
    if (productId) entries = entries.filter(([key]) => key === String(productId));
    if (retryOnly) entries = entries.filter(([key]) => ['error', 'temporarily_unavailable'].includes(syncStates[key]?.result) || ['temporarily_unavailable'].includes(syncStates[key]?.availabilityStatus));
    entries = entries.map(([key, product]) => ({ key, product, descriptor: eligibleSyncProduct(product, settings) })).filter(entry => entry.descriptor);
    entries.sort((a, b) => a.key.localeCompare(b.key));

    const cursor = productId || retryOnly ? '' : String(storedSettings.lastProductKey || '');
    if (cursor && entries.length) {
      const start = entries.findIndex(entry => entry.key > cursor);
      if (start > 0) entries = entries.slice(start).concat(entries.slice(0, start));
    }
    const batchSize = productId ? 1 : Math.min(settings.batchSize, entries.length);
    const batch = entries.slice(0, batchSize);
    let processed = 0; let succeeded = 0; let failed = 0; let priceChanged = 0; let unitsUsed = 0; let stopReason = null;
    const itemResults = [];
    const startAt = Date.now();

    const startUpdate = {
      currentRun: { runId, trigger, status: 'running', startedAt: now, completed: 0, total: batch.length },
      lastRunStartedAt: now,
      ...(trigger === 'scheduled' ? { lastScheduledAt: now } : {})
    };
    await settingsRef.update(startUpdate);

    for (const entry of batch) {
      if (Date.now() - startAt >= PRODUCT_SYNC_RUN_BUDGET_MS) { stopReason = 'execution_budget'; break; }
      if (trigger === 'scheduled') {
        const latestSettings = (await settingsRef.once('value')).val() || {};
        if (latestSettings.paused === true) { stopReason = 'paused'; break; }
      }
      const { key, product, descriptor } = entry;
      const checkedAt = Date.now();
      let workerResult = null; let failure = null;
      const attempts = settings.retryAttempts + 1;
      for (let attempt = 0; attempt < attempts; attempt++) {
        try {
          workerResult = await callSyncWorker(idToken, descriptor);
          break;
        } catch (error) {
          failure = error;
          if (!productSyncCore.isRetryableStatus(error.status || 0, error.code) || attempt + 1 >= attempts) break;
          await new Promise(resolve => setTimeout(resolve, Math.min(4000, 1000 * (2 ** attempt))));
        }
      }

      const updates = {};
      const syncPath = `product_sync/${key}`;
      const previousState = syncStates[key] || {};
      const oldAvailability = previousState.availabilityStatus || product.availabilityStatus || 'unknown';
      if (workerResult) {
        const source = workerResult.product;
        const result = productSyncCore.buildProductPatch(product, source, checkedAt, { autoHideUnavailable: settings.autoHideUnavailable });
        for (const [field, value] of Object.entries(result.patch)) updates[`products/${key}/${field}`] = value;
        const changed = result.priceChanged;
        if (changed) {
          priceChanged++;
          const historyId = `${checkedAt}_${require('node:crypto').randomUUID().slice(0, 8)}`;
          updates[`product_price_history/${key}/${historyId}`] = {
            productId: key, marketplace: descriptor.marketplace, sourceUrl: descriptor.url,
            previousPrice: result.previousPrice, currentPrice: result.currentPrice,
            currency: 'CNY', changedAt: checkedAt, runId
          };
        }
        const sourceUrl = productSyncCore.sourceDescriptor(product).url;
        const currentPrice = result.currentPrice ?? (Number.isFinite(Number(product.priceCNY)) ? Number(product.priceCNY) : null);
        updates[syncPath] = {
          productId: key, marketplace: descriptor.marketplace, originalUrl: sourceUrl,
          lastCheckedAt: checkedAt, lastSuccessfulCheck: checkedAt,
          previousPrice: changed ? result.previousPrice : (previousState.currentPrice ?? currentPrice),
          currentPrice,
          availabilityStatus: result.availability === 'unknown' ? (previousState.availabilityStatus || 'unknown') : result.availability,
          result: 'success', error: null,
          lastPriceChangedAt: changed ? checkedAt : (previousState.lastPriceChangedAt || null),
          updatedAt: checkedAt
        };
        unitsUsed += Number(workerResult.usage?.units) || 0;
        succeeded++;
        itemResults.push({ productId: key, marketplace: descriptor.marketplace, previousPrice: result.previousPrice, newPrice: currentPrice, previousAvailability: oldAvailability, newAvailability: result.availability, result: 'success', priceChanged: changed, units: Number(workerResult.usage?.units) || 0 });
      } else {
        const transient = productSyncCore.isRetryableStatus(failure?.status || 0, failure?.code);
        const availability = transient ? 'temporarily_unavailable' : 'unknown';
        updates[syncPath] = {
          productId: key, marketplace: descriptor.marketplace, originalUrl: descriptor.url,
          lastCheckedAt: checkedAt, lastSuccessfulCheck: previousState.lastSuccessfulCheck || null,
          previousPrice: previousState.currentPrice ?? (Number.isFinite(Number(product.priceCNY)) ? Number(product.priceCNY) : null),
          currentPrice: Number.isFinite(Number(product.priceCNY)) ? Number(product.priceCNY) : null,
          availabilityStatus: availability, result: 'error',
          error: syncCleanMessage(failure?.message), errorCode: String(failure?.code || 'worker_error'), updatedAt: checkedAt
        };
        failed++;
        itemResults.push({ productId: key, marketplace: descriptor.marketplace, previousPrice: Number.isFinite(Number(product.priceCNY)) ? Number(product.priceCNY) : null, newPrice: Number.isFinite(Number(product.priceCNY)) ? Number(product.priceCNY) : null, previousAvailability: oldAvailability, newAvailability: availability, result: 'error', error: syncCleanMessage(failure?.message), errorCode: String(failure?.code || 'worker_error') });
        if (failure?.code === 'daily_limit' || failure?.status === 401 || failure?.status === 402) { stopReason = failure.code || `http_${failure.status}`; }
      }
      await db.ref().update(updates);
      processed++;
      await settingsRef.update({ 'currentRun/completed': processed, 'currentRun/updatedAt': Date.now() });
      if (stopReason) break;
    }

    const finishedAt = Date.now();
    const latestCursor = batch[processed - 1]?.key || storedSettings.lastProductKey || '';
    const runStatus = failed ? (succeeded ? 'partial' : 'error') : stopReason ? 'partial' : 'success';
    const summary = {
      runId, trigger, status: runStatus, startedAt: now, finishedAt,
      totalCandidates: entries.length, batchSize: batch.length, processed, succeeded, failed,
      priceChanged, unitsUsed, unsupportedMarketplaceCount,
      stopReason, lastProductKey: latestCursor
    };
    const settingsUpdate = {
      currentRun: { ...summary, status: 'finished' }, lastRunFinishedAt: finishedAt,
      lastRunStatus: runStatus, lastProductKey: latestCursor,
      ...(succeeded > 0 && failed === 0 && !stopReason ? { lastSuccessfulAt: finishedAt } : {})
    };
    await settingsRef.update(settingsUpdate);
    await db.ref(`sync_logs/${runId}`).set({ ...summary, items: itemResults });
    console.log(JSON.stringify({ event: 'product_sync_finished', runId, trigger, status: runStatus, processed, succeeded, failed, priceChanged, unitsUsed, stopReason }));
    finalResult = { acquired: true, ...summary };
  } catch (error) {
    const finishedAt = Date.now();
    const message = syncCleanMessage(error?.message || error);
    await db.ref(`sync_logs/${runId}`).set({ runId, trigger, status: 'error', startedAt: now, finishedAt, processed: 0, succeeded: 0, failed: 1, error: message });
    await settingsRef.update({ lastRunFinishedAt: finishedAt, lastRunStatus: 'error', currentRun: { runId, trigger, status: 'error', startedAt: now, finishedAt, error: message } }).catch(() => {});
    console.error(JSON.stringify({ event: 'product_sync_failed', runId, trigger, message }));
    finalResult = { acquired: true, runId, status: 'error', error: message };
  } finally {
    await releaseProductSyncLock(owner).catch(() => {});
  }
  return finalResult;
}

exports.adminProductSync = onCall({ region: 'europe-west1', timeoutSeconds: 540 }, async (request) => {
  const adminUid = await requireAdmin(request);
  const data = request.data || {};
  const action = String(data.action || '');
  if (action === 'get') {
    const [productsSnapshot, syncSnapshot, settingsSnapshot, logsSnapshot, marketsSnapshot] = await Promise.all([
      db.ref('products').once('value'), db.ref('product_sync').once('value'),
      db.ref(PRODUCT_SYNC_SETTINGS_PATH).once('value'),
      db.ref('sync_logs').orderByChild('startedAt').limitToLast(30).once('value'),
      db.ref('marketplace_settings').once('value')
    ]);
    const products = productsSnapshot.val() || {};
    const syncRecords = syncSnapshot.val() || {};
    delete syncRecords.lock;
    const settings = productSyncCore.normalizeSettings(settingsSnapshot.val() || {}, settingsSnapshot.val() || {});
    const records = Object.values(syncRecords);
    const available = records.filter(record => record?.availabilityStatus === 'available').length;
    const unavailable = records.filter(record => record?.availabilityStatus === 'unavailable').length;
    const errors = records.filter(record => record?.result === 'error').length;
    const logs = Object.values(logsSnapshot.val() || {}).sort((a, b) => Number(b.startedAt || 0) - Number(a.startedAt || 0)).slice(0, 20);
    const marketsStored = marketsSnapshot.val() || {};
    const marketplaces = productSyncCore.REQUESTED_MARKETPLACES.map(marketplace => ({
      marketplace,
      supportedByUad: Object.hasOwn(productSyncCore.SUPPORTED_MARKETPLACES, marketplace),
      enabled: settings.enabledMarketplaces.includes(marketplace),
      apiStatus: Object.hasOwn(productSyncCore.SUPPORTED_MARKETPLACES, marketplace) ? 'worker_required' : 'unsupported',
      lastSuccessfulCheck: marketsStored[marketplace]?.lastSuccessfulCheck || null,
      productCount: Object.values(products).filter(product => String(product?.store || '').toLowerCase() === marketplace).length,
      failedChecks: records.filter(record => record?.marketplace === marketplace && record?.result === 'error').length
    }));
    const nextScheduledAt = settings.autoEnabled && !settings.paused ? Number((settingsSnapshot.val() || {}).lastScheduledAt || 0) + settings.intervalMinutes * 60 * 1000 : null;
    return {
      settings, stats: { totalProducts: Object.keys(products).length, available, unavailable, priceUpdated: records.filter(record => record?.lastPriceChangedAt && Date.now() - record.lastPriceChangedAt < 24 * 60 * 60 * 1000).length, errors },
      lastSuccessfulAt: (settingsSnapshot.val() || {}).lastSuccessfulAt || null,
      nextScheduledAt, currentRun: (settingsSnapshot.val() || {}).currentRun || null,
      marketplaces, logs, requestedBy: adminUid
    };
  }
  if (action === 'saveSettings') {
    const old = (await db.ref(PRODUCT_SYNC_SETTINGS_PATH).once('value')).val() || {};
    const settings = productSyncCore.normalizeSettings(data.settings || {}, old);
    await Promise.all([
      db.ref(PRODUCT_SYNC_SETTINGS_PATH).update({ ...settings, updatedAt: Date.now(), updatedBy: adminUid }),
      db.ref('marketplace_settings').update(Object.fromEntries(productSyncCore.REQUESTED_MARKETPLACES.map(market => [market, {
        enabled: settings.enabledMarketplaces.includes(market), supportedByUad: Object.hasOwn(productSyncCore.SUPPORTED_MARKETPLACES, market),
        updatedAt: Date.now(), updatedBy: adminUid
      }]))),
      db.ref('settings/productSyncVisibility').set({ hideUnavailable: settings.autoHideUnavailable, updatedAt: Date.now() })
    ]);
    return { saved: true, settings };
  }
  if (action === 'stop' || action === 'resume') {
    const old = (await db.ref(PRODUCT_SYNC_SETTINGS_PATH).once('value')).val() || {};
    const settings = productSyncCore.normalizeSettings({ ...old, paused: action === 'stop' }, old);
    await db.ref(PRODUCT_SYNC_SETTINGS_PATH).update({ ...settings, updatedAt: Date.now(), updatedBy: adminUid });
    return { saved: true, paused: settings.paused };
  }
  if (action === 'runNow' || action === 'retryFailed' || action === 'syncProduct') {
    if (action === 'syncProduct' && !/^[^.#$/\[\]]{1,180}$/.test(String(data.productId || ''))) throw new HttpsError('invalid-argument', 'اختر منتجاً صالحاً من القائمة.');
    const authorization = request.rawRequest?.headers?.authorization || request.rawRequest?.get?.('authorization') || '';
    const callerIdToken = String(data.workerIdToken || /^Bearer\s+(.+)$/i.exec(String(authorization))?.[1] || '').slice(0, 5000) || null;
    const result = await runProductSyncBatch({
      trigger: 'manual', productId: action === 'syncProduct' ? String(data.productId) : null,
      retryOnly: action === 'retryFailed', adminIdToken: callerIdToken
    });
    return result;
  }
  throw new HttpsError('invalid-argument', 'عملية مزامنة المنتجات غير معروفة.');
});

exports.syncProductsHourly = onSchedule({
  schedule: 'every 60 minutes', timeZone: 'Africa/Tripoli', region: 'europe-west1', timeoutSeconds: 540
}, async () => runProductSyncBatch({ trigger: 'scheduled' }));

// Separate from UAD product sync: this queue reads only URLs explicitly added
// by an administrator and stores drafts for review. It never writes `products`.
const BULK_IMPORT_JOBS_PATH = 'bulk_import_schedule_jobs';
const BULK_IMPORT_SETTINGS_PATH = 'bulk_import_schedule_settings';
const BULK_IMPORT_LOCK_PATH = 'bulk_import_schedule_lock';
const BULK_IMPORT_LOGS_PATH = 'bulk_import_schedule_logs';
const BULK_IMPORT_MAX_JOBS = 500;
const BULK_IMPORT_ALLOWED_BATCH_SIZE = 3;
const BULK_IMPORT_LOCK_LEASE_MS = 10 * 60 * 1000;

function bulkImportJobId(url) {
  return createHash('sha256').update(url).digest('hex').slice(0, 40);
}

function bulkImportLogPayload(jobId, job, now, result, error = '') {
  return {
    jobId, url: String(job.url || '').slice(0, 2048), at: now,
    result, error: String(error || '').slice(0, 500),
    priceStatus: String(job.latestResult?.priceStatus || ''),
    sourceName: String(job.latestResult?.source?.name || '').slice(0, 200)
  };
}

async function translateScheduledField(value) {
  const source = String(value || '').trim();
  if (!source) return { text: '', status: 'empty' };
  if (!bulkImportScheduleCore.hasChineseText(source)) return { text: source, status: 'not_needed' };
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 9000);
  try {
    if (source.length > 4000) return { text: source, status: 'failed', error: 'النص طويل للترجمة الآلية؛ احتفظنا بالأصل للمراجعة.' };
    const endpoint = `https://translate.googleapis.com/translate_a/single?client=gtx&sl=auto&tl=ar&dt=t&q=${encodeURIComponent(source.slice(0, 4000))}`;
    const response = await fetch(endpoint, { signal: controller.signal, headers: { Accept: 'application/json' } });
    if (!response.ok) throw new Error(`خدمة الترجمة أعادت ${response.status}`);
    const payload = await response.json();
    const translated = Array.isArray(payload?.[0]) ? payload[0].map(part => part?.[0] || '').join('').trim() : '';
    if (!translated || bulkImportScheduleCore.hasChineseText(translated)) return { text: source, status: 'failed', error: 'الترجمة غير مكتملة؛ راجع النص يدوياً' };
    return { text: translated, status: 'translated' };
  } catch (error) {
    return { text: source, status: 'failed', error: error?.name === 'AbortError' ? 'انتهت مهلة الترجمة' : String(error?.message || 'تعذر الوصول لخدمة الترجمة').slice(0, 300) };
  } finally { clearTimeout(timeout); }
}

async function extractScheduledProduct(job, previousResult = null) {
  const valid = bulkImportScheduleCore.validateProductUrl(job.url);
  if (!valid.valid) throw new Error('الرابط لم يعد ضمن المواقع المدعومة أو لا يستخدم HTTPS.');
  const target = valid.url.replace(/^https?:\/\//i, '');
  const readerUrl = `https://r.jina.ai/http://${target}`;
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 25000);
  let page;
  try {
    const response = await fetch(readerUrl, { signal: controller.signal, headers: { Accept: 'text/plain', 'User-Agent': 'SANAD product importer/1.0' } });
    if (!response.ok) throw new Error(`تعذرت قراءة المصدر (${response.status}).`);
    page = (await response.text()).slice(0, 1_500_000);
  } catch (error) {
    if (error?.name === 'AbortError') throw new Error('انتهت مهلة قراءة المصدر.');
    throw error;
  } finally { clearTimeout(timeout); }
  if (/captcha|robot check|verify you are human|access denied|安全验证|验证码/i.test(page.slice(0, 8000))) throw new Error('المصدر رفض القراءة الآلية أو طلب تحققاً؛ يلزم فحص الرابط يدوياً.');
  const contentFingerprint = createHash('sha256').update(page).digest('hex');
  if (previousResult?.contentFingerprint === contentFingerprint && previousResult?.translation?.status === 'complete' && previousResult?.translated && previousResult?.source) return { unchanged: true, contentFingerprint, url: valid.url, platform: valid.platform };
  const extracted = bulkImportScheduleCore.extractProductData(page, valid.url, valid.platform);
  if (!extracted.name && !extracted.images.length && !extracted.description && !extracted.specifications && extracted.priceStatus === 'missing') throw new Error('لم تُستخرج بيانات منتج كافية من الصفحة.');
  return { ...extracted, contentFingerprint };
}

async function processScheduledBulkImports({ force = false, trigger = 'scheduled', maxBatch = null } = {}) {
  const now = Date.now();
  const owner = `${trigger}-${now}-${Math.random().toString(36).slice(2, 10)}`;
  const lockRef = db.ref(BULK_IMPORT_LOCK_PATH);
  const lockResult = await lockRef.transaction(current => {
    if (current?.startedAt && now - Number(current.startedAt) < BULK_IMPORT_LOCK_LEASE_MS) return;
    return { owner, startedAt: now, trigger };
  });
  if (!lockResult.committed) return { acquired: false, skipped: 'lock_held', processed: 0 };
  try {
    const settingsRef = db.ref(BULK_IMPORT_SETTINGS_PATH);
    const [settingsSnapshot, jobsSnapshot] = await Promise.all([
      settingsRef.once('value'), db.ref(BULK_IMPORT_JOBS_PATH).orderByChild('active').equalTo(true).once('value')
    ]);
    const rawSettings = settingsSnapshot.val() || {};
    const settings = bulkImportScheduleCore.normalizeSettings(rawSettings, rawSettings);
    if (!force && !settings.enabled) return { acquired: true, skipped: 'disabled', processed: 0 };
    const batchSize = Math.max(1, Math.min(BULK_IMPORT_ALLOWED_BATCH_SIZE, Number(maxBatch) || settings.batchSize));
    const jobs = Object.entries(jobsSnapshot.val() || {})
      .filter(([, job]) => job?.active === true && (force || Number(job.nextRunAt || 0) <= now))
      .sort((a, b) => Number(a[1].nextRunAt || 0) - Number(b[1].nextRunAt || 0))
      .slice(0, batchSize);
    const results = [];
    await settingsRef.update({ currentRun: { trigger, startedAt: Date.now(), total: jobs.length, completed: 0 } });
    const updateProgress = () => settingsRef.update({ currentRun: { trigger, startedAt: now, total: jobs.length, completed: results.length, lastProgressAt: Date.now() } }).catch(error => console.warn('bulk import progress update failed', error));
    for (const [jobId, job] of jobs) {
      const jobRef = db.ref(`${BULK_IMPORT_JOBS_PATH}/${jobId}`);
      const runStartedAt = Date.now();
      try {
        const prior = job.latestResult;
        const source = await extractScheduledProduct(job, prior);
        if (source.unchanged) {
          const checkedAt = Date.now();
          const latestResult = { ...prior, checkedAt };
          const nextRunAt = checkedAt + settings.intervalMinutes * 60 * 1000;
          await jobRef.update({ latestResult, lastCheckedAt: checkedAt, lastError: '', failureCount: 0, nextRunAt, lastOutcome: 'unchanged_cached', updatedAt: checkedAt });
          await db.ref(BULK_IMPORT_LOGS_PATH).push(bulkImportLogPayload(jobId, { ...job, latestResult }, runStartedAt, 'unchanged_cached'));
          results.push({ jobId, result: 'unchanged_cached' });
          await updateProgress();
          continue;
        }
        const fingerprint = createHash('sha256').update(JSON.stringify(bulkImportScheduleCore.TEXT_FIELDS.map(key => source.originalProduct[key] || ''))).digest('hex');
        let translated = { ...source };
        let translation = prior?.translation?.sourceFingerprint === fingerprint ? prior.translation : null;
    if (translation?.status === 'complete' && prior?.translated) translated = { ...source, ...prior.translated, originalProduct: source.originalProduct, priceCNY: source.priceCNY, priceMinCNY: source.priceMinCNY, priceMaxCNY: source.priceMaxCNY, priceStatus: source.priceStatus, images: source.images, image: source.image, imageValidated: false };
    else {
      const fields = {};
      const translatedFields = [];
      for (const key of bulkImportScheduleCore.TEXT_FIELDS) {
        translatedFields.push(await translateScheduledField(source.originalProduct[key]));
        await new Promise(resolve => setTimeout(resolve, 120));
      }
      bulkImportScheduleCore.TEXT_FIELDS.forEach((key, index) => {
            translated[key] = translatedFields[index].text;
            fields[key] = { status: translatedFields[index].status, ...(translatedFields[index].error ? { error: translatedFields[index].error } : {}) };
          });
          translation = { language: 'ar', sourceFingerprint: fingerprint, translatedAt: Date.now(), provider: 'Google Translate public endpoint', status: Object.values(fields).every(field => ['translated', 'not_needed', 'empty'].includes(field.status)) ? 'complete' : 'partial', fields };
        }
        const needsReview = !source.name || !source.images.length || ['missing', 'range', 'ambiguous'].includes(source.priceStatus) || translation.status !== 'complete';
        const latestResult = {
          checkedAt: Date.now(), sourceUrl: source.url, source: source.originalProduct, contentFingerprint: source.contentFingerprint,
          translated: Object.fromEntries(bulkImportScheduleCore.TEXT_FIELDS.map(key => [key, translated[key] || ''])),
          translation, imageValidated: false, reviewStatus: needsReview ? 'needs_review' : 'ready_for_admin_review',
          priceCNY: source.priceCNY, priceMinCNY: source.priceMinCNY, priceMaxCNY: source.priceMaxCNY,
          priceStatus: source.priceStatus, image: source.image, images: source.images
        };
        const nextRunAt = Date.now() + settings.intervalMinutes * 60 * 1000;
        await jobRef.update({ latestResult, lastCheckedAt: latestResult.checkedAt, lastError: '', failureCount: 0, nextRunAt, lastOutcome: 'review', updatedAt: Date.now() });
        const forLog = { ...job, latestResult };
        await db.ref(BULK_IMPORT_LOGS_PATH).push(bulkImportLogPayload(jobId, forLog, runStartedAt, 'extracted_for_review'));
        results.push({ jobId, result: 'extracted_for_review', reviewStatus: latestResult.reviewStatus });
        await updateProgress();
      } catch (error) {
        const message = String(error?.message || error || 'تعذر استخراج الصفحة').slice(0, 500);
        const failures = Math.min(20, Number(job.failureCount || 0) + 1);
        const retryMinutes = [60, 180, 360][Math.min(failures - 1, 2)];
        const nextRunAt = Date.now() + Math.min(settings.intervalMinutes, retryMinutes) * 60 * 1000;
        await jobRef.update({ lastCheckedAt: Date.now(), lastError: message, failureCount: failures, nextRunAt, lastOutcome: 'error', updatedAt: Date.now() });
        await db.ref(BULK_IMPORT_LOGS_PATH).push(bulkImportLogPayload(jobId, job, runStartedAt, 'error', message));
        results.push({ jobId, result: 'error', error: message });
        await updateProgress();
      }
    }
    await settingsRef.update({ currentRun: null, lastRunAt: Date.now(), lastRunProcessed: results.length, lastRunTrigger: trigger });
    return { acquired: true, processed: results.length, results };
  } finally {
    await lockRef.transaction(current => current?.owner === owner ? null : undefined).catch(error => console.error('bulk import lock release failed', error));
  }
}

exports.adminManageBulkImportSchedule = onCall({ region: 'europe-west1', timeoutSeconds: 540 }, async request => {
  const adminUid = await requireAdmin(request);
  const data = request.data || {};
  const action = String(data.action || '');
  const settingsRef = db.ref(BULK_IMPORT_SETTINGS_PATH);
  if (action === 'get') {
    const [settingsSnapshot, jobsSnapshot, logsSnapshot] = await Promise.all([
      settingsRef.once('value'),
      db.ref(BULK_IMPORT_JOBS_PATH).orderByChild('updatedAt').limitToLast(100).once('value'),
      db.ref(BULK_IMPORT_LOGS_PATH).orderByChild('at').limitToLast(40).once('value')
    ]);
    const settingsRaw = settingsSnapshot.val() || {};
    return {
      settings: bulkImportScheduleCore.normalizeSettings(settingsRaw, settingsRaw),
      jobs: Object.entries(jobsSnapshot.val() || {}).map(([id, job]) => ({ id, ...job })).sort((a, b) => Number(b.updatedAt || 0) - Number(a.updatedAt || 0)),
      logs: Object.values(logsSnapshot.val() || {}).sort((a, b) => Number(b.at || 0) - Number(a.at || 0)),
      currentRun: settingsRaw.currentRun || null, lastRunAt: settingsRaw.lastRunAt || null, lastRunProcessed: settingsRaw.lastRunProcessed || 0, requestedBy: adminUid
    };
  }
  if (action === 'save') {
    const previous = (await settingsRef.once('value')).val() || {};
    const settings = bulkImportScheduleCore.normalizeSettings(data.settings || {}, previous);
    const inputUrls = Array.isArray(data.urls) ? data.urls : [];
    if (inputUrls.length > 100) throw new HttpsError('invalid-argument', 'الحد الأقصى 100 رابط في كل عملية حفظ.');
    const distinct = new Map();
    for (const rawUrl of inputUrls) {
      const checked = bulkImportScheduleCore.validateProductUrl(rawUrl);
      if (!checked.valid) continue;
      distinct.set(checked.url, checked);
    }
    const jobsRef = db.ref(BULK_IMPORT_JOBS_PATH);
    const existingSnapshot = await jobsRef.once('value');
    const existing = existingSnapshot.val() || {};
    const newItems = [...distinct.values()].filter(item => !existing[bulkImportJobId(item.url)]);
    if (Object.keys(existing).length + newItems.length > BULK_IMPORT_MAX_JOBS) throw new HttpsError('resource-exhausted', 'وصل طابور الروابط إلى الحد الآمن 500 رابط. أوقف الروابط غير المستخدمة أو تواصل مع الإدارة.');
    const now = Date.now();
    const updates = {};
    for (const item of distinct.values()) {
      const id = bulkImportJobId(item.url);
      const old = existing[id] || {};
      updates[`${id}/url`] = item.url;
      updates[`${id}/platform`] = item.platform;
      updates[`${id}/active`] = true;
      updates[`${id}/intervalMinutes`] = settings.intervalMinutes;
      updates[`${id}/nextRunAt`] = old.nextRunAt || now;
      updates[`${id}/createdAt`] = old.createdAt || now;
      updates[`${id}/createdBy`] = old.createdBy || adminUid;
      updates[`${id}/updatedAt`] = now;
      updates[`${id}/updatedBy`] = adminUid;
    }
    await Promise.all([
      settingsRef.update({ ...settings, updatedAt: now, updatedBy: adminUid }),
      Object.keys(updates).length ? jobsRef.update(updates) : Promise.resolve()
    ]);
    return { saved: true, settings: { ...settings, updatedAt: now }, acceptedUrls: distinct.size, ignoredUrls: inputUrls.length - distinct.size };
  }
  if (action === 'pause' || action === 'resume') {
    const previous = (await settingsRef.once('value')).val() || {};
    const settings = bulkImportScheduleCore.normalizeSettings({ ...previous, enabled: action === 'resume' }, previous);
    await settingsRef.update({ ...settings, updatedAt: Date.now(), updatedBy: adminUid });
    return { saved: true, settings: { ...settings, enabled: action === 'resume' } };
  }
  if (action === 'deactivate') {
    const id = String(data.jobId || '');
    if (!/^[a-f0-9]{40}$/.test(id)) throw new HttpsError('invalid-argument', 'معرّف الرابط غير صالح.');
    await db.ref(`${BULK_IMPORT_JOBS_PATH}/${id}`).update({ active: false, updatedAt: Date.now(), updatedBy: adminUid, disabledAt: Date.now() });
    return { saved: true, deactivated: true };
  }
  if (action === 'runNow') {
    const snapshot = await db.ref(BULK_IMPORT_JOBS_PATH).orderByChild('active').equalTo(true).once('value');
    const active = Object.entries(snapshot.val() || {}).filter(([, job]) => job?.active === true).sort((a, b) => Number(a[1].nextRunAt || 0) - Number(b[1].nextRunAt || 0)).slice(0, BULK_IMPORT_ALLOWED_BATCH_SIZE);
    const now = Date.now();
    await Promise.all(active.map(([id]) => db.ref(`${BULK_IMPORT_JOBS_PATH}/${id}`).update({ nextRunAt: now, updatedAt: now })));
    return await processScheduledBulkImports({ force: true, trigger: 'manual', maxBatch: BULK_IMPORT_ALLOWED_BATCH_SIZE });
  }
  throw new HttpsError('invalid-argument', 'عملية جدولة الاستيراد غير معروفة.');
});

exports.scheduledBulkImportLinks = onSchedule({
  schedule: 'every 60 minutes', timeZone: 'Africa/Tripoli', region: 'europe-west1', timeoutSeconds: 540
}, async () => processScheduledBulkImports({ trigger: 'scheduled' }));

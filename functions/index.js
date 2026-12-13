const { onCall, HttpsError } = require('firebase-functions/v2/https');
const { initializeApp } = require('firebase-admin/app');
const { getDatabase } = require('firebase-admin/database');
const {
  validateCustomerProfile,
  getHighestExistingCodeNumber,
  nextCounterValue,
  formatShippingCode,
  isValidShippingCode
} = require('./shipping-code-core');

initializeApp({
  databaseURL: process.env.DATABASE_URL || 'https://air-and-sea-freight-bill-default-rtdb.asia-southeast1.firebasedatabase.app'
});

const db = getDatabase();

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
    if (!finalUser.shippingCode) throw new Error('Profile write was not committed');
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

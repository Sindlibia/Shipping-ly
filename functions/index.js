const { onCall, HttpsError } = require('firebase-functions/v2/https');
const { initializeApp } = require('firebase-admin/app');
const { getDatabase } = require('firebase-admin/database');
const {
  validateCustomerProfile,
  getHighestExistingCodeNumber,
  nextCounterValue,
  formatShippingCode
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

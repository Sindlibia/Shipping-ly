const { onCall, HttpsError } = require('firebase-functions/v1/https');
const admin = require('firebase-admin');

admin.initializeApp();

const db = admin.database();
const CODE_PREFIX = 'MMT_MW';
const INITIAL_LAST_ASSIGNED = 150;
const CODE_PATTERN = /^MMT_MW(\d+)$/i;

function normalizeLibyanPhone(raw) {
  const input = String(raw || '').trim();
  const digits = input.replace(/\D/g, '');
  let local;
  if (digits.startsWith('218')) local = digits.slice(3);
  else if (digits.startsWith('0')) local = digits.slice(1);
  else local = digits;
  return /^9\d{8}$/.test(local) ? `+218${local}` : '';
}

function validateFullName(raw) {
  const name = String(raw || '').trim().replace(/\s+/g, ' ');
  const parts = name.split(' ').filter(Boolean);
  if (parts.length < 3 || parts.some(part => part.length < 2 || part.length > 60)) return '';
  return name.length <= 180 ? name : '';
}

function codeNumber(value) {
  const match = CODE_PATTERN.exec(String(value || '').trim());
  if (!match) return 0;
  const number = Number.parseInt(match[1], 10);
  return Number.isSafeInteger(number) && number >= INITIAL_LAST_ASSIGNED ? number : 0;
}

function formatCode(number) {
  return `${CODE_PREFIX}${String(number).padStart(4, '0')}`;
}

function findHighestExistingCode(usersValue) {
  let highest = INITIAL_LAST_ASSIGNED;
  for (const profile of Object.values(usersValue || {})) {
    const existing = codeNumber(profile?.shippingCode);
    if (existing > highest) highest = existing;
  }
  return highest;
}

async function reserveNextCode(highestExisting) {
  const sequenceRef = db.ref('settings/shippingCodeSequence/lastAssigned');
  let allocatedNumber = 0;
  const result = await sequenceRef.transaction(current => {
    const stored = Number.isSafeInteger(current) ? current : INITIAL_LAST_ASSIGNED;
    const baseline = Math.max(INITIAL_LAST_ASSIGNED, stored, highestExisting);
    allocatedNumber = baseline + 1;
    return allocatedNumber;
  });
  if (!result.committed || !Number.isSafeInteger(allocatedNumber)) {
    throw new Error('Shipping code sequence transaction was not committed');
  }
  return allocatedNumber;
}

exports.ensureCustomerShippingCode = onCall(async (data, context) => {
  if (!context.auth) throw new HttpsError('unauthenticated', 'يجب تسجيل الدخول أولاً.');
  if (context.auth.token?.firebase?.sign_in_provider === 'anonymous') {
    throw new HttpsError('failed-precondition', 'أكمل التسجيل وربط الحساب أولاً.');
  }

  const uid = context.auth.uid;
  const userRef = db.ref(`users/${uid}`);
  const currentSnapshot = await userRef.once('value');
  const current = currentSnapshot.val() || {};
  const fullName = validateFullName(data?.fullName || current.displayName);
  const normalizedPhone = normalizeLibyanPhone(data?.whatsapp || data?.phone || current.phone);
  if (!fullName || !normalizedPhone) {
    throw new HttpsError('invalid-argument', 'أدخل الاسم الثلاثي ورقم واتساب ليبي صحيحاً.');
  }

  const existingCode = String(current.shippingCode || '').trim();
  if (codeNumber(existingCode) > 0) {
    await userRef.update({ displayName: fullName, phone: normalizedPhone, whatsappVerified: false });
    return { shippingCode: existingCode, fullName, normalizedPhone, alreadyAssigned: true };
  }

  const allUsersSnapshot = await db.ref('users').once('value');
  const highestExisting = findHighestExistingCode(allUsersSnapshot.val());
  const allocatedNumber = await reserveNextCode(highestExisting);
  const shippingCode = formatCode(allocatedNumber);

  const transaction = await userRef.transaction(profile => {
    const next = profile || {};
    const concurrentCode = String(next.shippingCode || '').trim();
    if (codeNumber(concurrentCode) > 0) return next;
    return {
      ...next,
      displayName: fullName,
      phone: normalizedPhone,
      whatsappVerified: false,
      shippingCode,
      shippingCodeAssignedAt: admin.database.ServerValue.TIMESTAMP
    };
  });
  if (!transaction.committed) throw new HttpsError('aborted', 'تعذر حفظ كود الشحن؛ أعد المحاولة.');

  const savedCode = String(transaction.snapshot.val()?.shippingCode || shippingCode);
  return {
    shippingCode: savedCode,
    fullName,
    normalizedPhone,
    alreadyAssigned: savedCode !== shippingCode
  };
});

module.exports.__test = { normalizeLibyanPhone, validateFullName, codeNumber, formatCode, findHighestExistingCode };

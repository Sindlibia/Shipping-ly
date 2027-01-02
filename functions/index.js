const { onCall, HttpsError } = require('firebase-functions/v2/https');
const { onSchedule } = require('firebase-functions/v2/scheduler');
const { onValueCreated } = require('firebase-functions/v2/database');
const { checkOrderPrice } = require('./order-pricing-core');
const { initializeApp } = require('firebase-admin/app');
const { getDatabase } = require('firebase-admin/database');
const { getAuth } = require('firebase-admin/auth');
const { createHash } = require('node:crypto');
const { isAdminRecord } = require('./admin-permissions');
const { validateCustomerProfile } = require('./shipping-code-core');
const { STATUSES: SHIPMENT_STATUSES, applyUpdate: applyShipmentUpdate } = require('./shipment-record-core');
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
  const patch = {
    fullName: profile.fullName,
    displayName: profile.fullName,
    whatsapp: profile.whatsapp,
    profileCompletedAt: existing.profileCompletedAt || Date.now()
  };
  if (existing.whatsapp !== profile.whatsapp) patch.whatsappVerified = false;
  // Preserve all legacy shippingCode fields and history; new profiles no longer receive one.
  await userRef.update(patch);
  return { fullName: profile.fullName, whatsapp: profile.whatsapp, alreadyCompleted: !!existing.profileCompletedAt };
});


const isCustomerIdentificationCode = (value) => typeof value === 'string' && /^MM_MW[0-9]{4}$/.test(value);

exports.assignCustomerIdentificationCode = onCall({ region: 'europe-west1' }, async (request) => {
  if (!request.auth || request.auth.token?.firebase?.sign_in_provider === 'anonymous') {
    throw new HttpsError('unauthenticated', 'يجب تسجيل الدخول بحساب عميل قبل تخصيص رقم العميل.');
  }

  const uid = request.auth.uid;
  const uidRef = db.ref(`customerIdByUid/${uid}`);
  const userRef = db.ref(`users/${uid}`);
  const [uidSnapshot, userSnapshot] = await Promise.all([uidRef.once('value'), userRef.once('value')]);
  const existingCode = uidSnapshot.val() || userSnapshot.child('customerId').val();

  const persistMapping = async (code) => {
    const codeRef = db.ref(`customerIdByCode/${code}`);
    const codeReservation = await codeRef.transaction((current) => current === null || current === uid ? uid : undefined);
    if (codeReservation.snapshot.val() !== uid) {
      throw new HttpsError('failed-precondition', 'رقم العميل مرتبط بحساب آخر؛ تواصل مع الإدارة.');
    }
    await db.ref().update({
      [`customerIdByUid/${uid}`]: code,
      [`customerIdByCode/${code}`]: uid,
      [`users/${uid}/customerId`]: code
    });
    return code;
  };

  if (existingCode) {
    if (!isCustomerIdentificationCode(existingCode)) {
      throw new HttpsError('failed-precondition', 'رقم العميل الحالي غير صالح؛ تواصل مع الإدارة.');
    }
    const uidReservation = await uidRef.transaction((current) => current === null ? existingCode : current);
    const stableCode = uidReservation.snapshot.val();
    if (!isCustomerIdentificationCode(stableCode)) {
      throw new HttpsError('failed-precondition', 'تعذر التحقق من رقم العميل الحالي.');
    }
    await persistMapping(stableCode);
    return { customerId: stableCode, alreadyAssigned: true };
  }

  const counterRef = db.ref('customerIdSequence');
  for (let attempt = 0; attempt < 12; attempt += 1) {
    let allocatedNumber = null;
    const counterResult = await counterRef.transaction((current) => {
      const last = current === null ? 152 : Number(current);
      if (!Number.isSafeInteger(last) || last < 152 || last >= 9999) return;
      allocatedNumber = last + 1;
      return allocatedNumber;
    });
    if (!counterResult.committed || !Number.isInteger(allocatedNumber)) {
      throw new HttpsError('resource-exhausted', 'تعذر تخصيص رقم عميل جديد؛ تواصل مع الإدارة.');
    }

    const code = `MM_MW${String(allocatedNumber).padStart(4, '0')}`;
    const codeRef = db.ref(`customerIdByCode/${code}`);
    const codeReservation = await codeRef.transaction((current) => current === null || current === uid ? uid : undefined);
    if (codeReservation.snapshot.val() !== uid) continue;

    const uidReservation = await uidRef.transaction((current) => current === null ? code : current);
    const stableCode = uidReservation.snapshot.val();
    if (!isCustomerIdentificationCode(stableCode)) {
      throw new HttpsError('internal', 'تعذر حفظ رقم العميل.');
    }
    if (stableCode !== code) {
      if (codeReservation.committed && codeReservation.snapshot.val() === uid) {
        await codeRef.transaction((current) => current === uid ? null : current);
      }
      await persistMapping(stableCode);
      return { customerId: stableCode, alreadyAssigned: true };
    }

    await persistMapping(stableCode);
    return { customerId: stableCode, alreadyAssigned: false };
  }

  throw new HttpsError('aborted', 'تعذر حجز رقم عميل فريد، حاول مرة أخرى.');
});

function requireAdmin(request) {
  if (!request.auth || request.auth.token?.firebase?.sign_in_provider === 'anonymous') {
    throw new HttpsError('unauthenticated', 'يجب تسجيل الدخول بحساب إداري.');
  }
  return db.ref(`admins/${request.auth.uid}`).once('value').then((snapshot) => {
    if (!isAdminRecord(snapshot.val())) throw new HttpsError('permission-denied', 'هذه العملية للمشرفين فقط.');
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

exports.adminManageShippingCode = onCall({ region: 'europe-west1' }, async (request) => {
  await requireAdmin(request);
  throw new HttpsError('failed-precondition', 'تم إيقاف إنشاء وتعديل أكواد الشحن الشخصية. السجلات التاريخية محفوظة دون حذف.');
});

exports.adminDeleteCustomerWithoutCode = onCall({ region: 'europe-west1' }, async (request) => {
  await requireAdmin(request);
  throw new HttpsError('failed-precondition', 'تم إيقاف حذف الحسابات من مسار أكواد الشحن. لم يتم حذف أي حساب أو بيانات.');
});

exports.adminManageShipmentRecord = onCall({ region: 'europe-west1' }, async (request) => {
  const adminUid = await requireAdmin(request);
  const data = request.data || {};
  const action = String(data.action || '');

  if (action === 'create') {
    throw new HttpsError('failed-precondition', 'إنشاء سجلات شحن بالكود الشخصي متوقف. أضف رقم التتبع من تفاصيل الطلب ليرتبط بمالكه تلقائياً.');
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
  'بانتظار الشراء',
  'تم شراء المنتج',
  'تم إصدار رقم التتبع',
  'في طريقه إلى مستودع الصين',
  'وصل إلى مستودع الصين',
  'تم شحنه إلى ليبيا',
  'وصل إلى ليبيا',
  'جاهز للاستلام',
  // Accept historical values so existing records can still be edited safely.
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

async function ensureTrackingNumberUnique(trackingNumber, packageId = '') {
  const snapshot = await db.ref('trackingPackages').once('value');
  const duplicate = Object.entries(snapshot.val() || {}).find(([id, record]) => id !== packageId && String(record?.trackingNumber || '').toLowerCase() === trackingNumber.toLowerCase());
  if (duplicate) throw new HttpsError('already-exists', 'رقم التتبع مستخدم في سجل آخر.');
}

exports.adminManageTracking = onCall({ region: 'europe-west1' }, async (request) => {
  const adminUid = await requireAdmin(request);
  const data = request.data || {};
  const action = String(data.action || '');
  if (action === 'add' || action === 'addMultiple') throw new HttpsError('failed-precondition', 'إضافة أرقام تتبع جديدة تتم من تفاصيل الطلب حتى تُحفظ في سجل الطلب نفسه.');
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
  if (!isAdminRecord(adminFlag.val())) throw new Error('sync_admin_not_authorized');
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
    signal: AbortSignal.timeout(30000)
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

async function processScheduledBulkImports() {
  // Disabled by design: product imports now use administrator-provided files only.
  return { acquired: false, skipped: 'file_import_only', processed: 0 };
}

exports.adminManageBulkImportSchedule = onCall({ region: 'europe-west1', timeoutSeconds: 540 }, async request => {
  const adminUid = await requireAdmin(request);
  const data = request.data || {};
  const action = String(data.action || '');
  if (action !== 'get') throw new HttpsError('failed-precondition', 'تم إيقاف استيراد الروابط والجدولة. استخدم استيراد الملفات من لوحة SANAD.');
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

// يعيد حساب سعر كل طلب جديد في السيرفر ويعلّم النتيجة للإدارة.
exports.verifyOrderPrice = onValueCreated({ ref: '/orders/{orderId}', region: 'asia-southeast1' }, async (event) => {
  const [products, pricing, rates] = await Promise.all(['products', 'settings/store1688', 'settings/rates']
    .map(async (node) => (await db.ref(node).once('value')).val()));
  const result = checkOrderPrice(event.data.val(), { products, pricing, rates });
  await event.data.ref.child('priceCheck').set({ ...result, checkedAt: Date.now() });
});

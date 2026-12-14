function firstText(...values) {
  return values.map(value => value == null ? '' : String(value).trim()).find(value => value) || '';
}

function recordUid(record = {}) {
  record = record || {};
  return firstText(record.uid, record.userId, record.customerUid, record.customerId);
}

function recordCode(record = {}) {
  record = record || {};
  return firstText(record.code, record.shippingCode, record.personalShippingCode, record.personalCode);
}

function latestLinkedCodes(codes = {}) {
  const result = new Map();
  for (const [code, record] of Object.entries(codes || {})) {
    if (!record || typeof record !== 'object' || !recordUid(record) || record.active === false || record.status === 'historical-unlinked') continue;
    const uid = recordUid(record);
    const current = result.get(uid);
    const timestamp = Number(record.updatedAt || record.createdAt || 0);
    const currentTimestamp = Number(current?.record.updatedAt || current?.record.createdAt || 0);
    if (!current || timestamp > currentTimestamp) result.set(uid, { code: recordCode(record) || code, record });
  }
  return result;
}

export function buildAdminCustomerLookup(users = {}, codes = {}) {
  const linkedCodes = latestLinkedCodes(codes);
  const lookup = {};
  for (const [uid, user] of Object.entries(users || {})) {
    if (!user || typeof user !== 'object') continue;
    const indexed = linkedCodes.get(uid);
    const codeRecord = indexed?.record || null;
    lookup[uid] = {
      uid,
      fullName: firstText(user.fullName, user.displayName, user.name, user.customerName, user.userName, user.profile?.fullName, codeRecord?.fullName, codeRecord?.displayName, codeRecord?.name, codeRecord?.label) || '—',
      phone: firstText(user.whatsapp, user.phone, user.phoneNumber, user.mobile, user.mobileNumber, user.profile?.phone, codeRecord?.whatsapp, codeRecord?.phone, codeRecord?.phoneNumber) || '—',
      shippingCode: firstText(user.shippingCode, user.personalShippingCode, user.personalCode, indexed?.code, recordCode(codeRecord)) || '—'
    };
  }
  for (const [uid, indexed] of linkedCodes) {
    const codeRecord = indexed.record;
    if (!lookup[uid]) {
      lookup[uid] = {
        uid,
        fullName: firstText(codeRecord.fullName, codeRecord.displayName, codeRecord.name, codeRecord.label) || '—',
        phone: firstText(codeRecord.whatsapp, codeRecord.phone, codeRecord.phoneNumber) || '—',
        shippingCode: indexed.code || recordCode(codeRecord) || '—'
      };
    } else {
      if (lookup[uid].fullName === '—') lookup[uid].fullName = firstText(codeRecord.fullName, codeRecord.displayName, codeRecord.label) || '—';
      if (lookup[uid].phone === '—') lookup[uid].phone = firstText(codeRecord.whatsapp, codeRecord.phone) || '—';
      if (lookup[uid].shippingCode === '—') lookup[uid].shippingCode = indexed.code;
    }
  }
  return lookup;
}

export function buildAdminShippingCodeRows(users = {}, codes = {}) {
  const customerLookup = buildAdminCustomerLookup(users, codes);
  const codeEntries = Object.entries(codes || {}).filter(([, record]) => record && typeof record === 'object');
  const rows = Object.entries(customerLookup).map(([uid, customer]) => {
    const user = users?.[uid] && typeof users[uid] === 'object' ? users[uid] : null;
    const codeRecord = customer.shippingCode !== '—' ? codes?.[customer.shippingCode] : null;
    return {
      uid,
      user,
      fullName: customer.fullName,
      whatsapp: customer.phone,
      code: customer.shippingCode,
      createdAt: user?.createdAt || user?.registeredAt || null,
      codeCreatedAt: user?.shippingCodeAssignedAt || codeRecord?.createdAt || null,
      updatedAt: user?.shippingCodeUpdatedAt || codeRecord?.updatedAt || null,
      status: user?.accountStatus === 'disabled' || user?.disabledAt ? 'معطل بلا كود' : (customer.shippingCode !== '—' ? 'نشط' : 'بدون كود')
    };
  });
  const rowByUid = new Map(rows.map(row => [row.uid, row]));
  const seenCodes = new Set(rows.map(row => row.code).filter(code => code !== '—'));
  for (const [code, record] of codeEntries) {
    const uid = recordUid(record);
    if (uid) {
      let row = rowByUid.get(uid);
      if (!row) {
        row = {
          uid,
          user: null,
          fullName: firstText(record.fullName, record.displayName, record.label) || '—',
          whatsapp: firstText(record.whatsapp, record.phone) || '—',
          code,
          createdAt: record.createdAt || null,
          codeCreatedAt: record.createdAt || null,
          updatedAt: record.updatedAt || null,
          status: record.active === false ? 'غير نشط' : 'نشط'
        };
        rows.push(row);
        rowByUid.set(uid, row);
      } else {
        if (row.code === '—' && record.active !== false && record.status !== 'historical-unlinked') {
          row.code = code;
          row.codeCreatedAt ||= record.createdAt || null;
          row.updatedAt ||= record.updatedAt || null;
          row.status = 'نشط';
        }
        if (row.fullName === '—') row.fullName = firstText(record.fullName, record.displayName, record.name, record.label) || '—';
        if (row.whatsapp === '—') row.whatsapp = firstText(record.whatsapp, record.phone, record.phoneNumber) || '—';
      }
      seenCodes.add(code);
      continue;
    }
    if (!seenCodes.has(code)) {
      rows.push({
        uid: '',
        user: null,
        fullName: firstText(record.label, record.fullName, record.displayName, record.name) || 'كود تاريخي غير مربوط',
        whatsapp: firstText(record.whatsapp, record.phone, record.phoneNumber) || '—',
        code: recordCode(record) || code,
        createdAt: record.createdAt || null,
        codeCreatedAt: record.createdAt || null,
        updatedAt: record.updatedAt || null,
        status: 'تاريخي غير مربوط'
      });
      seenCodes.add(code);
    }
  }
  return rows;
}

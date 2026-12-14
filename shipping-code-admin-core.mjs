export function buildAdminShippingCodeRows(users = {}, codes = {}) {
  const userEntries = Object.entries(users || {}).filter(([, user]) => user && typeof user === 'object');
  const codeEntries = Object.entries(codes || {}).filter(([, record]) => record && typeof record === 'object');
  const currentCodeByUid = new Map();
  for (const [code, record] of codeEntries) {
    if (!record.uid || record.active === false || record.status === 'historical-unlinked') continue;
    const existing = currentCodeByUid.get(record.uid);
    if (!existing || Number(record.updatedAt || record.createdAt || 0) > Number(existing.record.updatedAt || existing.record.createdAt || 0)) {
      currentCodeByUid.set(record.uid, { code, record });
    }
  }

  const rows = userEntries.map(([uid, user]) => {
    const assignedCode = String(user.shippingCode || user.personalShippingCode || '').trim();
    const indexed = assignedCode ? codes[assignedCode] : null;
    const indexedCurrent = currentCodeByUid.get(uid);
    const codeRecord = indexed && indexed.uid === uid ? indexed : indexedCurrent?.record || null;
    const code = assignedCode || indexedCurrent?.code || '—';
    return {
      uid,
      user,
      fullName: user.fullName || user.displayName || user.name || user.profile?.fullName || codeRecord?.fullName || codeRecord?.displayName || codeRecord?.label || '—',
      whatsapp: user.whatsapp || user.phone || codeRecord?.whatsapp || '—',
      code,
      createdAt: user.createdAt || user.registeredAt || null,
      codeCreatedAt: user.shippingCodeAssignedAt || codeRecord?.createdAt || null,
      updatedAt: user.shippingCodeUpdatedAt || codeRecord?.updatedAt || null,
      status: code !== '—' ? 'نشط' : 'بدون كود'
    };
  });

  const rowByUid = new Map(rows.map(row => [row.uid, row]));
  const seenCodes = new Set(rows.map(row => row.code).filter(code => code !== '—'));
  for (const [code, record] of codeEntries) {
    if (record.uid) {
      let row = rowByUid.get(record.uid);
      if (!row) {
        row = {
          uid: record.uid,
          user: null,
          fullName: record.fullName || record.displayName || record.label || '—',
          whatsapp: record.whatsapp || '—',
          code,
          createdAt: record.createdAt || null,
          codeCreatedAt: record.createdAt || null,
          updatedAt: record.updatedAt || null,
          status: record.active === false ? 'غير نشط' : 'نشط'
        };
        rows.push(row);
        rowByUid.set(record.uid, row);
      } else {
        if (row.code === '—' && record.active !== false && record.status !== 'historical-unlinked') {
          row.code = code;
          row.codeCreatedAt ||= record.createdAt || null;
          row.updatedAt ||= record.updatedAt || null;
          row.status = 'نشط';
        }
        if (row.fullName === '—') row.fullName = record.fullName || record.displayName || record.label || '—';
        if (row.whatsapp === '—') row.whatsapp = record.whatsapp || '—';
      }
      seenCodes.add(code);
      continue;
    }
    if (!seenCodes.has(code)) {
      rows.push({
        uid: '',
        user: null,
        fullName: record.label || record.fullName || 'كود تاريخي غير مربوط',
        whatsapp: record.whatsapp || '—',
        code,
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

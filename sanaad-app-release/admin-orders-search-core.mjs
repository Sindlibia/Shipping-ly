const ARABIC_DIGITS = '٠١٢٣٤٥٦٧٨٩';
const PERSIAN_DIGITS = '۰۱۲۳۴۵۶۷۸۹';
const orderSearchCache = new WeakMap();

export function normalizeAdminOrderSearchValue(value) {
  return String(value ?? '')
    .normalize('NFKC')
    .replace(/[٠-٩]/g, digit => String(ARABIC_DIGITS.indexOf(digit)))
    .replace(/[۰-۹]/g, digit => String(PERSIAN_DIGITS.indexOf(digit)))
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .replace(/ك/g, 'ک')
    .replace(/ي/g, 'ی')
    .trim();
}

function compactNormalizedValue(value) {
  return value.replace(/[^\p{L}\p{N}]/gu, '');
}

function phoneSearchVariants(value) {
  const digits = normalizeAdminOrderSearchValue(value).replace(/\D/gu, '');
  if (!digits) return [];
  return digits.startsWith('218') ? [digits, `0${digits.slice(3)}`] : [digits];
}

function getOrderSearchIndex(order) {
  const fields = [order?.orderId, order?.fbKey, order?.uid, order?.customer?.name, order?.customerName];
  const phones = [order?.customer?.phone, order?.phone];
  const cached = order && typeof order === 'object' ? orderSearchCache.get(order) : null;
  if (cached) {
    fields.forEach((value, index) => {
      if (value !== cached.fields[index]) {
        cached.fields[index] = value;
        cached.normalizedFields[index] = null;
        cached.compactFields[index] = null;
      }
    });
    phones.forEach((value, index) => {
      if (value !== cached.phones[index]) {
        cached.phones[index] = value;
        cached.phoneVariants[index] = null;
      }
    });
    return cached;
  }

  const index = {
    fields,
    phones,
    normalizedFields: Array(fields.length).fill(null),
    compactFields: Array(fields.length).fill(null),
    phoneVariants: Array(phones.length).fill(null)
  };
  if (order && typeof order === 'object') orderSearchCache.set(order, index);
  return index;
}

function fieldMatches(index, fieldIndex, term, compactTerm) {
  let normalized = index.normalizedFields[fieldIndex];
  if (normalized === null) {
    normalized = normalizeAdminOrderSearchValue(index.fields[fieldIndex]);
    index.normalizedFields[fieldIndex] = normalized;
  }
  if (normalized.includes(term)) return true;
  if (!compactTerm || compactTerm === term) return false;

  let compact = index.compactFields[fieldIndex];
  if (compact === null) {
    compact = compactNormalizedValue(normalized);
    index.compactFields[fieldIndex] = compact;
  }
  return compact.includes(compactTerm);
}

function getPhoneVariants(index, phoneIndex) {
  if (index.phoneVariants[phoneIndex] === null) {
    index.phoneVariants[phoneIndex] = phoneSearchVariants(index.phones[phoneIndex]);
  }
  return index.phoneVariants[phoneIndex];
}

export function filterAdminOrdersByQuery(orders, query = '') {
  const rows = Array.isArray(orders) ? orders : [];
  const term = normalizeAdminOrderSearchValue(query);
  if (!term) return rows;

  const compactTerm = compactNormalizedValue(term);
  const queryPhoneVariants = phoneSearchVariants(term);
  const isArabicText = /\p{Script=Arabic}/u.test(term);
  const fieldOrder = isArabicText ? [3, 4, 0, 1, 2] : [0, 1, 2, 3, 4];

  return rows.filter(order => {
    const index = getOrderSearchIndex(order);
    if (fieldOrder.some(fieldIndex => fieldMatches(index, fieldIndex, term, compactTerm))) return true;
    return queryPhoneVariants.some(queryVariant => [0, 1].some(phoneIndex =>
      getPhoneVariants(index, phoneIndex).some(phoneVariant => phoneVariant.includes(queryVariant))
    ));
  });
}

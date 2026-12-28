const ARABIC_DIGITS = '٠١٢٣٤٥٦٧٨٩';
const PERSIAN_DIGITS = '۰۱۲۳۴۵۶۷۸۹';

export function normalizeAdminOrderSearchValue(value) {
  return String(value ?? '')
    .normalize('NFKC')
    .replace(/[٠-٩]/g, digit => String(ARABIC_DIGITS.indexOf(digit)))
    .replace(/[۰-۹]/g, digit => String(PERSIAN_DIGITS.indexOf(digit)))
    .replace(/\p{M}/gu, '')
    .toLocaleLowerCase('ar')
    .trim();
}

function compactSearchValue(value) {
  return normalizeAdminOrderSearchValue(value).replace(/[^\p{L}\p{N}]/gu, '');
}

function phoneSearchVariants(value) {
  const digits = normalizeAdminOrderSearchValue(value).replace(/\D/gu, '');
  if (!digits) return [];
  return digits.startsWith('218') ? [digits, `0${digits.slice(3)}`] : [digits];
}

export function filterAdminOrdersByQuery(orders, query = '') {
  const rows = Array.isArray(orders) ? orders : [];
  const term = normalizeAdminOrderSearchValue(query);
  if (!term) return rows;

  const compactTerm = compactSearchValue(term);
  return rows.filter(order => {
    const fields = [
      order?.orderId,
      order?.fbKey,
      order?.uid,
      order?.customer?.name,
      order?.customerName
    ];
    const phones = [order?.customer?.phone, order?.phone];
    const matchesText = fields.some(value => {
      const normalized = normalizeAdminOrderSearchValue(value);
      return normalized.includes(term) || (compactTerm && compactSearchValue(normalized).includes(compactTerm));
    });
    if (matchesText) return true;
    const queryPhoneVariants = phoneSearchVariants(term);
    return queryPhoneVariants.some(queryVariant => phones.some(phone => phoneSearchVariants(phone).some(phoneVariant => phoneVariant.includes(queryVariant))));
  });
}

const SHIPPING_CODE_PREFIX = 'MMT_MW';
const INITIAL_LAST_ASSIGNED = 150;
const NEXT_NUMBER_FLOOR = INITIAL_LAST_ASSIGNED + 1;

function normalizeLibyanPhone(raw) {
  const value = String(raw || '').trim();
  const digits = value.replace(/\D/g, '');
  let normalized = '';
  if (value.startsWith('+')) normalized = `+${digits}`;
  else if (digits.startsWith('00')) normalized = `+${digits.slice(2)}`;
  else if (digits.startsWith('218')) normalized = `+${digits}`;
  else if (digits.startsWith('0')) normalized = `+218${digits.slice(1)}`;
  else if (digits.length === 9) normalized = `+218${digits}`;
  return /^\+2189\d{8}$/.test(normalized) ? normalized : '';
}

function hasThreeNameParts(fullName) {
  return String(fullName || '').trim().split(/\s+/u).filter(Boolean).length >= 3;
}

function validateCustomerProfile({ fullName, whatsapp }) {
  const name = String(fullName || '').trim().replace(/\s+/gu, ' ');
  const phone = normalizeLibyanPhone(whatsapp);
  return {
    valid: hasThreeNameParts(name) && !!phone,
    fullName: name,
    whatsapp: phone,
    errors: {
      fullName: hasThreeNameParts(name) ? '' : 'يجب إدخال الاسم الثلاثي على الأقل.',
      whatsapp: phone ? '' : 'أدخل رقم واتساب ليبي صحيحاً مثل 0927114536 أو +218927114536.'
    }
  };
}

function isValidShippingCode(value) {
  return new RegExp(`^${SHIPPING_CODE_PREFIX}\\d{4}$`).test(String(value || ''));
}

function getHighestExistingCodeNumber(users) {
  let highest = INITIAL_LAST_ASSIGNED;
  for (const user of Object.values(users || {})) {
    const match = String(user?.shippingCode || '').match(new RegExp(`^${SHIPPING_CODE_PREFIX}(\\d{4})$`));
    if (match) highest = Math.max(highest, Number(match[1]));
  }
  return highest;
}

function nextCounterValue(currentValue, highestExistingNumber) {
  const current = Number.isInteger(currentValue) ? currentValue : NEXT_NUMBER_FLOOR;
  return Math.max(current, highestExistingNumber + 1, NEXT_NUMBER_FLOOR);
}

function formatShippingCode(number) {
  if (!Number.isInteger(number) || number < NEXT_NUMBER_FLOOR || number > 9999) throw new Error('Invalid shipping code number');
  return `${SHIPPING_CODE_PREFIX}${String(number).padStart(4, '0')}`;
}

module.exports = {
  INITIAL_LAST_ASSIGNED,
  NEXT_NUMBER_FLOOR,
  SHIPPING_CODE_PREFIX,
  normalizeLibyanPhone,
  hasThreeNameParts,
  validateCustomerProfile,
  isValidShippingCode,
  getHighestExistingCodeNumber,
  nextCounterValue,
  formatShippingCode
};

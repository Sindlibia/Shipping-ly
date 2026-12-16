const RESULT_DEFINITIONS = Object.freeze({
  usdDelivery: Object.freeze({ rateKey: 'usdDeliveryPerCny', currency: 'USD', units: 'USD', rateUnits: 'USD/CNY', label: 'Libya delivery dollars' }),
  lydCash: Object.freeze({ rateKey: 'lydCashPerCny', currency: 'LYD', units: 'LYD', rateUnits: 'LYD/CNY', label: 'cash LYD' }),
  lydBank: Object.freeze({ rateKey: 'lydBankPerCny', currency: 'LYD', units: 'LYD', rateUnits: 'LYD/CNY', label: 'bank-transfer LYD' })
});

const DEFAULT_DECIMAL_PLACES = 2;
const MAX_DECIMAL_PLACES = 100;
const MAX_ABS_EXPONENT = 1000;

function parseDecimal(value) {
  if (typeof value !== 'string' && typeof value !== 'number' && typeof value !== 'bigint') return null;
  if (typeof value === 'number' && !Number.isFinite(value)) return null;

  const source = String(value).trim();
  const match = /^([+-]?)(?:(\d+)(?:\.(\d*))?|\.(\d+))(?:[eE]([+-]?\d+))?$/.exec(source);
  if (!match) return null;

  const sign = match[1] === '-' ? -1n : 1n;
  const whole = match[2] ?? '0';
  const fraction = match[3] ?? match[4] ?? '';
  const exponent = match[5] === undefined ? 0 : Number(match[5]);
  if (!Number.isSafeInteger(exponent) || Math.abs(exponent) > MAX_ABS_EXPONENT) return null;

  let digits = `${whole}${fraction}`.replace(/^0+(?=\d)/, '');
  let coefficient = BigInt(digits || '0') * sign;
  let scale = fraction.length - exponent;

  if (scale < 0) {
    coefficient *= 10n ** BigInt(-scale);
    scale = 0;
  }
  return { coefficient, scale };
}

function decimalToString(decimal) {
  let { coefficient, scale } = decimal;
  const negative = coefficient < 0n;
  if (negative) coefficient = -coefficient;

  let digits = coefficient.toString();
  if (scale === 0) return `${negative ? '-' : ''}${digits}`;
  if (digits.length <= scale) digits = `${'0'.repeat(scale - digits.length + 1)}${digits}`;
  const splitAt = digits.length - scale;
  const whole = digits.slice(0, splitAt);
  const fraction = digits.slice(splitAt).replace(/0+$/, '');
  return `${negative ? '-' : ''}${whole}${fraction ? `.${fraction}` : ''}`;
}

function formatFixed(coefficient, decimalPlaces) {
  const negative = coefficient < 0n;
  if (negative) coefficient = -coefficient;

  let digits = coefficient.toString();
  if (decimalPlaces === 0) return `${negative ? '-' : ''}${digits}`;
  if (digits.length <= decimalPlaces) digits = `${'0'.repeat(decimalPlaces - digits.length + 1)}${digits}`;
  const splitAt = digits.length - decimalPlaces;
  return `${negative ? '-' : ''}${digits.slice(0, splitAt)}.${digits.slice(splitAt)}`;
}

function multiplyAndRound(amount, rate, decimalPlaces) {
  const product = amount.coefficient * rate.coefficient;
  const productScale = amount.scale + rate.scale;
  const shift = decimalPlaces - productScale;

  if (shift >= 0) return product * (10n ** BigInt(shift));

  const divisor = 10n ** BigInt(-shift);
  let rounded = product / divisor;
  const remainder = product % divisor;
  if (remainder * 2n >= divisor) rounded += 1n;
  return rounded;
}

function invalidResult(errors) {
  return { valid: false, errors, results: {} };
}

export function resolveRemittanceEnabledResults(rates = {}, enabledResults = {}) {
  return Object.fromEntries(Object.entries(RESULT_DEFINITIONS).map(([key, definition]) => {
    const configured = enabledResults?.[key];
    if (configured === true || configured === false) return [key, configured];
    if (configured !== undefined) return [key, false];
    const rate = parseDecimal(rates?.[definition.rateKey]);
    return [key, !!rate && rate.coefficient > 0n];
  }));
}

/**
 * Calculate the independently configured delivery-USD, cash-LYD, and bank-LYD
 * quotes from a positive CNY amount. All monetary arithmetic and rounding use
 * decimal strings and BigInt; no exchange rates are supplied by this module.
 */
export function calculateRemittance({
  amountCNY,
  rates,
  enabledResults,
  minAmountCNY,
  maxAmountCNY,
  decimalPlaces = DEFAULT_DECIMAL_PLACES
} = {}) {
  const errors = [];
  const amount = parseDecimal(amountCNY);
  if (!amount || amount.coefficient <= 0n) {
    errors.push('amountCNY must be a positive decimal amount in CNY.');
  }

  if (!Number.isInteger(decimalPlaces) || decimalPlaces < 0 || decimalPlaces > MAX_DECIMAL_PLACES) {
    errors.push(`decimalPlaces must be an integer from 0 to ${MAX_DECIMAL_PLACES}.`);
  }

  let minAmount;
  if (minAmountCNY !== undefined && minAmountCNY !== null && minAmountCNY !== '') {
    minAmount = parseDecimal(minAmountCNY);
    if (!minAmount || minAmount.coefficient < 0n) errors.push('minAmountCNY must be a non-negative decimal amount.');
  }
  let maxAmount;
  if (maxAmountCNY !== undefined && maxAmountCNY !== null && maxAmountCNY !== '') {
    maxAmount = parseDecimal(maxAmountCNY);
    if (!maxAmount || maxAmount.coefficient < 0n) errors.push('maxAmountCNY must be a non-negative decimal amount.');
  }
  if (minAmount && maxAmount) {
    const minScaled = minAmount.coefficient * (10n ** BigInt(Math.max(minAmount.scale, maxAmount.scale) - minAmount.scale));
    const maxScaled = maxAmount.coefficient * (10n ** BigInt(Math.max(minAmount.scale, maxAmount.scale) - maxAmount.scale));
    if (minScaled > maxScaled) errors.push('minAmountCNY must not exceed maxAmountCNY.');
  }

  if (amount) {
    if (minAmount && amount.coefficient * (10n ** BigInt(Math.max(amount.scale, minAmount.scale) - amount.scale)) < minAmount.coefficient * (10n ** BigInt(Math.max(amount.scale, minAmount.scale) - minAmount.scale))) {
      errors.push('amountCNY is below minAmountCNY.');
    }
    if (maxAmount && amount.coefficient * (10n ** BigInt(Math.max(amount.scale, maxAmount.scale) - amount.scale)) > maxAmount.coefficient * (10n ** BigInt(Math.max(amount.scale, maxAmount.scale) - maxAmount.scale))) {
      errors.push('amountCNY is above maxAmountCNY.');
    }
  }

  if (enabledResults !== undefined && (enabledResults === null || typeof enabledResults !== 'object' || Array.isArray(enabledResults))) {
    errors.push('enabledResults must be an object of boolean flags.');
  }

  const enabled = {};
  for (const key of Object.keys(RESULT_DEFINITIONS)) {
    const flag = enabledResults?.[key];
    if (flag !== undefined && typeof flag !== 'boolean') errors.push(`enabledResults.${key} must be a boolean.`);
    enabled[key] = flag !== false;
  }

  if (rates !== undefined && (rates === null || typeof rates !== 'object' || Array.isArray(rates))) {
    errors.push('rates must be an object containing direct per-CNY multipliers.');
  }

  const parsedRates = {};
  for (const [key, definition] of Object.entries(RESULT_DEFINITIONS)) {
    if (!enabled[key]) continue;
    const rate = parseDecimal(rates?.[definition.rateKey]);
    if (!rate || rate.coefficient <= 0n) {
      errors.push(`A positive ${definition.rateKey} rate is required for the enabled ${key} result.`);
    } else {
      parsedRates[key] = rate;
    }
  }

  if (errors.length) return invalidResult(errors);

  const results = {};
  for (const [key, definition] of Object.entries(RESULT_DEFINITIONS)) {
    if (!enabled[key]) continue;
    const roundedCoefficient = multiplyAndRound(amount, parsedRates[key], decimalPlaces);
    const value = formatFixed(roundedCoefficient, decimalPlaces);
    const rate = decimalToString(parsedRates[key]);
    results[key] = {
      value,
      formatted: `${value} ${definition.currency}`,
      units: definition.units,
      currency: definition.currency,
      rate,
      rateUnits: definition.rateUnits,
      formula: `${decimalToString(amount)} CNY × ${rate} ${definition.rateUnits} = ${value} ${definition.currency}`,
      label: definition.label
    };
  }

  return { valid: true, errors: [], results };
}

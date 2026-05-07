function truncateToCents(value) {
  if (!Number.isFinite(value)) return NaN;
  const MONEY_EPSILON = 1e-8;
  const sign = value < 0 ? -1 : 1;
  const abs = Math.abs(value);
  const cents = Math.trunc((abs + MONEY_EPSILON) * 100);
  return sign * (cents / 100);
}

export function getEditableAmountValue(amount) {
  if (amount == null || amount === '') return '';

  const numericAmount = Number(amount);
  if (!Number.isFinite(numericAmount)) return '';

  return String(Math.abs(numericAmount));
}

export function getExpenseDirection(initial) {
  if (initial?.type === 'cashIn') return 'charge';
  return Number(initial?.amount || 0) < 0 ? 'refund' : 'charge';
}

export function parseEnteredAmount(value) {
  const numericAmount = parseFloat(value);
  if (!Number.isFinite(numericAmount)) return NaN;

  return truncateToCents(Math.abs(numericAmount));
}

export function toStoredExpenseAmount(rawAmount, txType, expenseDirection = 'charge') {
  if (!Number.isFinite(rawAmount)) return NaN;
  if (txType === 'cashIn') return -rawAmount;
  return expenseDirection === 'refund' ? -rawAmount : rawAmount;
}

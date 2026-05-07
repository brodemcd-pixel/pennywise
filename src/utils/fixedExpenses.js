function round2(value) {
  const numeric = Number(value || 0);
  if (!Number.isFinite(numeric)) return 0;
  const MONEY_EPSILON = 1e-8;
  const sign = numeric < 0 ? -1 : 1;
  const abs = Math.abs(numeric);
  const cents = Math.trunc((abs + MONEY_EPSILON) * 100);
  return sign * (cents / 100);
}

export function isLegacyMirroredFixedCardExpense(expense) {
  return expense?.fixedExpenseCardCharge === true;
}

export function isFixedPaymentExpense(expense) {
  if (!expense) return false;
  if (isLegacyMirroredFixedCardExpense(expense)) return false;
  return expense.type === 'fixedExpensePayment' || expense.isFixed === true;
}

export function isCardPaidFixedPayment(expense) {
  return isFixedPaymentExpense(expense) && expense.paidByCard === true;
}

export function isFixedCardTransaction(expense) {
  return isCardPaidFixedPayment(expense);
}

export function shouldShowInTransactionTable(expense) {
  if (!expense) return false;
  if (isLegacyMirroredFixedCardExpense(expense)) return false;
  if (!isFixedPaymentExpense(expense)) return true;
  return isCardPaidFixedPayment(expense);
}

export function getFixedFundingById(paychecks = []) {
  const fundedById = {};

  for (const paycheck of paychecks || []) {
    for (const [expenseId, item] of Object.entries(paycheck?.allocationResult?.fixedCoverage || {})) {
      fundedById[expenseId] = round2((fundedById[expenseId] || 0) + (item?.funded || 0));
    }
  }

  return fundedById;
}

export function getFixedPaymentsById(expenses = []) {
  const paidById = {};

  for (const expense of expenses || []) {
    if (!isFixedPaymentExpense(expense)) continue;
    if (!expense.fixedExpenseId) continue;
    paidById[expense.fixedExpenseId] = round2((paidById[expense.fixedExpenseId] || 0) + (expense.amount || 0));
  }

  return paidById;
}

export function getFixedPaymentLookup(expenses = []) {
  const lookup = {};

  for (const expense of expenses || []) {
    if (!isFixedPaymentExpense(expense)) continue;
    if (!expense.fixedExpenseId) continue;
    lookup[expense.fixedExpenseId] = expense;
  }

  return lookup;
}

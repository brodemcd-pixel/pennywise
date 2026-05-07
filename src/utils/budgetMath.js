// ============================================================
// Budget Math Utilities
// Rollover calculations, account balance computation, and
// annual summary logic. All amounts in dollars (floats).
// ============================================================

import {
  parseMonthKey,
  toMonthKey,
  DEFAULT_FIXED_EXPENSES,
  CATEGORY_ORDER,
} from './constants.js';
import {
  getFixedFundingById,
  getFixedPaymentsById,
  isLegacyMirroredFixedCardExpense,
} from './fixedExpenses.js';
import {
  getTrackedExternalFlowByActualAccountName,
  isTrackedExternalTransferExpense,
} from './trackedExternalAccounts.js';

// ---------------------------------------------------------------------------
// Week / Month Helpers
// ---------------------------------------------------------------------------

/**
 * Count how many Mondays fall within a given year/month.
 * Used to calculate monthly personal allocation budgets.
 * @param {number} year
 * @param {number} month — 1-based (1 = January)
 * @returns {number}
 */
export function countMondaysInMonth(year, month) {
  const daysInMonth = new Date(year, month, 0).getDate();
  let count = 0;
  for (let day = 1; day <= daysInMonth; day++) {
    const dow = new Date(year, month - 1, day).getDay();
    if (dow === 1) count++; // 1 = Monday
  }
  return count;
}

/**
 * Calculate the monthly budget for a personal category, based on
 * weekly rate × number of Mondays in that month.
 * @param {string} monthKey — "YYYY-MM"
 * @param {number} weeklyRate — dollars per week
 * @returns {number}
 */
export function personalMonthlyBudget(monthKey, weeklyRate) {
  const { year, month } = parseMonthKey(monthKey);
  return countMondaysInMonth(year, month) * weeklyRate;
}

// ---------------------------------------------------------------------------
// Commitment Totals (Step 1 — dynamic constants)
// ---------------------------------------------------------------------------

/**
 * Compute fixed total, variable total, and commitment target from live settings.
 * Replaces the formerly hard-coded FIXED_EXPENSES_BUDGET and MONTHLY_COMMITMENT_TARGET.
 *
 * @param {Array}  fixedExpenses   — fixed expense config from settings
 * @param {Object} variableBudgets — { [categoryName]: monthlyAmount }
 * @returns {{ fixedTotal: number, variableTotal: number, commitmentTarget: number }}
 */
export function computeCommitmentTotals(fixedExpenses = [], variableBudgets = {}) {
  const fixedTotal = fixedExpenses.reduce((sum, fe) => {
    if (fe.variable) return sum; // variable utilities excluded from static total
    return sum + (fe.amount || 0);
  }, 0);
  const variableTotal = Object.values(variableBudgets).reduce((a, b) => a + b, 0);
  const BUFFER = 120.47; // original $120.47 buffer preserved
  const commitmentTarget = round2(fixedTotal + variableTotal + BUFFER);
  return { fixedTotal: round2(fixedTotal), variableTotal: round2(variableTotal), commitmentTarget };
}

// ---------------------------------------------------------------------------
// Category Rollover
// ---------------------------------------------------------------------------

/**
 * Calculate cumulative rollover for each category from the start of the year
 * up to (but not including) the given month.
 *
 * Rollover = sum over all prior months of (funded allocation - spent).
 * Can be negative if a category was overspent.
 *
 * For months at or before budgetStartMonthKey, rollover returns 0 (Step 4).
 *
 * @param {string} currentMonthKey — "YYYY-MM", e.g. "2026-04"
 * @param {Object} categoryBudgets — { [categoryName]: monthlyBudgetAmount }
 * @param {Object} personalAllocations — { [name]: weeklyRate }
 * @param {Array} allExpenses — all expense documents from Firestore for this year
 * @param {Array} fixedExpenses — fixed expense config array (from settings)
 * @param {string|null} budgetStartMonthKey — month when household was created; rollover is 0 at/before this
 * @param {Object} monthlyBudgetOverrides — { [monthKey]: { [category]: amount } } — per-month overrides (Step 7)
 * @returns {Object} { [categoryName]: rolloverAmount } — dollars, can be negative
 */
export function calculateRollover(
  currentMonthKey,
  categoryBudgets,
  allExpenses,
  fixedExpenses = DEFAULT_FIXED_EXPENSES,
  budgetStartMonthKey = null,
  monthlyBudgetOverrides = {}
) {
  const { year: currentYear, month: currentMonth } = parseMonthKey(currentMonthKey);
  const rollover = {};

  // Initialize all categories to 0
  for (const cat of Object.keys(categoryBudgets)) {
    rollover[cat] = 0;
  }

  // Walk through all months from January up to (not including) currentMonth
  for (let m = 1; m < currentMonth; m++) {
    const monthKey = toMonthKey(currentYear, m);

    // The setup month starts with zero rollover, but its ending balances should
    // still carry into the following month.
    if (budgetStartMonthKey && monthKey < budgetStartMonthKey) {
      continue;
    }

    // Only real funded allocations should create rollover. Category targets
    // live in settings, but they do not become virtual dollars until funded.
    const monthBudgets = getMonthlyDisplayBudgets(
      monthKey, categoryBudgets, monthlyBudgetOverrides
    );

    // Sum up spending per category for this month
    const spent = spentByCategory(allExpenses, monthKey, fixedExpenses);

    for (const cat of Object.keys(categoryBudgets)) {
      const budget = monthBudgets[cat] || 0;
      const spentAmount = spent[cat] || 0;
      rollover[cat] = round2(rollover[cat] + budget - spentAmount);
    }
  }

  return rollover;
}

/**
 * Return the funded category balances for a given month.
 * Categories default to 0 until they are explicitly funded for that month
 * via paycheck allocation, manual entry, transfer, or cash-in.
 * @param {string} monthKey
 * @param {Object} categoryBudgets
 * @param {Object} personalAllocations — { [name]: weeklyRate }
 * @param {Object} monthlyBudgetOverrides — { [monthKey]: { [category]: amount } } (Step 7)
 * @returns {Object}
 */
export function getMonthlyDisplayBudgets(monthKey, categoryBudgets, monthlyBudgetOverrides = {}) {
  const budgets = {};
  for (const cat of CATEGORY_ORDER) {
    budgets[cat] = 0;
  }
  for (const cat of Object.keys(categoryBudgets || {})) {
    if (!(cat in budgets)) budgets[cat] = 0;
  }

  const overrides = monthlyBudgetOverrides?.[monthKey] || {};
  for (const [cat, amount] of Object.entries(overrides)) {
    budgets[cat] = round2(amount || 0);
  }
  return budgets;
}

export function normalizeCategoryBudgets(categoryBudgets = {}) {
  const normalized = {};

  for (const category of CATEGORY_ORDER) {
    normalized[category] = round2(categoryBudgets?.[category] || 0);
  }

  for (const [category, amount] of Object.entries(categoryBudgets || {})) {
    normalized[category] = round2(amount || 0);
  }

  return normalized;
}

export function calculateCategoryEndBalances({
  monthKey,
  categoryBudgets = {},
  allExpenses = [],
  fixedExpenses = DEFAULT_FIXED_EXPENSES,
  budgetStartMonthKey = null,
  monthlyBudgetOverrides = {},
}) {
  const rollover = calculateRollover(
    monthKey,
    categoryBudgets,
    allExpenses,
    fixedExpenses,
    budgetStartMonthKey,
    monthlyBudgetOverrides
  );
  const monthBudgets = getMonthlyDisplayBudgets(monthKey, categoryBudgets, monthlyBudgetOverrides);
  const spent = spentByCategory(allExpenses, monthKey);
  const balances = {};
  const categories = new Set([
    ...CATEGORY_ORDER,
    ...Object.keys(categoryBudgets || {}),
    ...Object.keys(monthlyBudgetOverrides?.[monthKey] || {}),
  ]);

  for (const category of categories) {
    balances[category] = round2((rollover[category] || 0) + (monthBudgets[category] || 0) - (spent[category] || 0));
  }

  return balances;
}

export function calculateVirtualSystemTotal({
  monthKey,
  openingBalances = {},
  allPaychecks = [],
  allExpenses = [],
}) {
  let total = round2((openingBalances['Checking'] || 0) + (openingBalances['Savings'] || 0));

  for (const paycheck of allPaychecks || []) {
    if (!paycheck?.monthKey || paycheck.monthKey > monthKey) continue;
    const routedAmount = round2((paycheck.checkingAmount || 0) + (paycheck.savingsAmount || 0));
    total = round2(total + (routedAmount !== 0 ? routedAmount : (paycheck.amount || 0)));
  }

  for (const expense of allExpenses || []) {
    if (!expense?.monthKey || expense.monthKey > monthKey) continue;
    if (expense.type === 'investingTransfer') continue;
    if (expense.type === 'creditCardPayoff') continue;
    if (isLegacyMirroredFixedCardExpense(expense)) continue;
    total = round2(total - (expense.amount || 0));
  }

  return round2(total);
}

export function calculateOutstandingCreditCardBalance(cardName, monthKey, allExpenses = []) {
  if (!cardName || !monthKey) return 0;

  const charges = round2(
    (allExpenses || []).reduce((sum, expense) => {
      if (!expense?.monthKey || expense.monthKey > monthKey) return sum;
      if (expense.account !== cardName) return sum;
      if (isLegacyMirroredFixedCardExpense(expense)) return sum;
      return sum + (expense.amount || 0);
    }, 0)
  );

  const payoffs = round2(
    (allExpenses || []).reduce((sum, expense) => {
      if (!expense?.monthKey || expense.monthKey > monthKey) return sum;
      if (expense.type !== 'creditCardPayoff') return sum;
      if (expense.creditCardName !== cardName) return sum;
      return sum + (expense.amount || 0);
    }, 0)
  );

  return round2(Math.max(0, charges - payoffs));
}

export function calculateOutstandingCreditCardTotal(creditCards = [], monthKey, allExpenses = []) {
  if (!monthKey) return 0;
  return round2(
    (creditCards || []).reduce(
      (sum, cardName) => sum + calculateOutstandingCreditCardBalance(cardName, monthKey, allExpenses),
      0
    )
  );
}

export function calculateFixedReserveBreakdown(fixedExpenses = [], paychecksThisMonth = [], fixedPayments = []) {
  const fundedById = getFixedFundingById(paychecksThisMonth);
  const paidById = getFixedPaymentsById(fixedPayments);

  return (fixedExpenses || [])
    .filter((expense) => !expense.category)
    .reduce((totals, expense) => {
      const funded = round2(fundedById[expense.id] || 0);
      const paid = round2(paidById[expense.id] || 0);
      const reserveForExpense = Math.max(0, round2(funded - paid));
      const shortfallForExpense = Math.max(0, round2(paid - funded));
      return {
        reserved: round2(totals.reserved + reserveForExpense),
        shortfall: round2(totals.shortfall + shortfallForExpense),
      };
    }, { reserved: 0, shortfall: 0 });
}

export function calculateFixedReserve(fixedExpenses = [], paychecksThisMonth = [], fixedPayments = []) {
  return calculateFixedReserveBreakdown(fixedExpenses, paychecksThisMonth, fixedPayments).reserved;
}

export function calculateVirtualBudgetLeft({
  virtualSystemTotal = 0,
  categoryBalances = {},
  savingsBuckets = [],
  investingBalance = 0,
  fixedReserve = 0,
}) {
  const categoryTotal = round2(Object.values(categoryBalances || {}).reduce((sum, amount) => sum + (amount || 0), 0));
  const savingsTotal = round2(
    (savingsBuckets || []).reduce((sum, bucket) => sum + (bucket.virtualBalance ?? bucket.balance ?? 0), 0)
  );

  return round2(virtualSystemTotal - categoryTotal - savingsTotal - (investingBalance || 0) - (fixedReserve || 0));
}

export function deriveBudgetOverrideForDesiredRemaining({
  desiredRemaining = 0,
  rollover = 0,
  spent = 0,
}) {
  return round2((desiredRemaining || 0) + (spent || 0) - (rollover || 0));
}

export function calculateCategoryFundingFromAllocationResult(allocationResult = {}, fixedExpenses = []) {
  const totals = {};
  const fixedExpenseCategoryById = Object.fromEntries(
    (fixedExpenses || []).map((expense) => [expense.id, expense.category || null])
  );

  for (const [category, item] of Object.entries(allocationResult?.variableCoverage || {})) {
    totals[category] = round2((totals[category] || 0) + (item?.funded || 0));
  }

  for (const [expenseId, item] of Object.entries(allocationResult?.fixedCoverage || {})) {
    const category = item?.category || fixedExpenseCategoryById[expenseId];
    if (!category) continue;
    totals[category] = round2((totals[category] || 0) + (item?.funded || 0));
  }

  const legacyHousingFunding = allocationResult?.savingsContributions?.housing?.amount || 0;
  if (legacyHousingFunding) {
    totals['Housing Savings'] = round2((totals['Housing Savings'] || 0) + legacyHousingFunding);
  }

  return totals;
}

export function calculateReconciliationDebug({
  budgetableAccounts = [],
  categoryBalances = {},
  savingsBuckets = [],
  fixedReserve = 0,
  investingBalance = 0,
  budgetLeft = 0,
  creditCardBalances = [],
}) {
  const totalBudgetableCash = round2(
    (budgetableAccounts || [])
      .filter((account) => account.includedInBudgetableCash)
      .reduce((sum, account) => sum + (account.balance || 0), 0)
  );
  const totalCategoryAvailable = round2(
    Object.values(categoryBalances || {}).reduce((sum, amount) => sum + (amount || 0), 0)
  );
  const totalSavingsAvailable = round2(
    (savingsBuckets || []).reduce((sum, bucket) => sum + (bucket.virtualBalance ?? bucket.balance ?? 0), 0)
  );
  const totalUnallocatedMoney = round2(budgetLeft || 0);
  const totalFixedReserved = round2(fixedReserve || 0);
  const totalInvesting = round2(investingBalance || 0);
  const totalBudgetAvailable = round2(
    totalCategoryAvailable + totalSavingsAvailable + totalFixedReserved + totalInvesting + totalUnallocatedMoney
  );
  const totalCreditCardBalance = round2(
    (creditCardBalances || []).reduce((sum, card) => sum + (card.balance || 0), 0)
  );
  const discrepancy = round2(totalBudgetableCash - totalBudgetAvailable);
  const discrepancyDirection = discrepancy > 0
    ? 'Accounts greater than budget'
    : discrepancy < 0
      ? 'Budget greater than accounts'
      : 'Balanced';
  const adjustedDiscrepancy = round2((totalBudgetableCash - totalCreditCardBalance) - totalBudgetAvailable);

  return {
    totalBudgetableCash,
    totalCategoryAvailable,
    totalSavingsAvailable,
    totalUnallocatedMoney,
    totalFixedReserved,
    totalInvesting,
    totalBudgetAvailable,
    totalCreditCardBalance,
    discrepancy,
    discrepancyDirection,
    adjustedDiscrepancy,
  };
}

export function calculateBudgetLeft({
  monthKey,
  openingBalances = {},
  auditBalances = {},
  savingsBuckets = [],
  monthlyBudgetOverrides = {},
  allPaychecks,
  allExpenses,
}) {
  const hasRunningData = Array.isArray(allPaychecks) && Array.isArray(allExpenses);
  const auditForMonth = auditBalances?.[monthKey] || {};
  const Checking = hasRunningData
    ? calculateAccountBalance(
        'Checking',
        openingBalances['Checking'] ?? 0,
        allPaychecks,
        allExpenses,
        auditBalances,
        monthKey
      )
    : (auditForMonth['Checking'] ?? openingBalances['Checking'] ?? 0);
  const Savings = hasRunningData
    ? calculateAccountBalance(
        'Savings',
        openingBalances['Savings'] ?? 0,
        allPaychecks,
        allExpenses,
        auditBalances,
        monthKey
      )
    : (auditForMonth['Savings'] ?? openingBalances['Savings'] ?? 0);
  const savingsTotal = (savingsBuckets || []).reduce((sum, bucket) => sum + (bucket.balance || 0), 0);
  const allocatedTotal = Object.values(monthlyBudgetOverrides?.[monthKey] || {}).reduce((sum, amount) => sum + (amount || 0), 0);

  return round2(Checking + Savings - savingsTotal - allocatedTotal);
}

/**
 * Sum expenses by category for a specific month.
 * Also counts fixed expenses that are categorized (e.g. subscriptions tagged to a category)
 *
 * @param {Array} allExpenses — expense documents
 * @param {string} monthKey
 * @param {Array} fixedExpenses — to include categorized fixed expenses
 * @returns {Object} { [category]: totalSpent }
 */
export function spentByCategory(allExpenses, monthKey) {
  const spent = {};

  // Variable/logged expenses (exclude cashIn — those increase the budget, not the spend)
  for (const exp of allExpenses) {
    if (exp.monthKey !== monthKey) continue;
    if (!exp.category) continue;
    if (exp.type === 'cashIn') continue;
    if (isLegacyMirroredFixedCardExpense(exp)) continue;
    spent[exp.category] = (spent[exp.category] || 0) + (exp.amount || 0);
  }

  return spent;
}

/**
 * Sum expenses by account for a specific month.
 * @param {Array} allExpenses
 * @param {string} monthKey
 * @returns {Object} { [account]: totalSpent }
 */
export function spentByAccount(allExpenses, monthKey) {
  const spent = {};
  for (const exp of allExpenses) {
    if (exp.monthKey !== monthKey) continue;
    const accountName = normalizeMoneyAccountName(exp.account) || exp.account;
    spent[accountName] = (spent[accountName] || 0) + (exp.amount || 0);
  }
  return spent;
}

export function normalizeMoneyAccountName(accountName) {
  const value = String(accountName || '').trim();
  if (!value) return '';

  const normalized = value.toLowerCase();
  if (normalized === 'checking' || normalized === 'venmo') {
    return 'Checking';
  }
  if (normalized === 'savings') {
    return 'Savings';
  }
  return value;
}

export function matchesMoneyAccount(expenseAccount, accountName) {
  return normalizeMoneyAccountName(expenseAccount) === normalizeMoneyAccountName(accountName);
}

// ---------------------------------------------------------------------------
// Account Balance Computation
// ---------------------------------------------------------------------------

/**
 * Compute running balance for a money account (Checking or Savings).
 *
 * Balance = openingBalance
 *         + sum(paychecks deposited to this account, up to and including monthKey)
 *         - sum(expenses charged to this account, up to and including monthKey)
 *
 * Audit overrides reset the running calculation from the override point forward.
 * When an audit balance exists for month M, the opening balance for month M+1
 * becomes the audit balance instead of the computed balance.
 *
 * @param {string} accountName
 * @param {number} openingBalance — January opening balance
 * @param {Array} allPaychecks — all paycheck documents
 * @param {Array} allExpenses — all expense documents
 * @param {Object} auditBalances — { [monthKey]: { [accountName]: amount } }
 * @param {string} throughMonthKey — compute balance through this month inclusive
 * @returns {number}
 */
export function calculateAccountBalance(
  accountName,
  openingBalance,
  allPaychecks,
  allExpenses,
  auditBalances = {},
  throughMonthKey
) {
  const { year, month: throughMonth } = parseMonthKey(throughMonthKey);
  let balance = openingBalance || 0;

  for (let m = 1; m <= throughMonth; m++) {
    const monthKey = toMonthKey(year, m);

    // Add paychecks deposited to this account this month
    for (const pc of allPaychecks) {
      if (pc.monthKey !== monthKey) continue;
      if (accountName === 'Checking') {
        balance += pc.checkingAmount || 0;
      } else if (accountName === 'Savings') {
        balance += pc.savingsAmount || 0;
      }
    }

    // Subtract expenses charged to this account this month
    for (const exp of allExpenses) {
      if (exp.monthKey !== monthKey) continue;
      if (exp.type === 'investingTransfer') continue;
      if (matchesMoneyAccount(exp.account, accountName)) {
        balance -= exp.amount || 0;
      }
    }

    // Apply audit correction for this month.
    // New reconciliations store a base (computed-at-time) alongside the audit value,
    // allowing us to apply a delta so subsequent transactions still affect the balance.
    // Old reconciliations without a base fall back to a hard override for compatibility.
    const auditValue = auditBalances[monthKey]?.[accountName];
    if (auditValue != null) {
      const auditBase = auditBalances[monthKey]?._bases?.[accountName];
      if (auditBase != null) {
        balance += (auditValue - auditBase);
      } else {
        balance = auditValue;
      }
    }
  }

  return round2(balance);
}

export function calculateTransferBackedAccountBalance(
  accountName,
  openingBalance,
  allTransfers,
  auditBalances = {},
  throughMonthKey
) {
  const flow = getTrackedExternalFlowByActualAccountName(accountName);
  const { year, month: throughMonth } = parseMonthKey(throughMonthKey);
  let balance = openingBalance || 0;
  let lastAuditMonth = 0;

  for (let m = 1; m <= throughMonth; m++) {
    const monthKey = toMonthKey(year, m);

    if (m > 1) {
      const prevMonthKey = toMonthKey(year, m - 1);
      const auditForPrev = auditBalances[prevMonthKey]?.[accountName];
      if (auditForPrev != null && m - 1 > lastAuditMonth) {
        balance = auditForPrev;
        lastAuditMonth = m - 1;
      }
    }

    for (const transfer of allTransfers || []) {
      if (transfer.monthKey !== monthKey) continue;

      if (flow && transfer.type === flow.transferLogType) {
        balance = round2(balance + (transfer.amount || 0));
      }
    }
  }

  const auditForThrough = auditBalances[throughMonthKey]?.[accountName];
  if (auditForThrough != null) {
    balance = auditForThrough;
  }

  return round2(balance);
}

// ---------------------------------------------------------------------------
// Annual Summary
// ---------------------------------------------------------------------------

/**
 * Compute annual summary data for charts and the Annual Summary page.
 *
 * @param {number} year
 * @param {Array} allExpenses
 * @param {Array} allPaychecks
 * @param {Object} categoryBudgets
 * @param {Object} personalAllocations
 * @returns {Object} {
 *   byMonth: [{ monthKey, income, spent, savings, categoriesSpent }],
 *   ytdTotals: { [category]: total },
 *   ytdIncome: number,
 *   ytdSpent: number,
 *   ytdSavings: number,
 * }
 */
export function computeAnnualSummary(
  year,
  allExpenses,
  allPaychecks,
  categoryBudgets
) {
  const byMonth = [];
  const ytdTotals = {};
  let ytdIncome = 0;
  let ytdSpent = 0;

  for (let m = 1; m <= 12; m++) {
    const monthKey = toMonthKey(year, m);

    // Income: sum paycheck amounts for this month
    const income = allPaychecks
      .filter(pc => pc.monthKey === monthKey)
      .reduce((sum, pc) => sum + (pc.amount || 0), 0);

    // Spending: exclude category cash-ins and legacy mirrored fixed-expense card charges
    const monthExpenses = allExpenses.filter(e => e.monthKey === monthKey);
    const spendRows = monthExpenses.filter(
      e => e.type !== 'cashIn' && e.type !== 'investingTransfer' && !isTrackedExternalTransferExpense(e) && !isLegacyMirroredFixedCardExpense(e)
    );
    const spent = spendRows.reduce((sum, e) => sum + (e.amount || 0), 0);

    // Category breakdown
    const categoriesSpent = {};
    for (const cat of Object.keys(categoryBudgets)) {
      const catSpent = spendRows
        .filter(e => e.category === cat)
        .reduce((sum, e) => sum + (e.amount || 0), 0);
      categoriesSpent[cat] = round2(catSpent);
      ytdTotals[cat] = round2((ytdTotals[cat] || 0) + catSpent);
    }

    const savings = round2(income - spent);

    byMonth.push({
      monthKey,
      income: round2(income),
      spent: round2(spent),
      savings,
      categoriesSpent,
    });

    ytdIncome += income;
    ytdSpent += spent;
  }

  return {
    byMonth,
    ytdTotals,
    ytdIncome: round2(ytdIncome),
    ytdSpent: round2(ytdSpent),
    ytdSavings: round2(ytdIncome - ytdSpent),
  };
}

/**
 * Calculate the Emergency Fund target: 4 × average monthly committed spend.
 * Committed spend = fixed expenses (using estimates for variable ones) + variable category budgets.
 *
 * @param {Array} fixedExpenses — fixed expense config
 * @param {Object} categoryBudgets
 * @param {number} variableUtilityEstimate — estimate for variable utility bills (electric + gas + water)
 * @returns {number}
 */
export function calculateEmergencyFundTarget(
  fixedExpenses,
  categoryBudgets,
  variableUtilityEstimate = 300
) {
  const fixedTotal = fixedExpenses.reduce((sum, fe) => {
    if (fe.variable) return sum + variableUtilityEstimate / 3; // split estimate across 3 variable bills
    return sum + (fe.amount || 0);
  }, 0);

  const variableTotal = Object.values(categoryBudgets).reduce((a, b) => a + b, 0);
  const monthlyCommitted = fixedTotal + variableTotal;
  return round2(monthlyCommitted * 4);
}

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

/**
 * Normalize to 2 decimal places without rounding up.
 * Money values are truncated toward zero so we never record a rounded cent.
 */
export function round2(n) {
  if (!Number.isFinite(n)) return 0;
  const MONEY_EPSILON = 1e-8;
  const sign = n < 0 ? -1 : 1;
  const abs = Math.abs(n);
  const cents = Math.trunc((abs + MONEY_EPSILON) * 100);
  return sign * (cents / 100);
}

function isPlainObject(value) {
  if (Object.prototype.toString.call(value) !== '[object Object]') return false;
  const proto = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}

export function roundMoneyTree(value) {
  if (typeof value === 'number' && Number.isFinite(value)) {
    return round2(value);
  }

  if (Array.isArray(value)) {
    return value.map((item) => roundMoneyTree(item));
  }

  if (isPlainObject(value)) {
    return Object.fromEntries(
      Object.entries(value).map(([key, nestedValue]) => [key, roundMoneyTree(nestedValue)])
    );
  }

  return value;
}

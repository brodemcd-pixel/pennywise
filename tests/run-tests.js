import assert from 'node:assert/strict';
import { allocatePaycheck } from '../src/utils/allocationEngine.js';
import {
  CATEGORY_ORDER,
  DEFAULT_SAVINGS_BUCKETS,
} from '../src/utils/constants.js';
import {
  calculateAccountBalance,
  calculateBudgetLeft,
  calculateCategoryFundingFromAllocationResult,
  calculateFixedReserve,
  calculateFixedReserveBreakdown,
  calculateOutstandingCreditCardBalance,
  calculateOutstandingCreditCardTotal,
  calculateReconciliationDebug,
  calculateRollover,
  calculateTransferBackedAccountBalance,
  normalizeCategoryBudgets,
  calculateVirtualBudgetLeft,
  calculateVirtualSystemTotal,
  computeAnnualSummary,
  deriveBudgetOverrideForDesiredRemaining,
  getMonthlyDisplayBudgets,
  roundMoneyTree,
} from '../src/utils/budgetMath.js';
import {
  getFixedFundingById,
  getFixedPaymentsById,
  isCardPaidFixedPayment,
  isFixedCardTransaction,
  isFixedPaymentExpense,
  shouldShowInTransactionTable,
} from '../src/utils/fixedExpenses.js';
import {
  getEditableAmountValue,
  getExpenseDirection,
  parseEnteredAmount,
  toStoredExpenseAmount,
} from '../src/utils/expenseEntry.js';
import {
  getTrackedExternalFlowByActualAccountName,
  isTrackedExternalTransferExpense,
} from '../src/utils/trackedExternalAccounts.js';

function approxEqual(actual, expected, epsilon = 0.02) {
  return Math.abs(actual - expected) < epsilon;
}

function run(label, fn) {
  try {
    fn();
    console.log(`PASS ${label}`);
  } catch (error) {
    console.error(`FAIL ${label}`);
    throw error;
  }
}

const fixedExpenses = [
  { id: 'mortgage', name: 'Mortgage', amount: 2416.34, variable: false },
  { id: 'insurance', name: 'Car Insurance', amount: 298.12, variable: false },
  { id: 'water', name: 'Water', amount: 122.83, variable: false },
  { id: 'electric', name: 'Electric', amount: 113.58, variable: false },
  { id: 'gym', name: 'Gym Membership', amount: 109.0, variable: false },
  { id: 'gas', name: 'Gas', amount: 102.01, variable: false },
  { id: 'vivint_loan', name: 'Bill A', amount: 66.67, variable: false },
  { id: 'hoa', name: 'HOA', amount: 65.0, variable: false },
  { id: 'vivint_security', name: 'Bill B', amount: 61.69, variable: false },
  { id: 'internet', name: 'Comcast', amount: 57.99, variable: false },
  { id: 'disney', name: 'Disney Max', amount: 34.21, variable: false },
  { id: 'life', name: 'Life Insurance', amount: 23.62, variable: false },
  { id: 'netflix', name: 'Netflix', amount: 18.77, variable: false },
  { id: 'non_potable', name: 'Non-Potable Water', amount: 9.7, variable: false },
];

const categoryBudgets = {
  Groceries: 700,
  'Eating Out': 100,
  'Personal 1': 240,
  'Personal 2': 240,
  'Shared Personal': 700,
  Kids: 550,
  Dogs: 300,
  Cars: 300,
};

const savingsBuckets = [
  { id: 'emergency_fund', name: 'Emergency Fund', balance: 0, target: 24000, priority: 1 },
  { id: 'retirement', name: 'Retirement (Roth IRA)', balance: 0, target: 7000, priority: 2 },
  { id: 'kids_savings', name: 'Kids 529', balance: 0, target: 5000, priority: 3 },
];

function zeroMap(items, key = 'id') {
  return Object.fromEntries(items.map((item) => [item[key], 0]));
}

run('allocatePaycheck proportionally funds fixed and variable on early paychecks', () => {
  const first = allocatePaycheck({
    paycheckAmount: 3000,
    fixedExpenses,
    categoryBudgets,
    paychecksThisMonth: [],
    savingsBuckets,
  });

  assert.ok(approxEqual(first.fixedContribution, 1583.54));
  assert.ok(approxEqual(first.variableContribution, 1416.46));
  assert.equal(first.checkingAmount, 3000);
  assert.equal(first.savingsAmount, 0);

  const second = allocatePaycheck({
    paycheckAmount: 3000,
    fixedExpenses,
    categoryBudgets,
    paychecksThisMonth: [{
      allocationResult: {
        fixedCoverage: first.fixedCoverage,
        variableCoverage: first.variableCoverage,
      },
    }],
    savingsBuckets,
  });

  assert.ok(approxEqual(second.fixedContribution, 1583.6));
  assert.ok(approxEqual(second.variableContribution, 1416.4));
});

run('allocatePaycheck honors skip flags and savings routing', () => {
  const skipFixed = allocatePaycheck({
    paycheckAmount: 3000,
    fixedExpenses,
    categoryBudgets,
    paychecksThisMonth: [],
    savingsBuckets,
    skipAllocation: { fixed: true },
  });

  assert.equal(skipFixed.fixedContribution, 0);
  assert.ok(approxEqual(skipFixed.variableContribution, 3000));

  const skipFixedVariable = allocatePaycheck({
    paycheckAmount: 3000,
    fixedExpenses,
    categoryBudgets,
    paychecksThisMonth: [],
    savingsBuckets,
    skipAllocation: { fixed: true, variable: true },
  });

  const savedTotal = Object.values(skipFixedVariable.savingsContributions)
    .reduce((sum, item) => sum + (item.amount || 0), 0) + (skipFixedVariable.investingContribution || 0);
  assert.ok(approxEqual(savedTotal, 3000));
});

run('allocatePaycheck lets manual fixed and variable entries redirect the rest of the paycheck', () => {
  const custom = allocatePaycheck({
    paycheckAmount: 1000,
    fixedExpenses,
    categoryBudgets,
    paychecksThisMonth: [],
    savingsBuckets,
    manualAllocations: {
      fixed: {
        ...zeroMap(fixedExpenses),
        gym: 109,
      },
      variable: {
        ...zeroMap(Object.keys(categoryBudgets).map((category) => ({ id: category }))),
        'Eating Out': 50,
      },
    },
  });

  assert.equal(custom.fixedContribution, 109);
  assert.equal(custom.fixedCoverage.gym.funded, 109);
  assert.ok(Object.entries(custom.fixedCoverage).every(([id, item]) => id === 'gym' || item.funded === 0));

  assert.equal(custom.variableContribution, 50);
  assert.equal(custom.variableCoverage['Eating Out'].funded, 50);
  assert.ok(Object.entries(custom.variableCoverage).every(([id, item]) => id === 'Eating Out' || item.funded === 0));

  const savingsTotal = Object.values(custom.savingsContributions).reduce((sum, item) => sum + (item.amount || 0), 0);
  assert.equal(savingsTotal, 841);
});

run('allocatePaycheck manual fixed and variable entries can exceed the computed need', () => {
  const custom = allocatePaycheck({
    paycheckAmount: 1000,
    fixedExpenses,
    categoryBudgets,
    paychecksThisMonth: [],
    savingsBuckets,
    manualAllocations: {
      fixed: {
        gym: 200,
      },
      variable: {
        'Eating Out': 150,
      },
    },
  });

  assert.equal(custom.fixedCoverage.gym.funded, 200);
  assert.equal(custom.fixedCoverage.gym.needed, 109);
  assert.equal(custom.variableCoverage['Eating Out'].funded, 150);
  assert.equal(custom.variableCoverage['Eating Out'].needed, 100);
  assert.equal(custom.totalFunded, 1000);
});

run('allocatePaycheck lets manual savings entries reserve exact amounts and keep the remainder flowing', () => {
  const custom = allocatePaycheck({
    paycheckAmount: 300,
    fixedExpenses,
    categoryBudgets,
    paychecksThisMonth: [],
    savingsBuckets,
    skipAllocation: { fixed: true, variable: true },
    manualAllocations: {
      savings: {
        emergency_fund: 50,
        retirement: 0,
        kids_savings: 0,
      },
    },
  });

  assert.equal(custom.fixedContribution, 0);
  assert.equal(custom.variableContribution, 0);
  assert.equal(custom.savingsContributions.emergency_fund.amount, 50);
  assert.equal(custom.savingsContributions.retirement.amount, 0);
  assert.equal(custom.savingsContributions.kids_savings.amount, 0);
  assert.equal(custom.investingContribution, 250);
});

run('allocatePaycheck manual savings entries can exceed the target-based need', () => {
  const custom = allocatePaycheck({
    paycheckAmount: 8000,
    fixedExpenses,
    categoryBudgets,
    paychecksThisMonth: [],
    savingsBuckets,
    skipAllocation: { fixed: true, variable: true },
    manualAllocations: {
      savings: {
        retirement: 7500,
      },
    },
  });

  assert.equal(custom.savingsContributions.retirement.amount, 7500);
});

run('allocatePaycheck lets investing be skipped or set manually after savings', () => {
  const investingOnlyBuckets = [
    { id: 'emergency_fund', name: 'Emergency Fund', balance: 100, target: 100, priority: 1 },
  ];

  const autoInvesting = allocatePaycheck({
    paycheckAmount: 300,
    fixedExpenses,
    categoryBudgets,
    paychecksThisMonth: [],
    savingsBuckets: investingOnlyBuckets,
    skipAllocation: { fixed: true, variable: true },
  });

  const skippedInvesting = allocatePaycheck({
    paycheckAmount: 300,
    fixedExpenses,
    categoryBudgets,
    paychecksThisMonth: [],
    savingsBuckets: investingOnlyBuckets,
    skipAllocation: { fixed: true, variable: true, investing: true },
  });

  const manualInvesting = allocatePaycheck({
    paycheckAmount: 300,
    fixedExpenses,
    categoryBudgets,
    paychecksThisMonth: [],
    savingsBuckets: investingOnlyBuckets,
    skipAllocation: { fixed: true, variable: true },
    manualAllocations: {
      investing: {
        investing: 125,
      },
    },
  });

  assert.equal(autoInvesting.investingContribution, 300);
  assert.equal(autoInvesting.unallocated, 0);
  assert.equal(skippedInvesting.investingContribution, 0);
  assert.equal(skippedInvesting.unallocated, 300);
  assert.equal(manualInvesting.investingContribution, 125);
  assert.equal(manualInvesting.unallocated, 175);
});

run('allocatePaycheck routes leftovers to savings once commitments are filled', () => {
  const first = allocatePaycheck({
    paycheckAmount: 3000,
    fixedExpenses,
    categoryBudgets,
    paychecksThisMonth: [],
    savingsBuckets,
  });

  const second = allocatePaycheck({
    paycheckAmount: 3000,
    fixedExpenses,
    categoryBudgets,
    paychecksThisMonth: [{
      allocationResult: {
        fixedCoverage: first.fixedCoverage,
        variableCoverage: first.variableCoverage,
      },
    }],
    savingsBuckets,
  });

  const third = allocatePaycheck({
    paycheckAmount: 3000,
    fixedExpenses,
    categoryBudgets,
    paychecksThisMonth: [
      {
        allocationResult: {
          fixedCoverage: first.fixedCoverage,
          variableCoverage: first.variableCoverage,
        },
      },
      {
        allocationResult: {
          fixedCoverage: second.fixedCoverage,
          variableCoverage: second.variableCoverage,
        },
      },
    ],
    savingsBuckets,
  });

  assert.ok(approxEqual(third.fixedContribution, 332.39));
  assert.ok(approxEqual(third.variableContribution, 297.14));
  const thirdSavings = Object.values(third.savingsContributions).reduce((sum, item) => sum + (item.amount || 0), 0);
  assert.ok(approxEqual(thirdSavings, 2370.47));

  const fourth = allocatePaycheck({
    paycheckAmount: 3000,
    fixedExpenses,
    categoryBudgets,
    paychecksThisMonth: [
      {
        allocationResult: {
          fixedCoverage: Object.fromEntries(fixedExpenses.map((expense) => [expense.id, { funded: expense.amount }])),
          variableCoverage: Object.fromEntries(Object.entries(categoryBudgets).map(([category, budget]) => [category, { funded: budget }])),
        },
      },
    ],
    savingsBuckets,
  });

  const fourthSavings = Object.values(fourth.savingsContributions).reduce((sum, item) => sum + (item.amount || 0), 0);
  assert.ok(approxEqual(fourthSavings, 3000));
});

run('constants keep categories string-only and keep Housing Savings category-only', () => {
  assert.ok(CATEGORY_ORDER.every((category) => typeof category === 'string'));

  const housingBucket = DEFAULT_SAVINGS_BUCKETS.find((bucket) => bucket.id === 'housing');
  assert.equal(housingBucket, undefined);
});

run('getMonthlyDisplayBudgets defaults categories to zero until funded', () => {
  const baselines = { Groceries: 700, Kids: 550 };
  const overrides = { '2026-04': { Groceries: 800 } };

  const march = getMonthlyDisplayBudgets('2026-03', baselines, overrides);
  const april = getMonthlyDisplayBudgets('2026-04', baselines, overrides);

  assert.equal(march.Groceries, 0);
  assert.equal(march.Kids, 0);
  assert.equal(april.Groceries, 800);
  assert.equal(april.Kids, 0);
});

run('normalizeCategoryBudgets preserves saved values and fills missing categories with zero', () => {
  const normalized = normalizeCategoryBudgets({
    Groceries: 700,
    'Eating Out': 100,
  });

  assert.equal(normalized.Groceries, 700);
  assert.equal(normalized['Eating Out'], 100);
  assert.ok(CATEGORY_ORDER.every((category) => Object.prototype.hasOwnProperty.call(normalized, category)));
});

run('calculateBudgetLeft subtracts savings and monthly allocations from real balances', () => {
  const budgetLeft = calculateBudgetLeft({
    monthKey: '2026-04',
    openingBalances: { 'Checking': 4000, 'Savings': 2000 },
    auditBalances: {
      '2026-04': { 'Checking': 4100, 'Savings': 1900 },
    },
    savingsBuckets: [
      { id: 'emergency', balance: 500 },
      { id: 'retirement', balance: 800 },
    ],
    monthlyBudgetOverrides: {
      '2026-04': { Groceries: 600, Kids: 400 },
    },
  });

  assert.equal(budgetLeft, 3700);
});

run('calculateBudgetLeft carries forward actual cash after prior month activity', () => {
  const budgetLeft = calculateBudgetLeft({
    monthKey: '2026-05',
    openingBalances: { 'Checking': 4000, 'Savings': 1000 },
    auditBalances: {},
    allPaychecks: [
      { monthKey: '2026-04', checkingAmount: 2000, savingsAmount: 0 },
    ],
    allExpenses: [
      { monthKey: '2026-04', account: 'Checking', amount: 700 },
      { monthKey: '2026-04', account: 'Card B', amount: 500 },
    ],
    savingsBuckets: [
      { id: 'emergency', balance: 800 },
    ],
    monthlyBudgetOverrides: {
      '2026-05': { Groceries: 300 },
    },
  });

  assert.equal(budgetLeft, 5200);
});

run('calculateAccountBalance maps Checking and Venmo aliases into Checking cash flow', () => {
  const balance = calculateAccountBalance(
    'Checking',
    1000,
    [],
    [
      { monthKey: '2026-04', account: 'Checking', amount: 100 },
      { monthKey: '2026-04', account: 'Venmo', amount: -25 },
      { monthKey: '2026-04', account: 'Savings', amount: 50 },
    ],
    {},
    '2026-04'
  );

  assert.equal(balance, 925);
});

run('calculateAccountBalance leaves virtual investing transfers in Checking until cash actually moves', () => {
  const balance = calculateAccountBalance(
    'Checking',
    1000,
    [],
    [
      { monthKey: '2026-04', account: 'Checking', amount: 75, type: 'investingTransfer' },
      { monthKey: '2026-04', account: 'Checking', amount: 25, type: 'americanFundsTransfer' },
      { monthKey: '2026-04', account: 'Checking', amount: 40, type: 'retirementTransfer' },
      { monthKey: '2026-04', account: 'Checking', amount: 35, type: 'kidsSavingsTransfer' },
    ],
    {},
    '2026-04'
  );

  assert.equal(balance, 900);
});

run('calculateAccountBalance carries balances forward month to month and uses prior audits as the new baseline', () => {
  const computedMay = calculateAccountBalance(
    'Checking',
    1000,
    [
      { monthKey: '2026-04', checkingAmount: 500, savingsAmount: 0 },
    ],
    [
      { monthKey: '2026-04', account: 'Checking', amount: 200 },
      { monthKey: '2026-05', account: 'Checking', amount: 100 },
    ],
    {},
    '2026-05'
  );

  const auditedMay = calculateAccountBalance(
    'Checking',
    1000,
    [
      { monthKey: '2026-04', checkingAmount: 500, savingsAmount: 0 },
    ],
    [
      { monthKey: '2026-04', account: 'Checking', amount: 200 },
      { monthKey: '2026-05', account: 'Checking', amount: 100 },
    ],
    {
      '2026-04': { 'Checking': 900 },
    },
    '2026-05'
  );

  assert.equal(computedMay, 1200);
  assert.equal(auditedMay, 800);
});

run('calculateTransferBackedAccountBalance respects audit overrides even with no tracked flows', () => {
  const auditedMay = calculateTransferBackedAccountBalance(
    'External Account',
    100,
    [],
    {
      '2026-04': { 'External Account': 300 },
    },
    '2026-05'
  );

  assert.equal(auditedMay, 300);
});

run('calculateVirtualSystemTotal ignores payoffs and investing transfers while counting card spend', () => {
  const total = calculateVirtualSystemTotal({
    monthKey: '2026-04',
    openingBalances: { 'Checking': 1000, 'Savings': 500 },
    allPaychecks: [
      { monthKey: '2026-04', checkingAmount: 400, savingsAmount: 100 },
    ],
    allExpenses: [
      { monthKey: '2026-04', account: 'Card B', amount: 100 },
      { monthKey: '2026-04', account: 'Checking', amount: 100, type: 'creditCardPayoff' },
      { monthKey: '2026-04', account: 'Checking', amount: 50, type: 'investingTransfer' },
      { monthKey: '2026-04', account: 'Checking', amount: -20, type: 'cashIn' },
    ],
  });

  assert.equal(total, 1920);
});

run('calculateVirtualSystemTotal counts real cash moved into Brokerage', () => {
  const total = calculateVirtualSystemTotal({
    monthKey: '2026-04',
    openingBalances: { 'Checking': 1000, 'Savings': 0 },
    allPaychecks: [],
    allExpenses: [
      { monthKey: '2026-04', account: 'Checking', amount: 125, type: 'americanFundsTransfer' },
    ],
  });

  assert.equal(total, 875);
});

run('outstanding credit card balances carry forward to later months when unpaid', () => {
  const allExpenses = [
    { monthKey: '2026-04', account: 'Card B', amount: 75.71 },
    { monthKey: '2026-04', account: 'Card B', amount: 24.29 },
  ];

  const april = calculateOutstandingCreditCardTotal(['Card B'], '2026-04', allExpenses);
  const may = calculateOutstandingCreditCardTotal(['Card B'], '2026-05', allExpenses);

  assert.equal(april, 100);
  assert.equal(may, 100);
});

run('outstanding credit card balances subtract payoffs and ignore legacy mirrored fixed card charges', () => {
  const allExpenses = [
    { monthKey: '2026-04', account: 'Card C', amount: 80 },
    { monthKey: '2026-04', account: 'Card C', amount: 50, fixedExpenseCardCharge: true },
    { monthKey: '2026-05', type: 'creditCardPayoff', creditCardName: 'Card C', amount: 35 },
  ];

  const aprilOutstanding = calculateOutstandingCreditCardBalance('Card C', '2026-04', allExpenses);
  const mayOutstanding = calculateOutstandingCreditCardBalance('Card C', '2026-05', allExpenses);

  assert.equal(aprilOutstanding, 80);
  assert.equal(mayOutstanding, 45);
});

run('calculateReconciliationDebug separates raw cash mismatch from credit card-adjusted mismatch', () => {
  const debug = calculateReconciliationDebug({
    budgetableAccounts: [
      { name: 'Checking', balance: 1200, includedInBudgetableCash: true },
      { name: 'Savings', balance: 800, includedInBudgetableCash: true },
      { name: 'Investing', balance: 500, includedInBudgetableCash: false },
    ],
    categoryBalances: { Groceries: 300, Kids: 200 },
    savingsBuckets: [
      { id: 'emergency_fund', balance: 1000 },
    ],
    fixedReserve: 100,
    budgetLeft: 250,
    creditCardBalances: [
      { name: 'Card B', balance: 150 },
      { name: 'Card C', balance: 50 },
    ],
  });

  assert.equal(debug.totalBudgetableCash, 2000);
  assert.equal(debug.totalCategoryAvailable, 500);
  assert.equal(debug.totalSavingsAvailable, 1000);
  assert.equal(debug.totalBudgetAvailable, 1850);
  assert.equal(debug.totalCreditCardBalance, 200);
  assert.equal(debug.discrepancy, 150);
  assert.equal(debug.adjustedDiscrepancy, -50);
  assert.equal(debug.discrepancyDirection, 'Accounts greater than budget');
});

run('calculateReconciliationDebug includes investing in total budget available', () => {
  const debug = calculateReconciliationDebug({
    budgetableAccounts: [
      { name: 'Checking', balance: 1200, includedInBudgetableCash: true },
      { name: 'Savings', balance: 300, includedInBudgetableCash: true },
    ],
    categoryBalances: { Groceries: 300 },
    savingsBuckets: [
      { id: 'emergency_fund', balance: 200 },
    ],
    fixedReserve: 50,
    investingBalance: 400,
    budgetLeft: 75,
    creditCardBalances: [
      { name: 'Card A', balance: 125 },
    ],
  });

  assert.equal(debug.totalInvesting, 400);
  assert.equal(debug.totalBudgetAvailable, 1025);
  assert.equal(debug.discrepancy, 475);
  assert.equal(debug.adjustedDiscrepancy, 350);
});

run('full cash residual can surface budget left cash even when paycheck flow leftover is zero', () => {
  const fullCashResidual = calculateVirtualBudgetLeft({
    virtualSystemTotal: 30203.31,
    categoryBalances: { Categories: 4353.56 },
    savingsBuckets: [{ id: 'savings', balance: 24700 }],
    investingBalance: 1000.04,
    fixedReserve: 74,
  });

  assert.equal(fullCashResidual, 75.71);
  const flowBasedBudgetLeft = 0;
  const flowGap = Number((fullCashResidual - flowBasedBudgetLeft).toFixed(2));
  assert.equal(flowGap, 75.71);
});

run('calculateFixedReserve only reserves uncategorized fixed bills', () => {
  const reserve = calculateFixedReserve(
    [
      { id: 'mortgage', category: null },
      { id: 'little_gym', category: 'Kids' },
    ],
    [
      {
        allocationResult: {
          fixedCoverage: {
            mortgage: { funded: 300 },
            little_gym: { funded: 50 },
          },
        },
      },
    ],
    [
      { type: 'fixedExpensePayment', fixedExpenseId: 'mortgage', amount: 100 },
      { type: 'fixedExpensePayment', fixedExpenseId: 'little_gym', amount: 50 },
    ]
  );

  assert.equal(reserve, 200);
});

run('calculateFixedReserveBreakdown tracks uncategorized overages as shortfall and keeps reserve non-negative', () => {
  const breakdown = calculateFixedReserveBreakdown(
    [
      { id: 'excel', category: null },
      { id: 'kids_activity', category: 'Kids' },
    ],
    [
      {
        allocationResult: {
          fixedCoverage: {
            excel: { funded: 30 },
            kids_activity: { funded: 40 },
          },
        },
      },
    ],
    [
      { type: 'fixedExpensePayment', fixedExpenseId: 'excel', amount: 20 },
      { type: 'fixedExpensePayment', fixedExpenseId: 'excel', amount: 44.85 },
      { type: 'fixedExpensePayment', fixedExpenseId: 'kids_activity', amount: 80 },
    ]
  );

  assert.equal(breakdown.reserved, 0);
  assert.equal(breakdown.shortfall, 34.85);

  const baseBudgetLeft = 100;
  const adjustedBudgetLeft = baseBudgetLeft - breakdown.shortfall;
  assert.equal(adjustedBudgetLeft, 65.15);
});

run('calculateFixedReserveBreakdown keeps reserve when funded exceeds paid and ignores categorized overage', () => {
  const breakdown = calculateFixedReserveBreakdown(
    [
      { id: 'mortgage', category: null },
      { id: 'little_gym', category: 'Kids' },
    ],
    [
      {
        allocationResult: {
          fixedCoverage: {
            mortgage: { funded: 300 },
            little_gym: { funded: 50 },
          },
        },
      },
    ],
    [
      { type: 'fixedExpensePayment', fixedExpenseId: 'mortgage', amount: 100 },
      { type: 'fixedExpensePayment', fixedExpenseId: 'little_gym', amount: 90 },
    ]
  );

  assert.equal(breakdown.reserved, 200);
  assert.equal(breakdown.shortfall, 0);
});

run('calculateCategoryFundingFromAllocationResult includes variable and category-linked fixed funding', () => {
  const categoryFunding = calculateCategoryFundingFromAllocationResult(
    {
      variableCoverage: {
        'Shared Personal': { funded: 250 },
        Kids: { funded: 400 },
      },
      fixedCoverage: {
        netflix: { funded: 18.77, category: 'Shared Personal' },
        disney: { funded: 34.21, category: 'Shared Personal' },
        gym: { funded: 109 },
      },
      savingsContributions: {
        housing: { amount: 80 },
      },
    },
    [
      { id: 'gym', category: 'Kids' },
    ]
  );

  assert.equal(categoryFunding['Shared Personal'], 302.98);
  assert.equal(categoryFunding.Kids, 509);
  assert.equal(categoryFunding['Housing Savings'], 80);
});

run('calculateVirtualBudgetLeft treats Housing Savings like a normal category balance', () => {
  const beforeSpend = calculateVirtualBudgetLeft({
    virtualSystemTotal: 1000,
    categoryBalances: { Groceries: 200, 'Housing Savings': 60 },
    savingsBuckets: [
      { id: 'emergency_fund', balance: 300 },
    ],
    investingBalance: 0,
    fixedReserve: 0,
  });

  const afterSpend = calculateVirtualBudgetLeft({
    virtualSystemTotal: 900,
    categoryBalances: { Groceries: 200, 'Housing Savings': -40 },
    savingsBuckets: [
      { id: 'emergency_fund', balance: 300 },
    ],
    investingBalance: 0,
    fixedReserve: 0,
  });

  assert.equal(beforeSpend, 440);
  assert.equal(afterSpend, 440);
});

run('deriveBudgetOverrideForDesiredRemaining converts a target category balance into a month override', () => {
  const nextBudget = deriveBudgetOverrideForDesiredRemaining({
    desiredRemaining: 25,
    rollover: 10,
    spent: 40,
  });

  assert.equal(nextBudget, 55);
});

run('roundMoneyTree trims nested stored money values to two decimals', () => {
  const rounded = roundMoneyTree({
    amount: 12.3456789,
    fixedExpenses: [
      { amount: 19.999999, dueDay: 15 },
    ],
    allocationResult: {
      unallocated: 0.333333333,
      variableCoverage: {
        Groceries: { funded: 100.105 },
      },
      savingsContributions: {
        emergency_fund: { amount: 250.5555555 },
      },
    },
  });

  assert.equal(rounded.amount, 12.34);
  assert.equal(rounded.fixedExpenses[0].amount, 19.99);
  assert.equal(rounded.fixedExpenses[0].dueDay, 15);
  assert.equal(rounded.allocationResult.unallocated, 0.33);
  assert.equal(rounded.allocationResult.variableCoverage.Groceries.funded, 100.1);
  assert.equal(rounded.allocationResult.savingsContributions.emergency_fund.amount, 250.55);
});

run('calculateRollover respects funded allocations and prior month spend', () => {
  const rollover = calculateRollover(
    '2026-03',
    { Groceries: 700, Kids: 500 },
    [
      { monthKey: '2026-01', category: 'Groceries', amount: 650 },
      { monthKey: '2026-01', category: 'Kids', amount: 450 },
      { monthKey: '2026-02', category: 'Groceries', amount: 725 },
      { monthKey: '2026-02', category: 'Kids', amount: 400 },
    ],
    [],
    '2025-12',
    {
      '2026-01': { Groceries: 700, Kids: 500 },
      '2026-02': { Groceries: 700, Kids: 500 },
    }
  );

  assert.equal(rollover.Groceries, 25);
  assert.equal(rollover.Kids, 150);
});

run('calculateRollover carries the setup month ending balances into the next month', () => {
  const rollover = calculateRollover(
    '2026-05',
    { Groceries: 700, Kids: 500 },
    [
      { monthKey: '2026-04', category: 'Groceries', amount: 280.43 },
      { monthKey: '2026-04', category: 'Kids', amount: 121.17 },
    ],
    [],
    '2026-04',
    {
      '2026-04': { Groceries: 600, Kids: 500 },
    }
  );

  assert.equal(rollover.Groceries, 319.57);
  assert.equal(rollover.Kids, 378.83);
});

run('computeAnnualSummary excludes cash-ins, virtual investing transfers, and legacy card charges from spending', () => {
  const summary = computeAnnualSummary(
    2026,
    [
      { monthKey: '2026-04', category: 'Groceries', amount: 120, type: 'expense' },
      { monthKey: '2026-04', category: 'Groceries', amount: -50, type: 'cashIn' },
      { monthKey: '2026-04', category: null, amount: 200, type: 'investingTransfer' },
      { monthKey: '2026-04', category: 'Kids', amount: 90, fixedExpenseCardCharge: true },
      { monthKey: '2026-04', category: 'Kids', amount: 75, type: 'expense' },
    ],
    [{ monthKey: '2026-04', amount: 1000 }],
    { Groceries: 700, Kids: 500 }
  );

  const april = summary.byMonth.find((month) => month.monthKey === '2026-04');
  assert.equal(april.spent, 195);
  assert.equal(april.categoriesSpent.Groceries, 120);
  assert.equal(april.categoriesSpent.Kids, 75);
  assert.equal(summary.ytdSpent, 195);
});

run('tracked external account helpers return null/false when no flows are configured', () => {
  assert.equal(getTrackedExternalFlowByActualAccountName('Nonexistent'), null);
  assert.equal(isTrackedExternalTransferExpense({ type: 'investingTransfer' }), false);
  assert.equal(isTrackedExternalTransferExpense({ type: 'expense' }), false);
});

run('transaction table shows card-paid fixed expenses without showing ordinary fixed payments', () => {
  assert.equal(shouldShowInTransactionTable({ isFixed: false }), true);
  assert.equal(shouldShowInTransactionTable({ type: 'fixedExpensePayment', paidByCard: false }), false);
  assert.equal(shouldShowInTransactionTable({ type: 'fixedExpensePayment', paidByCard: true, fixedExpenseId: 'netflix' }), true);
});

run('fixed-expense helpers keep funding, payments, and card-paid display rules explicit', () => {
  assert.equal(isFixedPaymentExpense({ type: 'fixedExpensePayment' }), true);
  assert.equal(isFixedPaymentExpense({ isFixed: true, fixedExpenseId: 'netflix' }), true);
  assert.equal(isFixedPaymentExpense({ fixedExpenseCardCharge: true, fixedExpenseId: 'netflix' }), false);
  assert.equal(isCardPaidFixedPayment({ type: 'fixedExpensePayment', paidByCard: true, fixedExpenseId: 'netflix' }), true);
  assert.equal(isFixedCardTransaction({ type: 'fixedExpensePayment', paidByCard: true, fixedExpenseId: 'netflix' }), true);
  assert.equal(isFixedCardTransaction({ type: 'fixedExpensePayment', paidByCard: false, fixedExpenseId: 'netflix' }), false);
  assert.deepEqual(
    getFixedFundingById([
      {
        allocationResult: {
          fixedCoverage: {
            netflix: { funded: 18.77 },
            mortgage: { funded: 1200 },
          },
        },
      },
      {
        allocationResult: {
          fixedCoverage: {
            mortgage: { funded: 1216.34 },
          },
        },
      },
    ]),
    { netflix: 18.77, mortgage: 2416.34 }
  );
  assert.deepEqual(
    getFixedPaymentsById([
      { type: 'fixedExpensePayment', fixedExpenseId: 'netflix', amount: 18.77 },
      { isFixed: true, fixedExpenseId: 'mortgage', amount: 1200 },
      { type: 'fixedExpensePayment', fixedExpenseId: 'mortgage', amount: 1216.34 },
      { fixedExpenseCardCharge: true, fixedExpenseId: 'mortgage', amount: 999 },
    ]),
    { netflix: 18.77, mortgage: 2416.34 }
  );
});

run('expense entry keeps mobile refund input positive while preserving stored sign', () => {
  assert.equal(getEditableAmountValue(-12.34), '12.34');
  assert.equal(getEditableAmountValue(12.34), '12.34');
  assert.equal(getExpenseDirection({ amount: -18.77 }), 'refund');
  assert.equal(getExpenseDirection({ amount: 18.77 }), 'charge');
  assert.equal(parseEnteredAmount('-25.129'), 25.12);
  assert.equal(toStoredExpenseAmount(25.12, 'expense', 'refund'), -25.12);
  assert.equal(toStoredExpenseAmount(25.12, 'expense', 'charge'), 25.12);
  assert.equal(toStoredExpenseAmount(40, 'cashIn', 'charge'), -40);
});

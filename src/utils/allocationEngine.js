import { round2 } from './budgetMath.js';

function getExistingCoverageTotals(paychecksThisMonth = [], fieldName, ids = []) {
  const totals = Object.fromEntries(ids.map((id) => [id, 0]));
  for (const paycheck of paychecksThisMonth) {
    const coverage = paycheck.allocationResult?.[fieldName] || {};
    for (const [id, item] of Object.entries(coverage)) {
      totals[id] = round2((totals[id] || 0) + (item.funded || item.amount || 0));
    }
  }
  return totals;
}

function allocateProportionally(items, totalAmount) {
  const activeItems = items.filter((item) => item.needed > 0);
  const coverage = Object.fromEntries(items.map((item) => [item.id, {
    ...item.meta,
    needed: item.needed,
    funded: 0,
  }]));

  if (activeItems.length === 0 || totalAmount <= 0) {
    return { coverage, totalFunded: 0 };
  }

  const totalNeed = round2(activeItems.reduce((sum, item) => sum + item.needed, 0));
  const totalFunded = round2(Math.min(totalAmount, totalNeed));
  let remaining = totalFunded;

  activeItems.forEach((item, index) => {
    const funded = index === activeItems.length - 1
      ? Math.max(0, remaining)
      : round2((totalFunded * item.needed) / totalNeed);
    coverage[item.id] = {
      ...item.meta,
      needed: item.needed,
      funded,
    };
    remaining = round2(remaining - funded);
  });

  return { coverage, totalFunded };
}

function hasOwn(map, key) {
  return Object.prototype.hasOwnProperty.call(map || {}, key);
}

function normalizeManualAllocationMap(raw = {}) {
  const normalized = {};
  for (const [key, value] of Object.entries(raw || {})) {
    if (value === '' || value == null) continue;
    const amount = typeof value === 'number' ? value : parseFloat(String(value).replace(/[$,]/g, ''));
    if (!Number.isFinite(amount) || amount < 0) continue;
    normalized[key] = round2(amount);
  }
  return normalized;
}

function mergeCoverage(items, autoCoverage = {}, manualCoverage = {}) {
  return Object.fromEntries(items.map((item) => [item.id, manualCoverage[item.id] || autoCoverage[item.id] || {
    ...item.meta,
    needed: item.needed,
    funded: 0,
  }]));
}

function applyManualAllocations(items, manualAllocations = {}, totalAmount) {
  const coverage = {};
  const manualIds = new Set();
  let remaining = round2(totalAmount);
  let totalFunded = 0;

  for (const item of items) {
    if (!hasOwn(manualAllocations, item.id)) continue;
    manualIds.add(item.id);

    const requested = round2(Math.max(0, manualAllocations[item.id] || 0));
    const funded = round2(Math.min(remaining, requested));

    coverage[item.id] = {
      ...item.meta,
      needed: item.needed,
      funded,
      manual: true,
      requested,
    };
    remaining = round2(remaining - funded);
    totalFunded = round2(totalFunded + funded);
  }

  return {
    coverage,
    manualIds,
    totalFunded,
    remainingAmount: remaining,
  };
}

function savingsNeed(bucket) {
  const hasCap = bucket.target != null;
  if (!hasCap) return null;
  return round2(Math.max(0, (bucket.target || 0) - (bucket.balance || 0)));
}

function savingsPriority(bucket) {
  const name = String(bucket.name || '').toLowerCase();
  if (bucket.id === 'emergency_fund' || name.includes('emergency')) return 1;
  if (bucket.id === 'retirement' || name.includes('roth') || name.includes('retirement')) return 2;
  if (bucket.id === 'kids_savings' || name.includes('kids')) return 3;
  return (bucket.priority || 99) + 10;
}

export function allocatePaycheck({
  paycheckAmount,
  fixedExpenses = [],
  categoryBudgets = {},
  paychecksThisMonth = [],
  savingsBuckets = [],
  skipAllocation = {},
  manualAllocations = {},
}) {
  const skipFixed = skipAllocation.fixed === true;
  const skipVariable = skipAllocation.variable === true;
  const skipSavings = skipAllocation.savings === true;
  const skipInvesting = skipAllocation.investing === true;
  const manualFixed = skipFixed ? {} : normalizeManualAllocationMap(manualAllocations.fixed);
  const manualVariable = skipVariable ? {} : normalizeManualAllocationMap(manualAllocations.variable);
  const manualSavings = skipSavings ? {} : normalizeManualAllocationMap(manualAllocations.savings);
  const manualInvesting = skipInvesting ? {} : normalizeManualAllocationMap(manualAllocations.investing);
  let remaining = round2(paycheckAmount);

  const fixedIds = fixedExpenses.map((expense) => expense.id);
  const fixedAlreadyFunded = getExistingCoverageTotals(paychecksThisMonth, 'fixedCoverage', fixedIds);
  const fixedItems = fixedExpenses.map((expense) => {
    const target = round2(expense.amount || 0);
    return {
      id: expense.id,
      needed: round2(Math.max(0, target - (fixedAlreadyFunded[expense.id] || 0))),
      meta: {
        name: expense.name,
        category: expense.category || null,
      },
    };
  });

  const variableIds = Object.keys(categoryBudgets);
  const variableAlreadyFunded = getExistingCoverageTotals(paychecksThisMonth, 'variableCoverage', variableIds);
  const variableItems = variableIds.map((category) => ({
    id: category,
    needed: round2(Math.max(0, (categoryBudgets[category] || 0) - (variableAlreadyFunded[category] || 0))),
    meta: {
      name: category,
      budget: round2(categoryBudgets[category] || 0),
    },
  }));

  const fixedManual = applyManualAllocations(fixedItems, manualFixed, remaining);
  remaining = fixedManual.remainingAmount;

  const variableManual = applyManualAllocations(variableItems, manualVariable, remaining);
  remaining = variableManual.remainingAmount;

  const autoCombinedItems = [
    ...(!skipFixed ? fixedItems.filter((item) => !fixedManual.manualIds.has(item.id)) : []),
    ...(!skipVariable ? variableItems.filter((item) => !variableManual.manualIds.has(item.id)) : []),
  ];
  const combinedAllocation = allocateProportionally(autoCombinedItems, remaining);

  const fixedCoverage = mergeCoverage(fixedItems, combinedAllocation.coverage, fixedManual.coverage);
  const variableCoverage = mergeCoverage(variableItems, combinedAllocation.coverage, variableManual.coverage);

  const fixedContribution = round2(Object.values(fixedCoverage).reduce((sum, item) => sum + (item.funded || 0), 0));
  const variableContribution = round2(Object.values(variableCoverage).reduce((sum, item) => sum + (item.funded || 0), 0));

  remaining = round2(remaining - combinedAllocation.totalFunded);

  let remainingForSavings = remaining;
  const sortedBuckets = [...savingsBuckets].sort((a, b) => (a.priority || savingsPriority(a)) - (b.priority || savingsPriority(b)));
  const savingsContributions = Object.fromEntries(
    sortedBuckets
      .filter((bucket) => bucket.id !== 'investing')
      .map((bucket) => [bucket.id, {
        name: bucket.name,
        needed: savingsNeed(bucket),
        amount: 0,
        manual: false,
      }])
  );
  let investingContribution = 0;

  if (!skipSavings) {
    for (const bucket of sortedBuckets) {
      if (remainingForSavings <= 0) break;
      if (bucket.id === 'investing') continue;
      if (!hasOwn(manualSavings, bucket.id)) continue;

      const needed = savingsNeed(bucket);
      const requested = round2(Math.max(0, manualSavings[bucket.id] || 0));
      const amount = round2(Math.min(remainingForSavings, requested));

      savingsContributions[bucket.id] = {
        name: bucket.name,
        needed,
        amount,
        manual: true,
        requested,
      };
      remainingForSavings = round2(remainingForSavings - amount);
    }

    for (const bucket of sortedBuckets) {
      if (remainingForSavings <= 0) break;
      if (bucket.id === 'investing') continue;
      if (hasOwn(manualSavings, bucket.id)) continue;

      const needed = savingsNeed(bucket);
      const effectiveNeed = needed == null ? remainingForSavings : needed;
      const amount = round2(Math.min(remainingForSavings, effectiveNeed));

      if (amount <= 0) continue;

      savingsContributions[bucket.id] = {
        name: bucket.name,
        needed,
        amount,
        manual: false,
      };
      remainingForSavings = round2(remainingForSavings - amount);
    }
  }

  if (!skipInvesting && hasOwn(manualInvesting, 'investing') && remainingForSavings > 0) {
    investingContribution = round2(Math.min(remainingForSavings, manualInvesting.investing || 0));
    remainingForSavings = round2(remainingForSavings - investingContribution);
  } else if (!skipSavings && !skipInvesting && remainingForSavings > 0) {
    investingContribution = remainingForSavings;
    remainingForSavings = 0;
  }

  return {
    fixedCoverage,
    variableCoverage,
    savingsContributions,
    investingContribution: round2(investingContribution),
    checkingAmount: round2(paycheckAmount),
    savingsAmount: 0,
    fixedContribution,
    variableContribution,
    commitmentContribution: round2(fixedContribution + variableContribution),
    skipAllocation: {
      fixed: skipFixed,
      variable: skipVariable,
      savings: skipSavings,
      investing: skipInvesting,
    },
    unallocated: round2(remainingForSavings),
    totalFunded: round2(paycheckAmount),
  };
}

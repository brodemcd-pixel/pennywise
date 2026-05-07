// Shared data hook for Dashboard and MonthView.
// Loads all data needed for a given month in a single parallel fetch.

import { useState, useEffect, useCallback } from 'react';
import { APP_YEAR, TRACKED_EXTERNAL_ACCOUNT_FLOWS } from '../utils/constants.js';
import {
  deleteSavingsBucket,
  getAllTransfers,
  getSettings,
  getExpensesByYear,
  getPaychecksByYear,
  getSavingsBuckets,
  getAllAuditBalances,
  saveMonthlyBudgetOverride,
} from '../utils/firestore.js';
import {
  calculateAccountBalance,
  calculateTransferBackedAccountBalance,
  calculateCategoryEndBalances,
  calculateEmergencyFundTarget,
  calculateFixedReserveBreakdown,
  calculateRollover,
  calculateVirtualBudgetLeft,
  calculateVirtualSystemTotal,
  getMonthlyDisplayBudgets,
  normalizeCategoryBudgets,
  round2,
} from '../utils/budgetMath.js';
import { isFixedPaymentExpense } from '../utils/fixedExpenses.js';
import {
  getTrackedExternalSourceBalance,
  isTrackedExternalSourceBucket,
} from '../utils/trackedExternalAccounts.js';

const LEGACY_HOUSING_BUCKET_ID = 'housing';
const HOUSING_SAVINGS_CATEGORY = 'Housing Savings';

function mergeFixedExpensesForMonth(
  monthKey,
  fixedExpenses = [],
  annualFixedExpenses = [],
  fixedExpenseAmountOverrides = {}
) {
  const month = Number(monthKey?.slice(5, 7));
  const monthAmountOverrides = fixedExpenseAmountOverrides?.[monthKey] || {};
  const monthlyFixedExpenses = (fixedExpenses || []).map((expense) => {
    const hasMonthOverride = Object.prototype.hasOwnProperty.call(monthAmountOverrides, expense.id);
    const effectiveAmount = hasMonthOverride
      ? Number(monthAmountOverrides[expense.id] || 0)
      : Number(expense.amount || 0);

    return {
      ...expense,
      amount: Number.isFinite(effectiveAmount) ? effectiveAmount : 0,
      baseAmount: expense.amount ?? null,
      monthlyAmountOverride: hasMonthOverride ? effectiveAmount : null,
    };
  });

  const annualDueThisMonth = (annualFixedExpenses || [])
    .filter((expense) => Number(expense.dueMonth) === month)
    .map((expense) => ({
      ...expense,
      id: `annual_${expense.id}`,
      annual: true,
      annualExpenseId: expense.id,
    }));
  return [...monthlyFixedExpenses, ...annualDueThisMonth];
}

// Audit balances are stored with underscore keys (Checking).
// Convert back to space keys (Checking) to match account names used everywhere else.
// Keys ending in _base are the computed-at-reconciliation-time values used for delta correction;
// they are collected into a nested _bases object keyed by account name.
function normalizeAuditKeys(raw) {
  const result = {};
  for (const [mk, accounts] of Object.entries(raw || {})) {
    result[mk] = {};
    for (const [key, val] of Object.entries(accounts)) {
      if (key.endsWith('_base')) {
        if (!result[mk]._bases) result[mk]._bases = {};
        const accountKey = key.slice(0, -5); // 'Checking_base' → 'Checking'
        result[mk]._bases[accountKey.replace(/_/g, ' ')] = val;
      } else {
        result[mk][key.replace(/_/g, ' ')] = val;
      }
    }
  }
  return result;
}

function calculatePaycheckBudgetLeft(paychecks = [], transfers = []) {
  const paycheckLeft = round2(
    (paychecks || []).reduce((sum, paycheck) => sum + (paycheck.allocationResult?.unallocated || 0), 0)
  );

  const transferDelta = round2(
    (transfers || []).reduce((sum, transfer) => {
      if (transfer.type === 'investing_deposit' && transfer.note === 'Paycheck allocation') {
        return sum;
      }
      const fromBudgetLeft = transfer.fromBucket === 'Budget Left';
      const toBudgetLeft = transfer.toBucket === 'Budget Left';
      if (fromBudgetLeft && !toBudgetLeft) return sum - (transfer.amount || 0);
      if (toBudgetLeft && !fromBudgetLeft) return sum + (transfer.amount || 0);
      return sum;
    }, 0)
  );

  return round2(paycheckLeft + transferDelta);
}

export function useMonthData(monthKey, dataUid) {
  const [state, setState] = useState({ loading: true, error: null });

  const fetchAndProcess = useCallback(async () => {
    if (!dataUid || !monthKey) return null;

    const [initialSettings, allYearExpenses, allYearPaychecks, rawAudit, initialBuckets, transfers] =
      await Promise.all([
        getSettings(dataUid),
        getExpensesByYear(dataUid, APP_YEAR),
        getPaychecksByYear(dataUid, APP_YEAR),
        getAllAuditBalances(dataUid),
        getSavingsBuckets(dataUid),
        getAllTransfers(dataUid),
      ]);

    let settings = initialSettings;
    let rawBuckets = initialBuckets;
    const legacyHousingBucket = (rawBuckets || []).find((bucket) => bucket.id === LEGACY_HOUSING_BUCKET_ID);
    if (legacyHousingBucket) {
      const migrationMonthKey = new Date().toISOString().slice(0, 7);
      const currentHousingOverride = settings?.monthlyBudgetOverrides?.[migrationMonthKey]?.[HOUSING_SAVINGS_CATEGORY] || 0;
      const legacyHousingBalance = round2(legacyHousingBucket.balance || 0);

      await Promise.all([
        legacyHousingBalance !== 0
          ? saveMonthlyBudgetOverride(
              dataUid,
              migrationMonthKey,
              HOUSING_SAVINGS_CATEGORY,
              round2(currentHousingOverride + legacyHousingBalance)
            )
          : Promise.resolve(),
        deleteSavingsBucket(dataUid, LEGACY_HOUSING_BUCKET_ID),
      ]);

      [settings, rawBuckets] = await Promise.all([
        getSettings(dataUid),
        getSavingsBuckets(dataUid),
      ]);
    }

    const auditBalances   = normalizeAuditKeys(rawAudit);
    const expenses        = allYearExpenses.filter(e => e.monthKey === monthKey);
    const paychecks       = allYearPaychecks.filter(p => p.monthKey === monthKey);
    const fixedPayments   = expenses.filter((expense) => isFixedPaymentExpense(expense));
    const monthTransfers  = (transfers || []).filter((transfer) => transfer.monthKey === monthKey);
    const savingsBuckets  = [...(rawBuckets || [])]
      .filter((bucket) => bucket.id !== LEGACY_HOUSING_BUCKET_ID)
      .sort((a, b) => a.priority - b.priority);

    const categoryBudgets     = normalizeCategoryBudgets(settings?.categoryBudgets || {});
    const personalAllocations = settings?.personalAllocations || {};
    const baseFixedExpenses   = settings?.fixedExpenses || [];
    const fixedExpenses       = mergeFixedExpensesForMonth(
      monthKey,
      baseFixedExpenses,
      settings?.annualFixedExpenses || [],
      settings?.fixedExpenseAmountOverrides || {}
    );
    const openingBalances     = settings?.openingBalances     || {};
    const budgetStartMonthKey = settings?.budgetStartMonthKey || null;
    const monthlyBudgetOverrides = settings?.monthlyBudgetOverrides || {};
    const investingBalance    = settings?.investingBalance    ?? 0;
    const trackedExternalBalances = Object.fromEntries(
      TRACKED_EXTERNAL_ACCOUNT_FLOWS.map((flow) => [
        flow.actualAccountName,
        calculateTransferBackedAccountBalance(
          flow.actualAccountName,
          settings?.openingBalances?.[flow.actualAccountName] || 0,
          transfers || [],
          auditBalances,
          monthKey
        ),
      ])
    );
    const trackedExternalFlows = TRACKED_EXTERNAL_ACCOUNT_FLOWS.map((flow) => ({
      ...flow,
      virtualBalance: round2(
        getTrackedExternalSourceBalance(flow, {
          investingBalance,
          savingsBuckets,
        })
      ),
      actualBalance: round2(trackedExternalBalances[flow.actualAccountName] || 0),
    }));
    const investingActualBalance = trackedExternalBalances[TRACKED_EXTERNAL_ACCOUNT_FLOWS.find(f => f.id === 'investing')?.actualAccountName] || 0;
    const rollover            = calculateRollover(
      monthKey, categoryBudgets,
      allYearExpenses, fixedExpenses,
      budgetStartMonthKey, monthlyBudgetOverrides
    );
    const effectiveBudgets    = getMonthlyDisplayBudgets(
      monthKey, categoryBudgets, monthlyBudgetOverrides
    );
    const emergencyFundTarget = calculateEmergencyFundTarget(baseFixedExpenses, categoryBudgets);
    const categoryEndingBalances = calculateCategoryEndBalances({
      monthKey,
      categoryBudgets,
      allExpenses: allYearExpenses,
      fixedExpenses,
      budgetStartMonthKey,
      monthlyBudgetOverrides,
    });
    const fixedReserveBreakdown = calculateFixedReserveBreakdown(fixedExpenses, paychecks, fixedPayments);
    const fixedReserve = fixedReserveBreakdown.reserved;
    const virtualSystemTotalBase = calculateVirtualSystemTotal({
      monthKey,
      openingBalances,
      allPaychecks: allYearPaychecks,
      allExpenses: allYearExpenses,
    });
    const CheckingWithoutAudit = calculateAccountBalance(
      'Checking',
      openingBalances['Checking'] || 0,
      allYearPaychecks,
      allYearExpenses,
      {},
      monthKey
    );
    const SavingsWithoutAudit = calculateAccountBalance(
      'Savings',
      openingBalances['Savings'] || 0,
      allYearPaychecks,
      allYearExpenses,
      {},
      monthKey
    );
    const CheckingWithAudit = calculateAccountBalance(
      'Checking',
      openingBalances['Checking'] || 0,
      allYearPaychecks,
      allYearExpenses,
      auditBalances,
      monthKey
    );
    const SavingsWithAudit = calculateAccountBalance(
      'Savings',
      openingBalances['Savings'] || 0,
      allYearPaychecks,
      allYearExpenses,
      auditBalances,
      monthKey
    );
    const moneyAccountAuditDelta = round2(
      (CheckingWithAudit - CheckingWithoutAudit) + (SavingsWithAudit - SavingsWithoutAudit)
    );
    const virtualSystemTotal = round2(virtualSystemTotalBase + moneyAccountAuditDelta);
    const virtualSavingsBuckets = (savingsBuckets || []).filter((bucket) => bucket.id !== 'investing');
    const displaySavingsBuckets = virtualSavingsBuckets.filter((bucket) => !isTrackedExternalSourceBucket(bucket.id));
    const budgetLeftFlow = round2(calculatePaycheckBudgetLeft(paychecks, monthTransfers) - (fixedReserveBreakdown.shortfall || 0));
    const budgetLeft = calculateVirtualBudgetLeft({
      virtualSystemTotal,
      categoryBalances: categoryEndingBalances,
      savingsBuckets: virtualSavingsBuckets,
      investingBalance,
      fixedReserve,
    });

    return {
      settings, allYearExpenses, allYearPaychecks,
      expenses, paychecks, fixedPayments,
      transfers: monthTransfers,
      allTransfers: transfers || [],
      auditBalances, savingsBuckets,
      rollover, effectiveBudgets,
      categoryBudgets, personalAllocations,
      fixedExpenses, openingBalances,
      emergencyFundTarget,
      budgetStartMonthKey,
      monthlyBudgetOverrides,
      investingBalance,
      trackedExternalBalances,
      trackedExternalFlows,
      americanFundsBalance: investingActualBalance,
      fixedReserve,
      virtualCategoryBalances: categoryEndingBalances,
      virtualSavingsBuckets,
      displaySavingsBuckets,
      virtualSystemTotal,
      budgetLeftFlow,
      budgetLeft,
    };
  }, [dataUid, monthKey]);

  const load = useCallback(async () => {
    setState(s => ({ ...s, loading: true, error: null }));
    try {
      const data = await fetchAndProcess();
      if (!data) {
        setState({ loading: false, error: null });
        return;
      }
      setState({ loading: false, error: null, ...data });
    } catch (err) {
      console.error('useMonthData:', err);
      setState(s => ({ ...s, loading: false, error: err.message }));
    }
  }, [fetchAndProcess]);

  useEffect(() => {
    let cancelled = false;
    setState(s => ({ ...s, loading: true, error: null }));
    fetchAndProcess()
      .then((data) => {
        if (cancelled) return;
        if (!data) {
          setState({ loading: false, error: null });
          return;
        }
        setState({ loading: false, error: null, ...data });
      })
      .catch((err) => {
        console.error('useMonthData:', err);
        if (!cancelled) setState(s => ({ ...s, loading: false, error: err.message }));
      });
    return () => { cancelled = true; };
  }, [fetchAndProcess]);

  return { ...state, reload: load };
}

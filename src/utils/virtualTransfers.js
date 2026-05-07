import { round2 } from './budgetMath.js';
import { getTrackedExternalFlowBySource } from './trackedExternalAccounts.js';
import {
  addExpense,
  addTransfer,
  getAuditBalance,
  saveMonthlyBudgetOverride,
  setAuditBalance,
  updateBucketBalance,
  updateInvestingBalance,
} from './firestore.js';

function todayStr() {
  return new Date().toISOString().slice(0, 10);
}

function auditFieldKey(accountName) {
  return String(accountName || '').replace(/ /g, '_');
}

function readMonthAuditBalance(monthAudit, accountName) {
  if (!monthAudit || !accountName) return null;
  const value = monthAudit[auditFieldKey(accountName)];
  if (typeof value === 'number') return value;
  return null;
}

export async function moveVirtualBalanceToTrackedAccount({
  dataUid,
  monthKey,
  sourceType,
  sourceId,
  amount,
  sourceBalance = 0,
  actualBalance = 0,
  note = '',
}) {
  const flow = getTrackedExternalFlowBySource(sourceType, sourceId);
  if (!flow) {
    throw new Error(`Unknown tracked external flow: ${sourceType}:${sourceId}`);
  }

  const transferAmount = round2(amount || 0);
  if (transferAmount <= 0) return;

  if (flow.sourceType === 'investing') {
    await updateInvestingBalance(dataUid, round2(Math.max(0, (sourceBalance || 0) - transferAmount)));
  }

  if (flow.sourceType === 'bucket') {
    await updateBucketBalance(dataUid, flow.sourceId, round2(Math.max(0, (sourceBalance || 0) - transferAmount)));
  }

  await addExpense(dataUid, {
    date: todayStr(),
    description: flow.transferDescription,
    category: null,
    account: 'Checking',
    amount: transferAmount,
    notes: note || flow.transferExpenseNote,
    monthKey,
    isFixed: false,
    type: flow.transferExpenseType,
  });

  await addTransfer(dataUid, {
    fromBucket: flow.sourceName,
    toBucket: flow.actualAccountName,
    amount: transferAmount,
    note: note || flow.transferLogNote,
    monthKey,
    type: flow.transferLogType,
    fromBalanceBefore: round2(sourceBalance || 0),
    fromBalanceAfter: round2(Math.max(0, (sourceBalance || 0) - transferAmount)),
    toBalanceBefore: round2(actualBalance || 0),
    toBalanceAfter: round2((actualBalance || 0) + transferAmount),
  });

  const monthAudit = await getAuditBalance(dataUid, monthKey);
  if (!monthAudit) return;

  const CheckingAuditBalance = readMonthAuditBalance(monthAudit, 'Checking');
  const trackedActualAuditBalance = readMonthAuditBalance(monthAudit, flow.actualAccountName);
  const auditUpdates = [];

  if (CheckingAuditBalance != null) {
    auditUpdates.push(
      setAuditBalance(
        dataUid,
        monthKey,
        'Checking',
        round2(CheckingAuditBalance - transferAmount)
      )
    );
  }

  if (trackedActualAuditBalance != null) {
    auditUpdates.push(
      setAuditBalance(
        dataUid,
        monthKey,
        flow.actualAccountName,
        round2(trackedActualAuditBalance + transferAmount)
      )
    );
  }

  if (auditUpdates.length > 0) {
    await Promise.all(auditUpdates);
  }
}

export async function moveInvestingToAmericanFunds({
  dataUid,
  monthKey,
  amount,
  investingBalance = 0,
  americanFundsBalance = 0,
  note = '',
}) {
  return moveVirtualBalanceToTrackedAccount({
    dataUid,
    monthKey,
    sourceType: 'investing',
    sourceId: 'investing',
    amount,
    sourceBalance: investingBalance,
    actualBalance: americanFundsBalance,
    note,
  });
}

export async function applyVirtualTransfer({
  dataUid,
  monthKey,
  fromType,
  fromId,
  fromName,
  toType,
  toId,
  toName,
  amount,
  note = '',
  currentOverrides = {},
  categoryBalances = {},
  savingsBuckets = [],
  investingBalance = 0,
  budgetLeft = 0,
}) {
  const transferAmount = round2(amount || 0);
  if (transferAmount <= 0) return;
  let fromBalanceBefore = null;
  let fromBalanceAfter = null;
  let toBalanceBefore = null;
  let toBalanceAfter = null;

  if (fromType === 'category') {
    fromBalanceBefore = round2(categoryBalances[fromId] || 0);
    fromBalanceAfter = round2(fromBalanceBefore - transferAmount);
    const nextFromAmount = round2((currentOverrides[fromId] || 0) - transferAmount);
    await saveMonthlyBudgetOverride(dataUid, monthKey, fromId, nextFromAmount);
  }

  if (fromType === 'bucket') {
    const fromBucket = (savingsBuckets || []).find((bucket) => bucket.id === fromId);
    if (fromBucket) {
      fromBalanceBefore = round2(fromBucket.balance || 0);
      fromBalanceAfter = round2(Math.max(0, (fromBucket.balance || 0) - transferAmount));
      await updateBucketBalance(dataUid, fromId, fromBalanceAfter);
    }
  }

  if (fromType === 'investing') {
    fromBalanceBefore = round2(investingBalance || 0);
    fromBalanceAfter = round2(Math.max(0, (investingBalance || 0) - transferAmount));
    await updateInvestingBalance(dataUid, fromBalanceAfter);
  }

  if (fromType === 'budgetLeft') {
    fromBalanceBefore = round2(budgetLeft || 0);
    fromBalanceAfter = round2((budgetLeft || 0) - transferAmount);
  }

  if (toType === 'category') {
    toBalanceBefore = round2(categoryBalances[toId] || 0);
    toBalanceAfter = round2(toBalanceBefore + transferAmount);
    const nextToAmount = round2((currentOverrides[toId] || 0) + transferAmount);
    await saveMonthlyBudgetOverride(dataUid, monthKey, toId, nextToAmount);
  }

  if (toType === 'bucket') {
    const toBucket = (savingsBuckets || []).find((bucket) => bucket.id === toId);
    if (toBucket) {
      toBalanceBefore = round2(toBucket.balance || 0);
      toBalanceAfter = round2((toBucket.balance || 0) + transferAmount);
      await updateBucketBalance(dataUid, toId, round2((toBucket.balance || 0) + transferAmount));
    }
  }

  if (toType === 'investing') {
    toBalanceBefore = round2(investingBalance || 0);
    toBalanceAfter = round2((investingBalance || 0) + transferAmount);
    await updateInvestingBalance(dataUid, round2((investingBalance || 0) + transferAmount));
  }

  if (toType === 'budgetLeft') {
    toBalanceBefore = round2(budgetLeft || 0);
    toBalanceAfter = round2((budgetLeft || 0) + transferAmount);
  }

  await addTransfer(dataUid, {
    fromBucket: fromName,
    toBucket: toName,
    fromType,
    fromId,
    fromName,
    toType,
    toId,
    toName,
    amount: transferAmount,
    note: note || 'Budget transfer',
    monthKey,
    type: fromType === 'investing' || toType === 'investing' ? 'investing_transfer' : 'budget_transfer',
    fromBalanceBefore,
    fromBalanceAfter,
    toBalanceBefore,
    toBalanceAfter,
  });
}

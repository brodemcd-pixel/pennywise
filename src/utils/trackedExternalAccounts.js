import { TRACKED_EXTERNAL_ACCOUNT_FLOWS } from './constants.js';

function sourceKey(sourceType, sourceId) {
  return `${sourceType}:${sourceId}`;
}

const flowBySourceKey = new Map(
  TRACKED_EXTERNAL_ACCOUNT_FLOWS.map((flow) => [sourceKey(flow.sourceType, flow.sourceId), flow])
);

const flowByActualAccountName = new Map(
  TRACKED_EXTERNAL_ACCOUNT_FLOWS.map((flow) => [flow.actualAccountName, flow])
);

const trackedExternalTransferExpenseTypes = new Set(
  TRACKED_EXTERNAL_ACCOUNT_FLOWS.map((flow) => flow.transferExpenseType)
);

const trackedExternalSourceBucketIds = new Set(
  TRACKED_EXTERNAL_ACCOUNT_FLOWS
    .filter((flow) => flow.sourceType === 'bucket')
    .map((flow) => flow.sourceId)
);

export function getTrackedExternalFlowBySource(sourceType, sourceId) {
  return flowBySourceKey.get(sourceKey(sourceType, sourceId)) || null;
}

export function getTrackedExternalFlowByActualAccountName(accountName) {
  return flowByActualAccountName.get(String(accountName || '').trim()) || null;
}

export function getTrackedExternalSourceBalance(flow, { investingBalance = 0, savingsBuckets = [] } = {}) {
  if (!flow) return 0;
  if (flow.sourceType === 'investing') return Number(investingBalance || 0);
  if (flow.sourceType === 'bucket') {
    const bucket = (savingsBuckets || []).find((item) => item.id === flow.sourceId);
    return Number(bucket?.balance || 0);
  }
  return 0;
}

export function isTrackedExternalSourceBucket(bucketId) {
  return trackedExternalSourceBucketIds.has(bucketId);
}

export function isTrackedExternalTransferExpense(expense) {
  return trackedExternalTransferExpenseTypes.has(expense?.type);
}

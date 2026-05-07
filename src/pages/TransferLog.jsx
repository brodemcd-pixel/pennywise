import { useEffect, useState } from 'react';
import { useHousehold } from '../contexts/HouseholdContext.jsx';
import {
  deleteTransfer,
  getAllTransfers,
  getSavingsBuckets,
  getSettings,
  getTransfersByMonth,
} from '../utils/firestore.js';
import { ALL_MONTH_KEYS, MONTH_NAMES } from '../utils/constants.js';
import { fmtAmount } from '../utils/format.js';
import { applyVirtualTransfer } from '../utils/virtualTransfers.js';
import styles from './TransferLog.module.css';

function fmtDate(ts) {
  if (!ts) return '-';
  const date = ts?.toDate ? ts.toDate() : new Date(ts);
  return date.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });
}

function fmtBalance(value) {
  return typeof value === 'number' ? fmtAmount(value) : '-';
}

export default function TransferLog({ monthKey: propMonthKey }) {
  const { dataUid } = useHousehold();
  const [transfers, setTransfers] = useState([]);
  const [loading, setLoading] = useState(true);
  const [filterMonth, setFilterMonth] = useState(propMonthKey || '');
  const [error, setError] = useState(null);
  const [undoingId, setUndoingId] = useState('');

  useEffect(() => {
    setFilterMonth(propMonthKey || '');
  }, [propMonthKey]);

  useEffect(() => {
    if (!dataUid) return undefined;

    let cancelled = false;
    setLoading(true);
    setError(null);

    const loader = filterMonth
      ? getTransfersByMonth(dataUid, filterMonth)
      : getAllTransfers(dataUid);

    loader
      .then((data) => {
        if (!cancelled) setTransfers(data);
      })
      .catch((err) => {
        if (!cancelled) setError(err.message);
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });

    return () => { cancelled = true; };
  }, [dataUid, filterMonth]);

  async function handleUndo(transfer) {
    if (!dataUid || !transfer?.id || undoingId) return;
    if (!transfer.fromType || !transfer.toType) {
      window.alert('Undo is only available for newer transfers.');
      return;
    }

    const confirmed = window.confirm(
      `Undo transfer of ${fmtAmount(transfer.amount)} from ${transfer.fromName || transfer.fromBucket} to ${transfer.toName || transfer.toBucket}?`
    );
    if (!confirmed) return;

    try {
      setUndoingId(transfer.id);
      const [settings, savingsBuckets] = await Promise.all([
        getSettings(dataUid),
        getSavingsBuckets(dataUid),
      ]);
      const currentOverrides = settings?.monthlyBudgetOverrides?.[transfer.monthKey] || {};

      await applyVirtualTransfer({
        dataUid,
        monthKey: transfer.monthKey,
        fromType: transfer.toType,
        fromId: transfer.toId,
        fromName: transfer.toName || transfer.toBucket,
        toType: transfer.fromType,
        toId: transfer.fromId,
        toName: transfer.fromName || transfer.fromBucket,
        amount: transfer.amount,
        note: `Undo: ${transfer.note || 'Budget transfer'}`,
        currentOverrides,
        categoryBalances: currentOverrides,
        savingsBuckets,
        investingBalance: settings?.investingBalance || 0,
        budgetLeft: settings?.budgetLeft || 0,
      });

      await deleteTransfer(dataUid, transfer.id);
      setTransfers((prev) => prev.filter((item) => item.id !== transfer.id));
    } catch (err) {
      console.error('Transfer undo error:', err);
      window.alert('Could not undo that transfer. Please try again.');
    } finally {
      setUndoingId('');
    }
  }

  return (
    <div className={styles.page}>
      <div className={styles.headerRow}>
        <h1 className={styles.title}>Transfer Log</h1>
        <select
          className={styles.monthFilter}
          value={filterMonth}
          onChange={(e) => setFilterMonth(e.target.value)}
        >
          <option value="">All Months</option>
          {ALL_MONTH_KEYS.map((monthKey, index) => (
            <option key={monthKey} value={monthKey}>{MONTH_NAMES[index]}</option>
          ))}
        </select>
      </div>

      {loading ? (
        <div className={styles.spinner}><div className={styles.spinnerRing} /></div>
      ) : error ? (
        <p className={styles.empty}>Error loading transfers: {error}</p>
      ) : transfers.length === 0 ? (
        <p className={styles.empty}>No transfers{filterMonth ? ' this month' : ''} yet.</p>
      ) : (
        <div className={styles.tableWrapper}>
          <table className={styles.table}>
            <thead>
              <tr>
                <th className={styles.th}>Date</th>
                <th className={styles.th}>From</th>
                <th className={styles.th}>To</th>
                <th className={styles.th}>Amount</th>
                <th className={styles.th}>From Before</th>
                <th className={styles.th}>From After</th>
                <th className={styles.th}>To Before</th>
                <th className={styles.th}>To After</th>
                <th className={styles.th}>Note</th>
                <th className={styles.th}>Action</th>
              </tr>
            </thead>
            <tbody>
              {transfers.map((transfer) => (
                <tr key={transfer.id} className={styles.tr}>
                  <td className={styles.td}>{fmtDate(transfer.date)}</td>
                  <td className={styles.td}>{transfer.fromBucket || transfer.fromName || '-'}</td>
                  <td className={styles.td}>{transfer.toBucket || transfer.toName || '-'}</td>
                  <td className={`${styles.td} ${styles.amount}`}>{fmtAmount(transfer.amount)}</td>
                  <td className={`${styles.td} ${styles.amount}`}>{fmtBalance(transfer.fromBalanceBefore)}</td>
                  <td className={`${styles.td} ${styles.amount}`}>{fmtBalance(transfer.fromBalanceAfter)}</td>
                  <td className={`${styles.td} ${styles.amount}`}>{fmtBalance(transfer.toBalanceBefore)}</td>
                  <td className={`${styles.td} ${styles.amount}`}>{fmtBalance(transfer.toBalanceAfter)}</td>
                  <td className={`${styles.td} ${styles.note}`}>{transfer.note || '-'}</td>
                  <td className={styles.td}>
                    <button
                      type="button"
                      className={styles.undoBtn}
                      disabled={!transfer.fromType || !transfer.toType || undoingId === transfer.id}
                      onClick={() => handleUndo(transfer)}
                    >
                      {undoingId === transfer.id ? 'Undoing...' : 'Undo'}
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}

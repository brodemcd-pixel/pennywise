import { useState } from 'react';
import styles from './AccountBalance.module.css';

function fmt(n) {
  const abs = Math.abs(n ?? 0);
  const str = abs.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  return (n ?? 0) < 0 ? `-$${str}` : `$${str}`;
}

export default function AccountBalance({
  name,
  balance,
  auditBalance,
  hasTransactions,
  onAuditSave,
  onAuditRecalculate,
}) {
  const [editing, setEditing] = useState(false);
  const [inputVal, setInputVal] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  const displayBalance = balance;
  const isOverridden = auditBalance != null;
  const showNoBaseWarning = !isOverridden && !hasTransactions && balance === 0;
  const iconLabel = name === 'Savings' ? 'Savings' : 'Bank';

  function startEdit() {
    setInputVal(String(displayBalance ?? ''));
    setError('');
    setEditing(true);
  }

  function cancelEdit() {
    setEditing(false);
    setInputVal('');
    setError('');
  }

  async function handleSave() {
    const parsed = parseFloat(inputVal.replace(/[$,]/g, ''));
    if (isNaN(parsed)) {
      setError('Enter a valid balance.');
      return;
    }
    setSaving(true);
    setError('');
    try {
      await onAuditSave(name, parsed);
      setEditing(false);
    } catch (err) {
      console.error('Account balance save error:', err);
      setError('Could not save that balance. Please try again.');
    } finally {
      setSaving(false);
    }
  }

  async function handleRecalculate() {
    if (!onAuditRecalculate) return;
    setSaving(true);
    setError('');
    try {
      await onAuditRecalculate(name, isOverridden);
      setEditing(false);
    } catch (err) {
      console.error('Account balance recalculate error:', err);
      setError('Could not recalculate that balance. Please try again.');
    } finally {
      setSaving(false);
    }
  }

  function handleKeyDown(e) {
    if (e.key === 'Enter') handleSave();
    if (e.key === 'Escape') cancelEdit();
  }

  return (
    <div className={styles.card}>
      <div className={styles.header}>
        <span className={styles.icon}>{iconLabel}</span>
        <div className={styles.meta}>
          <span className={styles.name}>{name}</span>
          {isOverridden && <span className={styles.auditBadge}>Audit override</span>}
        </div>
      </div>

      <div className={styles.balanceRow}>
        <span className={`${styles.balance} ${displayBalance < 0 ? styles.negative : ''}`}>
          {fmt(displayBalance)}
        </span>
      </div>

      {!editing && (
        <div className={styles.actionsRow}>
          <button className={styles.auditBtn} onClick={startEdit} title="Enter actual balance">
            Reconcile
          </button>
          <button
            className={styles.recalculateBtn}
            onClick={handleRecalculate}
            disabled={saving}
            title={isOverridden ? 'Clear the override and recompute from transactions' : 'Refresh the computed balance from transactions'}
          >
            {saving ? '...' : 'Recalculate'}
          </button>
        </div>
      )}

      {showNoBaseWarning ? (
        <p className={styles.warning}>Set opening balance in Settings for accurate totals.</p>
      ) : (isOverridden ? (
        <p className={styles.hint}>Reconciled — new transactions still adjust this balance. Recalculate removes the correction.</p>
      ) : (balance != null && (
        <p className={styles.hint}>Computed from transactions</p>
      )))}

      {editing && (
        <div className={styles.auditRow}>
          <span className={styles.dollarSign}>$</span>
          <input
            className={styles.auditInput}
            type="number"
            step="0.01"
            value={inputVal}
            onChange={(e) => { setInputVal(e.target.value); setError(''); }}
            onKeyDown={handleKeyDown}
            autoFocus
            disabled={saving}
            placeholder="0.00"
          />
          <button className={styles.saveBtn} onClick={handleSave} disabled={saving}>
            {saving ? '...' : 'Save'}
          </button>
          <button className={styles.cancelBtn} onClick={cancelEdit} disabled={saving}>
            Cancel
          </button>
        </div>
      )}

      {error && <p className={styles.warning} role="alert">{error}</p>}
    </div>
  );
}

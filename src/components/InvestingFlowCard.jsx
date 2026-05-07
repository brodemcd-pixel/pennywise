import { useState } from 'react';
import styles from './InvestingFlowCard.module.css';

function fmt(n) {
  const abs = Math.abs(n ?? 0);
  const str = abs.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  return (n ?? 0) < 0 ? `-$${str}` : `$${str}`;
}

export default function InvestingFlowCard({
  title = 'Transfer Flow',
  subtitle = 'Move earmarked dollars into the real account only when the transfer happens.',
  virtualLabel = 'Virtual',
  virtualBalance = 0,
  virtualHint = 'Virtual and still sitting in Checking',
  actualLabel = 'Tracked Account',
  actualBalance = 0,
  actualAuditBalance = null,
  hasActualActivity = false,
  onTransferVirtual,
  onMoveToActual,
  onActualAuditSave,
  onActualRecalculate,
}) {
  const [editing, setEditing] = useState(false);
  const [inputVal, setInputVal] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  const displayActualBalance = actualAuditBalance ?? actualBalance;
  const isOverridden = actualAuditBalance != null;

  function startEdit() {
    setInputVal(String(displayActualBalance ?? ''));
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
    if (Number.isNaN(parsed)) {
      setError('Enter a valid balance.');
      return;
    }

    setSaving(true);
    setError('');
    try {
      await onActualAuditSave(parsed);
      setEditing(false);
    } catch (err) {
      console.error(`${actualLabel} reconcile error:`, err);
      setError('Could not save that balance. Please try again.');
    } finally {
      setSaving(false);
    }
  }

  async function handleRecalculate() {
    setSaving(true);
    setError('');
    try {
      await onActualRecalculate(isOverridden);
      setEditing(false);
    } catch (err) {
      console.error(`${actualLabel} recalculate error:`, err);
      setError('Could not recalculate that balance. Please try again.');
    } finally {
      setSaving(false);
    }
  }

  function handleKeyDown(event) {
    if (event.key === 'Enter') handleSave();
    if (event.key === 'Escape') cancelEdit();
  }

  const moveDisabled = saving || (virtualBalance ?? 0) <= 0;

  return (
    <div className={styles.card}>
      <div className={styles.header}>
        <span className={styles.title}>{title}</span>
        <span className={styles.subtitle}>{subtitle}</span>
      </div>

      <div className={styles.flowRow}>
        <div className={styles.bucket}>
          <div className={styles.bucketHeader}>
            <span className={styles.bucketLabel}>{virtualLabel}</span>
          </div>
          <span className={styles.bucketValue}>{fmt(virtualBalance)}</span>
          <span className={styles.bucketHint}>{virtualHint}</span>
          <button type="button" className={styles.secondaryBtn} onClick={onTransferVirtual}>
            Transfer
          </button>
        </div>

        <button
          type="button"
          className={styles.moveBtn}
          onClick={onMoveToActual}
          disabled={moveDisabled}
          title={moveDisabled ? `No ${virtualLabel.toLowerCase()} cash is waiting to move` : `Move the full ${virtualLabel.toLowerCase()} balance into ${actualLabel}`}
        >
          →
        </button>

        <div className={styles.bucket}>
          <div className={styles.bucketHeader}>
            <span className={styles.bucketLabel}>{actualLabel}</span>
            {isOverridden && <span className={styles.auditBadge}>Audit override</span>}
          </div>
          <span className={styles.bucketValue}>{fmt(displayActualBalance)}</span>
          {!editing && (
            <span className={styles.bucketHint}>
              {isOverridden
                ? 'Using your reconciled balance for this month.'
                : hasActualActivity
                  ? 'Computed from transfers plus any prior reconciliations.'
                  : 'Starts at $0 until you move money or reconcile it.'}
            </span>
          )}

          {!editing ? (
            <div className={styles.actionsRow}>
              <button type="button" className={styles.primaryBtn} onClick={startEdit}>
                Reconcile
              </button>
              <button type="button" className={styles.secondaryBtn} onClick={handleRecalculate} disabled={saving}>
                {saving ? '...' : 'Recalculate'}
              </button>
            </div>
          ) : (
            <div className={styles.auditRow}>
              <span className={styles.dollarSign}>$</span>
              <input
                className={styles.auditInput}
                type="number"
                step="0.01"
                value={inputVal}
                onChange={(event) => {
                  setInputVal(event.target.value);
                  setError('');
                }}
                onKeyDown={handleKeyDown}
                autoFocus
                disabled={saving}
                placeholder="0.00"
              />
              <button type="button" className={styles.primaryBtn} onClick={handleSave} disabled={saving}>
                {saving ? '...' : 'Save'}
              </button>
              <button type="button" className={styles.secondaryBtn} onClick={cancelEdit} disabled={saving}>
                Cancel
              </button>
            </div>
          )}

          {error && <p className={styles.error}>{error}</p>}
        </div>
      </div>
    </div>
  );
}

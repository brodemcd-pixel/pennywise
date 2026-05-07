import { useId, useState } from 'react';
import { useDialogA11y } from '../hooks/useDialogA11y.js';
import styles from './SavingsBucket.module.css';

function fmt(n) {
  const abs = Math.abs(n ?? 0);
  const str = abs.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  return (n ?? 0) < 0 ? `-$${str}` : `$${str}`;
}

function pct(balance, target) {
  if (!target || target <= 0) return 0;
  return Math.max(0, Math.min((balance / target) * 100, 100));
}

const PRIORITY_LABELS = {
  1: 'Top priority',
  2: 'Priority 2',
  3: 'Priority 3',
  4: 'Priority 4',
  5: 'Lowest priority',
};

export default function SavingsBucket({
  name,
  priority,
  balance = 0,
  target = null,
  bucketId: _bucketId = null,
  mini = false,
  onEdit = null,
  onTransfer = null,
}) {
  const fillPct = pct(balance, target);
  const hasTarget = target != null && target > 0;
  const isMet = hasTarget && balance >= target;

  const [showEdit, setShowEdit] = useState(false);
  const [editName, setEditName] = useState(name);
  const [editTarget, setEditTarget] = useState(target != null ? String(target) : '');
  const [editBalance, setEditBalance] = useState(String(balance));
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const titleId = useId();

  function openEditor() {
    setEditName(name);
    setEditTarget(target != null ? String(target) : '');
    setEditBalance(String(balance));
    setError('');
    setShowEdit(true);
  }

  function closeEditor() {
    if (saving) return;
    setShowEdit(false);
    setError('');
  }

  const dialogRef = useDialogA11y(showEdit, closeEditor);

  async function handleEditSave() {
    setSaving(true);
    setError('');
    try {
      const newTarget = editTarget === '' ? null : parseFloat(editTarget);
      const newBalance = parseFloat(editBalance);

      if (!editName.trim()) {
        setError('Bucket name is required.');
        return;
      }
      if (editTarget !== '' && (Number.isNaN(newTarget) || newTarget < 0)) {
        setError('Enter a valid target amount or leave it blank.');
        return;
      }
      if (Number.isNaN(newBalance)) {
        setError('Enter a valid current balance.');
        return;
      }

      if (onEdit) {
        await onEdit({
          name: editName.trim(),
          target: newTarget,
          balance: newBalance,
        });
      }
      setShowEdit(false);
    } catch (err) {
      console.error('Savings bucket edit error:', err);
      setError('Could not save this savings bucket. Please try again.');
    } finally {
      setSaving(false);
    }
  }

  return (
    <>
      <div className={`${styles.card} ${mini ? styles.mini : ''}`}>
        <div className={styles.header}>
          <span className={styles.name}>{name}</span>
          <div className={styles.headerRight}>
            {!mini && (
              <span className={styles.priorityBadge}>
                {PRIORITY_LABELS[priority] ?? `Priority ${priority}`}
              </span>
            )}
            {isMet && <span className={styles.metBadge}>Target met</span>}
            {onTransfer && !mini && (
              <button
                className={styles.transferBtn}
                onClick={onTransfer}
                title="Transfer funds"
                aria-label={`Transfer funds for ${name}`}
              >
                Transfer
              </button>
            )}
            {onEdit && (
              <button
                className={styles.pencilBtn}
                onClick={openEditor}
                title="Edit bucket"
                aria-label="Edit savings bucket"
              >
                Edit
              </button>
            )}
          </div>
        </div>

        <div className={styles.balanceRow}>
          <span className={`${styles.balance} ${balance < 0 ? styles.negative : ''}`}>{fmt(balance)}</span>
          {hasTarget && <span className={styles.target}>of {fmt(target)}</span>}
          {!hasTarget && !mini && <span className={styles.noTarget}>No target set</span>}
        </div>

        {hasTarget ? (
          <>
            <div className={styles.track}>
              <div
                className={`${styles.fill} ${isMet ? styles.met : ''}`}
                style={{ width: `${fillPct}%` }}
              />
            </div>
            {!mini && <p className={styles.pctLabel}>{fillPct.toFixed(1)}% funded</p>}
          </>
        ) : !mini && (
          <div className={`${styles.track} ${styles.trackEmpty}`} />
        )}
      </div>

      {showEdit && (
        <div className={styles.modalOverlay} onClick={(e) => e.target === e.currentTarget && closeEditor()}>
          <div
            ref={dialogRef}
            className={styles.modal}
            role="dialog"
            aria-modal="true"
            aria-labelledby={titleId}
            tabIndex={-1}
          >
            <div className={styles.modalHeader}>
              <h3 id={titleId} className={styles.modalTitle}>Edit Savings Bucket</h3>
              <button className={styles.modalClose} onClick={closeEditor} aria-label="Close">X</button>
            </div>

            <div className={styles.modalBody}>
              <div className={styles.modalField}>
                <label className={styles.modalLabel}>Bucket Name</label>
                <input
                  className={styles.modalInput}
                  type="text"
                  value={editName}
                  onChange={(e) => { setEditName(e.target.value); setError(''); }}
                  disabled={saving}
                  placeholder="e.g. Emergency Fund"
                />
              </div>

              <div className={styles.modalField}>
                <label className={styles.modalLabel}>Target Amount <span className={styles.optional}>(leave blank for no cap)</span></label>
                <div className={styles.amountRow}>
                  <span className={styles.dollar}>$</span>
                  <input
                    className={styles.modalInput}
                    type="number"
                    step="0.01"
                    min="0"
                    value={editTarget}
                    onChange={(e) => { setEditTarget(e.target.value); setError(''); }}
                    disabled={saving}
                    placeholder="No target"
                  />
                </div>
              </div>

              <div className={styles.modalField}>
                <label className={styles.modalLabel}>Current Balance <span className={styles.optional}>(manual correction)</span></label>
                <div className={styles.amountRow}>
                  <span className={styles.dollar}>$</span>
                  <input
                    className={styles.modalInput}
                    type="number"
                    step="0.01"
                    min="0"
                    value={editBalance}
                    onChange={(e) => { setEditBalance(e.target.value); setError(''); }}
                    disabled={saving}
                    placeholder="0.00"
                  />
                </div>
              </div>

              {error && <p className={styles.error} role="alert">{error}</p>}
            </div>

            <div className={styles.modalActions}>
              <button className={styles.modalCancel} onClick={closeEditor} disabled={saving}>
                Cancel
              </button>
              <button className={styles.modalSave} onClick={handleEditSave} disabled={saving}>
                {saving ? 'Saving...' : 'Save'}
              </button>
            </div>
          </div>
        </div>
      )}
    </>
  );
}

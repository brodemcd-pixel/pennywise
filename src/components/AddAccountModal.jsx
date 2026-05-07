import { useId, useState } from 'react';
import { useDialogA11y } from '../hooks/useDialogA11y.js';
import styles from './AddAccountModal.module.css';

export default function AddAccountModal({
  open,
  onSave,
  onClose,
}) {
  const [name, setName] = useState('');
  const [type, setType] = useState('money_account');
  const [target, setTarget] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const titleId = useId();

  function reset() {
    setName('');
    setType('money_account');
    setTarget('');
    setError('');
  }

  function handleClose() {
    reset();
    onClose();
  }

  const dialogRef = useDialogA11y(open, handleClose);

  async function handleSave() {
    if (!name.trim()) {
      setError('Enter an account name.');
      return;
    }

    setSaving(true);
    try {
      const targetVal = type === 'savings_bucket' && target !== ''
        ? parseFloat(target)
        : null;
      await onSave({ type, name: name.trim(), target: isNaN(targetVal) ? null : targetVal });
      reset();
      onClose();
    } catch (err) {
      console.error('AddAccountModal save error:', err);
      setError('Something went wrong. Please try again.');
    } finally {
      setSaving(false);
    }
  }

  if (!open) return null;

  return (
    <div className={styles.overlay} onClick={(e) => { if (e.target === e.currentTarget) handleClose(); }}>
      <div
        ref={dialogRef}
        className={styles.sheet}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        tabIndex={-1}
      >
        <div className={styles.header}>
          <h2 id={titleId} className={styles.title}>Add Account</h2>
          <button className={styles.closeBtn} onClick={handleClose} type="button" aria-label="Close">X</button>
        </div>

        <div className={styles.body}>
          <div className={styles.field}>
            <label className={styles.label}>Account Type</label>
            <select
              className={styles.select}
              value={type}
              onChange={(e) => setType(e.target.value)}
              disabled={saving}
            >
              <option value="money_account">Money Account</option>
              <option value="credit_card">Credit Card</option>
              <option value="savings_bucket">Savings Bucket</option>
            </select>
          </div>

          <div className={styles.field}>
            <label className={styles.label}>Account Name</label>
            <input
              className={styles.input}
              type="text"
              value={name}
              onChange={(e) => { setName(e.target.value); setError(''); }}
              placeholder={
                type === 'money_account' ? 'e.g. Ally Savings'
                  : type === 'credit_card' ? 'e.g. Amex Platinum'
                    : 'e.g. Vacation Fund'
              }
              disabled={saving}
              autoFocus
            />
          </div>

          {type === 'savings_bucket' && (
            <div className={styles.field}>
              <label className={styles.label}>Target Amount <span className={styles.optional}>(optional)</span></label>
              <div className={styles.amountRow}>
                <span className={styles.dollar}>$</span>
                <input
                  className={styles.input}
                  type="number"
                  step="0.01"
                  min="0"
                  value={target}
                  onChange={(e) => setTarget(e.target.value)}
                  placeholder="0.00"
                  disabled={saving}
                />
              </div>
            </div>
          )}

          {error && <p className={styles.error} role="alert">{error}</p>}
        </div>

        <div className={styles.actions}>
          <button className={styles.cancelBtn} onClick={handleClose} disabled={saving}>
            Cancel
          </button>
          <button className={styles.saveBtn} onClick={handleSave} disabled={saving || !name.trim()}>
            {saving ? 'Adding...' : 'Add Account'}
          </button>
        </div>
      </div>
    </div>
  );
}

import { useEffect, useId, useState } from 'react';
import { useDialogA11y } from '../hooks/useDialogA11y.js';
import styles from './TransferModal.module.css';

function fmt(n) {
  const abs = Math.abs(n ?? 0);
  const str = abs.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  return (n ?? 0) < 0 ? `-$${str}` : `$${str}`;
}

function truncateToCents(value) {
  if (!Number.isFinite(value)) return NaN;
  const MONEY_EPSILON = 1e-8;
  const sign = value < 0 ? -1 : 1;
  const abs = Math.abs(value);
  const cents = Math.trunc((abs + MONEY_EPSILON) * 100);
  return sign * (cents / 100);
}

export default function TransferModal({
  open,
  monthKey,
  categories = [],
  savingsBuckets = [],
  investingBalance = 0,
  budgetLeft = 0,
  includeSavingsBuckets = true,
  includeInvesting = true,
  includeBudgetLeft = true,
  defaultFrom = null,
  onConfirm,
  onClose,
}) {
  const [from, setFrom] = useState(defaultFrom || '');
  const [to, setTo] = useState('');
  const [amount, setAmount] = useState('');
  const [note, setNote] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const titleId = useId();
  const dialogRef = useDialogA11y(open, onClose);

  useEffect(() => {
    if (!open) return;
    setFrom(defaultFrom || '');
    setTo('');
    setAmount('');
    setNote('');
    setError('');
  }, [open, defaultFrom]);

  if (!open) return null;

  function buildOptions() {
    const options = [];
    if (categories.length > 0) {
      options.push({
        group: 'Spending Categories',
        items: categories.map((category) => ({
          id: `cat:${category.name}`,
          label: category.name,
          balance: category.available,
        })),
      });
    }
    if (includeSavingsBuckets && savingsBuckets.length > 0) {
      options.push({
        group: 'Savings Buckets',
        items: savingsBuckets.map((bucket) => ({
          id: `bucket:${bucket.id}`,
          label: bucket.name,
          balance: bucket.balance || 0,
        })),
      });
    }
    const otherItems = [];
    if (includeInvesting) otherItems.push({ id: 'investing', label: 'Investing', balance: investingBalance });
    if (includeBudgetLeft) otherItems.push({ id: 'budgetLeft', label: 'Budget Left', balance: budgetLeft });
    if (otherItems.length > 0) options.push({ group: 'Other', items: otherItems });
    return options;
  }

  const options = buildOptions();

  function findOption(value) {
    for (const group of options) {
      for (const item of group.items) {
        if (item.id === value) return item;
      }
    }
    return null;
  }

  const fromOpt = findOption(from);
  const maxAmount = fromOpt?.balance ?? Infinity;

  function validate() {
    if (!from) return 'Select a source.';
    if (!to) return 'Select a destination.';
    if (from === to) return 'Cannot transfer to the same account.';
    const parsed = parseFloat(amount);
    if (isNaN(parsed) || parsed <= 0) return 'Enter a valid amount.';
    if (maxAmount !== Infinity && parsed > maxAmount) return `Cannot exceed available balance (${fmt(maxAmount)}).`;
    return null;
  }

  async function handleConfirm() {
    const validationError = validate();
    if (validationError) {
      setError(validationError);
      return;
    }

    setSaving(true);
    setError('');
    try {
      const parsedAmount = truncateToCents(parseFloat(amount));

      function parseId(value) {
        if (value.startsWith('cat:')) return { type: 'category', id: value.slice(4), name: value.slice(4) };
        if (value.startsWith('bucket:')) return { type: 'bucket', id: value.slice(7), name: findOption(value)?.label || '' };
        if (value === 'investing') return { type: 'investing', id: 'investing', name: 'Investing' };
        if (value === 'budgetLeft') return { type: 'budgetLeft', id: 'budgetLeft', name: 'Budget Left' };
        return { type: 'unknown', id: value, name: value };
      }

      const fromParsed = parseId(from);
      const toParsed = parseId(to);

      await onConfirm({
        fromType: fromParsed.type,
        fromId: fromParsed.id,
        fromName: fromParsed.name,
        toType: toParsed.type,
        toId: toParsed.id,
        toName: toParsed.name,
        amount: parsedAmount,
        note: note.trim(),
        monthKey,
      });

      setFrom(defaultFrom || '');
      setTo('');
      setAmount('');
      setNote('');
      onClose();
    } catch (err) {
      console.error('Transfer confirm error:', err);
      setError('Transfer failed. Please try again.');
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className={styles.overlay} onClick={(e) => e.target === e.currentTarget && onClose()}>
      <div
        ref={dialogRef}
        className={styles.sheet}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        tabIndex={-1}
      >
        <div className={styles.header}>
          <h2 id={titleId} className={styles.title}>Transfer Funds</h2>
          <button className={styles.closeBtn} onClick={onClose} type="button" aria-label="Close">X</button>
        </div>

        <div className={styles.body}>
          <div className={styles.field}>
            <label className={styles.label}>From</label>
            <select
              className={styles.select}
              value={from}
              onChange={(e) => { setFrom(e.target.value); setError(''); }}
              disabled={saving}
            >
              <option value="">Select source...</option>
              {options.map((group) => (
                <optgroup key={group.group} label={group.group}>
                  {group.items.map((item) => (
                    <option key={item.id} value={item.id}>
                      {item.label} ({fmt(item.balance)})
                    </option>
                  ))}
                </optgroup>
              ))}
            </select>
          </div>

          <div className={styles.field}>
            <label className={styles.label}>To</label>
            <select
              className={styles.select}
              value={to}
              onChange={(e) => { setTo(e.target.value); setError(''); }}
              disabled={saving}
            >
              <option value="">Select destination...</option>
              {options.map((group) => (
                <optgroup key={group.group} label={group.group}>
                  {group.items.filter((item) => item.id !== from).map((item) => (
                    <option key={item.id} value={item.id}>
                      {item.label}
                    </option>
                  ))}
                </optgroup>
              ))}
            </select>
          </div>

          <div className={styles.field}>
            <label className={styles.label}>
              Amount
              {fromOpt && maxAmount !== Infinity && (
                <span className={styles.maxHint}> (max {fmt(maxAmount)})</span>
              )}
            </label>
            <div className={styles.amountRow}>
              <span className={styles.dollar}>$</span>
              <input
                className={styles.input}
                type="number"
                step="0.01"
                min="0.01"
                value={amount}
                onChange={(e) => { setAmount(e.target.value); setError(''); }}
                placeholder="0.00"
                disabled={saving}
                inputMode="decimal"
              />
            </div>
          </div>

          <div className={styles.field}>
            <label className={styles.label}>Note <span className={styles.optional}>(optional)</span></label>
            <input
              className={styles.input}
              type="text"
              value={note}
              onChange={(e) => setNote(e.target.value)}
              placeholder="e.g. Moving extra to vacation fund"
              disabled={saving}
            />
          </div>

          {error && <p className={styles.error} role="alert">{error}</p>}
        </div>

        <div className={styles.actions}>
          <button className={styles.cancelBtn} onClick={onClose} disabled={saving}>Cancel</button>
          <button className={styles.confirmBtn} onClick={handleConfirm} disabled={saving}>
            {saving ? 'Transferring...' : 'Confirm Transfer'}
          </button>
        </div>
      </div>
    </div>
  );
}

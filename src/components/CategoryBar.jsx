// CategoryBar - budget progress bar for a single spending category.
//
// Step 7:
// - "Available" field removed (redundant).
// - Budget amount is editable inline for the current month (onBudgetEdit prop).
// Shows: Monthly Budget | Rollover | Spent | Remaining
// Rollover: always shown with explicit +/- and color
// Remaining: red when negative (over budget)

import { useState } from 'react';
import styles from './CategoryBar.module.css';

function fmt(n) {
  const abs = Math.abs(n ?? 0);
  const str = abs.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  return (n ?? 0) < 0 ? `-$${str}` : `$${str}`;
}

function fmtRollover(n) {
  const abs = Math.abs(n ?? 0);
  const str = abs.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  if ((n ?? 0) > 0) return `+$${str}`;
  if ((n ?? 0) < 0) return `-$${str}`;
  return `$0.00`;
}

function fmtInput(n) {
  const value = Number(n);
  if (!Number.isFinite(value)) return '';
  return value.toFixed(2);
}

function pct(spent, available) {
  if (!available || available <= 0) return spent > 0 ? 100 : 0;
  return Math.min((spent / available) * 100, 100);
}

function colorClass(spent, available) {
  if (available <= 0 || spent > available) return 'red';
  const ratio = spent / available;
  if (ratio >= 0.75) return 'yellow';
  return 'green';
}

export default function CategoryBar({
  name,
  budget,
  rollover = 0,
  spent = 0,
  onBudgetEdit = null,
  onRemainingEdit = null,
  onTransfer = null,
}) {
  const available = budget + rollover;
  const remaining = available - spent;
  const fillPct = pct(spent, available);
  const color = colorClass(spent, available);
  const rollColor = rollover > 0 ? 'green' : rollover < 0 ? 'red' : 'neutral';

  const [editingBudget, setEditingBudget] = useState(false);
  const [budgetVal, setBudgetVal] = useState('');
  const [editingRemaining, setEditingRemaining] = useState(false);
  const [remainingVal, setRemainingVal] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  async function handleBudgetSave() {
    const n = parseFloat(budgetVal);
    if (isNaN(n) || n < 0) {
      setError('Enter a valid budget amount.');
      setEditingBudget(false);
      return;
    }
    setSaving(true);
    setError('');
    try {
      await onBudgetEdit(n);
      setEditingBudget(false);
    } catch (err) {
      console.error('Category budget save error:', err);
      setError('Could not save that budget. Please try again.');
    } finally {
      setSaving(false);
    }
  }

  async function handleRemainingSave() {
    const n = parseFloat(remainingVal);
    if (isNaN(n)) {
      setError('Enter a valid remaining amount.');
      setEditingRemaining(false);
      return;
    }
    setSaving(true);
    setError('');
    try {
      await onRemainingEdit(n);
      setEditingRemaining(false);
    } catch (err) {
      console.error('Category remaining save error:', err);
      setError('Could not save that category correction. Please try again.');
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className={styles.wrapper}>
      <div className={styles.header}>
        <span className={styles.name}>{name}</span>
        <div className={styles.headerRight}>
          {onTransfer && (
            <button type="button" className={styles.transferBtn} onClick={onTransfer}>
              Transfer
            </button>
          )}
          <span className={`${styles.remainingBadge} ${styles[color]}`}>
            {remaining >= 0 ? `${fmt(remaining)} left` : `${fmt(remaining)} over`}
          </span>
        </div>
      </div>

      <div className={styles.track}>
        <div
          className={`${styles.fill} ${styles[color]}`}
          style={{ width: `${fillPct}%` }}
        />
      </div>

      <div className={styles.stats}>
        <span className={styles.stat}>
          <span className={styles.statLabel}>Budget</span>
          {editingBudget ? (
            <span className={styles.budgetEditRow}>
              <span className={styles.inlinePrefix}>$</span>
              <input
                className={styles.budgetInput}
                type="number"
                step="0.01"
                min="0"
                value={budgetVal}
                onChange={(e) => { setBudgetVal(e.target.value); setError(''); }}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') handleBudgetSave();
                  if (e.key === 'Escape') setEditingBudget(false);
                }}
                autoFocus
                disabled={saving}
              />
              <button className={styles.inlineSave} onClick={handleBudgetSave} disabled={saving}>OK</button>
              <button className={styles.inlineCancel} onClick={() => setEditingBudget(false)} disabled={saving}>X</button>
            </span>
          ) : onBudgetEdit ? (
            <button
              className={`${styles.statValue} ${styles.editableBudget}`}
              onClick={() => {
                setBudgetVal(fmtInput(budget));
                setError('');
                setEditingBudget(true);
              }}
              title="Click to edit budget for this month"
            >
              {fmt(budget)} Edit
            </button>
          ) : (
            <span className={styles.statValue}>{fmt(budget)}</span>
          )}
        </span>

        <span className={styles.divider}>|</span>

        <span className={styles.stat}>
          <span className={styles.statLabel}>Rollover</span>
          <span className={`${styles.statValue} ${styles[rollColor]}`}>
            {fmtRollover(rollover)}
          </span>
        </span>

        <span className={styles.divider}>|</span>

        <span className={styles.stat}>
          <span className={styles.statLabel}>Spent</span>
          <span className={styles.statValue}>{fmt(spent)}</span>
        </span>

        <span className={styles.divider}>|</span>

        <span className={styles.stat}>
          <span className={styles.statLabel}>Remaining</span>
          {editingRemaining ? (
            <span className={styles.budgetEditRow}>
              <span className={styles.inlinePrefix}>$</span>
              <input
                className={styles.budgetInput}
                type="number"
                step="0.01"
                value={remainingVal}
                onChange={(e) => { setRemainingVal(e.target.value); setError(''); }}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') handleRemainingSave();
                  if (e.key === 'Escape') setEditingRemaining(false);
                }}
                autoFocus
                disabled={saving}
              />
              <button className={styles.inlineSave} onClick={handleRemainingSave} disabled={saving}>OK</button>
              <button className={styles.inlineCancel} onClick={() => setEditingRemaining(false)} disabled={saving}>X</button>
            </span>
          ) : onRemainingEdit ? (
            <button
              className={`${styles.statValue} ${styles.editableBudget} ${remaining < 0 ? styles.red : ''}`}
              onClick={() => {
                setRemainingVal(fmtInput(remaining));
                setError('');
                setEditingRemaining(true);
              }}
              title="Click to manually correct current remaining amount"
            >
              {fmt(remaining)} Edit
            </button>
          ) : (
            <span className={`${styles.statValue} ${remaining < 0 ? styles.red : ''}`}>
              {fmt(remaining)}
            </span>
          )}
        </span>
      </div>
      {error && <p className={styles.statLabel}>{error}</p>}
    </div>
  );
}

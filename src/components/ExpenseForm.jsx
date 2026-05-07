import { useEffect, useId, useState } from 'react';
import { CATEGORY_GROUPS } from '../utils/constants.js';
import { useDialogA11y } from '../hooks/useDialogA11y.js';
import {
  getEditableAmountValue,
  getExpenseDirection,
  parseEnteredAmount,
  toStoredExpenseAmount,
} from '../utils/expenseEntry.js';
import styles from './ExpenseForm.module.css';

function todayStr() {
  return new Date().toISOString().slice(0, 10);
}

const EMPTY_FORM = {
  date: todayStr(),
  description: '',
  category: '',
  account: '',
  amount: '',
  notes: '',
};

const DEFAULT_BANK_ACCOUNT_OPTIONS = [
  { value: 'Checking', label: 'Checking' },
  { value: 'Savings', label: 'Savings' },
];

const DEFAULT_CREDIT_CARDS = [];

export default function ExpenseForm({
  open,
  initial = null,
  bankAccounts = DEFAULT_BANK_ACCOUNT_OPTIONS,
  creditCards = DEFAULT_CREDIT_CARDS,
  onSave,
  onClose,
}) {
  const [txType, setTxType] = useState('expense');
  const [expenseDirection, setExpenseDirection] = useState('charge');
  const [form, setForm] = useState(EMPTY_FORM);
  const [saving, setSaving] = useState(false);
  const [errors, setErrors] = useState({});
  const [submitError, setSubmitError] = useState('');
  const titleId = useId();
  const dialogRef = useDialogA11y(open, onClose);

  useEffect(() => {
    if (!open) return;

    const isCashIn = initial?.type === 'cashIn';
    setTxType(isCashIn ? 'cashIn' : 'expense');
    setExpenseDirection(initial ? getExpenseDirection(initial) : 'charge');
    setForm(initial ? {
      date: initial.date ?? todayStr(),
      description: initial.description ?? '',
      category: initial.category ?? '',
      account: initial.account ?? '',
      amount: getEditableAmountValue(initial.amount),
      notes: initial.notes ?? '',
    } : { ...EMPTY_FORM, date: todayStr() });
    setErrors({});
    setSubmitError('');
  }, [open, initial]);

  function set(field, value) {
    setForm((prev) => ({ ...prev, [field]: value }));
    setErrors((prev) => ({ ...prev, [field]: undefined }));
    setSubmitError('');
  }

  function handleAmountChange(value) {
    if (txType === 'expense' && value.startsWith('-')) {
      setExpenseDirection('refund');
      set('amount', value.slice(1));
      return;
    }

    set('amount', value);
  }

  function validate() {
    const nextErrors = {};
    if (!form.date) nextErrors.date = 'Required';
    if (!form.description.trim()) nextErrors.description = 'Required';
    if (!form.category) nextErrors.category = 'Required';
    if (!form.account) nextErrors.account = 'Required';

    const amount = parseEnteredAmount(form.amount);
    if (isNaN(amount) || amount <= 0) {
      nextErrors.amount = txType === 'cashIn'
        ? 'Enter a valid amount'
        : 'Enter a valid amount';
    }

    return nextErrors;
  }

  async function handleSubmit(event) {
    event.preventDefault();
    const nextErrors = validate();
    if (Object.keys(nextErrors).length) {
      setErrors(nextErrors);
      return;
    }

    setSaving(true);
    setSubmitError('');
    try {
      const monthKey = form.date.slice(0, 7);
      const rawAmt = parseEnteredAmount(form.amount);
      const storedAmount = toStoredExpenseAmount(rawAmt, txType, expenseDirection);

      if (txType === 'cashIn') {
        await onSave({
          date: form.date,
          description: form.description.trim(),
          category: form.category,
          account: form.account,
          amount: storedAmount,
          cashInAmount: rawAmt,
          notes: form.notes.trim(),
          monthKey,
          isFixed: false,
          type: 'cashIn',
        });
      } else {
        await onSave({
          date: form.date,
          description: form.description.trim(),
          category: form.category,
          account: form.account,
          amount: storedAmount,
          notes: form.notes.trim(),
          monthKey,
          isFixed: false,
        });
      }
      onClose();
    } catch (err) {
      console.error('Save expense error:', err);
      setSubmitError('Could not save that transaction. Please try again.');
    } finally {
      setSaving(false);
    }
  }

  if (!open) return null;

  const expenseLabel = expenseDirection === 'refund' ? 'Refund' : 'Expense';

  return (
    <div className={styles.overlay} onClick={(event) => event.target === event.currentTarget && onClose()}>
      <div
        ref={dialogRef}
        className={styles.sheet}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        tabIndex={-1}
      >
        <div className={styles.header}>
          <h2 id={titleId} className={styles.title}>
            {initial ? (txType === 'cashIn' ? 'Edit Cash In' : `Edit ${expenseLabel}`) : (txType === 'cashIn' ? 'Add Cash In' : `Add ${expenseLabel}`)}
          </h2>
          <button className={styles.closeBtn} onClick={onClose} type="button" aria-label="Close">X</button>
        </div>

        <form onSubmit={handleSubmit} className={styles.form} noValidate>
          <div className={styles.txTypeToggle}>
            <button
              type="button"
              className={`${styles.txTypeBtn} ${txType === 'expense' ? styles.txTypeBtnActive : ''}`}
              onClick={() => { setTxType('expense'); setErrors({}); setSubmitError(''); }}
              disabled={saving}
            >
              Expense
            </button>
            <button
              type="button"
              className={`${styles.txTypeBtn} ${txType === 'cashIn' ? styles.txTypeBtnActive : ''}`}
              onClick={() => { setTxType('cashIn'); setErrors({}); setSubmitError(''); }}
              disabled={saving}
            >
              Cash In
            </button>
          </div>

          <div className={styles.field}>
            <label className={styles.label}>Date</label>
            <input
              className={`${styles.input} ${errors.date ? styles.fieldError : ''}`}
              type="date"
              value={form.date}
              onChange={(e) => set('date', e.target.value)}
              disabled={saving}
            />
            {errors.date && <span className={styles.errorMsg}>{errors.date}</span>}
          </div>

          <div className={styles.field}>
            <label className={styles.label}>Description</label>
            <input
              className={`${styles.input} ${errors.description ? styles.fieldError : ''}`}
              type="text"
              value={form.description}
              onChange={(e) => set('description', e.target.value)}
              placeholder="e.g. King Soopers"
              autoComplete="off"
              disabled={saving}
            />
            {errors.description && <span className={styles.errorMsg}>{errors.description}</span>}
          </div>

          <div className={styles.field}>
            <label className={styles.label}>Category</label>
            <select
              className={`${styles.select} ${errors.category ? styles.fieldError : ''}`}
              value={form.category}
              onChange={(e) => set('category', e.target.value)}
              disabled={saving}
            >
              <option value="">Select category...</option>
              {Object.entries(CATEGORY_GROUPS).map(([groupName, categories]) => (
                <optgroup key={groupName} label={groupName}>
                  {categories.map((category) => (
                    <option key={category} value={category}>{category}</option>
                  ))}
                </optgroup>
              ))}
            </select>
            {errors.category && <span className={styles.errorMsg}>{errors.category}</span>}
          </div>

          <div className={styles.field}>
            <label className={styles.label}>{txType === 'cashIn' ? 'Deposit To' : 'Account / Card'}</label>
            <select
              className={`${styles.select} ${errors.account ? styles.fieldError : ''}`}
              value={form.account}
              onChange={(e) => set('account', e.target.value)}
              disabled={saving}
            >
              <option value="">{txType === 'cashIn' ? 'Select destination account...' : 'Select account...'}</option>
              <optgroup label="Bank Accounts">
                {bankAccounts.map((option) => (
                  <option key={option.value} value={option.value}>{option.label}</option>
                ))}
              </optgroup>
              {txType !== 'cashIn' && (
                <>
                  <optgroup label="Credit Cards">
                    {creditCards.map((card) => (
                      <option key={card} value={card}>{card}</option>
                    ))}
                  </optgroup>
                </>
              )}
            </select>
            {errors.account && <span className={styles.errorMsg}>{errors.account}</span>}
          </div>

          <div className={styles.field}>
            <label className={styles.label}>Amount</label>
            {txType === 'expense' && (
              <div className={styles.directionToggle}>
                <button
                  type="button"
                  className={`${styles.directionBtn} ${expenseDirection === 'charge' ? styles.directionBtnActive : ''}`}
                  onClick={() => { setExpenseDirection('charge'); setErrors((prev) => ({ ...prev, amount: undefined })); }}
                  disabled={saving}
                >
                  Charge
                </button>
                <button
                  type="button"
                  className={`${styles.directionBtn} ${expenseDirection === 'refund' ? styles.directionBtnActive : ''}`}
                  onClick={() => { setExpenseDirection('refund'); setErrors((prev) => ({ ...prev, amount: undefined })); }}
                  disabled={saving}
                >
                  Refund
                </button>
              </div>
            )}
            <div className={styles.amountRow}>
              <span className={styles.dollarSign}>$</span>
              <input
                className={`${styles.input} ${styles.amountInput} ${errors.amount ? styles.fieldError : ''}`}
                type="number"
                step="0.01"
                min="0.01"
                value={form.amount}
                onChange={(e) => handleAmountChange(e.target.value)}
                placeholder="0.00"
                inputMode="decimal"
                disabled={saving}
              />
            </div>
            {errors.amount && <span className={styles.errorMsg}>{errors.amount}</span>}
            {txType === 'expense' && (
              <p className={styles.fieldHint}>
                {expenseDirection === 'refund'
                  ? 'Refunds add money back to the same account or card. Enter the amount as a positive number.'
                  : 'Need a refund? Switch to Refund above. No minus sign needed on mobile.'}
              </p>
            )}
          </div>

          <div className={styles.field}>
            <label className={styles.label}>Notes <span className={styles.optional}>(optional)</span></label>
            <input
              className={styles.input}
              type="text"
              value={form.notes}
              onChange={(e) => set('notes', e.target.value)}
              placeholder="Any additional details"
              disabled={saving}
            />
          </div>

          {submitError && <p className={styles.errorMsg} role="alert">{submitError}</p>}

          <div className={styles.actions}>
            <button type="button" className={styles.cancelBtn} onClick={onClose} disabled={saving}>
              Cancel
            </button>
            <button type="submit" className={styles.saveBtn} disabled={saving}>
              {saving ? 'Saving...' : initial ? 'Save Changes' : txType === 'cashIn' ? 'Add Cash In' : `Add ${expenseLabel}`}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}

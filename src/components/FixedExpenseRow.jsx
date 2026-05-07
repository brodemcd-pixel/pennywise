import { useEffect, useState } from 'react';
import styles from './FixedExpenseRow.module.css';

function fmt(n) {
  return n == null ? '-' : `$${Math.abs(n).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

export default function FixedExpenseRow({
  expense,
  paid = false,
  paidAmount = null,
  paidByCard = false,
  cardUsed = '',
  creditCards = [],
  onMarkPaid,
  onUnpay,
  onAmountChange,
  onDueDayChange,
}) {
  const [saving, setSaving] = useState(false);
  const [inputError, setInputError] = useState('');
  const [editingAmount, setEditingAmount] = useState(false);
  const [editAmtVal, setEditAmtVal] = useState('');
  const [payByCardSelected, setPayByCardSelected] = useState(expense.paidByCard || false);
  const [selectedCard, setSelectedCard] = useState(expense.cardUsed || creditCards[0] || '');
  const [editingDue, setEditingDue] = useState(false);
  const [dueDraft, setDueDraft] = useState('');

  useEffect(() => {
    setPayByCardSelected(paidByCard || false);
    setSelectedCard(cardUsed || creditCards[0] || '');
  }, [paidByCard, cardUsed, creditCards]);

  const isVariable = expense.variable;

  async function handleMarkPaid() {
    const amountToPay = parseFloat(expense.amount || 0);
    if (isNaN(amountToPay) || amountToPay <= 0) {
      setInputError(isVariable ? "Set this month's amount first" : 'Enter a valid amount first');
      return;
    }
    setInputError('');

    setSaving(true);
    try {
      await onMarkPaid(expense.id, amountToPay, payByCardSelected, payByCardSelected ? selectedCard : null);
    } catch (err) {
      console.error('Mark fixed expense paid error:', err);
      setInputError('Could not save payment. Please try again.');
    } finally {
      setSaving(false);
    }
  }

  async function handleUnpay() {
    setSaving(true);
    try {
      await onUnpay(expense.id);
    } catch (err) {
      console.error('Undo fixed payment error:', err);
      setInputError('Could not undo payment. Please try again.');
    } finally {
      setSaving(false);
    }
  }

  async function handleAmountSave() {
    const parsed = parseFloat(editAmtVal.replace(/[$,]/g, ''));
    if (isNaN(parsed) || parsed < 0) return;
    setSaving(true);
    try {
      if (onAmountChange) await onAmountChange(expense.id, parsed);
      setEditingAmount(false);
    } finally {
      setSaving(false);
    }
  }

  async function handleDueSave() {
    const text = dueDraft.trim();
    if (!onDueDayChange) return;
    setSaving(true);
    try {
      if (text === '') {
        await onDueDayChange(expense.id, null);
      } else {
        const day = parseInt(text, 10);
        if (Number.isNaN(day) || day < 1 || day > 31) {
          setEditingDue(false);
          return;
        }
        await onDueDayChange(expense.id, day);
      }
      setEditingDue(false);
    } finally {
      setSaving(false);
    }
  }

  function startDueEdit() {
    setDueDraft(expense.dueDay != null ? String(expense.dueDay) : '');
    setEditingDue(true);
  }

  return (
    <div className={`${styles.row} ${paid ? styles.paidRow : ''}`}>
      <div className={styles.left}>
        <div className={styles.nameRow}>
          {paid && <span className={styles.checkmark}>Paid</span>}
          <span className={`${styles.name} ${paid ? styles.paidName : ''}`}>
            {expense.name}
          </span>
          {expense.category && <span className={styles.categoryTag}>{expense.category}</span>}
        </div>
        {onDueDayChange ? (
          editingDue ? (
            <div className={styles.dueEditRow}>
              <span className={styles.dueEditLabel}>Due</span>
              <input
                className={styles.dueInput}
                type="number"
                min="1"
                max="31"
                placeholder="1-31"
                value={dueDraft}
                onChange={(e) => setDueDraft(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') handleDueSave();
                  if (e.key === 'Escape') setEditingDue(false);
                }}
                autoFocus
                disabled={saving}
              />
              <button type="button" className={styles.dueSaveBtn} onClick={handleDueSave} disabled={saving}>Save</button>
              <button type="button" className={styles.dueCancelBtn} onClick={() => setEditingDue(false)} disabled={saving}>Cancel</button>
            </div>
          ) : (
            <button type="button" className={styles.dueBtn} onClick={startDueEdit} disabled={saving}>
              {expense.dueDay != null
                ? `Due ~${expense.dueDay}${ordinal(expense.dueDay)}`
                : 'Due date - set'}
              {' '}
              Edit
            </button>
          )
        ) : (
          expense.dueDay != null && (
            <span className={styles.due}>Due ~{expense.dueDay}{ordinal(expense.dueDay)}</span>
          )
        )}
      </div>

      <div className={styles.right}>
        {paid ? (
          <div className={styles.paidBlock}>
            <span className={styles.paidAmount}>{fmt(paidAmount)}</span>
            {paidByCard && cardUsed && <span className={styles.cardTag}>{cardUsed}</span>}
            <button
              className={styles.unpayBtn}
              onClick={handleUnpay}
              disabled={saving}
              title="Undo payment"
            >
              Undo
            </button>
          </div>
        ) : (
          <div className={styles.fixedBlock}>
            {editingAmount ? (
              <div className={styles.amountInputRow}>
                <span className={styles.dollarSign}>$</span>
                <input
                  className={styles.amountInput}
                  type="number"
                  step="0.01"
                  min="0"
                  value={editAmtVal}
                  onChange={(e) => setEditAmtVal(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') handleAmountSave();
                    if (e.key === 'Escape') setEditingAmount(false);
                  }}
                  autoFocus
                  disabled={saving}
                />
                <button className={styles.payBtn} onClick={handleAmountSave} disabled={saving}>Save</button>
                <button className={styles.unpayBtn} onClick={() => setEditingAmount(false)} disabled={saving}>Cancel</button>
              </div>
            ) : (
              <button
                className={styles.amountDisplay}
                onClick={() => { setEditAmtVal(String(expense.amount || '')); setEditingAmount(true); }}
                title="Click to edit amount"
                disabled={saving}
              >
                {fmt(expense.amount)} Edit
              </button>
            )}
            <button
              className={styles.payBtn}
              onClick={handleMarkPaid}
              disabled={saving || editingAmount}
            >
              {saving ? '...' : 'Mark Paid'}
            </button>
            <CardPaymentOption
              paidByCard={payByCardSelected}
              cardUsed={selectedCard}
              creditCards={creditCards}
              onChange={(byCard, card) => { setPayByCardSelected(byCard); setSelectedCard(card); }}
              disabled={saving || editingAmount}
            />
            {inputError && <p className={styles.errorMsg}>{inputError}</p>}
          </div>
        )}
      </div>
    </div>
  );
}

function CardPaymentOption({ paidByCard, cardUsed, creditCards, onChange, disabled }) {
  return (
    <div className={styles.cardPaymentRow}>
      <label className={styles.cardCheckLabel}>
        <input
          type="checkbox"
          checked={paidByCard}
          onChange={(e) => onChange(e.target.checked, cardUsed)}
          disabled={disabled}
        />
        Pay by card
      </label>
      {paidByCard && (
        <select
          className={styles.cardSelect}
          value={cardUsed}
          onChange={(e) => onChange(true, e.target.value)}
          disabled={disabled}
        >
          {creditCards.map((card) => (
            <option key={card} value={card}>{card}</option>
          ))}
        </select>
      )}
    </div>
  );
}

function ordinal(n) {
  if (n >= 11 && n <= 13) return 'th';
  switch (n % 10) {
    case 1: return 'st';
    case 2: return 'nd';
    case 3: return 'rd';
    default: return 'th';
  }
}

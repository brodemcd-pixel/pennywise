import { useId, useState } from 'react';
import { allocatePaycheck } from '../utils/allocationEngine.js';
import { useDialogA11y } from '../hooks/useDialogA11y.js';
import styles from './PaycheckForm.module.css';

function todayStr() {
  return new Date().toISOString().slice(0, 10);
}

function fmt(n) {
  return `$${Math.abs(n ?? 0).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

function createEmptyManualAllocations() {
  return {
    fixed: {},
    variable: {},
    savings: {},
    investing: {},
  };
}

export default function PaycheckForm({
  open,
  monthKey,
  fixedExpenses,
  categoryBudgets,
  paychecksThisMonth,
  savingsBuckets,
  onConfirm,
  onClose,
}) {
  const [date, setDate] = useState(todayStr());
  const [amountStr, setAmountStr] = useState('');
  const [breakdown, setBreakdown] = useState(null);
  const [saving, setSaving] = useState(false);
  const [amtError, setAmtError] = useState('');
  const [submitError, setSubmitError] = useState('');
  const [skipAllocation, setSkipAllocation] = useState({
    fixed: false,
    variable: false,
    savings: false,
    investing: false,
  });
  const [manualAllocations, setManualAllocations] = useState(createEmptyManualAllocations());
  const titleId = useId();
  const dialogRef = useDialogA11y(open, handleClose);

  function reset() {
    setDate(todayStr());
    setAmountStr('');
    setBreakdown(null);
    setAmtError('');
    setSubmitError('');
    setSkipAllocation({ fixed: false, variable: false, savings: false, investing: false });
    setManualAllocations(createEmptyManualAllocations());
  }

  function handleClose() {
    reset();
    onClose();
  }

  function recalculateBreakdown(amount, nextSkipAllocation, nextManualAllocations = manualAllocations) {
    const result = allocatePaycheck({
      fixedExpenses,
      categoryBudgets,
      paychecksThisMonth,
      savingsBuckets,
      paycheckAmount: amount,
      skipAllocation: nextSkipAllocation,
      manualAllocations: nextManualAllocations,
    });

    setBreakdown({ amount, result });
  }

  function handleCalc() {
    const amount = parseFloat(amountStr.replace(/[$,]/g, ''));
    if (isNaN(amount) || amount <= 0) {
      setAmtError('Enter a valid paycheck amount');
      return;
    }
    setAmtError('');
    setSubmitError('');
    recalculateBreakdown(amount, skipAllocation, manualAllocations);
  }

  async function handleConfirm() {
    if (!breakdown) return;
    setSaving(true);
    setSubmitError('');
    try {
      await onConfirm({
        date,
        amount: breakdown.amount,
        monthKey,
        checkingAmount: breakdown.result.checkingAmount,
        savingsAmount: breakdown.result.savingsAmount,
        allocationResult: breakdown.result,
      });
      reset();
      onClose();
    } catch (err) {
      console.error('Save paycheck error:', err);
      setSubmitError('Could not save that paycheck. Please try again.');
    } finally {
      setSaving(false);
    }
  }

  function toggleSkip(section) {
    setSkipAllocation((prev) => {
      const next = { ...prev, [section]: !prev[section] };
      const amount = parseFloat(amountStr.replace(/[$,]/g, ''));
      if (!isNaN(amount) && amount > 0) {
        recalculateBreakdown(amount, next, manualAllocations);
      }
      return next;
    });
  }

  function updateManualAllocation(section, id, value) {
    setManualAllocations((prev) => {
      const nextSection = { ...(prev[section] || {}) };
      if (value === '') {
        delete nextSection[id];
      } else {
        nextSection[id] = value;
      }

      const next = {
        ...prev,
        [section]: nextSection,
      };

      const amount = parseFloat(amountStr.replace(/[$,]/g, ''));
      if (!isNaN(amount) && amount > 0 && breakdown) {
        recalculateBreakdown(amount, skipAllocation, next);
      }

      return next;
    });
  }

  if (!open) return null;

  const fixedLines = breakdown
    ? fixedExpenses
        .map((expense) => ({
          id: expense.id,
          label: expense.name,
          variable: expense.variable === true,
          item: breakdown.result.fixedCoverage?.[expense.id] || { funded: 0, needed: 0 },
          manualValue: manualAllocations.fixed?.[expense.id] ?? '',
        }))
        .filter(({ variable, item, manualValue }) => variable || (item.needed || 0) > 0 || manualValue !== '')
    : [];

  const variableLines = breakdown
    ? Object.entries(breakdown.result.variableCoverage || {})
        .map(([category, item]) => ({
          id: category,
          label: category,
          alwaysVisible: category === 'Housing Savings',
          item,
          manualValue: manualAllocations.variable?.[category] ?? '',
        }))
        .filter(({ alwaysVisible, item, manualValue }) => alwaysVisible || (item?.needed || 0) > 0 || manualValue !== '')
    : [];

  const savingsLines = breakdown
    ? (savingsBuckets || [])
        .filter((bucket) => bucket.id !== 'investing')
        .map((bucket) => ({
          id: bucket.id,
          label: bucket.name,
          item: breakdown.result.savingsContributions?.[bucket.id] || { amount: 0, needed: null, manual: false },
          manualValue: manualAllocations.savings?.[bucket.id] ?? '',
        }))
    : [];
  const investingManualValue = manualAllocations.investing?.investing ?? '';

  return (
    <div className={styles.overlay} onClick={(e) => e.target === e.currentTarget && handleClose()}>
      <div
        ref={dialogRef}
        className={styles.sheet}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        tabIndex={-1}
      >
        <div className={styles.header}>
          <h2 id={titleId} className={styles.title}>Log Paycheck</h2>
          <button className={styles.closeBtn} onClick={handleClose} type="button" aria-label="Close">X</button>
        </div>

        <div className={styles.body}>
          <div className={styles.fields}>
            <div className={styles.field}>
              <label className={styles.label}>Date</label>
              <input
                className={styles.input}
                type="date"
                value={date}
                onChange={(e) => setDate(e.target.value)}
                disabled={saving}
              />
            </div>

            <div className={styles.field}>
              <label className={styles.label}>Amount</label>
              <div className={styles.amountRow}>
                <span className={styles.dollarSign}>$</span>
                <input
                  className={`${styles.input} ${styles.amountInput} ${amtError ? styles.fieldError : ''}`}
                  type="number"
                  step="0.01"
                  min="0.01"
                  value={amountStr}
                  onChange={(e) => {
                    setAmountStr(e.target.value);
                    setAmtError('');
                    setSubmitError('');
                    setBreakdown(null);
                  }}
                  placeholder="0.00"
                  inputMode="decimal"
                  disabled={saving}
                />
              </div>
              {amtError && <span className={styles.errorMsg}>{amtError}</span>}
            </div>
          </div>

          {!breakdown && (
            <button className={styles.calcBtn} onClick={handleCalc} disabled={saving}>
              Calculate Allocation
            </button>
          )}

          {breakdown && (
            <div className={styles.breakdown}>
              <div className={styles.breakdownHeader}>
                <span className={styles.breakdownTitle}>Paycheck: {fmt(breakdown.amount)}</span>
                <button className={styles.recalcBtn} onClick={() => setBreakdown(null)} type="button">
                  Edit
                </button>
              </div>
              <p className={styles.breakdownHint}>Leave a line blank to keep auto allocation. Enter 0 to skip that line.</p>

              <BreakdownSection
                title="Fixed Expenses Covered"
                color="blue"
                total={Object.values(breakdown.result.fixedCoverage).reduce((sum, item) => sum + item.funded, 0)}
                skippable
                checked={skipAllocation.fixed}
                onToggleSkip={() => toggleSkip('fixed')}
                disabled={saving}
              >
                {fixedLines.map(({ id, label, item, manualValue }) => (
                  <BreakdownLine
                    key={id}
                    label={label}
                    amount={item.funded}
                    needed={item.needed}
                    manualValue={manualValue}
                    onManualChange={(value) => updateManualAllocation('fixed', id, value)}
                    disabled={saving || skipAllocation.fixed}
                  />
                ))}
                {fixedLines.length === 0 && (
                  <p className={styles.noneNote}>All fixed expenses already covered this month</p>
                )}
              </BreakdownSection>

              <BreakdownSection
                title="Variable Categories Topped Up"
                color="green"
                total={Object.values(breakdown.result.variableCoverage).reduce((sum, item) => sum + item.funded, 0)}
                skippable
                checked={skipAllocation.variable}
                onToggleSkip={() => toggleSkip('variable')}
                disabled={saving}
              >
                {variableLines.map(({ id, label, item, manualValue }) => (
                  <BreakdownLine
                    key={id}
                    label={label}
                    amount={item.funded}
                    needed={item.needed}
                    manualValue={manualValue}
                    onManualChange={(value) => updateManualAllocation('variable', id, value)}
                    disabled={saving || skipAllocation.variable}
                  />
                ))}
                {variableLines.length === 0 && (
                  <p className={styles.noneNote}>All variable budgets already fully funded</p>
                )}
              </BreakdownSection>

              <BreakdownSection
                title="Savings Contributions"
                color="purple"
                total={Object.values(breakdown.result.savingsContributions).reduce((sum, item) => sum + item.amount, 0)}
                skippable
                checked={skipAllocation.savings}
                onToggleSkip={() => toggleSkip('savings')}
                disabled={saving}
              >
                {savingsLines.map(({ id, label, item, manualValue }) => (
                  <BreakdownLine
                    key={id}
                    label={label}
                    amount={item.amount}
                    needed={item.needed}
                    uncapped={item.needed == null}
                    manualValue={manualValue}
                    onManualChange={(value) => updateManualAllocation('savings', id, value)}
                    disabled={saving || skipAllocation.savings}
                  />
                ))}
                {Object.values(breakdown.result.savingsContributions).every((item) => (item.amount || 0) === 0) && (
                  <p className={styles.noneNote}>Nothing left after expenses unless you skip more above</p>
                )}
              </BreakdownSection>

              <BreakdownSection
                title="Investing"
                color="purple"
                total={breakdown.result.investingContribution}
                skippable
                checked={skipAllocation.investing}
                onToggleSkip={() => toggleSkip('investing')}
                disabled={saving}
              >
                <BreakdownLine
                  label="Investing allocation"
                  amount={breakdown.result.investingContribution}
                  uncapped
                  manualValue={investingManualValue}
                  onManualChange={(value) => updateManualAllocation('investing', 'investing', value)}
                  disabled={saving || skipAllocation.investing}
                />
              </BreakdownSection>

              <div className={styles.routingSummary}>
                <div className={styles.routingRow}>
                  <span>Deposit to Checking</span>
                  <span className={styles.routingAmt}>{fmt(breakdown.result.checkingAmount)}</span>
                </div>
                {breakdown.result.savingsAmount > 0 && (
                  <div className={styles.routingRow}>
                    <span>Direct deposit to Savings</span>
                    <span className={styles.routingAmt}>{fmt(breakdown.result.savingsAmount)}</span>
                  </div>
                )}
                <p className={styles.noneNote}>
                  Savings allocations stay virtual until you move real cash. External account transfers stay virtual in Checking until you move them into their real accounts.
                </p>
              </div>

              {submitError && <p className={styles.errorMsg} role="alert">{submitError}</p>}

              <div className={styles.confirmActions}>
                <button className={styles.cancelBtn} onClick={handleClose} disabled={saving}>
                  Cancel
                </button>
                <button className={styles.confirmBtn} onClick={handleConfirm} disabled={saving}>
                  {saving ? 'Saving...' : 'Confirm & Save'}
                </button>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

function BreakdownSection({
  title,
  color,
  total,
  children,
  skippable = false,
  checked = false,
  onToggleSkip,
  disabled = false,
}) {
  return (
    <div className={`${styles.section} ${styles[`section_${color}`]}`}>
      <div className={styles.sectionHeader}>
        <div className={styles.sectionTitleRow}>
          <span className={styles.sectionTitle}>{title}</span>
          {skippable && (
            <label className={styles.skipInline}>
              <input
                type="checkbox"
                checked={checked}
                onChange={onToggleSkip}
                disabled={disabled}
              />
              <span>Skip</span>
            </label>
          )}
        </div>
        <span className={styles.sectionTotal}>{fmt(total)}</span>
      </div>
      <div className={styles.sectionBody}>{children}</div>
    </div>
  );
}

function BreakdownLine({
  label,
  amount,
  needed = null,
  uncapped = false,
  manualValue = '',
  onManualChange = null,
  disabled = false,
}) {
  const showManualInput = typeof onManualChange === 'function';
  return (
    <div className={styles.line}>
      <div className={styles.lineMain}>
        <div className={styles.lineTop}>
          <span className={styles.lineLabel}>{label}</span>
          <span className={styles.lineAmt}>{fmt(amount)}</span>
        </div>
        <div className={styles.lineMeta}>
          <span>{uncapped ? 'No cap' : `Need ${fmt(needed || 0)}`}</span>
          <span>{manualValue === '' ? 'Auto' : `Manual ${fmt(parseFloat(manualValue) || 0)}`}</span>
        </div>
      </div>
      {showManualInput && (
        <label className={styles.lineInputWrap}>
          <span className={styles.lineInputLabel}>Set</span>
          <div className={styles.lineInputRow}>
            <span className={styles.lineInputDollar}>$</span>
            <input
              className={styles.lineInput}
              type="number"
              step="0.01"
              min="0"
              placeholder="Auto"
              value={manualValue}
              onChange={(e) => onManualChange(e.target.value)}
              disabled={disabled}
              inputMode="decimal"
            />
          </div>
        </label>
      )}
    </div>
  );
}

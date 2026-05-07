import { useMemo, useState } from 'react';
import {
  getSettings,
  getSavingsBuckets,
  lookupHouseholdCode,
  markSetupComplete,
  saveSettings,
  setAuditBalance,
  setHouseholdOwnerId,
} from '../utils/firestore.js';
import { useHousehold } from '../contexts/HouseholdContext.jsx';
import { CATEGORY_ORDER } from '../utils/constants.js';
import { calculateBudgetLeft, round2 } from '../utils/budgetMath.js';
import styles from './Setup.module.css';

function todayMonthKey() {
  return new Date().toISOString().slice(0, 7);
}

function formatCurrency(value) {
  const v = value || 0;
  const formatted = Math.abs(v).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  return v < 0 ? `-$${formatted}` : `$${formatted}`;
}

function parseAmount(value) {
  const parsed = parseFloat(String(value).replace(/[$,]/g, ''));
  return Number.isFinite(parsed) ? parsed : 0;
}

export default function Setup({ userUid, dataUid, onComplete }) {
  const { reload } = useHousehold();

  const [path, setPath] = useState(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [step, setStep] = useState('balances');

  const [checking, setChecking] = useState('');
  const [savings, setSavings] = useState('');
  const [code, setCode] = useState('');
  const [allocationInputs, setAllocationInputs] = useState(() =>
    Object.fromEntries(CATEGORY_ORDER.map((category) => [category, '']))
  );
  const [setupSnapshot, setSetupSnapshot] = useState(null);

  const allocationTotals = useMemo(() => {
    const values = Object.fromEntries(
      CATEGORY_ORDER.map((category) => [category, round2(parseAmount(allocationInputs[category]))])
    );
    const totalAllocated = round2(Object.values(values).reduce((sum, amount) => sum + amount, 0));
    const available = setupSnapshot?.initialBudgetLeft ?? 0;
    const remaining = round2(available - totalAllocated);
    return { values, totalAllocated, available, remaining };
  }, [allocationInputs, setupSnapshot]);

  async function handleNewHouseholdSubmit(event) {
    event.preventDefault();
    setError('');

    const checkingValue = parseAmount(checking);
    const savingsValue = parseAmount(savings);

    if (checkingValue < 0 || savingsValue < 0 || (checking.trim() === '' && savings.trim() === '')) {
      setError('Enter valid opening balances for Checking and Savings.');
      return;
    }

    setSaving(true);
    try {
      const monthKey = todayMonthKey();
      const settings = await getSettings(dataUid);
      const savingsBuckets = await getSavingsBuckets(dataUid);
      const openingBalances = {
        ...(settings?.openingBalances || {}),
        'Checking': round2(checkingValue),
        'Savings': round2(savingsValue),
      };
      const auditBalances = {
        [monthKey]: {
          'Checking': round2(checkingValue),
          'Savings': round2(savingsValue),
        },
      };
      const monthlyBudgetOverrides = settings?.monthlyBudgetOverrides || {};
      const initialBudgetLeft = calculateBudgetLeft({
        monthKey,
        openingBalances,
        auditBalances,
        savingsBuckets,
        monthlyBudgetOverrides,
      });

      setSetupSnapshot({
        monthKey,
        openingBalances,
        savingsBuckets,
        initialBudgetLeft,
      });
      setStep('allocate');
    } catch (err) {
      console.error('Setup preflight error:', err);
      setError('Something went wrong while preparing the allocation screen.');
    } finally {
      setSaving(false);
    }
  }

  async function finalizeNewHousehold(skipAllocation) {
    if (!setupSnapshot) return;

    const { monthKey, openingBalances, savingsBuckets } = setupSnapshot;
    const allocations = skipAllocation ? {} : allocationTotals.values;

    if (!skipAllocation && allocationTotals.remaining < 0) {
      setError('Allocated total cannot exceed Budget Left.');
      return;
    }

    setSaving(true);
    setError('');

    try {
      await setAuditBalance(dataUid, monthKey, 'Checking', openingBalances['Checking']);
      await setAuditBalance(dataUid, monthKey, 'Savings', openingBalances['Savings']);

      const existingSettings = await getSettings(dataUid);
      const mergedOverrides = {
        ...(existingSettings?.monthlyBudgetOverrides || {}),
        [monthKey]: CATEGORY_ORDER.reduce((acc, category) => {
          const amount = round2(allocations[category] || 0);
          if (amount > 0) acc[category] = amount;
          return acc;
        }, {}),
      };

      const budgetLeft = calculateBudgetLeft({
        monthKey,
        openingBalances,
        auditBalances: {
          [monthKey]: {
            'Checking': openingBalances['Checking'],
            'Savings': openingBalances['Savings'],
          },
        },
        savingsBuckets,
        monthlyBudgetOverrides: mergedOverrides,
      });

      await saveSettings(dataUid, {
        openingBalances,
        monthlyBudgetOverrides: mergedOverrides,
        budgetLeft,
        budgetStartMonthKey: monthKey,
      });
      await markSetupComplete(userUid);
      setSaving(false);
      await reload();
      onComplete?.(monthKey);
    } catch (err) {
      console.error('Setup error:', err);
      setError('Something went wrong while saving setup.');
      setSaving(false);
    }
  }

  async function handleJoinHousehold(event) {
    event.preventDefault();
    setError('');

    const trimmed = code.trim();
    if (trimmed.length !== 8) {
      setError('Please enter the full 8-character household code.');
      return;
    }

    setSaving(true);
    try {
      const ownerUid = await lookupHouseholdCode(trimmed);
      if (!ownerUid) {
        setError('Code not found. Check the code and try again.');
        return;
      }

      await setHouseholdOwnerId(userUid, ownerUid);
      await reload();
      onComplete?.(todayMonthKey());
    } catch (err) {
      console.error('Join household error:', err);
      setError('Something went wrong. Please try again.');
    } finally {
      setSaving(false);
    }
  }

  const formulaValues = setupSnapshot && {
    Checking: setupSnapshot.openingBalances['Checking'],
    Savings: setupSnapshot.openingBalances['Savings'],
    savings: round2((setupSnapshot.savingsBuckets || []).reduce((sum, bucket) => sum + (bucket.balance || 0), 0)),
    budgetLeft: allocationTotals.remaining,
  };

  return (
    <div className={styles.page}>
      <div className={styles.container}>
        <div className={styles.logoMark}>$</div>
        <h1 className={styles.title}>Welcome to Pennywise</h1>
        <p className={styles.subtitle}>Set up your household once, then let the monthly flow take over.</p>

        {path === null && (
          <div className={styles.pathGrid}>
            <button className={styles.pathCard} onClick={() => setPath('new')}>
              <span className={styles.pathIcon}>Home</span>
              <span className={styles.pathLabel}>Set up new household</span>
              <span className={styles.pathDesc}>Enter your opening balances and allocate this month by hand.</span>
            </button>

            <button className={styles.pathCard} onClick={() => setPath('join')}>
              <span className={styles.pathIcon}>Link</span>
              <span className={styles.pathLabel}>Join existing household</span>
              <span className={styles.pathDesc}>Use your partner&apos;s 8-character household code.</span>
            </button>
          </div>
        )}

        {path === 'new' && step === 'balances' && (
          <form className={styles.form} onSubmit={handleNewHouseholdSubmit} noValidate>
            <p className={styles.formIntro}>
              Enter your real Checking and Savings balances. The next screen will let you manually assign this month&apos;s category budgets from those funds.
            </p>

            <div className={styles.field}>
              <label className={styles.label}>Checking current balance</label>
              <div className={styles.amountRow}>
                <span className={styles.dollar}>$</span>
                <input
                  className={styles.input}
                  type="number"
                  step="0.01"
                  min="0"
                  value={checking}
                  onChange={(e) => setChecking(e.target.value)}
                  placeholder="0.00"
                  inputMode="decimal"
                  autoFocus
                  disabled={saving}
                />
              </div>
            </div>

            <div className={styles.field}>
              <label className={styles.label}>Savings current balance</label>
              <div className={styles.amountRow}>
                <span className={styles.dollar}>$</span>
                <input
                  className={styles.input}
                  type="number"
                  step="0.01"
                  min="0"
                  value={savings}
                  onChange={(e) => setSavings(e.target.value)}
                  placeholder="0.00"
                  inputMode="decimal"
                  disabled={saving}
                />
              </div>
            </div>

            {error && <p className={styles.error}>{error}</p>}

            <div className={styles.actions}>
              <button type="button" className={styles.backBtn} onClick={() => { setPath(null); setError(''); }} disabled={saving}>
                Back
              </button>
              <button type="submit" className={styles.submitBtn} disabled={saving}>
                {saving ? 'Preparing...' : 'Continue'}
              </button>
            </div>
          </form>
        )}

        {path === 'new' && step === 'allocate' && setupSnapshot && (
          <div className={styles.form}>
            <p className={styles.formIntro}>
              Assign your available funds to each spending category for this month. This screen only appears during initial setup.
            </p>

            <div className={`${styles.formIntro} ${styles.allocationHero}`}>
              <div className={styles.heroLabel}>Budget Left</div>
              <div className={`${styles.heroAmount} ${allocationTotals.remaining < 0 ? styles.errorText : ''}`}>
                {formatCurrency(allocationTotals.remaining)}
              </div>
              <div className={styles.formulaLine}>
                ({formatCurrency(formulaValues.Checking)} + {formatCurrency(formulaValues.Savings)}) - Savings {formatCurrency(formulaValues.savings)} = {formatCurrency(formulaValues.budgetLeft)}
              </div>
            </div>

            <div className={styles.allocationList}>
              {CATEGORY_ORDER.map((category) => {
                const value = allocationTotals.values[category] || 0;
                return (
                  <div key={category} className={styles.field}>
                    <label className={styles.label}>{category}</label>
                    <div className={`${styles.amountRow} ${allocationTotals.remaining < 0 ? styles.amountRowError : ''}`}>
                      <span className={styles.dollar}>$</span>
                      <input
                        className={styles.input}
                        type="number"
                        step="0.01"
                        min="0"
                        value={allocationInputs[category]}
                        onChange={(e) => setAllocationInputs((prev) => ({ ...prev, [category]: e.target.value }))}
                        placeholder="0.00"
                        inputMode="decimal"
                        disabled={saving}
                      />
                    </div>
                    {value > 0 && <span className={styles.fieldHint}>{formatCurrency(value)} allocated</span>}
                  </div>
                );
              })}
            </div>

            {error && <p className={styles.error}>{error}</p>}

            <div className={styles.actions}>
              <button type="button" className={styles.backBtn} onClick={() => { setStep('balances'); setError(''); }} disabled={saving}>
                Back
              </button>
              <button type="button" className={styles.backBtn} onClick={() => finalizeNewHousehold(true)} disabled={saving}>
                Skip
              </button>
              <button
                type="button"
                className={styles.submitBtn}
                onClick={() => finalizeNewHousehold(false)}
                disabled={saving || allocationTotals.remaining < 0}
              >
                {saving ? 'Saving...' : 'Confirm Allocation'}
              </button>
            </div>
          </div>
        )}

        {path === 'join' && (
          <form className={styles.form} onSubmit={handleJoinHousehold} noValidate>
            <p className={styles.formIntro}>
              Enter the 8-character code from your partner&apos;s Settings screen. You&apos;ll both use the same underlying household data.
            </p>

            <div className={styles.field}>
              <label className={styles.label}>Household link code</label>
              <input
                className={`${styles.input} ${styles.codeInput}`}
                type="text"
                value={code}
                onChange={(e) => setCode(e.target.value.replace(/[^a-zA-Z0-9]/g, ''))}
                placeholder="e.g. a1b2c3d4"
                maxLength={8}
                autoComplete="off"
                autoCapitalize="none"
                spellCheck={false}
                autoFocus
                disabled={saving}
              />
            </div>

            {error && <p className={styles.error}>{error}</p>}

            <div className={styles.actions}>
              <button type="button" className={styles.backBtn} onClick={() => { setPath(null); setError(''); }} disabled={saving}>
                Back
              </button>
              <button type="submit" className={styles.submitBtn} disabled={saving || code.length !== 8}>
                {saving ? 'Linking...' : 'Link Household'}
              </button>
            </div>
          </form>
        )}
      </div>
    </div>
  );
}

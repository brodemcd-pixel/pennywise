import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { signOut } from 'firebase/auth';
import { auth } from '../firebase.js';
import { useHousehold } from '../contexts/HouseholdContext.jsx';
import { useMonthData } from '../hooks/useMonthData.js';
import {
  ensureOwnerHouseholdCode, getOwnerHouseholdCode, getSettings, saveSettings, getSavingsBuckets, saveSavingsBuckets,
  getExpensesByYear, getPaychecksByYear,
  setAuditBalance, getAuditBalance, unlinkHousehold,
} from '../utils/firestore.js';
import {
  APP_YEAR,
  CREDIT_CARDS,
  MONTH_NAMES,
  MONEY_ACCOUNTS,
  TRACKED_EXTERNAL_ACCOUNT_FLOWS,
} from '../utils/constants.js';
import {
  calculateAccountBalance,
  calculateOutstandingCreditCardBalance,
  calculateReconciliationDebug,
  normalizeCategoryBudgets,
  calculateVirtualBudgetLeft,
  matchesMoneyAccount,
  round2,
} from '../utils/budgetMath.js';
import { isFixedPaymentExpense } from '../utils/fixedExpenses.js';
import { fmtAmount } from '../utils/format.js';
import styles from './Settings.module.css';

const LEGACY_HOUSING_BUCKET_ID = 'housing';

function normalizeStringList(items = []) {
  const seen = new Set();
  return (items || []).reduce((list, item) => {
    const value = String(item || '').trim();
    if (!value) return list;
    const key = value.toLowerCase();
    if (seen.has(key)) return list;
    seen.add(key);
    list.push(value);
    return list;
  }, []);
}

function getConfiguredMoneyAccounts(settings) {
  if (Array.isArray(settings?.moneyAccounts) && settings.moneyAccounts.length > 0) {
    return normalizeStringList(settings.moneyAccounts);
  }
  return [...MONEY_ACCOUNTS];
}

function getConfiguredCreditCards(settings) {
  if (Array.isArray(settings?.creditCards)) {
    return normalizeStringList(settings.creditCards);
  }
  return [...CREDIT_CARDS];
}

function getExtraExportAccounts(settings, creditCards) {
  const moneyAccounts = getConfiguredMoneyAccounts(settings);
  const baseAccounts = new Set([...moneyAccounts, ...creditCards].map((item) => item.toLowerCase()));
  return normalizeStringList(settings?.accounts || []).filter((account) => !baseAccounts.has(account.toLowerCase()));
}

function buildConfiguredAccounts(moneyAccounts, creditCards, extraAccounts = []) {
  return normalizeStringList([...moneyAccounts, ...creditCards, ...extraAccounts]);
}

export default function Settings() {
  const { user, dataUid, isOwner, reload: reloadContext } = useHousehold();
  const today = new Date().toISOString().slice(0, 10);
  const [settings, setSettings] = useState(null);
  const [buckets, setBuckets] = useState([]);
  const [loading, setLoading] = useState(true);
  const [saved, setSaved] = useState('');
  const [exporting, setExporting] = useState(false);
  const [exportError, setExportError] = useState('');
  const [exportFilters, setExportFilters] = useState({
    account: '',
    startDate: `${today.slice(0, 7)}-01`,
    endDate: today,
  });
  const [collapsedSections, setCollapsedSections] = useState({
    categories: false,
    fixed: false,
    annualFixed: false,
    savings: false,
    accountConfig: false,
    accounts: false,
    debug: false,
    export: false,
    household: false,
  });
  const flashTimerRef = useRef(null);

  const currentMonthKey = new Date().toISOString().slice(0, 7);
  const debugData = useMonthData(currentMonthKey, dataUid);

  const load = useCallback(async () => {
    setLoading(true);
    const [settingsResult, bucketsResult] = await Promise.allSettled([
      getSettings(dataUid),
      getSavingsBuckets(dataUid),
    ]);

    if (settingsResult.status === 'fulfilled') {
      setSettings(settingsResult.value);
    } else {
      console.error('Settings load error:', settingsResult.reason);
      setSettings(null);
    }

    if (bucketsResult.status === 'fulfilled') {
      setBuckets(
        [...bucketsResult.value]
          .filter((bucket) => bucket.id !== LEGACY_HOUSING_BUCKET_ID)
          .sort((a, c) => a.priority - c.priority)
      );
    } else {
      console.error('Savings bucket load error:', bucketsResult.reason);
      setBuckets([]);
    }

    setLoading(false);
  }, [dataUid]);

  useEffect(() => {
    if (dataUid) load();
  }, [dataUid, load]);

  useEffect(() => {
    if (!isOwner || dataUid !== user?.uid || !settings || settings.householdCode) return;

    let cancelled = false;

    async function backfillCode() {
      try {
        let code = await getOwnerHouseholdCode(user.uid);
        if (!code) {
          code = await ensureOwnerHouseholdCode(user.uid);
        } else {
          await saveSettings(user.uid, { householdCode: code });
        }

        if (!cancelled) {
          setSettings((prev) => (prev ? { ...prev, householdCode: code } : prev));
        }
      } catch (err) {
        console.error('Household code backfill error:', err);
      }
    }

    backfillCode();

    return () => { cancelled = true; };
  }, [dataUid, isOwner, settings, user]);

  useEffect(() => () => {
    if (flashTimerRef.current) clearTimeout(flashTimerRef.current);
  }, []);

  function flash(msg) {
    setSaved(msg);
    if (flashTimerRef.current) clearTimeout(flashTimerRef.current);
    flashTimerRef.current = setTimeout(() => setSaved(''), 2000);
  }

  const debugSummary = useMemo(() => {
    if (!debugData.allYearExpenses || !debugData.allYearPaychecks) return null;

    const moneyAccounts = getConfiguredMoneyAccounts(debugData.settings);
    const moneyAccountBalances = moneyAccounts.map((account) => ({
      name: account,
      balance: calculateAccountBalance(
        account,
        debugData.openingBalances?.[account] || 0,
        debugData.allYearPaychecks,
        debugData.allYearExpenses,
        debugData.auditBalances,
        currentMonthKey
      ),
      includedInBudgetableCash: true,
    }));

    const creditCards = getConfiguredCreditCards(debugData.settings);
    const creditCardBalances = creditCards.map((card) => ({
      name: card,
      balance: calculateOutstandingCreditCardBalance(card, currentMonthKey, debugData.allYearExpenses || []),
    }));

    const budgetableAccounts = [
      ...moneyAccountBalances,
      ...(debugData.trackedExternalFlows || []).map((flow) => ({
        name: flow.actualAccountName,
        balance: flow.actualBalance ?? 0,
        includedInBudgetableCash: false,
      })),
    ];

    const summary = calculateReconciliationDebug({
      budgetableAccounts,
      categoryBalances: debugData.virtualCategoryBalances || {},
      savingsBuckets: debugData.virtualSavingsBuckets || [],
      fixedReserve: debugData.fixedReserve || 0,
      investingBalance: debugData.investingBalance || 0,
      budgetLeft: debugData.budgetLeft || 0,
      creditCardBalances,
    });

    const fullCashResidual = calculateVirtualBudgetLeft({
      virtualSystemTotal: debugData.virtualSystemTotal || 0,
      categoryBalances: debugData.virtualCategoryBalances || {},
      savingsBuckets: debugData.virtualSavingsBuckets || [],
      investingBalance: debugData.investingBalance || 0,
      fixedReserve: debugData.fixedReserve || 0,
    });
    const budgetLeftTrackingGap = round2(fullCashResidual - (debugData.budgetLeftFlow || 0));

    return {
      ...summary,
      budgetableAccounts,
      creditCardBalances,
      fullCashResidual,
      budgetLeftTrackingGap,
    };
  }, [
    currentMonthKey,
    debugData.allYearExpenses,
    debugData.allYearPaychecks,
    debugData.openingBalances,
    debugData.auditBalances,
    debugData.settings,
    debugData.virtualCategoryBalances,
    debugData.virtualSavingsBuckets,
    debugData.fixedReserve,
    debugData.budgetLeftFlow,
    debugData.budgetLeft,
    debugData.trackedExternalFlows,
    debugData.investingBalance,
    debugData.virtualSystemTotal,
  ]);

  const editableCategoryBudgets = useMemo(
    () => normalizeCategoryBudgets(settings?.categoryBudgets || {}),
    [settings?.categoryBudgets]
  );
  const configuredMoneyAccounts = useMemo(
    () => getConfiguredMoneyAccounts(settings),
    [settings]
  );
  const configuredCreditCards = useMemo(
    () => getConfiguredCreditCards(settings),
    [settings]
  );
  const extraExportAccounts = useMemo(
    () => getExtraExportAccounts(settings, configuredCreditCards),
    [settings, configuredCreditCards]
  );

  async function saveCategoryBudget(cat, val) {
    const n = parseFloat(val);
    if (isNaN(n) || n < 0) return;
    try {
      await saveSettings(dataUid, { categoryBudgets: { ...editableCategoryBudgets, [cat]: n } });
      flash('Saved');
      load();
    } catch (err) {
      console.error('Save category budget error:', err);
      flash('Save failed');
    }
  }

  async function deleteCategory(cat) {
    if (!window.confirm(`Remove "${cat}" category?`)) return;
    try {
      const updated = { ...editableCategoryBudgets };
      delete updated[cat];
      await saveSettings(dataUid, { categoryBudgets: updated });
      flash('Deleted');
      load();
    } catch (err) {
      console.error('Delete category error:', err);
      flash('Delete failed');
    }
  }

  async function handleSavingsBucketSave(updated) {
    try {
      await saveSavingsBuckets(dataUid, updated);
      flash('Saved');
      load();
    } catch (err) {
      console.error('Save savings bucket settings error:', err);
      flash('Save failed');
    }
  }

  async function saveMoneyAccounts(nextMoneyAccounts) {
    const normalized = normalizeStringList(nextMoneyAccounts);
    if (normalized.length === 0) {
      flash('Need at least one account');
      return;
    }
    try {
      await saveSettings(dataUid, {
        moneyAccounts: normalized,
        accounts: buildConfiguredAccounts(normalized, configuredCreditCards, extraExportAccounts),
      });
      flash('Saved');
      load();
    } catch (err) {
      console.error('Save money accounts error:', err);
      flash('Save failed');
    }
  }

  async function saveCreditCards(nextCreditCards) {
    const normalizedCards = normalizeStringList(nextCreditCards);
    try {
      await saveSettings(dataUid, {
        creditCards: normalizedCards,
        accounts: buildConfiguredAccounts(configuredMoneyAccounts, normalizedCards, extraExportAccounts),
      });
      flash('Saved');
      load();
    } catch (err) {
      console.error('Save credit cards error:', err);
      flash('Save failed');
    }
  }

  async function saveExtraExportAccounts(nextExtraAccounts) {
    const normalizedExtras = normalizeStringList(nextExtraAccounts);
    try {
      await saveSettings(dataUid, {
        accounts: buildConfiguredAccounts(configuredMoneyAccounts, configuredCreditCards, normalizedExtras),
      });
      flash('Saved');
      load();
    } catch (err) {
      console.error('Save extra export accounts error:', err);
      flash('Save failed');
    }
  }

  async function saveAuditBalance(accountName, val) {
    const n = parseFloat(val);
    if (isNaN(n)) return;
    try {
      await setAuditBalance(dataUid, currentMonthKey, accountName, n);
      flash('Saved');
      debugData.reload();
    } catch (err) {
      console.error('Save audit balance error:', err);
      flash('Save failed');
    }
  }

  async function handleFixedExpenseSave(updated) {
    try {
      await saveSettings(dataUid, { fixedExpenses: updated });
      flash('Saved');
      load();
    } catch (err) {
      console.error('Save fixed expense error:', err);
      flash('Save failed');
    }
  }

  async function handleAnnualFixedExpenseSave(updated) {
    try {
      await saveSettings(dataUid, { annualFixedExpenses: updated });
      flash('Saved');
      load();
    } catch (err) {
      console.error('Save annual fixed expense error:', err);
      flash('Save failed');
    }
  }

  async function handleUnlink() {
    if (!window.confirm('Unlink from this household? You will need to set up again.')) return;
    try {
      await unlinkHousehold(user.uid);
      reloadContext();
    } catch (err) {
      console.error('Unlink household error:', err);
      flash('Unlink failed');
    }
  }

  async function handleSignOut() {
    try {
      await signOut(auth);
    } catch (err) {
      console.error('Sign out error:', err);
      flash('Sign out failed');
    }
  }

  async function handleExportTransactions() {
    const { account, startDate, endDate } = exportFilters;
    if (!account || !startDate || !endDate) {
      setExportError('Select an account, start date, and end date.');
      return;
    }
    if (startDate > endDate) {
      setExportError('Start date must be on or before end date.');
      return;
    }

    setExporting(true);
    setExportError('');
    try {
      const [expenses, paychecks] = await Promise.all([
        getExpensesByYear(dataUid, APP_YEAR),
        getPaychecksByYear(dataUid, APP_YEAR),
      ]);

      const fixedExpenseLookup = Object.fromEntries(
        [...(settings.fixedExpenses || []), ...(settings.annualFixedExpenses || [])]
          .map((expense) => [expense.id, expense.name])
      );

      const expenseRows = (expenses || [])
        .filter((expense) => expense.date && expense.date >= startDate && expense.date <= endDate)
        .filter((expense) => matchesMoneyAccount(expense.account, account))
        .map((expense) => ({
          date: expense.date || '',
          payee: expense.description || '',
          category: expense.category || '',
          amount: expense.amount ?? '',
          account: expense.account || '',
          transactionType: expense.type || (isFixedPaymentExpense(expense) ? 'fixedExpensePayment' : 'expense'),
          notes: expense.notes || '',
          relatedFixedExpenseName: expense.fixedExpenseId ? (fixedExpenseLookup[expense.fixedExpenseId] || '') : '',
        }));

      const paycheckRows = buildPaycheckExportRows({
        paychecks,
        selectedAccount: account,
        startDate,
        endDate,
      });

      const rows = [...expenseRows, ...paycheckRows].sort((a, b) => {
        const dateCompare = String(a.date || '').localeCompare(String(b.date || ''));
        if (dateCompare !== 0) return dateCompare;
        return String(a.payee || '').localeCompare(String(b.payee || ''));
      });

      downloadCsv(
        buildExportFilename(account, startDate, endDate),
        rows,
        [
          { key: 'date', label: 'date' },
          { key: 'payee', label: 'payee' },
          { key: 'category', label: 'category' },
          { key: 'amount', label: 'amount' },
          { key: 'account', label: 'account' },
          { key: 'transactionType', label: 'transaction type' },
          { key: 'notes', label: 'notes' },
          { key: 'relatedFixedExpenseName', label: 'related fixed expense name' },
        ]
      );

      flash(rows.length === 1 ? 'Exported 1 row' : `Exported ${rows.length} rows`);
    } catch (err) {
      console.error('Export reconciliation CSV error:', err);
      setExportError('Could not export transactions. Please try again.');
    } finally {
      setExporting(false);
    }
  }

  if (loading) return <div className={styles.loading}>Loading...</div>;
  if (!settings) return <div className={styles.loading}>No settings found.</div>;

  const linkCode = settings?.householdCode || '';
  const allCollapsed = Object.values(collapsedSections).every(Boolean);
  const exportAccounts = buildConfiguredAccounts(configuredCreditCards, extraExportAccounts);

  return (
    <div className={styles.page}>
      <div className={styles.headerRow}>
        <h1 className={styles.title}>Settings</h1>
        {saved && <span className={styles.savedToast}>{saved}</span>}
        <button
          type="button"
          className={styles.pageToggle}
          onClick={() => setCollapsedSections({
            categories: !allCollapsed,
            fixed: !allCollapsed,
            annualFixed: !allCollapsed,
            savings: !allCollapsed,
            accountConfig: !allCollapsed,
            accounts: !allCollapsed,
            debug: !allCollapsed,
            export: !allCollapsed,
            household: !allCollapsed,
          })}
        >
          {allCollapsed ? 'Show All' : 'Hide All'}
        </button>
      </div>

      <SettingsSection title="Category Budgets" collapsed={collapsedSections.categories} onToggle={() => setCollapsedSections((prev) => ({ ...prev, categories: !prev.categories }))}>
        <CategoryManager
          budgets={editableCategoryBudgets}
          onSave={saveCategoryBudget}
          onDelete={deleteCategory}
        />
      </SettingsSection>

      <SettingsSection title="Fixed Expenses" collapsed={collapsedSections.fixed} onToggle={() => setCollapsedSections((prev) => ({ ...prev, fixed: !prev.fixed }))}>
        <FixedExpenseManager
          expenses={settings.fixedExpenses || []}
          onSave={handleFixedExpenseSave}
          annual={false}
          categories={Object.keys(editableCategoryBudgets)}
        />
      </SettingsSection>

      <SettingsSection title="Annual Fixed Expenses" collapsed={collapsedSections.annualFixed} onToggle={() => setCollapsedSections((prev) => ({ ...prev, annualFixed: !prev.annualFixed }))}>
        <FixedExpenseManager
          expenses={settings.annualFixedExpenses || []}
          onSave={handleAnnualFixedExpenseSave}
          annual
          categories={Object.keys(editableCategoryBudgets)}
        />
      </SettingsSection>

      <SettingsSection title="Savings Buckets" collapsed={collapsedSections.savings} onToggle={() => setCollapsedSections((prev) => ({ ...prev, savings: !prev.savings }))}>
        <SavingsBucketManager
          buckets={buckets}
          onSave={handleSavingsBucketSave}
        />
      </SettingsSection>

      <SettingsSection title="Accounts & Cards" collapsed={collapsedSections.accountConfig} onToggle={() => setCollapsedSections((prev) => ({ ...prev, accountConfig: !prev.accountConfig }))}>
        <div className={styles.managerCard}>
          <p className={styles.managerIntro}>
            Money accounts are your bank accounts where paychecks deposit and expenses are paid from. Credit cards and extra export labels are also editable here.
          </p>

          <StringListManager
            title="Money Accounts"
            intro="Bank accounts used for paycheck deposits and expense payments. The first account is the default for paychecks."
            items={configuredMoneyAccounts}
            addLabel="+ Add Money Account"
            emptyLabel="No money accounts configured."
            onSave={saveMoneyAccounts}
          />

          {TRACKED_EXTERNAL_ACCOUNT_FLOWS.length > 0 && (
            <div className={styles.staticList}>
              {TRACKED_EXTERNAL_ACCOUNT_FLOWS.map((flow) => (
                <div key={flow.actualAccountName} className={styles.staticRow}>
                  <span className={styles.staticLabel}>{flow.actualAccountName}</span>
                  <span className={styles.staticBadge}>Tracked external</span>
                </div>
              ))}
            </div>
          )}

          <StringListManager
            title="Credit Cards"
            intro="These names drive the card pickers on expenses, fixed card payments, dashboard balances, and reconciliation."
            items={configuredCreditCards}
            addLabel="+ Add Credit Card"
            emptyLabel="No credit cards configured."
            onSave={saveCreditCards}
          />

          <StringListManager
            title="Extra Export Accounts"
            intro="Optional labels that only appear in the reconciliation export account list."
            items={extraExportAccounts}
            addLabel="+ Add Export Account"
            emptyLabel="No extra export-only accounts."
            onSave={saveExtraExportAccounts}
          />
        </div>
      </SettingsSection>

      <SettingsSection title="Account Balances" collapsed={collapsedSections.accounts} onToggle={() => setCollapsedSections((prev) => ({ ...prev, accounts: !prev.accounts }))}>
        {configuredMoneyAccounts.map((account) => (
          <AuditBalanceField key={account} label={account} dataUid={dataUid} monthKey={currentMonthKey} onSave={saveAuditBalance} />
        ))}
        {TRACKED_EXTERNAL_ACCOUNT_FLOWS.map((flow) => (
          <AuditBalanceField key={flow.actualAccountName} label={flow.actualAccountName} dataUid={dataUid} monthKey={currentMonthKey} onSave={saveAuditBalance} />
        ))}
      </SettingsSection>

      <SettingsSection title="Reconciliation Debug" collapsed={collapsedSections.debug} onToggle={() => setCollapsedSections((prev) => ({ ...prev, debug: !prev.debug }))}>
        {debugData.loading && !debugSummary ? (
          <div className={styles.debugCard}><p className={styles.debugIntro}>Loading current-month reconciliation details…</p></div>
        ) : debugData.error ? (
          <div className={styles.debugCard}><p className={styles.exportError}>Could not load debug data: {debugData.error}</p></div>
        ) : debugSummary ? (
          <div className={styles.debugCard}>
            <p className={styles.debugIntro}>
              This compares the current month&apos;s budgetable cash accounts against the current budget ledger so you can see whether accounts are greater than budget or budget is greater than accounts. Uncategorized fixed bill overages (actual paid above funded) reduce `Unallocated Money`.
            </p>

            <div className={styles.debugGrid}>
              <div className={styles.debugPanel}>
                <h3 className={styles.debugPanelTitle}>Budgetable Cash</h3>
                {debugSummary.budgetableAccounts.map((account) => (
                  <DebugRow
                    key={account.name}
                    label={account.name}
                    value={account.balance}
                    badge={account.includedInBudgetableCash ? 'Included' : 'Excluded'}
                    badgeTone={account.includedInBudgetableCash ? 'included' : 'excluded'}
                  />
                ))}
                <DebugRow label="Total Budgetable Cash" value={debugSummary.totalBudgetableCash} strong />
              </div>

              <div className={styles.debugPanel}>
                <h3 className={styles.debugPanelTitle}>Budget Ledger</h3>
                <DebugRow label="Category Available" value={debugSummary.totalCategoryAvailable} />
                <DebugRow label="Savings Bucket Available" value={debugSummary.totalSavingsAvailable} />
                <DebugRow label="Fixed Reserved" value={debugSummary.totalFixedReserved} />
                <DebugRow label="Investing" value={debugSummary.totalInvesting} />
                <DebugRow label="Unallocated Money" value={debugSummary.totalUnallocatedMoney} />
                <DebugRow label="Total Budget Available" value={debugSummary.totalBudgetAvailable} strong />
              </div>

              <div className={styles.debugPanel}>
                <h3 className={styles.debugPanelTitle}>Credit Cards</h3>
                {debugSummary.creditCardBalances.map((card) => (
                  <DebugRow key={card.name} label={card.name} value={card.balance} />
                ))}
                <DebugRow label="Total Credit Card Balance" value={debugSummary.totalCreditCardBalance} strong />
              </div>

              <div className={styles.debugPanel}>
                <h3 className={styles.debugPanelTitle}>Mismatch Signals</h3>
                <div className={styles.debugHighlight}>
                  <span className={styles.debugHighlightLabel}>Discrepancy</span>
                  <span className={`${styles.debugHighlightValue} ${debugSummary.discrepancy < 0 ? styles.debugNegative : debugSummary.discrepancy > 0 ? styles.debugPositive : ''}`}>
                    {fmtAmount(debugSummary.discrepancy)}
                  </span>
                  <span className={styles.debugHighlightHint}>{debugSummary.discrepancyDirection}</span>
                </div>
                <DebugRow label="After Outstanding Credit Cards" value={debugSummary.adjustedDiscrepancy} />
                <DebugRow label="Full Cash Residual (diagnostic)" value={debugSummary.fullCashResidual} />
                <DebugRow label="Budget Left Flow Gap (diagnostic)" value={debugSummary.budgetLeftTrackingGap} />
              </div>
            </div>

            <div className={styles.debugNotes}>
              <p className={styles.debugNote}>
                `Budget Left Flow Gap` compares paycheck/transfer-based leftover math to the full residual cash math. If it is not zero, flow leftovers and residual cash are diverging.
              </p>
              <p className={styles.debugNote}>
                `After Outstanding Credit Cards` subtracts running unpaid card balances from cash first. If that number is near zero while the raw discrepancy is not, the gap is mostly explained by card liability timing.
              </p>
              <p className={styles.debugNote}>
                `Fixed Reserved` stays non-negative; any uncategorized fixed overage is applied as a reduction to `Unallocated Money`.
              </p>
            </div>
          </div>
        ) : null}
      </SettingsSection>

      <SettingsSection title="Reconciliation Export" collapsed={collapsedSections.export} onToggle={() => setCollapsedSections((prev) => ({ ...prev, export: !prev.export }))}>
        <div className={styles.exportCard}>
          <p className={styles.exportIntro}>
            Export stored transactions for one account and date range as CSV so you can compare them against a bank or card statement.
          </p>

          <div className={styles.exportGrid}>
            <label className={styles.exportField}>
              <span className={styles.exportLabel}>Account</span>
              <select
                className={styles.exportSelect}
                value={exportFilters.account}
                onChange={(e) => {
                  setExportFilters((prev) => ({ ...prev, account: e.target.value }));
                  setExportError('');
                }}
                disabled={exporting}
              >
                <option value="">Select account...</option>
                {exportAccounts.map((account) => (
                  <option key={account} value={account}>{account}</option>
                ))}
              </select>
            </label>

            <label className={styles.exportField}>
              <span className={styles.exportLabel}>Start Date</span>
              <input
                className={styles.exportInput}
                type="date"
                value={exportFilters.startDate}
                onChange={(e) => {
                  setExportFilters((prev) => ({ ...prev, startDate: e.target.value }));
                  setExportError('');
                }}
                disabled={exporting}
              />
            </label>

            <label className={styles.exportField}>
              <span className={styles.exportLabel}>End Date</span>
              <input
                className={styles.exportInput}
                type="date"
                value={exportFilters.endDate}
                onChange={(e) => {
                  setExportFilters((prev) => ({ ...prev, endDate: e.target.value }));
                  setExportError('');
                }}
                disabled={exporting}
              />
            </label>
          </div>

          {exportError && <p className={styles.exportError}>{exportError}</p>}

          <div className={styles.exportActions}>
            <button
              type="button"
              className={styles.exportBtn}
              onClick={handleExportTransactions}
              disabled={exporting}
            >
              {exporting ? 'Exporting...' : 'Export CSV'}
            </button>
          </div>
        </div>
      </SettingsSection>

      <SettingsSection title="Household" collapsed={collapsedSections.household} onToggle={() => setCollapsedSections((prev) => ({ ...prev, household: !prev.household }))}>
        {isOwner ? (
          <div className={styles.householdOwner}>
            <p className={styles.householdLabel}>Share this code with your partner</p>
            <div className={styles.codeRow}>
              <span className={styles.linkCode}>{linkCode}</span>
              <button
                className={styles.copyBtn}
                  onClick={() => navigator.clipboard.writeText(linkCode).then(() => flash('Copied!')).catch(() => flash('Copy failed'))}
                  disabled={!linkCode}
                >
                Copy
              </button>
            </div>
          </div>
        ) : (
          <div className={styles.householdMember}>
            <p className={styles.householdLabel}>Linked to household</p>
            <button className={styles.unlinkBtn} onClick={handleUnlink}>Unlink</button>
          </div>
        )}
      </SettingsSection>

      <div className={styles.signOutSection}>
        <button className={styles.signOutBtn} onClick={handleSignOut}>Sign Out</button>
      </div>
    </div>
  );
}

function SettingsSection({ title, children, collapsed, onToggle }) {
  return (
    <section className={styles.section}>
      <button type="button" className={styles.sectionHeaderButton} onClick={onToggle}>
        <div className={styles.sectionHeader}>
          <h2 className={styles.sectionTitle}>{title}</h2>
          <span className={styles.sectionToggle}>{collapsed ? 'Show' : 'Hide'}</span>
        </div>
      </button>
      {!collapsed && <div className={styles.sectionBody}>{children}</div>}
    </section>
  );
}

function InlineNumberField({ label, value, onSave, prefix = '', suffix = '', placeholder = '' }) {
  const [editing, setEditing] = useState(false);
  const [val, setVal] = useState('');

  function start() {
    setVal(value === null || value === '' ? '' : String(value));
    setEditing(true);
  }

  async function save() {
    await onSave(val);
    setEditing(false);
  }

  const display = value === null || value === '' ? (placeholder || '-') : `${prefix}${Number(value).toFixed(2)}${suffix}`;

  return (
    <div className={styles.inlineRow}>
      <span className={styles.inlineLabel}>{label}</span>
      {editing ? (
        <div className={styles.inlineEdit}>
          <span className={styles.inlinePrefix}>{prefix}</span>
          <input
            className={styles.inlineInput}
            type="number"
            step="0.01"
            min="0"
            value={val}
            onChange={(e) => setVal(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') save();
              if (e.key === 'Escape') setEditing(false);
            }}
            autoFocus
            placeholder={placeholder}
          />
          <span className={styles.inlineSuffix}>{suffix}</span>
          <button className={styles.inlineSave} onClick={save}>OK</button>
          <button className={styles.inlineCancel} onClick={() => setEditing(false)}>Cancel</button>
        </div>
      ) : (
        <button className={styles.inlineValue} onClick={start}>{display}</button>
      )}
    </div>
  );
}

function AuditBalanceField({ label, dataUid, monthKey, onSave }) {
  const [current, setCurrent] = useState(null);
  const [val, setVal] = useState('');
  const [editing, setEditing] = useState(false);

  useEffect(() => {
    getAuditBalance(dataUid, monthKey).then((data) => {
      const fieldKey = label.replace(/ /g, '_');
      setCurrent(data?.[fieldKey] ?? null);
    });
  }, [dataUid, monthKey, label]);

  async function save() {
    await onSave(label, val);
    const n = parseFloat(val);
    setCurrent(isNaN(n) ? null : n);
    setEditing(false);
  }

  return (
    <div className={styles.inlineRow}>
      <span className={styles.inlineLabel}>{label}</span>
      {editing ? (
        <div className={styles.inlineEdit}>
          <span className={styles.inlinePrefix}>$</span>
          <input
            className={styles.inlineInput}
            type="number"
            step="0.01"
            min="0"
            value={val}
            onChange={(e) => setVal(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') save();
              if (e.key === 'Escape') setEditing(false);
            }}
            autoFocus
            placeholder="0.00"
          />
          <button className={styles.inlineSave} onClick={save}>OK</button>
          <button className={styles.inlineCancel} onClick={() => setEditing(false)}>Cancel</button>
        </div>
      ) : (
        <button className={styles.inlineValue} onClick={() => { setVal(current != null ? String(current) : ''); setEditing(true); }}>
          {current != null ? fmtAmount(current) : 'Not set'}
        </button>
      )}
    </div>
  );
}

function FixedExpenseManager({ expenses, onSave, annual = false, categories = [] }) {
  const [editing, setEditing] = useState(null);
  const [formData, setFormData] = useState({});

  function startEdit(expense) {
    setFormData({ ...expense });
    setEditing(expense.id);
  }

  function startNew() {
    setFormData({
      id: `fe_${Date.now()}`,
      name: '',
      amount: 0,
      variable: false,
      category: null,
      dueDay: null,
      dueMonth: annual ? 1 : null,
    });
    setEditing('new');
  }

  async function saveItem() {
    const n = parseFloat(formData.amount);
    const item = {
      ...formData,
      amount: isNaN(n) ? 0 : n,
      category: formData.category || null,
      dueDay: formData.dueDay ? Number(formData.dueDay) : null,
      dueMonth: annual ? Number(formData.dueMonth) || 1 : null,
      account: 'Checking',
    };
    const updated = editing === 'new'
      ? [...expenses, item]
      : expenses.map((expense) => (expense.id === editing ? item : expense));
    await onSave(updated);
    setEditing(null);
  }

  async function deleteItem(id) {
    if (!window.confirm('Remove this expense?')) return;
    await onSave(expenses.filter((expense) => expense.id !== id));
  }

  return (
    <div>
      {expenses.map((expense) => (
        editing === expense.id ? (
          <ExpenseEditor
            key={expense.id}
            annual={annual}
            categories={categories}
            formData={formData}
            setFormData={setFormData}
            onSave={saveItem}
            onCancel={() => setEditing(null)}
          />
        ) : (
          <div key={expense.id} className={styles.feRow}>
            <div className={styles.feLeft}>
              <span className={styles.feName}>{expense.name}</span>
              <span className={styles.feAmt}>
                {expense.variable ? `${fmtAmount(expense.amount || 0)} variable` : fmtAmount(expense.amount)}
              </span>
              {expense.dueDay != null && <span className={styles.feDue}>Due day {expense.dueDay}</span>}
              {annual && expense.dueMonth != null && <span className={styles.feDue}>Month {MONTH_NAMES[expense.dueMonth - 1]}</span>}
            </div>
            <div className={styles.feButtons}>
              <button className={styles.feEditBtn} onClick={() => startEdit(expense)}>Edit</button>
              <button className={styles.feDeleteBtn} onClick={() => deleteItem(expense.id)}>Delete</button>
            </div>
          </div>
        )
      ))}

      {editing === 'new' ? (
        <ExpenseEditor
          annual={annual}
          categories={categories}
          formData={formData}
          setFormData={setFormData}
          onSave={saveItem}
          onCancel={() => setEditing(null)}
        />
      ) : (
        <button className={styles.addFeBtn} onClick={startNew}>
          {annual ? '+ Add Annual Fixed Expense' : '+ Add Fixed Expense'}
        </button>
      )}
    </div>
  );
}

function ExpenseEditor({ annual, categories = [], formData, setFormData, onSave, onCancel }) {
  return (
    <div className={styles.feEditForm}>
      <input className={styles.feInput} placeholder="Name" value={formData.name || ''} onChange={(e) => setFormData((prev) => ({ ...prev, name: e.target.value }))} />
      <div className={styles.feRowStack}>
        <label className={styles.feCheckLabel}>
          <input type="checkbox" checked={formData.variable || false} onChange={(e) => setFormData((prev) => ({ ...prev, variable: e.target.checked }))} />
          Variable amount
        </label>
        <input className={styles.feInput} type="number" step="0.01" min="0" placeholder={formData.variable ? 'Default monthly amount (0.00)' : 'Amount'} value={formData.amount ?? ''} onChange={(e) => setFormData((prev) => ({ ...prev, amount: e.target.value }))} />
      </div>
      <select className={styles.feSelect} value={formData.category || ''} onChange={(e) => setFormData((prev) => ({ ...prev, category: e.target.value || null }))}>
        <option value="">No category</option>
        {categories.map((category) => <option key={category} value={category}>{category}</option>)}
      </select>
      <input className={styles.feInput} type="number" min="1" max="31" placeholder="Due day (1-31)" value={formData.dueDay ?? ''} onChange={(e) => setFormData((prev) => ({ ...prev, dueDay: e.target.value || null }))} />
      {annual && (
        <select className={styles.feSelect} value={formData.dueMonth ?? 1} onChange={(e) => setFormData((prev) => ({ ...prev, dueMonth: Number(e.target.value) }))}>
          {MONTH_NAMES.map((month, index) => (
            <option key={month} value={index + 1}>{month}</option>
          ))}
        </select>
      )}
      <div className={styles.feActions}>
        <button className={styles.feSaveBtn} onClick={onSave}>Save</button>
        <button className={styles.feCancelBtn} onClick={onCancel}>Cancel</button>
      </div>
    </div>
  );
}

function CategoryManager({ budgets, onSave, onDelete }) {
  const [editing, setEditing] = useState(null);
  const [formData, setFormData] = useState({ name: '', amount: 0 });
  const categories = Object.entries(budgets || {});

  function startNew() {
    setFormData({ name: '', amount: 0 });
    setEditing('new');
  }

  function startEdit(cat, amount) {
    setFormData({ name: cat, amount });
    setEditing(cat);
  }

  async function saveItem() {
    const name = String(formData.name || '').trim();
    if (!name) return;
    await onSave(name, formData.amount);
    setEditing(null);
  }

  return (
    <div>
      {categories.map(([cat, amount]) => (
        editing === cat ? (
          <div key={cat} className={styles.feEditForm}>
            <input className={styles.feInput} placeholder="Category name" value={formData.name} onChange={(e) => setFormData((prev) => ({ ...prev, name: e.target.value }))} />
            <input className={styles.feInput} type="number" step="0.01" min="0" placeholder="Monthly budget" value={formData.amount ?? ''} onChange={(e) => setFormData((prev) => ({ ...prev, amount: e.target.value }))} />
            <div className={styles.feActions}>
              <button className={styles.feSaveBtn} onClick={saveItem}>Save</button>
              <button className={styles.feCancelBtn} onClick={() => setEditing(null)}>Cancel</button>
            </div>
          </div>
        ) : (
          <div key={cat} className={styles.feRow}>
            <div className={styles.feLeft}>
              <span className={styles.feName}>{cat}</span>
              <span className={styles.feAmt}>{fmtAmount(amount)}/mo</span>
            </div>
            <div className={styles.feButtons}>
              <button className={styles.feEditBtn} onClick={() => startEdit(cat, amount)}>Edit</button>
              <button className={styles.feDeleteBtn} onClick={() => onDelete(cat)}>Delete</button>
            </div>
          </div>
        )
      ))}

      {editing === 'new' ? (
        <div className={styles.feEditForm}>
          <input className={styles.feInput} placeholder="Category name" value={formData.name} onChange={(e) => setFormData((prev) => ({ ...prev, name: e.target.value }))} autoFocus />
          <input className={styles.feInput} type="number" step="0.01" min="0" placeholder="Monthly budget" value={formData.amount ?? ''} onChange={(e) => setFormData((prev) => ({ ...prev, amount: e.target.value }))} />
          <div className={styles.feActions}>
            <button className={styles.feSaveBtn} onClick={saveItem}>Save</button>
            <button className={styles.feCancelBtn} onClick={() => setEditing(null)}>Cancel</button>
          </div>
        </div>
      ) : (
        <button className={styles.addFeBtn} onClick={startNew}>+ Add Category</button>
      )}
    </div>
  );
}

function SavingsBucketManager({ buckets, onSave }) {
  const editableBuckets = (buckets || []).filter((bucket) => bucket.id !== 'investing');
  const [editing, setEditing] = useState(null);
  const [formData, setFormData] = useState({});

  function startEdit(bucket) {
    setFormData({
      ...bucket,
      name: bucket.name || '',
      priority: bucket.priority ?? '',
      balance: bucket.balance ?? 0,
      target: bucket.target ?? '',
    });
    setEditing(bucket.id);
  }

  function startNew() {
    const maxPriority = editableBuckets.reduce((max, b) => Math.max(max, b.priority || 0), 0);
    setFormData({
      id: `sb_${Date.now()}`,
      name: '',
      priority: maxPriority + 1,
      balance: 0,
      target: '',
    });
    setEditing('new');
  }

  async function saveBucket() {
    const parsedPriority = Number.parseInt(formData.priority, 10);
    const parsedBalance = Number.parseFloat(formData.balance);
    const parsedTarget = formData.target === '' ? null : Number.parseFloat(formData.target);

    const item = {
      ...formData,
      name: String(formData.name || '').trim(),
      priority: Number.isFinite(parsedPriority) ? parsedPriority : 0,
      balance: Number.isFinite(parsedBalance) ? parsedBalance : 0,
      target: formData.target === '' ? null : (Number.isFinite(parsedTarget) ? parsedTarget : null),
    };

    if (!item.name) return;

    const updated = editing === 'new'
      ? [...(buckets || []), item]
      : (buckets || []).map((bucket) => (bucket.id === editing ? { ...bucket, ...item } : bucket));

    await onSave(updated);
    setEditing(null);
  }

  async function deleteBucket(id) {
    if (!window.confirm('Remove this savings bucket?')) return;
    await onSave((buckets || []).filter((bucket) => bucket.id !== id));
  }

  const bucketEditor = (
    <div className={styles.feEditForm}>
      <input
        className={styles.feInput}
        placeholder="Bucket name"
        value={formData.name || ''}
        onChange={(e) => setFormData((prev) => ({ ...prev, name: e.target.value }))}
        autoFocus={editing === 'new'}
      />
      <div className={styles.managerFieldGrid}>
        <input className={styles.feInput} type="number" min="1" step="1" placeholder="Priority" value={formData.priority ?? ''} onChange={(e) => setFormData((prev) => ({ ...prev, priority: e.target.value }))} />
        <input className={styles.feInput} type="number" step="0.01" placeholder="Current balance" value={formData.balance ?? ''} onChange={(e) => setFormData((prev) => ({ ...prev, balance: e.target.value }))} />
        <input className={styles.feInput} type="number" step="0.01" placeholder="Target" value={formData.target ?? ''} onChange={(e) => setFormData((prev) => ({ ...prev, target: e.target.value }))} />
      </div>
      <div className={styles.feActions}>
        <button className={styles.feSaveBtn} onClick={saveBucket}>Save</button>
        <button className={styles.feCancelBtn} onClick={() => setEditing(null)}>Cancel</button>
      </div>
    </div>
  );

  return (
    <div>
      {editableBuckets.map((bucket) => (
        editing === bucket.id ? (
          <div key={bucket.id}>{bucketEditor}</div>
        ) : (
          <div key={bucket.id} className={styles.feRow}>
            <div className={styles.feLeft}>
              <span className={styles.feName}>{bucket.name}</span>
              <span className={styles.feAmt}>
                Balance {fmtAmount(bucket.balance || 0)}
                {bucket.target != null ? ` · Target ${fmtAmount(bucket.target)}` : ' · No target'}
              </span>
              <span className={styles.feDue}>Priority {bucket.priority}</span>
            </div>
            <div className={styles.feButtons}>
              <button className={styles.feEditBtn} onClick={() => startEdit(bucket)}>Edit</button>
              <button className={styles.feDeleteBtn} onClick={() => deleteBucket(bucket.id)}>Delete</button>
            </div>
          </div>
        )
      ))}

      {editing === 'new' ? bucketEditor : (
        <button className={styles.addFeBtn} onClick={startNew}>+ Add Savings Bucket</button>
      )}
    </div>
  );
}

function StringListManager({ title, intro, items, onSave, addLabel, emptyLabel }) {
  const [editingIndex, setEditingIndex] = useState(null);
  const [draft, setDraft] = useState('');

  function startAdd() {
    setDraft('');
    setEditingIndex('new');
  }

  function startEdit(index) {
    setDraft(items[index] || '');
    setEditingIndex(index);
  }

  async function saveItem() {
    const value = String(draft || '').trim();
    if (!value) {
      setEditingIndex(null);
      return;
    }

    const nextItems = [...items];
    if (editingIndex === 'new') {
      nextItems.push(value);
    } else {
      nextItems[editingIndex] = value;
    }
    await onSave(nextItems);
    setEditingIndex(null);
  }

  async function deleteItem(index) {
    await onSave(items.filter((_, itemIndex) => itemIndex !== index));
  }

  return (
    <div className={styles.listBlock}>
      <div className={styles.listHeader}>
        <div>
          <h3 className={styles.listTitle}>{title}</h3>
          {intro && <p className={styles.listIntro}>{intro}</p>}
        </div>
      </div>

      {items.length === 0 && editingIndex !== 'new' && (
        <p className={styles.listEmpty}>{emptyLabel}</p>
      )}

      {items.map((item, index) => (
        editingIndex === index ? (
          <div key={`${title}-${index}`} className={styles.listEditor}>
            <input
              className={styles.feInput}
              type="text"
              value={draft}
              onChange={(e) => setDraft(e.target.value)}
              autoFocus
            />
            <div className={styles.feActions}>
              <button className={styles.feSaveBtn} onClick={saveItem}>Save</button>
              <button className={styles.feCancelBtn} onClick={() => setEditingIndex(null)}>Cancel</button>
            </div>
          </div>
        ) : (
          <div key={`${title}-${item}-${index}`} className={styles.listRow}>
            <span className={styles.listValue}>{item}</span>
            <div className={styles.listActions}>
              <button className={styles.feEditBtn} onClick={() => startEdit(index)}>Edit</button>
              <button className={styles.feDeleteBtn} onClick={() => deleteItem(index)}>Delete</button>
            </div>
          </div>
        )
      ))}

      {editingIndex === 'new' ? (
        <div className={styles.listEditor}>
          <input
            className={styles.feInput}
            type="text"
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            autoFocus
          />
          <div className={styles.feActions}>
            <button className={styles.feSaveBtn} onClick={saveItem}>Save</button>
            <button className={styles.feCancelBtn} onClick={() => setEditingIndex(null)}>Cancel</button>
          </div>
        </div>
      ) : (
        <button className={styles.addFeBtn} onClick={startAdd}>{addLabel}</button>
      )}
    </div>
  );
}

function DebugRow({ label, value, strong = false, badge = '', badgeTone = 'included' }) {
  return (
    <div className={`${styles.debugRow} ${strong ? styles.debugRowStrong : ''}`}>
      <div className={styles.debugRowLabelWrap}>
        <span>{label}</span>
        {badge && <span className={`${styles.debugBadge} ${styles[`debugBadge_${badgeTone}`]}`}>{badge}</span>}
      </div>
      <span className={`${styles.debugRowValue} ${value < 0 ? styles.debugNegative : ''}`}>
        {fmtAmount(value)}
      </span>
    </div>
  );
}

function buildPaycheckExportRows({ paychecks = [], selectedAccount, startDate, endDate }) {
  return (paychecks || []).flatMap((paycheck) => {
    if (!paycheck?.date || paycheck.date < startDate || paycheck.date > endDate) {
      return [];
    }

    const rows = [];
    if (selectedAccount === 'Checking' && (paycheck.checkingAmount || 0) !== 0) {
      rows.push({
        date: paycheck.date,
        payee: 'Paycheck',
        category: '',
        amount: paycheck.checkingAmount,
        account: 'Checking',
        transactionType: 'paycheck',
        notes: '',
        relatedFixedExpenseName: '',
      });
    }
    if (selectedAccount === 'Savings' && (paycheck.savingsAmount || 0) !== 0) {
      rows.push({
        date: paycheck.date,
        payee: 'Paycheck',
        category: '',
        amount: paycheck.savingsAmount,
        account: 'Savings',
        transactionType: 'paycheck',
        notes: '',
        relatedFixedExpenseName: '',
      });
    }

    return rows;
  });
}

function buildExportFilename(account, startDate, endDate) {
  const safeAccount = String(account || 'account')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
  return `reconciliation-export-${safeAccount}-${startDate}-to-${endDate}.csv`;
}

function downloadCsv(filename, rows, columns) {
  const header = columns.map((column) => escapeCsvCell(column.label)).join(',');
  const body = rows.map((row) => columns.map((column) => escapeCsvCell(row[column.key])).join(','));
  const csv = [header, ...body].join('\r\n');
  const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  link.remove();
  URL.revokeObjectURL(url);
}

function escapeCsvCell(value) {
  const stringValue = value == null ? '' : String(value);
  return `"${stringValue.replace(/"/g, '""')}"`;
}

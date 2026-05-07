import { useMemo, useState } from 'react';
import { useHousehold } from '../contexts/HouseholdContext.jsx';
import { useMonthData } from '../hooks/useMonthData.js';
import AccountBalance from '../components/AccountBalance.jsx';
import InvestingFlowCard from '../components/InvestingFlowCard.jsx';
import SavingsBucket from '../components/SavingsBucket.jsx';
import TransferModal from '../components/TransferModal.jsx';
import { CATEGORY_ORDER } from '../utils/constants.js';
import {
  calculateAccountBalance,
  calculateOutstandingCreditCardTotal,
  matchesMoneyAccount,
  round2,
} from '../utils/budgetMath.js';
import { isLegacyMirroredFixedCardExpense } from '../utils/fixedExpenses.js';
import {
  saveSavingsBuckets,
  clearAuditBalance,
  setAuditBalance,
  addExpense,
  deleteExpense,
  setCreditCardPayoffState,
  setCreditCardDueDay,
  creditCardSettingsFieldKey,
} from '../utils/firestore.js';
import { applyVirtualTransfer, moveVirtualBalanceToTrackedAccount } from '../utils/virtualTransfers.js';
import { fmtAmount, fmtMonthLabel } from '../utils/format.js';
import styles from './Dashboard.module.css';

function cardChargesThisMonth(expenses, cardName) {
  return round2(
    (expenses || [])
      .filter((expense) => expense.account === cardName && !isLegacyMirroredFixedCardExpense(expense))
      .reduce((sum, expense) => sum + (expense.amount || 0), 0)
  );
}

export default function Dashboard({ monthKey }) {
  const { dataUid } = useHousehold();
  const d = useMonthData(monthKey, dataUid);
  const [savingCard, setSavingCard] = useState(null);
  const [transferSource, setTransferSource] = useState(null);
  const [collapsed, setCollapsed] = useState({
    accounts: false,
    cards: false,
    savings: false,
  });

  const CheckingBalance = useMemo(() => (
    d.allYearExpenses
      ? calculateAccountBalance(
          'Checking',
          d.openingBalances?.['Checking'] || 0,
          d.allYearPaychecks,
          d.allYearExpenses,
          d.auditBalances,
          monthKey
        )
      : 0
  ), [d.allYearExpenses, d.allYearPaychecks, d.auditBalances, d.openingBalances, monthKey]);

  const SavingsBalance = useMemo(() => (
    d.allYearExpenses
      ? calculateAccountBalance(
          'Savings',
          d.openingBalances?.['Savings'] || 0,
          d.allYearPaychecks,
          d.allYearExpenses,
          d.auditBalances,
          monthKey
        )
      : 0
  ), [d.allYearExpenses, d.allYearPaychecks, d.auditBalances, d.openingBalances, monthKey]);

  const creditCards = useMemo(() => {
    const fromSettings = d.settings?.creditCards;
    return Array.isArray(fromSettings)
      ? fromSettings
      : [];
  }, [d.settings]);

  const outstandingCreditCardTotal = useMemo(
    () => calculateOutstandingCreditCardTotal(creditCards, monthKey, d.allYearExpenses || []),
    [creditCards, monthKey, d.allYearExpenses]
  );

  const transferCategories = useMemo(
    () => CATEGORY_ORDER
      .filter((category) => category in (d.virtualCategoryBalances || {}))
      .map((category) => ({
        name: category,
        available: round2(d.virtualCategoryBalances?.[category] || 0),
      })),
    [d.virtualCategoryBalances]
  );

  const transferSavingsBuckets = useMemo(
    () => (d.virtualSavingsBuckets || [])
      .map((bucket) => ({
        id: bucket.id,
        name: bucket.name,
        balance: round2(bucket.balance ?? 0),
      })),
    [d.virtualSavingsBuckets]
  );

  const actualTotal = useMemo(
    () => round2(CheckingBalance + SavingsBalance - outstandingCreditCardTotal),
    [CheckingBalance, SavingsBalance, outstandingCreditCardTotal]
  );

  const fixedReserved = useMemo(
    () => round2(d.fixedReserve ?? 0),
    [d.fixedReserve]
  );

  const categoryBalancesTotal = useMemo(
    () => round2(Object.values(d.virtualCategoryBalances || {}).reduce((sum, amount) => sum + (amount || 0), 0)),
    [d.virtualCategoryBalances]
  );

  const savingsAllocated = useMemo(
    () => round2((d.virtualSavingsBuckets || []).reduce((sum, bucket) => sum + (bucket.balance ?? 0), 0)),
    [d.virtualSavingsBuckets]
  );

  const virtualTotal = useMemo(
    () => round2(fixedReserved + categoryBalancesTotal + savingsAllocated + (d.investingBalance ?? 0) + (d.budgetLeft ?? 0)),
    [fixedReserved, categoryBalancesTotal, savingsAllocated, d.investingBalance, d.budgetLeft]
  );

  const reconciliationDiff = useMemo(
    () => round2(actualTotal - virtualTotal),
    [actualTotal, virtualTotal]
  );

  const reconciliationTone = Math.abs(reconciliationDiff) <= 15
    ? 'green'
    : Math.abs(reconciliationDiff) <= 50
      ? 'yellow'
      : 'red';
  const allCollapsed = Object.values(collapsed).every(Boolean);

  async function handleAuditSave(accountName, balance) {
    try {
      await setAuditBalance(dataUid, monthKey, accountName, balance);
      d.reload();
    } catch (err) {
      console.error('Save audit balance error:', err);
      window.alert('Could not save that account balance. Please try again.');
    }
  }

  async function handleCardToggle(cardName, currentlyPaidOff) {
    setSavingCard(cardName);
    try {
      if (!currentlyPaidOff) {
        const spent = cardChargesThisMonth(d.expenses, cardName);
        if (spent <= 0) {
          window.alert('There is no card balance to pay off for this month (no charges on that card).');
          return;
        }
        const expenseId = await addExpense(dataUid, {
          date: new Date().toISOString().slice(0, 10),
          description: `Credit card payment — ${cardName}`,
          category: null,
          account: 'Checking',
          amount: spent,
          notes: 'Auto-logged from Dashboard when marking card paid',
          monthKey,
          isFixed: false,
          type: 'creditCardPayoff',
          creditCardName: cardName,
        });
        await setCreditCardPayoffState(dataUid, monthKey, cardName, true, expenseId);
      } else {
        const key = creditCardSettingsFieldKey(cardName);
        const linkedId = d.settings?.creditCardPayoffExpenseIds?.[monthKey]?.[key];
        if (linkedId) {
          try {
            await deleteExpense(dataUid, linkedId);
          } catch (err) {
            console.error('Remove payoff expense:', err);
          }
        }
        await setCreditCardPayoffState(dataUid, monthKey, cardName, false, null);
      }
      await d.reload();
    } catch (err) {
      console.error('Credit card toggle error:', err);
      window.alert('Could not update that credit card right now. Please try again.');
    } finally {
      setSavingCard(null);
    }
  }

  async function handleBucketEdit(bucketId, updates) {
    try {
      const nextBuckets = (d.savingsBuckets || []).map((bucket) =>
        bucket.id === bucketId ? { ...bucket, ...updates } : bucket
      );
      await saveSavingsBuckets(dataUid, nextBuckets);
      d.reload();
    } catch (err) {
      console.error('Savings bucket edit error:', err);
      window.alert('Could not save that savings bucket. Please try again.');
    }
  }

  async function handleAuditRecalculate(accountName, hasOverride) {
    try {
      if (hasOverride) {
        await clearAuditBalance(dataUid, monthKey, accountName);
      }
      d.reload();
    } catch (err) {
      console.error('Recalculate account balance error:', err);
      window.alert('Could not recalculate that account balance. Please try again.');
    }
  }

  async function handleTransferConfirm({
    fromType,
    fromId,
    fromName,
    toType,
    toId,
    toName,
    amount,
    note,
    monthKey: transferMonthKey,
  }) {
    try {
      await applyVirtualTransfer({
        dataUid,
        monthKey: transferMonthKey,
        fromType,
        fromId,
        fromName,
        toType,
        toId,
        toName,
        amount,
        note,
        currentOverrides: d.monthlyBudgetOverrides?.[transferMonthKey] || {},
        categoryBalances: d.virtualCategoryBalances || {},
        savingsBuckets: d.savingsBuckets || [],
        investingBalance: d.investingBalance || 0,
        budgetLeft: d.budgetLeft || 0,
      });

      setTransferSource(null);
      d.reload();
    } catch (err) {
      console.error('Dashboard transfer error:', err);
      window.alert('Could not complete that transfer. Please try again.');
    }
  }

  async function handleMoveTrackedExternalFlow(flow) {
    const transferAmount = round2(flow.virtualBalance || 0);
    if (transferAmount <= 0) return;
    if (!window.confirm(`Move ${fmtAmount(transferAmount)} from ${flow.sourceName} into ${flow.actualAccountName}?`)) return;

    try {
      await moveVirtualBalanceToTrackedAccount({
        dataUid,
        monthKey,
        sourceType: flow.sourceType,
        sourceId: flow.sourceId,
        amount: transferAmount,
        sourceBalance: flow.virtualBalance || 0,
        actualBalance: flow.actualBalance || 0,
      });
      d.reload();
    } catch (err) {
      console.error(`Move ${flow.sourceName} to ${flow.actualAccountName} error:`, err);
      window.alert(`Could not move that ${flow.sourceName.toLowerCase()} money right now. Please try again.`);
    }
  }

  if (d.loading) return <PageSpinner />;
  if (d.error) return <div className={styles.error}>Error: {d.error}</div>;

  const auditForMonth = d.auditBalances?.[monthKey] || {};

  return (
    <div className={styles.page}>
      <div className={styles.pageHeader}>
        <h1 className={styles.header}>{fmtMonthLabel(monthKey)}</h1>
        <button
          type="button"
          className={styles.pageToggle}
          onClick={() => setCollapsed({
            accounts: !allCollapsed,
            cards: !allCollapsed,
            savings: !allCollapsed,
          })}
        >
          {allCollapsed ? 'Show All' : 'Hide All'}
        </button>
      </div>

      <section className={styles.section}>
        <SectionHeader title="Money Accounts" collapsed={collapsed.accounts} onToggle={() => setCollapsed((prev) => ({ ...prev, accounts: !prev.accounts }))} />
        {!collapsed.accounts && <div className={styles.accountList}>
          <AccountBalance
            name="Checking"
            balance={CheckingBalance}
            auditBalance={auditForMonth['Checking'] ?? null}
            hasTransactions={(d.expenses || []).some((expense) => matchesMoneyAccount(expense.account, 'Checking')) || (d.paychecks || []).length > 0}
            onAuditSave={handleAuditSave}
            onAuditRecalculate={handleAuditRecalculate}
          />
          <AccountBalance
            name="Savings"
            balance={SavingsBalance}
            auditBalance={auditForMonth['Savings'] ?? null}
            hasTransactions={(d.expenses || []).some((expense) => matchesMoneyAccount(expense.account, 'Savings')) || (d.paychecks || []).length > 0}
            onAuditSave={handleAuditSave}
            onAuditRecalculate={handleAuditRecalculate}
          />
          {(d.trackedExternalFlows || []).map((flow) => (
            <InvestingFlowCard
              key={flow.id}
              title={flow.flowTitle}
              subtitle={flow.flowSubtitle}
              virtualLabel={flow.sourceName}
              virtualBalance={flow.virtualBalance ?? 0}
              actualLabel={flow.actualAccountName}
              actualBalance={flow.actualBalance ?? 0}
              actualAuditBalance={auditForMonth[flow.actualAccountName] ?? null}
              hasActualActivity={(d.allTransfers || []).some((transfer) => transfer.type === flow.transferLogType)}
              onTransferVirtual={() => setTransferSource(flow.sourceType === 'investing' ? 'investing' : `bucket:${flow.sourceId}`)}
              onMoveToActual={() => handleMoveTrackedExternalFlow(flow)}
              onActualAuditSave={(balance) => handleAuditSave(flow.actualAccountName, balance)}
              onActualRecalculate={(hasOverride) => handleAuditRecalculate(flow.actualAccountName, hasOverride)}
            />
          ))}
        </div>}
      </section>

      <section className={styles.section}>
        <SectionHeader title="Credit Cards" collapsed={collapsed.cards} onToggle={() => setCollapsed((prev) => ({ ...prev, cards: !prev.cards }))} />
        {!collapsed.cards && <div className={styles.cardsList}>
          {creditCards.map((card) => {
            const charges = cardChargesThisMonth(d.expenses, card);
            const fieldKey = creditCardSettingsFieldKey(card);
            const paidOff = d.settings?.creditCardPaidOff?.[monthKey]?.[fieldKey] || false;
            const displayBalance = paidOff ? 0 : charges;

            return (
              <div key={card} className={`${styles.creditCard} ${paidOff ? styles.creditCardPaid : ''}`}>
                <div className={styles.creditCardLeft}>
                  <div className={styles.creditCardTitleRow}>
                    <span className={styles.creditCardName}>{card}</span>
                    {paidOff && <span className={styles.paidBadge}>Paid off</span>}
                  </div>
                  <CreditCardDueEditor
                    cardName={card}
                    dueDay={d.settings?.creditCardDueDays?.[fieldKey] ?? null}
                    dataUid={dataUid}
                    disabled={savingCard === card}
                    onSaved={() => d.reload()}
                  />
                </div>
                <div className={styles.creditCardRight}>
                  <span className={styles.creditCardAmount}>{fmtAmount(displayBalance)}</span>
                  <button
                    type="button"
                    className={`${styles.toggleBtn} ${paidOff ? styles.toggleBtnOn : ''}`}
                    onClick={() => handleCardToggle(card, paidOff)}
                    disabled={savingCard === card || (!paidOff && charges <= 0)}
                    title={!paidOff && charges <= 0 ? 'No charges on this card this month' : undefined}
                  >
                    {savingCard === card ? '…' : paidOff ? 'Unpay' : 'Mark Paid'}
                  </button>
                </div>
              </div>
            );
          })}
        </div>}
      </section>

      <section className={styles.section}>
        <SectionHeader title="Savings Buckets" collapsed={collapsed.savings} onToggle={() => setCollapsed((prev) => ({ ...prev, savings: !prev.savings }))} />
        {!collapsed.savings && <div className={styles.bucketList}>
          {(d.displaySavingsBuckets || []).map((bucket) => (
            <SavingsBucket
              key={bucket.id}
              bucketId={bucket.id}
              name={bucket.name}
              priority={bucket.priority}
              balance={bucket.balance ?? 0}
              target={bucket.target}
              onTransfer={() => setTransferSource(`bucket:${bucket.id}`)}
              onEdit={(updates) => handleBucketEdit(bucket.id, updates)}
            />
          ))}
        </div>}
      </section>

      <section className={styles.section}>
        <h2 className={styles.sectionTitle}>Budget Left</h2>
        <div className={styles.budgetLeftCard}>
          <div className={styles.budgetLeftLeft}>
            <span className={styles.budgetLeftLabel}>Available to assign</span>
            <span className={`${styles.budgetLeftAmount} ${(d.budgetLeft ?? 0) < 0 ? styles.budgetLeftAmountNegative : ''}`}>
              {fmtAmount(d.budgetLeft ?? 0)}
            </span>
          </div>
          <button type="button" className={styles.transferBtn} onClick={() => setTransferSource('budgetLeft')}>
            Transfer
          </button>
        </div>
      </section>

      <section className={styles.section}>
        <h2 className={styles.sectionTitle}>Reconciliation Snapshot</h2>
        <div className={styles.reconGrid}>
          <div className={styles.reconCard}>
            <div className={styles.reconHeader}>
              <span className={styles.reconTitle}>Actual Cash Accounts</span>
              <span className={styles.reconSubtitle}>Budgetable cash, with tracked external accounts shown separately</span>
            </div>
            <ReconRow label="Checking" value={CheckingBalance} />
            <ReconRow label="Savings" value={SavingsBalance} />
            {(d.trackedExternalFlows || []).map((flow) => (
              <ReconRow key={flow.actualAccountName} label={`${flow.actualAccountName} (excluded)`} value={flow.actualBalance ?? 0} />
            ))}
            <ReconRow label="Outstanding Credit Cards" value={-outstandingCreditCardTotal} />
            <ReconRow label="Total Budgetable Cash" value={actualTotal} strong />
          </div>

          <div className={styles.reconCard}>
            <div className={styles.reconHeader}>
              <span className={styles.reconTitle}>Virtual Allocation Balances</span>
              <span className={styles.reconSubtitle}>App-assigned balances (uncategorized fixed overages reduce Budget Left)</span>
            </div>
            <ReconRow label="Fixed Reserved" value={fixedReserved} />
            <ReconRow label="Category Balances" value={categoryBalancesTotal} />
            <ReconRow label="Savings Buckets" value={savingsAllocated} />
            <ReconRow label="Investing" value={d.investingBalance ?? 0} />
            <ReconRow label="Budget Left (after fixed overages)" value={d.budgetLeft ?? 0} />
            <ReconRow label="Total Virtual" value={virtualTotal} strong />
          </div>
        </div>

        <div className={`${styles.reconDifference} ${styles[`reconDifference_${reconciliationTone}`]}`}>
          <span className={styles.reconDifferenceLabel}>Difference (Budgetable Cash - Virtual)</span>
          <span className={styles.reconDifferenceValue}>{fmtAmount(reconciliationDiff)}</span>
          <span className={styles.reconDifferenceHint}>
            Green: within $15.00. Yellow: $15.01 to $50.00. Red: over $50.00.
          </span>
        </div>
      </section>

      <TransferModal
        open={!!transferSource}
        monthKey={monthKey}
        categories={transferCategories}
        savingsBuckets={transferSavingsBuckets}
        investingBalance={d.investingBalance ?? 0}
        budgetLeft={d.budgetLeft ?? 0}
        includeSavingsBuckets={true}
        includeInvesting={true}
        includeBudgetLeft={true}
        defaultFrom={transferSource}
        onConfirm={handleTransferConfirm}
        onClose={() => setTransferSource(null)}
      />
    </div>
  );
}

function SectionHeader({ title, collapsed, onToggle }) {
  return (
    <div className={styles.sectionHeaderRow}>
      <h2 className={styles.sectionTitle}>{title}</h2>
      <button type="button" className={styles.sectionToggle} onClick={onToggle}>
        {collapsed ? 'Show' : 'Hide'}
      </button>
    </div>
  );
}

function ReconRow({ label, value, strong = false }) {
  return (
    <div className={`${styles.reconRow} ${strong ? styles.reconRowStrong : ''}`}>
      <span>{label}</span>
      <span>{fmtAmount(value)}</span>
    </div>
  );
}

function PageSpinner() {
  return <div className={styles.spinner}><div className={styles.spinnerRing} /></div>;
}

function ordinalDay(n) {
  if (n >= 11 && n <= 13) return 'th';
  switch (n % 10) {
    case 1: return 'st';
    case 2: return 'nd';
    case 3: return 'rd';
    default: return 'th';
  }
}

function CreditCardDueEditor({ cardName, dueDay, dataUid, disabled, onSaved }) {
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState('');
  const [saving, setSaving] = useState(false);

  function startEdit() {
    setDraft(dueDay != null ? String(dueDay) : '');
    setEditing(true);
  }

  async function save() {
    const t = draft.trim();
    setSaving(true);
    try {
      if (t === '') {
        await setCreditCardDueDay(dataUid, cardName, null);
      } else {
        const n = parseInt(t, 10);
        if (Number.isNaN(n) || n < 1 || n > 31) {
          setEditing(false);
          return;
        }
        await setCreditCardDueDay(dataUid, cardName, n);
      }
      setEditing(false);
      onSaved();
    } catch (err) {
      console.error('Save credit card due day error:', err);
      window.alert('Could not save that due date. Please try again.');
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className={styles.creditCardDueRow}>
      {editing ? (
        <>
          <span>Due</span>
          <input
            className={styles.creditCardDueInput}
            type="number"
            min="1"
            max="31"
            placeholder="1–31"
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') save();
              if (e.key === 'Escape') setEditing(false);
            }}
            autoFocus
            disabled={disabled || saving}
          />
          <div className={styles.creditCardDueActions}>
            <button type="button" className={styles.creditCardDueSave} onClick={save} disabled={disabled || saving}>✓</button>
            <button type="button" className={styles.creditCardDueCancel} onClick={() => setEditing(false)} disabled={disabled || saving}>✕</button>
          </div>
        </>
      ) : (
        <button type="button" className={styles.creditCardDueBtn} onClick={startEdit} disabled={disabled}>
          {dueDay != null ? `Due ~${dueDay}${ordinalDay(dueDay)}` : 'Due date — tap to set'}
        </button>
      )}
    </div>
  );
}

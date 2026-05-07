import { useMemo, useState } from 'react';
import { useHousehold } from '../contexts/HouseholdContext.jsx';
import { useMonthData } from '../hooks/useMonthData.js';
import CategoryBar from '../components/CategoryBar.jsx';
import AccountBalance from '../components/AccountBalance.jsx';
import FixedExpenseRow from '../components/FixedExpenseRow.jsx';
import ExpenseForm from '../components/ExpenseForm.jsx';
import InvestingFlowCard from '../components/InvestingFlowCard.jsx';
import PaycheckForm from '../components/PaycheckForm.jsx';
import TransferModal from '../components/TransferModal.jsx';
import { CATEGORY_ORDER } from '../utils/constants.js';
import {
  calculateCategoryFundingFromAllocationResult,
  spentByCategory,
  calculateAccountBalance,
  deriveBudgetOverrideForDesiredRemaining,
  matchesMoneyAccount,
  round2,
} from '../utils/budgetMath.js';
import {
  getFixedFundingById,
  getFixedPaymentLookup,
  isFixedCardTransaction,
  isFixedPaymentExpense,
  isLegacyMirroredFixedCardExpense,
  shouldShowInTransactionTable,
} from '../utils/fixedExpenses.js';
import {
  addExpense,
  addPaycheck,
  clearAuditBalance,
  deleteExpense,
  deletePaycheck,
  deleteTransfer,
  markFixedExpensePaid,
  saveMonthlyBudgetOverride,
  saveSettings,
  setAuditBalance,
  updateSettingsField,
  updateBucketBalance,
  updateExpense,
  updateInvestingBalance,
  logInvestingTransfer,
} from '../utils/firestore.js';
import { applyVirtualTransfer, moveVirtualBalanceToTrackedAccount } from '../utils/virtualTransfers.js';
import { fmtAmount, fmtDate, fmtMonthLabel } from '../utils/format.js';
import styles from './MonthView.module.css';

export default function MonthView({ monthKey }) {
  const { dataUid } = useHousehold();
  const d = useMonthData(monthKey, dataUid);

  const [showExpenseForm, setShowExpenseForm] = useState(false);
  const [showPaycheckForm, setShowPaycheckForm] = useState(false);
  const [editExpense, setEditExpense] = useState(null);
  const [sortMode, setSortMode] = useState('date_desc');
  const [expandedPc, setExpandedPc] = useState(null);
  const [transferSource, setTransferSource] = useState(null);
  const [collapsed, setCollapsed] = useState({
    categories: false,
    fixed: false,
    paychecks: false,
    transactions: false,
    accounts: false,
  });
  const allCollapsed = Object.values(collapsed).every(Boolean);

  const categorySpent = useMemo(
    () => spentByCategory(d.allYearExpenses || [], monthKey),
    [d.allYearExpenses, monthKey]
  );

  const fixedFundingById = useMemo(
    () => getFixedFundingById(d.paychecks || []),
    [d.paychecks]
  );

  const fixedPaymentLookup = useMemo(
    () => getFixedPaymentLookup(d.fixedPayments || []),
    [d.fixedPayments]
  );

  const sortedExpenses = useMemo(() => {
    const list = [...(d.expenses || [])]
      .filter((expense) => shouldShowInTransactionTable(expense));
    list.sort((a, b) => {
      if (sortMode === 'date_asc') {
        return (a.date || '').localeCompare(b.date || '') || (a.description || '').localeCompare(b.description || '');
      }
      if (sortMode === 'category') {
        return (a.category || 'ZZZ').localeCompare(b.category || 'ZZZ') ||
          (b.date || '').localeCompare(a.date || '') ||
          (a.description || '').localeCompare(b.description || '');
      }
      if (sortMode === 'payment') {
        return (a.account || 'ZZZ').localeCompare(b.account || 'ZZZ') ||
          (b.date || '').localeCompare(a.date || '') ||
          (a.description || '').localeCompare(b.description || '');
      }
      return (b.date || '').localeCompare(a.date || '') || (a.description || '').localeCompare(b.description || '');
    });
    return list;
  }, [d.expenses, sortMode]);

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

  const fixedFunding = useMemo(() => {
    return (d.fixedExpenses || []).map((expense) => ({
      id: expense.id,
      name: expense.name,
      target: round2(expense.amount || 0),
      funded: round2(fixedFundingById[expense.id] || 0),
    }));
  }, [fixedFundingById, d.fixedExpenses]);

  async function handleExpenseSave(data, id) {
    try {
      if (data.type === 'cashIn' && !id) {
        await saveMonthlyBudgetOverride(
          dataUid,
          data.monthKey,
          data.category,
          round2((d.effectiveBudgets?.[data.category] || 0) + (data.cashInAmount || 0))
        );
      }
      if (id) {
        await updateExpense(dataUid, id, data);
      } else {
        await addExpense(dataUid, data);
      }
      d.reload();
    } catch (err) {
      console.error('Save expense error:', err);
      window.alert('Could not save that transaction. Please try again.');
    }
  }

  async function handleDeleteExpense(id) {
    if (!window.confirm('Delete this expense?')) return;
    try {
      await deleteExpense(dataUid, id);
      d.reload();
    } catch (err) {
      console.error('Delete expense error:', err);
      window.alert('Could not delete that transaction. Please try again.');
    }
  }

  async function handleMarkFixedPaid(expenseId, amount, paidByCard, cardUsed) {
    const fixedExpense = (d.fixedExpenses || []).find((expense) => expense.id === expenseId);
    if (!fixedExpense) return;

    try {
      await markFixedExpensePaid(dataUid, monthKey, fixedExpense, amount, { paidByCard, cardUsed });
      d.reload();
    } catch (err) {
      console.error('Mark fixed expense paid error:', err);
      window.alert('Could not mark that bill as paid. Please try again.');
      throw err;
    }
  }

  async function handleUnpay(expenseId) {
    const payment = fixedPaymentLookup[expenseId];
    if (!payment) return;
    try {
      await deleteExpense(dataUid, payment.id);

      const legacyMirroredCharge = (d.expenses || []).find((expense) =>
        isLegacyMirroredFixedCardExpense(expense) &&
        expense.fixedExpenseId === expenseId
      );
      if (legacyMirroredCharge) {
        await deleteExpense(dataUid, legacyMirroredCharge.id);
      }
      d.reload();
    } catch (err) {
      console.error('Undo fixed payment error:', err);
      window.alert('Could not undo that payment. Please try again.');
    }
  }

  async function handleBudgetEdit(category, newAmount) {
    try {
      await saveMonthlyBudgetOverride(dataUid, monthKey, category, newAmount);
      d.reload();
    } catch (err) {
      console.error('Save monthly budget override error:', err);
      window.alert('Could not save that category amount. Please try again.');
    }
  }

  async function handleCategoryRemainingEdit(category, desiredRemaining) {
    try {
      const nextBudget = deriveBudgetOverrideForDesiredRemaining({
        desiredRemaining,
        rollover: d.rollover?.[category] || 0,
        spent: categorySpent[category] || 0,
      });
      await saveMonthlyBudgetOverride(dataUid, monthKey, category, nextBudget);
      d.reload();
    } catch (err) {
      console.error('Save category remaining error:', err);
      window.alert('Could not save that category correction. Please try again.');
    }
  }

  async function handleAuditSave(accountName, balance) {
    try {
      // Compute the balance excluding this month's own audit entry so we can
      // store it as the base for delta correction. This lets new transactions
      // added after reconciling still affect the displayed balance.
      const auditExcludingThisMonth = {
        ...d.auditBalances,
        [monthKey]: Object.fromEntries(
          Object.entries(d.auditBalances?.[monthKey] || {})
            .filter(([k]) => k !== accountName && k !== '_bases')
        ),
      };
      const computedBase = calculateAccountBalance(
        accountName,
        d.openingBalances?.[accountName] || 0,
        d.allYearPaychecks,
        d.allYearExpenses,
        auditExcludingThisMonth,
        monthKey
      );
      await setAuditBalance(dataUid, monthKey, accountName, balance, computedBase);
      d.reload();
    } catch (err) {
      console.error('Save month audit balance error:', err);
      window.alert('Could not save that account balance. Please try again.');
    }
  }

  async function handleAuditRecalculate(accountName, hasOverride) {
    try {
      if (hasOverride) {
        await clearAuditBalance(dataUid, monthKey, accountName);
      }
      d.reload();
    } catch (err) {
      console.error('Recalculate month account balance error:', err);
      window.alert('Could not recalculate that account balance. Please try again.');
    }
  }

  async function updateFixedExpenseConfig(expense, updater, options = {}) {
    try {
      if (options.monthSpecificAmount === true && expense.variable && !expense.annualExpenseId) {
        const nextExpense = updater({
          ...expense,
          amount: expense.amount ?? 0,
        });
        await updateSettingsField(
          dataUid,
          `fixedExpenseAmountOverrides.${monthKey}.${expense.id}`,
          round2(nextExpense.amount || 0)
        );
        d.reload();
        return;
      }

      if (expense.annualExpenseId) {
        const updatedAnnual = (d.settings?.annualFixedExpenses || []).map((item) => (
          item.id === expense.annualExpenseId ? updater(item) : item
        ));
        await saveSettings(dataUid, { annualFixedExpenses: updatedAnnual });
        d.reload();
        return;
      }

      const updated = (d.settings?.fixedExpenses || []).map((item) => (
        item.id === expense.id ? updater(item) : item
      ));
      await saveSettings(dataUid, { fixedExpenses: updated });
      d.reload();
    } catch (err) {
      console.error('Update fixed expense config error:', err);
      window.alert('Could not save that fixed expense change. Please try again.');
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
      console.error('Budget transfer error:', err);
      window.alert('Could not complete that transfer. Please try again.');
    }
  }

  async function handlePaycheckConfirm(paycheckDoc) {
    try {
      const paycheckId = await addPaycheck(dataUid, paycheckDoc);

      const currentOverrides = d.monthlyBudgetOverrides?.[monthKey] || {};
      const categoryFundingAdjustments = calculateCategoryFundingFromAllocationResult(
        paycheckDoc.allocationResult,
        d.fixedExpenses || []
      );
      await Promise.all(
        Object.entries(categoryFundingAdjustments)
          .filter(([, funded]) => (funded || 0) > 0)
          .map(([category, item]) => saveMonthlyBudgetOverride(
            dataUid,
            monthKey,
            category,
            round2((currentOverrides[category] || 0) + (item || 0))
          ))
      );

      const savingsContributions = paycheckDoc.allocationResult?.savingsContributions || {};
      await Promise.all(
        (d.savingsBuckets || [])
          .filter((bucket) => (savingsContributions[bucket.id]?.amount || 0) > 0)
          .map((bucket) => updateBucketBalance(
            dataUid,
            bucket.id,
            round2((bucket.balance || 0) + savingsContributions[bucket.id].amount)
          ))
      );

      const investingContribution = paycheckDoc.allocationResult?.investingContribution || 0;
      if (investingContribution > 0) {
        await updateInvestingBalance(dataUid, round2((d.investingBalance || 0) + investingContribution));
        await logInvestingTransfer(dataUid, {
          type: 'deposit',
          amount: investingContribution,
          monthKey,
          note: 'Paycheck allocation',
          paycheckId,
          fromBalanceBefore: d.budgetLeft || 0,
          fromBalanceAfter: round2((d.budgetLeft || 0) - investingContribution),
          toBalanceBefore: d.investingBalance || 0,
          toBalanceAfter: round2((d.investingBalance || 0) + investingContribution),
        });
      }

      d.reload();
    } catch (err) {
      console.error('Paycheck save error:', err);
      window.alert('Could not save that paycheck. Please try again.');
      throw err;
    }
  }

  async function handleDeletePaycheck(paycheck) {
    if (!window.confirm('Delete this paycheck and roll back its allocations?')) return;

    try {
      const investingContribution = paycheck.allocationResult?.investingContribution || 0;
      if (investingContribution > 0 && round2(d.investingBalance || 0) < round2(investingContribution)) {
        window.alert('This paycheck funded Investing, but some of that money has already been moved or transferred out. Move it back into Investing before deleting the paycheck.');
        return;
      }

      const savingsContributions = paycheck.allocationResult?.savingsContributions || {};
      const depletedSavingsBucket = (d.savingsBuckets || []).find((bucket) => {
        const contributedAmount = round2(savingsContributions[bucket.id]?.amount || 0);
        if (contributedAmount <= 0) return false;
        return round2(bucket.balance || 0) < contributedAmount;
      });
      if (depletedSavingsBucket) {
        window.alert(`This paycheck funded ${depletedSavingsBucket.name}, but some of that money has already been moved or transferred out. Move it back into ${depletedSavingsBucket.name} before deleting the paycheck.`);
        return;
      }

      const currentOverrides = d.monthlyBudgetOverrides?.[monthKey] || {};
      const categoryFundingAdjustments = calculateCategoryFundingFromAllocationResult(
        paycheck.allocationResult,
        d.fixedExpenses || []
      );
      await Promise.all(
        Object.entries(categoryFundingAdjustments)
          .filter(([, funded]) => (funded || 0) > 0)
          .map(([category, item]) => saveMonthlyBudgetOverride(
            dataUid,
            monthKey,
            category,
            round2((currentOverrides[category] || 0) - (item || 0))
          ))
      );

      await Promise.all(
        (d.savingsBuckets || [])
          .filter((bucket) => (savingsContributions[bucket.id]?.amount || 0) > 0)
          .map((bucket) => updateBucketBalance(
            dataUid,
            bucket.id,
            round2(Math.max(0, (bucket.balance || 0) - (savingsContributions[bucket.id].amount || 0)))
          ))
      );

      if (investingContribution > 0) {
        await updateInvestingBalance(dataUid, round2(Math.max(0, (d.investingBalance || 0) - investingContribution)));

        const autoInvestingExpense = (d.expenses || []).find((expense) =>
          expense.type === 'investingTransfer' &&
          expense.monthKey === monthKey &&
          (expense.paycheckId === paycheck.id ||
            (
              !expense.paycheckId &&
              expense.amount === investingContribution &&
              expense.notes === 'Auto-logged from paycheck allocation to investing'
            ))
        );
        if (autoInvestingExpense) {
          await deleteExpense(dataUid, autoInvestingExpense.id);
        }

        const autoInvestingTransfer = (d.transfers || []).find((transfer) =>
          transfer.type === 'investing_deposit' &&
          transfer.monthKey === monthKey &&
          (transfer.paycheckId === paycheck.id ||
            (
              !transfer.paycheckId &&
              transfer.amount === investingContribution &&
              transfer.note === 'Paycheck allocation'
            ))
        );
        if (autoInvestingTransfer) {
          await deleteTransfer(dataUid, autoInvestingTransfer.id);
        }
      }

      await deletePaycheck(dataUid, paycheck.id);
      setExpandedPc((prev) => (prev === paycheck.id ? null : prev));
      d.reload();
    } catch (err) {
      console.error('Delete paycheck error:', err);
      window.alert('Could not revert that paycheck. Please try again.');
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

  if (d.loading) return <Spinner />;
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
            categories: !allCollapsed,
            fixed: !allCollapsed,
            paychecks: !allCollapsed,
            transactions: !allCollapsed,
            accounts: !allCollapsed,
          })}
        >
          {allCollapsed ? 'Show All' : 'Hide All'}
        </button>
      </div>

      <div className={styles.actions}>
        <button className={styles.actionBtn} onClick={() => setShowExpenseForm(true)}>Log Expense</button>
        <button className={`${styles.actionBtn} ${styles.actionBtnSecondary}`} onClick={() => setShowPaycheckForm(true)}>Log Paycheck</button>
      </div>

      <section className={styles.section}>
        <SectionHeader title="Category Summary" collapsed={collapsed.categories} onToggle={() => setCollapsed((prev) => ({ ...prev, categories: !prev.categories }))} />
        {!collapsed.categories && <div className={styles.categoryList}>
          {CATEGORY_ORDER.map((category) => {
            return (
              <CategoryBar
                key={category}
                name={category}
                budget={d.effectiveBudgets?.[category] || 0}
                rollover={round2(d.rollover?.[category] || 0)}
                spent={categorySpent[category] || 0}
                onBudgetEdit={(newAmount) => handleBudgetEdit(category, newAmount)}
                onRemainingEdit={(newAmount) => handleCategoryRemainingEdit(category, newAmount)}
                onTransfer={() => setTransferSource(`cat:${category}`)}
              />
            );
          })}
        </div>}
      </section>

      <section className={styles.section}>
        <div className={styles.txHeader}>
          <div className={styles.txHeaderMain}>
            <div className={styles.txTitleRow}>
              <h2 className={styles.sectionTitle}>{`Transactions (${sortedExpenses.length})`}</h2>
              <div className={styles.txControls}>
                <select className={styles.filterSelect} value={sortMode} onChange={(e) => setSortMode(e.target.value)}>
                  <option value="date_desc">Date (Newest First)</option>
                  <option value="date_asc">Date (Oldest First)</option>
                  <option value="category">Category</option>
                  <option value="payment">Payment Method</option>
                </select>
              </div>
            </div>
          </div>
          <button type="button" className={styles.sectionToggle} onClick={() => setCollapsed((prev) => ({ ...prev, transactions: !prev.transactions }))}>
            {collapsed.transactions ? 'Show' : 'Hide'}
          </button>
        </div>
        {!collapsed.transactions && (sortedExpenses.length === 0 ? (
          <p className={styles.empty}>No expenses logged this month.</p>
        ) : (
          <div className={styles.txList}>
            {sortedExpenses.map((expense) => {
              const isCashIn = expense.type === 'cashIn';
              const isFixedPayment = isFixedPaymentExpense(expense);
              const isRefund = !isCashIn && !isFixedPayment && (expense.amount ?? 0) < 0;
              const isFixedCardTx = isFixedCardTransaction(expense);
              const noteText = expense.notes?.trim();
              return (
                <div key={expense.id} className={styles.txRow}>
                  <div className={styles.txLeft}>
                    <span className={styles.txDate}>{fmtDate(expense.date)}</span>
                    <span className={styles.txDesc}>{expense.description}</span>
                    <div className={styles.txTags}>
                      {expense.category && <span className={styles.tag}>{expense.category}</span>}
                      {isCashIn && <span className={styles.tagCashIn}>Cash In</span>}
                      {isRefund && <span className={styles.tagRefund}>Refund</span>}
                      {isFixedCardTx && <span className={styles.tagGray}>Fixed Card</span>}
                      {!isCashIn && expense.account && (
                        <span className={String(expense.account).includes('Venmo') ? styles.tagVenmo : styles.tagGray}>{expense.account}</span>
                      )}
                    </div>
                    {noteText && (
                      <p className={styles.txNote}>
                        <span className={styles.txNoteLabel}>Note:</span> {noteText}
                      </p>
                    )}
                  </div>
                  <div className={styles.txRight}>
                    <span className={isCashIn || isRefund ? styles.txAmountCredit : styles.txAmount}>
                      {isCashIn ? `+${fmtAmount(Math.abs(expense.amount))}` : fmtAmount(expense.amount)}
                    </span>
                    <div className={styles.txActions}>
                      {isFixedCardTx ? (
                        <button
                          className={styles.iconBtn}
                          onClick={() => handleUnpay(expense.fixedExpenseId)}
                          title="Undo fixed payment"
                        >
                          Undo
                        </button>
                      ) : (
                        <>
                          <button className={styles.iconBtn} onClick={() => setEditExpense(expense)} title="Edit">Edit</button>
                          <button className={styles.iconBtnDanger} onClick={() => handleDeleteExpense(expense.id)} title="Delete">Delete</button>
                        </>
                      )}
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        ))}
      </section>

      <section className={styles.section}>
        <SectionHeader title={`Paychecks (${(d.paychecks || []).length})`} collapsed={collapsed.paychecks} onToggle={() => setCollapsed((prev) => ({ ...prev, paychecks: !prev.paychecks }))} />
        {!collapsed.paychecks && ((d.paychecks || []).length === 0
          ? <p className={styles.empty}>No paychecks logged this month.</p>
          : (d.paychecks || []).map((paycheck) => (
              <PaycheckRow
                key={paycheck.id}
                paycheck={paycheck}
                expanded={expandedPc === paycheck.id}
                onToggle={() => setExpandedPc((prev) => (prev === paycheck.id ? null : paycheck.id))}
                onDelete={() => handleDeletePaycheck(paycheck)}
              />
            )))}
      </section>

      <section className={styles.section}>
        <SectionHeader title="Fixed Expenses" collapsed={collapsed.fixed} onToggle={() => setCollapsed((prev) => ({ ...prev, fixed: !prev.fixed }))} />
        {!collapsed.fixed && <>
        <div className={styles.fixedFundingList}>
          {fixedFunding.map((item) => (
            <div key={item.id} className={styles.fixedFundingCard}>
              <div className={styles.fixedFundingTop}>
                <span className={styles.fixedFundingName}>{item.name}</span>
                <span className={styles.fixedFundingAmount}>{fmtAmount(item.funded)} / {fmtAmount(item.target)}</span>
              </div>
              <div className={styles.fixedFundingTrack}>
                <div
                  className={styles.fixedFundingFill}
                  style={{ width: `${item.target > 0 ? Math.min(100, (item.funded / item.target) * 100) : 0}%` }}
                />
              </div>
            </div>
          ))}
        </div>
        <div className={styles.fixedList}>
          {(d.fixedExpenses || []).map((expense) => {
            const payment = fixedPaymentLookup[expense.id];
            return (
              <FixedExpenseRow
                key={expense.id}
                expense={expense}
                paid={!!payment}
                paidAmount={payment?.amount}
                paidByCard={payment?.paidByCard}
                cardUsed={payment?.cardUsed}
                creditCards={Array.isArray(d.settings?.creditCards)
                  ? d.settings.creditCards
                  : []}
                onMarkPaid={handleMarkFixedPaid}
                onUnpay={handleUnpay}
                onAmountChange={async (_expenseId, newAmount) => updateFixedExpenseConfig(expense, (item) => ({ ...item, amount: newAmount }), { monthSpecificAmount: expense.variable === true })}
                onDueDayChange={async (_expenseId, dueDay) => updateFixedExpenseConfig(expense, (item) => ({ ...item, dueDay: dueDay ?? null }))}
              />
            );
          })}
          {(d.fixedExpenses || []).length === 0 && <p className={styles.empty}>No fixed expenses configured.</p>}
        </div>
        </>}
      </section>

      <section className={styles.section}>
        <SectionHeader title="Account Balances" collapsed={collapsed.accounts} onToggle={() => setCollapsed((prev) => ({ ...prev, accounts: !prev.accounts }))} />
        {!collapsed.accounts && <div className={styles.accountList}>
          <AccountBalance
            name="Checking"
            balance={CheckingBalance}
            auditBalance={auditForMonth['Checking'] ?? null}
            hasTransactions={(d.expenses || []).some((expense) => matchesMoneyAccount(expense.account, 'Checking'))}
            onAuditSave={handleAuditSave}
            onAuditRecalculate={handleAuditRecalculate}
          />
          <AccountBalance
            name="Savings"
            balance={SavingsBalance}
            auditBalance={auditForMonth['Savings'] ?? null}
            hasTransactions={(d.expenses || []).some((expense) => matchesMoneyAccount(expense.account, 'Savings'))}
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

      <ExpenseForm
        open={showExpenseForm || !!editExpense}
        initial={editExpense}
        creditCards={Array.isArray(d.settings?.creditCards)
          ? d.settings.creditCards
          : []}
        onSave={(data) => handleExpenseSave(data, editExpense?.id)}
        onClose={() => {
          setShowExpenseForm(false);
          setEditExpense(null);
        }}
      />

      <PaycheckForm
        open={showPaycheckForm}
        monthKey={monthKey}
        fixedExpenses={d.fixedExpenses || []}
        categoryBudgets={d.categoryBudgets || {}}
        paychecksThisMonth={d.paychecks || []}
        savingsBuckets={(d.savingsBuckets || []).filter((bucket) => bucket.id !== 'investing')}
        onConfirm={handlePaycheckConfirm}
        onClose={() => setShowPaycheckForm(false)}
      />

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

function PaycheckRow({ paycheck, expanded, onToggle, onDelete }) {
  const result = paycheck.allocationResult || {};
  return (
    <div className={styles.pcCard}>
      <button className={styles.pcHeader} onClick={onToggle}>
        <div className={styles.pcLeft}>
          <span className={styles.pcDate}>{fmtDate(paycheck.date)}</span>
          <span className={styles.pcAmount}>{fmtAmount(paycheck.amount)}</span>
        </div>
        <span className={styles.pcChevron}>{expanded ? '▲' : '▼'}</span>
      </button>

      {expanded && (
        <div className={styles.pcBreakdown}>
          <div className={styles.pcRouting}>
            <span>Deposit to Checking</span><span>{fmtAmount(paycheck.checkingAmount)}</span>
            {paycheck.savingsAmount > 0 && (
              <>
                <span>Direct deposit to Savings</span><span>{fmtAmount(paycheck.savingsAmount)}</span>
              </>
            )}
          </div>
          <p className={styles.empty}>Savings allocations stay virtual until you move real cash. External account transfers stay virtual in Checking until you move them into their real accounts.</p>

          {Object.values(result.fixedCoverage || {}).some((item) => item.funded > 0) && (
            <AllocationGroup title="Fixed Expenses Covered" color="blue">
              {Object.values(result.fixedCoverage || {}).filter((item) => item.funded > 0).map((item) => (
                <AllocationLine key={item.name} label={item.name} amount={item.funded} />
              ))}
            </AllocationGroup>
          )}

          {Object.values(result.variableCoverage || {}).some((item) => item.funded > 0) && (
            <AllocationGroup title="Variable Categories" color="green">
              {Object.entries(result.variableCoverage || {}).filter(([, item]) => item.funded > 0).map(([category, item]) => (
                <AllocationLine key={category} label={category} amount={item.funded} />
              ))}
            </AllocationGroup>
          )}

          {Object.values(result.savingsContributions || {}).some((item) => item.amount > 0) && (
            <AllocationGroup title="Savings" color="purple">
              {Object.values(result.savingsContributions || {}).filter((item) => item.amount > 0).map((item) => (
                <AllocationLine key={item.name} label={item.name} amount={item.amount} />
              ))}
            </AllocationGroup>
          )}

          <div className={styles.pcActions}>
            <button type="button" className={styles.iconBtnDanger} onClick={onDelete}>
              Revert Paycheck
            </button>
          </div>
        </div>
      )}
    </div>
  );
}

function AllocationGroup({ title, color, children }) {
  return (
    <div className={`${styles.allocGroup} ${styles[`allocGroup_${color}`]}`}>
      <p className={styles.allocTitle}>{title}</p>
      {children}
    </div>
  );
}

function AllocationLine({ label, amount }) {
  return (
    <div className={styles.allocLine}>
      <span>{label}</span>
      <span>{fmtAmount(amount)}</span>
    </div>
  );
}

function Spinner() {
  return <div className={styles.spinner}><div className={styles.spinnerRing} /></div>;
}

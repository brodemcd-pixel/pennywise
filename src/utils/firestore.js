// ============================================================
// Firestore Read/Write Functions
//
// IMPORTANT: All budget-data paths use `dataUid`, not `user.uid`.
// For the household owner, dataUid === user.uid.
// For a linked member, dataUid === owner's uid,
// so all reads/writes go to the owner's data subtree.
//
// Use getDataUid(user) to resolve dataUid, or consume it from
// HouseholdContext (preferred in components/pages).
//
// The only exception is settings/main for the current user's own
// account metadata (householdOwnerId, setupComplete) — those
// always use user.uid, never dataUid.
//
// Collection paths:
//   users/{dataUid}/settings/main       — budget config singleton
//   users/{dataUid}/expenses            — expense documents
//   users/{dataUid}/paychecks           — paycheck documents
//   users/{dataUid}/auditBalances       — account balance overrides
//   users/{dataUid}/savingsBuckets      — savings bucket state
//   users/{dataUid}/netWorth/{YYYY-MM}  — monthly net worth snapshots
//   householdCodes/{code}              — uid lookup for joining households
// ============================================================

import {
  doc,
  collection,
  getDoc,
  getDocs,
  setDoc as firestoreSetDoc,
  addDoc as firestoreAddDoc,
  updateDoc as firestoreUpdateDoc,
  deleteDoc,
  deleteField,
  query,
  where,
  orderBy,
  serverTimestamp,
} from 'firebase/firestore';
import { db } from '../firebase.js';
import { roundMoneyTree } from './budgetMath.js';

// ---------------------------------------------------------------------------
// Path helpers — all budget data paths use dataUid
// ---------------------------------------------------------------------------
const settingsDoc  = (uid)       => doc(db, 'users', uid, 'settings', 'main');
const expensesCol  = (uid)       => collection(db, 'users', uid, 'expenses');
const paychecksCol = (uid)       => collection(db, 'users', uid, 'paychecks');
const auditBalDoc  = (uid, key)  => doc(db, 'users', uid, 'auditBalances', key);
const auditBalCol  = (uid)       => collection(db, 'users', uid, 'auditBalances');
const bucketDoc    = (uid, id)   => doc(db, 'users', uid, 'savingsBuckets', id);
const bucketsCol   = (uid)       => collection(db, 'users', uid, 'savingsBuckets');
const transfersCol = (uid)       => collection(db, 'users', uid, 'transfers');  // Step 8
const netWorthDoc  = (uid, mk)   => doc(db, 'users', uid, 'netWorth', mk);
const netWorthCol  = (uid)       => collection(db, 'users', uid, 'netWorth');
const householdCodesCol = ()     => collection(db, 'householdCodes');

// householdCodes lives at root — always use actual user.uid (never dataUid)
const householdCodeDoc = (code)  => doc(db, 'householdCodes', code);

async function setDoc(ref, data, options) {
  return firestoreSetDoc(ref, roundMoneyTree(data), options);
}

async function addDoc(ref, data) {
  return firestoreAddDoc(ref, roundMoneyTree(data));
}

async function updateDoc(ref, data) {
  return firestoreUpdateDoc(ref, roundMoneyTree(data));
}

async function createUniqueHouseholdCode() {
  for (let attempt = 0; attempt < 10; attempt += 1) {
    const code = crypto.randomUUID().replace(/-/g, '').slice(0, 8).toLowerCase();
    const snap = await getDoc(householdCodeDoc(code));
    if (!snap.exists()) return code;
  }
  throw new Error('Unable to generate a unique household code.');
}

// ---------------------------------------------------------------------------
// Household: dataUid resolution
// ---------------------------------------------------------------------------

/**
 * Resolve the data uid for a user.
 * Reads the user's OWN settings/main (always by user.uid) to check for
 * householdOwnerId. If found, that uid owns the budget data. Otherwise
 * the user is the owner and we use their own uid.
 *
 * Called once at login by HouseholdContext. Components should consume
 * dataUid from HouseholdContext rather than calling this directly.
 *
 * @param {import('firebase/auth').User} user
 * @returns {Promise<string>} dataUid
 */
export async function getDataUid(user) {
  const snap = await getDoc(settingsDoc(user.uid));
  if (snap.exists()) {
    const { householdOwnerId } = snap.data();
    if (householdOwnerId) return householdOwnerId;
  }
  return user.uid;
}

// ---------------------------------------------------------------------------
// Household: codes + linking
// ---------------------------------------------------------------------------

/**
 * Create a household link code for the owner.
 * Code = first 8 characters of the owner's uid.
 * Writes to householdCodes/{code} with { ownerUid }.
 *
 * @param {string} ownerUid — the household owner's uid
 * @returns {string} the 8-char code
 */
export async function createHouseholdCode(ownerUid) {
  const code = await createUniqueHouseholdCode();
  await setDoc(householdCodeDoc(code), { ownerUid });
  return code;
}

export async function ensureOwnerHouseholdCode(ownerUid) {
  const settings = await getSettings(ownerUid);
  const savedCode = String(settings?.householdCode || '').trim().toLowerCase();
  const existingSnap = await getDocs(query(householdCodesCol(), where('ownerUid', '==', ownerUid)));
  const existingDocs = existingSnap.docs;

  if (savedCode) {
    if (!existingDocs.some((docSnap) => docSnap.id === savedCode)) {
      await setDoc(householdCodeDoc(savedCode), { ownerUid });
    }
    await Promise.all(
      existingDocs
        .filter((docSnap) => docSnap.id !== savedCode)
        .map((docSnap) => deleteDoc(docSnap.ref))
    );
    return savedCode;
  }

  const newCode = await createUniqueHouseholdCode();
  await setDoc(householdCodeDoc(newCode), { ownerUid });
  await Promise.all(existingDocs.map((docSnap) => deleteDoc(docSnap.ref)));
  await saveSettings(ownerUid, { householdCode: newCode });
  return newCode;
}

export async function getOwnerHouseholdCode(ownerUid) {
  const snap = await getDocs(query(householdCodesCol(), where('ownerUid', '==', ownerUid)));
  return snap.docs[0]?.id || '';
}

/**
 * Look up a household code to retrieve the owner's uid.
 * @param {string} code — 8-char code entered by linking user
 * @returns {string|null} ownerUid, or null if code not found
 */
export async function lookupHouseholdCode(code) {
  const trimmed = code.trim().toLowerCase();
  const snap = await getDoc(householdCodeDoc(trimmed));
  if (snap.exists()) {
    return snap.data().ownerUid;
  }

  return null;
}

/**
 * Link a user to a household owner.
 * Writes householdOwnerId to the linking user's OWN settings/main (by their uid).
 *
 * @param {string} userUid — uid of the user who is joining
 * @param {string} ownerUid — uid of the household owner
 */
export async function setHouseholdOwnerId(userUid, ownerUid) {
  await setDoc(settingsDoc(userUid), { householdOwnerId: ownerUid, setupComplete: true }, { merge: true });
}

/**
 * Unlink a household member from the owner.
 * Removes householdOwnerId and resets setupComplete so Setup.jsx re-runs.
 * @param {string} userUid — the linked member's actual uid
 */
export async function unlinkHousehold(userUid) {
  await updateDoc(settingsDoc(userUid), {
    householdOwnerId: deleteField(),
    setupComplete: false,
  });
}

/**
 * Mark the household setup as complete.
 * Writes to the user's OWN settings/main (by their uid, not dataUid).
 *
 * @param {string} userUid — always the actual user's uid, not dataUid
 */
export async function markSetupComplete(userUid) {
  await setDoc(settingsDoc(userUid), { setupComplete: true }, { merge: true });
}

/**
 * Save actual audit balance for an account (alias for setAuditBalance, kept for Reconcile page).
 * @param {string} uid
 * @param {string} monthKey
 * @param {string} accountName
 * @param {number} balance
 */
export async function saveAuditBalance(uid, monthKey, accountName, balance) {
  return setAuditBalance(uid, monthKey, accountName, balance);
}

// ---------------------------------------------------------------------------
// Settings (budget config — all use dataUid)
// ---------------------------------------------------------------------------

/**
 * Fetch settings/main. Returns null if it doesn't exist yet.
 * Pass dataUid for budget data; pass user.uid to read own account metadata.
 */
export async function getSettings(uid) {
  const snap = await getDoc(settingsDoc(uid));
  return snap.exists() ? snap.data() : null;
}

/**
 * Write (merge) settings/main.
 */
export async function saveSettings(uid, data) {
  await setDoc(settingsDoc(uid), data, { merge: true });
}

/**
 * Update a specific field path in settings/main.
 * e.g. updateSettingsField(dataUid, 'categoryBudgets.Groceries', 750)
 */
export async function updateSettingsField(uid, fieldPath, value) {
  await updateDoc(settingsDoc(uid), { [fieldPath]: value });
}

// ---------------------------------------------------------------------------
// Expenses (all use dataUid)
// ---------------------------------------------------------------------------

export async function getExpensesByMonth(uid, monthKey) {
  const q = query(expensesCol(uid), where('monthKey', '==', monthKey), orderBy('date', 'asc'));
  const snap = await getDocs(q);
  return snap.docs.map(d => ({ id: d.id, ...d.data() }));
}

export async function getExpensesByYear(uid, year) {
  const startKey = `${year}-01`;
  const endKey   = `${year}-12`;
  const q = query(
    expensesCol(uid),
    where('monthKey', '>=', startKey),
    where('monthKey', '<=', endKey),
    orderBy('monthKey', 'asc')
  );
  const snap = await getDocs(q);
  return snap.docs.map(d => ({ id: d.id, ...d.data() }));
}

export async function addExpense(uid, expense) {
  const ref = await addDoc(expensesCol(uid), { ...expense, createdAt: serverTimestamp() });
  return ref.id;
}

export async function updateExpense(uid, expenseId, updates) {
  await updateDoc(doc(expensesCol(uid), expenseId), { ...updates, updatedAt: serverTimestamp() });
}

export async function deleteExpense(uid, expenseId) {
  await deleteDoc(doc(expensesCol(uid), expenseId));
}

// ---------------------------------------------------------------------------
// Fixed Expense Payments (all use dataUid)
// ---------------------------------------------------------------------------

export async function getFixedExpensePayments(uid, monthKey) {
  const q = query(
    expensesCol(uid),
    where('monthKey', '==', monthKey),
    where('isFixed', '==', true)
  );
  const snap = await getDocs(q);
  return snap.docs.map(d => ({ id: d.id, ...d.data() }));
}

export async function markFixedExpensePaid(uid, monthKey, fixedExpense, actualAmount, options = {}) {
  const paidByCard = options.paidByCard === true;
  const cardUsed = options.cardUsed || null;
  return addExpense(uid, {
    date:           new Date().toISOString().slice(0, 10),
    description:    fixedExpense.name,
    category:       fixedExpense.category || null,
    account:        paidByCard && cardUsed ? cardUsed : (fixedExpense.account || 'Checking'),
    amount:         actualAmount,
    notes:          'Fixed expense',
    monthKey,
    isFixed:        true,
    type:           'fixedExpensePayment',
    fixedExpenseId: fixedExpense.id,
    paidByCard,
    cardUsed,
  });
}

// ---------------------------------------------------------------------------
// Paychecks (all use dataUid)
// ---------------------------------------------------------------------------

export async function getPaychecksByMonth(uid, monthKey) {
  const q = query(paychecksCol(uid), where('monthKey', '==', monthKey), orderBy('date', 'asc'));
  const snap = await getDocs(q);
  return snap.docs.map(d => ({ id: d.id, ...d.data() }));
}

export async function getPaychecksByYear(uid, year) {
  const startKey = `${year}-01`;
  const endKey   = `${year}-12`;
  const q = query(
    paychecksCol(uid),
    where('monthKey', '>=', startKey),
    where('monthKey', '<=', endKey),
    orderBy('monthKey', 'asc')
  );
  const snap = await getDocs(q);
  return snap.docs.map(d => ({ id: d.id, ...d.data() }));
}

export async function addPaycheck(uid, paycheck) {
  const ref = await addDoc(paychecksCol(uid), { ...paycheck, createdAt: serverTimestamp() });
  return ref.id;
}

export async function deletePaycheck(uid, paycheckId) {
  await deleteDoc(doc(paychecksCol(uid), paycheckId));
}

export async function deleteTransfer(uid, transferId) {
  await deleteDoc(doc(transfersCol(uid), transferId));
}

// ---------------------------------------------------------------------------
// Audit Balances (all use dataUid)
// Field key convention: account names use underscores (Checking, Savings)
// ---------------------------------------------------------------------------

export async function getAuditBalance(uid, monthKey) {
  const snap = await getDoc(auditBalDoc(uid, monthKey));
  return snap.exists() ? snap.data() : null;
}

export async function getAllAuditBalances(uid) {
  const snap = await getDocs(auditBalCol(uid));
  const result = {};
  snap.forEach(d => { result[d.id] = d.data(); });
  return result;
}

/**
 * Set an audit balance override for a month.
 * @param {string} uid — dataUid
 * @param {string} monthKey
 * @param {string} accountName — 'Checking' or 'Savings'
 * @param {number} balance
 */
export async function setAuditBalance(uid, monthKey, accountName, balance, computedBalance = null) {
  const fieldKey = accountName.replace(/ /g, '_'); // → Checking or Savings
  const data = { [fieldKey]: balance };
  if (computedBalance != null) {
    data[`${fieldKey}_base`] = computedBalance;
  }
  await setDoc(auditBalDoc(uid, monthKey), data, { merge: true });
}

export async function clearAuditBalance(uid, monthKey, accountName) {
  const fieldKey = accountName.replace(/ /g, '_');
  await setDoc(auditBalDoc(uid, monthKey), {
    [fieldKey]: deleteField(),
    [`${fieldKey}_base`]: deleteField(),
  }, { merge: true });
}

// ---------------------------------------------------------------------------
// Savings Buckets (all use dataUid)
// ---------------------------------------------------------------------------

export async function getSavingsBuckets(uid) {
  const snap = await getDocs(bucketsCol(uid));
  return snap.docs.map(d => ({ id: d.id, ...d.data() }));
}

export async function updateBucketBalance(uid, bucketId, newBalance) {
  await updateDoc(bucketDoc(uid, bucketId), { balance: newBalance, updatedAt: serverTimestamp() });
}

export async function updateBucketTarget(uid, bucketId, target) {
  await updateDoc(bucketDoc(uid, bucketId), { target, updatedAt: serverTimestamp() });
}

export async function deleteSavingsBucket(uid, bucketId) {
  await deleteDoc(bucketDoc(uid, bucketId));
}

export async function saveSavingsBuckets(uid, buckets) {
  await Promise.all(
    buckets.map(bucket => setDoc(bucketDoc(uid, bucket.id), bucket, { merge: true }))
  );
}

// ---------------------------------------------------------------------------
// Credit Card Paid-Off + linked payoff expense (uses dataUid)
// ---------------------------------------------------------------------------

/** Stable field key for card name under creditCardPaidOff / creditCardPayoffExpenseIds */
export function creditCardSettingsFieldKey(cardName) {
  return cardName.replace(/[^a-zA-Z0-9]/g, '_');
}

/**
 * Set paid-off flag and optional link to the Checking expense created for the payoff.
 * Pass payoffExpenseId null when clearing (Unpay); removes the nested expense id field.
 */
export async function setCreditCardPayoffState(uid, monthKey, cardName, paidOff, payoffExpenseId) {
  const key = creditCardSettingsFieldKey(cardName);
  const updates = {
    [`creditCardPaidOff.${monthKey}.${key}`]: paidOff,
  };
  if (payoffExpenseId) {
    updates[`creditCardPayoffExpenseIds.${monthKey}.${key}`] = payoffExpenseId;
  } else {
    updates[`creditCardPayoffExpenseIds.${monthKey}.${key}`] = deleteField();
  }
  await updateDoc(settingsDoc(uid), updates);
}

/** Statement / payment due day (1–31) per card; stored under creditCardDueDays.{sanitizedCardName} */
export async function setCreditCardDueDay(uid, cardName, dueDay) {
  const key = creditCardSettingsFieldKey(cardName);
  const path = `creditCardDueDays.${key}`;
  if (dueDay == null || dueDay === '') {
    await updateDoc(settingsDoc(uid), { [path]: deleteField() });
    return;
  }
  const n = Number(dueDay);
  if (Number.isNaN(n)) return;
  const clamped = Math.min(31, Math.max(1, Math.round(n)));
  await updateDoc(settingsDoc(uid), { [path]: clamped });
}

// ---------------------------------------------------------------------------
// First-Login Seed (uses dataUid for budget data)
// ---------------------------------------------------------------------------

/**
 * Seed all default data for a brand-new household owner.
 * Sets setupComplete: false — Setup.jsx will set it to true after
 * the user enters opening balances.
 *
 * @param {string} uid — dataUid (owner's uid)
 * @param {Object} defaults
 */
export async function seedUserDefaults(uid, defaults) {
  await setDoc(settingsDoc(uid), {
    categoryBudgets:     defaults.categoryBudgets,
    fixedExpenses:       defaults.fixedExpenses,
    annualFixedExpenses: [],
    personalAllocations: defaults.personalAllocations,
    accounts:            defaults.accounts,
    openingBalances:     { 'Checking': 0, 'Savings': 0 },
    creditCardPaidOff:          {},
    creditCardPayoffExpenseIds: {},
    creditCardDueDays:          {},
    setupComplete:       false,   // Setup.jsx sets this true after opening balances
    budgetStartMonthKey: defaults.budgetStartMonthKey || null, // Step 4
    investingBalance:    0,       // Step 3
    budgetLeft:          0,       // Step 5
    monthlyBudgetOverrides: {},   // Step 7
    createdAt:           serverTimestamp(),
  });

  await saveSavingsBuckets(uid, defaults.savingsBuckets);
}

// ---------------------------------------------------------------------------
// Investing Account (Step 3)
// ---------------------------------------------------------------------------

/**
 * Update the investing account balance.
 * @param {string} uid — dataUid
 * @param {number} newBalance
 */
export async function updateInvestingBalance(uid, newBalance) {
  await updateDoc(settingsDoc(uid), { investingBalance: newBalance });
}

/**
 * Log an investing transfer (deposit or withdrawal) and update balances.
 * @param {string} uid
 * @param {Object} params
 * @param {'deposit'|'withdrawal'} params.type
 * @param {number} params.amount
 * @param {string} params.monthKey
 * @param {number} params.newInvestingBalance
 * @param {number} params.newSavingsAuditBalance — if set, records Savings audit balance
 */
export async function logInvestingTransfer(uid, {
  type,
  amount,
  monthKey,
  note = '',
  paycheckId = null,
  fromBalanceBefore = null,
  fromBalanceAfter = null,
  toBalanceBefore = null,
  toBalanceAfter = null,
}) {
  await addDoc(transfersCol(uid), {
    date:       serverTimestamp(),
    fromBucket: type === 'deposit' ? 'Budget Left' : 'Investing',
    toBucket:   type === 'deposit' ? 'Investing' : 'Budget Left',
    amount,
    note:       note || (type === 'deposit' ? 'Investing allocation from leftover budget' : 'Investing withdrawal back to budget'),
    monthKey,
    type:       `investing_${type}`,
    paycheckId,
    fromBalanceBefore,
    fromBalanceAfter,
    toBalanceBefore,
    toBalanceAfter,
  });
}

// ---------------------------------------------------------------------------
// Budget Left (Step 5)
// ---------------------------------------------------------------------------

/**
 * Update the unallocated "budget left" pool.
 * @param {string} uid
 * @param {number} newAmount
 */
export async function updateBudgetLeft(uid, newAmount) {
  await updateDoc(settingsDoc(uid), { budgetLeft: newAmount });
}

// ---------------------------------------------------------------------------
// Monthly Budget Overrides (Step 7)
// ---------------------------------------------------------------------------

/**
 * Save a per-month budget override for a specific category.
 * @param {string} uid
 * @param {string} monthKey
 * @param {string} category
 * @param {number} amount
 */
export async function saveMonthlyBudgetOverride(uid, monthKey, category, amount) {
  const fieldPath = `monthlyBudgetOverrides.${monthKey}.${category}`;
  await updateDoc(settingsDoc(uid), { [fieldPath]: amount });
}

// ---------------------------------------------------------------------------
// Transfers (Step 8)
// ---------------------------------------------------------------------------

/**
 * Add a transfer document.
 * @param {string} uid
 * @param {Object} transfer — { fromBucket, toBucket, amount, note, monthKey }
 * @returns {string} transfer document id
 */
export async function addTransfer(uid, transfer) {
  const ref = await addDoc(transfersCol(uid), {
    ...transfer,
    date: serverTimestamp(),
  });
  return ref.id;
}

/**
 * Get all transfers, sorted by date descending.
 * @param {string} uid
 * @returns {Array}
 */
export async function getAllTransfers(uid) {
  const q = query(transfersCol(uid), orderBy('date', 'desc'));
  const snap = await getDocs(q);
  return snap.docs.map(d => ({ id: d.id, ...d.data() }));
}

/**
 * Get transfers for a specific month.
 * @param {string} uid
 * @param {string} monthKey
 * @returns {Array}
 */
export async function getTransfersByMonth(uid, monthKey) {
  const q = query(
    transfersCol(uid),
    where('monthKey', '==', monthKey),
    orderBy('date', 'desc')
  );
  const snap = await getDocs(q);
  return snap.docs.map(d => ({ id: d.id, ...d.data() }));
}

// ---------------------------------------------------------------------------
// Net Worth (all use dataUid)
// ---------------------------------------------------------------------------

export async function getNetWorthByMonth(uid, monthKey) {
  const snap = await getDoc(netWorthDoc(uid, monthKey));
  return snap.exists() ? snap.data() : null;
}

export async function saveNetWorthField(uid, monthKey, key, value) {
  await setDoc(netWorthDoc(uid, monthKey), { [key]: value }, { merge: true });
}

export async function getAllNetWorth(uid) {
  const snap = await getDocs(netWorthCol(uid));
  const result = {};
  snap.forEach(d => { result[d.id] = d.data(); });
  return result;
}

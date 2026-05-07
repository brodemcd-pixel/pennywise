// ============================================================
// First-Login Seed Logic
// Called on every login — safe no-op if data already exists.
// NEVER overwrites existing data.
// ============================================================

import { getSettings, seedUserDefaults, ensureOwnerHouseholdCode } from './firestore.js';
import {
  DEFAULT_CATEGORY_BUDGETS,
  DEFAULT_FIXED_EXPENSES,
  DEFAULT_SAVINGS_BUCKETS,
  ALL_ACCOUNTS,
  DEFAULT_PERSONAL_ALLOCATIONS,
  toMonthKey,
} from './constants.js';

/**
 * Run first-login seed if this is a brand-new household owner.
 * Safe to call on every login — reads settings/main first and
 * returns false immediately if data already exists.
 *
 * For linked household members (dataUid !== user.uid), seeding is
 * skipped entirely — they share the owner's existing data.
 *
 * @param {string} userUid  — the authenticated user's actual uid
 * @param {string} dataUid  — resolved owner uid (from HouseholdContext)
 * @returns {boolean} true if seeding ran, false otherwise
 */
export async function maybeRunFirstLoginSeed(userUid, dataUid) {
  // Linked member: skip seeding entirely — owner's data already exists
  if (dataUid !== userUid) return false;

  // Check whether the owner's settings/main already exists
  const existing = await getSettings(dataUid);
  if (existing !== null) return false;

  // Compute the current month key for Step 4 — rollover starts at 0
  // for any month at or before this key
  const now = new Date();
  const currentMonthKey = toMonthKey(now.getFullYear(), now.getMonth() + 1);

  // New owner — seed defaults and create household link code
  await seedUserDefaults(dataUid, {
    categoryBudgets:     DEFAULT_CATEGORY_BUDGETS,
    fixedExpenses:       DEFAULT_FIXED_EXPENSES,
    savingsBuckets:      DEFAULT_SAVINGS_BUCKETS,
    accounts:            ALL_ACCOUNTS,
    personalAllocations: DEFAULT_PERSONAL_ALLOCATIONS,
    budgetStartMonthKey: currentMonthKey, // Step 4: rollover is 0 at/before this month
  });

  // Write household code so a partner can link to this account
  await ensureOwnerHouseholdCode(dataUid);

  return true;
}

// ============================================================
// Application Constants
// Source of truth for default budgets, expenses, accounts,
// savings buckets, and categories.
// ============================================================

// ---------------------------------------------------------------------------
// SPENDING CATEGORIES
// Empty defaults — users configure their own categories and budgets
// during Setup and can edit them anytime in Settings.
// ---------------------------------------------------------------------------
export const DEFAULT_CATEGORY_BUDGETS = {};

export const CATEGORY_ORDER = [];

export const CATEGORY_GROUPS = {};

// ---------------------------------------------------------------------------
// FIXED EXPENSES
// Empty defaults — users add their own bills in Setup / Settings.
// ---------------------------------------------------------------------------
export const DEFAULT_FIXED_EXPENSES = [];

// ---------------------------------------------------------------------------
// ACCOUNTS
// Generic account names used as structural keys in the budget math.
// "Checking" = primary checking account, "Savings" = primary savings account.
// ---------------------------------------------------------------------------
export const MONEY_ACCOUNTS = ['Checking', 'Savings'];

export const CREDIT_CARDS = [];

export const ALL_ACCOUNTS = [...MONEY_ACCOUNTS, ...CREDIT_CARDS];

// ---------------------------------------------------------------------------
// SAVINGS BUCKETS
// Empty defaults — users create their own savings goals in Setup / Settings.
// ---------------------------------------------------------------------------
export const DEFAULT_SAVINGS_BUCKETS = [];

export const TRACKED_EXTERNAL_ACCOUNT_FLOWS = [];

export const TRACKED_EXTERNAL_ACCOUNT_NAMES = [];

// ---------------------------------------------------------------------------
// PERSONAL ALLOCATIONS
// Empty defaults — users can configure weekly-rate personal spending
// categories in Settings if they want them.
// ---------------------------------------------------------------------------
export const DEFAULT_PERSONAL_ALLOCATIONS = {};

// ---------------------------------------------------------------------------
// YEAR
// Dynamic — uses the current calendar year.
// ---------------------------------------------------------------------------
export const APP_YEAR = new Date().getFullYear();

export const MONTH_NAMES = [
  'January', 'February', 'March', 'April', 'May', 'June',
  'July', 'August', 'September', 'October', 'November', 'December',
];

export function toMonthKey(year, month) {
  return `${year}-${String(month).padStart(2, '0')}`;
}

export function parseMonthKey(key) {
  const [year, month] = key.split('-').map(Number);
  return { year, month };
}

export const ALL_MONTH_KEYS = Array.from({ length: 12 }, (_, i) =>
  toMonthKey(APP_YEAR, i + 1)
);

export const COLOR_THRESHOLDS = {
  green:  0.75,
  yellow: 1.0,
};

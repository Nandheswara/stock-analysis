/**
 * Firebase Finance Service
 * 
 * Handles all database operations for the Finance Tracker including:
 * - CRUD operations for investment categories and items
 * - CRUD operations for bank accounts
 * - CRUD operations for credit cards
 * - CRUD operations for monthly income
 * - Monthly snapshot computation and storage
 * - Real-time listeners with localStorage caching
 * - Impersonation support for admins
 * 
 * @module firebase-finance-service
 */

import { database } from './firebase-config.js';
import { getCurrentUser, waitForAuthReady } from './firebase-auth-service.js';
import { getEffectiveUserId } from './firebase-database-service.js';
import { 
    ref, 
    set, 
    get, 
    update, 
    onValue, 
    push 
} from "https://www.gstatic.com/firebasejs/11.1.0/firebase-database.js";
import { calculateAmortizationSchedule } from './services/finance/liabilities.js';

/**
 * Cache keys
 */
const CACHE_KEYS = {
    CATEGORIES: 'financeCategories',
    BANKS: 'financeBanks',
    CREDIT_CARDS: 'financeCreditCards',
    LOANS: 'financeLoans',
    EXPENSES: 'financeExpenses',
    INSURANCE: 'financeInsurance',
    INCOME: 'financeIncome',
    TAXES: 'financeTaxes',
    SNAPSHOTS: 'financeSnapshots',
    EPFO: 'financeEPFO',
    CIBIL: 'financeCibil'
};

const FINANCE_VIEW_SECTION_KEYS = Object.freeze([
    'financialSummary',
    'netWorth',
    'investmentCategories',
    'bankAccounts',
    'creditCards',
    'loans',
    'expenses',
    'insurance',
    'analytics'
]);

const FINANCE_VIEW_WIDGET_KEYS = Object.freeze([
    'summaryIncome',
    'summaryExpenditure',
    'summaryInvested',
    'summaryBankBalance',
    'summaryTax',
    'netWorthAssets',
    'netWorthLiabilities',
    'netWorthTotal',
    'netWorthEPFO',
    'netWorthCibil',
    'analyticsNetWorthTrend',
    'analyticsIncomeExpense',
    'analyticsCategoryTrend',
    'analyticsCibil',
    'analyticsSmartInsights'
]);

const FINANCE_VIEW_ITEM_KEYS = Object.freeze([
    'categories',
    'banks',
    'expenses',
    'insurance'
]);

const DEFAULT_FINANCE_VIEW_PREFERENCES = Object.freeze({
    sections: Object.freeze(FINANCE_VIEW_SECTION_KEYS.reduce((acc, key) => {
        acc[key] = true;
        return acc;
    }, {})),
    widgets: Object.freeze(FINANCE_VIEW_WIDGET_KEYS.reduce((acc, key) => {
        acc[key] = true;
        return acc;
    }, {})),
    items: Object.freeze(FINANCE_VIEW_ITEM_KEYS.reduce((acc, key) => {
        acc[key] = Object.freeze({});
        return acc;
    }, {}))
});

const CACHE_DURATION = 60 * 60 * 1000; // 1 hour

let listeners = {};

/**
 * Get authenticated user, waiting for auth if needed
 */
async function getAuthenticatedUser() {
    let user = getCurrentUser();
    if (user && user._fromCache) {
        user = await waitForAuthReady();
    }
    return user;
}


function cloneDefaultFinanceViewPreferences() {
    const items = FINANCE_VIEW_ITEM_KEYS.reduce((acc, key) => {
        acc[key] = {};
        return acc;
    }, {});

    return {
        sections: { ...DEFAULT_FINANCE_VIEW_PREFERENCES.sections },
        widgets: { ...DEFAULT_FINANCE_VIEW_PREFERENCES.widgets },
        items
    };
}

function normalizePreferenceMap(mapData) {
    if (!mapData || typeof mapData !== 'object') return {};

    return Object.entries(mapData).reduce((acc, [key, value]) => {
        if (typeof key === 'string' && key) {
            acc[key] = Boolean(value);
        }
        return acc;
    }, {});
}

function normalizeFinanceViewPreferences(preferences) {
    const normalized = cloneDefaultFinanceViewPreferences();
    if (!preferences || typeof preferences !== 'object') return normalized;

    const rawSections = preferences.sections && typeof preferences.sections === 'object'
        ? preferences.sections
        : {};

    FINANCE_VIEW_SECTION_KEYS.forEach((key) => {
        if (rawSections[key] !== undefined) {
            normalized.sections[key] = Boolean(rawSections[key]);
        }
    });

    const rawWidgets = preferences.widgets && typeof preferences.widgets === 'object'
        ? preferences.widgets
        : {};

    FINANCE_VIEW_WIDGET_KEYS.forEach((key) => {
        if (rawWidgets[key] !== undefined) {
            normalized.widgets[key] = Boolean(rawWidgets[key]);
        }
    });

    const rawItems = preferences.items && typeof preferences.items === 'object'
        ? preferences.items
        : {};

    FINANCE_VIEW_ITEM_KEYS.forEach((itemKey) => {
        normalized.items[itemKey] = normalizePreferenceMap(rawItems[itemKey]);
    });

    return normalized;
}

// ========================================
// localStorage Cache Helpers
// ========================================

function saveToCache(key, userId, data) {
    try {
        const cacheKey = `${key}_${userId}`;
        localStorage.setItem(cacheKey, JSON.stringify(data));
        localStorage.setItem(`${cacheKey}_ts`, Date.now().toString());
    } catch (e) { /* silent */ }
}

function loadFromCache(key, userId) {
    try {
        const cacheKey = `${key}_${userId}`;
        const cached = localStorage.getItem(cacheKey);
        const ts = localStorage.getItem(`${cacheKey}_ts`);
        if (cached && ts && (Date.now() - parseInt(ts)) < CACHE_DURATION) {
            return JSON.parse(cached);
        }
    } catch (e) { /* silent */ }
    return null;
}

function inferMonthFromDate(date) {
    if (!date || typeof date !== 'string') return null;

    const canonicalMatch = date.trim().match(/^(\d{4})-(\d{1,2})(?:-\d{1,2})?/);
    if (canonicalMatch) {
        const [, yearStr, monthStr] = canonicalMatch;
        const monthNumber = Number(monthStr);
        if (!Number.isNaN(monthNumber) && monthNumber >= 1 && monthNumber <= 12) {
            return `${yearStr}-${String(monthNumber).padStart(2, '0')}`;
        }
    }

    const parsed = new Date(date);
    if (Number.isNaN(parsed.getTime())) return null;
    return `${parsed.getFullYear()}-${String(parsed.getMonth() + 1).padStart(2, '0')}`;
}

function normalizeMonthKey(month) {
    if (!month || typeof month !== 'string') return null;
    const match = month.trim().match(/^(\d{4})-(\d{1,2})$/);
    if (!match) return null;

    const [, yearStr, monthStr] = match;
    const monthNumber = Number(monthStr);
    if (Number.isNaN(monthNumber) || monthNumber < 1 || monthNumber > 12) return null;

    return `${yearStr}-${String(monthNumber).padStart(2, '0')}`;
}

function toNumericAmount(value) {
    if (typeof value === 'number') return Number.isFinite(value) ? value : null;
    if (typeof value === 'string') {
        const cleaned = value.replace(/[^\d.-]/g, '');
        if (!cleaned) return null;
        const parsed = Number(cleaned);
        return Number.isFinite(parsed) ? parsed : null;
    }
    return null;
}

function isCategoryItemLike(value) {
    if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
    return Object.prototype.hasOwnProperty.call(value, 'name')
        || Object.prototype.hasOwnProperty.call(value, 'amount')
        || Object.prototype.hasOwnProperty.call(value, 'month')
        || Object.prototype.hasOwnProperty.call(value, 'date');
}

function isCardPaidForMonth(card, month) {
    if (card && card.paymentStatusByMonth && month && card.paymentStatusByMonth[month] !== undefined) {
        return Boolean(card.paymentStatusByMonth[month]);
    }
    return Boolean(card && card.isPaid);
}

function getMonthFromTimestamp(timestamp) {
    const value = Number(timestamp) ? new Date(Number(timestamp)) : new Date(timestamp);
    if (Number.isNaN(value.getTime())) return null;
    return `${value.getFullYear()}-${String(value.getMonth() + 1).padStart(2, '0')}`;
}

function normalizeCategoryItem(item) {
    if (!item || typeof item !== 'object') return item;

    const normalizedItem = { ...item };
    const date = typeof normalizedItem.date === 'string' ? normalizedItem.date : null;
    const month = normalizeMonthKey(normalizedItem.month) || (typeof normalizedItem.month === 'string' ? normalizedItem.month : null);
    const inferredMonth = inferMonthFromDate(date);

    if (month) {
        normalizedItem.month = month;
        if (!date) {
            normalizedItem.date = `${month}-01`;
        } else if (inferredMonth && inferredMonth !== month) {
            normalizedItem.date = `${month}-01`;
        }
    } else if (inferredMonth) {
        normalizedItem.month = inferredMonth;
    }

    const numericAmount = toNumericAmount(normalizedItem.amount);
    if (numericAmount !== null) {
        normalizedItem.amount = numericAmount;
    }

    if (typeof normalizedItem.name !== 'string') {
        normalizedItem.name = normalizedItem.name === undefined || normalizedItem.name === null
            ? ''
            : String(normalizedItem.name);
    }

    if (typeof normalizedItem.notes !== 'string') {
        normalizedItem.notes = normalizedItem.notes === undefined || normalizedItem.notes === null
            ? ''
            : String(normalizedItem.notes);
    }

    return normalizedItem;
}

function getCategoryItemMonth(item) {
    if (!item || typeof item !== 'object') return null;
    if (typeof item.month === 'string' && item.month) {
        return normalizeMonthKey(item.month) || item.month;
    }
    return inferMonthFromDate(item.date);
}

function getCategoryIntroducedMonth(category) {
    if (!category || typeof category !== 'object') return null;
    const fromCreatedMonth = normalizeMonthKey(category.createdMonth);
    if (fromCreatedMonth) return fromCreatedMonth;
    if (category.createdAt) return normalizeMonthKey(getMonthFromTimestamp(category.createdAt));
    return null;
}

function getCategoryCreatedMetric(category) {
    if (!category || typeof category !== 'object') return 0;
    if (category.createdAt) return Number(category.createdAt) || 0;
    const introducedMonth = getCategoryIntroducedMonth(category);
    if (!introducedMonth) return 0;
    return Number(String(introducedMonth).replace('-', '')) || 0;
}

function getCategoryDisplayKey(category) {
    if (!category || typeof category !== 'object') return '';
    const normalizedName = (category.name || '').trim().toLowerCase();
    const icon = category.icon || '';
    const color = category.color || '';
    return `${normalizedName}|${icon}|${color}`;
}

function selectRepresentativeCategory(groupEntries, monthKey) {
    if (!Array.isArray(groupEntries) || groupEntries.length === 0) return null;
    if (!monthKey) return groupEntries[0];

    return groupEntries.reduce((best, current) => {
        if (!best) return current;

        const bestMonthItemsCount = best.itemEntries.filter(({ month }) => (normalizeMonthKey(month) || month) === monthKey).length;
        const currentMonthItemsCount = current.itemEntries.filter(({ month }) => (normalizeMonthKey(month) || month) === monthKey).length;
        if (currentMonthItemsCount > bestMonthItemsCount) return current;
        if (currentMonthItemsCount < bestMonthItemsCount) return best;

        const bestIntroducedMonth = getCategoryIntroducedMonth(best.cat);
        const currentIntroducedMonth = getCategoryIntroducedMonth(current.cat);

        const bestIntroducedThisMonth = bestIntroducedMonth === monthKey;
        const currentIntroducedThisMonth = currentIntroducedMonth === monthKey;
        if (currentIntroducedThisMonth && !bestIntroducedThisMonth) return current;
        if (bestIntroducedThisMonth && !currentIntroducedThisMonth) return best;

        const bestCreated = getCategoryCreatedMetric(best.cat);
        const currentCreated = getCategoryCreatedMetric(current.cat);
        return currentCreated > bestCreated ? current : best;
    }, null);
}

function normalizeCategoryItemDates(categories) {
    return normalizeCategoryItemDatesWithDiff(categories).normalizedCategories;
}

function normalizeCategoryItemsObject(rawItems) {
    if (!rawItems || typeof rawItems !== 'object' || Array.isArray(rawItems)) {
        return { normalizedItems: {}, changed: Boolean(rawItems) };
    }

    const normalizedItems = {};
    let changed = false;

    Object.entries(rawItems).forEach(([entryKey, entryValue]) => {
        if (!entryValue || typeof entryValue !== 'object' || Array.isArray(entryValue)) {
            changed = true;
            return;
        }

        const entryMonth = normalizeMonthKey(entryKey);

        if (isCategoryItemLike(entryValue)) {
            const normalizedItem = normalizeCategoryItem({
                ...entryValue,
                month: normalizeMonthKey(getCategoryItemMonth(entryValue)) || entryMonth || entryValue.month,
                date: entryValue.date || ((normalizeMonthKey(getCategoryItemMonth(entryValue)) || entryMonth) ? `${normalizeMonthKey(getCategoryItemMonth(entryValue)) || entryMonth}-01` : undefined)
            });
            normalizedItems[entryKey] = normalizedItem;

            if (entryMonth || JSON.stringify(normalizedItem) !== JSON.stringify(entryValue)) {
                changed = true;
            }
            return;
        }

        if (entryMonth) {
            changed = true;
        }

        Object.entries(entryValue).forEach(([nestedItemId, nestedItem]) => {
            if (!nestedItem || typeof nestedItem !== 'object' || Array.isArray(nestedItem) || !isCategoryItemLike(nestedItem)) {
                changed = true;
                return;
            }

            const nestedMonth = normalizeMonthKey(getCategoryItemMonth(nestedItem)) || entryMonth;
            const normalizedNested = normalizeCategoryItem({
                ...nestedItem,
                month: nestedMonth || nestedItem.month,
                date: nestedItem.date || (nestedMonth ? `${nestedMonth}-01` : undefined)
            });

            let targetItemId = nestedItemId;
            if (Object.prototype.hasOwnProperty.call(normalizedItems, targetItemId)) {
                targetItemId = `${entryKey}_${nestedItemId}`;
                changed = true;
            }

            normalizedItems[targetItemId] = normalizedNested;
        });
    });

    if (!changed && Object.keys(rawItems).length !== Object.keys(normalizedItems).length) {
        changed = true;
    }

    return { normalizedItems, changed };
}

function normalizeCategoryItemDatesWithDiff(categories) {
    if (!categories || typeof categories !== 'object') {
        return { normalizedCategories: categories, changedCategories: [] };
    }

    const changedCategories = [];
    const normalizedCategories = Object.entries(categories).reduce((normalizedCategories, [catId, cat]) => {
        if (!cat || typeof cat !== 'object' || !cat.items) {
            normalizedCategories[catId] = cat;
            return normalizedCategories;
        }

        const { normalizedItems, changed } = normalizeCategoryItemsObject(cat.items);
        if (changed) {
            changedCategories.push({ categoryId: catId, items: normalizedItems });
        }

        normalizedCategories[catId] = { ...cat, items: normalizedItems };
        return normalizedCategories;
    }, {});

    return { normalizedCategories, changedCategories };
}

async function persistNormalizedCategoryItems(uid, changes) {
    if (!uid || !Array.isArray(changes) || changes.length === 0) return;

    const updates = {};
    changes.forEach(({ categoryId, items }) => {
        updates[`categories/${categoryId}/items`] = items;
    });

    if (Object.keys(updates).length > 0) {
        await update(ref(database, `users/${uid}/finance`), updates);
    }
}

// ========================================
// MODULAR DOMAIN SERVICE RE-EXPORTS
// ========================================

export { 
    addCategory, 
    updateCategory, 
    deleteCategory, 
    deleteCategoryForMonth, 
    addCategoryItem, 
    updateCategoryItem, 
    deleteCategoryItem 
} from './services/finance/investments.js';

export { 
    addBank, 
    updateBank, 
    deleteBank, 
    deleteBankForMonth 
} from './services/finance/banks.js';

export { 
    addCreditCard, 
    updateCreditCard, 
    deleteCreditCard, 
    deleteCreditCardForMonth,
    saveCardMonthlyCashback
} from './services/finance/liabilities.js';

// ========================================
// INCOME CRUD
// ========================================

/**
 * Save monthly income
 * @param {string} month - "YYYY-MM" format
 * @param {Object} incomeData - { salary, otherIncome }
 */
export async function saveIncome(month, incomeData) {
    const user = await getAuthenticatedUser();
    if (!user) return { success: false, error: 'Not authenticated' };

    try {
        const incomeRef = ref(database, `users/${user.uid}/finance/income/${month}`);
        const salary = parseFloat(incomeData.salary) || 0;
        const otherIncome = parseFloat(incomeData.otherIncome) || 0;
        const data = {
            salary,
            otherIncome,
            totalIncome: salary + otherIncome,
            updatedAt: Date.now()
        };
        if (incomeData.importedFingerprints && typeof incomeData.importedFingerprints === 'object') {
            data.importedFingerprints = incomeData.importedFingerprints;
        }
        await update(incomeRef, data);
        return { success: true };
    } catch (error) {
        return { success: false, error: error.message };
    }
}

/**
 * Save monthly tax values
 * @param {string} month - "YYYY-MM" format
 * @param {Object} taxData - { tax }
 */
export async function saveTax(month, taxData) {
    const user = await getAuthenticatedUser();
    if (!user) return { success: false, error: 'Not authenticated' };

    try {
        const taxRef = ref(database, `users/${user.uid}/finance/taxes/${month}`);
        const taxValue = parseFloat(taxData.tax) || 0;
        const data = {
            tax: taxValue,
            updatedAt: Date.now()
        };
        await set(taxRef, data);
        return { success: true };
    } catch (error) {
        return { success: false, error: error.message };
    }
}

/**
 * Get tax for a specific month
 */
export async function getTax(month) {
    const user = await getAuthenticatedUser();
    if (!user) return null;

    try {
        const taxRef = ref(database, `users/${user.uid}/finance/taxes/${month}`);
        const snapshot = await get(taxRef);
        return snapshot.exists() ? snapshot.val() : null;
    } catch (error) {
        return null;
    }
}

/**
 * Save monthly EPFO value
 * @param {string} month - "YYYY-MM" format
 * @param {Object} epfoData - { value }
 */
export async function saveEPFO(month, epfoData) {
    const user = await getAuthenticatedUser();
    if (!user) return { success: false, error: 'Not authenticated' };

    try {
        const epfoRef = ref(database, `users/${user.uid}/finance/epfo/${month}`);
        const value = parseFloat(epfoData.value) || 0;
        const data = {
            value,
            updatedAt: Date.now()
        };
        await set(epfoRef, data);
        return { success: true };
    } catch (error) {
        return { success: false, error: error.message };
    }
}

/**
 * Get EPFO value for a specific month
 */
export async function getEPFO(month) {
    const user = await getAuthenticatedUser();
    if (!user) return null;

    try {
        const epfoRef = ref(database, `users/${user.uid}/finance/epfo/${month}`);
        const snapshot = await get(epfoRef);
        return snapshot.exists() ? snapshot.val() : null;
    } catch (error) {
        return null;
    }
}

/**
 * Save monthly CIBIL score
 * @param {string} month - "YYYY-MM" format
 * @param {Object} cibilData - { value }
 */
export async function saveCibilScore(month, cibilData) {
    const user = await getAuthenticatedUser();
    if (!user) return { success: false, error: 'Not authenticated' };

    try {
        const cibilRef = ref(database, `users/${user.uid}/finance/cibil/${month}`);
        const value = parseInt(cibilData.value) || null;
        if (value !== null && (value < 300 || value > 900)) {
            return { success: false, error: 'CIBIL score must be between 300 and 900' };
        }
        const data = value !== null ? {
            value,
            updatedAt: Date.now()
        } : null;
        await set(cibilRef, data);
        return { success: true };
    } catch (error) {
        return { success: false, error: error.message };
    }
}

/**
 * Get CIBIL score for a specific month
 */
export async function getCibilScore(month) {
    const user = await getAuthenticatedUser();
    if (!user) return null;

    try {
        const cibilRef = ref(database, `users/${user.uid}/finance/cibil/${month}`);
        const snapshot = await get(cibilRef);
        return snapshot.exists() ? snapshot.val() : null;
    } catch (error) {
        return null;
    }
}

/**
 * Get income for a specific month
 */
export async function getIncome(month) {
    const user = await getAuthenticatedUser();
    if (!user) return null;

    try {
        const incomeRef = ref(database, `users/${user.uid}/finance/income/${month}`);
        const snapshot = await get(incomeRef);
        return snapshot.exists() ? snapshot.val() : null;
    } catch (error) {
        return null;
    }
}

// ========================================
// VIEW PREFERENCES
// ========================================

/**
 * Get finance tracker view preferences for the current user.
 */
export async function getFinanceViewPreferences() {
    const user = await getAuthenticatedUser();
    if (!user) {
        return { success: false, error: 'Not authenticated', preferences: cloneDefaultFinanceViewPreferences() };
    }

    try {
        const prefRef = ref(database, `users/${user.uid}/finance/preferences/view`);
        const snapshot = await get(prefRef);
        const preferences = normalizeFinanceViewPreferences(snapshot.exists() ? snapshot.val() : null);
        return { success: true, preferences };
    } catch (error) {
        return {
            success: false,
            error: error.message,
            preferences: cloneDefaultFinanceViewPreferences()
        };
    }
}

/**
 * Save finance tracker view preferences for the current user.
 */
export async function saveFinanceViewPreferences(preferences) {
    const user = await getAuthenticatedUser();
    if (!user) {
        return { success: false, error: 'Not authenticated', preferences: cloneDefaultFinanceViewPreferences() };
    }

    try {
        const normalizedPreferences = normalizeFinanceViewPreferences(preferences);
        const prefRef = ref(database, `users/${user.uid}/finance/preferences/view`);
        await set(prefRef, {
            ...normalizedPreferences,
            updatedAt: Date.now()
        });
        return { success: true, preferences: normalizedPreferences };
    } catch (error) {
        return {
            success: false,
            error: error.message,
            preferences: cloneDefaultFinanceViewPreferences()
        };
    }
}

/**
 * Get full raw finance node for the authenticated user.
 * Useful for Firebase-compatible JSON export/import workflows.
 */
export async function getFinanceRawData() {
    const user = await getAuthenticatedUser();
    if (!user) {
        return { success: false, error: 'Not authenticated', data: {} };
    }

    try {
        const financeRef = ref(database, `users/${user.uid}/finance`);
        const snapshot = await get(financeRef);
        return {
            success: true,
            data: snapshot.exists() ? snapshot.val() : {}
        };
    } catch (error) {
        return {
            success: false,
            error: error.message,
            data: {}
        };
    }
}

// ========================================
// MONTHLY SNAPSHOTS
// ========================================

/**
 * Save/update a monthly snapshot
 */
export async function saveMonthlySnapshot(month, snapshotData) {
    const user = await getAuthenticatedUser();
    if (!user) return { success: false, error: 'Not authenticated' };

    try {
        const snapRef = ref(database, `users/${user.uid}/finance/monthlySnapshots/${month}`);
        const data = {
            ...snapshotData,
            timestamp: Date.now()
        };
        await set(snapRef, data);
        return { success: true };
    } catch (error) {
        return { success: false, error: error.message };
    }
}

/**
 * Copy selected finance sections from any source month to any target month.
 * @param {string} sourceMonth - "YYYY-MM" format
 * @param {string} targetMonth - "YYYY-MM" format
 * @param {Object} options - copy options
 * @returns {Promise<Object>} copy result with section-wise counts
 */
export async function copyFinanceDataBetweenMonths(sourceMonth, targetMonth, options = {}) {
    const user = await getAuthenticatedUser();
    if (!user) return { success: false, error: 'Not authenticated' };

    try {
        const normalizedSourceMonth = normalizeMonthKey(sourceMonth) || sourceMonth;
        const normalizedTargetMonth = normalizeMonthKey(targetMonth) || targetMonth;

        if (!sourceMonth || !targetMonth) {
            return { success: false, error: 'Source and target month are required' };
        }

        if (normalizedSourceMonth === normalizedTargetMonth) {
            return { success: false, error: 'Source and target month must be different' };
        }

        const {
            includeCategories = true,
            includeBanks = true,
            includeCreditCards = true,
            includeLoans = true,
            includeExpenses = true,
            includeInsurance = true,
            includeIncome = true,
            includeTaxes = true,
            includeEPFO = true,
            includeCibil = true,
            overwriteExisting = false,
            replaceCategories = false,
            replaceInsurance = false
        } = options;

        const updates = {};
        let banksCopied = 0;
        let expensesCopied = 0;
        let insuranceCopied = 0;
        let monthlyLimitsCopied = 0;
        let paymentStatusCopied = 0;
        let categoryItemsCopied = 0;
        let incomeCopied = 0;
        let taxesCopied = 0;
        let epfoCopied = 0;
        let cibilCopied = 0;
        let categorySourceItemsFound = 0;
        let categoryItemsSkipped = 0;
        let categoryItemsFailed = 0;
        let categorySourceItemsInvalid = 0;
        const shouldReplaceCategoryItems = includeCategories && (overwriteExisting || replaceCategories);
        const shouldReplaceInsuranceItems = includeInsurance && (overwriteExisting || replaceInsurance);

        const shouldWriteTargetValue = (targetValue) => overwriteExisting || targetValue === undefined || targetValue === null;

        // Read current data
        const financeRef = ref(database, `users/${user.uid}/finance`);
        const snapshot = await get(financeRef);
        const data = snapshot.val() || {};

        // Copy bank balances
        if (includeBanks && data.banks) {
            Object.entries(data.banks).forEach(([bankId, bank]) => {
                const isDeletedInSource = bank.deletedMonths?.[normalizedSourceMonth];
                const sourceBalance = bank.balances?.[normalizedSourceMonth];
                const hasSourceData = !isDeletedInSource && sourceBalance !== undefined && sourceBalance !== null;
                const targetBalance = bank.balances?.[normalizedTargetMonth];

                if (hasSourceData && shouldWriteTargetValue(targetBalance)) {
                    updates[`banks/${bankId}/balances/${normalizedTargetMonth}`] = parseFloat(sourceBalance) || 0;
                    updates[`banks/${bankId}/deletedMonths/${normalizedTargetMonth}`] = null;
                    banksCopied++;
                } else if (overwriteExisting && !hasSourceData && targetBalance !== undefined) {
                    updates[`banks/${bankId}/balances/${normalizedTargetMonth}`] = null;
                }
            });
        }

        // Copy expenses/insurance/loans/creditCards balances and statuses
        const financeCollections = [
            { key: 'creditCards', type: 'credit-card', include: includeCreditCards },
            { key: 'loans', type: 'loan', include: includeLoans },
            { key: 'expenses', type: 'general-expense', include: includeExpenses },
            { key: 'insurance', type: 'insurance', include: includeInsurance }
        ];

        financeCollections.forEach(({ key: dbKey, type: cardType, include }) => {
            if (!include || !data[dbKey]) return;

            Object.entries(data[dbKey]).forEach(([cardId, card]) => {
                const isInsuranceCard = cardType === 'insurance';
                const isDeletedInSource = Boolean(card.deletedMonths?.[normalizedSourceMonth]);

                let sourceOutstanding = card.balances?.[normalizedSourceMonth];
                let hasSourceOutstanding = !isDeletedInSource && sourceOutstanding !== undefined && sourceOutstanding !== null;

                // For insurance without a balance for the source month, check if valid month data or fallback exists
                if (isInsuranceCard && !hasSourceOutstanding && !isDeletedInSource) {
                    const sourceInsuranceData = card.insuranceByMonth?.[normalizedSourceMonth];
                    if (sourceInsuranceData) {
                        hasSourceOutstanding = true;
                        sourceOutstanding = card.balances?.[normalizedSourceMonth] ?? card.coverageAmount ?? 0;
                    } else {
                        const allBalanceMonths = card.balances ? Object.keys(card.balances).sort() : [];
                        const latestMonth = allBalanceMonths.filter(m => m <= normalizedSourceMonth).pop()
                            || allBalanceMonths[allBalanceMonths.length - 1];
                        if (latestMonth && card.balances[latestMonth] !== undefined) {
                            sourceOutstanding = card.balances[latestMonth];
                            hasSourceOutstanding = true;
                        }
                    }
                }

                const targetOutstanding = card.balances?.[normalizedTargetMonth];

                if (isInsuranceCard && shouldReplaceInsuranceItems && !hasSourceOutstanding) {
                    if (targetOutstanding !== undefined) {
                        updates[`${dbKey}/${cardId}/balances/${normalizedTargetMonth}`] = null;
                        updates[`${dbKey}/${cardId}/insuranceByMonth/${normalizedTargetMonth}`] = null;
                    }
                } else if (!isInsuranceCard && overwriteExisting && !hasSourceOutstanding) {
                    if (targetOutstanding !== undefined) {
                        updates[`${dbKey}/${cardId}/balances/${normalizedTargetMonth}`] = null;
                        updates[`${dbKey}/${cardId}/monthlyLimits/${normalizedTargetMonth}`] = null;
                        updates[`${dbKey}/${cardId}/paymentStatusByMonth/${normalizedTargetMonth}`] = null;
                        updates[`${dbKey}/${cardId}/monthlyEmis/${normalizedTargetMonth}`] = null;
                    }
                }

                const canWriteTargetOutstanding = isInsuranceCard && shouldReplaceInsuranceItems
                    ? hasSourceOutstanding
                    : (hasSourceOutstanding && shouldWriteTargetValue(targetOutstanding));

                if (canWriteTargetOutstanding) {
                    updates[`${dbKey}/${cardId}/deletedMonths/${normalizedTargetMonth}`] = null;
                    let nextOutstanding = parseFloat(sourceOutstanding) || 0;
                    if (cardType === 'loan' && card.loanStartMonth && card.tenure) {
                        const monthIndex = getMonthsDifference(card.loanStartMonth, normalizedTargetMonth) + 1;
                        if (monthIndex >= 1 && monthIndex <= (parseInt(card.tenure) || 0)) {
                            const schedule = calculateAmortizationSchedule(
                                parseFloat(card.totalLoanAmount) || 0,
                                parseFloat(card.interestRate) || 0,
                                parseInt(card.tenure) || 0,
                                parseFloat(card.processingFee) || 0,
                                card.loanType,
                                card.interestMethod
                            );
                            const record = schedule[monthIndex - 1];
                            nextOutstanding = record ? record.startBalance : 0;
                        } else {
                            nextOutstanding = 0;
                        }
                    } else if (cardType === 'loan') {
                        const wasPaid = card.paymentStatusByMonth?.[normalizedSourceMonth] !== undefined
                            ? Boolean(card.paymentStatusByMonth[normalizedSourceMonth])
                            : Boolean(card.isPaid);
                        const sourceEmi = card.monthlyEmis?.[normalizedSourceMonth] ?? card.emiAmount ?? 0;
                        if (wasPaid) {
                            nextOutstanding = Math.max(0, nextOutstanding - parseFloat(sourceEmi));
                        }
                    }
                    updates[`${dbKey}/${cardId}/balances/${normalizedTargetMonth}`] = nextOutstanding;
                    
                    if (isInsuranceCard) {
                        const sourceInsuranceData = card.insuranceByMonth?.[normalizedSourceMonth];
                        updates[`${dbKey}/${cardId}/insuranceByMonth/${normalizedTargetMonth}`] = {
                            insuranceCategory: sourceInsuranceData?.insuranceCategory ?? card.insuranceCategory ?? '',
                            policyNumber: sourceInsuranceData?.policyNumber ?? card.policyNumber ?? '',
                            insuranceStartDate: sourceInsuranceData?.insuranceStartDate ?? card.insuranceStartDate ?? card.expenseDate ?? '',
                            insuranceValidUpto: sourceInsuranceData?.insuranceValidUpto ?? card.insuranceValidUpto ?? card.dueDate ?? '',
                            coverageAmount: parseFloat(sourceInsuranceData?.coverageAmount ?? card.coverageAmount) || 0,
                            insuranceStatus: sourceInsuranceData?.insuranceStatus ?? card.insuranceStatus ?? 'active',
                            notes: sourceInsuranceData?.notes ?? card.notes ?? '',
                            issuer: sourceInsuranceData?.issuer ?? card.issuer ?? ''
                        };
                        insuranceCopied++;
                    } else {
                        expensesCopied++;
                    }
                }

                if (!isInsuranceCard && hasSourceOutstanding) {
                    const sourceLimit = card.monthlyLimits?.[normalizedSourceMonth] ?? card.creditLimit;
                    const hasSourceLimit = sourceLimit !== undefined && sourceLimit !== null;
                    const targetLimit = card.monthlyLimits?.[normalizedTargetMonth];

                    if (hasSourceLimit && shouldWriteTargetValue(targetLimit)) {
                        updates[`${dbKey}/${cardId}/monthlyLimits/${normalizedTargetMonth}`] = parseFloat(sourceLimit) || 0;
                        monthlyLimitsCopied++;
                    }

                    const targetPaymentStatus = card.paymentStatusByMonth?.[normalizedTargetMonth];

                    if (shouldWriteTargetValue(targetPaymentStatus)) {
                        updates[`${dbKey}/${cardId}/paymentStatusByMonth/${normalizedTargetMonth}`] = false;
                        paymentStatusCopied++;
                    }

                    if (cardType === 'loan') {
                        const sourceEmi = card.monthlyEmis?.[normalizedSourceMonth] ?? card.emiAmount;
                        const hasSourceEmi = sourceEmi !== undefined && sourceEmi !== null;
                        const targetEmi = card.monthlyEmis?.[normalizedTargetMonth];
                        if (hasSourceEmi && shouldWriteTargetValue(targetEmi)) {
                            updates[`${dbKey}/${cardId}/monthlyEmis/${normalizedTargetMonth}`] = parseFloat(sourceEmi) || 0;
                        }
                    }
                }
            });
        });

        // Copy category items from source month to target month

        if (includeCategories && data.categories) {
            const extractCategoryEntries = (categoryItems) => {
                if (!categoryItems || typeof categoryItems !== 'object') return [];

                const entries = [];
                Object.entries(categoryItems).forEach(([entryKey, entryValue]) => {
                    if (!entryValue || typeof entryValue !== 'object') return;

                    const directMonth = getCategoryItemMonth(entryValue);
                    const looksLikeItem = isCategoryItemLike(entryValue);
                    if (directMonth || looksLikeItem) {
                        entries.push({
                            path: entryKey,
                            item: normalizeCategoryItem(entryValue),
                            month: directMonth || normalizeMonthKey(entryKey)
                        });
                        return;
                    }

                    const groupedMonth = normalizeMonthKey(entryKey);
                    Object.entries(entryValue).forEach(([nestedItemId, nestedItem]) => {
                        if (!nestedItem || typeof nestedItem !== 'object') return;
                        const nestedMonth = normalizeMonthKey(getCategoryItemMonth(nestedItem)) || groupedMonth;
                        entries.push({
                            path: `${entryKey}/${nestedItemId}`,
                            item: normalizeCategoryItem({
                                ...nestedItem,
                                month: nestedMonth || nestedItem.month,
                                date: nestedItem.date || (nestedMonth ? `${nestedMonth}-01` : undefined)
                            }),
                            month: nestedMonth
                        });
                    });
                });

                return entries;
            };

            const categoryGroups = Object.entries(data.categories).reduce((groups, [catId, cat]) => {
                if (!cat || typeof cat !== 'object') return groups;
                const groupKey = getCategoryDisplayKey(cat) || catId;
                if (!groups[groupKey]) {
                    groups[groupKey] = [];
                }

                groups[groupKey].push({
                    catId,
                    cat,
                    itemEntries: extractCategoryEntries(cat.items)
                });

                return groups;
            }, {});

            for (const groupEntries of Object.values(categoryGroups)) {
                const sourceRepresentative = selectRepresentativeCategory(groupEntries, normalizedSourceMonth) || groupEntries[0];
                const sourceEntries = sourceRepresentative?.itemEntries
                    ? sourceRepresentative.itemEntries.filter(({ month }) => (normalizeMonthKey(month) || month) === normalizedSourceMonth)
                    : [];

                if (sourceEntries.length === 0) continue;
                categorySourceItemsFound += sourceEntries.length;

                const writableGroupEntries = groupEntries.filter(({ cat }) => typeof cat?.name === 'string' && cat.name.trim().length > 0);
                const representativeCandidates = writableGroupEntries.length > 0 ? writableGroupEntries : groupEntries;
                const targetRepresentative = selectRepresentativeCategory(representativeCandidates, normalizedTargetMonth) || representativeCandidates[0];
                if (!targetRepresentative) continue;

                const targetEntries = groupEntries.flatMap(({ catId, itemEntries }) => (
                    itemEntries
                        .filter(({ month }) => (normalizeMonthKey(month) || month) === normalizedTargetMonth)
                        .map((entry) => ({ ...entry, catId }))
                ));

                const targetItemSet = new Set((shouldReplaceCategoryItems ? [] : targetEntries)
                        .map(({ item }) => {
                            const itemName = typeof item.name === 'string' ? item.name.trim() : '';
                            const itemAmount = toNumericAmount(item.amount);
                            if (!itemName || itemAmount === null) return null;
                            const itemMonth = normalizeMonthKey(getCategoryItemMonth(item)) || normalizedTargetMonth;
                            const itemDate = typeof item.date === 'string' && item.date ? item.date : `${itemMonth}-01`;
                            const itemNotes = typeof item.notes === 'string' ? item.notes : '';
                            return `${itemName}|${itemAmount}|${itemNotes}|${itemDate}`;
                        })
                        .filter(Boolean));

                const preparedCopies = [];

                sourceEntries.forEach(({ item }) => {
                    const itemName = typeof item.name === 'string' ? item.name.trim() : '';
                    const itemAmount = toNumericAmount(item.amount);
                    if (!itemName || itemAmount === null) {
                        categorySourceItemsInvalid++;
                        categoryItemsSkipped++;
                        return;
                    }

                    const itemNotes = typeof item.notes === 'string' ? item.notes : '';
                    const itemKey = `${itemName}|${itemAmount}|${itemNotes}|${normalizedTargetMonth}-01`;
                    if (targetItemSet.has(itemKey)) {
                        categoryItemsSkipped++;
                        return;
                    }

                    targetItemSet.add(itemKey);

                    const newItemId = push(ref(database, `users/${user.uid}/finance/categories/${targetRepresentative.catId}/items`)).key;
                    if (!newItemId) {
                        categoryItemsFailed++;
                        return;
                    }

                    const copiedItem = normalizeCategoryItem({
                        name: itemName,
                        amount: itemAmount,
                        month: normalizedTargetMonth,
                        date: `${normalizedTargetMonth}-01`,
                        notes: itemNotes,
                        updatedAt: Date.now()
                    });

                    preparedCopies.push({
                        catId: targetRepresentative.catId,
                        itemId: newItemId,
                        item: copiedItem
                    });
                });

                // Prevent data loss: only clear target-month entries when there is something valid to paste.
                if (preparedCopies.length === 0) {
                    continue;
                }

                if (shouldReplaceCategoryItems) {
                    targetEntries.forEach(({ catId, path }) => {
                        updates[`categories/${catId}/items/${path}`] = null;
                    });
                }

                preparedCopies.forEach(({ catId, itemId, item: copiedItem }) => {
                    updates[`categories/${catId}/items/${itemId}`] = copiedItem;
                    categoryItemsCopied++;
                });
            }
        }

        // Copy income
        if (includeIncome && data.income?.[normalizedSourceMonth] && shouldWriteTargetValue(data.income?.[normalizedTargetMonth])) {
            updates[`income/${normalizedTargetMonth}`] = {
                ...data.income[normalizedSourceMonth],
                updatedAt: Date.now()
            };
            incomeCopied++;
        }

        // Copy taxes
        if (includeTaxes && data.taxes?.[normalizedSourceMonth] && shouldWriteTargetValue(data.taxes?.[normalizedTargetMonth])) {
            updates[`taxes/${normalizedTargetMonth}`] = {
                ...data.taxes[normalizedSourceMonth],
                updatedAt: Date.now()
            };
            taxesCopied++;
        }

        // Copy EPFO value
        if (includeEPFO && data.epfo?.[normalizedSourceMonth] && shouldWriteTargetValue(data.epfo?.[normalizedTargetMonth])) {
            updates[`epfo/${normalizedTargetMonth}`] = {
                ...data.epfo[normalizedSourceMonth],
                updatedAt: Date.now()
            };
            epfoCopied++;
        }

        // Copy CIBIL score
        if (includeCibil && data.cibil?.[normalizedSourceMonth] && shouldWriteTargetValue(data.cibil?.[normalizedTargetMonth])) {
            updates[`cibil/${normalizedTargetMonth}`] = {
                ...data.cibil[normalizedSourceMonth],
                updatedAt: Date.now()
            };
            cibilCopied++;
        }

        if (Object.keys(updates).length > 0) {
            await update(financeRef, updates);
        }

        return {
            success: true,
            sourceMonth: normalizedSourceMonth,
            targetMonth: normalizedTargetMonth,
            banksCopied,
            expensesCopied,
            insuranceCopied,
            monthlyLimitsCopied,
            paymentStatusCopied,
            taxesCopied,
            epfoCopied,
            cibilCopied,
            incomeCopied,
            categoryItemsCopied,
            categorySourceItemsFound,
            categoryItemsSkipped,
            categoryItemsFailed,
            categorySourceItemsInvalid,
            overwriteExisting,
            replaceCategories: shouldReplaceCategoryItems
        };
    } catch (error) {
        return { success: false, error: error.message };
    }
}

/**
 * Copy bank and credit card balances from previous month to a target month.
 * Does NOT overwrite existing entries for the target month.
 * @param {string} targetMonth - "YYYY-MM" format
 * @returns {Promise<Object>} result with counts of copied entries
 */
export async function copyPreviousMonthData(targetMonth) {
    if (!targetMonth) {
        return { success: false, error: 'Target month is required' };
    }

    const [year, mon] = targetMonth.split('-').map(Number);
    const prevDate = new Date(year, mon - 2, 1);
    const prevMonth = `${prevDate.getFullYear()}-${String(prevDate.getMonth() + 1).padStart(2, '0')}`;

    const result = await copyFinanceDataBetweenMonths(prevMonth, targetMonth, {
        includeCategories: true,
        includeBanks: true,
        includeCreditCards: true,
        includeLoans: true,
        includeExpenses: true,
        includeInsurance: true,
        includeIncome: true,
        includeTaxes: true,
        includeEPFO: true,
        includeCibil: true,
        overwriteExisting: false,
        replaceCategories: false
    });

    if (!result.success) return result;

    return {
        success: true,
        banksCopied: result.banksCopied,
        cardsCopied: (result.expensesCopied || 0) + (result.insuranceCopied || 0),
        taxesCopied: result.taxesCopied,
        epfoCopied: result.epfoCopied,
        cibilCopied: result.cibilCopied,
        categoryItemsCopied: result.categoryItemsCopied,
        prevMonth
    };
}

// ========================================
// REAL-TIME LISTENERS
// ========================================

/**
 * Listen to all finance data changes
 * @param {Function} callback - Called with { categories, banks, creditCards, income, snapshots }
 * @returns {Function} Unsubscribe function
 */
export function listenToFinanceData(callback) {
    let user = getCurrentUser();
    const userId = user?.uid;

    // Clean up existing listeners
    unsubscribeAll();

    if (!userId) {
        callback({ categories: {}, banks: {}, creditCards: {}, loans: {}, expenses: {}, insurance: {}, income: {}, taxes: {}, snapshots: {}, epfo: {}, cibil: {} });
        return () => {};
    }

    // Serve cached data first
    const cachedCategories = loadFromCache(CACHE_KEYS.CATEGORIES, userId);
    const cachedBanks = loadFromCache(CACHE_KEYS.BANKS, userId);
    const cachedCards = loadFromCache(CACHE_KEYS.CREDIT_CARDS, userId);
    const cachedLoans = loadFromCache(CACHE_KEYS.LOANS, userId);
    const cachedExpenses = loadFromCache(CACHE_KEYS.EXPENSES, userId);
    const cachedInsurance = loadFromCache(CACHE_KEYS.INSURANCE, userId);
    const cachedIncome = loadFromCache(CACHE_KEYS.INCOME, userId);
    const cachedTaxes = loadFromCache(CACHE_KEYS.TAXES, userId);
    const cachedSnapshots = loadFromCache(CACHE_KEYS.SNAPSHOTS, userId);
    const cachedEPFO = loadFromCache(CACHE_KEYS.EPFO, userId);
    const cachedCibil = loadFromCache(CACHE_KEYS.CIBIL, userId);

    const hasCache = cachedCategories || cachedBanks || cachedCards || cachedLoans || cachedExpenses || cachedInsurance || cachedIncome || cachedTaxes || cachedSnapshots || cachedEPFO || cachedCibil;

    // Data store
    const store = {
        categories: cachedCategories || {},
        banks: cachedBanks || {},
        creditCards: cachedCards || {},
        loans: cachedLoans || {},
        expenses: cachedExpenses || {},
        insurance: cachedInsurance || {},
        income: cachedIncome || {},
        taxes: cachedTaxes || {},
        snapshots: cachedSnapshots || {},
        epfo: cachedEPFO || {},
        cibil: cachedCibil || {}
    };

    if (hasCache) {
        const normalizedCategories = normalizeCategoryItemDates(cachedCategories || {});
        queueMicrotask(() => callback({
            categories: normalizedCategories,
            banks: cachedBanks || {},
            creditCards: cachedCards || {},
            loans: cachedLoans || {},
            expenses: cachedExpenses || {},
            insurance: cachedInsurance || {},
            income: cachedIncome || {},
            taxes: cachedTaxes || {},
            snapshots: cachedSnapshots || {},
            epfo: cachedEPFO || {},
            cibil: cachedCibil || {}
        }));
        store.categories = normalizedCategories;
    }

    // Track initial listener fires — all 10 listeners fire once on attach.
    // If we served cached data we can skip these initial fires entirely;
    // otherwise we batch them into a single callback after all 10 have reported.
    const TOTAL_LISTENERS = 10;
    let initialFiringCount = 0;
    let initialLoadDone = hasCache; // if cache was served, initial load is "done"
    let debounceTimer = null;

    function emitUpdate() {
        // Debounce: batch rapid listener firings into a single callback
        if (debounceTimer) clearTimeout(debounceTimer);
        debounceTimer = setTimeout(() => {
            callback({ ...store });
        }, 100);
    }

    function onListenerData() {
        if (!initialLoadDone) {
            initialFiringCount++;
            if (initialFiringCount >= TOTAL_LISTENERS) {
                // All listeners have reported initial data — emit once
                initialLoadDone = true;
                emitUpdate();
            }
            return; // Don't emit individual initial fires
        }
        emitUpdate();
    }

    function setupListeners(uid) {
        // Categories listener
        const catRef = ref(database, `users/${uid}/finance/categories`);
        listeners.categories = onValue(catRef, (snapshot) => {
            const { normalizedCategories, changedCategories } = normalizeCategoryItemDatesWithDiff(snapshot.val() || {});
            store.categories = normalizedCategories;
            saveToCache(CACHE_KEYS.CATEGORIES, uid, store.categories);
            if (changedCategories.length > 0) {
                persistNormalizedCategoryItems(uid, changedCategories).catch(() => {});
            }
            onListenerData();
        }, () => {});

        // Banks listener
        const banksRef = ref(database, `users/${uid}/finance/banks`);
        listeners.banks = onValue(banksRef, (snapshot) => {
            store.banks = snapshot.val() || {};
            saveToCache(CACHE_KEYS.BANKS, uid, store.banks);
            onListenerData();
        }, () => {});

        // Credit Cards listener (with live auto-migration)
        const cardsRef = ref(database, `users/${uid}/finance/creditCards`);
        listeners.creditCards = onValue(cardsRef, (snapshot) => {
            const rawCards = snapshot.val() || {};
            const creditCards = {};
            let needsMigration = false;
            const migrationUpdates = {};

            Object.entries(rawCards).forEach(([cardId, card]) => {
                const type = card.type || 'credit-card';
                if (type === 'credit-card') {
                    creditCards[cardId] = card;
                } else {
                    needsMigration = true;
                    migrationUpdates[`creditCards/${cardId}`] = null;
                    if (type === 'loan') {
                        migrationUpdates[`loans/${cardId}`] = card;
                    } else if (type === 'general-expense') {
                        migrationUpdates[`expenses/${cardId}`] = card;
                    } else if (type === 'insurance') {
                        migrationUpdates[`insurance/${cardId}`] = card;
                    }
                }
            });

            if (needsMigration) {
                console.log(`Live migration triggered for user ${uid}`);
                const financeRef = ref(database, `users/${uid}/finance`);
                update(financeRef, migrationUpdates).catch(err => {
                    console.error("Migration update failed:", err);
                });
            } else {
                store.creditCards = rawCards;
                saveToCache(CACHE_KEYS.CREDIT_CARDS, uid, store.creditCards);
                onListenerData();
            }
        }, () => {});

        // Loans listener
        const loansRef = ref(database, `users/${uid}/finance/loans`);
        listeners.loans = onValue(loansRef, (snapshot) => {
            store.loans = snapshot.val() || {};
            saveToCache(CACHE_KEYS.LOANS, uid, store.loans);
            onListenerData();
        }, () => {});

        // Expenses listener
        const expensesRef = ref(database, `users/${uid}/finance/expenses`);
        listeners.expenses = onValue(expensesRef, (snapshot) => {
            store.expenses = snapshot.val() || {};
            saveToCache(CACHE_KEYS.EXPENSES, uid, store.expenses);
            onListenerData();
        }, () => {});

        // Insurance listener
        const insuranceRef = ref(database, `users/${uid}/finance/insurance`);
        listeners.insurance = onValue(insuranceRef, (snapshot) => {
            store.insurance = snapshot.val() || {};
            saveToCache(CACHE_KEYS.INSURANCE, uid, store.insurance);
            onListenerData();
        }, () => {});

        // Income listener
        const incomeRef = ref(database, `users/${uid}/finance/income`);
        listeners.income = onValue(incomeRef, (snapshot) => {
            store.income = snapshot.val() || {};
            saveToCache(CACHE_KEYS.INCOME, uid, store.income);
            onListenerData();
        }, () => {});

        // Taxes listener
        const taxesRef = ref(database, `users/${uid}/finance/taxes`);
        listeners.taxes = onValue(taxesRef, (snapshot) => {
            store.taxes = snapshot.val() || {};
            saveToCache(CACHE_KEYS.TAXES, uid, store.taxes);
            onListenerData();
        }, () => {});

        // EPFO listener
        const epfoRef = ref(database, `users/${uid}/finance/epfo`);
        listeners.epfo = onValue(epfoRef, (snapshot) => {
            store.epfo = snapshot.val() || {};
            saveToCache(CACHE_KEYS.EPFO, uid, store.epfo);
            onListenerData();
        }, () => {});

        // CIBIL listener
        const cibilRef = ref(database, `users/${uid}/finance/cibil`);
        listeners.cibil = onValue(cibilRef, (snapshot) => {
            store.cibil = snapshot.val() || {};
            saveToCache(CACHE_KEYS.CIBIL, uid, store.cibil);
            onListenerData();
        }, () => {});

        // Snapshots: load once, don't listen (snapshots are written by the UI,
        // listening to them would create an infinite render→write→listen loop)
        const snapRef = ref(database, `users/${uid}/finance/monthlySnapshots`);
        get(snapRef).then((snapshot) => {
            store.snapshots = snapshot.val() || {};
            saveToCache(CACHE_KEYS.SNAPSHOTS, uid, store.snapshots);
            // Trigger a re-render so charts that depend on snapshots actually get data
            if (initialLoadDone) {
                emitUpdate();
            }
        }).catch(() => {});
    }

    if (user) {
        setupListeners(user.uid);
    }

    return () => unsubscribeAll();
}

/**
 * Unsubscribe from all listeners
 */
function unsubscribeAll() {
    Object.values(listeners).forEach(unsub => {
        if (typeof unsub === 'function') unsub();
    });
    listeners = {};
}

// ========================================
// DEFAULT CATEGORIES
// ========================================

/**
 * Create default categories for new users
 */
export async function createDefaultCategories() {
    const user = await getAuthenticatedUser();
    if (!user) return;

    try {
        const catRef = ref(database, `users/${user.uid}/finance/categories`);
        const snapshot = await get(catRef);
        
        // Only create defaults if no categories exist
        if (snapshot.exists()) return;

        const defaults = [
            { name: 'Mutual Funds', icon: 'bi-graph-up-arrow', color: '#7289ff' },
            { name: 'Gold', icon: 'bi-gem', color: '#ffb454' },
            { name: 'Fixed Deposits', icon: 'bi-safe', color: '#3ddc84' },
            { name: 'Insurance', icon: 'bi-shield-check', color: '#ff6b6b' },
            { name: 'Real Estate', icon: 'bi-house-door', color: '#e066ff' },
            { name: 'PPF/NPS', icon: 'bi-piggy-bank', color: '#00bcd4' }
        ];

        // Build all categories as a single object and write in one operation
        // to avoid triggering the listener 6 times
        const categoriesData = {};
        const createdMonth = new Date().toISOString().slice(0, 7);
        for (const cat of defaults) {
            const newRef = push(catRef);
            categoriesData[newRef.key] = {
                name: cat.name,
                icon: cat.icon,
                color: cat.color,
                createdAt: Date.now(),
                createdMonth,
                updatedAt: Date.now()
            };
        }
        await set(catRef, categoriesData);
    } catch (error) {
        // Error creating default categories is non-critical, silently continue
    }
}

// ========================================
// UTILITY: Compute financial summary
// ========================================

export function computeFinancialSummary(data, selectedMonth) {
    const { 
        categories = {}, 
        banks = {}, 
        creditCards = {}, 
        loans = {}, 
        expenses = {}, 
        insurance = {}, 
        income = {}, 
        taxes = {}, 
        snapshots = {} 
    } = data || {};

    const allCards = [];
    Object.entries(creditCards).forEach(([id, item]) => allCards.push({ ...item, id, type: item.type || 'credit-card' }));
    Object.entries(loans).forEach(([id, item]) => allCards.push({ ...item, id, type: 'loan' }));
    Object.entries(expenses).forEach(([id, item]) => allCards.push({ ...item, id, type: 'general-expense' }));
    Object.entries(insurance).forEach(([id, item]) => allCards.push({ ...item, id, type: 'insurance' }));

    const [year, mon] = selectedMonth.split('-').map(Number);
    const prevDate = new Date(year, mon - 2, 1);
    const prevMonth = `${prevDate.getFullYear()}-${String(prevDate.getMonth() + 1).padStart(2, '0')}`;

    let monthCategoryTotal = 0;
    let prevMonthCategoryTotal = 0;
    const categoryBreakdown = {};

    Object.entries(categories).forEach(([catId, cat]) => {
        let catMonthTotal = 0;
        let catPrevTotal = 0;
        if (cat && cat.items) {
            Object.values(cat.items).forEach(item => {
                if (item.month === selectedMonth) catMonthTotal += (item.amount || 0);
                if (item.month === prevMonth) catPrevTotal += (item.amount || 0);
            });
        }
        categoryBreakdown[catId] = catMonthTotal;
        monthCategoryTotal += catMonthTotal;
        prevMonthCategoryTotal += catPrevTotal;
    });

    const investedThisMonth = monthCategoryTotal;

    function getLoanAmortizationRecord(card, month) {
        if (!card.loanStartMonth || !card.tenure) return null;
        const monthIndex = getMonthsDifference(card.loanStartMonth, month) + 1;
        if (monthIndex < 1 || monthIndex > card.tenure) return null;
        const schedule = calculateAmortizationSchedule(
            parseFloat(card.totalLoanAmount) || 0,
            parseFloat(card.interestRate) || 0,
            parseInt(card.tenure) || 0,
            parseFloat(card.processingFee) || 0,
            card.loanType,
            card.interestMethod
        );
        return schedule[monthIndex - 1] || null;
    }

    function getBankBalance(bank, month) {
        if (bank.balances) {
            return bank.balances[month] || 0;
        }
        return bank.balance || 0;
    }

    function isCardActiveInMonth(card, month) {
        // ALL card types require explicit month data — no auto carry-forward.
        const isDeleted = card.deletedMonths && card.deletedMonths[month];
        if (isDeleted) return false;
        const hasExplicitBalance = card.balances && card.balances[month] !== undefined;

        if (card.type === 'loan') {
            if (hasExplicitBalance) return true;
            if (card.loanStartMonth && card.tenure) {
                const monthIndex = getMonthsDifference(card.loanStartMonth, month) + 1;
                return monthIndex >= 1 && monthIndex <= card.tenure;
            }
            return true;
        }

        if (card.type === 'insurance') {
            const hasInsuranceMonthData = card.insuranceByMonth && card.insuranceByMonth[month] !== undefined;
            const createdMonth = card.createdMonth || (card.createdAt ? getMonthFromTimestamp(card.createdAt) : null);
            const wasCreatedThisMonth = createdMonth === month;
            return hasExplicitBalance || hasInsuranceMonthData || wasCreatedThisMonth;
        }
        return hasExplicitBalance;
    }

    function getCCOutstandingIfUnpaid(card, month) {
        if (!isCardActiveInMonth(card, month)) return 0;
        if (card.type === 'general-expense' || card.type === 'insurance') {
            return 0;
        }
        if (card.type === 'loan') {
            const record = getLoanAmortizationRecord(card, month);
            if (!record) return 0;
            return isCardPaidForMonth(card, month) ? record.endBalance : record.startBalance;
        }
        if (isCardPaidForMonth(card, month)) {
            return 0;
        }
        if (card.balances) {
            return card.balances[month] || 0;
        }
        return card.outstandingBalance || 0;
    }

    function isInsuranceCard(card) {
        return (card.type || 'credit-card') === 'insurance';
    }

    function getCCCharges(card, month) {
        if (!isCardActiveInMonth(card, month)) return 0;
        if (isInsuranceCard(card)) {
            return 0;
        }
        if (card.type === 'loan') {
            const record = getLoanAmortizationRecord(card, month);
            return record ? record.totalOutflow : 0;
        }
        if (card.balances) {
            return card.balances[month] || 0;
        }
        return card.outstandingBalance || 0;
    }

    let totalBankBalance = 0;
    let prevMonthBankBalance = 0;
    Object.values(banks).forEach(bank => {
        totalBankBalance += getBankBalance(bank, selectedMonth);
        prevMonthBankBalance += getBankBalance(bank, prevMonth);
    });

    let totalCreditCardOutstanding = 0;
    let totalCreditCardCharges = 0;
    let totalPaidCharges = 0;
    let totalUnpaidCharges = 0;
    let prevMonthCCOutstanding = 0;
    allCards.forEach(card => {
        const charges = getCCCharges(card, selectedMonth);
        const isPaidForSelectedMonth = isCardPaidForMonth(card, selectedMonth);
        totalCreditCardCharges += charges;
        if (isPaidForSelectedMonth) {
            totalPaidCharges += charges;
        } else {
            totalUnpaidCharges += charges;
        }
        totalCreditCardOutstanding += getCCOutstandingIfUnpaid(card, selectedMonth);
        prevMonthCCOutstanding += getCCOutstandingIfUnpaid(card, prevMonth);
    });
    const currentMonthCCOutstanding = totalCreditCardCharges;

    const hasMonthlyBankData = Object.values(banks).some(bank =>
        bank.balances && bank.balances[selectedMonth] !== undefined
    );
    const hasMonthlyCCData = allCards.some(card =>
        card.balances && card.balances[selectedMonth] !== undefined
    );
    const hasMonthlyIncome = !!(income[selectedMonth]);
    const isEmptyMonth = !hasMonthlyBankData && !hasMonthlyCCData && !hasMonthlyIncome
        && monthCategoryTotal === 0;

    let cumulativeCategoryTotal = 0;
    Object.values(categories).forEach(cat => {
        if (cat && cat.items) {
            Object.values(cat.items).forEach(item => {
                if (item.month && item.month <= selectedMonth) {
                    cumulativeCategoryTotal += (item.amount || 0);
                }
            });
        }
    });

    const epfoValue = (data.epfo && data.epfo[selectedMonth]) ? parseFloat(data.epfo[selectedMonth].value) || 0 : 0;
    const totalAssets = totalBankBalance + monthCategoryTotal + epfoValue;
    const totalLiabilities = totalCreditCardOutstanding;
    const netWorth = totalAssets - totalLiabilities;

    const monthIncome = income[selectedMonth] || { salary: 0, otherIncome: 0, totalIncome: 0 };
    const prevMonthIncome = income[prevMonth] || { salary: 0, otherIncome: 0, totalIncome: 0 };

    const hasPreviousBankData = Object.values(banks).some(bank => bank.balances && bank.balances[prevMonth] !== undefined);
    const bankSpends = hasPreviousBankData
        ? Math.max(0, prevMonthBankBalance - totalBankBalance - (monthIncome.totalIncome || 0))
        : (hasMonthlyBankData ? Math.max(0, (monthIncome.totalIncome || 0) - totalBankBalance) : 0);
    const expenditure = totalCreditCardCharges;

    const savings = Math.max(0, (monthIncome.totalIncome || 0) - expenditure);
    const savingsRate = (monthIncome.totalIncome || 0) > 0
        ? (savings / monthIncome.totalIncome) * 100
        : 0;

    const monthTax = taxes?.[selectedMonth] || { tax: 0 };
    const tax = parseFloat(monthTax.tax) || 0;

    const prevMonthSnap = snapshots?.[prevMonth];
    const prevSavingsRate = prevMonthSnap && (prevMonthIncome.totalIncome || 0) > 0
        ? (((prevMonthIncome.totalIncome - (prevMonthSnap.totalExpenses || 0)) / prevMonthIncome.totalIncome) * 100)
        : null;

    return {
        monthCategoryTotal,
        prevMonthCategoryTotal,
        investedThisMonth,
        totalBankBalance: totalBankBalance,
        prevMonthBankBalance,
        totalCreditCardOutstanding: totalCreditCardOutstanding,
        prevMonthCCOutstanding,
        currentMonthCCOutstanding: currentMonthCCOutstanding,
        cumulativeCategoryTotal: cumulativeCategoryTotal,
        totalAssets,
        totalLiabilities,
        netWorth,
        monthIncome,
        expenditure,
        bankSpends,
        savings,
        savingsRate,
        prevSavingsRate,
        categoryBreakdown,
        epfoValue,
        tax,
        totalPaidCharges,
        totalUnpaidCharges,
        selectedMonth,
        prevMonth,
        isEmptyMonth
    };
}

export { calculateAmortizationSchedule };

export function getMonthsDifference(startMonth, targetMonth) {
    if (!startMonth || !targetMonth) return -1;
    const [startYear, startMon] = startMonth.split('-').map(Number);
    const [targetYear, targetMon] = targetMonth.split('-').map(Number);
    return (targetYear - startYear) * 12 + (targetMon - startMon);
}

/**
 * Save annual budget goals for a year
 * @param {string} year - "YYYY" format
 * @param {Object} budgetData - { incomeGoal, savingsGoalRate, monthlyBudgets }
 */
export async function saveAnnualBudget(year, budgetData) {
    const user = await getAuthenticatedUser();
    if (!user) return { success: false, error: 'Not authenticated' };

    try {
        const budgetRef = ref(database, `users/${user.uid}/finance/annualBudget/${year}`);
        const data = {
            incomeGoal: parseFloat(budgetData.incomeGoal) || 0,
            savingsGoalRate: parseFloat(budgetData.savingsGoalRate) || 0,
            monthlyBudgets: budgetData.monthlyBudgets || {},
            incomeMode: budgetData.incomeMode || 'fetch',
            manualIncomeValue: parseFloat(budgetData.manualIncomeValue) || 0,
            expenseMode: budgetData.expenseMode || 'fetch',
            manualExpenseValue: parseFloat(budgetData.manualExpenseValue) || 0,
            updatedAt: Date.now()
        };
        await set(budgetRef, data);
        return { success: true };
    } catch (error) {
        return { success: false, error: error.message };
    }
}

/**
 * Get annual budget goals for a year
 * @param {string} year - "YYYY" format
 */
export async function getAnnualBudget(year) {
    const user = await getAuthenticatedUser();
    if (!user) return null;

    try {
        const budgetRef = ref(database, `users/${user.uid}/finance/annualBudget/${year}`);
        const snapshot = await get(budgetRef);
        return snapshot.exists() ? snapshot.val() : null;
    } catch (error) {
        console.error("Error getting annual budget:", error);
        return null;
    }
}

/**
 * Save or update an annual event
 * @param {string} year - "YYYY" format
 * @param {string|null} eventId - Firebase key, or null to create new
 * @param {Object} eventData - { name, month, estimatedCost, actualCost, category, status }
 */
export async function saveAnnualEvent(year, eventId, eventData) {
    const user = await getAuthenticatedUser();
    if (!user) return { success: false, error: 'Not authenticated' };

    try {
        let eventRef;
        let id = eventId;
        if (!id) {
            const listRef = ref(database, `users/${user.uid}/finance/annualEvents/${year}`);
            const newRef = push(listRef);
            eventRef = newRef;
            id = newRef.key;
        } else {
            eventRef = ref(database, `users/${user.uid}/finance/annualEvents/${year}/${id}`);
        }

        const data = {
            id,
            name: eventData.name || '',
            month: eventData.month || '',
            estimatedCost: parseFloat(eventData.estimatedCost) || 0,
            actualCost: parseFloat(eventData.actualCost) || 0,
            category: eventData.category || '',
            status: eventData.status || 'Planned',
            updatedAt: Date.now()
        };
        await set(eventRef, data);
        return { success: true, id };
    } catch (error) {
        return { success: false, error: error.message };
    }
}

/**
 * Delete an annual event
 * @param {string} year - "YYYY" format
 * @param {string} eventId - Firebase key
 */
export async function deleteAnnualEvent(year, eventId) {
    const user = await getAuthenticatedUser();
    if (!user) return { success: false, error: 'Not authenticated' };

    try {
        const eventRef = ref(database, `users/${user.uid}/finance/annualEvents/${year}/${eventId}`);
        await set(eventRef, null);
        return { success: true };
    } catch (error) {
        return { success: false, error: error.message };
    }
}

/**
 * Get all annual events for a year
 * @param {string} year - "YYYY" format
 */
export async function getAnnualEvents(year) {
    const user = await getAuthenticatedUser();
    if (!user) return {};

    try {
        const eventsRef = ref(database, `users/${user.uid}/finance/annualEvents/${year}`);
        const snapshot = await get(eventsRef);
        return snapshot.exists() ? snapshot.val() : {};
    } catch (error) {
        console.error("Error getting annual events:", error);
        return {};
    }
}

/**
 * Listen to annual budget, events, and goals data for real-time synchronization
 * @param {string} year - "YYYY" format
 * @param {Function} callback - Callback function receiving { budget, events, goals }
 * @returns {Function} Unsubscribe function
 */
export function listenToAnnualData(year, callback) {
    let user = getCurrentUser();
    const userId = user?.uid;

    if (!userId) {
        callback({ budget: null, events: {}, goals: {} });
        return () => {};
    }

    const budgetRef = ref(database, `users/${userId}/finance/annualBudget/${year}`);
    const eventsRef = ref(database, `users/${userId}/finance/annualEvents/${year}`);
    const goalsRef = ref(database, `users/${userId}/finance/annualGoals/${year}`);

    let budgetData = null;
    let eventsData = {};
    let goalsData = {};
    
    let budgetLoaded = false;
    let eventsLoaded = false;
    let goalsLoaded = false;

    function handleUpdate() {
        if (budgetLoaded && eventsLoaded && goalsLoaded) {
            callback({ budget: budgetData, events: eventsData, goals: goalsData });
        }
    }

    const unsubBudget = onValue(budgetRef, (snapshot) => {
        budgetData = snapshot.exists() ? snapshot.val() : null;
        budgetLoaded = true;
        handleUpdate();
    });

    const unsubEvents = onValue(eventsRef, (snapshot) => {
        eventsData = snapshot.exists() ? snapshot.val() : {};
        eventsLoaded = true;
        handleUpdate();
    });

    const unsubGoals = onValue(goalsRef, (snapshot) => {
        goalsData = snapshot.exists() ? snapshot.val() : {};
        goalsLoaded = true;
        handleUpdate();
    });

    return () => {
        unsubBudget();
        unsubEvents();
        unsubGoals();
    };
}

/**
 * Listen to monthly snapshots for real-time synchronization
 * @param {Function} callback - Callback function receiving snapshots object
 * @returns {Function} Unsubscribe function
 */
export function listenToMonthlySnapshots(callback) {
    let user = getCurrentUser();
    const userId = user?.uid;

    if (!userId) {
        callback({});
        return () => {};
    }

    const snapshotsRef = ref(database, `users/${userId}/finance/monthlySnapshots`);
    return onValue(snapshotsRef, (snapshot) => {
        callback(snapshot.exists() ? snapshot.val() : {});
    });
}

/**
 * Save or update an annual goal
 * @param {string} year - "YYYY" format
 * @param {string|null} goalId - Firebase key, or null to create new
 * @param {Object} goalData - { name, targetAmount, currentAmount, category, status }
 */
export async function saveAnnualGoal(year, goalId, goalData) {
    const user = await getAuthenticatedUser();
    if (!user) return { success: false, error: 'Not authenticated' };

    try {
        let goalRef;
        let id = goalId;
        if (!id) {
            const listRef = ref(database, `users/${user.uid}/finance/annualGoals/${year}`);
            const newRef = push(listRef);
            goalRef = newRef;
            id = newRef.key;
        } else {
            goalRef = ref(database, `users/${user.uid}/finance/annualGoals/${year}/${id}`);
        }

        const data = {
            id,
            name: goalData.name || '',
            targetAmount: parseFloat(goalData.targetAmount) || 0,
            currentAmount: parseFloat(goalData.currentAmount) || 0,
            category: goalData.category || 'Savings',
            status: goalData.status || 'In Progress',
            updatedAt: Date.now()
        };
        await set(goalRef, data);
        return { success: true, id };
    } catch (error) {
        return { success: false, error: error.message };
    }
}

/**
 * Delete an annual goal
 * @param {string} year - "YYYY" format
 * @param {string} goalId - Firebase key
 */
export async function deleteAnnualGoal(year, goalId) {
    const user = await getAuthenticatedUser();
    if (!user) return { success: false, error: 'Not authenticated' };

    try {
        const goalRef = ref(database, `users/${user.uid}/finance/annualGoals/${year}/${goalId}`);
        await set(goalRef, null);
        return { success: true };
    } catch (error) {
        return { success: false, error: error.message };
    }
}


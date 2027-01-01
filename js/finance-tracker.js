/**
 * Finance Tracker - Main Page Logic
 * 
 * Handles:
 * - Month navigation and filtering
 * - Income entry and management
 * - Category management with items
 * - Bank accounts management
 * - Credit cards management
 * - Financial summary computation
 * - Chart.js analytics (spending breakdown, net worth growth, income vs expense)
 * - Excel export using SheetJS
 * - Toast notifications
 * 
 * @module finance-tracker
 */

import { auth, database } from './firebase-config.js';
import { escapeHtml } from './utils.js';
import { 
    initAuthListener, 
    getCurrentUser, 
    waitForAuthReady,
    onAuthStateChange,
    signInUser,
    signUpUser,
    signInWithGoogle,
    signOutUser,
    resetPassword,
    changePassword
} from './firebase-auth-service.js';

import {
    addCategory,
    updateCategory,
    deleteCategoryForMonth,
    addCategoryItem,
    updateCategoryItem,
    deleteCategoryItem,
    addBank,
    updateBank,
    deleteBank,
    deleteBankForMonth,
    addCreditCard,
    updateCreditCard,
    deleteCreditCard,
    deleteCreditCardForMonth,
    saveIncome,
    saveTax,
    saveEPFO,
    getEPFO,
    saveCibilScore,
    getCibilScore,
    getIncome,
    saveMonthlySnapshot,
    listenToFinanceData,
    createDefaultCategories,
    computeFinancialSummary,
    copyFinanceDataBetweenMonths,
    copyPreviousMonthData,
    getFinanceViewPreferences,
    saveFinanceViewPreferences,
    getFinanceRawData,
    calculateAmortizationSchedule,
    getMonthsDifference
} from './firebase-finance-service.js';

import {
    log,
    SHORT_MONTH_NAMES,
    isValidMonthKey,
    shiftMonthKey,
    getContinuousMonthsBetween,
    formatMonthShortLabel
} from './utils.js';
import { 
    registerForecastBridge, 
    forecastConfig, 
    originalActualMonth, 
    originalActualData, 
    generateForecastData, 
    applyForecastUIStates, 
    clearForecastUIStates, 
    exitForecastMode,
    initForecastModalInputs,
    openForecastExportModal,
    closeForecastExportModal,
    exportForecastDataAndClose,
    openForecastModal,
    closeForecastModal,
    exportForecastData
} from './forecast.js';

import {
    registerHealthScoreBridge,
    calculateFinancialHealthScore,
    updateFinancialHealthScoreUI,
    renderHealthScoreTrendChart,
    openHealthScoreModal
} from './health-score.js';

import { getFinanceTrackerTour } from './tour-guide.js';

import {
    registerCardOptimizerBridge,
    openCardOptimizerModal,
    closeCardOptimizerModal,
    switchCardOptimizerTab,
    selectCardAdvisorChip,
    runCardAdvisorSearch,
    clearCardAdvisorSearch,
    toggleCardCheatSheet,
    renderCardCheatSheet
} from './credit-card-optimizer.js';

import {
    registerCardAIAdvisorBridge,
    openCreditCardAIModal,
    closeCreditCardAIModal,
    renderMonthlyCashbackChart
} from './credit-card-ai-advisor.js';

import {
    registerQuickActionsBridge,
    renderLiabilityStatusDropdown
} from './finance-quick-actions.js';

import {
    registerStatementImporterBridge,
    initStatementImporterEvents,
    openStatementImportModal
} from './statement-importer.js';

window.openForecastModal = openForecastModal;
window.closeForecastModal = closeForecastModal;
window.openForecastExportModal = openForecastExportModal;
window.closeForecastExportModal = closeForecastExportModal;

registerHealthScoreBridge({
    getFinanceData: () => financeData,
    getCurrentMonth: () => currentMonth,
    getMonthDisplay,
    getAnalyticsRange: () => getEffectiveAnalyticsRange(),
    formatCurrency,
    openModal,
    closeModal,
    getChartsObject: () => charts
});

registerCardOptimizerBridge({
    getFinanceData: () => financeData,
    getCurrentMonth: () => currentMonth,
    formatCurrency,
    openModal,
    closeModal,
    showToast
});

registerCardAIAdvisorBridge({
    getFinanceData: () => financeData,
    getCurrentMonth: () => currentMonth,
    getAnalyticsRange: () => getEffectiveAnalyticsRange(),
    showToast,
    saveCardMonthlyCashback: async (cardId, month, amount) => {
        try {
            const { saveCardMonthlyCashback } = await import('./firebase-finance-service.js');
            const res = await saveCardMonthlyCashback(cardId, month, amount);
            if (res.success && financeData.creditCards?.[cardId]) {
                if (!financeData.creditCards[cardId].cashbacks) financeData.creditCards[cardId].cashbacks = {};
                financeData.creditCards[cardId].cashbacks[month] = parseFloat(amount) || 0;
                if (month === currentMonth && isSectionEnabled('creditCards')) renderCreditCards();
            }
            return res;
        } catch (err) {
            console.error('Error saving cashback:', err);
            return { success: false, error: err.message };
        }
    }
});

window.openCreditCardAIModal = openCreditCardAIModal;
window.closeCreditCardAIModal = closeCreditCardAIModal;

registerQuickActionsBridge({
    getFinanceData: () => financeData,
    getCurrentMonth: () => currentMonth,
    updateCreditCard,
    showToast,
    refreshUI: () => {
        renderFinancialSummary();
        applyAmountMasking();
        try {
            updateFinancialHealthScoreUI();
        } catch (_) {}
    }
});

registerStatementImporterBridge({
    getFinanceData: () => financeData,
    getCurrentMonth: () => currentMonth,
    formatCurrency,
    openModal: (id) => openModal(id),
    closeModal: (id) => closeModal(id),
    showToast: (msg, type) => showToast(msg, type),
    ensureSheetJS: () => ensureSheetJS(),
    addCreditCard,
    updateCreditCard,
    updateBank,
    addCategory,
    addCategoryItem,
    saveIncome,
    refreshUI: () => renderAll()
});

window.openStatementImportModal = openStatementImportModal;

window.openCardOptimizerModal = (q) => openCreditCardAIModal(q, 'spendAdvisor');
window.closeCardOptimizerModal = closeCreditCardAIModal;
window.switchCardOptimizerTab = (tab) => switchAIAdvisorTab(tab === 'feeWaivers' ? 'feeWaivers' : tab === 'monthlyAudit' ? 'monthlyAudit' : tab === 'portfolioReview' ? 'portfolioReview' : 'spendAdvisor');
window.selectCardAdvisorChip = selectCardAdvisorChip;
window.runCardAdvisorSearch = runCardAdvisorSearch;
window.clearCardAdvisorSearch = clearCardAdvisorSearch;
window.toggleCardCheatSheet = () => openCreditCardAIModal('', 'spendAdvisor');
window.renderCardCheatSheet = renderCardCheatSheet;

window.exportForecastDataAndClose = exportForecastDataAndClose;
window.exportForecastData = exportForecastData;



// Replaced console.log with the centralized logging utility
log('info', 'Finance tracker initialized successfully.');

// ========================================
// State
// ========================================

let currentMonth = getCurrentMonthKey();
let financeData = {
    categories: {},
    banks: {},
    creditCards: {},
    loans: {},
    expenses: {},
    insurance: {},
    income: {},
    taxes: {},
    snapshots: {},
    epfo: {},
    cibil: {}
};
let charts = {};
const chartSeriesFilters = {
    netWorth: new Set(),
    incomeExpense: new Set(),
    categoryTrend: new Set()
};
const ANALYTICS_RANGE_STORAGE_KEY = 'finance_analytics_range_v1';
const ANALYTICS_VALID_MODES = new Set(['6m', '1y', 'all', 'custom']);
let analyticsRangeState = {
    mode: '6m',
    fromMonth: '',
    toMonth: ''
};
let unsubscribeFinance = null;
let renderDebounceTimer = null;
let snapshotSaveTimer = null;
let isRendering = false;
let financeDataVersion = 0;
let lastRenderedDataVersion = -1;
let isInitialLoad = true;      // Prevent snapshot save on first render
let chartRenderRAF = null;     // requestAnimationFrame handle for chart rendering
let isAddCategorySubmitting = false;
let isCopyOperationInProgress = false;
const SECTION_PREFERENCE_META = Object.freeze([
    {
        key: 'financialSummary',
        sectionId: 'financialSummarySection',
        label: 'Financial Summary',
        description: 'Income, expenditure, invested, bank balance and tax cards.'
    },
    {
        key: 'netWorth',
        sectionId: 'netWorthSection',
        label: 'Net Worth Cards',
        description: 'Assets, liabilities, net worth and EPFO cards.'
    },
    {
        key: 'financialHealth',
        sectionId: 'financialHealthSection',
        label: 'Financial Health Score',
        description: 'Financial health gauge, savings rate, buffer, debt control and investment scores.'
    },

    {
        key: 'investmentCategories',
        sectionId: 'investmentCategoriesSection',
        label: 'Investment Categories',
        description: 'Category cards with investment items and monthly totals.'
    },
    {
        key: 'bankAccounts',
        sectionId: 'bankAccountsSection',
        label: 'Bank Accounts',
        description: 'Bank account table and monthly balances.'
    },
    {
        key: 'creditCards',
        sectionId: 'creditCardsSection',
        label: 'Credit Cards',
        description: 'Credit card outstandings and limits table.'
    },
    {
        key: 'loans',
        sectionId: 'loansSection',
        label: 'Loans',
        description: 'Loan tracking table with EMI progress.'
    },
    {
        key: 'expenses',
        sectionId: 'expensesSection',
        label: 'Expenses',
        description: 'General expense tracking table.'
    },
    {
        key: 'insurance',
        sectionId: 'insuranceSection',
        label: 'Insurance',
        description: 'Insurance policies, premium amounts and status tracking.'
    },
    {
        key: 'analytics',
        sectionId: 'analyticsSection',
        label: 'Analytics',
        description: 'Trend charts and month-by-month analytics.'
    }
]);

const WIDGET_PREFERENCE_META = Object.freeze([
    { key: 'summaryIncome', elementId: 'summaryIncomeCard', label: 'Summary: Income Card', description: 'Shows salary and other income totals.' },
    { key: 'summaryExpenditure', elementId: 'summaryExpenditureCard', label: 'Summary: Expenditure Card', description: 'Shows monthly expenditure totals.' },
    { key: 'summaryInvested', elementId: 'summaryInvestedCard', label: 'Summary: Invested Card', description: 'Shows invested amount and change.' },
    { key: 'summaryBankBalance', elementId: 'summaryBankBalanceCard', label: 'Summary: Bank Balance Card', description: 'Shows total current bank balances.' },
    { key: 'summaryTax', elementId: 'summaryTaxCard', label: 'Summary: Tax Card', description: 'Shows monthly tax values.' },
    { key: 'netWorthAssets', elementId: 'netWorthAssetsCard', label: 'Net Worth: Assets Card', description: 'Shows total assets.' },
    { key: 'netWorthLiabilities', elementId: 'netWorthLiabilitiesCard', label: 'Net Worth: Liabilities Card', description: 'Shows total liabilities.' },
    { key: 'netWorthTotal', elementId: 'netWorthTotalCard', label: 'Net Worth: Total Card', description: 'Shows current net worth.' },
    { key: 'netWorthEPFO', elementId: 'netWorthEPFOCard', label: 'Net Worth: EPFO Card', description: 'Shows EPFO value.' },
    { key: 'netWorthCibil', elementId: 'netWorthCibilCard', label: 'Net Worth: CIBIL Card', description: 'Shows CIBIL/Credit Score.' },
    { key: 'analyticsNetWorthTrend', elementId: 'analyticsNetWorthTrendCard', label: 'Analytics: Net Worth Trend', description: 'Line chart for asset growth.' },
    { key: 'analyticsIncomeExpense', elementId: 'analyticsIncomeExpenseCard', label: 'Analytics: Income vs Expenditure', description: 'Bar chart for income/expense/invested.' },
    { key: 'analyticsCategoryTrend', elementId: 'analyticsCategoryTrendCard', label: 'Analytics: Category Trends', description: 'Line chart by investment category.' },
    { key: 'analyticsCibil', elementId: 'analyticsCibilCard', label: 'Analytics: Credit Score Trend', description: 'Line chart for CIBIL score history.' },
    { key: 'analyticsCashbackTrend', elementId: 'analyticsCashbackTrendCard', label: 'Analytics: Monthly Cashback Trend', description: 'Credit card cashback earned and monthly rewards.' },
    { key: 'analyticsSmartInsights', elementId: 'analyticsSmartInsightsCard', label: 'Analytics: Smart Financial Insights', description: 'Automated data-driven financial insights and alerts.' }
]);

const SECTION_WIDGET_GROUPS = Object.freeze({
    financialSummary: Object.freeze(['summaryIncome', 'summaryExpenditure', 'summaryInvested', 'summaryBankBalance', 'summaryTax']),
    netWorth: Object.freeze(['netWorthAssets', 'netWorthLiabilities', 'netWorthTotal', 'netWorthEPFO', 'netWorthCibil']),
    analytics: Object.freeze(['analyticsSmartInsights', 'analyticsNetWorthTrend', 'analyticsIncomeExpense', 'analyticsCategoryTrend', 'analyticsCibil', 'analyticsCashbackTrend'])
});

const WIDGET_SECTION_MAP = Object.freeze(
    Object.entries(SECTION_WIDGET_GROUPS).reduce((acc, [sectionKey, widgetKeys]) => {
        widgetKeys.forEach((widgetKey) => {
            acc[widgetKey] = sectionKey;
        });
        return acc;
    }, {})
);

const ITEM_PREFERENCE_META = Object.freeze([
    {
        key: 'categories',
        containerId: 'recordPrefCategoriesList',
        emptyMessage: 'No investment categories found.'
    }
]);

const DEFAULT_SECTION_PREFERENCES = Object.freeze({
    sections: Object.freeze(
        SECTION_PREFERENCE_META.reduce((acc, section) => {
            acc[section.key] = true;
            return acc;
        }, {})
    ),
    widgets: Object.freeze(
        WIDGET_PREFERENCE_META.reduce((acc, widget) => {
            acc[widget.key] = true;
            return acc;
        }, {})
    ),
    items: Object.freeze(
        ITEM_PREFERENCE_META.reduce((acc, itemMeta) => {
            acc[itemMeta.key] = Object.freeze({});
            return acc;
        }, {})
    )
});
let financeViewPreferences = createDefaultSectionPreferences();
let recordPreferenceSelectionMap = createRecordPreferenceSelectionMap();
let isAmountMasked = false;
const AMOUNT_MASK_STORAGE_KEY = 'financeTrackerMaskAmounts';
const AMOUNT_MASK_TOKEN = '*****';
const AMOUNT_MASK_SELECTOR = [
    '#summaryIncome',
    '#summaryExpenditure',
    '#summaryInvested',
    '#summaryBankBalance',
    '#summaryTax',
    '#summaryIncomeSub',
    '#summaryExpenditureSub',
    '#summaryInvestedSub',
    '#totalAssetsValue',
    '#totalLiabilitiesValue',
    '#netWorthValue',
    '#epfoValue',
    '#cibilScoreValue',
    '.category-card-total',
    '.category-item-amount',
    '.amount-cell',
    '.insurance-coverage-amount'
].join(', ');
const AMOUNT_MASK_EXCLUDED_SELECTOR = '#savingsRateValue';

function createRecordPreferenceSelectionMap() {
    return ITEM_PREFERENCE_META.reduce((acc, itemMeta) => {
        acc[itemMeta.key] = {};
        return acc;
    }, {});
}

function createDefaultSectionPreferences() {
    const items = ITEM_PREFERENCE_META.reduce((acc, itemMeta) => {
        acc[itemMeta.key] = {};
        return acc;
    }, {});

    return {
        sections: { ...DEFAULT_SECTION_PREFERENCES.sections },
        widgets: { ...DEFAULT_SECTION_PREFERENCES.widgets },
        items
    };
}

function normalizePreferenceMap(rawMap) {
    if (!rawMap || typeof rawMap !== 'object') return {};

    return Object.entries(rawMap).reduce((acc, [key, value]) => {
        if (typeof key === 'string' && key) {
            acc[key] = Boolean(value);
        }
        return acc;
    }, {});
}

function normalizeSectionPreferences(preferences) {
    const normalized = createDefaultSectionPreferences();
    if (!preferences || typeof preferences !== 'object') {
        return normalized;
    }

    const rawSections = preferences.sections && typeof preferences.sections === 'object'
        ? preferences.sections
        : {};

    SECTION_PREFERENCE_META.forEach(({ key }) => {
        if (rawSections[key] !== undefined) {
            normalized.sections[key] = Boolean(rawSections[key]);
        } else {
            normalized.sections[key] = true;
        }
    });


    const rawWidgets = preferences.widgets && typeof preferences.widgets === 'object'
        ? preferences.widgets
        : {};

    WIDGET_PREFERENCE_META.forEach(({ key }) => {
        if (rawWidgets[key] !== undefined) {
            normalized.widgets[key] = Boolean(rawWidgets[key]);
        }
    });

    const rawItems = preferences.items && typeof preferences.items === 'object'
        ? preferences.items
        : {};

    ITEM_PREFERENCE_META.forEach(({ key }) => {
        normalized.items[key] = normalizePreferenceMap(rawItems[key]);
    });

    return normalized;
}

function isSectionEnabled(sectionKey) {
    return Boolean(financeViewPreferences.sections[sectionKey]);
}

function isWidgetEnabled(widgetKey) {
    return Boolean(financeViewPreferences.widgets[widgetKey]);
}

function isItemVisible(itemType, itemId) {
    if (!itemType || !itemId) return true;
    return financeViewPreferences.items?.[itemType]?.[itemId] !== false;
}

function hasVisibleWidgetsForSection(sectionKey) {
    const widgetKeys = SECTION_WIDGET_GROUPS[sectionKey];
    if (!widgetKeys || widgetKeys.length === 0) return true;
    return widgetKeys.some((widgetKey) => isWidgetEnabled(widgetKey));
}

function maskAmountString(value) {
    const rawText = String(value ?? '');
    if (!/\d/.test(rawText)) return rawText;
    return rawText.replace(/[-+]?\d[\d,]*(?:\.\d+)?/g, AMOUNT_MASK_TOKEN);
}

function updateMaskDataButton() {
    const button = document.getElementById('maskDataBtn');
    const icon = document.getElementById('maskDataIcon');
    if (!button || !icon) return;

    if (isAmountMasked) {
        icon.className = 'bi bi-eye';
        button.title = 'Show amount values';
        button.setAttribute('aria-label', 'Show amount values');
    } else {
        icon.className = 'bi bi-eye-slash';
        button.title = 'Mask amount values';
        button.setAttribute('aria-label', 'Mask amount values');
    }
}

function applyAmountMasking() {
    const excludedNodes = document.querySelectorAll(AMOUNT_MASK_EXCLUDED_SELECTOR);
    excludedNodes.forEach((node) => {
        const storedOriginal = node.dataset.maskOriginalText;
        const storedOriginalTitle = node.dataset.maskOriginalTitle;

        if (storedOriginal !== undefined) {
            node.textContent = storedOriginal;
            delete node.dataset.maskOriginalText;
        }

        if (storedOriginalTitle !== undefined) {
            if (storedOriginalTitle) {
                node.setAttribute('title', storedOriginalTitle);
            } else {
                node.removeAttribute('title');
            }
            delete node.dataset.maskOriginalTitle;
        }

        delete node.dataset.maskState;
    });

    const nodes = document.querySelectorAll(AMOUNT_MASK_SELECTOR);
    nodes.forEach((node) => {
        const currentText = node.textContent || '';
        const storedOriginal = node.dataset.maskOriginalText;
        const expectedMasked = storedOriginal !== undefined ? maskAmountString(storedOriginal) : null;
        const hasTitle = node.hasAttribute('title');
        const currentTitle = hasTitle ? (node.getAttribute('title') || '') : '';
        const storedOriginalTitle = node.dataset.maskOriginalTitle;

        if (isAmountMasked) {
            const isStillMasked = storedOriginal !== undefined && currentText === expectedMasked;
            if (!isStillMasked) {
                node.dataset.maskOriginalText = currentText;
                node.textContent = maskAmountString(currentText);
            }

            if (hasTitle && storedOriginalTitle === undefined) {
                node.dataset.maskOriginalTitle = currentTitle;
            }
            if (hasTitle) {
                node.setAttribute('title', maskAmountString(currentTitle));
            }

            node.dataset.maskState = 'masked';
        } else if (node.dataset.maskState === 'masked') {
            node.textContent = storedOriginal !== undefined ? storedOriginal : currentText;

            if (storedOriginalTitle !== undefined) {
                if (storedOriginalTitle) {
                    node.setAttribute('title', storedOriginalTitle);
                } else {
                    node.removeAttribute('title');
                }
                delete node.dataset.maskOriginalTitle;
            }

            delete node.dataset.maskOriginalText;
            delete node.dataset.maskState;
        }
    });
}

function initializeAmountMasking() {
    try {
        isAmountMasked = localStorage.getItem(AMOUNT_MASK_STORAGE_KEY) === '1';
    } catch (error) {
        isAmountMasked = false;
    }
    updateMaskDataButton();
    applyAmountMasking();
}

window.toggleAmountMasking = function() {
    isAmountMasked = !isAmountMasked;
    try {
        localStorage.setItem(AMOUNT_MASK_STORAGE_KEY, isAmountMasked ? '1' : '0');
    } catch (error) {
        // Ignore localStorage failures
    }

    updateMaskDataButton();
    applyAmountMasking();
    showToast(isAmountMasked ? 'Amount values masked.' : 'Amount values visible.', 'info');
};

function destroyCharts() {
    Object.values(charts).forEach((chartInstance) => {
        if (chartInstance && typeof chartInstance.destroy === 'function') {
            chartInstance.destroy();
        }
    });
    charts = {};
}

function updateHiddenSectionsState() {
    const hiddenState = document.getElementById('sectionsHiddenState');
    if (!hiddenState) return;

    const hasVisibleSection = SECTION_PREFERENCE_META.some(({ sectionId }) => {
        const section = document.getElementById(sectionId);
        return section && section.style.display !== 'none';
    });
    hiddenState.style.display = hasVisibleSection ? 'none' : '';
}

function applyWidgetPreferences() {
    WIDGET_PREFERENCE_META.forEach(({ key, elementId }) => {
        const element = document.getElementById(elementId);
        if (!element) return;

        const parentSectionKey = WIDGET_SECTION_MAP[key];
        const sectionEnabled = parentSectionKey ? isSectionEnabled(parentSectionKey) : true;
        element.style.display = sectionEnabled && isWidgetEnabled(key) ? '' : 'none';
    });

    Object.entries(SECTION_WIDGET_GROUPS).forEach(([sectionKey, widgetKeys]) => {
        const sectionMeta = SECTION_PREFERENCE_META.find((item) => item.key === sectionKey);
        const section = sectionMeta ? document.getElementById(sectionMeta.sectionId) : null;
        if (!section) return;

        if (!isSectionEnabled(sectionKey)) {
            section.style.display = 'none';
            return;
        }

        const hasVisibleWidget = widgetKeys.some((widgetKey) => isWidgetEnabled(widgetKey));
        section.style.display = hasVisibleWidget ? '' : 'none';
    });
}

function applySectionPreferences() {
    SECTION_PREFERENCE_META.forEach(({ key, sectionId }) => {
        const section = document.getElementById(sectionId);
        if (!section) return;
        section.style.display = isSectionEnabled(key) ? '' : 'none';
    });

    applyWidgetPreferences();

    if (!isSectionEnabled('financialSummary')) {
        const savingsBadge = document.getElementById('savingsRateValue');
        if (savingsBadge) savingsBadge.style.display = 'none';
    }

    updateHiddenSectionsState();
}

function renderSectionPreferenceOptions() {
    const container = document.getElementById('sectionPreferencesList');
    if (!container) return;

    container.innerHTML = SECTION_PREFERENCE_META.map(({ key, label, description }) => `
        <label class="section-preference-item" for="section-pref-${key}">
            <div class="section-preference-content">
                <div class="section-preference-title">${label}</div>
                <div class="section-preference-description">${description}</div>
            </div>
            <div class="section-preference-switch-wrap">
                <input
                    type="checkbox"
                    class="section-preference-toggle"
                    id="section-pref-${key}"
                    data-pref-key="${key}"
                />
            </div>
        </label>
    `).join('');

    syncSectionPreferenceInputs();
}

function renderWidgetPreferenceOptions() {
    const container = document.getElementById('widgetPreferencesList');
    if (!container) return;

    container.innerHTML = WIDGET_PREFERENCE_META.map(({ key, label, description }) => `
        <label class="section-preference-item" for="widget-pref-${key}">
            <div class="section-preference-content">
                <div class="section-preference-title">${label}</div>
                <div class="section-preference-description">${description}</div>
            </div>
            <div class="section-preference-switch-wrap">
                <input
                    type="checkbox"
                    class="widget-preference-toggle"
                    id="widget-pref-${key}"
                    data-widget-key="${key}"
                />
            </div>
        </label>
    `).join('');

    syncWidgetPreferenceInputs();
}

function buildRecordPreferenceRows(itemType) {
    if (itemType === 'categories') {
        return dedupeCategoriesByName(financeData.categories || {})
            .map(([id, category]) => ({
                id,
                label: category.name || 'Unnamed Category',
                sub: category.icon || 'Investment category'
            }))
            .sort((a, b) => a.label.localeCompare(b.label));
    }

    if (itemType === 'expenses') {
        const merged = [
            ...Object.entries(financeData.creditCards || {}),
            ...Object.entries(financeData.loans || {}),
            ...Object.entries(financeData.expenses || {})
        ];
        return merged
            .map(([id, card]) => ({
                id,
                label: card.name || 'Unnamed Item',
                sub: card.issuer || card.type || 'Item'
            }))
            .sort((a, b) => a.label.localeCompare(b.label));
    }

    if (itemType === 'insurance') {
        return Object.entries(financeData.insurance || {})
            .map(([id, card]) => ({
                id,
                label: card.name || 'Unnamed Policy',
                sub: card.issuer || card.insuranceCategory || 'Insurance policy'
            }))
            .sort((a, b) => a.label.localeCompare(b.label));
    }

    return [];
}

function groupRecordEntries(entries) {
    const grouped = new Map();

    entries.forEach((entry) => {
        const key = `${(entry.label || '').trim().toLowerCase()}|${(entry.sub || '').trim().toLowerCase()}`;
        if (!grouped.has(key)) {
            grouped.set(key, { ...entry, linkedIds: [entry.id] });
            return;
        }

        const current = grouped.get(key);
        current.linkedIds.push(entry.id);
    });

    return Array.from(grouped.values());
}

function renderRecordPreferenceOptions() {
    recordPreferenceSelectionMap = createRecordPreferenceSelectionMap();

    ITEM_PREFERENCE_META.forEach(({ key, containerId, emptyMessage }) => {
        const container = document.getElementById(containerId);
        if (!container) return;

        const entries = buildRecordPreferenceRows(key);
        if (entries.length === 0) {
            container.innerHTML = `<div class="record-preference-empty">${emptyMessage}</div>`;
            recordPreferenceSelectionMap[key] = {};
            return;
        }

        const groupedEntries = groupRecordEntries(entries);
        recordPreferenceSelectionMap[key] = groupedEntries.reduce((acc, entry) => {
            acc[entry.id] = entry.linkedIds || [entry.id];
            return acc;
        }, {});

        container.innerHTML = groupedEntries.map((entry, index) => {
            const safeInputId = `record-pref-${key}-${index}-${entry.id}`.replace(/[^a-zA-Z0-9_-]/g, '_');
            const duplicateSuffix = entry.linkedIds && entry.linkedIds.length > 1
                ? ` (grouped ${entry.linkedIds.length})`
                : '';
            return `
                <label class="record-preference-item" for="${safeInputId}">
                    <input
                        type="checkbox"
                        class="record-preference-toggle"
                        id="${safeInputId}"
                        data-item-type="${key}"
                        data-item-id="${entry.id}"
                    >
                    <span class="record-preference-text">
                        ${escapeHtml(entry.label)}
                        <span class="record-preference-sub">${escapeHtml((entry.sub || '') + duplicateSuffix)}</span>
                    </span>
                </label>
            `;
        }).join('');
    });

    syncRecordPreferenceInputs();
}

function syncSectionPreferenceInputs() {
    document.querySelectorAll('.section-preference-toggle').forEach((toggle) => {
        const key = toggle.dataset.prefKey;
        toggle.checked = isSectionEnabled(key);
    });
}

function syncWidgetPreferenceInputs() {
    document.querySelectorAll('.widget-preference-toggle').forEach((toggle) => {
        const key = toggle.dataset.widgetKey;
        toggle.checked = isWidgetEnabled(key);
    });
}

function syncRecordPreferenceInputs() {
    document.querySelectorAll('.record-preference-toggle').forEach((toggle) => {
        const itemType = toggle.dataset.itemType;
        const itemId = toggle.dataset.itemId;
        const linkedIds = recordPreferenceSelectionMap[itemType]?.[itemId] || [itemId];
        toggle.checked = linkedIds.every((linkedId) => isItemVisible(itemType, linkedId));
    });
}

function syncAllPreferenceInputs() {
    syncSectionPreferenceInputs();
    syncWidgetPreferenceInputs();
    syncRecordPreferenceInputs();
}

function initializeSettingsToolInputs() {
    const settingsExportFrom = document.getElementById('settingsExportFromMonth');
    const settingsExportTo = document.getElementById('settingsExportToMonth');
    const settingsExportFormat = document.getElementById('settingsExportFormatSelect');
    const copySourceMonth = document.getElementById('copySourceMonth');
    const copyTargetMonth = document.getElementById('copyTargetMonth');

    if (settingsExportFrom && !settingsExportFrom.value) settingsExportFrom.value = currentMonth;
    if (settingsExportTo && !settingsExportTo.value) settingsExportTo.value = currentMonth;
    if (settingsExportFormat && !settingsExportFormat.value) settingsExportFormat.value = 'xlsx';
    if (copyTargetMonth && !copyTargetMonth.value) copyTargetMonth.value = currentMonth;
    if (copySourceMonth && !copySourceMonth.value) copySourceMonth.value = getPreviousMonth(currentMonth);

    if (settingsExportFrom && settingsExportTo) {
        settingsExportFrom.addEventListener('change', () => {
            if (settingsExportTo.value < settingsExportFrom.value) {
                settingsExportTo.value = settingsExportFrom.value;
            }
        });

        settingsExportTo.addEventListener('change', () => {
            if (settingsExportTo.value < settingsExportFrom.value) {
                settingsExportFrom.value = settingsExportTo.value;
            }
        });
    }
}

function syncSettingsToolInputsForCurrentMonth() {
    const settingsExportFrom = document.getElementById('settingsExportFromMonth');
    const settingsExportTo = document.getElementById('settingsExportToMonth');
    const copySourceMonth = document.getElementById('copySourceMonth');
    const copyTargetMonth = document.getElementById('copyTargetMonth');

    if (settingsExportFrom && !settingsExportFrom.value) {
        settingsExportFrom.value = currentMonth;
    }

    if (settingsExportTo) {
        settingsExportTo.value = currentMonth;
    }

    if (copyTargetMonth) {
        copyTargetMonth.value = currentMonth;
    }

    if (copySourceMonth && (!copySourceMonth.value || copySourceMonth.value === currentMonth)) {
        copySourceMonth.value = getPreviousMonth(currentMonth);
    }
}

function getSectionPreferencesFromInputs() {
    const nextPreferences = createDefaultSectionPreferences();

    document.querySelectorAll('.section-preference-toggle').forEach((toggle) => {
        const key = toggle.dataset.prefKey;
        if (nextPreferences.sections[key] !== undefined) {
            nextPreferences.sections[key] = Boolean(toggle.checked);
        }
    });

    document.querySelectorAll('.widget-preference-toggle').forEach((toggle) => {
        const key = toggle.dataset.widgetKey;
        if (nextPreferences.widgets[key] !== undefined) {
            nextPreferences.widgets[key] = Boolean(toggle.checked);
        }
    });

    document.querySelectorAll('.record-preference-toggle').forEach((toggle) => {
        const itemType = toggle.dataset.itemType;
        const itemId = toggle.dataset.itemId;
        if (!itemType || !itemId || !nextPreferences.items[itemType]) return;
        const linkedIds = recordPreferenceSelectionMap[itemType]?.[itemId] || [itemId];
        linkedIds.forEach((linkedId) => {
            nextPreferences.items[itemType][linkedId] = Boolean(toggle.checked);
        });
    });

    return nextPreferences;
}

async function loadSectionPreferences() {
    const result = await getFinanceViewPreferences();
    financeViewPreferences = normalizeSectionPreferences(result.preferences);
    applySectionPreferences();
    syncAllPreferenceInputs();
}

async function persistSectionPreferences(nextPreferences, successMessage) {
    const result = await saveFinanceViewPreferences(nextPreferences);
    if (!result.success) {
        showToast('Unable to save section preferences. Please try again.', 'error');
        return false;
    }

    financeViewPreferences = normalizeSectionPreferences(result.preferences);
    applySectionPreferences();
    renderRecordPreferenceOptions();
    renderAll();
    showToast(successMessage, 'success');
    return true;
}

function initSectionPreferences() {
    renderSectionPreferenceOptions();
    renderWidgetPreferenceOptions();
    renderRecordPreferenceOptions();
    initializeSettingsToolInputs();

    const form = document.getElementById('sectionPreferencesForm');
    if (form) {
        form.addEventListener('submit', async (e) => {
            e.preventDefault();
            await window.saveSectionPreferences();
        });
    }

    const widgetForm = document.getElementById('widgetPreferencesForm');
    if (widgetForm) {
        widgetForm.addEventListener('submit', async (e) => {
            e.preventDefault();
            await window.saveSectionPreferences();
        });
    }
}

window.openSectionSettingsModal = function() {
    if (!getCurrentUser()) {
        showToast('Please sign in to customize sections.', 'warning');
        return;
    }
    renderRecordPreferenceOptions();
    syncAllPreferenceInputs();
    syncSettingsToolInputsForCurrentMonth();
    openModal('sectionSettingsModal');
};

window.closeSectionSettingsModal = function() {
    closeModal('sectionSettingsModal');
};

window.saveSectionPreferences = async function() {
    if (!getCurrentUser()) {
        showToast('Please sign in to save preferences.', 'warning');
        return;
    }
    const nextPreferences = getSectionPreferencesFromInputs();
    const saved = await persistSectionPreferences(nextPreferences, 'Section preferences updated.');
    if (saved) {
        closeModal('sectionSettingsModal');
    }
};

window.resetSectionPreferencesToDefaults = async function() {
    if (!getCurrentUser()) {
        showToast('Please sign in to reset preferences.', 'warning');
        return;
    }
    const resetPreferences = createDefaultSectionPreferences();
    const saved = await persistSectionPreferences(resetPreferences, 'Section preferences reset to defaults.');
    if (saved) {
        syncAllPreferenceInputs();
    }
};

// ========================================
// Month Helpers
// ========================================

function getCurrentMonthKey() {
    const now = new Date();
    return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`;
}

function getMonthDisplay(monthKey) {
    const [year, month] = monthKey.split('-');
    const date = new Date(year, month - 1, 1);
    return date.toLocaleDateString('en-IN', { month: 'long', year: 'numeric' });
}

function getMonthFromTimestamp(timestamp) {
    const value = Number(timestamp) ? new Date(Number(timestamp)) : new Date(timestamp);
    if (Number.isNaN(value.getTime())) return null;
    return `${value.getFullYear()}-${String(value.getMonth() + 1).padStart(2, '0')}`;
}

function getPreviousMonth(monthKey) {
    const [year, month] = monthKey.split('-').map(Number);
    const d = new Date(year, month - 2, 1);
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
}

function getNextMonth(monthKey) {
    const [year, month] = monthKey.split('-').map(Number);
    const d = new Date(year, month, 1);
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
}

function normalizeIdentityPart(value) {
    if (value === undefined || value === null) return '';
    return String(value).trim().toLowerCase();
}

function getMonthAmount(record, monthKey, fallbackKey) {
    if (record?.balances && record.balances[monthKey] !== undefined) {
        return Number(record.balances[monthKey]) || 0;
    }
    if (record?.type === 'insurance') {
        const createdMonth = record.createdMonth || (record.createdAt ? getMonthFromTimestamp(record.createdAt) : null);
        if (monthKey === createdMonth) {
            return Number(record?.[fallbackKey]) || 0;
        }
        return 0;
    }
    return Number(record?.[fallbackKey]) || 0;
}

function getInsuranceMonthData(card, monthKey) {
    if (!card || !monthKey) return null;
    const monthData = card.insuranceByMonth?.[monthKey];
    if (!monthData || typeof monthData !== 'object' || Array.isArray(monthData)) {
        return null;
    }
    return monthData;
}

function getInsuranceMonthValue(card, monthKey, fieldName, fallbackValue) {
    const monthData = getInsuranceMonthData(card, monthKey);
    if (monthData && Object.prototype.hasOwnProperty.call(monthData, fieldName)) {
        return monthData[fieldName];
    }
    return fallbackValue;
}

function pickPreferredDuplicateEntry(existingEntry, nextEntry, amountGetter) {
    if (!existingEntry) return nextEntry;

    const existingRecord = existingEntry[1];
    const nextRecord = nextEntry[1];
    const existingUpdatedAt = Number(existingRecord.updatedAt || existingRecord.createdAt || 0);
    const nextUpdatedAt = Number(nextRecord.updatedAt || nextRecord.createdAt || 0);

    if (nextUpdatedAt > existingUpdatedAt) {
        return nextEntry;
    }
    if (nextUpdatedAt < existingUpdatedAt) {
        return existingEntry;
    }

    const existingAmount = Math.abs(Number(amountGetter(existingRecord)) || 0);
    const nextAmount = Math.abs(Number(amountGetter(nextRecord)) || 0);
    return nextAmount > existingAmount ? nextEntry : existingEntry;
}

function collapseMonthDuplicates(entries, getIdentityKey, amountGetter) {
    const deduped = new Map();
    entries.forEach(([recordId, record]) => {
        const identityKey = getIdentityKey(record);
        const dedupeKey = identityKey || recordId;
        const entry = [recordId, record];
        const preferred = pickPreferredDuplicateEntry(deduped.get(dedupeKey), entry, amountGetter);
        deduped.set(dedupeKey, preferred);
    });
    return Array.from(deduped.values());
}

// ========================================
// Toast Notifications
// ========================================

function normalizeToastType(type = 'info') {
    return type === 'danger' ? 'error' : type;
}

function simplifyToastMessage(message, type = 'info') {
    const text = String(message || '').replace(/\s+/g, ' ').trim();
    if (!text) {
        return type === 'success' ? 'Done.' : 'Please try again.';
    }

    const isErrorToast = type === 'error' || type === 'danger';
    if (isErrorToast) {
        const lowerText = text.toLowerCase();

        if (lowerText.includes('values argument contains a path') || lowerText.includes('ancestor of another path')) {
            return 'Could not copy data right now. Please try again.';
        }

        if (
            lowerText.includes('permission_denied') ||
            lowerText.includes('auth/') ||
            lowerText.includes('unauthorized') ||
            lowerText.includes('forbidden')
        ) {
            return 'You do not have permission for this action.';
        }

        if (
            lowerText.includes('network') ||
            lowerText.includes('offline') ||
            lowerText.includes('timeout') ||
            lowerText.includes('timed out') ||
            lowerText.includes('unavailable')
        ) {
            return 'Network issue. Please check your connection and try again.';
        }

        if (lowerText.includes('please sign in') || lowerText.includes('sign in')) {
            return 'Please sign in and try again.';
        }

        const failedActionMatch = text.match(/^(?:failed to|unable to|could not)\s+([^.!]+)(?:[.!]|$)/i);
        if (failedActionMatch && failedActionMatch[1]) {
            return `Could not ${failedActionMatch[1].trim()}. Please try again.`;
        }

        const errorActionMatch = text.match(/^error\s+([^:!.]+)(?:[:.!]|$)/i);
        if (errorActionMatch && errorActionMatch[1]) {
            return `Could not ${errorActionMatch[1].trim()}. Please try again.`;
        }

        return 'Something went wrong. Please try again.';
    }

    return text.replace(/!+$/g, '.').replace(/\s+\./g, '.');
}

function showToast(message, type = 'info') {
    const normalizedType = normalizeToastType(type);
    const friendlyMessage = simplifyToastMessage(message, normalizedType);

    let container = document.getElementById('financeToastContainer');
    if (!container) {
        container = document.createElement('div');
        container.id = 'financeToastContainer';
        container.className = 'finance-toast-container';
        document.body.appendChild(container);
    }

    const toast = document.createElement('div');
    toast.className = `finance-toast ${normalizedType}`;
    const icons = { success: 'bi-check-circle', error: 'bi-x-circle', info: 'bi-info-circle', warning: 'bi-exclamation-triangle' };
    toast.innerHTML = `<i class="bi ${icons[normalizedType] || icons.info}"></i> ${escapeHtml(friendlyMessage)}`;
    container.appendChild(toast);
    setTimeout(() => toast.remove(), 3000);
    return toast;
}

function clearToasts() {
    const container = document.getElementById('financeToastContainer');
    if (!container) return;
    Array.from(container.children).forEach(child => child.remove());
}

// ========================================
// Currency Formatter
// ========================================

function formatCurrency(amount) {
    if (amount === undefined || amount === null || isNaN(amount)) return '₹0';
    return '₹' + Math.abs(amount).toLocaleString('en-IN', { maximumFractionDigits: 0 });
}

function formatCurrencyWithSign(amount) {
    if (amount >= 0) return formatCurrency(amount);
    return '-' + formatCurrency(amount);
}

// ========================================
// Month Navigation
// ========================================

function initMonthNavigator() {
    document.getElementById('monthPrevBtn').addEventListener('click', () => {
        if (forecastConfig && forecastConfig.isActive) {
            if (currentMonth > originalActualMonth) {
                currentMonth = getPreviousMonth(currentMonth);
                updateMonthDisplay();
                renderAll();
                return;
            } else {
                exitForecastMode();
            }
        }
        currentMonth = getPreviousMonth(currentMonth);
        updateMonthDisplay();
        renderAll();
    });

    document.getElementById('monthNextBtn').addEventListener('click', () => {
        if (forecastConfig && forecastConfig.isActive) {
            if (currentMonth < forecastConfig.targetMonth) {
                currentMonth = getNextMonth(currentMonth);
                updateMonthDisplay();
                renderAll();
                return;
            } else {
                return;
            }
        }
        const next = getNextMonth(currentMonth);
        currentMonth = next;
        updateMonthDisplay();
        renderAll();
    });

    updateMonthDisplay();
}

function updateMonthDisplay() {
    document.getElementById('monthDisplay').textContent = getMonthDisplay(currentMonth);
    const nextButton = document.getElementById('monthNextBtn');
    const prevButton = document.getElementById('monthPrevBtn');

    if (forecastConfig && forecastConfig.isActive) {
        prevButton.disabled = false;
        prevButton.classList.remove('disabled');
        if (currentMonth >= forecastConfig.targetMonth) {
            nextButton.disabled = true;
            nextButton.classList.add('disabled');
        } else {
            nextButton.disabled = false;
            nextButton.classList.remove('disabled');
        }
    } else {
        nextButton.disabled = false;
        nextButton.classList.remove('disabled');
        prevButton.disabled = false;
        prevButton.classList.remove('disabled');
    }
}

// ========================================
// Income Section
// ========================================

function initIncomeSection() {
    document.getElementById('editIncomeForm').addEventListener('submit', async (e) => {
        e.preventDefault();
        await submitEditIncome();
    });
    document.getElementById('editTaxForm').addEventListener('submit', async (e) => {
        e.preventDefault();
        await submitEditTax();
    });
    document.querySelectorAll('.summary-metric.clickable, .networth-card.clickable').forEach(el => {
        el.addEventListener('keydown', (e) => {
            if (e.key === 'Enter' || e.key === ' ') {
                e.preventDefault();
                el.click();
            }
        });
    });
}

window.openEditIncomeModal = function() {
    const monthIncome = financeData.income[currentMonth] || { salary: 0, otherIncome: 0 };
    document.getElementById('modalIncomeSalary').value = monthIncome.salary || 0;
    document.getElementById('modalIncomeOther').value = monthIncome.otherIncome || 0;
    openModal('editIncomeModal');
    setTimeout(() => document.getElementById('modalIncomeSalary').focus(), 100);
};

window.submitEditIncome = async function() {
    const salary = parseFloat(document.getElementById('modalIncomeSalary').value) || 0;
    const otherIncome = parseFloat(document.getElementById('modalIncomeOther').value) || 0;

    const result = await saveIncome(currentMonth, { salary, otherIncome });
    if (result.success) {
        closeModal('editIncomeModal');
        showToast('Income updated successfully!', 'success');
    } else {
        showToast('Failed to save income. ' + (result.error || ''), 'error');
    }
};

window.openEditTaxModal = function() {
    const monthTax = financeData.taxes?.[currentMonth] || { tax: 0 };
    document.getElementById('modalTaxAmount').value = monthTax.tax || 0;
    openModal('editTaxModal');
    setTimeout(() => document.getElementById('modalTaxAmount').focus(), 100);
};

window.submitEditTax = async function() {
    const tax = parseFloat(document.getElementById('modalTaxAmount').value) || 0;
    const result = await saveTax(currentMonth, { tax });
    if (result.success) {
        closeModal('editTaxModal');
        showToast('Tax updated successfully!', 'success');
    } else {
        showToast('Failed to save tax. ' + (result.error || ''), 'error');
    }
};

window.openEditEPFOModal = function() {
    const monthEPFO = financeData.epfo?.[currentMonth] || { value: 0 };
    document.getElementById('modalEPFOAmount').value = monthEPFO.value || 0;
    openModal('editEPFOModal');
    setTimeout(() => document.getElementById('modalEPFOAmount').focus(), 100);
};

window.submitEditEPFO = async function() {
    const value = parseFloat(document.getElementById('modalEPFOAmount').value) || 0;
    const result = await saveEPFO(currentMonth, { value });
    if (result.success) {
        closeModal('editEPFOModal');
        showToast('EPFO value updated!', 'success');
    } else {
        showToast('Failed to save EPFO. ' + (result.error || ''), 'error');
    }
};

window.openEditCibilModal = function() {
    const monthCibil = financeData.cibil?.[currentMonth]?.value || '';
    document.getElementById('modalCibilScore').value = monthCibil;
    openModal('editCibilModal');
    setTimeout(() => document.getElementById('modalCibilScore').focus(), 100);
};

window.submitEditCibil = async function() {
    const input = document.getElementById('modalCibilScore');
    const value = parseInt(input.value);
    if (isNaN(value) || value < 300 || value > 900) {
        showToast('CIBIL score must be between 300 and 900', 'error');
        return;
    }
    const result = await saveCibilScore(currentMonth, { value });
    if (result.success) {
        closeModal('editCibilModal');
        showToast('CIBIL score updated!', 'success');
    } else {
        showToast('Failed to save. ' + (result.error || ''), 'error');
    }
};

function renderIncome() {
    const monthIncome = financeData.income[currentMonth] || { salary: 0, otherIncome: 0, totalIncome: 0 };
    const monthTax = financeData.taxes?.[currentMonth] || { tax: 0 };

    const incomeSalaryElem = document.getElementById('incomeSalaryDisplay');
    const incomeOtherElem = document.getElementById('incomeOtherDisplay');
    const incomeTaxElem = document.getElementById('incomeTaxDisplay');

    if (incomeSalaryElem) {
        incomeSalaryElem.textContent = formatCurrency(monthIncome.salary || 0);
    }
    if (incomeOtherElem) {
        incomeOtherElem.textContent = formatCurrency(monthIncome.otherIncome || 0);
    }
    if (incomeTaxElem) {
        incomeTaxElem.textContent = formatCurrency(monthTax.tax || 0);
    }
}

// ========================================
// Financial Summary
// ========================================

function renderFinancialSummary() {
    const summary = computeFinancialSummary(financeData, currentMonth);
    const showSummaryCards = isSectionEnabled('financialSummary') && hasVisibleWidgetsForSection('financialSummary');

    // Income
    const monthIncome = summary.monthIncome;
    document.getElementById('summaryIncome').textContent = formatCurrency(monthIncome.totalIncome || 0);
    document.getElementById('summaryIncomeSub').textContent = monthIncome.totalIncome > 0 
        ? `Salary: ${formatCurrency(monthIncome.salary)} + Other: ${formatCurrency(monthIncome.otherIncome)}`
        : 'No income recorded';

    // Expenditure — current month all expenses
    document.getElementById('summaryExpenditure').textContent = formatCurrency(summary.expenditure);
    if (summary.expenditure > 0) {
        const paidText = summary.totalPaidCharges > 0 ? `Paid: ${formatCurrency(summary.totalPaidCharges)}` : '';
        const unpaidText = summary.totalUnpaidCharges > 0 ? `Unpaid: ${formatCurrency(summary.totalUnpaidCharges)}` : '';
        const breakdown = [paidText, unpaidText].filter(Boolean).join(' | ');
        document.getElementById('summaryExpenditureSub').textContent = breakdown || 'Tracked spending';
    } else {
        document.getElementById('summaryExpenditureSub').textContent = 'No expenditure tracked';
    }

    // Invested
    document.getElementById('summaryInvested').textContent = formatCurrency(summary.investedThisMonth);
    const investGrowth = summary.investedThisMonth - summary.prevMonthCategoryTotal;
    document.getElementById('summaryInvestedSub').textContent = 
        investGrowth >= 0 
            ? `↑ ${formatCurrency(investGrowth)} vs last month` 
            : `↓ ${formatCurrency(Math.abs(investGrowth))} vs last month`;

    // Bank Balance & Tax cards
    document.getElementById('summaryBankBalance').textContent = formatCurrency(summary.totalBankBalance);
    document.getElementById('summaryBankBalanceSub').textContent = 'Total bank balances';
    document.getElementById('summaryTax').textContent = formatCurrency(summary.tax || 0);
    document.getElementById('summaryTaxSub').textContent = summary.tax > 0 ? 'Estimated tax' : 'No Tax Recorded';

    // Net Worth Cards
    document.getElementById('totalAssetsValue').textContent = formatCurrency(summary.totalAssets);
    const epfoElem = document.getElementById('epfoValue');
    if (epfoElem) epfoElem.textContent = formatCurrency(summary.epfoValue || 0);
    document.getElementById('totalLiabilitiesValue').textContent = formatCurrency(summary.totalLiabilities);
    document.getElementById('netWorthValue').textContent = formatCurrencyWithSign(summary.netWorth);

    // CIBIL Score Card
    const cibilElem = document.getElementById('cibilScoreValue');
    const cibilCard = document.getElementById('netWorthCibilCard');
    if (cibilElem && cibilCard) {
        const monthCibil = financeData.cibil?.[currentMonth]?.value;
        if (monthCibil) {
            cibilElem.textContent = monthCibil;
            cibilCard.classList.remove('cibil-excellent', 'cibil-good', 'cibil-fair', 'cibil-poor');
            if (monthCibil >= 750) {
                cibilCard.classList.add('cibil-excellent');
            } else if (monthCibil >= 700) {
                cibilCard.classList.add('cibil-good');
            } else if (monthCibil >= 650) {
                cibilCard.classList.add('cibil-fair');
            } else {
                cibilCard.classList.add('cibil-poor');
            }
        } else {
            cibilElem.textContent = '---';
            cibilCard.classList.remove('cibil-excellent', 'cibil-good', 'cibil-fair', 'cibil-poor');
        }
    }

    // Header savings rate badge — meaningful breakdown
    const badge = document.getElementById('savingsRateValue');
    if (monthIncome.totalIncome > 0 && showSummaryCards) {
        const rate = summary.savingsRate.toFixed(1);
        let badgeClass = 'bg-success'; // > 30%
        if (summary.savingsRate < 10) badgeClass = 'bg-danger';
        else if (summary.savingsRate < 30) badgeClass = 'bg-warning text-dark';

        let comparisonText = '';
        if (summary.prevSavingsRate !== null) {
            const diff = summary.savingsRate - summary.prevSavingsRate;
            if (diff >= 0) comparisonText = ` ↑${Math.abs(diff).toFixed(1)}%`;
            else comparisonText = ` ↓${Math.abs(diff).toFixed(1)}%`;
        }

        badge.className = `badge savings-badge ${badgeClass}`;
        badge.innerHTML = `<i class="bi bi-piggy-bank"></i> Savings: ${rate}%${comparisonText}`;
        badge.title = `Savings = Income (${formatCurrency(monthIncome.totalIncome)}) - Expenditure (${formatCurrency(summary.expenditure)}) = ${formatCurrency(summary.savings)}`;
        badge.style.display = '';
    } else {
        badge.style.display = 'none';
    }

    // Only save snapshot after initial load to avoid write storms on page load,
    // never during Forecast Mode (which holds temporary projected data),
    // and only if the month has actual data (not an empty month)
    const isForecastActive = Boolean(forecastConfig && forecastConfig.isActive);
    if (isForecastActive && snapshotSaveTimer) {
        clearTimeout(snapshotSaveTimer);
        snapshotSaveTimer = null;
    }
    if (!isInitialLoad && !isForecastActive && !summary.isEmptyMonth) {
        debouncedSnapshotSave(currentMonth, {
            totalExpenses: summary.expenditure,
            totalAssets: summary.totalAssets,
            totalLiabilities: summary.totalLiabilities,
            netWorth: summary.netWorth,
            invested: summary.investedThisMonth,
            income: monthIncome.totalIncome || 0,
            bankSpends: summary.bankSpends,
            prevCCBills: summary.prevMonthCCOutstanding,
            savingsRate: summary.savingsRate,
            categoryBreakdown: summary.categoryBreakdown
        });
    }
}

/**
 * Save snapshot to Firebase, debounced to avoid write storms
 */
function debouncedSnapshotSave(month, data) {
    if (forecastConfig && forecastConfig.isActive) return;
    if (snapshotSaveTimer) clearTimeout(snapshotSaveTimer);
    snapshotSaveTimer = setTimeout(() => {
        if (forecastConfig && forecastConfig.isActive) return;
        saveMonthlySnapshot(month, data).catch(() => {});
    }, 3000);
}

// ========================================
// Categories Rendering
// ========================================

function getCategoryIntroducedMonth(category) {
    if (category.createdMonth) return category.createdMonth;
    if (category.createdAt) return getMonthFromTimestamp(category.createdAt);
    return null;
}

function getCategoryDisplayKey(category) {
    return `${(category.name || '').trim().toLowerCase()}|${category.icon || ''}|${category.color || ''}`;
}

function normalizeMonthToken(month) {
    if (!month || typeof month !== 'string') return null;
    const match = month.trim().match(/^(\d{4})-(\d{1,2})$/);
    if (!match) return null;
    const [, year, mon] = match;
    const monthNumber = Number(mon);
    if (Number.isNaN(monthNumber) || monthNumber < 1 || monthNumber > 12) return null;
    return `${year}-${String(monthNumber).padStart(2, '0')}`;
}

function inferMonthFromDateValue(dateValue) {
    if (!dateValue || typeof dateValue !== 'string') return null;
    const token = dateValue.trim();
    const match = token.match(/^(\d{4})-(\d{1,2})(?:-\d{1,2})?/);
    if (!match) return null;
    const [, year, mon] = match;
    const monthNumber = Number(mon);
    if (Number.isNaN(monthNumber) || monthNumber < 1 || monthNumber > 12) return null;
    return `${year}-${String(monthNumber).padStart(2, '0')}`;
}

function isCategoryItemShape(value) {
    if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
    return Object.prototype.hasOwnProperty.call(value, 'name')
        || Object.prototype.hasOwnProperty.call(value, 'amount')
        || Object.prototype.hasOwnProperty.call(value, 'month')
        || Object.prototype.hasOwnProperty.call(value, 'date');
}

function resolveCategoryItemMonth(item, fallbackMonth = null) {
    if (!item || typeof item !== 'object') return fallbackMonth;
    const fromMonth = normalizeMonthToken(item.month);
    if (fromMonth) return fromMonth;
    const fromDate = inferMonthFromDateValue(item.date);
    if (fromDate) return fromDate;
    return fallbackMonth;
}

function getLinkedCategoryIds(catId) {
    const category = financeData.categories?.[catId];
    if (!category) return [catId];
    const displayKey = getCategoryDisplayKey(category);
    return Object.entries(financeData.categories)
        .filter(([, candidate]) => getCategoryDisplayKey(candidate) === displayKey)
        .map(([linkedCatId]) => linkedCatId);
}

function getCategoryItemsForMonth(category, monthKey) {
    if (!category || !category.items || typeof category.items !== 'object') return [];

    const normalizedTargetMonth = normalizeMonthToken(monthKey) || monthKey;
    const entries = [];

    Object.entries(category.items).forEach(([entryKey, entryValue]) => {
        if (!entryValue || typeof entryValue !== 'object') return;

        const groupedMonth = normalizeMonthToken(entryKey);
        if (isCategoryItemShape(entryValue)) {
            const itemMonth = resolveCategoryItemMonth(entryValue, groupedMonth);
            if (itemMonth === normalizedTargetMonth) {
                entries.push({ id: entryKey, ...entryValue, month: itemMonth });
            }
            return;
        }

        Object.entries(entryValue).forEach(([nestedItemId, nestedItem]) => {
            if (!nestedItem || typeof nestedItem !== 'object') return;
            const itemMonth = resolveCategoryItemMonth(nestedItem, groupedMonth);
            if (itemMonth === normalizedTargetMonth) {
                entries.push({ id: `${entryKey}/${nestedItemId}`, ...nestedItem, month: itemMonth });
            }
        });
    });

    return entries;
}

function hasCategoryItemsForMonth(category, monthKey) {
    return getCategoryItemsForMonth(category, monthKey).length > 0;
}

function getCreditCardLimit(card, month) {
    if (card.monthlyLimits && month && card.monthlyLimits[month] !== undefined) {
        return parseFloat(card.monthlyLimits[month]) || 0;
    }
    return parseFloat(card.creditLimit) || 0;
}

function isCardPaidForMonth(card, month) {
    if (card.paymentStatusByMonth && month && card.paymentStatusByMonth[month] !== undefined) {
        return Boolean(card.paymentStatusByMonth[month]);
    }
    return Boolean(card.isPaid);
}

function dedupeCategoriesByName(categories, monthKey = null) {
    const representatives = new Map();
    const getCreatedMetric = (category) => {
        if (category.createdAt) return Number(category.createdAt);
        if (category.createdMonth) return Number(String(category.createdMonth).replace('-', ''));
        return 0;
    };

    const getMonthRelevance = (category) => {
        if (!monthKey) return 0;

        const hasMonthItems = hasCategoryItemsForMonth(category, monthKey) ? 1 : 0;
        const introducedMonth = getCategoryIntroducedMonth(category);
        const introducedThisMonth = introducedMonth === monthKey ? 1 : 0;

        // Prefer categories that actually have data for the month,
        // then categories that were introduced in the month.
        return (hasMonthItems * 2) + introducedThisMonth;
    };

    Object.entries(categories).forEach(([catId, cat]) => {
        const key = getCategoryDisplayKey(cat);
        const existing = representatives.get(key);

        if (!existing) {
            representatives.set(key, { catId, cat });
            return;
        }

        const existingRelevance = getMonthRelevance(existing.cat);
        const currentRelevance = getMonthRelevance(cat);

        if (currentRelevance > existingRelevance) {
            representatives.set(key, { catId, cat });
            return;
        }

        if (currentRelevance < existingRelevance) {
            return;
        }

        const existingCreated = getCreatedMetric(existing.cat);
        const currentCreated = getCreatedMetric(cat);
        if (currentCreated > existingCreated) {
            representatives.set(key, { catId, cat });
        }
    });

    return Array.from(representatives.values()).map(({ catId, cat }) => [catId, cat]);
}

function renderCategories() {
    const container = document.getElementById('categoriesGrid');
    const categories = financeData.categories;

    if (!categories || Object.keys(categories).length === 0) {
        container.innerHTML = `
            <div class="finance-empty-state" style="grid-column: 1/-1;">
                <i class="bi bi-folder-plus"></i>
                <p>No categories yet. Add your first investment category!</p>
            </div>`;
        return;
    }

    const dedupedCategories = dedupeCategoriesByName(categories, currentMonth);
    const visibleCategories = dedupedCategories.filter(([catId, cat]) => {
        if (!isItemVisible('categories', catId)) {
            return false;
        }

        const hasMonthItems = hasCategoryItemsForMonth(cat, currentMonth);
        const introducedMonth = getCategoryIntroducedMonth(cat);
        return hasMonthItems || introducedMonth === currentMonth;
    });

    if (visibleCategories.length === 0) {
        container.innerHTML = `
            <div class="finance-empty-state" style="grid-column: 1/-1;">
                <i class="bi bi-folder-plus"></i>
                <p>No visible categories available. Add a category to get started.</p>
            </div>`;
        return;
    }

    container.innerHTML = visibleCategories.map(([catId, cat]) => {
        const items = getCategoryItemsForMonth(cat, currentMonth);
        
        const totalAmount = items.reduce((sum, item) => sum + (item.amount || 0), 0);

        return `
            <div class="category-card" data-cat-id="${catId}" data-item-pref-type="categories" data-item-pref-id="${catId}">
                <div class="category-card-header" style="border-left: 4px solid ${cat.color || '#7289ff'};">
                    <div class="category-card-info">
                        <div class="category-icon" style="background: ${cat.color || '#7289ff'}">
                            <i class="bi ${cat.icon || 'bi-folder'}"></i>
                        </div>
                        <div>
                            <div class="category-card-name">${escapeHtml(cat.name)}</div>
                            <div class="category-card-total">${formatCurrency(totalAmount)} this month</div>
                        </div>
                    </div>
                    <div class="category-card-actions">
                        <button class="category-action-btn add-item-btn" onclick="openAddCategoryItemModal('${catId}')" title="Add item">
                            <i class="bi bi-plus-lg"></i>
                        </button>
                        <button class="category-action-btn edit-btn" onclick="openEditCategoryModal('${catId}')" title="Edit category">
                            <i class="bi bi-pencil"></i>
                        </button>
                        <button class="category-action-btn delete-btn" onclick="deleteFinanceCategory('${catId}')" title="Delete category">
                            <i class="bi bi-trash"></i>
                        </button>
                    </div>
                </div>
                <div class="category-card-body">
                    ${items.length > 0 ? `
                        <ul class="category-items-list">
                            ${items.map(item => `
                                <li class="category-item">
                                    <span class="category-item-name">${escapeHtml(item.name)}</span>
                                    <span class="category-item-amount">${formatCurrency(item.amount)}</span>
                                    <div class="category-item-actions">
                                        <button class="edit-item-btn" onclick="editFinanceCategoryItem('${catId}', '${item.id}', '${encodeURIComponent(item.name || '')}', ${Number.parseFloat(item.amount) || 0})" title="Edit">
                                            <i class="bi bi-pencil"></i>
                                        </button>
                                        <button class="delete-item-btn" onclick="deleteFinanceCategoryItem('${catId}', '${item.id}')" title="Delete">
                                            <i class="bi bi-x-lg"></i>
                                        </button>
                                    </div>
                                </li>
                            `).join('')}
                        </ul>
                    ` : `
                        <div class="category-empty-state">
                            <i class="bi bi-inbox" style="font-size:1.5rem;display:block;margin-bottom:4px;"></i>
                            No items for ${getMonthDisplay(currentMonth)}
                        </div>
                    `}
                </div>
            </div>
        `;
    }).join('');
}

// ========================================
// Bank Accounts Rendering
// ========================================

function renderBanks() {
    const container = document.getElementById('banksTableBody');
    const banks = financeData.banks;

    if (!banks || Object.keys(banks).length === 0) {
        container.innerHTML = `
            <tr>
                <td colspan="5" style="text-align:center;padding:30px;">
                    <i class="bi bi-bank" style="font-size:2rem;display:block;margin-bottom:8px;opacity:0.4;"></i>
                    <span style="color:var(--text-muted);">No bank accounts added yet</span>
                </td>
            </tr>`;
        return;
    }

    // Require explicit balance entry — no auto carry-forward
    const visibleBanks = Object.entries(banks).filter(([bankId, bank]) => {
        const hasBalanceForMonth = bank.balances && bank.balances[currentMonth] !== undefined;
        return hasBalanceForMonth;
    });

    const dedupedVisibleBanks = collapseMonthDuplicates(
        visibleBanks,
        (bank) => `${normalizeIdentityPart(bank.name)}|${normalizeIdentityPart(bank.accountType || 'savings')}`,
        (bank) => getMonthAmount(bank, currentMonth, 'balance')
    );

    if (dedupedVisibleBanks.length === 0) {
        container.innerHTML = `
            <tr>
                <td colspan="5" style="text-align:center;padding:30px;">
                    <i class="bi bi-bank" style="font-size:2rem;display:block;margin-bottom:8px;opacity:0.4;"></i>
                    <span style="color:var(--text-muted);">No bank accounts for ${getMonthDisplay(currentMonth)}</span>
                </td>
            </tr>`;
        return;
    }

    container.innerHTML = dedupedVisibleBanks.map(([bankId, bank]) => {
        // New format: show month-specific balance, or 0 if not entered yet
        // Old format (no balances obj): use global balance
        const balance = getMonthAmount(bank, currentMonth, 'balance');

        return `
        <tr>
            <td>
                <div style="display:flex;align-items:center;gap:8px;">
                    <span style="width:8px;height:8px;border-radius:50%;background:${bank.color || '#3ddc84'};display:inline-block;"></span>
                    <strong>${escapeHtml(bank.name)}</strong>
                </div>
            </td>
            <td>${escapeHtml(bank.bankName || '-')}</td>
            <td><span class="badge bg-secondary" style="text-transform:capitalize;">${bank.accountType || 'savings'}</span></td>
            <td class="amount-cell amount-positive">${formatCurrency(balance)}</td>
            <td>
                <div class="table-actions">
                    <button onclick="editFinanceBank('${bankId}')" title="Edit"><i class="bi bi-pencil"></i></button>
                    <button class="delete-row-btn" onclick="deleteFinanceBank('${bankId}')" title="Delete"><i class="bi bi-trash"></i></button>
                </div>
            </td>
        </tr>
        `;
    }).join('');
}

// ========================================
// Credit Cards Rendering
// ========================================

function renderCreditCards() {
    const container = document.getElementById('creditCardsTableBody');
    if (!container) return;
    const cards = financeData.creditCards;

    if (!cards || Object.keys(cards).length === 0) {
        container.innerHTML = `
            <tr>
                <td colspan="8" style="text-align:center;padding:30px;">
                    <i class="bi bi-credit-card-2-back" style="font-size:2rem;display:block;margin-bottom:8px;opacity:0.4;"></i>
                    <span style="color:var(--text-muted);">No credit cards added yet</span>
                </td>
            </tr>`;
        return;
    }

    // Filter for credit cards only — require explicit balance entry, no auto carry-forward
    const visibleCards = Object.entries(cards).filter(([cardId, card]) => {
        if ((card.type || 'credit-card') !== 'credit-card') {
            return false;
        }
        const isDeleted = card.deletedMonths && card.deletedMonths[currentMonth];
        const hasBalanceForMonth = card.balances && card.balances[currentMonth] !== undefined;
        return hasBalanceForMonth && !isDeleted;
    });

    const dedupedVisibleCards = collapseMonthDuplicates(
        visibleCards,
        (card) => `${normalizeIdentityPart(card.name)}|credit-card`,
        (card) => getMonthAmount(card, currentMonth, 'outstandingBalance')
    );

    if (dedupedVisibleCards.length === 0) {
        container.innerHTML = `
            <tr>
                <td colspan="8" style="text-align:center;padding:30px;">
                    <i class="bi bi-credit-card-2-back" style="font-size:2rem;display:block;margin-bottom:8px;opacity:0.4;"></i>
                    <span style="color:var(--text-muted);">No credit cards for ${getMonthDisplay(currentMonth)}</span>
                </td>
            </tr>`;
        return;
    }

    const today = new Date();

    container.innerHTML = dedupedVisibleCards.map(([cardId, card]) => {
        const outstanding = getMonthAmount(card, currentMonth, 'outstandingBalance');

        const limit = getCreditCardLimit(card, currentMonth);

        const typeMeta = escapeHtml(card.issuer || '-');
        const limitOrRate = limit > 0 ? formatCurrency(limit) : '-';
        const rawCashback = card.cashbacks && card.cashbacks[currentMonth] !== undefined && card.cashbacks[currentMonth] !== null
            ? Number(card.cashbacks[currentMonth])
            : null;
        const cashback = rawCashback !== null && Number.isFinite(rawCashback) && rawCashback > 0
            ? rawCashback
            : 0;
        const cashbackDisplay = cashback > 0 ? formatCurrency(cashback) : '-';
        const isPaidForCurrentMonth = isCardPaidForMonth(card, currentMonth);
        const statusLabel = isPaidForCurrentMonth ? 'Paid' : 'Unpaid';

        return `
        <tr>
            <td>
                <div style="display:flex;align-items:center;gap:8px;">
                    <span style="width:8px;height:8px;border-radius:50%;background:${card.color || '#ff6b6b'};display:inline-block;"></span>
                    <strong>${escapeHtml(card.name)}</strong>
                </div>
            </td>
            <td>
                <div style="display:flex;flex-direction:column;gap:4px;">
                    <span>${typeMeta}</span>
                </div>
            </td>
            <td class="amount-cell amount-negative">${formatCurrency(outstanding)}</td>
            <td class="amount-cell">${limitOrRate}</td>
            <td class="amount-cell${cashback > 0 ? ' amount-positive' : ''}">${cashbackDisplay}</td>
            <td>${card.dueDate || '-'}</td>
            <td>${renderLiabilityStatusDropdown(card, cardId, currentMonth, 'credit-card')}</td>
            <td>
                <div class="table-actions">
                    <button onclick="editFinanceCreditCard('${cardId}')" title="Edit"><i class="bi bi-pencil"></i></button>
                    <button class="delete-row-btn" onclick="deleteFinanceCreditCard('${cardId}')" title="Delete"><i class="bi bi-trash"></i></button>
                </div>
            </td>
        </tr>
        `;
    }).join('');

    // Dynamically refresh card cheat sheet matrix if it is currently displayed
    const cheatSheetContainer = document.getElementById('creditCardCheatSheetContainer');
    if (cheatSheetContainer && cheatSheetContainer.style.display !== 'none') {
        renderCardCheatSheet();
    }
}

function renderLoans() {
    const container = document.getElementById('loansTableBody');
    if (!container) return;
    const cards = financeData.loans;

    if (!cards || Object.keys(cards).length === 0) {
        container.innerHTML = `
            <tr>
                <td colspan="7" style="text-align:center;padding:30px;">
                    <i class="bi bi-cash" style="font-size:2rem;display:block;margin-bottom:8px;opacity:0.4;"></i>
                    <span style="color:var(--text-muted);">No loans added yet</span>
                </td>
            </tr>`;
        return;
    }

    // Filter for loans only — loan must have an explicit balance entry for this month (no auto carry-forward)
    const visibleCards = Object.entries(cards).filter(([cardId, card]) => {
        if ((card.type || 'credit-card') !== 'loan') {
            return false;
        }
        const isDeleted = card.deletedMonths && card.deletedMonths[currentMonth];
        const hasBalanceForMonth = card.balances && card.balances[currentMonth] !== undefined;
        return hasBalanceForMonth && !isDeleted;
    });


    const dedupedVisibleCards = collapseMonthDuplicates(
        visibleCards,
        (card) => `${normalizeIdentityPart(card.name)}|loan`,
        (card) => getMonthAmount(card, currentMonth, 'outstandingBalance')
    );

    if (dedupedVisibleCards.length === 0) {
        container.innerHTML = `
            <tr>
                <td colspan="7" style="text-align:center;padding:30px;">
                    <i class="bi bi-cash" style="font-size:2rem;display:block;margin-bottom:8px;opacity:0.4;"></i>
                    <span style="color:var(--text-muted);">No loans for ${getMonthDisplay(currentMonth)}</span>
                </td>
            </tr>`;
        return;
    }

    container.innerHTML = dedupedVisibleCards.map(([cardId, card]) => {
        const totalLoanAmount = parseFloat(card.totalLoanAmount) || 0;
        const annualRate = parseFloat(card.interestRate) || 0;
        const tenure = parseInt(card.tenure) || 0;
        const processingFee = parseFloat(card.processingFee) || 0;
        const startMonth = card.loanStartMonth;
        
        let displayOutstanding = totalLoanAmount;
        let emiDisplay = 0;
        
        const isPaidForCurrentMonth = isCardPaidForMonth(card, currentMonth);
        const statusLabel = isPaidForCurrentMonth ? 'Paid' : 'Unpaid';
        
        if (startMonth && tenure > 0) {
            const monthIndex = getMonthsDifference(startMonth, currentMonth) + 1;
            if (monthIndex >= 1 && monthIndex <= tenure) {
                const schedule = calculateAmortizationSchedule(totalLoanAmount, annualRate, tenure, processingFee, card.loanType, card.interestMethod);
                const record = schedule[monthIndex - 1];
                if (record) {
                    displayOutstanding = isPaidForCurrentMonth ? record.endBalance : record.startBalance;
                    emiDisplay = record.emi + record.gstOnInterest;
                    if (monthIndex === 1 && processingFee > 0) {
                        emiDisplay = record.totalOutflow;
                    }
                }
            } else if (monthIndex > tenure) {
                displayOutstanding = 0;
                emiDisplay = 0;
            }
        }

        const lender = escapeHtml(card.issuer || '-');
        const isPFMonth = startMonth && (getMonthsDifference(startMonth, currentMonth) + 1) === 1 && processingFee > 0;
        const loanTypeBadge = getLoanTypeBadgeLabel(card.loanType);

        return `
        <tr>
            <td>
                <div style="display:flex;align-items:center;gap:8px;">
                    <span style="width:8px;height:8px;border-radius:50%;background:${card.color || '#ffb454'};display:inline-block;"></span>
                    <strong>${escapeHtml(card.name)}</strong>
                    ${loanTypeBadge}
                </div>
            </td>
            <td>${lender}</td>
            <td class="amount-cell amount-positive">${formatCurrency(totalLoanAmount)}</td>
            <td class="amount-cell amount-negative">${formatCurrency(displayOutstanding)}</td>
            <td class="amount-cell">
                ${formatCurrency(emiDisplay)}
            </td>
            <td>${card.dueDate || '-'}</td>
            <td>${renderLiabilityStatusDropdown(card, cardId, currentMonth, 'loan')}</td>
            <td>
                <div class="table-actions">
                    <button onclick="editFinanceCreditCard('${cardId}')" title="Edit"><i class="bi bi-pencil"></i></button>
                    <button class="delete-row-btn" onclick="deleteFinanceCreditCard('${cardId}')" title="Delete"><i class="bi bi-trash"></i></button>
                </div>
            </td>
        </tr>
        `;
    }).join('');
}

function getLoanTypeBadgeLabel(loanType) {
    const labels = {
        'credit-card-emi': 'Credit Card EMI',
        'personal-loan': 'Personal Loan',
        'home-loan': 'Home Loan',
        'car-loan': 'Car Loan',
        'education-loan': 'Education Loan',
        'gold-loan': 'Gold Loan',
        'flat-rate-loan': 'Flat-Rate Loan'
    };
    const label = labels[loanType];
    if (!label) return '';
    return `<span style="font-weight:500;font-size:0.7rem;padding:2px 6px;border-radius:4px;background:rgba(255,180,84,0.15);color:var(--accent-warning,#ffb454);">${label}</span>`;
}

function renderExpenses() {
    const container = document.getElementById('expensesTableBody');
    if (!container) return;
    const cards = financeData.expenses;

    if (!cards || Object.keys(cards).length === 0) {
        container.innerHTML = `
            <tr>
                <td colspan="6" style="text-align:center;padding:30px;">
                    <i class="bi bi-wallet2" style="font-size:2rem;display:block;margin-bottom:8px;opacity:0.4;"></i>
                    <span style="color:var(--text-muted);">No expenses added yet</span>
                </td>
            </tr>`;
        return;
    }

    // Filter for general expenses only — require explicit balance entry, no auto carry-forward
    const visibleCards = Object.entries(cards).filter(([cardId, card]) => {
        if (cardId === 'forecast_projected_expense') {
            return false;
        }
        if ((card.type || 'credit-card') !== 'general-expense') {
            return false;
        }
        const isDeleted = card.deletedMonths && card.deletedMonths[currentMonth];
        const hasBalanceForMonth = card.balances && card.balances[currentMonth] !== undefined;
        return hasBalanceForMonth && !isDeleted;
    });

    // Keep distinct expense records visible even when they share a name; only dedupe identical statement imports
    const dedupedVisibleCards = collapseMonthDuplicates(
        visibleCards,
        (card) => {
            const fingerprint = normalizeIdentityPart(card.importFingerprint);
            return fingerprint ? `import:${fingerprint}` : '';
        },
        (card) => getMonthAmount(card, currentMonth, 'outstandingBalance')
    );

    if (dedupedVisibleCards.length === 0) {
        container.innerHTML = `
            <tr>
                <td colspan="6" style="text-align:center;padding:30px;">
                    <i class="bi bi-wallet2" style="font-size:2rem;display:block;margin-bottom:8px;opacity:0.4;"></i>
                    <span style="color:var(--text-muted);">No expenses for ${getMonthDisplay(currentMonth)}</span>
                </td>
            </tr>`;
        return;
    }

    container.innerHTML = dedupedVisibleCards.map(([cardId, card]) => {
        const amount = getMonthAmount(card, currentMonth, 'outstandingBalance');

        const category = escapeHtml(card.issuer || '-');
        const date = card.expenseDate || '-';
        const isPaidForCurrentMonth = isCardPaidForMonth(card, currentMonth);
        const statusLabel = isPaidForCurrentMonth ? 'Paid' : 'Unpaid';

        return `
        <tr>
            <td>
                <div style="display:flex;align-items:center;gap:8px;">
                    <span style="width:8px;height:8px;border-radius:50%;background:${card.color || '#3ddc84'};display:inline-block;"></span>
                    <strong>${escapeHtml(card.name)}</strong>
                </div>
            </td>
            <td>${category}</td>
            <td class="amount-cell amount-negative">${formatCurrency(amount)}</td>
            <td>${date}</td>
            <td>${renderLiabilityStatusDropdown(card, cardId, currentMonth, 'general-expense')}</td>
            <td>
                <div class="table-actions">
                    <button onclick="editFinanceCreditCard('${cardId}')" title="Edit"><i class="bi bi-pencil"></i></button>
                    <button class="delete-row-btn" onclick="deleteFinanceCreditCard('${cardId}')" title="Delete"><i class="bi bi-trash"></i></button>
                </div>
            </td>
        </tr>
        `;
    }).join('');
}

function getInsuranceTypeLabel(type) {
    const normalized = String(type || '').trim().toLowerCase();
    if (normalized === 'health') return 'Health';
    if (normalized === 'corporate') return 'Corporate';
    if (normalized === 'bike') return 'Bike';
    if (normalized === 'car') return 'Car';
    return 'Term';
}

function getInsuranceStatusBadgeClass(status) {
    const normalizedStatus = typeof status === 'string' ? status.trim().toLowerCase() : 'active';

    if (normalizedStatus === 'active') return 'bg-success';
    if (normalizedStatus === 'pending' || normalizedStatus === 'grace' || normalizedStatus === 'grace-period') {
        return 'bg-warning text-dark';
    }
    if (normalizedStatus === 'expired' || normalizedStatus === 'inactive' || normalizedStatus === 'lapsed' || normalizedStatus === 'cancelled' || normalizedStatus === 'canceled') {
        return 'bg-danger';
    }

    return 'bg-secondary';
}

function renderInsurance() {
    const container = document.getElementById('insuranceTableBody');
    if (!container) return;

    const cards = financeData.insurance;

    if (!cards || Object.keys(cards).length === 0) {
        container.innerHTML = `
            <tr>
                <td colspan="8" style="text-align:center;padding:30px;">
                    <i class="bi bi-shield-check" style="font-size:2rem;display:block;margin-bottom:8px;opacity:0.4;"></i>
                    <span style="color:var(--text-muted);">No insurance policies added yet</span>
                </td>
            </tr>`;
        return;
    }

    const visiblePolicies = Object.entries(cards).filter(([cardId, card]) => {
        if ((card.type || 'credit-card') !== 'insurance') {
            return false;
        }
        if (card.deletedMonths && card.deletedMonths[currentMonth] === true) {
            return false;
        }
        // Require explicit data for the month — no auto carry-forward
        const hasBalanceForMonth = card.balances && card.balances[currentMonth] !== undefined;
        const hasInsuranceMonthData = card.insuranceByMonth && card.insuranceByMonth[currentMonth] !== undefined;
        const createdMonth = card.createdMonth || (card.createdAt ? getMonthFromTimestamp(card.createdAt) : null);
        const wasCreatedThisMonth = createdMonth === currentMonth;
        return hasBalanceForMonth || hasInsuranceMonthData || wasCreatedThisMonth;
    });





    const dedupedVisiblePolicies = collapseMonthDuplicates(
        visiblePolicies,
        (card) => {
            const policyKey = normalizeIdentityPart(
                getInsuranceMonthValue(card, currentMonth, 'policyNumber', card.policyNumber)
            );
            if (policyKey) return `policy:${policyKey}`;
            const insuranceName = getInsuranceMonthValue(card, currentMonth, 'name', card.name);
            const insuranceCategory = getInsuranceMonthValue(card, currentMonth, 'insuranceCategory', card.insuranceCategory || 'term');
            return `${normalizeIdentityPart(insuranceName)}|${normalizeIdentityPart(insuranceCategory)}`;
        },
        (card) => getMonthAmount(card, currentMonth, 'outstandingBalance')
    );

    if (dedupedVisiblePolicies.length === 0) {
        container.innerHTML = `
            <tr>
                <td colspan="8" style="text-align:center;padding:30px;">
                    <i class="bi bi-shield-check" style="font-size:2rem;display:block;margin-bottom:8px;opacity:0.4;"></i>
                    <span style="color:var(--text-muted);">No insurance entries for ${getMonthDisplay(currentMonth)}</span>
                </td>
            </tr>`;
        return;
    }

    container.innerHTML = dedupedVisiblePolicies.map(([cardId, card]) => {
        const amount = getMonthAmount(card, currentMonth, 'outstandingBalance');
        const insuranceName = getInsuranceMonthValue(card, currentMonth, 'name', card.name || 'Insurance');
        const insuranceCategory = getInsuranceMonthValue(card, currentMonth, 'insuranceCategory', card.insuranceCategory || 'term');
        const insuranceType = getInsuranceTypeLabel(insuranceCategory || 'term');
        const providerValue = getInsuranceMonthValue(card, currentMonth, 'issuer', card.issuer || '-');
        const provider = escapeHtml(providerValue || '-');
        const validUpto = getInsuranceMonthValue(card, currentMonth, 'insuranceValidUpto', card.insuranceValidUpto || card.dueDate || '-');
        const policyNumber = escapeHtml(getInsuranceMonthValue(card, currentMonth, 'policyNumber', card.policyNumber || '') || '');
        const coverageRawValue = getInsuranceMonthValue(card, currentMonth, 'coverageAmount', card.coverageAmount);
        const coverageAmount = Number.parseFloat(coverageRawValue);
        const coverageDisplay = Number.isFinite(coverageAmount)
            ? formatCurrency(coverageAmount)
            : '-';
        const coverageClass = Number.isFinite(coverageAmount)
            ? 'insurance-coverage-amount amount-positive'
            : 'insurance-coverage-amount';
        const statusValue = getInsuranceMonthValue(card, currentMonth, 'insuranceStatus', card.insuranceStatus || 'active');
        const statusLabel = typeof statusValue === 'string' && statusValue.trim() ? statusValue : 'active';
        const statusBadgeClass = getInsuranceStatusBadgeClass(statusLabel);
        const indicatorColor = getInsuranceMonthValue(card, currentMonth, 'color', card.color || '#ffb454');

        return `
        <tr>
            <td>
                <div style="display:flex;align-items:center;gap:8px;">
                    <span style="width:8px;height:8px;border-radius:50%;background:${indicatorColor};display:inline-block;"></span>
                    <div style="display:flex;flex-direction:column;gap:4px;">
                        <strong>${escapeHtml(insuranceName)}</strong>
                        ${policyNumber ? `<span style="font-size:0.8rem;color:var(--text-muted);">Policy ${policyNumber}</span>` : ''}
                    </div>
                </div>
            </td>
            <td><span class="badge bg-secondary text-uppercase">${insuranceType}</span></td>
            <td>${provider}</td>
            <td class="amount-cell amount-insurance">${formatCurrency(amount)}</td>
            <td>
                <div style="display:flex;flex-direction:column;gap:4px;">
                    <span class="${coverageClass}">${coverageDisplay}</span>
                </div>
            </td>
            <td>
                <div style="display:flex;flex-direction:column;gap:4px;">
                    <span>${validUpto}</span>
                </div>
            </td>
            <td><span class="badge ${statusBadgeClass} text-uppercase">${escapeHtml(statusLabel)}</span></td>
            <td>
                <div class="table-actions">
                    <button onclick="editFinanceCreditCard('${cardId}')" title="Edit"><i class="bi bi-pencil"></i></button>
                    <button class="delete-row-btn" onclick="deleteFinanceCreditCard('${cardId}')" title="Delete"><i class="bi bi-trash"></i></button>
                </div>
            </td>
        </tr>
        `;
    }).join('');
}

// ========================================
// Charts
// ========================================

function getMaxSelectableAnalyticsMonth() {
    if (forecastConfig && forecastConfig.isActive && isValidMonthKey(forecastConfig.targetMonth)) {
        return forecastConfig.targetMonth;
    }
    return getCurrentMonthKey();
}

function getEffectiveAnalyticsRange() {
    const mode = ANALYTICS_VALID_MODES.has(analyticsRangeState.mode) ? analyticsRangeState.mode : '6m';
    const maxMonth = getMaxSelectableAnalyticsMonth();
    const fallbackAnchor = (isValidMonthKey(currentMonth) && currentMonth <= maxMonth) ? currentMonth : maxMonth;

    if (mode === 'custom') {
        let toMonth = isValidMonthKey(analyticsRangeState.toMonth)
            ? analyticsRangeState.toMonth
            : fallbackAnchor;
        if (maxMonth && toMonth > maxMonth) {
            toMonth = maxMonth;
        }
        let fromMonth = isValidMonthKey(analyticsRangeState.fromMonth)
            ? analyticsRangeState.fromMonth
            : shiftMonthKey(toMonth, -5);
        if (maxMonth && fromMonth > maxMonth) {
            fromMonth = maxMonth;
        }
        if (fromMonth && toMonth && fromMonth > toMonth) {
            [fromMonth, toMonth] = [toMonth, fromMonth];
        }
        return { mode: 'custom', fromMonth, toMonth, limit: null };
    }
    if (mode === '1y') {
        return { mode: '1y', fromMonth: '', toMonth: currentMonth, limit: 12 };
    }
    if (mode === 'all') {
        return { mode: 'all', fromMonth: '', toMonth: currentMonth, limit: null };
    }
    return { mode: '6m', fromMonth: '', toMonth: currentMonth, limit: 6 };
}

function loadAnalyticsRangeState() {
    try {
        const raw = localStorage.getItem(ANALYTICS_RANGE_STORAGE_KEY);
        if (!raw) return;
        const parsed = JSON.parse(raw);
        if (!parsed || typeof parsed !== 'object') return;
        const mode = ANALYTICS_VALID_MODES.has(parsed.mode) ? parsed.mode : '6m';
        analyticsRangeState = {
            mode,
            fromMonth: isValidMonthKey(parsed.fromMonth) ? parsed.fromMonth : '',
            toMonth: isValidMonthKey(parsed.toMonth) ? parsed.toMonth : ''
        };
    } catch (_) {}
}

function saveAnalyticsRangeState() {
    try {
        localStorage.setItem(ANALYTICS_RANGE_STORAGE_KEY, JSON.stringify(analyticsRangeState));
    } catch (_) {}
}

let activeMonthPickerTarget = null;
let monthPickerDisplayYear = new Date().getFullYear();

function closeAnalyticsMonthPicker() {
    activeMonthPickerTarget = null;
    const popover = document.getElementById('analyticsMonthPickerPopover');
    const fromBtn = document.getElementById('analyticsCustomFromBtn');
    const toBtn = document.getElementById('analyticsCustomToBtn');
    if (popover) popover.style.display = 'none';
    if (fromBtn) {
        fromBtn.classList.remove('active');
        fromBtn.setAttribute('aria-expanded', 'false');
    }
    if (toBtn) {
        toBtn.classList.remove('active');
        toBtn.setAttribute('aria-expanded', 'false');
    }
}

function ensureAnalyticsMonthPickerGridButtons(gridEl) {
    if (!gridEl || gridEl.childElementCount === SHORT_MONTH_NAMES.length) return;
    gridEl.textContent = '';
    SHORT_MONTH_NAMES.forEach((name, idx) => {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'month-picker-cell';
        btn.dataset.monthIndex = String(idx + 1).padStart(2, '0');
        btn.textContent = name;
        gridEl.appendChild(btn);
    });
}

function renderAnalyticsMonthPickerGrid() {
    const gridEl = document.getElementById('monthPickerGrid');
    const yearLabelEl = document.getElementById('monthPickerYearLabel');
    const nextYearBtn = document.getElementById('monthPickerNextYear');
    const hintEl = document.getElementById('monthPickerHint');
    const currentBtn = document.getElementById('monthPickerCurrentBtn');
    if (!gridEl || !yearLabelEl) return;

    ensureAnalyticsMonthPickerGridButtons(gridEl);

    const maxMonth = getMaxSelectableAnalyticsMonth();
    const maxYear = parseInt(maxMonth.slice(0, 4), 10) || new Date().getFullYear();
    if (monthPickerDisplayYear > maxYear) {
        monthPickerDisplayYear = maxYear;
    }

    const range = getEffectiveAnalyticsRange();
    const selectedMonth = activeMonthPickerTarget === 'from' ? range.fromMonth : range.toMonth;
    const maxDisplay = formatMonthShortLabel(maxMonth, { includeYear: true, quoteYear: false });

    yearLabelEl.textContent = String(monthPickerDisplayYear);
    if (nextYearBtn) {
        nextYearBtn.disabled = monthPickerDisplayYear >= maxYear;
    }
    if (hintEl) {
        hintEl.textContent = activeMonthPickerTarget === 'from'
            ? `Start (max ${maxDisplay})`
            : `End (max ${maxDisplay})`;
    }
    if (currentBtn) {
        currentBtn.textContent = (forecastConfig && forecastConfig.isActive) ? 'Max Forecast' : 'Current Month';
    }

    Array.from(gridEl.children).forEach((btn) => {
        const monthKey = `${monthPickerDisplayYear}-${btn.dataset.monthIndex}`;
        const isFuture = Boolean(maxMonth && monthKey > maxMonth);
        const isSelected = monthKey === selectedMonth;
        const isInRange = !isSelected && Boolean(range.fromMonth && range.toMonth && monthKey >= range.fromMonth && monthKey <= range.toMonth);

        btn.dataset.monthKey = monthKey;
        btn.disabled = isFuture;
        btn.title = isFuture
            ? 'Future months cannot be selected'
            : formatMonthShortLabel(monthKey, { includeYear: true, quoteYear: false });
        btn.classList.toggle('selected', isSelected);
        btn.classList.toggle('in-range', isInRange);
    });
}

function openAnalyticsMonthPicker(target) {
    const popover = document.getElementById('analyticsMonthPickerPopover');
    const fromBtn = document.getElementById('analyticsCustomFromBtn');
    const toBtn = document.getElementById('analyticsCustomToBtn');
    if (!popover) return;

    if (activeMonthPickerTarget === target && popover.style.display === 'block') {
        closeAnalyticsMonthPicker();
        return;
    }

    activeMonthPickerTarget = target;
    const range = getEffectiveAnalyticsRange();
    const focusMonth = target === 'from' ? range.fromMonth : range.toMonth;
    const maxMonth = getMaxSelectableAnalyticsMonth();
    const maxYear = parseInt(maxMonth.slice(0, 4), 10) || new Date().getFullYear();
    const focusYear = isValidMonthKey(focusMonth) ? parseInt(focusMonth.slice(0, 4), 10) : maxYear;
    monthPickerDisplayYear = Math.min(focusYear, maxYear);

    if (fromBtn) {
        const isFrom = target === 'from';
        fromBtn.classList.toggle('active', isFrom);
        fromBtn.setAttribute('aria-expanded', isFrom ? 'true' : 'false');
    }
    if (toBtn) {
        const isTo = target === 'to';
        toBtn.classList.toggle('active', isTo);
        toBtn.setAttribute('aria-expanded', isTo ? 'true' : 'false');
    }

    renderAnalyticsMonthPickerGrid();
    popover.style.display = 'block';
}

function applyCustomAnalyticsMonth(edge, monthValue) {
    if (!isValidMonthKey(monthValue)) return;
    const maxMonth = getMaxSelectableAnalyticsMonth();
    let clampedMonth = monthValue;
    if (maxMonth && clampedMonth > maxMonth) {
        clampedMonth = maxMonth;
        showToast('Future months cannot be selected for analytics.', 'warning');
    }

    const currentRange = getEffectiveAnalyticsRange();
    let fromVal = currentRange.fromMonth;
    let toVal = currentRange.toMonth;

    if (edge === 'from') {
        fromVal = clampedMonth;
        if (!isValidMonthKey(toVal) || fromVal > toVal) {
            toVal = fromVal;
        }
    } else {
        toVal = clampedMonth;
        if (!isValidMonthKey(fromVal) || toVal < fromVal) {
            fromVal = toVal;
        }
    }

    analyticsRangeState.fromMonth = fromVal;
    analyticsRangeState.toMonth = toVal;
    syncAnalyticsRangeControlsUI();
    saveAnalyticsRangeState();
    if (analyticsRangeState.mode === 'custom') {
        refreshAnalyticsForRangeChange();
    }
}

function syncAnalyticsRangeControlsUI() {
    const selectEl = document.getElementById('analyticsRangeSelect');
    const customWrap = document.getElementById('analyticsCustomRangeInputs');
    const fromLabelEl = document.getElementById('analyticsCustomFromLabel');
    const toLabelEl = document.getElementById('analyticsCustomToLabel');

    if (selectEl) {
        selectEl.value = ANALYTICS_VALID_MODES.has(analyticsRangeState.mode) ? analyticsRangeState.mode : '6m';
    }
    const isCustom = analyticsRangeState.mode === 'custom';
    if (customWrap) {
        customWrap.style.display = isCustom ? 'flex' : 'none';
    }
    if (!isCustom) {
        closeAnalyticsMonthPicker();
        return;
    }

    const range = getEffectiveAnalyticsRange();
    analyticsRangeState.fromMonth = range.fromMonth;
    analyticsRangeState.toMonth = range.toMonth;
    if (fromLabelEl) fromLabelEl.textContent = formatMonthShortLabel(range.fromMonth, { includeYear: true, quoteYear: false });
    if (toLabelEl) toLabelEl.textContent = formatMonthShortLabel(range.toMonth, { includeYear: true, quoteYear: false });
    if (activeMonthPickerTarget) {
        renderAnalyticsMonthPickerGrid();
    }
}

function refreshAnalyticsForRangeChange() {
    if (chartRenderRAF) cancelAnimationFrame(chartRenderRAF);
    if (isSectionEnabled('analytics') && hasVisibleWidgetsForSection('analytics')) {
        chartRenderRAF = requestAnimationFrame(() => {
            renderCharts();
        });
    }
    if (isSectionEnabled('financialHealth')) {
        try {
            renderHealthScoreTrendChart();
        } catch (err) {
            log('error', 'Error rendering financial health score chart: ' + err.message);
        }
    }
}

function initAnalyticsRangeControls() {
    loadAnalyticsRangeState();
    syncAnalyticsRangeControlsUI();

    const selectEl = document.getElementById('analyticsRangeSelect');
    const fromBtn = document.getElementById('analyticsCustomFromBtn');
    const toBtn = document.getElementById('analyticsCustomToBtn');
    const prevYearBtn = document.getElementById('monthPickerPrevYear');
    const nextYearBtn = document.getElementById('monthPickerNextYear');
    const currentBtn = document.getElementById('monthPickerCurrentBtn');
    const gridEl = document.getElementById('monthPickerGrid');
    const customWrap = document.getElementById('analyticsCustomRangeInputs');

    if (selectEl) {
        selectEl.addEventListener('change', () => {
            const nextMode = ANALYTICS_VALID_MODES.has(selectEl.value) ? selectEl.value : '6m';
            analyticsRangeState.mode = nextMode;
            if (nextMode === 'custom') {
                const maxMonth = getMaxSelectableAnalyticsMonth();
                const anchor = (isValidMonthKey(currentMonth) && currentMonth <= maxMonth) ? currentMonth : maxMonth;
                if (!isValidMonthKey(analyticsRangeState.toMonth) || analyticsRangeState.toMonth > maxMonth) {
                    analyticsRangeState.toMonth = anchor;
                }
                if (!isValidMonthKey(analyticsRangeState.fromMonth) || analyticsRangeState.fromMonth > maxMonth) {
                    analyticsRangeState.fromMonth = shiftMonthKey(analyticsRangeState.toMonth, -5);
                }
            }
            syncAnalyticsRangeControlsUI();
            saveAnalyticsRangeState();
            refreshAnalyticsForRangeChange();
        });
    }

    if (fromBtn) {
        fromBtn.addEventListener('click', (e) => {
            e.stopPropagation();
            openAnalyticsMonthPicker('from');
        });
    }
    if (toBtn) {
        toBtn.addEventListener('click', (e) => {
            e.stopPropagation();
            openAnalyticsMonthPicker('to');
        });
    }
    if (prevYearBtn) {
        prevYearBtn.addEventListener('click', (e) => {
            e.stopPropagation();
            monthPickerDisplayYear -= 1;
            renderAnalyticsMonthPickerGrid();
        });
    }
    if (nextYearBtn) {
        nextYearBtn.addEventListener('click', (e) => {
            e.stopPropagation();
            const maxYear = parseInt(getMaxSelectableAnalyticsMonth().slice(0, 4), 10) || new Date().getFullYear();
            if (monthPickerDisplayYear < maxYear) {
                monthPickerDisplayYear += 1;
                renderAnalyticsMonthPickerGrid();
            }
        });
    }
    if (gridEl) {
        gridEl.addEventListener('click', (e) => {
            const cell = e.target.closest('.month-picker-cell');
            if (!cell || cell.disabled) return;
            const monthKey = cell.dataset.monthKey;
            if (!isValidMonthKey(monthKey)) return;
            e.stopPropagation();
            applyCustomAnalyticsMonth(activeMonthPickerTarget || 'to', monthKey);
            closeAnalyticsMonthPicker();
        });
    }
    if (currentBtn) {
        currentBtn.addEventListener('click', (e) => {
            e.stopPropagation();
            const maxMonth = getMaxSelectableAnalyticsMonth();
            applyCustomAnalyticsMonth(activeMonthPickerTarget || 'to', maxMonth);
            closeAnalyticsMonthPicker();
        });
    }

    document.addEventListener('click', (e) => {
        if (!activeMonthPickerTarget) return;
        if (customWrap && !customWrap.contains(e.target)) {
            closeAnalyticsMonthPicker();
        }
    });

    document.addEventListener('keydown', (e) => {
        if (e.key === 'Escape' && activeMonthPickerTarget) {
            closeAnalyticsMonthPicker();
        }
    });
}

function renderCharts() {
    const range = getEffectiveAnalyticsRange();
    const currentSummary = computeFinancialSummary(financeData, currentMonth);
    const snapshots = buildChartSnapshots(range, currentSummary);

    renderSmartInsights(currentSummary, snapshots);

    if (isWidgetEnabled('analyticsNetWorthTrend')) {
        renderNetWorthChart(currentSummary, snapshots, range);
    } else if (charts.netWorth) {
        charts.netWorth.destroy();
        delete charts.netWorth;
    }

    if (isWidgetEnabled('analyticsIncomeExpense')) {
        renderIncomeExpenseChart(currentSummary, snapshots, range);
    } else if (charts.incomeExpense) {
        charts.incomeExpense.destroy();
        delete charts.incomeExpense;
    }

    if (isWidgetEnabled('analyticsCategoryTrend')) {
        renderCategoryTrendChart(currentSummary, snapshots, range);
    } else if (charts.categoryTrend) {
        charts.categoryTrend.destroy();
        delete charts.categoryTrend;
    }

    if (isWidgetEnabled('analyticsCibil')) {
        renderCibilTrendChart(currentSummary, snapshots, range);
    } else if (charts.cibilTrend) {
        charts.cibilTrend.destroy();
        delete charts.cibilTrend;
    }

    if (isWidgetEnabled('analyticsCashbackTrend')) {
        try {
            renderMonthlyCashbackChart('monthlyCashbackChart', financeData);
        } catch (err) {
            log('error', 'Error rendering monthly cashback chart: ' + (err?.message || err));
        }
    } else if (typeof window.destroyMonthlyCashbackChart === 'function') {
        window.destroyMonthlyCashbackChart('monthlyCashbackChart');
    }
}

function buildChartSnapshots(rangeOrMonth = getEffectiveAnalyticsRange(), precomputedCurrentSummary = null) {
    const range = (rangeOrMonth && typeof rangeOrMonth === 'object')
        ? rangeOrMonth
        : { mode: '6m', fromMonth: '', toMonth: rangeOrMonth || currentMonth, limit: 6 };
    const snapshots = {};
    const months = new Set(Object.keys(financeData.snapshots || {}));

    Object.keys(financeData.income || {}).forEach(month => months.add(month));
    Object.keys(financeData.taxes || {}).forEach(month => months.add(month));
    Object.keys(financeData.epfo || {}).forEach(month => months.add(month));
    Object.values(financeData.banks || {}).forEach(bank => {
        Object.keys(bank.balances || {}).forEach(month => months.add(month));
    });
    Object.values(financeData.creditCards || {}).forEach(card => {
        Object.keys(card.balances || {}).forEach(month => months.add(month));
    });
    Object.values(financeData.categories || {}).forEach(category => {
        Object.values(category.items || {}).forEach(item => {
            if (item.month) months.add(item.month);
        });
    });

    const candidateMonths = Array.from(months)
        .filter((month) => {
            if (!isValidMonthKey(month)) return false;
            if (range.mode === 'custom') {
                return (!range.fromMonth || month >= range.fromMonth)
                    && (!range.toMonth || month <= range.toMonth);
            }
            return !range.toMonth || month <= range.toMonth;
        })
        .sort();

    // Walk backwards when a window limit is set so older out-of-range months are skipped
    const selectedEntries = [];
    for (let i = candidateMonths.length - 1; i >= 0; i -= 1) {
        const month = candidateMonths[i];
        const summary = (month === currentMonth && precomputedCurrentSummary)
            ? precomputedCurrentSummary
            : computeFinancialSummary(financeData, month);

        if (!summary.isEmptyMonth) {
            selectedEntries.push([month, {
                totalExpenses: summary.expenditure,
                totalAssets: summary.totalAssets,
                totalLiabilities: summary.totalLiabilities,
                netWorth: summary.netWorth,
                epfoValue: summary.epfoValue || 0,
                invested: summary.investedThisMonth,
                income: summary.monthIncome.totalIncome || 0,
                bankSpends: summary.bankSpends,
                prevCCBills: summary.prevMonthCCOutstanding,
                savingsRate: summary.savingsRate,
                categoryBreakdown: summary.categoryBreakdown
            }]);
            if (range.limit && selectedEntries.length >= range.limit) {
                break;
            }
        }
    }

    for (let i = selectedEntries.length - 1; i >= 0; i -= 1) {
        const [month, snapshotData] = selectedEntries[i];
        snapshots[month] = snapshotData;
    }

    return snapshots;
}

function syncChartFilterChips(containerId, selectedSeriesSet) {
    const chips = document.querySelectorAll(`#${containerId} .chart-filter-chip`);
    const isAll = !(selectedSeriesSet instanceof Set) || selectedSeriesSet.size === 0;
    chips.forEach((chip) => {
        const key = chip.dataset.series;
        const isActive = key === 'all' ? isAll : (!isAll && selectedSeriesSet.has(key));
        chip.classList.toggle('active', isActive);
        chip.setAttribute('aria-pressed', isActive ? 'true' : 'false');
    });
}

function renderDynamicChartFilterChips(containerId, items, selectedSeriesSet, onSelect) {
    const container = document.getElementById(containerId);
    if (!container) return;

    container.textContent = '';
    if (!Array.isArray(items) || items.length === 0) return;

    const isAll = !(selectedSeriesSet instanceof Set) || selectedSeriesSet.size === 0;
    const createChip = (seriesKey, label, color) => {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'chart-filter-chip';
        btn.dataset.series = seriesKey;
        const isActive = seriesKey === 'all' ? isAll : (!isAll && selectedSeriesSet.has(seriesKey));
        btn.classList.toggle('active', isActive);
        btn.setAttribute('aria-pressed', isActive ? 'true' : 'false');

        if (color) {
            const dot = document.createElement('span');
            dot.className = 'chip-dot';
            dot.style.background = color;
            btn.appendChild(dot);
        }
        btn.appendChild(document.createTextNode(label));
        btn.addEventListener('click', () => onSelect(seriesKey));
        return btn;
    };

    container.appendChild(createChip('all', 'All', null));
    items.forEach(({ seriesKey, label, color }) => {
        container.appendChild(createChip(seriesKey, label, color));
    });
}

function applyChartSeriesFilter(datasets, selectedSeriesSet, { isolateLine = false } = {}) {
    if (!Array.isArray(datasets)) return;
    const isAll = !(selectedSeriesSet instanceof Set) || selectedSeriesSet.size === 0;
    const isSingleIsolated = !isAll && selectedSeriesSet.size === 1;
    datasets.forEach((ds) => {
        if (!ds.seriesKey) return;
        const isSelected = isAll || selectedSeriesSet.has(ds.seriesKey);
        ds.hidden = !isSelected;
        if (!isolateLine) return;
        if (isSingleIsolated && isSelected) {
            ds.fill = true;
            ds.borderWidth = 3;
            ds.pointRadius = 5;
            ds.borderDash = [];
        } else {
            ds.fill = ds.defaultFill;
            ds.borderWidth = ds.defaultBorderWidth;
            ds.pointRadius = ds.defaultPointRadius;
            ds.borderDash = ds.defaultBorderDash;
        }
    });
}

function toggleChartSeriesFilter(filterKey, containerId, seriesKey, chartInstance, widgetKey, options = {}) {
    if (!(chartSeriesFilters[filterKey] instanceof Set)) {
        chartSeriesFilters[filterKey] = new Set();
    }
    const selectedSet = chartSeriesFilters[filterKey];

    if (!seriesKey || seriesKey === 'all') {
        selectedSet.clear();
    } else if (selectedSet.has(seriesKey)) {
        selectedSet.delete(seriesKey);
    } else {
        selectedSet.add(seriesKey);
        const availableKeys = (chartInstance?.data?.datasets || [])
            .map((ds) => ds.seriesKey)
            .filter(Boolean);
        if (availableKeys.length > 0 && availableKeys.every((k) => selectedSet.has(k))) {
            selectedSet.clear();
        }
    }

    syncChartFilterChips(containerId, selectedSet);

    if (chartInstance?.data?.datasets) {
        applyChartSeriesFilter(chartInstance.data.datasets, selectedSet, options);
        chartInstance.update();
    } else if (widgetKey && isWidgetEnabled(widgetKey)) {
        renderCharts();
    }
}

window.filterNetWorthTrendSeries = function(seriesKey) {
    toggleChartSeriesFilter('netWorth', 'netWorthTrendFilterChips', seriesKey, charts.netWorth, 'analyticsNetWorthTrend', { isolateLine: true });
};

window.filterIncomeExpenseSeries = function(seriesKey) {
    toggleChartSeriesFilter('incomeExpense', 'incomeExpenseFilterChips', seriesKey, charts.incomeExpense, 'analyticsIncomeExpense');
};

window.filterCategoryTrendSeries = function(seriesKey) {
    toggleChartSeriesFilter('categoryTrend', 'categoryTrendFilterChips', seriesKey, charts.categoryTrend, 'analyticsCategoryTrend', { isolateLine: true });
};

function getChartWindowMonths(snapshots, rangeOrLimit = getEffectiveAnalyticsRange(), extraMonths = []) {
    const range = (rangeOrLimit && typeof rangeOrLimit === 'object')
        ? rangeOrLimit
        : { mode: '6m', fromMonth: '', toMonth: currentMonth, limit: Number(rangeOrLimit) || 6 };

    const months = new Set(Object.keys(snapshots || {}).filter(isValidMonthKey));
    if (Array.isArray(extraMonths)) {
        extraMonths.forEach((m) => {
            if (isValidMonthKey(m)) months.add(m);
        });
    }

    if (range.mode === 'custom') {
        if (isValidMonthKey(currentMonth)
            && (!range.fromMonth || currentMonth >= range.fromMonth)
            && (!range.toMonth || currentMonth <= range.toMonth)) {
            months.add(currentMonth);
        }
        const filtered = Array.from(months)
            .filter((m) => (!range.fromMonth || m >= range.fromMonth) && (!range.toMonth || m <= range.toMonth))
            .sort();
        if (filtered.length > 0) return filtered;
        return getContinuousMonthsBetween(range.fromMonth, range.toMonth, 24);
    }

    if (isValidMonthKey(currentMonth)) months.add(currentMonth);
    const sorted = Array.from(months)
        .filter((m) => !range.toMonth || m <= range.toMonth)
        .sort();
    return range.limit ? sorted.slice(-range.limit) : sorted;
}

function formatChartMonthLabel(monthKey, windowMonths) {
    const spansMultiYear = Array.isArray(windowMonths)
        && windowMonths.length > 1
        && String(windowMonths[0]).slice(0, 4) !== String(windowMonths[windowMonths.length - 1]).slice(0, 4);
    const includeYear = (Array.isArray(windowMonths) && windowMonths.length > 6) || spansMultiYear;
    return formatMonthShortLabel(monthKey, { includeYear, quoteYear: true });
}

function renderNetWorthChart(currentSummary, snapshots, range = getEffectiveAnalyticsRange()) {
    const ctx = document.getElementById('netWorthChart');
    if (!ctx) return;

    if (charts.netWorth) charts.netWorth.destroy();

    const windowMonths = getChartWindowMonths(snapshots, range);

    const labels = windowMonths.map(m => formatChartMonthLabel(m, windowMonths));
    const netWorthData = windowMonths.map(m => m === currentMonth ? currentSummary.netWorth : snapshots[m]?.netWorth || 0);
    const assetsData = windowMonths.map(m => m === currentMonth ? currentSummary.totalAssets : snapshots[m]?.totalAssets || 0);
    const epfoData = windowMonths.map(m => m === currentMonth
        ? (currentSummary.epfoValue || 0)
        : (snapshots[m]?.epfoValue ?? (parseFloat(financeData.epfo?.[m]?.value) || 0)));
    const liabilitiesData = windowMonths.map(m => m === currentMonth ? currentSummary.totalLiabilities : snapshots[m]?.totalLiabilities || 0);
    const expenditureData = windowMonths.map(m => m === currentMonth ? currentSummary.expenditure : snapshots[m]?.totalExpenses || 0);

    const textColor = getComputedStyle(document.body).getPropertyValue('--text-primary').trim() || '#e9ecef';
    const gridColor = getComputedStyle(document.body).getPropertyValue('--border-color').trim() || '#1f2229';

    const datasets = labels.length > 0 ? [
        {
            seriesKey: 'netWorth',
            label: 'Net Worth',
            data: netWorthData,
            borderColor: '#7289ff',
            backgroundColor: 'rgba(114, 137, 255, 0.12)',
            fill: true,
            defaultFill: true,
            tension: 0.4,
            borderWidth: 3,
            defaultBorderWidth: 3,
            borderDash: [],
            defaultBorderDash: [],
            pointRadius: 5,
            defaultPointRadius: 5,
            pointHoverRadius: 7,
            pointHitRadius: 20,
            pointBackgroundColor: '#7289ff'
        },
        {
            seriesKey: 'assets',
            label: 'Assets',
            data: assetsData,
            borderColor: '#3ddc84',
            backgroundColor: 'rgba(61, 220, 132, 0.12)',
            fill: false,
            defaultFill: false,
            borderWidth: 2,
            defaultBorderWidth: 2,
            borderDash: [5, 5],
            defaultBorderDash: [5, 5],
            tension: 0.4,
            pointRadius: 3,
            defaultPointRadius: 3,
            pointHoverRadius: 6,
            pointHitRadius: 20,
            pointBackgroundColor: '#3ddc84'
        },
        {
            seriesKey: 'epfo',
            label: 'EPFO',
            data: epfoData,
            borderColor: '#14b8a6',
            backgroundColor: 'rgba(20, 184, 166, 0.14)',
            fill: false,
            defaultFill: false,
            borderWidth: 2.5,
            defaultBorderWidth: 2.5,
            borderDash: [],
            defaultBorderDash: [],
            tension: 0.4,
            pointRadius: 4,
            defaultPointRadius: 4,
            pointHoverRadius: 7,
            pointHitRadius: 20,
            pointBackgroundColor: '#14b8a6'
        },
        {
            seriesKey: 'liabilities',
            label: 'Liabilities',
            data: liabilitiesData,
            borderColor: '#ff6b6b',
            backgroundColor: 'rgba(255, 107, 107, 0.12)',
            fill: false,
            defaultFill: false,
            borderWidth: 2,
            defaultBorderWidth: 2,
            borderDash: [5, 5],
            defaultBorderDash: [5, 5],
            tension: 0.4,
            pointRadius: 3,
            defaultPointRadius: 3,
            pointHoverRadius: 6,
            pointHitRadius: 20,
            pointBackgroundColor: '#ff6b6b'
        },
        {
            seriesKey: 'expenditure',
            label: 'Expenditure',
            data: expenditureData,
            borderColor: '#ff9f43',
            backgroundColor: 'rgba(255, 159, 67, 0.12)',
            fill: false,
            defaultFill: false,
            borderWidth: 2,
            defaultBorderWidth: 2,
            borderDash: [8, 4],
            defaultBorderDash: [8, 4],
            tension: 0.4,
            pointRadius: 3,
            defaultPointRadius: 3,
            pointHoverRadius: 6,
            pointHitRadius: 20,
            pointBackgroundColor: '#ff9f43'
        }
    ] : [{ label: 'No Data', data: [0], borderColor: '#444', borderWidth: 1 }];

    applyChartSeriesFilter(datasets, chartSeriesFilters.netWorth, { isolateLine: true });
    syncChartFilterChips('netWorthTrendFilterChips', chartSeriesFilters.netWorth);

    charts.netWorth = new Chart(ctx, {
        type: 'line',
        data: {
            labels: labels.length > 0 ? labels : ['No Data'],
            datasets
        },
        options: {
            responsive: true,
            maintainAspectRatio: false,
            interaction: {
                mode: 'index',
                intersect: false
            },
            plugins: {
                legend: {
                    display: false
                },
                tooltip: {
                    callbacks: { label: (ctx) => `${ctx.dataset.label}: ${formatCurrency(ctx.raw)}` }
                }
            },
            scales: {
                x: { ticks: { color: textColor }, grid: { display: false } },
                y: {
                    beginAtZero: false,
                    ticks: { color: textColor, callback: (val) => formatCurrency(val) },
                    grid: { color: gridColor }
                }
            }
        }
    });
}

function renderIncomeExpenseChart(currentSummary, snapshots, range = getEffectiveAnalyticsRange()) {
    const ctx = document.getElementById('incomeExpenseChart');
    if (!ctx) return;

    if (charts.incomeExpense) charts.incomeExpense.destroy();

    const windowMonths = getChartWindowMonths(snapshots, range);

    const labels = windowMonths.map(m => formatChartMonthLabel(m, windowMonths));
    const incomeArr = windowMonths.map(m => m === currentMonth ? currentSummary.monthIncome.totalIncome : snapshots[m]?.income || 0);
    const expenseArr = windowMonths.map(m => m === currentMonth ? currentSummary.expenditure : snapshots[m]?.totalExpenses || 0);
    const investedArr = windowMonths.map(m => m === currentMonth ? currentSummary.investedThisMonth : snapshots[m]?.invested || 0);

    const textColor = getComputedStyle(document.body).getPropertyValue('--text-primary').trim() || '#e9ecef';
    const gridColor = getComputedStyle(document.body).getPropertyValue('--border-color').trim() || '#1f2229';

    const datasets = labels.length > 0 ? [
        {
            seriesKey: 'income',
            label: 'Income',
            data: incomeArr,
            backgroundColor: 'rgba(61, 220, 132, 0.7)',
            borderRadius: 6,
            barPercentage: 0.7
        },
        {
            seriesKey: 'expenditure',
            label: 'Expenditure',
            data: expenseArr,
            backgroundColor: 'rgba(255, 107, 107, 0.7)',
            borderRadius: 6,
            barPercentage: 0.7
        },
        {
            seriesKey: 'invested',
            label: 'Invested',
            data: investedArr,
            backgroundColor: 'rgba(114, 137, 255, 0.7)',
            borderRadius: 6,
            barPercentage: 0.7
        }
    ] : [{ label: 'No Data', data: [0], backgroundColor: '#333' }];

    applyChartSeriesFilter(datasets, chartSeriesFilters.incomeExpense);
    syncChartFilterChips('incomeExpenseFilterChips', chartSeriesFilters.incomeExpense);

    charts.incomeExpense = new Chart(ctx, {
        type: 'bar',
        data: {
            labels: labels.length > 0 ? labels : ['No Data'],
            datasets
        },
        options: {
            responsive: true,
            maintainAspectRatio: false,
            interaction: {
                mode: 'index',
                intersect: false
            },
            plugins: {
                legend: {
                    display: false
                },
                tooltip: {
                    callbacks: {
                        label: function(ctx) {
                            const chart = ctx.chart;
                            const dataIndex = ctx.dataIndex;
                            const datasets = chart.data.datasets;
                            const incomeDataset = datasets.find(ds => ds.label === 'Income');
                            const incomeBase = incomeDataset && Array.isArray(incomeDataset.data)
                                ? (Number(incomeDataset.data[dataIndex]) || 0)
                                : 0;
                            const value = Number(ctx.raw) || 0;
                            let percent = '0.0';
                            if (ctx.dataset.label === 'Income') {
                                percent = incomeBase > 0 ? '100.0' : '0.0';
                            } else {
                                percent = incomeBase > 0 ? ((value / incomeBase) * 100).toFixed(1) : '0.0';
                            }
                            return `${ctx.dataset.label}: ${formatCurrency(value)} (${percent}%)`;
                        }
                    }
                }
            },
            scales: {
                x: { ticks: { color: textColor }, grid: { display: false } },
                y: {
                    ticks: { color: textColor, callback: (val) => formatCurrency(val) },
                    grid: { color: gridColor }
                }
            }
        }
    });
}

function renderCategoryTrendChart(currentSummary, snapshots, range = getEffectiveAnalyticsRange()) {
    const ctx = document.getElementById('categoryTrendChart');
    if (!ctx) return;

    if (charts.categoryTrend) charts.categoryTrend.destroy();

    const windowMonths = getChartWindowMonths(snapshots, range);
    const labels = windowMonths.map(m => formatChartMonthLabel(m, windowMonths));

    const categories = financeData.categories;
    const categoryMap = new Map();

    Object.values(categories).forEach(cat => {
        const key = getCategoryDisplayKey(cat);
        if (!categoryMap.has(key)) {
            categoryMap.set(key, {
                label: cat.name || 'Unnamed',
                color: cat.color || '#7289ff',
                totals: new Map()
            });
        }
        const category = categoryMap.get(key);
        Object.values(cat.items || {}).forEach(item => {
            if (!item.month) return;
            const existing = category.totals.get(item.month) || 0;
            category.totals.set(item.month, existing + (parseFloat(item.amount) || 0));
        });
    });

    const datasets = [];
    const chipItems = [];
    categoryMap.forEach((category, key) => {
        const data = windowMonths.map(month => category.totals.get(month) || 0);
        const firstPositiveIndex = data.findIndex(value => value > 0);
        if (firstPositiveIndex > 0) {
            for (let i = 0; i < firstPositiveIndex; i += 1) {
                data[i] = null;
            }
        }
        if (data.some(value => value > 0)) {
            chipItems.push({ seriesKey: key, label: category.label, color: category.color });
            datasets.push({
                seriesKey: key,
                label: category.label,
                data,
                borderColor: category.color,
                backgroundColor: category.color + '26',
                fill: false,
                defaultFill: false,
                tension: 0.4,
                spanGaps: true,
                borderWidth: 2,
                defaultBorderWidth: 2,
                borderDash: [],
                defaultBorderDash: [],
                pointRadius: 4,
                defaultPointRadius: 4,
                pointHoverRadius: 6,
                pointHitRadius: 20,
                pointBackgroundColor: category.color
            });
        }
    });

    const activeKeys = new Set(datasets.map(ds => ds.seriesKey));
    for (const selectedKey of Array.from(chartSeriesFilters.categoryTrend)) {
        if (!activeKeys.has(selectedKey)) {
            chartSeriesFilters.categoryTrend.delete(selectedKey);
        }
    }
    applyChartSeriesFilter(datasets, chartSeriesFilters.categoryTrend, { isolateLine: true });
    renderDynamicChartFilterChips(
        'categoryTrendFilterChips',
        chipItems,
        chartSeriesFilters.categoryTrend,
        (seriesKey) => window.filterCategoryTrendSeries(seriesKey)
    );

    const textColor = getComputedStyle(document.body).getPropertyValue('--text-primary').trim() || '#e9ecef';
    const gridColor = getComputedStyle(document.body).getPropertyValue('--border-color').trim() || '#1f2229';

    charts.categoryTrend = new Chart(ctx, {
        type: 'line',
        data: { labels, datasets },
        options: {
            responsive: true,
            maintainAspectRatio: false,
            interaction: {
                mode: 'index',
                intersect: false
            },
            plugins: {
                legend: {
                    display: false
                },
                tooltip: {
                    callbacks: { label: (ctx) => `${ctx.dataset.label}: ${formatCurrency(ctx.raw)}` }
                }
            },
            scales: {
                x: { ticks: { color: textColor }, grid: { display: false } },
                y: {
                    beginAtZero: false,
                    ticks: { color: textColor, callback: (val) => formatCurrency(val) },
                    grid: { color: gridColor }
                }
            }
        }
    });
}

function renderCibilTrendChart(currentSummary, snapshots, range = getEffectiveAnalyticsRange()) {
    const ctx = document.getElementById('cibilTrendChart');
    if (!ctx) return;

    if (charts.cibilTrend) charts.cibilTrend.destroy();

    const windowMonths = getChartWindowMonths(snapshots, range, Object.keys(financeData.cibil || {}));
    const labels = windowMonths.map(m => formatChartMonthLabel(m, windowMonths));

    // Pull CIBIL scores from financeData.cibil
    const cibilData = financeData.cibil || {};
    const data = windowMonths.map(month => {
        const entry = cibilData[month];
        return entry ? entry.value : null;
    });

    const hasData = data.some(val => val !== null);
    if (!hasData) {
        ctx.style.opacity = '0.5';
    } else {
        ctx.style.opacity = '1';
    }

    const textColor = getComputedStyle(document.body).getPropertyValue('--text-primary').trim() || '#e9ecef';
    const gridColor = getComputedStyle(document.body).getPropertyValue('--border-color').trim() || '#1f2229';

    charts.cibilTrend = new Chart(ctx, {
        type: 'line',
        data: {
            labels,
            datasets: [{
                label: 'CIBIL Score',
                data,
                borderColor: '#28a745',
                backgroundColor: 'rgba(40, 167, 69, 0.1)',
                fill: true,
                tension: 0.3,
                spanGaps: true,
                borderWidth: 3,
                pointRadius: 6,
                pointHoverRadius: 8,
                pointHitRadius: 20,
                pointBackgroundColor: '#28a745',
                pointBorderColor: '#ffffff',
                pointBorderWidth: 2
            }]
        },
        options: {
            responsive: true,
            maintainAspectRatio: false,
            interaction: {
                mode: 'index',
                intersect: false
            },
            plugins: {
                legend: {
                    display: false
                },
                tooltip: {
                    callbacks: {
                        label: (ctx) => `Score: ${ctx.raw}`
                    }
                }
            },
            scales: {
                x: { ticks: { color: textColor }, grid: { display: false } },
                y: {
                    min: 300,
                    max: 900,
                    ticks: { color: textColor },
                    grid: { color: gridColor }
                }
            }
        }
    });
}

// ========================================
// Render All (debounced to prevent rapid re-renders)
// ========================================

function renderAll() {
    // Guard against re-entrant renders
    if (isRendering) return;
    isRendering = true;

    const isForecastActive = forecastConfig && forecastConfig.isActive;

    try {
        applySectionPreferences();
        syncAnalyticsRangeControlsUI();
        renderIncome();
        const shouldRenderSummary = isSectionEnabled('financialSummary') && hasVisibleWidgetsForSection('financialSummary');
        const shouldRenderNetWorth = isSectionEnabled('netWorth') && hasVisibleWidgetsForSection('netWorth');
        if (shouldRenderSummary || shouldRenderNetWorth) {
            renderFinancialSummary();
        } else {
            const badge = document.getElementById('savingsRateValue');
            if (badge) badge.style.display = 'none';
        }
        if (isSectionEnabled('investmentCategories')) renderCategories();
        if (isSectionEnabled('bankAccounts')) renderBanks();
        if (isSectionEnabled('creditCards')) renderCreditCards();
        if (isSectionEnabled('loans')) renderLoans();
        if (isSectionEnabled('expenses')) renderExpenses();
        if (isSectionEnabled('insurance')) renderInsurance();

        // Defer chart rendering to next animation frame to avoid blocking UI.
        if (chartRenderRAF) cancelAnimationFrame(chartRenderRAF);
        if (isSectionEnabled('analytics') && hasVisibleWidgetsForSection('analytics')) {
            chartRenderRAF = requestAnimationFrame(() => {
                renderCharts();
                // Mark initial load as complete after first full render cycle
                if (isInitialLoad) {
                    isInitialLoad = false;
                }
            });
        } else {
            destroyCharts();
            if (isInitialLoad) {
                isInitialLoad = false;
            }
        }
        try {
            updateFinancialHealthScoreUI();
        } catch (err) {
            log('error', 'Error rendering financial health score: ' + err.message);
        }


        applyAmountMasking();


        if (isForecastActive) {
            applyForecastUIStates();
        } else {
            clearForecastUIStates();
        }
    } finally {
        isRendering = false;
    }
}

function debouncedRenderAll() {
    if (renderDebounceTimer) clearTimeout(renderDebounceTimer);
    renderDebounceTimer = setTimeout(() => {
        // Skip render if data version has not changed.
        if (financeDataVersion === lastRenderedDataVersion) return;
        lastRenderedDataVersion = financeDataVersion;
        renderAll();
    }, 250);
}

// ========================================
// Modal Helpers
// ========================================

function openModal(modalId) {
    document.getElementById(modalId).classList.add('active');
}

function closeModal(modalId) {
    document.getElementById(modalId).classList.remove('active');
}

window.showToast = showToast;
window.downloadFile = downloadFile;
window.buildCsvSection = buildCsvSection;
window.ensureJsPDF = ensureJsPDF;
window.ensureSheetJS = ensureSheetJS;
window.formatCurrencyWithSign = formatCurrencyWithSign;

export { 
    showToast, 
    downloadFile, 
    buildCsvSection, 
    ensureJsPDF, 
    ensureSheetJS, 
    formatCurrencyWithSign 
};

// Register Forecast Bridge Callbacks
registerForecastBridge({
    getCurrentMonth: () => currentMonth,
    setCurrentMonth: (m) => { currentMonth = m; },
    getFinanceData: () => financeData,
    setFinanceData: (d) => { financeData = d; },
    getMonthDisplay,
    getNextMonth,
    getPreviousMonth,
    updateMonthDisplay,
    renderAll,
    openModal,
    closeModal,
    showToast,
    downloadFile,
    buildCsvSection,
    ensureJsPDF,
    ensureSheetJS
});



window.openExportModal = function() {
    const modal = document.getElementById('exportModal');

    if (!modal) {
        // Export modal not found - silent return
        return;
    }

    const today = new Date();
    const currentMonthValue = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, '0')}`;

    document.getElementById('exportFromMonth').value = currentMonthValue;
    document.getElementById('exportToMonth').value = currentMonthValue;
    document.getElementById('exportFormatSelect').value = 'xlsx';
    modal.classList.add('active');
};

window.closeExportModal = function() {
    closeModal('exportModal');
};

// ========================================
// Global Functions (called from HTML onclick)
// ========================================

// --- Category ---
window.openAddCategoryModal = function() {
    document.getElementById('addCategoryForm').reset();
    document.querySelectorAll('#addCategoryModal .icon-option').forEach(el => el.classList.remove('selected'));
    document.querySelectorAll('#addCategoryModal .color-option').forEach(el => el.classList.remove('selected'));
    document.querySelector('#addCategoryModal .icon-option[data-icon="bi-folder"]')?.classList.add('selected');
    document.querySelector('#addCategoryModal .color-option[data-color="#7289ff"]')?.classList.add('selected');
    openModal('addCategoryModal');
};

window.submitAddCategory = async function(event) {
    if (event?.preventDefault) {
        event.preventDefault();
    }

    if (isAddCategorySubmitting) return;

    const name = document.getElementById('categoryNameInput').value.trim();
    if (!name) { showToast('Please enter a category name', 'warning'); return; }

    const selectedIcon = document.querySelector('#addCategoryModal .icon-option.selected');
    const selectedColor = document.querySelector('#addCategoryModal .color-option.selected');
    isAddCategorySubmitting = true;

    try {
        const result = await addCategory({
            name,
            icon: selectedIcon?.dataset.icon || 'bi-folder',
            color: selectedColor?.dataset.color || '#7289ff',
            createdMonth: currentMonth
        });

        if (result.success) {
            showToast(`Category "${name}" added!`, 'success');
            closeFinanceModal('addCategoryModal');
        } else {
            showToast('Failed to add category. ' + (result.error || ''), 'error');
        }
    } catch (error) {
        showToast('Failed to add category. Please try again.', 'error');
    } finally {
        isAddCategorySubmitting = false;
    }
};

window.openAddCategoryItemModal = function(catId) {
    document.getElementById('categoryItemForm').reset();
    document.getElementById('categoryItemCategoryId').value = catId;
    openModal('categoryItemModal');
    setTimeout(() => document.getElementById('categoryItemNameInput').focus(), 100);
};

window.submitCategoryItemModal = async function() {
    const catId = document.getElementById('categoryItemCategoryId').value;
    const name = document.getElementById('categoryItemNameInput').value.trim();
    const amount = parseFloat(document.getElementById('categoryItemAmountInput').value);
    const month = currentMonth;

    if (!name || isNaN(amount)) {
        showToast('Enter item name and amount', 'warning');
        return;
    }

    const result = await addCategoryItem(catId, {
        name,
        amount,
        month,
        date: month === currentMonth ? new Date().toISOString().split('T')[0] : `${month}-01`
    });

    if (result.success) {
        showToast(`Item "${name}" added!`, 'success');
        closeModal('categoryItemModal');
    } else {
        showToast('Failed to add item. ' + (result.error || ''), 'error');
    }
};

window.openEditCategoryModal = function(catId) {
    const category = financeData.categories[catId];
    if (!category) return;

    document.getElementById('editCategoryId').value = catId;
    document.getElementById('editCategoryNameInput').value = category.name || '';

    document.querySelectorAll('#editCategoryModal .icon-option').forEach(el => el.classList.remove('selected'));
    document.querySelectorAll('#editCategoryModal .color-option').forEach(el => el.classList.remove('selected'));
    document.querySelector(`#editCategoryModal .icon-option[data-icon="${category.icon || 'bi-folder'}"]`)?.classList.add('selected');
    document.querySelector(`#editCategoryModal .color-option[data-color="${category.color || '#7289ff'}"]`)?.classList.add('selected');

    openModal('editCategoryModal');
    setTimeout(() => document.getElementById('editCategoryNameInput').focus(), 100);
};

window.submitEditCategory = async function() {
    const catId = document.getElementById('editCategoryId').value;
    const name = document.getElementById('editCategoryNameInput').value.trim();
    const selectedIcon = document.querySelector('#editCategoryModal .icon-option.selected');
    const selectedColor = document.querySelector('#editCategoryModal .color-option.selected');

    if (!name) {
        showToast('Please enter a category name', 'warning');
        return;
    }

    const result = await updateCategory(catId, {
        name,
        icon: selectedIcon?.dataset.icon || 'bi-folder',
        color: selectedColor?.dataset.color || '#7289ff'
    });

    if (result.success) {
        showToast('Category updated successfully!', 'success');
        closeModal('editCategoryModal');
    } else {
        showToast('Failed to update category. ' + (result.error || ''), 'error');
    }
};

window.deleteFinanceCategory = async function(catId) {
    const catName = financeData.categories[catId]?.name || 'this category';
    const monthLabel = getMonthDisplay(currentMonth);
    const linkedCategoryIds = getLinkedCategoryIds(catId);
    const confirmed = await showConfirmModal(
        'Delete Category For Month',
        `Delete "${catName}" entries for ${monthLabel} only? Other months will be kept.`
    );
    if (!confirmed) return;

    const results = await Promise.all(linkedCategoryIds.map((linkedCatId) => deleteCategoryForMonth(linkedCatId, currentMonth)));
    const firstFailure = results.find((result) => !result.success);
    if (firstFailure) {
        showToast('Failed to delete. ' + (firstFailure.error || ''), 'error');
        return;
    }

    const removedItemsCount = results.reduce((sum, result) => sum + (result.removedItemsCount || 0), 0);
    const removedAny = results.some((result) => result.removedMonth || result.deletedWholeRecord);

    if (removedAny) {
        const itemInfo = removedItemsCount > 0 ? ` (${removedItemsCount} item${removedItemsCount === 1 ? '' : 's'} removed)` : '';
        showToast(`Category removed for ${monthLabel}${itemInfo}`, 'success');
    } else {
        showToast(`No ${monthLabel} data found in this category`, 'warning');
    }
};

// --- Category Items ---
window.addFinanceCategoryItem = async function(event, catId) {
    event.preventDefault();
    const form = event.target;
    const nameInput = form.querySelector('.item-name-input');
    const amountInput = form.querySelector('.item-amount-input');
    const monthSelect = form.querySelector('.item-month-select');

    const name = nameInput.value.trim();
    const amount = parseFloat(amountInput.value);
    const selectedMonth = monthSelect ? monthSelect.value : currentMonth;

    if (!name || isNaN(amount)) { showToast('Enter item name and amount', 'warning'); return; }

    const result = await addCategoryItem(catId, {
        name,
        amount,
        month: selectedMonth,
        date: selectedMonth === currentMonth ? new Date().toISOString().split('T')[0] : `${selectedMonth}-01`
    });

    if (result.success) {
        nameInput.value = '';
        amountInput.value = '';
        showToast(`Item "${name}" added!`, 'success');
    } else {
        showToast('Failed to add item. ' + (result.error || ''), 'error');
    }
};

window.editFinanceCategoryItem = async function(catId, itemId, name, amount) {
    let decodedName = '';
    try {
        decodedName = typeof name === 'string' ? decodeURIComponent(name) : '';
    } catch (error) {
        decodedName = typeof name === 'string' ? name : '';
    }

    const itemName = decodedName || 'Unnamed Item';
    const editedItem = await showEditItemModal(itemName, amount);
    if (editedItem === null) return;

    const updatedName = typeof editedItem.name === 'string' ? editedItem.name.trim() : '';
    const parsedAmount = parseFloat(editedItem.amount);

    if (!updatedName) {
        showToast('Item name is required', 'warning');
        return;
    }
    if (isNaN(parsedAmount)) {
        showToast('Invalid amount', 'warning');
        return;
    }

    updateCategoryItem(catId, itemId, { name: updatedName, amount: parsedAmount })
        .then((result) => {
            if (result.success) {
                showToast('Item updated!', 'success');
            } else {
                showToast('Failed to update item. ' + (result.error || ''), 'error');
            }
        });
};

window.deleteFinanceCategoryItem = async function(catId, itemId) {
    const confirmed = await showConfirmModal('Delete Item', 'Are you sure you want to delete this item?');
    if (!confirmed) return;
    const result = await deleteCategoryItem(catId, itemId);
    if (result.success) showToast('Item removed', 'success');
    else showToast('Failed to delete', 'error');
};

// --- Banks ---
window.switchBankModalTab = function(tab) {
    const detailsTabBtn = document.getElementById('btnBankTabDetails');
    const debitTabBtn = document.getElementById('btnBankTabDebit');
    const detailsPane = document.getElementById('bankTabPane-details');
    const debitPane = document.getElementById('bankTabPane-debitCard');

    if (tab === 'debitCard') {
        detailsTabBtn?.classList.remove('active');
        debitTabBtn?.classList.add('active');
        if (detailsPane) detailsPane.style.display = 'none';
        if (debitPane) debitPane.style.display = 'block';
    } else {
        debitTabBtn?.classList.remove('active');
        detailsTabBtn?.classList.add('active');
        if (detailsPane) detailsPane.style.display = 'block';
        if (debitPane) debitPane.style.display = 'none';
    }
};

window.openAddBankModal = function() {
    document.getElementById('addBankForm').reset();
    document.getElementById('editBankId').value = '';
    document.getElementById('bankDebitCardName').value = '';
    document.getElementById('bankDebitCardNetwork').value = 'visa';
    document.getElementById('bankDebitCardVariant').value = 'platinum';
    document.getElementById('bankDebitCardNotes').value = '';
    window.switchBankModalTab('details');
    document.getElementById('addBankModalTitle').textContent = 'Add Bank Account';
    openModal('addBankModal');
};

window.submitAddBank = async function() {
    const editId = document.getElementById('editBankId').value;
    const debitCardName = (document.getElementById('bankDebitCardName')?.value || '').trim();
    const debitCardNetwork = document.getElementById('bankDebitCardNetwork')?.value || 'visa';
    const debitCardVariant = document.getElementById('bankDebitCardVariant')?.value || 'platinum';
    const debitCardNotes = (document.getElementById('bankDebitCardNotes')?.value || '').trim();

    const data = {
        name: document.getElementById('bankAccountName').value.trim(),
        bankName: document.getElementById('bankBankName').value.trim(),
        accountType: document.getElementById('bankAccountType').value,
        balance: parseFloat(document.getElementById('bankBalance').value) || 0
    };

    if (debitCardName) {
        data.debitCard = {
            hasDebitCard: true,
            cardName: debitCardName,
            network: debitCardNetwork,
            variant: debitCardVariant,
            notes: debitCardNotes
        };
    } else {
        data.debitCard = null;
    }

    if (!data.name) { showToast('Enter account name', 'warning'); return; }

    let result;
    if (editId) {
        result = await updateBank(editId, data, currentMonth);
    } else {
        result = await addBank(data, currentMonth);
    }

    if (result.success) {
        showToast(editId ? 'Bank updated!' : 'Bank added!', 'success');
        closeModal('addBankModal');
    } else {
        showToast('Failed. ' + (result.error || ''), 'error');
    }
};

window.editFinanceBank = function(bankId) {
    const bank = financeData.banks[bankId];
    if (!bank) return;
    // New format: show month-specific balance, or 0 if not entered
    const balance = bank.balances
        ? (bank.balances[currentMonth] || 0)
        : (bank.balance || 0);
    document.getElementById('editBankId').value = bankId;
    document.getElementById('bankAccountName').value = bank.name || '';
    document.getElementById('bankBankName').value = bank.bankName || '';
    document.getElementById('bankAccountType').value = bank.accountType || 'savings';
    document.getElementById('bankBalance').value = balance || '';

    // Populate debit card details if present
    const dc = bank.debitCard || {};
    document.getElementById('bankDebitCardName').value = dc.cardName || '';
    document.getElementById('bankDebitCardNetwork').value = dc.network || 'visa';
    document.getElementById('bankDebitCardVariant').value = dc.variant || 'platinum';
    document.getElementById('bankDebitCardNotes').value = dc.notes || '';

    window.switchBankModalTab('details');
    document.getElementById('addBankModalTitle').textContent = 'Edit Bank Account';
    openModal('addBankModal');
};

window.deleteFinanceBank = async function(bankId) {
    const monthLabel = getMonthDisplay(currentMonth);
    const confirmed = await showConfirmModal(
        'Delete Bank Value',
        `Delete this bank value for ${monthLabel}? Other months will be kept.`
    );
    if (!confirmed) return;
    const result = await deleteBankForMonth(bankId, currentMonth);
    if (!result.success) {
        showToast('Failed. ' + (result.error || ''), 'error');
        return;
    }

    if (!result.removedMonth) {
        showToast(`No bank value exists for ${monthLabel}.`, 'info');
        return;
    }

    showToast(
        result.deletedWholeRecord
            ? `Bank account deleted (no values left after removing ${monthLabel}).`
            : `Bank value deleted for ${monthLabel}.`,
        'success'
    );
};

window.updateLoanPreview = function() {
    const previewBox = document.getElementById('loanCalculationPreview');
    const type = document.getElementById('expenseTypeSelect')?.value;
    if (type !== 'loan' || !previewBox) {
        if (previewBox) previewBox.style.display = 'none';
        return;
    }

    const principal = parseFloat(document.getElementById('cardTotalLoanAmount')?.value) || 0;
    const rate = parseFloat(document.getElementById('cardInterestRate')?.value) || 0;
    const tenure = parseInt(document.getElementById('cardTenure')?.value) || 0;
    const fee = parseFloat(document.getElementById('cardProcessingFee')?.value) || 0;
    const loanType = document.getElementById('cardLoanType')?.value || '';
    const interestMethod = document.getElementById('cardLoanInterestMethod')?.value || 'reducing';

    if (!loanType || principal <= 0 || tenure <= 0) {
        previewBox.style.display = 'none';
        return;
    }

    const schedule = calculateAmortizationSchedule(principal, rate, tenure, fee, loanType, interestMethod);
    if (!schedule || schedule.length === 0) {
        previewBox.style.display = 'none';
        return;
    }

    let totalInterest = 0;
    let totalGst = 0;
    let totalOutflow = 0;

    schedule.forEach(row => {
        totalInterest += (row.interestPaid || 0);
        totalGst += (row.gstOnInterest || 0);
        totalOutflow += (row.totalOutflow || 0);
    });

    const isCcEmi = (loanType === 'credit-card-emi');
    if (fee > 0 && isCcEmi) {
        totalGst += (fee * 0.18);
    }

    const monthlyEmi = schedule[0] ? schedule[0].emi : 0;

    document.getElementById('previewLoanEmi').textContent = formatCurrency(monthlyEmi);
    document.getElementById('previewLoanInterest').textContent = formatCurrency(totalInterest);
    document.getElementById('previewLoanGst').textContent = formatCurrency(totalGst);
    document.getElementById('previewLoanOutflow').textContent = formatCurrency(totalOutflow);

    previewBox.style.display = '';
};

window.handleLoanTypeChange = function() {
    const loanType = document.getElementById('cardLoanType')?.value || '';
    const interestMethodSubfield = document.querySelector('.loan-subfield-interest-method');

    if (interestMethodSubfield) {
        interestMethodSubfield.style.display = (loanType === 'car-loan' || loanType === 'flat-rate-loan') ? '' : 'none';
    }

    updateLoanPreview();
};

window.setExpenseFormFields = function(type) {
    const creditFields = document.querySelectorAll('.credit-card-fields');
    const loanFields = document.querySelectorAll('.loan-fields');
    const generalFields = document.querySelectorAll('.general-fields');
    const insuranceFields = document.querySelectorAll('.insurance-fields');
    const nonInsuranceFields = document.querySelectorAll('.non-insurance-fields');
    const outstandingField = document.getElementById('cardOutstanding')?.closest('.form-group');

    creditFields.forEach(el => el.style.display = type === 'credit-card' ? '' : 'none');
    loanFields.forEach(el => el.style.display = type === 'loan' ? '' : 'none');
    generalFields.forEach(el => el.style.display = type === 'general-expense' ? '' : 'none');
    insuranceFields.forEach(el => el.style.display = type === 'insurance' ? '' : 'none');
    nonInsuranceFields.forEach(el => el.style.display = type === 'insurance' ? 'none' : '');
    
    if (outstandingField) {
        outstandingField.style.display = (type === 'loan' || type === 'insurance') ? 'none' : '';
    }

    if (type === 'loan') {
        handleLoanTypeChange();
    }
};

window.onExpenseTypeChange = function() {
    const type = document.getElementById('expenseTypeSelect').value;
    setExpenseFormFields(type);
};

window.openAddCreditCardModal = function() {
    document.getElementById('addCreditCardForm').reset();
    document.getElementById('editCardId').value = '';
    document.getElementById('expenseTypeSelect').value = 'credit-card';
    document.getElementById('insurancePolicyType').value = 'term';
    document.getElementById('insuranceStatusSelect').value = 'active';
    setExpenseFormFields('credit-card');
    document.getElementById('addCreditCardModalTitle').textContent = 'Add Credit Card';
    openModal('addCreditCardModal');
};

window.openAddLoanModal = function() {
    document.getElementById('addCreditCardForm').reset();
    document.getElementById('editCardId').value = '';
    document.getElementById('expenseTypeSelect').value = 'loan';
    document.getElementById('insurancePolicyType').value = 'term';
    document.getElementById('insuranceStatusSelect').value = 'active';
    document.getElementById('cardLoanType').value = '';
    document.getElementById('cardLoanInterestMethod').value = 'reducing';
    document.getElementById('cardLoanStartMonth').value = currentMonth || getCurrentMonthKey();
    setExpenseFormFields('loan');
    document.getElementById('addCreditCardModalTitle').textContent = 'Add Loan';
    openModal('addCreditCardModal');
};

window.openAddExpenseModal = function() {
    document.getElementById('addCreditCardForm').reset();
    document.getElementById('editCardId').value = '';
    document.getElementById('expenseTypeSelect').value = 'general-expense';
    document.getElementById('insurancePolicyType').value = 'term';
    document.getElementById('insuranceStatusSelect').value = 'active';
    setExpenseFormFields('general-expense');
    document.getElementById('addCreditCardModalTitle').textContent = 'Add Expense';
    openModal('addCreditCardModal');
};

window.openAddInsuranceModal = function() {
    document.getElementById('addCreditCardForm').reset();
    document.getElementById('editCardId').value = '';
    document.getElementById('expenseTypeSelect').value = 'insurance';
    document.getElementById('insurancePolicyType').value = 'term';
    document.getElementById('insuranceStatusSelect').value = 'active';
    setExpenseFormFields('insurance');
    document.getElementById('addCreditCardModalTitle').textContent = 'Add Insurance';
    openModal('addCreditCardModal');
};

window.submitAddCreditCard = async function() {
    const editId = document.getElementById('editCardId').value;
    const type = document.getElementById('expenseTypeSelect').value;
    const paymentStatus = type === 'loan'
        ? document.getElementById('loanPaymentStatus').value
        : type === 'general-expense'
            ? document.getElementById('generalPaymentStatus').value
            : type === 'insurance'
                ? 'unpaid'
                : document.getElementById('cardPaymentStatus').value;
        const insuranceCoverageAmount = type === 'insurance'
            ? (parseFloat(document.getElementById('insuranceCoverageAmount').value) || 0)
            : 0;
    const insuranceProvider = type === 'insurance' ? document.getElementById('cardIssuerInsurance').value.trim() : '';
    const insuranceType = type === 'insurance' ? document.getElementById('insurancePolicyType').value : '';
    const insuranceTypeLabel = getInsuranceTypeLabel(insuranceType);
    const generatedInsuranceName = insuranceProvider
        ? `${insuranceTypeLabel} - ${insuranceProvider}`
        : `${insuranceTypeLabel} Insurance`;

    const totalLoanAmount = type === 'loan' ? parseFloat(document.getElementById('cardTotalLoanAmount').value) || 0 : 0;
    const interestRate = type === 'loan' ? parseFloat(document.getElementById('cardInterestRate').value) || 0 : 0;
    const tenure = type === 'loan' ? parseInt(document.getElementById('cardTenure').value) || 0 : 0;
    const loanStartMonth = type === 'loan' ? document.getElementById('cardLoanStartMonth').value : '';
    const processingFee = type === 'loan' ? parseFloat(document.getElementById('cardProcessingFee').value) || 0 : 0;
    const loanType = type === 'loan' ? document.getElementById('cardLoanType').value : '';
    const interestMethod = type === 'loan' ? (document.getElementById('cardLoanInterestMethod')?.value || 'reducing') : 'reducing';

    const data = {
        type,
        name: type === 'insurance'
            ? generatedInsuranceName
            : document.getElementById('cardName').value.trim(),
        issuer: type === 'loan'
            ? document.getElementById('cardIssuerLoan').value.trim()
            : type === 'general-expense'
                ? document.getElementById('cardIssuerGeneral').value.trim()
                : type === 'insurance'
                    ? document.getElementById('cardIssuerInsurance').value.trim()
                : document.getElementById('cardIssuer').value.trim(),
        outstandingBalance: type === 'insurance'
            ? (parseFloat(document.getElementById('insurancePremiumAmount').value) || 0)
            : type === 'loan'
                ? totalLoanAmount
                : (parseFloat(document.getElementById('cardOutstanding').value) || 0),
        creditLimit: type === 'credit-card' ? parseFloat(document.getElementById('cardLimit').value) || 0 : 0,
        cashback: type === 'credit-card' ? parseFloat(document.getElementById('cardMonthlyCashback')?.value) || 0 : 0,
        totalLoanAmount,
        interestRate,
        tenure,
        loanStartMonth,
        processingFee,
        loanType,
        interestMethod,
        dueDate: type === 'loan'
            ? document.getElementById('loanDueDate').value
            : type === 'insurance'
                ? document.getElementById('insuranceValidUpto').value
            : document.getElementById('cardDueDate').value,
        isPaid: type === 'insurance' ? false : paymentStatus === 'paid',
        expenseDate: type === 'insurance'
            ? (document.getElementById('insuranceStartDate')?.value || '')
            : type === 'loan'
                ? (loanStartMonth ? `${loanStartMonth}-01` : '')
                : (document.getElementById('cardExpenseDate')?.value || ''),
        notes: document.getElementById('cardNotes')?.value.trim() || '',
        insuranceCategory: type === 'insurance' ? document.getElementById('insurancePolicyType').value : '',
        policyNumber: type === 'insurance' ? document.getElementById('insurancePolicyNumber').value.trim() : '',
        insuranceStartDate: type === 'insurance' ? (document.getElementById('insuranceStartDate').value || '') : '',
        insuranceValidUpto: type === 'insurance' ? (document.getElementById('insuranceValidUpto').value || '') : '',
        coverageAmount: insuranceCoverageAmount,
        insuranceStatus: type === 'insurance' ? document.getElementById('insuranceStatusSelect').value : ''
    };

    if (type === 'insurance') {
        if (!insuranceProvider) {
            showToast('Enter insurance provider', 'warning');
            return;
        }
    } else if (type === 'loan' && !data.loanType) {
        showToast('Select loan type', 'warning');
        return;
    } else if (!data.name) {
        showToast('Enter expense name', 'warning');
        return;
    }

    let result;
    if (editId) {
        result = await updateCreditCard(editId, data, currentMonth);
    } else {
        result = await addCreditCard(data, currentMonth);
    }

    if (result.success) {
        if (editId) {
            const card = financeData.creditCards?.[editId] || financeData.loans?.[editId] || financeData.expenses?.[editId] || financeData.insurance?.[editId];
            if (card) {
                if (data.creditLimit !== undefined) {
                    card.creditLimit = data.creditLimit;
                    if (currentMonth) {
                        if (!card.monthlyLimits) card.monthlyLimits = {};
                        card.monthlyLimits[currentMonth] = data.creditLimit;
                    }
                }
                if (data.outstandingBalance !== undefined && currentMonth) {
                    if (!card.balances) card.balances = {};
                    card.balances[currentMonth] = data.outstandingBalance;
                }
                if (data.cashback !== undefined && currentMonth) {
                    if (!card.cashbacks) card.cashbacks = {};
                    card.cashbacks[currentMonth] = data.cashback;
                }
                if (data.isPaid !== undefined && currentMonth) {
                    if (!card.paymentStatusByMonth) card.paymentStatusByMonth = {};
                    card.paymentStatusByMonth[currentMonth] = data.isPaid;
                }
                if (data.type === 'insurance') {
                    card.name = data.name;
                    card.issuer = data.issuer;
                    card.notes = data.notes;
                    if (currentMonth) {
                        if (!card.insuranceByMonth) card.insuranceByMonth = {};
                        card.insuranceByMonth[currentMonth] = {
                            ...(card.insuranceByMonth[currentMonth] || {}),
                            insuranceCategory: data.insuranceCategory,
                            policyNumber: data.policyNumber,
                            insuranceStartDate: data.insuranceStartDate,
                            insuranceValidUpto: data.insuranceValidUpto,
                            coverageAmount: data.coverageAmount,
                            insuranceStatus: data.insuranceStatus,
                            notes: data.notes,
                            issuer: data.issuer
                        };
                    } else {
                        card.insuranceCategory = data.insuranceCategory;
                        card.policyNumber = data.policyNumber;
                        card.insuranceStartDate = data.insuranceStartDate;
                        card.insuranceValidUpto = data.insuranceValidUpto;
                        card.coverageAmount = data.coverageAmount;
                        card.insuranceStatus = data.insuranceStatus;
                    }
                }
            }
            if (data.type === 'credit-card' || !data.type) {
                renderCreditCards();
            } else if (data.type === 'loan') {
                renderLoans();
            } else if (data.type === 'general-expense') {
                renderExpenses();
            } else if (data.type === 'insurance') {
                renderInsurance();
            }
            renderFinancialSummary();
        }
        showToast(editId ? 'Expense updated!' : 'Expense added!', 'success');
        closeModal('addCreditCardModal');
    } else {
        showToast('Failed. ' + (result.error || ''), 'error');
    }
};

window.editFinanceCreditCard = function(cardId) {
    const card = financeData.creditCards[cardId] || financeData.loans[cardId] || financeData.expenses[cardId] || financeData.insurance[cardId];
    if (!card) return;
    const insuranceMonthData = getInsuranceMonthData(card, currentMonth) || {};
    const outstanding = card.balances
        ? (card.balances[currentMonth] || 0)
        : (card.outstandingBalance || 0);
    const type = card.type || 'credit-card';
    document.getElementById('editCardId').value = cardId;
    document.getElementById('expenseTypeSelect').value = type;
    setExpenseFormFields(type);
    if (type !== 'insurance') {
        document.getElementById('cardName').value = card.name || '';
    }
    document.getElementById('cardOutstanding').value = outstanding || '';
    document.getElementById('insurancePremiumAmount').value = outstanding || '';
    document.getElementById('cardLimit').value = getCreditCardLimit(card, currentMonth) || '';
    const actualCb = (card.cashbacks && card.cashbacks[currentMonth] !== undefined)
        ? card.cashbacks[currentMonth]
        : '';
    const cbInput = document.getElementById('cardMonthlyCashback');
    if (cbInput) cbInput.value = actualCb;
    document.getElementById('cardTotalLoanAmount').value = card.totalLoanAmount || '';
    document.getElementById('cardInterestRate').value = card.interestRate || '';
    document.getElementById('cardTenure').value = card.tenure || '';
    document.getElementById('cardLoanStartMonth').value = card.loanStartMonth || currentMonth || getCurrentMonthKey();
    document.getElementById('cardProcessingFee').value = card.processingFee || '';
    document.getElementById('cardDueDate').value = card.dueDate || '';
    document.getElementById('cardExpenseDate').value = card.expenseDate || '';
    document.getElementById('insuranceStartDate').value = insuranceMonthData.insuranceStartDate ?? card.insuranceStartDate ?? card.expenseDate ?? '';
    document.getElementById('insuranceValidUpto').value = insuranceMonthData.insuranceValidUpto ?? card.insuranceValidUpto ?? card.dueDate ?? '';
    document.getElementById('insuranceCoverageAmount').value = insuranceMonthData.coverageAmount ?? card.coverageAmount ?? '';
    document.getElementById('cardNotes').value = insuranceMonthData.notes ?? card.notes ?? '';
    if (type === 'loan') {
        document.getElementById('loanPaymentStatus').value = isCardPaidForMonth(card, currentMonth) ? 'paid' : 'unpaid';
        document.getElementById('loanDueDate').value = card.dueDate || '';
        document.getElementById('cardIssuerLoan').value = card.issuer || '';
        document.getElementById('cardLoanType').value = card.loanType || 'credit-card-emi';
        document.getElementById('cardLoanInterestMethod').value = card.interestMethod || 'reducing';
        handleLoanTypeChange();
    } else if (type === 'general-expense') {
        document.getElementById('generalPaymentStatus').value = isCardPaidForMonth(card, currentMonth) ? 'paid' : 'unpaid';
        document.getElementById('cardIssuerGeneral').value = card.issuer || '';
    } else if (type === 'insurance') {
        document.getElementById('cardIssuerInsurance').value = insuranceMonthData.issuer ?? card.issuer ?? '';
        document.getElementById('insurancePolicyType').value = insuranceMonthData.insuranceCategory ?? card.insuranceCategory ?? 'term';
        document.getElementById('insurancePolicyNumber').value = insuranceMonthData.policyNumber ?? card.policyNumber ?? '';
        document.getElementById('insuranceStatusSelect').value = insuranceMonthData.insuranceStatus ?? card.insuranceStatus ?? 'active';
    } else {
        document.getElementById('cardPaymentStatus').value = isCardPaidForMonth(card, currentMonth) ? 'paid' : 'unpaid';
        document.getElementById('cardIssuer').value = card.issuer || '';
    }
    document.getElementById('addCreditCardModalTitle').textContent = type === 'insurance' ? 'Edit Insurance' : 'Edit Expense';
    openModal('addCreditCardModal');
};

window.deleteFinanceCreditCard = async function(cardId) {
    const card = financeData.creditCards[cardId] || financeData.loans[cardId] || financeData.expenses[cardId] || financeData.insurance[cardId];
    if (!card) return;

    const type = card.type || 'credit-card';
    const monthLabel = getMonthDisplay(currentMonth);

    if (type === 'loan') {
        const confirmed = await showConfirmModal(
            'Delete Loan Entry',
            `Are you sure you want to delete this loan entry for ${monthLabel}? Other months will be kept.`
        );
        if (!confirmed) return;
        const result = await deleteCreditCardForMonth(cardId, currentMonth);
        if (result.success) {
            showToast(
                result.deletedWholeRecord
                    ? 'Loan deleted (no entries left).'
                    : `Loan entry deleted for ${monthLabel}.`,
                'success'
            );
        } else {
            showToast('Failed to delete. ' + (result.error || ''), 'error');
        }
        return;
    }

    if (type === 'insurance') {
        const confirmed = await showConfirmModal(
            'Delete Insurance Value',
            `Delete this insurance policy value for ${monthLabel}? Other months will be kept.`
        );
        if (!confirmed) return;
        const result = await deleteCreditCardForMonth(cardId, currentMonth);
        if (!result.success) {
            showToast('Failed. ' + (result.error || ''), 'error');
            return;
        }
        if (!result.removedMonth) {
            showToast(`No insurance policy value exists for ${monthLabel}.`, 'info');
            return;
        }
        showToast(
            result.deletedWholeRecord
                ? 'Insurance policy deleted (no values left).'
                : `Insurance policy value deleted for ${monthLabel}.`,
            'success'
        );
        return;
    }

    const confirmed = await showConfirmModal(
        'Delete Expense Value',
        `Delete this expense value for ${monthLabel}? Other months will be kept.`
    );
    if (!confirmed) return;
    const result = await deleteCreditCardForMonth(cardId, currentMonth);
    if (!result.success) {
        showToast('Failed. ' + (result.error || ''), 'error');
        return;
    }

    if (!result.removedMonth) {
        showToast(`No expense value exists for ${monthLabel}.`, 'info');
        return;
    }

    showToast(
        result.deletedWholeRecord
            ? 'Expense deleted (no values left).'
            : `Expense value deleted for ${monthLabel}.`,
        'success'
    );
};

// --- Copy Previous Month ---
window.copyFromPreviousMonth = async function() {
    if (isCopyOperationInProgress) {
        showToast('Copy already in progress. Please wait.', 'info');
        return;
    }

    isCopyOperationInProgress = true;
    try {
        const confirmed = await showConfirmModal(
            'Copy Previous Month',
            `This will copy major finance data from the previous month to ${getMonthDisplay(currentMonth)}. Existing entries for this month will NOT be overwritten. Continue?`,
            {
                confirmText: 'Confirm',
                confirmVariant: 'primary',
                confirmIcon: 'bi-check-lg'
            }
        );
        if (!confirmed) return;

        showToast('Copying from previous month.', 'info');
        const result = await copyPreviousMonthData(currentMonth);
        if (result.success) {
            const copiedParts = [];
            if ((result.banksCopied || 0) > 0) copiedParts.push(`${result.banksCopied} bank value${result.banksCopied === 1 ? '' : 's'}`);
            if ((result.cardsCopied || 0) > 0) copiedParts.push(`${result.cardsCopied} expense value${result.cardsCopied === 1 ? '' : 's'}`);
            if ((result.taxesCopied || 0) > 0) copiedParts.push(`${result.taxesCopied} tax value${result.taxesCopied === 1 ? '' : 's'}`);
            if ((result.epfoCopied || 0) > 0) copiedParts.push(`${result.epfoCopied} EPFO value${result.epfoCopied === 1 ? '' : 's'}`);
            if ((result.categoryItemsCopied || 0) > 0) copiedParts.push(`${result.categoryItemsCopied} investment item${result.categoryItemsCopied === 1 ? '' : 's'}`);

            if (copiedParts.length === 0) {
                showToast('Copy complete. No new data found to copy.', 'info');
                return;
            }

            showToast(`Copy complete. ${copiedParts.join(', ')}.`, 'success');
        } else {
            showToast('Failed to copy. ' + (result.error || ''), 'error');
        }
    } finally {
        isCopyOperationInProgress = false;
    }
};

window.copyFinanceDataFromSettings = async function() {
    if (isCopyOperationInProgress) {
        showToast('Copy already in progress. Please wait.', 'info');
        return;
    }

    isCopyOperationInProgress = true;
    try {
        if (!getCurrentUser()) {
            showToast('Please sign in to copy data.', 'warning');
            return;
        }

        const sourceMonth = document.getElementById('copySourceMonth')?.value;
        const targetMonth = document.getElementById('copyTargetMonth')?.value;

        if (!sourceMonth || !targetMonth) {
            showToast('Please choose source and target month.', 'warning');
            return;
        }

        if (sourceMonth === targetMonth) {
            showToast('Source and target month cannot be the same.', 'warning');
            return;
        }

        const selectedCopyMode = document.querySelector('input[name="copyModeSelection"]:checked')?.value;
        if (!selectedCopyMode) {
            showToast('Choose Copy Only or Copy and Replace to continue.', 'warning');
            return;
        }

        const copyAndReplaceEnabled = selectedCopyMode === 'replace';
        const selectedCopyModeLabel = copyAndReplaceEnabled ? 'Copy and Replace' : 'Copy Only';

        const options = {
            includeCategories: Boolean(document.getElementById('copySectionCategories')?.checked),
            includeBanks: Boolean(document.getElementById('copySectionBanks')?.checked),
            includeCreditCards: Boolean(document.getElementById('copySectionCreditCards')?.checked),
            includeLoans: Boolean(document.getElementById('copySectionLoans')?.checked),
            includeExpenses: Boolean(document.getElementById('copySectionExpenses')?.checked),
            includeInsurance: Boolean(document.getElementById('copySectionInsurance')?.checked),
            includeIncome: Boolean(document.getElementById('copySectionIncome')?.checked),
            includeTaxes: Boolean(document.getElementById('copySectionTaxes')?.checked),
            includeEPFO: Boolean(document.getElementById('copySectionEPFO')?.checked),
            includeCibil: Boolean(document.getElementById('copySectionCibil')?.checked),
            overwriteExisting: copyAndReplaceEnabled,
            replaceCategories: copyAndReplaceEnabled && Boolean(document.getElementById('copySectionCategories')?.checked),
            replaceInsurance: copyAndReplaceEnabled && Boolean(document.getElementById('copySectionInsurance')?.checked)
        };

        const hasSelectedSection = options.includeCategories
            || options.includeBanks
            || options.includeCreditCards
            || options.includeLoans
            || options.includeExpenses
            || options.includeInsurance
            || options.includeIncome
            || options.includeTaxes
            || options.includeEPFO
            || options.includeCibil;
        if (!hasSelectedSection) {
            showToast('Select at least one section to copy.', 'warning');
            return;
        }

        const confirmed = await showConfirmModal(
            'Copy Selected Data',
            `Copy selected data from ${getMonthDisplay(sourceMonth)} to ${getMonthDisplay(targetMonth)} in ${selectedCopyModeLabel} mode?`,
            {
                confirmText: 'Confirm',
                confirmVariant: 'primary',
                confirmIcon: 'bi-check-lg'
            }
        );
        if (!confirmed) return;

        showToast('Copy in progress.', 'info');
        const result = await copyFinanceDataBetweenMonths(sourceMonth, targetMonth, options);
        if (!result.success) {
            showToast('Failed to copy selected data. ' + (result.error || ''), 'error');
            return;
        }

        const summaryParts = [];
        if ((result.categoryItemsCopied || 0) > 0) {
            summaryParts.push(`Categories: ${result.categoryItemsCopied} item${result.categoryItemsCopied === 1 ? '' : 's'}`);
        }
        if ((result.banksCopied || 0) > 0) {
            summaryParts.push(`Banks: ${result.banksCopied}`);
        }
        if ((result.expensesCopied || 0) > 0) {
            summaryParts.push(`Expenses: ${result.expensesCopied}`);
        }
        if ((result.insuranceCopied || 0) > 0) {
            summaryParts.push(`Insurance: ${result.insuranceCopied}`);
        }
        if ((result.incomeCopied || 0) > 0) {
            summaryParts.push(`Income: ${result.incomeCopied}`);
        }
        if ((result.taxesCopied || 0) > 0) {
            summaryParts.push(`Tax: ${result.taxesCopied}`);
        }
        if ((result.epfoCopied || 0) > 0) {
            summaryParts.push(`EPFO: ${result.epfoCopied}`);
        }
        if ((result.cibilCopied || 0) > 0) {
            summaryParts.push(`CIBIL: ${result.cibilCopied}`);
        }

        if (summaryParts.length === 0) {
            showToast('Copy complete. No data found to copy.', 'info');
            return;
        }

        showToast(`Copy complete. ${summaryParts.join(', ')}.`, 'success');
    } finally {
        isCopyOperationInProgress = false;
    }
};

function getMonthsBetween(fromMonth, toMonth) {
    const [fromYear, fromMon] = fromMonth.split('-').map(Number);
    const [toYear, toMon] = toMonth.split('-').map(Number);
    const months = [];
    let year = fromYear;
    let month = fromMon;
    while (year < toYear || (year === toYear && month <= toMon)) {
        months.push(`${year}-${String(month).padStart(2, '0')}`);
        month += 1;
        if (month > 12) {
            month = 1;
            year += 1;
        }
    }
    return months;
}

function sanitizeCsvCell(value) {
    return `"${String(value ?? '').replace(/"/g, '""')}"`;
}

function downloadFile(content, filename, mimeType) {
    const blob = new Blob([content], { type: mimeType });
    const link = document.createElement('a');
    link.href = URL.createObjectURL(blob);
    link.download = filename;
    document.body.appendChild(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(link.href), 1000);
}

function getExportRange(fromMonthInput, toMonthInput) {
    const fromMonth = fromMonthInput !== undefined
        ? fromMonthInput
        : document.getElementById('exportFromMonth')?.value;
    const toMonth = toMonthInput !== undefined
        ? toMonthInput
        : document.getElementById('exportToMonth')?.value;
    if (!fromMonth || !toMonth) return null;
    if (fromMonth > toMonth) return null;
    return {
        fromMonth,
        toMonth,
        months: getMonthsBetween(fromMonth, toMonth)
    };
}

const SCRIPT_LOAD_TIMEOUT_MS = 12000;
const scriptLoadCache = new Map();

async function loadScript(src, timeoutMs = SCRIPT_LOAD_TIMEOUT_MS) {
    if (scriptLoadCache.has(src)) {
        return scriptLoadCache.get(src);
    }

    const existing = document.querySelector(`script[src="${src}"]`);
    if (existing?.dataset.loaded === 'true') {
        return;
    }

    const promise = new Promise((resolve, reject) => {
        const script = existing || document.createElement('script');
        let done = false;
        let timerId = null;

        const cleanup = () => {
            script.removeEventListener('load', onLoad);
            script.removeEventListener('error', onError);
            if (timerId) {
                clearTimeout(timerId);
            }
        };

        const onLoad = () => {
            if (done) return;
            done = true;
            script.dataset.loaded = 'true';
            script.dataset.failed = 'false';
            cleanup();
            resolve();
        };

        const onError = () => {
            if (done) return;
            done = true;
            script.dataset.failed = 'true';
            cleanup();
            reject(new Error(`Failed to load script: ${src}`));
        };

        script.addEventListener('load', onLoad);
        script.addEventListener('error', onError);

        timerId = setTimeout(() => {
            if (done) return;
            done = true;
            script.dataset.failed = 'true';
            cleanup();
            reject(new Error(`Timeout loading script: ${src}`));
        }, timeoutMs);

        if (!existing) {
            script.src = src;
            script.async = true;
            document.head.appendChild(script);
        }
    }).finally(() => {
        scriptLoadCache.delete(src);
    });

    scriptLoadCache.set(src, promise);
    return promise;
}

async function loadScriptWithFallback(urls, globalCheck) {
    let lastError = null;

    for (const url of urls) {
        if (typeof globalCheck === 'function' && globalCheck()) {
            return;
        }

        try {
            await loadScript(url);
            if (typeof globalCheck !== 'function' || globalCheck()) {
                return;
            }
        } catch (error) {
            lastError = error;
        }
    }

    throw lastError || new Error('Unable to load required export libraries.');
}

async function ensureSheetJS() {
    if (!window.XLSX) {
        await loadScriptWithFallback([
            'https://cdn.sheetjs.com/xlsx-0.20.1/package/dist/xlsx.full.min.js',
            'https://cdnjs.cloudflare.com/ajax/libs/xlsx/0.18.5/xlsx.full.min.js',
            'https://unpkg.com/xlsx@0.18.5/dist/xlsx.full.min.js'
        ], () => Boolean(window.XLSX));
    }
    if (!window.XLSX) {
        throw new Error('SheetJS could not be loaded. Please check internet access or choose CSV/JSON format.');
    }
    return window.XLSX;
}

async function ensureJsPDF() {
    if (!window.jsPDF && !window.jspdf) {
        await loadScriptWithFallback([
            'https://cdnjs.cloudflare.com/ajax/libs/jspdf/2.5.1/jspdf.umd.min.js',
            'https://unpkg.com/jspdf@2.5.1/dist/jspdf.umd.min.js'
        ], () => Boolean(window.jsPDF || window.jspdf));
    }
    if (window.jspdf && !window.jsPDF) {
        window.jsPDF = window.jspdf.jsPDF;
    }
    const jsPDFCtor = window.jsPDF || window.jspdf?.jsPDF || window.jspdf;
    if (!jsPDFCtor) {
        throw new Error('jsPDF could not be loaded. Please check internet access or choose CSV/JSON format.');
    }

    if (!jsPDFCtor.autoTable && !jsPDFCtor.API?.autoTable && !window.jspdf?.autoTable) {
        await loadScriptWithFallback([
            'https://cdnjs.cloudflare.com/ajax/libs/jspdf-autotable/3.5.29/jspdf.plugin.autotable.min.js',
            'https://unpkg.com/jspdf-autotable@3.5.29/dist/jspdf.plugin.autotable.min.js'
        ], () => Boolean(jsPDFCtor.autoTable || jsPDFCtor.API?.autoTable || window.jspdf?.autoTable));
    }

    return window.jsPDF || window.jspdf?.jsPDF || window.jspdf;
}

function buildExportData(months) {
    const dateRangeLabel = months.length === 1
        ? getMonthDisplay(months[0])
        : `${getMonthDisplay(months[0])} - ${getMonthDisplay(months[months.length - 1])}`;

    // ========================================
    // OVERVIEW (Month-by-Month Detail)
    // ========================================
    const overviewRows = [
        ['Financial Overview'],
        ['Report Range', dateRangeLabel],
        []
    ];

    const monthlyOverviewSections = [];
    months.forEach(month => {
        const summary = computeFinancialSummary(financeData, month);
        const monthIncome = summary.monthIncome;
        const rows = [
            ['Total Income', monthIncome.totalIncome || 0],
            ['  Salary', monthIncome.salary || 0],
            ['  Other Income', monthIncome.otherIncome || 0],
            ['Expenditure', summary.expenditure],
            ['  Credit Card Charges', summary.currentMonthCCOutstanding],
            ['  Bank Spends', summary.bankSpends],
            ['Savings', summary.savings],
            ['Savings Rate', summary.savingsRate > 0 ? summary.savingsRate.toFixed(1) + '%' : 'N/A'],
            ['Total Assets', summary.totalAssets],
            ['  Bank Balances', summary.totalBankBalance],
            ['  Cumulative Investments', summary.cumulativeCategoryTotal],
            ['Total Liabilities', summary.totalLiabilities],
            ['Net Worth', summary.netWorth],
            ['Tax', summary.tax || 0]
        ];

        overviewRows.push([`${getMonthDisplay(month)} Summary`]);
        overviewRows.push(['Metric', 'Amount (₹)']);
        rows.forEach(row => overviewRows.push(row));
        overviewRows.push([]);
        monthlyOverviewSections.push({ title: `${getMonthDisplay(month)} Summary`, rows });
    });

    // ========================================
    // AGGREGATE SUMMARY
    // ========================================
    const aggregateSummary = [['AGGREGATE SUMMARY FOR PERIOD']];
    let totalIncome = 0, totalExpenditure = 0, totalInvested = 0, totalTax = 0;
    let maxAssets = 0, maxLiabilities = 0, finalNetWorth = 0;
    const lastSummary = computeFinancialSummary(financeData, months[months.length - 1]);
    
    months.forEach(month => {
        const summary = computeFinancialSummary(financeData, month);
        totalIncome += summary.monthIncome.totalIncome || 0;
        totalExpenditure += summary.expenditure;
        totalInvested += summary.investedThisMonth;
        totalTax += summary.tax || 0;
    });
    maxAssets = lastSummary.totalAssets;
    maxLiabilities = lastSummary.totalLiabilities;
    finalNetWorth = lastSummary.netWorth;

    aggregateSummary.push(['Metric', 'Amount (₹)']);
    aggregateSummary.push(['Total Income (All Months)', totalIncome]);
    aggregateSummary.push(['Total Expenditure (All Months)', totalExpenditure]);
    aggregateSummary.push(['Total Invested (All Months)', totalInvested]);
    aggregateSummary.push(['Total Tax (All Months)', totalTax]);
    aggregateSummary.push(['Average Monthly Income', months.length > 0 ? (totalIncome / months.length).toFixed(0) : 0]);
    aggregateSummary.push(['Average Monthly Expenditure', months.length > 0 ? (totalExpenditure / months.length).toFixed(0) : 0]);
    aggregateSummary.push(['Current Total Assets', maxAssets]);
    aggregateSummary.push(['Current Total Liabilities', maxLiabilities]);
    aggregateSummary.push(['Current Net Worth', finalNetWorth]);
    aggregateSummary.push([]);

    // ========================================
    // FINANCIAL HEALTH METRICS
    // ========================================
    const healthMetrics = [['FINANCIAL HEALTH METRICS']];
    healthMetrics.push(['Metric', 'Value']);
    
    const debtToAssetRatio = maxAssets > 0 ? ((maxLiabilities / maxAssets) * 100).toFixed(1) : 0;
    const debtToIncomeRatio = totalIncome > 0 ? ((maxLiabilities / (totalIncome / months.length)) * 100).toFixed(1) : 0;
    const investmentRatio = maxAssets > 0 ? ((lastSummary.cumulativeCategoryTotal / maxAssets) * 100).toFixed(1) : 0;
    const avgSavingsRate = months.length > 0 ? ((totalIncome - totalExpenditure - totalInvested) / totalIncome * 100).toFixed(1) : 0;
    
    healthMetrics.push(['Debt-to-Asset Ratio', debtToAssetRatio + '%']);
    healthMetrics.push(['Debt-to-Income Ratio', debtToIncomeRatio + '%']);
    healthMetrics.push(['Investment Ratio', investmentRatio + '%']);
    healthMetrics.push(['Average Savings Rate', avgSavingsRate + '%']);
    healthMetrics.push(['Total Months Tracked', months.length]);
    healthMetrics.push([]);

    // ========================================
    // EXPENSE BREAKDOWN
    // ========================================
    const expenseBreakdown = [['EXPENSE BREAKDOWN']];
    expenseBreakdown.push(['Credit Card / Loan / Expense', 'Month', 'Outstanding / Amount (₹)', 'Utilization %', 'Status']);
    const mergedExpenses = [
        ...Object.values(financeData.creditCards || {}),
        ...Object.values(financeData.loans || {}),
        ...Object.values(financeData.expenses || {})
    ];
    mergedExpenses.forEach(card => {
        months.forEach(month => {
            const outstanding = getMonthAmount(card, month, 'outstandingBalance');
            const limit = getCreditCardLimit(card, month);
            const util = limit > 0 ? ((outstanding / limit) * 100).toFixed(1) : 0;
            const isPaidForMonth = isCardPaidForMonth(card, month);
            const status = outstanding > 0 ? (isPaidForMonth ? 'PAID' : 'UNPAID') : 'NO CHARGES';
            if (outstanding > 0 || isPaidForMonth) {
                expenseBreakdown.push([card.name, getMonthDisplay(month), outstanding, util + '%', status]);
            }
        });
    });
    expenseBreakdown.push([]);

    // ========================================
    // INVESTMENT ALLOCATION
    // ========================================
    const investmentAlloc = [['INVESTMENT ALLOCATION ANALYSIS']];
    const categoryTotals = {};
    Object.entries(financeData.categories).forEach(([catId, cat]) => {
        let catTotal = 0;
        if (cat.items) {
            Object.values(cat.items).forEach(item => {
                if (months.includes(item.month)) catTotal += (item.amount || 0);
            });
        }
        if (catTotal > 0) categoryTotals[cat.name] = catTotal;
    });
    
    investmentAlloc.push(['Category', 'Amount (₹)', 'Percentage']);
    const investmentTotal = Object.values(categoryTotals).reduce((a, b) => a + b, 0);
    Object.entries(categoryTotals).forEach(([cat, amount]) => {
        const pct = investmentTotal > 0 ? ((amount / investmentTotal) * 100).toFixed(1) : 0;
        investmentAlloc.push([cat, amount, pct + '%']);
    });
    investmentAlloc.push(['TOTAL', investmentTotal, '100%']);
    investmentAlloc.push([]);



    const categoryRows = [['Category', 'Item Name', 'Amount (₹)', 'Month', 'Date', 'Notes']];
    const pdfCategoryRows = [['Category', 'Item Name', 'Amount (₹)', 'Month', 'Date', 'Notes']];
    Object.values(financeData.categories).forEach(cat => {
        const items = cat.items ? Object.values(cat.items).filter(item => months.includes(item.month)) : [];
        if (items.length > 0) {
            items.forEach(item => {
                categoryRows.push([cat.name, item.name, item.amount, item.month, item.date, item.notes || '']);
                pdfCategoryRows.push([cat.name, item.name, item.amount, item.month, item.date, item.notes || '']);
            });
        } else {
            categoryRows.push([cat.name, '', '', '', '', '']);
            pdfCategoryRows.push([cat.name, '', '', '', '', '']);
        }
    });

    const pivotHeader = ['Category', ...months.map(getMonthDisplay), 'Total'];
    const pivotRows = [pivotHeader];
    Object.values(financeData.categories).forEach(cat => {
        const row = [cat.name];
        let catTotal = 0;
        months.forEach(month => {
            let monthTotal = 0;
            if (cat.items) {
                Object.values(cat.items).forEach(item => {
                    if (item.month === month) monthTotal += (item.amount || 0);
                });
            }
            row.push(monthTotal);
            catTotal += monthTotal;
        });
        row.push(catTotal);
        pivotRows.push(row);
    });
    const totalsRow = ['TOTAL'];
    let grandTotal = 0;
    months.forEach((month, index) => {
        const monthSum = pivotRows.slice(1).reduce((sum, row) => sum + (row[index + 1] || 0), 0);
        totalsRow.push(monthSum);
        grandTotal += monthSum;
    });
    totalsRow.push(grandTotal);
    pivotRows.push(totalsRow);

    const bankHeader = ['Account Name', 'Bank', 'Type', ...months.map(month => `${getMonthDisplay(month)} Balance (₹)`)];
    const bankRows = [bankHeader];
    const pdfBankHeader = ['Account Name', 'Bank', 'Type', ...months.map(month => `${getMonthDisplay(month)} Balance (₹)`), 'Total Balance (₹)'];
    const pdfBankRows = [pdfBankHeader];
    Object.values(financeData.banks).forEach(bank => {
        const row = [bank.name, bank.bankName, bank.accountType];
        const pdfRow = [bank.name, bank.bankName, bank.accountType];
        let total = 0;
        months.forEach(month => {
            const balance = getMonthAmount(bank, month, 'balance');
            row.push(balance);
            pdfRow.push(balance);
            total += balance;
        });
        pdfRow.push(total);
        bankRows.push(row);
        pdfBankRows.push(pdfRow);
    });

    const cardHeader = ['Card Name', 'Issuer', ...months.map(month => `${getMonthDisplay(month)} Outstanding (₹)`), 'Credit Limit (₹)', 'Utilization %', 'Due Date'];
    const cardRows = [cardHeader];
    const pdfCardHeader = ['Card Name', 'Issuer', ...months.map(month => `${getMonthDisplay(month)} Outstanding (₹)`), 'Credit Limit (₹)', 'Utilization %', 'Due Date'];
    const pdfCardRows = [pdfCardHeader];
    Object.values(financeData.creditCards).forEach(card => {
        const row = [card.name, card.issuer];
        const pdfRow = [card.name, card.issuer];
        let total = 0;
        months.forEach(month => {
            const outstanding = getMonthAmount(card, month, 'outstandingBalance');
            row.push(outstanding);
            pdfRow.push(outstanding);
            total += outstanding;
        });
        const limit = getCreditCardLimit(card, currentMonth);
        const util = limit > 0 ? ((total / limit) * 100).toFixed(1) : '0.0';
        row.push(limit || 0, util + '%', card.dueDate || '');
        pdfRow.push(limit || 0, util + '%', card.dueDate || '');
        cardRows.push(row);
        pdfCardRows.push(pdfRow);
    });

    const incomeRows = [['Month', 'Salary (₹)', 'Other Income (₹)', 'Tax (₹)', 'Total Income (₹)']];
    months.forEach(month => {
        const income = financeData.income[month] || { salary: 0, otherIncome: 0, totalIncome: 0 };
        const tax = financeData.taxes?.[month]?.tax || 0;
        incomeRows.push([getMonthDisplay(month), income.salary, income.otherIncome, tax, income.totalIncome]);
    });

    const summaryRows = [['Month', 'Income (₹)', 'Invested (₹)', 'Expenses (₹)', 'Assets (₹)', 'Liabilities (₹)', 'Net Worth (₹)']];
    months.forEach(month => {
        const summary = computeFinancialSummary(financeData, month);
        summaryRows.push([
            getMonthDisplay(month),
            summary.monthIncome.totalIncome || 0,
            summary.investedThisMonth || 0,
            summary.expenditure || 0,
            summary.totalAssets || 0,
            summary.totalLiabilities || 0,
            summary.netWorth || 0
        ]);
    });

    const chartRows = [['Month', 'Income (₹)', 'Expenses (₹)', 'Invested (₹)', 'Assets (₹)', 'Liabilities (₹)', 'Net Worth (₹)']];
    months.forEach(month => {
        const summary = computeFinancialSummary(financeData, month);
        chartRows.push([
            getMonthDisplay(month),
            summary.monthIncome.totalIncome || 0,
            summary.expenditure || 0,
            summary.investedThisMonth || 0,
            summary.totalAssets || 0,
            summary.totalLiabilities || 0,
            summary.netWorth || 0
        ]);
    });

    const loanHeader = ['Loan Name', 'Bank/Issuer', 'Total Loan Amount (₹)', 'Interest Rate (%)', 'Tenure (Months)', 'Start Month', 'Processing Fee', 'Loan Type', ...months.map(month => `${getMonthDisplay(month)} Outstanding Balance (₹)`)];
    const loanRows = [loanHeader];
    Object.values(financeData.loans || {}).forEach(loan => {
        const row = [
            loan.name,
            loan.issuer || '',
            parseFloat(loan.totalLoanAmount) || 0,
            parseFloat(loan.interestRate) || 0,
            parseInt(loan.tenure) || 0,
            loan.loanStartMonth || '',
            parseFloat(loan.processingFee) || 0,
            loan.loanType || ''
        ];
        months.forEach(month => {
            row.push(getMonthAmount(loan, month, 'outstandingBalance'));
        });
        loanRows.push(row);
    });

    const insuranceHeader = ['Policy Name', 'Issuer/Company', 'Category', 'Policy Number', 'Coverage Amount (₹)', 'Valid Upto / Due Date', ...months.map(month => `${getMonthDisplay(month)} Premium / Paid (₹)`)];
    const insuranceRows = [insuranceHeader];
    Object.values(financeData.insurance || {}).forEach(policy => {
        const row = [
            policy.name,
            policy.issuer || '',
            policy.insuranceCategory || '',
            policy.policyNumber || '',
            parseFloat(policy.coverageAmount) || 0,
            policy.insuranceValidUpto || policy.dueDate || ''
        ];
        months.forEach(month => {
            row.push(getMonthAmount(policy, month, 'outstandingBalance'));
        });
        insuranceRows.push(row);
    });

    const generalExpensesHeader = ['Expense Item', 'Category / Note', ...months.map(month => `${getMonthDisplay(month)} Spend (₹)`)];
    const generalExpensesRows = [generalExpensesHeader];
    Object.values(financeData.expenses || {}).forEach(exp => {
        const row = [
            exp.name,
            exp.notes || exp.issuer || ''
        ];
        months.forEach(month => {
            row.push(getMonthAmount(exp, month, 'outstandingBalance'));
        });
        generalExpensesRows.push(row);
    });

    function formatExportCell(val) {
        if (typeof val === 'number') {
            if (Number.isInteger(val)) {
                return val;
            }
            const rounded = Math.round(val * 100) / 100;
            return Number.isInteger(rounded) ? Math.round(rounded) : rounded;
        }
        return val;
    }

    function formatExportRows(rows) {
        if (!Array.isArray(rows)) return rows;
        return rows.map(row => {
            if (!Array.isArray(row)) return row;
            return row.map(formatExportCell);
        });
    }

    const formattedOverviewRows = formatExportRows(overviewRows);
    const formattedMonthlyOverviewSections = monthlyOverviewSections.map(section => ({
        title: section.title,
        rows: formatExportRows(section.rows)
    }));
    const formattedAggregateSummary = formatExportRows(aggregateSummary);
    const formattedHealthMetrics = formatExportRows(healthMetrics);
    const formattedExpenseBreakdown = formatExportRows(expenseBreakdown);
    const formattedInvestmentAlloc = formatExportRows(investmentAlloc);
    const formattedCategoryRows = formatExportRows(categoryRows);
    const formattedPdfCategoryRows = formatExportRows(pdfCategoryRows);
    const formattedPivotRows = formatExportRows(pivotRows);
    const formattedBankRows = formatExportRows(bankRows);
    const formattedPdfBankRows = formatExportRows(pdfBankRows);
    const formattedCardRows = formatExportRows(cardRows);
    const formattedPdfCardRows = formatExportRows(pdfCardRows);
    const formattedIncomeRows = formatExportRows(incomeRows);
    const formattedSummaryRows = formatExportRows(summaryRows);
    const formattedChartRows = formatExportRows(chartRows);
    const formattedLoanRows = formatExportRows(loanRows);
    const formattedInsuranceRows = formatExportRows(insuranceRows);
    const formattedGeneralExpensesRows = formatExportRows(generalExpensesRows);

    return {
        overviewRows: formattedOverviewRows,
        monthlyOverviewSections: formattedMonthlyOverviewSections,
        aggregateSummary: formattedAggregateSummary,
        healthMetrics: formattedHealthMetrics,
        expenseBreakdown: formattedExpenseBreakdown,
        investmentAlloc: formattedInvestmentAlloc,
        categoryRows: formattedCategoryRows,
        pdfCategoryRows: formattedPdfCategoryRows,
        pivotRows: formattedPivotRows,
        bankRows: formattedBankRows,
        pdfBankRows: formattedPdfBankRows,
        cardRows: formattedCardRows,
        pdfCardRows: formattedPdfCardRows,
        incomeRows: formattedIncomeRows,
        summaryRows: formattedSummaryRows,
        chartRows: formattedChartRows,
        loanRows: formattedLoanRows,
        insuranceRows: formattedInsuranceRows,
        generalExpensesRows: formattedGeneralExpensesRows,
        dateRangeLabel
    };
}

function buildCsvSection(title, rows) {
    if (!rows || !rows.length) return [title, 'No Data'].join('\r\n');
    
    if (Array.isArray(rows[0])) {
        return [title, ...rows.map(row => row.map(sanitizeCsvCell).join(','))].join('\r\n');
    } else if (typeof rows[0] === 'object' && rows[0] !== null) {
        const headers = Object.keys(rows[0]);
        const headerRow = headers.map(sanitizeCsvCell).join(',');
        const bodyRows = rows.map(row => headers.map(h => sanitizeCsvCell(row ? row[h] : '')).join(','));
        return [title, headerRow, ...bodyRows].join('\r\n');
    }
    return [title].join('\r\n');
}


window.exportFinanceData = async function(options = {}) {
    let fromMonth = document.getElementById('exportFromMonth')?.value;
    let toMonth = document.getElementById('exportToMonth')?.value;
    let format = document.getElementById('exportFormatSelect')?.value || 'xlsx';
    let closeMainExportModal = true;

    if (typeof options === 'string' && ['xlsx', 'pdf', 'csv', 'json'].includes(options.toLowerCase())) {
        format = options.toLowerCase();
    } else if (options && typeof options === 'object') {
        if (Object.prototype.hasOwnProperty.call(options, 'fromMonth')) {
            fromMonth = options.fromMonth;
        }
        if (Object.prototype.hasOwnProperty.call(options, 'toMonth')) {
            toMonth = options.toMonth;
        }
        if (Object.prototype.hasOwnProperty.call(options, 'format') && typeof options.format === 'string') {
            format = options.format.toLowerCase();
        }
        closeMainExportModal = options.closeModal !== false;
    }


    const range = getExportRange(fromMonth, toMonth);
    if (!range) {
        showToast('Please select a valid export range.', 'error');
        return;
    }

    clearToasts();
    showToast('Preparing export...', 'info');

    try {
        const exportData = buildExportData(range.months);
        const filenameBase = `Finance_Export_${range.fromMonth}_to_${range.toMonth}`;

        if (format === 'json') {
            const rawResult = await getFinanceRawData();
            if (!rawResult.success) {
                throw new Error(rawResult.error || 'Unable to fetch finance data');
            }
            downloadFile(
                JSON.stringify(rawResult.data || {}, null, 2),
                `${filenameBase}.json`,
                'application/json;charset=utf-8;'
            );
        } else if (format === 'csv') {
            const sections = [
                buildCsvSection('Overview', exportData.overviewRows),
                buildCsvSection('Aggregate Summary', exportData.aggregateSummary),
                buildCsvSection('Financial Health Metrics', exportData.healthMetrics),
                buildCsvSection('Expense Breakdown', exportData.expenseBreakdown),
                buildCsvSection('Investment Allocation', exportData.investmentAlloc),
                buildCsvSection('Investments', exportData.categoryRows),
                buildCsvSection('Category by Month', exportData.pivotRows),
                buildCsvSection('Bank Accounts', exportData.bankRows),
                buildCsvSection('Expenses', exportData.cardRows),
                buildCsvSection('Loans', exportData.loanRows),
                buildCsvSection('Insurance', exportData.insuranceRows),
                buildCsvSection('General Expenses', exportData.generalExpensesRows),
                buildCsvSection('Income History', exportData.incomeRows),
                buildCsvSection('Net Worth History', exportData.summaryRows),
                buildCsvSection('Chart Data', exportData.chartRows)
            ];
            downloadFile(sections.join('\r\n\r\n'), `${filenameBase}.csv`, 'text/csv;charset=utf-8;');
        } else if (format === 'pdf') {
            const PDF = await ensureJsPDF();
            const doc = new PDF({ unit: 'pt', format: 'a4' });
            const margin = 40;
            const pageHeight = 842;
            const lineHeight = 12;
            let y = 50;
            const hasAutoTable = typeof doc.autoTable === 'function';

            doc.setFontSize(16);
            doc.text('Finance Export Report', margin, y);
            y += 20;
            doc.setFontSize(10);
            doc.text(`Report range: ${exportData.dateRangeLabel}`, margin, y);
            y += 20;

            const ensurePage = () => {
                if (y > pageHeight - 100) {
                    doc.addPage();
                    y = margin;
                }
            };

            const renderTextSection = (title, rows) => {
                ensurePage();
                doc.setFontSize(12);
                doc.text(title, margin, y);
                y += 16;
                doc.setFontSize(9);
                rows.forEach(row => {
                    if (!row || row.length === 0) {
                        y += 6;
                        return;
                    }
                    const text = row.join(' : ');
                    doc.text(text, margin, y);
                    y += lineHeight;
                    if (y > pageHeight - 60) ensurePage();
                });
                y += 10;
            };

            const renderTableSection = (title, head, body, opts = {}) => {
                if (hasAutoTable) {
                    ensurePage();
                    doc.setFontSize(12);
                    doc.text(title, margin, y);
                    y += 14;
                    doc.autoTable({
                        startY: y,
                        head: [head],
                        body,
                        theme: opts.theme || 'grid',
                        styles: { fontSize: opts.fontSize || 8 },
                        columnStyles: opts.columnStyles || {}
                    });
                    y = doc.lastAutoTable.finalY + 10;
                } else {
                    renderTextSection(title, [head, ...body]);
                }
            };

            exportData.monthlyOverviewSections.forEach(section => {
                renderTableSection(section.title, ['Metric', 'Amount (₹)'], section.rows, { theme: 'grid' });
            });

            renderTableSection('Aggregate Summary', ['Metric', 'Amount (₹)'], exportData.aggregateSummary.slice(1), { theme: 'striped' });
            renderTableSection('Financial Health Metrics', ['Metric', 'Value'], exportData.healthMetrics.slice(1), { theme: 'grid' });
            renderTableSection('Expense Breakdown', exportData.expenseBreakdown[0], exportData.expenseBreakdown.slice(1), { theme: 'grid', fontSize: 7 });
            renderTableSection('Investment Allocation', exportData.investmentAlloc[0], exportData.investmentAlloc.slice(1), { theme: 'striped', fontSize: 7 });
            renderTableSection('Investments', exportData.pdfCategoryRows[0], exportData.pdfCategoryRows.slice(1), { theme: 'striped', fontSize: 7 });
            renderTableSection('Category by Month', exportData.pivotRows[0], exportData.pivotRows.slice(1), { theme: 'grid', fontSize: 7 });
            renderTableSection('Bank Accounts', exportData.pdfBankRows[0], exportData.pdfBankRows.slice(1), { theme: 'grid', fontSize: 7 });
            renderTableSection('Credit Card Expenses', exportData.pdfCardRows[0], exportData.pdfCardRows.slice(1), { theme: 'grid', fontSize: 7 });
            renderTableSection('Loans', exportData.loanRows[0], exportData.loanRows.slice(1), { theme: 'grid', fontSize: 7 });
            renderTableSection('Insurance', exportData.insuranceRows[0], exportData.insuranceRows.slice(1), { theme: 'striped', fontSize: 7 });
            renderTableSection('General Expenses', exportData.generalExpensesRows[0], exportData.generalExpensesRows.slice(1), { theme: 'grid', fontSize: 7 });
            renderTableSection('Income History', exportData.incomeRows[0], exportData.incomeRows.slice(1), { theme: 'grid', fontSize: 7 });
            renderTableSection('Net Worth History', exportData.summaryRows[0], exportData.summaryRows.slice(1), { theme: 'striped', fontSize: 7 });
            renderTableSection('Chart Data', exportData.chartRows[0], exportData.chartRows.slice(1), { theme: 'grid', fontSize: 7 });

            doc.save(`${filenameBase}.pdf`);
        } else {
            const XLSX = await ensureSheetJS();
            const wb = XLSX.utils.book_new();
            XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(exportData.overviewRows), 'Overview');
            XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(exportData.aggregateSummary), 'Aggregate Summary');
            XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(exportData.healthMetrics), 'Health Metrics');
            XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(exportData.expenseBreakdown), 'Expenses');
            XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(exportData.investmentAlloc), 'Investment Allocation');
            XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(exportData.categoryRows), 'Investments');
            XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(exportData.pivotRows), 'Category by Month');
            XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(exportData.bankRows), 'Bank Accounts');
            XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(exportData.cardRows), 'Credit Cards');
            XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(exportData.loanRows), 'Loans');
            XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(exportData.insuranceRows), 'Insurance');
            XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(exportData.generalExpensesRows), 'General Expenses');
            XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(exportData.incomeRows), 'Income History');
            XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(exportData.summaryRows), 'Net Worth History');
            XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(exportData.chartRows), 'Chart Data');
            XLSX.writeFile(wb, `${filenameBase}.xlsx`);
        }

        clearToasts();
        showToast('Export completed successfully!', 'success');
        if (closeMainExportModal) {
            closeExportModal();
        }
    } catch (error) {
        clearToasts();
        const message = error?.message || 'Export failed. Please try again.';
        showToast(message, 'error');
    }
}

window.exportFinanceDataFromSettings = async function() {
    const fromMonth = document.getElementById('settingsExportFromMonth')?.value;
    const toMonth = document.getElementById('settingsExportToMonth')?.value;
    const format = document.getElementById('settingsExportFormatSelect')?.value || 'xlsx';

    await window.exportFinanceData({
        fromMonth,
        toMonth,
        format,
        closeModal: false
    });
};

// --- Modal close handlers ---
window.closeFinanceModal = function(modalId) {
    closeModal(modalId);
};

// ========================================
// Confirmation & Edit Modal Helpers
// ========================================

/**
 * Show a custom confirmation modal (replaces browser confirm())
 * @param {string} title
 * @param {string} message
 * @param {{confirmText?: string, confirmVariant?: 'danger'|'primary'|'success', confirmIcon?: string}=} options
 * @returns {Promise<boolean>} true if confirmed, false if cancelled
 */
function showConfirmModal(title, message, options = {}) {
    return new Promise((resolve) => {
        const {
            confirmText = 'Delete',
            confirmVariant = 'danger',
            confirmIcon = confirmVariant === 'danger' ? 'bi-trash' : 'bi-check-lg'
        } = options;

        document.getElementById('confirmModalTitle').textContent = title;
        document.getElementById('confirmModalMessage').textContent = message;
        openModal('confirmModal');

        const modal = document.getElementById('confirmModal');
        const okBtn = document.getElementById('confirmModalOk');
        const cancelBtn = document.getElementById('confirmModalCancel');

        const confirmVariantClass = confirmVariant === 'primary'
            ? 'btn-finance-primary'
            : confirmVariant === 'success'
                ? 'btn-finance-success'
                : 'btn-finance-danger';

        okBtn.className = `btn-finance ${confirmVariantClass}`;
        okBtn.innerHTML = confirmIcon
            ? `<i class="bi ${confirmIcon}"></i> ${confirmText}`
            : confirmText;

        function cleanup() {
            okBtn.removeEventListener('click', onOk);
            cancelBtn.removeEventListener('click', onCancel);
            modal.removeEventListener('keydown', onKeydown);
            closeModal('confirmModal');
        }

        function onKeydown(e) {
            if (e.key === 'Enter') {
                e.preventDefault();
                onOk();
            }
            if (e.key === 'Escape') {
                e.preventDefault();
                onCancel();
            }
        }

        function onOk() {
            cleanup();
            resolve(true);
        }

        function onCancel() {
            cleanup();
            resolve(false);
        }

        okBtn.addEventListener('click', onOk);
        cancelBtn.addEventListener('click', onCancel);
        modal.addEventListener('keydown', onKeydown);
        setTimeout(() => okBtn.focus(), 0);
    });
}

/**
 * Show a custom edit-item modal (replaces browser prompt())
 * @returns {Promise<{name: string, amount: string}|null>} edited payload or null if cancelled
 */
function showEditItemModal(itemName, currentValue) {
    return new Promise((resolve) => {
        const itemNameInput = document.getElementById('editItemNameInput');
        const amountInput = document.getElementById('editItemAmountInput');
        if (itemNameInput) {
            itemNameInput.value = itemName || 'Unnamed Item';
        }
        amountInput.value = currentValue;
        openModal('editItemModal');
        setTimeout(() => amountInput.focus(), 100);

        const saveBtn = document.getElementById('editItemModalSave');

        function cleanup() {
            saveBtn.removeEventListener('click', onSave);
            amountInput.removeEventListener('keydown', onKeydown);
            if (itemNameInput) {
                itemNameInput.removeEventListener('keydown', onKeydown);
            }
            closeModal('editItemModal');
        }

        function onSave() {
            const payload = {
                name: itemNameInput ? itemNameInput.value : '',
                amount: amountInput.value
            };
            cleanup();
            resolve(payload);
        }

        function onKeydown(e) {
            if (e.key === 'Enter') { e.preventDefault(); onSave(); }
            if (e.key === 'Escape') { cleanup(); resolve(null); }
        }

        saveBtn.addEventListener('click', onSave);
        amountInput.addEventListener('keydown', onKeydown);
        if (itemNameInput) {
            itemNameInput.addEventListener('keydown', onKeydown);
        }
    });
}

// ========================================
// Icon & Color Selector Setup
// ========================================

function setupSelectors() {
    // Icon selector
    document.querySelectorAll('.icon-option').forEach(el => {
        el.addEventListener('click', function() {
            this.closest('.icon-selector').querySelectorAll('.icon-option').forEach(o => o.classList.remove('selected'));
            this.classList.add('selected');
        });
    });

    // Color selector
    document.querySelectorAll('.color-option').forEach(el => {
        el.addEventListener('click', function() {
            this.closest('.color-selector').querySelectorAll('.color-option').forEach(o => o.classList.remove('selected'));
            this.classList.add('selected');
        });
    });

    // Export modal defaults
    const exportFrom = document.getElementById('exportFromMonth');
    const exportTo = document.getElementById('exportToMonth');
    const formatSelect = document.getElementById('exportFormatSelect');
    if (exportFrom && exportTo) {
        exportFrom.value = currentMonth;
        exportTo.value = currentMonth;
        exportFrom.addEventListener('change', () => {
            if (exportTo.value < exportFrom.value) exportTo.value = exportFrom.value;
        });
        exportTo.addEventListener('change', () => {
            if (exportTo.value < exportFrom.value) exportFrom.value = exportTo.value;
        });
    }
    if (formatSelect) {
        formatSelect.value = 'xlsx';
    }

    const addCategoryForm = document.getElementById('addCategoryForm');
    if (addCategoryForm) {
        addCategoryForm.addEventListener('submit', (event) => {
            window.submitAddCategory(event);
        });
    }

    // Modal close on overlay click
    document.querySelectorAll('.finance-modal-overlay').forEach(overlay => {
        overlay.addEventListener('click', (e) => {
            if (e.target === overlay) overlay.classList.remove('active');
        });
    });
}

// ========================================
// Auth UI (duplicated from other pages for consistency)
// ========================================

function setupAuth() {
    let lastLoadedUid = null;
    initAuthListener();

    onAuthStateChange((user) => {
        const authButtons = document.getElementById('authButtons');
        const userProfile = document.getElementById('userProfile');
        const userEmail = document.getElementById('userEmail');
        const mainContent = document.getElementById('financeMainContent');
        const loginPrompt = document.getElementById('loginPrompt');
        const authLoadingSpinner = document.getElementById('authLoadingSpinner');

        if (authLoadingSpinner) authLoadingSpinner.style.display = 'none';

        if (user) {
            if (authButtons) authButtons.style.setProperty('display', 'none', 'important');
            if (userProfile) userProfile.style.setProperty('display', 'flex', 'important');
            if (userEmail) userEmail.textContent = user.displayName || user.email;
            if (mainContent) mainContent.style.display = '';
            if (loginPrompt) loginPrompt.style.display = 'none';

            if (lastLoadedUid === user.uid) {
                return;
            }
            lastLoadedUid = user.uid;

            // Reset state for new user session
            isInitialLoad = true;
            financeDataVersion = 0;
            lastRenderedDataVersion = -1;
            financeViewPreferences = createDefaultSectionPreferences();
            applySectionPreferences();
            loadSectionPreferences().catch(() => {
                financeViewPreferences = createDefaultSectionPreferences();
                applySectionPreferences();
            });

            // Setup finance data listener
            if (unsubscribeFinance) unsubscribeFinance();
            unsubscribeFinance = listenToFinanceData((data) => {
                window.financeData = data;
                if (forecastConfig && forecastConfig.isActive) {
                    originalActualData = data;
                    try {
                        financeData = generateForecastData(originalActualData, originalActualMonth, forecastConfig.targetMonth, forecastConfig);
                    } catch (e) {
                        log('error', 'Error generating forecast: ' + e.message);
                    }
                } else {
                    financeData = data;
                }
                financeDataVersion += 1;
                renderRecordPreferenceOptions();
                debouncedRenderAll();
            });

            // Create default categories for new users (delayed to avoid racing with listeners)
            setTimeout(() => createDefaultCategories(), 1500);
        } else {
            lastLoadedUid = null;
            if (authButtons) authButtons.style.setProperty('display', 'flex', 'important');
            if (userProfile) userProfile.style.setProperty('display', 'none', 'important');
            if (mainContent) mainContent.style.display = 'none';
            if (loginPrompt) loginPrompt.style.display = '';
            if (unsubscribeFinance) { unsubscribeFinance(); unsubscribeFinance = null; }
            // Reset state on logout
            isInitialLoad = true;
            financeDataVersion = 0;
            lastRenderedDataVersion = -1;
            financeViewPreferences = createDefaultSectionPreferences();
            applySectionPreferences();
            renderRecordPreferenceOptions();
            const sectionSettingsModal = document.getElementById('sectionSettingsModal');
            if (sectionSettingsModal) sectionSettingsModal.classList.remove('active');
            destroyCharts();
        }
    });

    // Login form
    const loginForm = document.getElementById('loginForm');
    if (loginForm) {
        loginForm.addEventListener('submit', async (e) => {
            e.preventDefault();
            const email = document.getElementById('loginEmail').value;
            const password = document.getElementById('loginPassword').value;
            const submitBtn = loginForm.querySelector('button[type="submit"]');
            const originalBtnText = submitBtn?.innerHTML;
            if (submitBtn) {
                submitBtn.disabled = true;
                submitBtn.innerHTML = '<span class="spinner-border spinner-border-sm me-2" role="status" aria-hidden="true"></span>Signing in...';
            }
            try {
                const result = await signInUser(email, password);
                if (result.success) {
                    const modal = bootstrap.Modal.getInstance(document.getElementById('authModal'));
                    if (modal) modal.hide();
                } else {
                    const container = document.getElementById('authAlertContainer');
                    if (container) container.innerHTML = `<div class="alert alert-danger">${escapeHtml(result.error || 'Sign-in failed.')}</div>`;
                }
            } finally {
                if (submitBtn) {
                    submitBtn.disabled = false;
                    submitBtn.innerHTML = originalBtnText;
                }
            }
        });
    }

    // Signup form
    const signupForm = document.getElementById('signupForm');
    if (signupForm) {
        signupForm.addEventListener('submit', async (e) => {
            e.preventDefault();
            const name = document.getElementById('signupName').value;
            const email = document.getElementById('signupEmail').value;
            const password = document.getElementById('signupPassword').value;
            const confirm = document.getElementById('signupConfirmPassword').value;
            if (password !== confirm) {
                document.getElementById('authAlertContainer').innerHTML = '<div class="alert alert-danger">Passwords do not match</div>';
                return;
            }
            const submitBtn = signupForm.querySelector('button[type="submit"]');
            const originalBtnText = submitBtn?.innerHTML;
            if (submitBtn) {
                submitBtn.disabled = true;
                submitBtn.innerHTML = '<span class="spinner-border spinner-border-sm me-2" role="status" aria-hidden="true"></span>Creating account...';
            }
            try {
                const result = await signUpUser(email, password, name);
                if (result.success) {
                    const modal = bootstrap.Modal.getInstance(document.getElementById('authModal'));
                    if (modal) modal.hide();
                } else {
                    document.getElementById('authAlertContainer').innerHTML = `<div class="alert alert-danger">${escapeHtml(result.error || 'Sign-up failed.')}</div>`;
                }
            } finally {
                if (submitBtn) {
                    submitBtn.disabled = false;
                    submitBtn.innerHTML = originalBtnText;
                }
            }
        });
    }

    // Google sign in
    const googleBtn = document.getElementById('googleSignInBtn');
    const googleUpBtn = document.getElementById('googleSignUpBtn');

    const handleGoogleAuth = async (e) => {
        const btn = e ? e.currentTarget : null;
        const originalHtml = btn ? btn.innerHTML : '';
        if (btn) {
            btn.disabled = true;
            btn.innerHTML = '<span class="spinner-border spinner-border-sm me-2" role="status" aria-hidden="true"></span>Connecting to Google...';
        }
        const otherBtn = btn?.id === 'googleSignInBtn' ? googleUpBtn : googleBtn;
        if (otherBtn) {
            otherBtn.disabled = true;
        }
        try {
            const result = await signInWithGoogle();
            if (result.success) {
                const modal = bootstrap.Modal.getInstance(document.getElementById('authModal'));
                if (modal) modal.hide();
            } else {
                document.getElementById('authAlertContainer').innerHTML = `<div class="alert alert-danger">${escapeHtml(result.error || 'Google sign-in failed.')}</div>`;
            }
        } finally {
            if (btn) {
                btn.disabled = false;
                btn.innerHTML = originalHtml;
            }
            if (otherBtn) {
                otherBtn.disabled = false;
            }
        }
    };

    if (googleBtn) googleBtn.addEventListener('click', handleGoogleAuth);
    if (googleUpBtn) googleUpBtn.addEventListener('click', handleGoogleAuth);

    // Global helper so signed-out showcase CTAs open the right modal tab directly
    const openFinanceAuthModal = (mode = 'login') => {
        if (typeof bootstrap === 'undefined') {
            console.error('Bootstrap not loaded yet');
            return;
        }
        const loginFormEl = document.getElementById('loginForm');
        const signupFormEl = document.getElementById('signupForm');
        const forgotFormEl = document.getElementById('forgotPasswordForm');
        const modalTitleEl = document.getElementById('authModalTitle');
        const alertContainer = document.getElementById('authAlertContainer');
        const authModalEl = document.getElementById('authModal');
        if (!authModalEl) return;

        if (alertContainer) alertContainer.innerHTML = '';
        if (forgotFormEl) forgotFormEl.style.display = 'none';

        if (mode === 'signup') {
            if (loginFormEl) loginFormEl.style.display = 'none';
            if (signupFormEl) signupFormEl.style.display = 'block';
            if (modalTitleEl) modalTitleEl.textContent = 'Create Account';
        } else {
            if (loginFormEl) loginFormEl.style.display = 'block';
            if (signupFormEl) signupFormEl.style.display = 'none';
            if (modalTitleEl) modalTitleEl.textContent = 'Sign In';
        }

        bootstrap.Modal.getOrCreateInstance(authModalEl).show();
    };
    window.openFinanceAuthModal = openFinanceAuthModal;

    // Login/Signup/Logout navbar triggers wrapped for layoutReady compatibility
    const bindNavbarElements = () => {
        document.getElementById('loginBtn')?.addEventListener('click', () => {
            openFinanceAuthModal('login');
        });

        document.getElementById('signupBtn')?.addEventListener('click', () => {
            openFinanceAuthModal('signup');
        });

        document.getElementById('logoutBtn')?.addEventListener('click', async (e) => {
            e.preventDefault();
            await signOutUser();
            showToast('Logged out successfully', 'info');
        });
    };

    if (document.getElementById('loginBtn')) {
        bindNavbarElements();
    } else {
        document.addEventListener('layoutReady', bindNavbarElements);
    }

    document.getElementById('showSignupForm')?.addEventListener('click', (e) => {
        e.preventDefault();
        document.getElementById('loginForm').style.display = 'none';
        document.getElementById('signupForm').style.display = 'block';
        document.getElementById('authModalTitle').textContent = 'Create Account';
    });

    document.getElementById('showLoginForm')?.addEventListener('click', (e) => {
        e.preventDefault();
        document.getElementById('loginForm').style.display = 'block';
        document.getElementById('signupForm').style.display = 'none';
        document.getElementById('authModalTitle').textContent = 'Sign In';
    });

    document.getElementById('forgotPasswordLink')?.addEventListener('click', (e) => {
        e.preventDefault();
        document.getElementById('loginForm').style.display = 'none';
        document.getElementById('forgotPasswordForm').style.display = 'block';
        document.getElementById('authModalTitle').textContent = 'Reset Password';
    });

    document.getElementById('backToLoginBtn')?.addEventListener('click', (e) => {
        e.preventDefault();
        document.getElementById('forgotPasswordForm').style.display = 'none';
        document.getElementById('loginForm').style.display = 'block';
        document.getElementById('authModalTitle').textContent = 'Sign In';
    });

    document.getElementById('sendResetEmailBtn')?.addEventListener('click', async () => {
        const email = document.getElementById('resetEmail').value;
        const result = await resetPassword(email);
        const container = document.getElementById('authAlertContainer');
        if (result.success) {
            container.innerHTML = `<div class="alert alert-success">${escapeHtml(result.message || 'Reset email sent.')}</div>`;
        } else {
            container.innerHTML = `<div class="alert alert-danger">${escapeHtml(result.error || 'Password reset failed.')}</div>`;
        }
    });

    // Logout


    // Change password
    const changePwForm = document.getElementById('changePasswordForm');
    if (changePwForm) {
        changePwForm.addEventListener('submit', async (e) => {
            e.preventDefault();
            const current = document.getElementById('currentPassword').value;
            const newPw = document.getElementById('newPassword').value;
            const confirmPw = document.getElementById('confirmNewPassword').value;
            if (newPw !== confirmPw) {
                document.getElementById('profileAlertContainer').innerHTML = '<div class="alert alert-danger">Passwords do not match</div>';
                return;
            }
            const result = await changePassword(current, newPw);
            const container = document.getElementById('profileAlertContainer');
            if (result.success) {
                container.innerHTML = `<div class="alert alert-success">${escapeHtml(result.message || 'Password updated.')}</div>`;
                changePwForm.reset();
            } else {
                container.innerHTML = `<div class="alert alert-danger">${escapeHtml(result.error || 'Unable to change password.')}</div>`;
            }
        });
    }

    // Toggle password visibility
    document.querySelectorAll('.toggle-password').forEach(btn => {
        btn.addEventListener('click', function() {
            const target = document.getElementById(this.dataset.target);
            if (target) {
                target.type = target.type === 'password' ? 'text' : 'password';
                this.querySelector('i').className = target.type === 'password' ? 'bi bi-eye' : 'bi bi-eye-slash';
            }
        });
    });
}

function initEncryptionBanner() {
    const banner = document.getElementById('encryptionBanner');
    const closeBtn = document.getElementById('closeEncryptionBanner');
    if (!banner || !closeBtn) return;

    // Check if dismissed
    try {
        if (sessionStorage.getItem('encryptionBannerDismissed') === '1') {
            banner.style.display = 'none';
        }
    } catch (e) {
        // Ignore sessionStorage error
    }

    closeBtn.addEventListener('click', () => {
        banner.style.display = 'none';
        try {
            sessionStorage.setItem('encryptionBannerDismissed', '1');
        } catch (e) {
            // Ignore sessionStorage error
        }
    });
}

// ========================================
// Smart Financial Insights Logic
// ========================================

let activeSmartInsightFilter = 'all';

window.filterSmartInsights = function(filter, buttonEl) {
    activeSmartInsightFilter = filter;
    if (buttonEl) {
        const chips = buttonEl.parentElement.querySelectorAll('.insight-chip');
        chips.forEach(c => c.classList.remove('active'));
        buttonEl.classList.add('active');
    }
    const gridEl = document.getElementById('smartInsightsGrid');
    if (!gridEl) return;
    const items = gridEl.querySelectorAll('.insight-item');
    let visibleCount = 0;
    items.forEach(item => {
        const category = item.getAttribute('data-insight-cat');
        if (filter === 'all' || category === filter) {
            item.style.display = 'flex';
            visibleCount++;
        } else {
            item.style.display = 'none';
        }
    });
    const countBadge = document.getElementById('smartInsightsCountBadge');
    if (countBadge) {
        countBadge.textContent = `${visibleCount} Insight${visibleCount !== 1 ? 's' : ''}`;
    }
};

function renderSmartInsights(currentSummary, snapshots) {
    const cardEl = document.getElementById('analyticsSmartInsightsCard');
    const gridEl = document.getElementById('smartInsightsGrid');
    if (!cardEl || !gridEl) return;

    if (!isWidgetEnabled('analyticsSmartInsights')) {
        cardEl.style.display = 'none';
        return;
    }
    cardEl.style.display = 'block';

    const prevMonthKey = getPreviousMonth(currentMonth);
    const prevSummary = computeFinancialSummary(financeData, prevMonthKey);

    const insights = [];

    // 1. Net Worth Growth Insight
    const currentNW = currentSummary.netWorth || 0;
    const prevNW = prevSummary.netWorth || 0;
    const nwDiff = currentNW - prevNW;
    const nwPct = prevNW > 0 ? (nwDiff / prevNW) * 100 : 0;

    if (prevNW > 0 && Math.abs(nwDiff) > 0) {
        if (nwDiff > 0) {
            insights.push({
                category: 'wealth',
                type: 'wealth',
                icon: 'bi-graph-up-arrow',
                title: 'Net Worth Expansion',
                pill: `+${nwPct.toFixed(1)}% MoM`,
                pillClass: 'positive',
                desc: `Your net worth grew by <strong>${formatCurrency(nwDiff)}</strong> (+${nwPct.toFixed(1)}%) this month, reaching a total of <strong>${formatCurrency(currentNW)}</strong>.`
            });
        } else {
            insights.push({
                category: 'wealth',
                type: 'warning',
                icon: 'bi-graph-down-arrow',
                title: 'Net Worth Contraction',
                pill: `${nwPct.toFixed(1)}% MoM`,
                pillClass: 'warning',
                desc: `Net worth contracted by <strong>${formatCurrency(Math.abs(nwDiff))}</strong> (${nwPct.toFixed(1)}%) compared to ${prevMonthKey}. Review liabilities and spending.`
            });
        }
    } else if (currentNW > 0) {
        insights.push({
            category: 'wealth',
            type: 'wealth',
            icon: 'bi-trophy',
            title: 'Current Net Worth',
            pill: 'Active',
            pillClass: 'positive',
            desc: `Your total net worth stands at <strong>${formatCurrency(currentNW)}</strong> across bank balances, investments, and EPFO.`
        });
    }

    // 2. Savings Rate & Cashflow Insight
    const totalIncome = currentSummary.monthIncome?.totalIncome || 0;
    const expenditure = currentSummary.expenditure || 0;
    const savingsRate = currentSummary.savingsRate || 0;

    if (totalIncome > 0) {
        if (savingsRate >= 30) {
            insights.push({
                category: 'cashflow',
                type: 'cashflow',
                icon: 'bi-piggy-bank-fill',
                title: 'Strong Savings Rate',
                pill: `${savingsRate.toFixed(1)}% Saved`,
                pillClass: 'positive',
                desc: `You saved <strong>${savingsRate.toFixed(1)}%</strong> of your income (<strong>${formatCurrency(currentSummary.savings)}</strong> saved out of ${formatCurrency(totalIncome)}). Excellent financial discipline!`
            });
        } else if (savingsRate > 0) {
            insights.push({
                category: 'cashflow',
                type: 'warning',
                icon: 'bi-dash-circle',
                title: 'Moderate Savings Rate',
                pill: `${savingsRate.toFixed(1)}% Saved`,
                pillClass: 'warning',
                desc: `Savings rate is at <strong>${savingsRate.toFixed(1)}%</strong>. Aim for at least 30% savings to accelerate wealth compounding.`
            });
        } else {
            insights.push({
                category: 'cashflow',
                type: 'danger',
                icon: 'bi-exclamation-triangle-fill',
                title: 'Outflows Exceed Income',
                pill: 'High Outflow',
                pillClass: 'danger',
                desc: `Monthly expenditure (<strong>${formatCurrency(expenditure)}</strong>) equals or exceeds total income (<strong>${formatCurrency(totalIncome)}</strong>).`
            });
        }
    }

    // 3. Debt Service Burden / EMI Obligations Insight
    const currentLiabilities = currentSummary.totalLiabilities || 0;
    const monthlyDebtService = currentSummary.currentMonthCCOutstanding || 0;

    if (currentLiabilities > 0 || monthlyDebtService > 0) {
        const dtiRatio = totalIncome > 0 ? (monthlyDebtService / totalIncome) * 100 : 0;

        if (totalIncome > 0 && dtiRatio > 40) {
            insights.push({
                category: 'cashflow',
                type: 'danger',
                icon: 'bi-credit-card-2-front-fill',
                title: 'High Debt Obligations',
                pill: `${dtiRatio.toFixed(0)}% Debt-to-Income`,
                pillClass: 'danger',
                desc: `Monthly debt obligations & loan EMIs (<strong>${formatCurrency(monthlyDebtService)}</strong>) consume over 40% of your monthly income. Total outstanding debt: <strong>${formatCurrency(currentLiabilities)}</strong>.`
            });
        } else if (totalIncome > 0 && dtiRatio > 25) {
            insights.push({
                category: 'cashflow',
                type: 'warning',
                icon: 'bi-credit-card-2-front-fill',
                title: 'Moderate Debt Burden',
                pill: `${dtiRatio.toFixed(0)}% Debt-to-Income`,
                pillClass: 'warning',
                desc: `Monthly debt obligations & loan EMIs (<strong>${formatCurrency(monthlyDebtService)}</strong>) account for <strong>${dtiRatio.toFixed(0)}%</strong> of your monthly income (total debt: <strong>${formatCurrency(currentLiabilities)}</strong>).`
            });
        } else {
            insights.push({
                category: 'cashflow',
                type: 'cashflow',
                icon: 'bi-check-circle-fill',
                title: 'Manageable Debt Service',
                pill: totalIncome > 0 ? `${dtiRatio.toFixed(0)}% DTI` : 'Under Control',
                pillClass: 'positive',
                desc: `Monthly debt repayments stand at <strong>${formatCurrency(monthlyDebtService)}</strong> (Total outstanding debt: <strong>${formatCurrency(currentLiabilities)}</strong>).`
            });
        }
    } else {
        insights.push({
            category: 'cashflow',
            type: 'wealth',
            icon: 'bi-shield-check',
            title: 'Debt-Free Status',
            pill: 'Zero Debt',
            pillClass: 'positive',
            desc: `Zero outstanding credit card balances or loan liabilities recorded for this month!`
        });
    }

    // 4. Emergency Buffer Runway Insight
    const liquidBankBalance = currentSummary.totalBankBalance || 0;
    let avgExp = expenditure;
    if (snapshots && Object.keys(snapshots).length > 0) {
        const expList = Object.values(snapshots)
            .map(s => s.totalExpenses ?? s.expenditure ?? 0)
            .filter(e => e > 0);
        if (expList.length > 0) {
            avgExp = expList.reduce((a, b) => a + b, 0) / expList.length;
        }
    }
    if (liquidBankBalance > 0 && avgExp > 0) {
        const runwayMonths = liquidBankBalance / avgExp;
        if (runwayMonths >= 6) {
            insights.push({
                category: 'safety',
                type: 'safety',
                icon: 'bi-shield-fill-check',
                title: 'Robust Emergency Buffer',
                pill: `${runwayMonths.toFixed(1)} Months`,
                pillClass: 'positive',
                desc: `Your liquid bank balance (<strong>${formatCurrency(liquidBankBalance)}</strong>) can cover ~<strong>${runwayMonths.toFixed(1)} months</strong> of expenses. Full 6+ month emergency cushion maintained.`
            });
        } else if (runwayMonths >= 3) {
            insights.push({
                category: 'safety',
                type: 'safety',
                icon: 'bi-shield-half',
                title: 'Moderate Safety Runway',
                pill: `${runwayMonths.toFixed(1)} Months`,
                pillClass: 'neutral',
                desc: `Bank balance (<strong>${formatCurrency(liquidBankBalance)}</strong>) provides ~<strong>${runwayMonths.toFixed(1)} months</strong> of spending runway. Build up towards 6 months for added peace of mind.`
            });
        } else {
            insights.push({
                category: 'safety',
                type: 'warning',
                icon: 'bi-shield-exclamation',
                title: 'Low Liquid Buffer',
                pill: `${runwayMonths.toFixed(1)} Months`,
                pillClass: 'warning',
                desc: `Bank balance covers ~<strong>${runwayMonths.toFixed(1)} months</strong> of average expenses. Consider parking funds in liquid accounts.`
            });
        }
    }

    // 5. Investment Category Highlight
    const catBreakdown = currentSummary.categoryBreakdown || {};
    let topCatName = '';
    let topCatVal = 0;
    Object.entries(catBreakdown).forEach(([catId, val]) => {
        if (val > topCatVal) {
            topCatVal = val;
            const categoryObj = financeData.categories?.[catId];
            topCatName = categoryObj ? categoryObj.name : catId;
        }
    });
    if (topCatVal > 0 && topCatName) {
        insights.push({
            category: 'wealth',
            type: 'wealth',
            icon: 'bi-pie-chart-fill',
            title: 'Top Investment Category',
            pill: topCatName,
            pillClass: 'positive',
            desc: `<strong>${escapeHtml(topCatName)}</strong> led investment allocations this month with <strong>${formatCurrency(topCatVal)}</strong> invested.`
        });
    }

    // Render HTML items
    let html = '';
    insights.forEach(ins => {
        html += `
        <div class="insight-item" data-insight-cat="${ins.category}">
            <div class="insight-icon-box ${ins.type}">
                <i class="bi ${ins.icon}"></i>
            </div>
            <div class="insight-content">
                <div class="insight-title-row">
                    <span class="insight-item-title">${escapeHtml(ins.title)}</span>
                    <span class="insight-pill ${ins.pillClass}">${escapeHtml(ins.pill)}</span>
                </div>
                <p class="insight-item-desc">${ins.desc}</p>
            </div>
        </div>
        `;
    });

    gridEl.innerHTML = html;

    // Apply current filter chip
    const activeChip = document.querySelector('#smartInsightsFilterChips .insight-chip.active');
    filterSmartInsights(activeSmartInsightFilter || 'all', activeChip);
}



// ========================================
// Init
// ========================================

document.addEventListener('DOMContentLoaded', () => {
    initEncryptionBanner();
    initMonthNavigator();
    initIncomeSection();
    setupSelectors();
    initAnalyticsRangeControls();
    initSectionPreferences();
    initializeAmountMasking();
    applySectionPreferences();
    setupAuth();
    initForecastModalInputs();
    initStatementImporterEvents();

    // Accordion togglers for mobile viewports (tables and category cards)
    document.addEventListener('click', (e) => {
        // 1. Table row accordion
        const row = e.target.closest('.finance-table tbody tr');
        if (row && window.innerWidth <= 768) {
            if (e.target.closest('button') || e.target.closest('a') || e.target.closest('input') || e.target.closest('select')) {
                return;
            }
            row.classList.toggle('expanded');
            return;
        }

        // 2. Category card accordion
        const catHeader = e.target.closest('.category-card-header');
        if (catHeader && window.innerWidth <= 768) {
            if (e.target.closest('button') || e.target.closest('a') || e.target.closest('input')) {
                return;
            }
            const card = catHeader.closest('.category-card');
            if (card) {
                card.classList.toggle('expanded');
            }
        }
    });

    // Re-render charts when the global theme is changed
    window.addEventListener('themechanged', () => {
        if (typeof renderCharts === 'function') {
            // A short delay ensures CSS styles and custom properties have fully updated in the DOM
            setTimeout(() => {
                renderCharts();
            }, 50);
        }
    });
});

// ========================================
// Financial Health Score Calculation & UI
// Moved to js/health-score.js
// ========================================




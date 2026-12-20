/**
 * Statement Importer UI & Firebase Sync Module
 *
 * Supports importing PDF (including password-protected Indian bank/card PDFs),
 * CSV, and Excel (.xlsx/.xls) statements into Finance Tracker with:
 * - Auto-detection & manual column mapping override
 * - Rule-based + optional NVIDIA AI batch categorization
 * - Duplicate detection against existing records
 * - Multi-month routing (expenses, investments, income)
 *
 * @module statement-importer
 */

import {
    EXPENSE_CATEGORIES,
    parseCsvToRows,
    parseTabularTransactions,
    parsePdfPagesWithColumns,
    markDuplicateTransactions
} from './statement-importer-core.js';
import { callNvidiaChat } from './services/nvidia-ai-service.js';
import { escapeHtml } from './utils.js';

let importerBridge = {
    getFinanceData: () => ({}),
    getCurrentMonth: () => new Date().toISOString().slice(0, 7),
    formatCurrency: (val) => `₹${Number(val || 0).toLocaleString('en-IN')}`,
    openModal: (id) => document.getElementById(id)?.classList.add('active'),
    closeModal: (id) => document.getElementById(id)?.classList.remove('active'),
    showToast: (msg, type) => (window.showToast ? window.showToast(msg, type) : console.log(`[${type}] ${msg}`)),
    ensureSheetJS: async () => (window.ensureSheetJS ? window.ensureSheetJS() : null),
    addCreditCard: null,
    updateCreditCard: null,
    updateBank: null,
    addCategory: null,
    addCategoryItem: null,
    saveIncome: null,
    refreshUI: () => {}
};

const state = {
    file: null,
    fileType: '', // 'pdf' | 'csv' | 'xlsx'
    rawRows: [],  // For CSV/XLSX column remapping
    detectedMapping: null,
    headerIndex: -1,
    pdfPassword: '',
    sourceType: 'auto', // 'auto' | 'bank' | 'credit-card'
    linkedAccountKey: '', // e.g. 'bank:<id>' or 'card:<id>'
    closingBalance: null,
    bankProfile: null,
    reconciliation: null,
    extractionMode: '',
    transactions: [],
    activeFilter: 'all',
    searchQuery: '',
    isImporting: false,
    isAiRunning: false
};

let pdfJsPromise = null;
let eventsInitialized = false;

export function registerStatementImporterBridge(customBridge = {}) {
    importerBridge = { ...importerBridge, ...customBridge };
    initStatementImporterEvents();
}

export function initStatementImporterEvents() {
    if (eventsInitialized || typeof document === 'undefined') return;
    const dropzone = document.getElementById('stmtDropzone');
    const fileInput = document.getElementById('stmtFileInput');
    const pwdInput = document.getElementById('stmtPdfPasswordInput');
    if (!dropzone || !fileInput) return;

    eventsInitialized = true;

    dropzone.addEventListener('click', (e) => {
        if (e.target !== fileInput) fileInput.click();
    });

    dropzone.addEventListener('dragover', (e) => {
        e.preventDefault();
        dropzone.classList.add('dragover');
    });

    dropzone.addEventListener('dragleave', () => {
        dropzone.classList.remove('dragover');
    });

    dropzone.addEventListener('drop', (e) => {
        e.preventDefault();
        dropzone.classList.remove('dragover');
        const file = e.dataTransfer?.files?.[0];
        if (file) handleStatementFileSelect(file);
    });

    fileInput.addEventListener('change', (e) => {
        const file = e.target?.files?.[0];
        if (file) handleStatementFileSelect(file);
    });

    if (pwdInput) {
        pwdInput.addEventListener('keydown', (e) => {
            if (e.key === 'Enter') {
                e.preventDefault();
                parseUploadedStatement();
            }
        });
    }
}

/**
 * Dynamically load PDF.js (ES module CDN with fallback) on demand.
 */
async function ensurePdfJs() {
    if (window.pdfjsLib) return window.pdfjsLib;
    if (pdfJsPromise) return pdfJsPromise;

    pdfJsPromise = (async () => {
        const cdnModules = [
            {
                lib: 'https://cdnjs.cloudflare.com/ajax/libs/pdf.js/4.4.168/pdf.min.mjs',
                worker: 'https://cdnjs.cloudflare.com/ajax/libs/pdf.js/4.4.168/pdf.worker.min.mjs'
            },
            {
                lib: 'https://cdn.jsdelivr.net/npm/pdfjs-dist@4.4.168/build/pdf.min.mjs',
                worker: 'https://cdn.jsdelivr.net/npm/pdfjs-dist@4.4.168/build/pdf.worker.min.mjs'
            }
        ];

        let lastErr = null;
        for (const entry of cdnModules) {
            try {
                const mod = await import(/* @vite-ignore */ entry.lib);
                const pdfjsLib = mod?.default || mod;
                if (pdfjsLib && typeof pdfjsLib.getDocument === 'function') {
                    if (pdfjsLib.GlobalWorkerOptions) {
                        pdfjsLib.GlobalWorkerOptions.workerSrc = entry.worker;
                    }
                    window.pdfjsLib = pdfjsLib;
                    return pdfjsLib;
                }
            } catch (err) {
                lastErr = err;
            }
        }
        pdfJsPromise = null;
        throw lastErr || new Error('Unable to load PDF parser library (PDF.js). Please check your internet connection or upload CSV/Excel.');
    })();

    return pdfJsPromise;
}

/**
 * Open Statement Import Modal and reset state.
 */
export function openStatementImportModal() {
    resetImporterState();
    populateSourceAccountDropdown();
    renderStep(1);
    importerBridge.openModal('statementImportModal');
}

export function closeStatementImportModal() {
    if (state.isImporting) return;
    importerBridge.closeModal('statementImportModal');
}

function resetImporterState() {
    state.file = null;
    state.fileType = '';
    state.rawRows = [];
    state.detectedMapping = null;
    state.headerIndex = -1;
    state.pdfPassword = '';
    state.sourceType = 'auto';
    state.linkedAccountKey = '';
    state.closingBalance = null;
    state.bankProfile = null;
    state.reconciliation = null;
    state.extractionMode = '';
    state.transactions = [];
    state.activeFilter = 'all';
    state.searchQuery = '';
    state.isImporting = false;
    state.isAiRunning = false;

    const fileInput = document.getElementById('stmtFileInput');
    if (fileInput) fileInput.value = '';
    const pwdWrap = document.getElementById('stmtPdfPasswordWrap');
    if (pwdWrap) pwdWrap.style.display = 'none';
    const pwdInput = document.getElementById('stmtPdfPasswordInput');
    if (pwdInput) pwdInput.value = '';
    const pwdErr = document.getElementById('stmtPdfPasswordError');
    if (pwdErr) pwdErr.textContent = '';
    const fileLabel = document.getElementById('stmtSelectedFileLabel');
    if (fileLabel) fileLabel.textContent = 'Drop a PDF, CSV, or Excel statement here, or click to browse';
    const sourceSel = document.getElementById('stmtSourceTypeSelect');
    if (sourceSel) sourceSel.value = 'auto';
    const statusBox = document.getElementById('stmtParseStatus');
    if (statusBox) {
        statusBox.style.display = 'none';
        statusBox.textContent = '';
    }
}

function populateSourceAccountDropdown() {
    const select = document.getElementById('stmtLinkedAccountSelect');
    if (!select) return;

    const data = importerBridge.getFinanceData() || {};
    const banks = Object.entries(data.banks || {});
    const cards = Object.entries(data.creditCards || {}).filter(([, c]) => (c.type || 'credit-card') === 'credit-card');

    let html = '<option value="">None (tag as general import)</option>';
    if (banks.length > 0) {
        html += '<optgroup label="Bank Accounts">';
        banks.forEach(([id, bank]) => {
            html += `<option value="bank:${escapeHtml(id)}">${escapeHtml(bank.name || bank.bankName || 'Bank Account')}</option>`;
        });
        html += '</optgroup>';
    }
    if (cards.length > 0) {
        html += '<optgroup label="Credit Cards">';
        cards.forEach(([id, card]) => {
            html += `<option value="card:${escapeHtml(id)}">${escapeHtml(card.name || 'Credit Card')}</option>`;
        });
        html += '</optgroup>';
    }
    select.innerHTML = html;
}

function renderStep(stepNum) {
    [1, 2, 3].forEach(n => {
        const pane = document.getElementById(`stmtStepPane${n}`);
        const badge = document.getElementById(`stmtStepBadge${n}`);
        if (pane) pane.style.display = n === stepNum ? 'block' : 'none';
        if (badge) {
            badge.classList.toggle('active', n === stepNum);
            badge.classList.toggle('completed', n < stepNum);
        }
    });
}

function setParseStatus(message, type = 'info') {
    const el = document.getElementById('stmtParseStatus');
    if (!el) return;
    if (!message) {
        el.style.display = 'none';
        return;
    }
    el.className = `stmt-status-banner stmt-status-${type}`;
    el.innerHTML = message;
    el.style.display = 'flex';
}

/**
 * Handle file selection from dropzone or input[type=file].
 */
export function handleStatementFileSelect(file) {
    if (!file) return;
    const ext = (file.name.split('.').pop() || '').toLowerCase();
    if (!['pdf', 'csv', 'tsv', 'txt', 'xlsx', 'xls'].includes(ext)) {
        importerBridge.showToast('Unsupported file type. Please upload PDF, CSV, or Excel (.xlsx/.xls).', 'warning');
        return;
    }

    state.file = file;
    state.fileType = ext === 'pdf' ? 'pdf' : (ext === 'xlsx' || ext === 'xls' ? 'xlsx' : 'csv');
    state.pdfPassword = '';

    const fileLabel = document.getElementById('stmtSelectedFileLabel');
    if (fileLabel) {
        const sizeKb = Math.max(1, Math.round(file.size / 1024));
        fileLabel.innerHTML = `<strong>${escapeHtml(file.name)}</strong> (${sizeKb} KB)`;
    }

    const pwdWrap = document.getElementById('stmtPdfPasswordWrap');
    if (pwdWrap) pwdWrap.style.display = 'none';
    setParseStatus('');

    parseUploadedStatement();
}

/**
 * Parse currently selected file into transactions and move to Step 2.
 */
export async function parseUploadedStatement() {
    if (!state.file) {
        importerBridge.showToast('Please choose a statement file first.', 'warning');
        return;
    }

    const sourceSel = document.getElementById('stmtSourceTypeSelect');
    state.sourceType = sourceSel?.value || 'auto';
    const linkedSel = document.getElementById('stmtLinkedAccountSelect');
    state.linkedAccountKey = linkedSel?.value || '';

    // Infer sourceType if linked account is explicitly chosen and sourceType is 'auto'
    if (state.sourceType === 'auto' && state.linkedAccountKey.startsWith('card:')) {
        state.sourceType = 'credit-card';
    } else if (state.sourceType === 'auto' && state.linkedAccountKey.startsWith('bank:')) {
        state.sourceType = 'bank';
    }

    setParseStatus('<i class="bi bi-hourglass-split"></i> Parsing statement & auto-categorizing transactions...', 'info');

    try {
        let parsedResult = null;

        if (state.fileType === 'csv') {
            const text = await state.file.text();
            const rows = parseCsvToRows(text);
            state.rawRows = rows;
            parsedResult = parseTabularTransactions(rows, { sourceType: state.sourceType });
        } else if (state.fileType === 'xlsx') {
            const XLSX = await importerBridge.ensureSheetJS();
            const buffer = await state.file.arrayBuffer();
            const workbook = XLSX.read(buffer, { type: 'array', raw: false });
            // Pick the sheet with the most rows
            let bestRows = [];
            for (const sheetName of workbook.SheetNames) {
                const candidate = XLSX.utils.sheet_to_json(workbook.Sheets[sheetName], { header: 1, defval: '' });
                if (candidate.length > bestRows.length) {
                    bestRows = candidate;
                }
            }
            state.rawRows = bestRows;
            parsedResult = parseTabularTransactions(bestRows, { sourceType: state.sourceType });
        } else if (state.fileType === 'pdf') {
            const pdfjsLib = await ensurePdfJs();
            const buffer = await state.file.arrayBuffer();
            const pwdInput = document.getElementById('stmtPdfPasswordInput');
            const password = pwdInput?.value || state.pdfPassword || undefined;

            let pdfDoc;
            try {
                const loadingTask = pdfjsLib.getDocument({ data: buffer, password });
                pdfDoc = await loadingTask.promise;
            } catch (pdfErr) {
                if (pdfErr?.name === 'PasswordException' || /password/i.test(pdfErr?.message || '')) {
                    const pwdWrap = document.getElementById('stmtPdfPasswordWrap');
                    const pwdErr = document.getElementById('stmtPdfPasswordError');
                    if (pwdWrap) pwdWrap.style.display = 'block';
                    if (pwdErr) {
                        pwdErr.textContent = pdfErr.code === 2
                            ? 'Incorrect password. Please check and try again.'
                            : 'This PDF is password-protected (often DOB DDMMYYYY or PAN). Enter password to unlock:';
                    }
                    setParseStatus('Password required to unlock PDF statement.', 'warning');
                    pwdInput?.focus();
                    return;
                }
                throw pdfErr;
            }

            const pagesItems = [];
            for (let pageNum = 1; pageNum <= pdfDoc.numPages; pageNum++) {
                const page = await pdfDoc.getPage(pageNum);
                const textContent = await page.getTextContent();
                pagesItems.push(textContent.items || []);
            }

            state.rawRows = [];
            parsedResult = parsePdfPagesWithColumns(pagesItems, { sourceType: state.sourceType });
        }

        state.detectedMapping = parsedResult?.detectedMapping || null;
        state.headerIndex = parsedResult?.headerIndex ?? -1;
        state.closingBalance = parsedResult?.closingBalance ?? null;
        state.bankProfile = parsedResult?.bankProfile || null;
        state.reconciliation = parsedResult?.reconciliation || null;
        state.extractionMode = parsedResult?.extractionMode || (state.fileType === 'pdf' ? 'lines' : 'table');

        const rawTransactions = parsedResult?.transactions || [];
        if (rawTransactions.length === 0) {
            if (state.rawRows.length > 0) {
                // Allow manual column mapping fallback for tabular files
                state.transactions = [];
                renderColumnMapper();
                renderStep(2);
                renderTransactionsReview();
                setParseStatus('Could not auto-detect transaction columns. Use the Column Mapper below to pick Date, Description, and Amount columns.', 'warning');
                return;
            }
            setParseStatus(
                'No transactions were detected in this file. If this is a scanned image PDF, export a CSV/Excel or text-based PDF from your bank portal.',
                'warning'
            );
            return;
        }

        const financeData = importerBridge.getFinanceData() || {};
        state.transactions = markDuplicateTransactions(rawTransactions, financeData);

        renderColumnMapper();
        renderStep(2);
        renderTransactionsReview();
        setParseStatus('');
    } catch (error) {
        console.error('Statement parse error:', error);
        setParseStatus(`Failed to parse statement: ${escapeHtml(error.message || 'Unknown error')}`, 'error');
        importerBridge.showToast('Failed to parse statement.', 'error');
    }
}

/**
 * Render optional column mapper for CSV / XLSX statements.
 */
function renderColumnMapper() {
    const wrapper = document.getElementById('stmtColumnMapperWrap');
    if (!wrapper) return;

    if (!state.rawRows || state.rawRows.length === 0) {
        wrapper.style.display = 'none';
        return;
    }

    const headerRow = state.rawRows[Math.max(0, state.headerIndex)] || state.rawRows[0] || [];
    const optionsHtml = ['<option value="-1">-- Not mapped --</option>']
        .concat(headerRow.map((col, idx) => `<option value="${idx}">Col ${idx + 1}: ${escapeHtml(String(col || '').slice(0, 28) || 'Empty')}</option>`))
        .join('');

    const mapFields = [
        { id: 'stmtMapDate', key: 'date', label: 'Date' },
        { id: 'stmtMapDesc', key: 'description', label: 'Description' },
        { id: 'stmtMapDebit', key: 'debit', label: 'Debit / Withdrawal' },
        { id: 'stmtMapCredit', key: 'credit', label: 'Credit / Deposit' },
        { id: 'stmtMapAmount', key: 'amount', label: 'Single Amount' }
    ];

    mapFields.forEach(f => {
        const sel = document.getElementById(f.id);
        if (sel) {
            sel.innerHTML = optionsHtml;
            sel.value = String(state.detectedMapping?.[f.key] ?? -1);
        }
    });

    wrapper.style.display = 'block';
}

export function applyManualColumnMapping() {
    if (!state.rawRows || state.rawRows.length === 0) return;

    const customMapping = {
        date: Number(document.getElementById('stmtMapDate')?.value ?? -1),
        description: Number(document.getElementById('stmtMapDesc')?.value ?? -1),
        debit: Number(document.getElementById('stmtMapDebit')?.value ?? -1),
        credit: Number(document.getElementById('stmtMapCredit')?.value ?? -1),
        amount: Number(document.getElementById('stmtMapAmount')?.value ?? -1),
        type: state.detectedMapping?.type ?? -1,
        balance: state.detectedMapping?.balance ?? -1
    };

    if (customMapping.date === -1 || (customMapping.debit === -1 && customMapping.credit === -1 && customMapping.amount === -1)) {
        importerBridge.showToast('Map at least Date and one Amount/Debit/Credit column.', 'warning');
        return;
    }

    const parsed = parseTabularTransactions(state.rawRows, {
        sourceType: state.sourceType,
        customMapping,
        headerIndex: Math.max(0, state.headerIndex)
    });

    state.detectedMapping = customMapping;
    state.transactions = markDuplicateTransactions(parsed.transactions, importerBridge.getFinanceData() || {});
    renderTransactionsReview();
    importerBridge.showToast(`Re-parsed ${state.transactions.length} transactions.`, 'success');
}

export function toggleColumnMapperPanel() {
    const body = document.getElementById('stmtColumnMapperBody');
    if (!body) return;
    body.style.display = body.style.display === 'none' ? 'grid' : 'none';
}

function getFilteredTransactions() {
    const q = state.searchQuery.trim().toLowerCase();
    return state.transactions.filter(tx => {
        if (state.activeFilter === 'expense' && tx.targetType !== 'expense') return false;
        if (state.activeFilter === 'investment' && tx.targetType !== 'investment') return false;
        if (state.activeFilter === 'income' && tx.targetType !== 'income') return false;
        if (state.activeFilter === 'uncategorized' && tx.category !== 'Other') return false;
        if (state.activeFilter === 'duplicates' && !tx.isDuplicate) return false;
        if (q) {
            const hay = `${tx.merchant} ${tx.rawDescription} ${tx.category} ${tx.date}`.toLowerCase();
            if (!hay.includes(q)) return false;
        }
        return true;
    });
}

/**
 * Render KPI summary, closing balance sync toggle, and editable transaction table.
 */
export function renderTransactionsReview() {
    const txs = state.transactions;
    const selectedTxs = txs.filter(t => t.selected && t.targetType !== 'ignore');
    const debitSum = txs.filter(t => t.direction === 'debit').reduce((s, t) => s + t.amount, 0);
    const creditSum = txs.filter(t => t.direction === 'credit').reduce((s, t) => s + t.amount, 0);
    const selectedSum = selectedTxs.reduce((s, t) => s + t.amount, 0);
    const uncatCount = txs.filter(t => t.category === 'Other' && t.targetType !== 'ignore').length;
    const dupCount = txs.filter(t => t.isDuplicate).length;

    const kpiEl = document.getElementById('stmtReviewKpis');
    if (kpiEl) {
        const rec = state.reconciliation;
        const recBadgeHtml = rec && rec.checked > 0
            ? `<div class="stmt-kpi-pill" title="Order: ${escapeHtml(rec.detectedOrder)}${rec.autoCorrected ? ` • Auto-corrected ${rec.autoCorrected} Cr/Dr direction(s)` : ''}">
                <span class="stmt-kpi-label">Balance Check</span>
                <span class="stmt-kpi-val ${rec.mismatches === 0 ? 'text-success' : 'text-warning'}">${rec.verified}/${rec.checked} ${rec.mismatches === 0 ? 'Verified' : `(${rec.mismatches} off)`}</span>
            </div>`
            : '';
        const bankBadgeHtml = state.bankProfile?.name
            ? `<div class="stmt-kpi-pill">
                <span class="stmt-kpi-label">Detected Format</span>
                <span class="stmt-kpi-val text-info">${escapeHtml(state.bankProfile.name)}</span>
            </div>`
            : '';

        kpiEl.innerHTML = `
            ${bankBadgeHtml}
            <div class="stmt-kpi-pill">
                <span class="stmt-kpi-label">Parsed</span>
                <span class="stmt-kpi-val">${txs.length}</span>
            </div>
            <div class="stmt-kpi-pill">
                <span class="stmt-kpi-label">Total Debits</span>
                <span class="stmt-kpi-val text-danger">${importerBridge.formatCurrency(debitSum)}</span>
            </div>
            <div class="stmt-kpi-pill">
                <span class="stmt-kpi-label">Total Credits</span>
                <span class="stmt-kpi-val text-success">${importerBridge.formatCurrency(creditSum)}</span>
            </div>
            <div class="stmt-kpi-pill">
                <span class="stmt-kpi-label">Selected (${selectedTxs.length})</span>
                <span class="stmt-kpi-val text-primary">${importerBridge.formatCurrency(selectedSum)}</span>
            </div>
            <div class="stmt-kpi-pill">
                <span class="stmt-kpi-label">Uncategorized</span>
                <span class="stmt-kpi-val ${uncatCount > 0 ? 'text-warning' : 'text-success'}">${uncatCount}</span>
            </div>
            ${recBadgeHtml}
            ${dupCount > 0 ? `
            <div class="stmt-kpi-pill">
                <span class="stmt-kpi-label">Duplicates</span>
                <span class="stmt-kpi-val text-warning">${dupCount}</span>
            </div>` : ''}
        `;
    }

    // Optional closing balance sync banner if linked bank/card + closing balance detected
    const balSyncWrap = document.getElementById('stmtClosingBalanceSyncWrap');
    if (balSyncWrap) {
        if (state.linkedAccountKey && state.closingBalance !== null && state.closingBalance > 0) {
            balSyncWrap.style.display = 'flex';
            const balText = document.getElementById('stmtClosingBalanceText');
            if (balText) {
                balText.textContent = `Also update linked account balance for ${importerBridge.getCurrentMonth()} to detected closing balance (${importerBridge.formatCurrency(state.closingBalance)})`;
            }
        } else {
            balSyncWrap.style.display = 'none';
        }
    }

    const tbody = document.getElementById('stmtReviewTableBody');
    if (!tbody) return;

    const filtered = getFilteredTransactions();
    if (filtered.length === 0) {
        tbody.innerHTML = `
            <tr>
                <td colspan="7" class="text-center py-4 text-muted">
                    No transactions match the current filter.
                </td>
            </tr>`;
        return;
    }

    tbody.innerHTML = filtered.map(tx => {
        const catOptions = EXPENSE_CATEGORIES.map(c =>
            `<option value="${escapeHtml(c)}" ${tx.category === c ? 'selected' : ''}>${escapeHtml(c)}</option>`
        ).join('');

        const amountClass = tx.direction === 'credit' ? 'text-success' : 'text-danger';
        const amountPrefix = tx.direction === 'credit' ? '+' : '-';

        return `
            <tr class="${tx.isDuplicate ? 'stmt-row-duplicate' : ''} ${!tx.selected ? 'stmt-row-dimmed' : ''}" data-tx-id="${escapeHtml(tx.id)}">
                <td>
                    <input type="checkbox" class="form-check-input" ${tx.selected ? 'checked' : ''} onchange="window.toggleStatementTxSelected('${escapeHtml(tx.id)}', this.checked)" aria-label="Select transaction">
                </td>
                <td>
                    <div class="stmt-date-cell">${escapeHtml(tx.date)}</div>
                    ${tx.isDuplicate ? `<span class="badge bg-warning text-dark stmt-dup-badge" title="${escapeHtml(tx.duplicateReason || 'Potential duplicate')}">Duplicate?</span>` : tx.amountMatchWarning ? `<span class="badge bg-info text-dark stmt-dup-badge" title="${escapeHtml(tx.amountMatchWarning)}">Same ₹?</span>` : ''}
                </td>
                <td>
                    <input type="text" class="stmt-inline-input" value="${escapeHtml(tx.merchant)}" onchange="window.updateStatementTxField('${escapeHtml(tx.id)}', 'merchant', this.value)" title="${escapeHtml(tx.rawDescription)}">
                    <div class="stmt-raw-desc" title="${escapeHtml(tx.rawDescription)}">${tx.remark ? `<strong>${escapeHtml(tx.remark)}</strong> &middot; ` : ''}${tx.refNo ? `Ref: ${escapeHtml(tx.refNo)} &middot; ` : ''}${escapeHtml(tx.rawDescription)}</div>
                </td>
                <td>
                    <select class="stmt-inline-select" onchange="window.updateStatementTxCategory('${escapeHtml(tx.id)}', this.value)">
                        ${catOptions}
                    </select>
                </td>
                <td>
                    <select class="stmt-inline-select stmt-type-select" onchange="window.updateStatementTxField('${escapeHtml(tx.id)}', 'targetType', this.value)">
                        <option value="expense" ${tx.targetType === 'expense' ? 'selected' : ''}>Expense</option>
                        <option value="investment" ${tx.targetType === 'investment' ? 'selected' : ''}>Investment</option>
                        <option value="income" ${tx.targetType === 'income' ? 'selected' : ''}>Income</option>
                        <option value="ignore" ${tx.targetType === 'ignore' ? 'selected' : ''}>Skip</option>
                    </select>
                </td>
                <td class="text-end fw-semibold ${amountClass}" style="white-space:nowrap;">
                    <button type="button" class="btn btn-sm p-0 border-0 bg-transparent fw-semibold ${amountClass}" onclick="window.toggleStatementTxDirection('${escapeHtml(tx.id)}')" title="Click to toggle Debit / Credit${tx.balanceVerified === true ? ' • Balance verified' : tx.balanceVerified === false ? ' • Balance mismatch' : ''}">
                        ${amountPrefix}${importerBridge.formatCurrency(tx.amount)}
                        <span style="font-size:0.65rem;opacity:0.75;margin-left:2px;">${tx.direction === 'credit' ? 'CR' : 'DR'}</span>
                    </button>
                </td>
            </tr>
        `;
    }).join('');
}

export function setStatementFilter(filterKey, btnEl) {
    state.activeFilter = filterKey;
    document.querySelectorAll('#stmtFilterChips .insight-chip').forEach(b => b.classList.remove('active'));
    if (btnEl) btnEl.classList.add('active');
    renderTransactionsReview();
}

export function setStatementSearch(query) {
    state.searchQuery = String(query || '');
    renderTransactionsReview();
}

function recheckDuplicates() {
    state.transactions = markDuplicateTransactions(state.transactions, importerBridge.getFinanceData() || {});
}

export function toggleStatementTxSelected(txId, checked) {
    const tx = state.transactions.find(t => t.id === txId);
    if (!tx) return;
    tx.selected = Boolean(checked);
    tx.userToggled = true;
    renderTransactionsReview();
}

export function toggleStatementTxDirection(txId) {
    const tx = state.transactions.find(t => t.id === txId);
    if (!tx) return;
    tx.direction = tx.direction === 'credit' ? 'debit' : 'credit';
    tx.targetType = tx.direction === 'credit' ? 'income' : (tx.category === 'Investments & SIP' ? 'investment' : 'expense');
    if (tx.direction === 'credit' && tx.category !== 'Refund & Cashback' && tx.category !== 'Salary & Income') {
        tx.category = 'Salary & Income';
    } else if (tx.direction === 'debit' && (tx.category === 'Salary & Income' || tx.category === 'Refund & Cashback')) {
        tx.category = 'Other';
    }
    tx.userToggled = false;
    recheckDuplicates();
    renderTransactionsReview();
}

export function updateStatementTxField(txId, field, value) {
    const tx = state.transactions.find(t => t.id === txId);
    if (!tx) return;
    tx[field] = value;
    if (field === 'targetType') {
        tx.userToggled = false;
        tx.selected = value !== 'ignore';
    }
    if (field === 'merchant' || field === 'targetType') {
        recheckDuplicates();
    }
    renderTransactionsReview();
}

export function updateStatementTxCategory(txId, category) {
    const tx = state.transactions.find(t => t.id === txId);
    if (!tx) return;
    tx.category = category;
    tx.userToggled = false;
    if (category === 'Investments & SIP') tx.targetType = 'investment';
    else if (category === 'Salary & Income' || category === 'Refund & Cashback') tx.targetType = 'income';
    else if (category === 'Card Payment & Transfers') {
        tx.targetType = 'ignore';
        tx.selected = false;
    } else if (tx.targetType === 'ignore') {
        tx.targetType = 'expense';
        tx.selected = true;
    }
    recheckDuplicates();
    renderTransactionsReview();
}

export function bulkSelectStatementTxs(mode) {
    state.transactions.forEach(tx => {
        tx.userToggled = true;
        if (mode === 'all-non-dup') {
            tx.selected = !tx.isDuplicate && tx.targetType !== 'ignore';
        } else if (mode === 'debits-only') {
            tx.selected = !tx.isDuplicate && tx.direction === 'debit' && tx.targetType !== 'ignore';
        } else if (mode === 'none') {
            tx.selected = false;
        }
    });
    renderTransactionsReview();
}

/**
 * Use NVIDIA AI service to clean merchant names and categorize ambiguous/uncategorized transactions.
 */
export async function enhanceCategorizationWithAI() {
    if (state.isAiRunning) return;

    const candidates = state.transactions.filter(tx =>
        tx.targetType !== 'ignore' && (tx.category === 'Other' || tx.confidence === 'low')
    );
    const targetList = candidates.length > 0
        ? candidates.slice(0, 45)
        : state.transactions.filter(tx => tx.targetType !== 'ignore').slice(0, 45);

    if (targetList.length === 0) {
        importerBridge.showToast('All transactions are already categorized!', 'info');
        return;
    }

    const aiBtn = document.getElementById('stmtAiCategorizeBtn');
    const origHtml = aiBtn?.innerHTML;
    state.isAiRunning = true;
    if (aiBtn) {
        aiBtn.disabled = true;
        aiBtn.innerHTML = '<span class="spinner-border spinner-border-sm me-1"></span> AI Categorizing...';
    }

    try {
        const itemsPayload = targetList.map(tx => ({
            id: tx.id,
            desc: tx.rawDescription.slice(0, 90),
            direction: tx.direction,
            amount: tx.amount
        }));

        const prompt = `You are a financial transaction categorizer for an Indian personal finance tracker.
For each transaction below, return:
- cleanMerchant: crisp 1-3 word merchant/payee name
- category: MUST be strictly one of: ${JSON.stringify(EXPENSE_CATEGORIES)}
- targetType: one of "expense", "investment", "income", "ignore" (use "ignore" for credit card bill payments or self-transfers)

Transactions:
${JSON.stringify(itemsPayload)}

Respond ONLY with a valid JSON array of objects: [{"id":"...","cleanMerchant":"...","category":"...","targetType":"..."}]`;

        const res = await callNvidiaChat([{ role: 'user', content: prompt }], {
            temperature: 0.1,
            maxTokens: 2500
        });

        let raw = (res.content || '').trim();
        const start = raw.indexOf('[');
        const end = raw.lastIndexOf(']');
        if (start === -1 || end === -1) {
            throw new Error('Unexpected AI response format');
        }
        const parsedArr = JSON.parse(raw.slice(start, end + 1));

        let updatedCount = 0;
        parsedArr.forEach(item => {
            const tx = state.transactions.find(t => t.id === item.id);
            if (!tx) return;
            if (item.cleanMerchant && typeof item.cleanMerchant === 'string') {
                tx.merchant = item.cleanMerchant.trim().slice(0, 65);
            }
            if (item.category && EXPENSE_CATEGORIES.includes(item.category)) {
                tx.category = item.category;
            }
            if (['expense', 'investment', 'income', 'ignore'].includes(item.targetType)) {
                tx.targetType = item.targetType;
                if (item.targetType === 'ignore') tx.selected = false;
            }
            tx.confidence = 'high';
            updatedCount++;
        });

        recheckDuplicates();
        renderTransactionsReview();
        importerBridge.showToast(`AI categorized ${updatedCount} transactions!`, 'success');
    } catch (err) {
        console.error('AI categorization error:', err);
        importerBridge.showToast(`AI categorization unavailable: ${err.message}`, 'warning');
    } finally {
        state.isAiRunning = false;
        if (aiBtn) {
            aiBtn.disabled = false;
            aiBtn.innerHTML = origHtml;
        }
    }
}

/**
 * Resolve linked account display label for tagging imported notes.
 */
function getLinkedAccountLabel() {
    if (!state.linkedAccountKey) return '';
    const [kind, id] = state.linkedAccountKey.split(':');
    const data = importerBridge.getFinanceData() || {};
    if (kind === 'bank') {
        const bank = data.banks?.[id];
        return bank ? `${bank.name || bank.bankName || 'Bank'}` : '';
    }
    if (kind === 'card') {
        const card = data.creditCards?.[id];
        return card ? `${card.name || 'Card'}` : '';
    }
    return '';
}

/**
 * Find or create an investment category ID for imported investments.
 */
async function resolveInvestmentCategoryId(financeData, month) {
    const categories = Object.entries(financeData.categories || {});
    const preferred = categories.find(([, c]) => /mutual|sip|stock|invest/i.test(c?.name || ''));
    if (preferred) return preferred[0];
    if (categories.length > 0) return categories[0][0];

    if (typeof importerBridge.addCategory === 'function') {
        const created = await importerBridge.addCategory({
            name: 'Investments & SIP',
            icon: 'bi-graph-up-arrow',
            color: '#3ddc84',
            createdMonth: month
        });
        if (created?.success && created.id) return created.id;
    }
    return null;
}

/**
 * Commit selected transactions to Firebase via Finance Tracker service functions.
 */
export async function executeStatementImport() {
    if (state.isImporting) return;

    const toImport = state.transactions.filter(tx => tx.selected && tx.targetType !== 'ignore');
    if (toImport.length === 0) {
        importerBridge.showToast('Select at least one transaction to import.', 'warning');
        return;
    }

    state.isImporting = true;
    const importBtn = document.getElementById('stmtExecuteImportBtn');
    const progressWrap = document.getElementById('stmtImportProgressWrap');
    const progressBar = document.getElementById('stmtImportProgressBar');
    const progressText = document.getElementById('stmtImportProgressText');

    if (importBtn) importBtn.disabled = true;
    if (progressWrap) progressWrap.style.display = 'block';

    const defaultStatus = document.getElementById('stmtDefaultPaidStatus')?.value || 'paid';
    const isPaidDefault = defaultStatus === 'paid';
    const linkedLabel = getLinkedAccountLabel();
    const financeData = importerBridge.getFinanceData() || {};

    let expensesAdded = 0;
    let investmentsAdded = 0;
    let incomeMonthsUpdated = 0;
    let failedCount = 0;
    const incomeDeltasByMonth = {};
    let investmentCategoryCache = null;

    try {
        for (let i = 0; i < toImport.length; i++) {
            const tx = toImport[i];
            const txMonth = tx.month || importerBridge.getCurrentMonth();
            const pct = Math.round(((i + 1) / toImport.length) * 100);
            if (progressBar) progressBar.style.width = `${pct}%`;
            if (progressText) progressText.textContent = `Importing ${i + 1} of ${toImport.length}: ${tx.merchant}`;

            const noteParts = [`Imported from ${state.file?.name || 'statement'}`];
            if (linkedLabel) noteParts.push(`Account: ${linkedLabel}`);
            if (tx.refNo) noteParts.push(`Ref: ${tx.refNo}`);
            if (tx.remark && tx.remark !== 'POS' && tx.remark !== 'ATW') noteParts.push(`Note: ${tx.remark}`);
            if (tx.rawDescription && tx.rawDescription !== tx.merchant) {
                noteParts.push(tx.rawDescription.slice(0, 80));
            }
            const notes = noteParts.join(' | ');

            if (tx.targetType === 'expense') {
                if (typeof importerBridge.addCreditCard === 'function') {
                    const res = await importerBridge.addCreditCard({
                        type: 'general-expense',
                        name: tx.merchant,
                        issuer: tx.category || 'Other',
                        outstandingBalance: tx.amount,
                        expenseDate: tx.date,
                        notes,
                        isPaid: isPaidDefault,
                        color: '#7289ff',
                        importFingerprint: tx.fingerprint || ''
                    }, txMonth);
                    if (res?.success) expensesAdded++;
                    else failedCount++;
                }
            } else if (tx.targetType === 'investment') {
                if (!investmentCategoryCache) {
                    investmentCategoryCache = await resolveInvestmentCategoryId(financeData, txMonth);
                }
                if (investmentCategoryCache && typeof importerBridge.addCategoryItem === 'function') {
                    const res = await importerBridge.addCategoryItem(investmentCategoryCache, {
                        name: tx.merchant,
                        amount: tx.amount,
                        month: txMonth,
                        date: tx.date,
                        notes,
                        importFingerprint: tx.fingerprint || ''
                    });
                    if (res?.success) investmentsAdded++;
                    else failedCount++;
                } else {
                    failedCount++;
                }
            } else if (tx.targetType === 'income') {
                if (!incomeDeltasByMonth[txMonth]) {
                    incomeDeltasByMonth[txMonth] = { salary: 0, otherIncome: 0, fingerprints: {} };
                }
                if (tx.category === 'Salary & Income' && /salary|payroll|stipend/i.test(tx.rawDescription)) {
                    incomeDeltasByMonth[txMonth].salary += tx.amount;
                } else {
                    incomeDeltasByMonth[txMonth].otherIncome += tx.amount;
                }
                if (tx.fingerprint) {
                    incomeDeltasByMonth[txMonth].fingerprints[tx.fingerprint] = true;
                }
            }
        }

        // Apply aggregated monthly income updates safely on top of existing income
        for (const [monthKey, delta] of Object.entries(incomeDeltasByMonth)) {
            if (typeof importerBridge.saveIncome === 'function') {
                const existing = financeData.income?.[monthKey] || { salary: 0, otherIncome: 0 };
                const mergedFingerprints = {
                    ...(existing.importedFingerprints || {}),
                    ...delta.fingerprints
                };
                const res = await importerBridge.saveIncome(monthKey, {
                    salary: (Number(existing.salary) || 0) + delta.salary,
                    otherIncome: (Number(existing.otherIncome) || 0) + delta.otherIncome,
                    importedFingerprints: mergedFingerprints
                });
                if (res?.success) incomeMonthsUpdated++;
                else failedCount++;
            }
        }

        // Optional closing balance sync
        const syncBalCheckbox = document.getElementById('stmtSyncClosingBalanceCheckbox');
        let balanceSynced = false;
        if (syncBalCheckbox?.checked && state.linkedAccountKey && state.closingBalance !== null) {
            const [kind, id] = state.linkedAccountKey.split(':');
            const activeMonth = importerBridge.getCurrentMonth();
            if (kind === 'bank' && typeof importerBridge.updateBank === 'function') {
                const res = await importerBridge.updateBank(id, { balance: state.closingBalance }, activeMonth);
                balanceSynced = Boolean(res?.success);
            } else if (kind === 'card' && typeof importerBridge.updateCreditCard === 'function') {
                const res = await importerBridge.updateCreditCard(id, { outstandingBalance: state.closingBalance }, activeMonth);
                balanceSynced = Boolean(res?.success);
            }
        }

        // Show Step 3 completion summary
        const summaryEl = document.getElementById('stmtImportCompleteSummary');
        if (summaryEl) {
            summaryEl.innerHTML = `
                <div class="stmt-complete-icon"><i class="bi bi-check-circle-fill"></i></div>
                <h4>Statement Import Complete</h4>
                <p class="text-muted mb-3">Transactions have been categorized and saved to your Finance Tracker.</p>
                <div class="stmt-complete-stats">
                    <div class="stmt-kpi-pill"><span class="stmt-kpi-label">Expenses Added</span><span class="stmt-kpi-val text-primary">${expensesAdded}</span></div>
                    <div class="stmt-kpi-pill"><span class="stmt-kpi-label">Investments Added</span><span class="stmt-kpi-val text-success">${investmentsAdded}</span></div>
                    <div class="stmt-kpi-pill"><span class="stmt-kpi-label">Income Months Updated</span><span class="stmt-kpi-val text-info">${incomeMonthsUpdated}</span></div>
                    ${failedCount > 0 ? `<div class="stmt-kpi-pill"><span class="stmt-kpi-label">Failed</span><span class="stmt-kpi-val text-danger">${failedCount}</span></div>` : ''}
                </div>
                ${balanceSynced ? `<div class="alert alert-success mt-3 mb-0 py-2 px-3" style="font-size:0.85rem;">Linked account balance updated to ${importerBridge.formatCurrency(state.closingBalance)}.</div>` : ''}
            `;
        }

        renderStep(3);
        importerBridge.refreshUI();
        importerBridge.showToast(
            `Imported ${expensesAdded + investmentsAdded} entries${incomeMonthsUpdated ? ` and updated ${incomeMonthsUpdated} income month(s)` : ''}!`,
            'success'
        );
    } catch (err) {
        console.error('Statement import error:', err);
        importerBridge.showToast('Error importing statement: ' + err.message, 'error');
    } finally {
        state.isImporting = false;
        if (importBtn) importBtn.disabled = false;
        if (progressWrap) progressWrap.style.display = 'none';
    }
}

export function goBackToUploadStep() {
    renderStep(1);
}

// Expose inline handlers cleanly
if (typeof window !== 'undefined') {
    window.openStatementImportModal = openStatementImportModal;
    window.closeStatementImportModal = closeStatementImportModal;
    window.parseUploadedStatement = parseUploadedStatement;
    window.applyManualColumnMapping = applyManualColumnMapping;
    window.toggleColumnMapperPanel = toggleColumnMapperPanel;
    window.setStatementFilter = setStatementFilter;
    window.setStatementSearch = setStatementSearch;
    window.toggleStatementTxSelected = toggleStatementTxSelected;
    window.toggleStatementTxDirection = toggleStatementTxDirection;
    window.updateStatementTxField = updateStatementTxField;
    window.updateStatementTxCategory = updateStatementTxCategory;
    window.bulkSelectStatementTxs = bulkSelectStatementTxs;
    window.enhanceCategorizationWithAI = enhanceCategorizationWithAI;
    window.executeStatementImport = executeStatementImport;
    window.goBackToUploadStep = goBackToUploadStep;
}

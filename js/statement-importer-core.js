/**
 * Statement Importer Core Engine (Pure / Testable)
 *
 * Parses bank & credit card statements from CSV, Excel rows, and PDF text lines,
 * normalizes dates/amounts/merchants, detects potential duplicates against existing
 * finance data, and auto-categorizes transactions via deterministic rules
 * (with optional AI batch prompt builder).
 *
 * @module statement-importer-core
 */

export const EXPENSE_CATEGORIES = [
    'Food & Dining',
    'Groceries',
    'Shopping',
    'Travel & Fuel',
    'Bills & Utilities',
    'Rent & Housing',
    'Entertainment & Subscriptions',
    'Health & Medical',
    'Insurance',
    'Education',
    'Investments & SIP',
    'Loan & EMI',
    'Card Payment & Transfers',
    'ATM & Cash',
    'Salary & Income',
    'Refund & Cashback',
    'Other'
];

const MONTH_MAP = {
    jan: 1, january: 1,
    feb: 2, february: 2,
    mar: 3, march: 3,
    apr: 4, april: 4,
    may: 5,
    jun: 6, june: 6,
    jul: 7, july: 7,
    aug: 8, august: 8,
    sep: 9, sept: 9, september: 9,
    oct: 10, october: 10,
    nov: 11, november: 11,
    dec: 12, december: 12
};

/**
 * Built-in deterministic categorization rules tailored for Indian & global merchants.
 * Checked in priority order.
 */
const CATEGORY_RULES = [
    {
        category: 'Card Payment & Transfers',
        targetType: 'ignore',
        confidence: 'high',
        keywords: [
            'credit card payment', 'cc payment', 'card bill', 'bbps', 'cred club', 'cred.club',
            'autopay cr card', 'billdesk cc', 'self transfer', 'own account', 'internal transfer',
            'sweep transfer', 'neft-cr-self', 'imps-self'
        ]
    },
    {
        category: 'Investments & SIP',
        targetType: 'investment',
        confidence: 'high',
        keywords: [
            'zerodha', 'coin by zerodha', 'groww', 'kuvera', 'indmoney', 'upstox', 'angel one',
            'angel broking', 'kite', 'iccl', 'indian clearing corp', 'cdsl', 'nsdl', 'cams',
            'kfintech', 'karvy', 'mutual fund', 'mutual funds', 'sip', 'ppf', 'nps',
            'sovereign gold', 'etf', 'goldbees', 'niftybees', 'smallcase', 'scripbox',
            'etmoney', 'paytm money', 'motilal oswal', 'hdfc mf', 'sbi mf', 'icici pru mf',
            'nippon india', 'axis mf', 'parag parikh', 'ppfas'
        ]
    },
    {
        category: 'Loan & EMI',
        targetType: 'expense',
        confidence: 'high',
        keywords: [
            'emi', 'loan recovery', 'bajaj finserv', 'bajaj finance', 'home loan', 'car loan',
            'personal loan', 'nach', 'ecs dr', 'ach dr', 'hdfc ltd', 'lic housing', 'tata capital'
        ]
    },
    {
        category: 'Insurance',
        targetType: 'expense',
        confidence: 'high',
        keywords: [
            'lic of india', 'life insurance', 'hdfc life', 'icici pru life', 'max life',
            'sbi life', 'tata aia', 'care health', 'star health', 'niva bupa', 'hdfc ergo',
            'icici lombard', 'bajaj allianz', 'acko', 'digit insurance', 'policybazaar', 'insurance'
        ]
    },
    {
        category: 'Salary & Income',
        targetType: 'income',
        confidence: 'high',
        direction: 'credit',
        keywords: [
            'salary', 'payroll', 'stipend', 'neft cr', 'rtgs cr', 'dividend', 'interest credit',
            'int.pd', 'savings interest', 'int pd', 'bonus', 'reimbursement', 'freelance'
        ]
    },
    {
        category: 'Refund & Cashback',
        targetType: 'income',
        confidence: 'medium',
        direction: 'credit',
        keywords: [
            'refund', 'cashback', 'reversal', 'rev-', 'chargeback', 'reward credit',
            'rewards payout', 'reward payout', 'reward', 'rewards'
        ]
    },
    {
        category: 'Food & Dining',
        targetType: 'expense',
        confidence: 'high',
        keywords: [
            'swiggy', 'zomato', 'eatsure', 'dominos', "domino's", 'pizza hut', 'mcdonald', 'mcdonalds',
            'kfc', 'burger king', 'starbucks', 'cafe coffee day', 'ccd', 'third wave', 'blue tokai',
            'haldiram', 'haldirams', 'barbeque nation', 'bikanervala', 'subway', 'wow momo', 'behrouz',
            'faasos', 'oven story', 'chaayos', 'restaurant', 'restaurants', 'bakery', 'bistro', 'dining', 'cafe'
        ]
    },
    {
        category: 'Groceries',
        targetType: 'expense',
        confidence: 'high',
        keywords: [
            'blinkit', 'zepto', 'instamart', 'bigbasket', 'bbdaily', 'dmart', 'd-mart',
            'reliance fresh', 'reliance smart', 'jiomart', 'more supermarket', 'spar', 'natures basket',
            'star bazaar', 'milk', 'country delight', 'milkbasket', 'supr daily', 'grocery', 'groceries',
            'supermarket', 'kirana', 'vegetables', 'fruits'
        ]
    },
    {
        category: 'Travel & Fuel',
        targetType: 'expense',
        confidence: 'high',
        keywords: [
            'uber', 'ola', 'rapido', 'namma yatri', 'blusmart', 'meru', 'irctc', 'indian rail',
            'indigo', 'air india', 'vistara', 'akasa', 'spicejet', 'makemytrip', 'goibibo',
            'cleartrip', 'easemytrip', 'yatra', 'redbus', 'abhibus', 'ixigo', 'metro', 'bmrcl',
            'dmrc', 'fastag', 'toll', 'hpcl', 'bpcl', 'iocl', 'indian oil', 'bharat petroleum',
            'hindustan petroleum', 'shell', 'nayara', 'petrol', 'diesel', 'fuel', 'fuels', 'parking',
            'train ticket', 'train', 'rail', 'bus ticket', 'flight', 'airbnb', 'oyo', 'booking.com', 'agoda', 'hotel'
        ]
    },
    {
        category: 'Bills & Utilities',
        targetType: 'expense',
        confidence: 'high',
        keywords: [
            'electricity', 'bescom', 'msedcl', 'tata power', 'adani electricity', 'bses', 'tneb',
            'torrent power', 'cesc', 'uppcl', 'airtel', 'jio', 'vodafone', 'vi', 'bsnl',
            'act fibernet', 'hathway', 'broadband', 'dth', 'tata play', 'tatasky', 'dish tv',
            'indane', 'hp gas', 'bharat gas', 'mahanagar gas', 'igl', 'adani gas', 'water bill',
            'bwssb', 'municipal', 'recharge', 'postpaid', 'prepaid', 'utility'
        ]
    },
    {
        category: 'Rent & Housing',
        targetType: 'expense',
        confidence: 'high',
        keywords: [
            'rent', 'nobroker', 'mygate', 'adda', 'apnacomplex', 'society maintenance',
            'maintenance', 'urban company', 'urbanclap', 'housekeeping', 'plumber', 'electrician',
            'ikea', 'pepperfry', 'home centre', 'wakefit'
        ]
    },
    {
        category: 'Entertainment & Subscriptions',
        targetType: 'expense',
        confidence: 'high',
        keywords: [
            'netflix', 'spotify', 'amazon prime', 'prime video', 'hotstar', 'disney', 'sonyliv',
            'zee5', 'jiocinema', 'youtube', 'apple.com/bill', 'apple services', 'google play',
            'google one', 'chatgpt', 'openai', 'claude', 'anthropic', 'adobe', 'microsoft 365',
            'bookmyshow', 'pvr', 'inox', 'cinepolis', 'steam', 'playstation', 'xbox', 'kindle'
        ]
    },
    {
        category: 'Health & Medical',
        targetType: 'expense',
        confidence: 'high',
        keywords: [
            'apollo', 'pharmeasy', '1mg', 'tata 1mg', 'netmeds', 'medplus', 'practo',
            'thyrocare', 'lal pathlabs', 'metropolis', 'manipal', 'fortis', 'max healthcare',
            'narayana', 'hospital', 'clinic', 'pharmacy', 'chemist', 'dental', 'diagnostic',
            'cult.fit', 'cultfit', 'gym', 'fitness'
        ]
    },
    {
        category: 'Shopping',
        targetType: 'expense',
        confidence: 'high',
        keywords: [
            'amazon', 'amzn', 'flipkart', 'myntra', 'ajio', 'nykaa', 'meesho', 'tatacliq',
            'tata cliq', 'croma', 'reliance digital', 'vijay sales', 'decathlon', 'uniqlo',
            'zara', 'h&m', 'westside', 'zudio', 'lifestyle', 'shoppers stop', 'pantaloons',
            'lenskart', 'firstcry', 'titan', 'tanishq', 'apple store'
        ]
    },
    {
        category: 'Education',
        targetType: 'expense',
        confidence: 'medium',
        keywords: [
            'udemy', 'coursera', 'edx', 'upgrad', 'scaler', 'byju', 'byjus', 'unacademy', 'school',
            'college', 'university', 'tuition', 'exam fee', 'books', 'bookstore', 'crossword'
        ]
    },
    {
        category: 'ATM & Cash',
        targetType: 'expense',
        confidence: 'medium',
        keywords: ['atm', 'atm withdrawal', 'cash withdrawal', 'nwd', 'cwl', 'atw']
    }
];

function escapeRegex(str) {
    return str.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

const COMPILED_CATEGORY_RULES = CATEGORY_RULES.map(rule => ({
    ...rule,
    patterns: rule.keywords.map(kw => new RegExp(`(?<![a-z0-9])${escapeRegex(kw.trim())}(?![a-z0-9])`, 'i'))
}));

/**
 * Parse a single CSV line respecting RFC-4180 quotes.
 * @param {string} line
 * @param {string} delimiter
 * @returns {string[]}
 */
export function parseDelimitedLine(line, delimiter = ',') {
    const cells = [];
    let current = '';
    let inQuotes = false;

    for (let i = 0; i < line.length; i++) {
        const ch = line[i];
        if (inQuotes) {
            if (ch === '"') {
                if (i + 1 < line.length && line[i + 1] === '"') {
                    current += '"';
                    i++;
                } else {
                    inQuotes = false;
                }
            } else {
                current += ch;
            }
        } else if (ch === '"') {
            inQuotes = true;
        } else if (ch === delimiter) {
            cells.push(current.trim());
            current = '';
        } else {
            current += ch;
        }
    }
    cells.push(current.trim());
    return cells;
}

/**
 * Detect most likely delimiter from sample lines.
 * @param {string} text
 * @returns {string}
 */
export function detectDelimiter(text) {
    const sampleLines = String(text || '')
        .split(/\r?\n/)
        .map(l => l.trim())
        .filter(Boolean)
        .slice(0, 15);
    const candidates = [',', '\t', ';', '|'];
    let best = ',';
    let bestScore = -1;

    for (const delim of candidates) {
        const counts = sampleLines.map(l => parseDelimitedLine(l, delim).length);
        const multiColRows = counts.filter(c => c >= 3).length;
        const avgCols = counts.reduce((a, b) => a + b, 0) / (counts.length || 1);
        const score = multiColRows * 10 + avgCols;
        if (score > bestScore && avgCols > 1.5) {
            bestScore = score;
            best = delim;
        }
    }
    return best;
}

/**
 * Convert CSV/TSV text into a 2D array of rows.
 * @param {string} csvText
 * @returns {string[][]}
 */
export function parseCsvToRows(csvText) {
    if (!csvText || typeof csvText !== 'string') return [];
    const cleaned = csvText.replace(/^\uFEFF/, '');
    const delimiter = detectDelimiter(cleaned);

    // Handle multiline quoted cells cleanly
    const rows = [];
    let currentRow = [];
    let currentCell = '';
    let inQuotes = false;

    for (let i = 0; i < cleaned.length; i++) {
        const ch = cleaned[i];
        if (inQuotes) {
            if (ch === '"') {
                if (i + 1 < cleaned.length && cleaned[i + 1] === '"') {
                    currentCell += '"';
                    i++;
                } else {
                    inQuotes = false;
                }
            } else {
                currentCell += ch;
            }
        } else if (ch === '"') {
            inQuotes = true;
        } else if (ch === delimiter) {
            currentRow.push(currentCell.trim());
            currentCell = '';
        } else if (ch === '\r') {
            if (cleaned[i + 1] === '\n') i++;
            currentRow.push(currentCell.trim());
            if (currentRow.some(c => c !== '')) rows.push(currentRow);
            currentRow = [];
            currentCell = '';
        } else if (ch === '\n') {
            currentRow.push(currentCell.trim());
            if (currentRow.some(c => c !== '')) rows.push(currentRow);
            currentRow = [];
            currentCell = '';
        } else {
            currentCell += ch;
        }
    }

    if (currentCell.length > 0 || currentRow.length > 0) {
        currentRow.push(currentCell.trim());
        if (currentRow.some(c => c !== '')) rows.push(currentRow);
    }

    return rows;
}

/**
 * Parse various date formats (DD/MM/YYYY, DD-MMM-YY, YYYY-MM-DD, Excel serial) into YYYY-MM-DD.
 * Assumes DD/MM/YYYY for ambiguous slash/dash numeric dates (standard for Indian bank statements)
 * unless the first token > 12 (clearly day) or second token > 12 (US MM/DD/YYYY fallback).
 * @param {string|number|Date} rawDate
 * @returns {string|null} YYYY-MM-DD or null
 */
export function normalizeStatementDate(rawDate) {
    if (rawDate === null || rawDate === undefined || rawDate === '') return null;

    if (rawDate instanceof Date && !Number.isNaN(rawDate.getTime())) {
        return `${rawDate.getFullYear()}-${String(rawDate.getMonth() + 1).padStart(2, '0')}-${String(rawDate.getDate()).padStart(2, '0')}`;
    }

    // Excel serial date (between 1990 and 2100)
    if (typeof rawDate === 'number' && Number.isFinite(rawDate) && rawDate > 30000 && rawDate < 80000) {
        const utcDays = Math.floor(rawDate - 25569);
        const dateObj = new Date(utcDays * 86400 * 1000);
        if (!Number.isNaN(dateObj.getTime())) {
            return `${dateObj.getUTCFullYear()}-${String(dateObj.getUTCMonth() + 1).padStart(2, '0')}-${String(dateObj.getUTCDate()).padStart(2, '0')}`;
        }
    }

    const str = String(rawDate).trim().replace(/\s+/g, ' ');
    if (!str) return null;

    // Numeric Excel serial string
    if (/^\d{5}(\.\d+)?$/.test(str)) {
        const serial = Number(str);
        if (serial > 30000 && serial < 80000) {
            return normalizeStatementDate(serial);
        }
    }

    // Strip trailing time if present (e.g. "12/08/2026 14:32:10" or "2026-08-12T10:00:00")
    const datePart = str.split(/[T\s](?=\d{1,2}:\d{2})/)[0].trim();

    // 1. ISO YYYY-MM-DD or YYYY/MM/DD
    let m = datePart.match(/^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})$/);
    if (m) {
        const y = Number(m[1]);
        const mo = Number(m[2]);
        const d = Number(m[3]);
        if (isValidYMD(y, mo, d)) return formatYMD(y, mo, d);
    }

    // 2. DD/MM/YYYY or DD-MM-YYYY or DD.MM.YY
    m = datePart.match(/^(\d{1,2})[-/.](\d{1,2})[-/.](\d{2,4})$/);
    if (m) {
        let a = Number(m[1]);
        let b = Number(m[2]);
        let y = Number(m[3]);
        if (y < 100) y += y >= 70 ? 1900 : 2000;

        // Default DD/MM, swap to MM/DD only if b > 12 and a <= 12
        let day = a;
        let month = b;
        if (b > 12 && a <= 12) {
            month = a;
            day = b;
        }
        if (isValidYMD(y, month, day)) return formatYMD(y, month, day);
    }

    // 3. DD MMM YYYY or DD-MMM-YYYY or DD MMM YY (e.g. "05 Dec 2026", "5-Nov-26", "05 Dec, 2026")
    m = datePart.match(/^(\d{1,2})[\s,-]+([A-Za-z]{3,9})[\s,-]+(\d{2,4})$/);
    if (m) {
        const day = Number(m[1]);
        const month = MONTH_MAP[m[2].toLowerCase()];
        let y = Number(m[3]);
        if (y < 100) y += y >= 70 ? 1900 : 2000;
        if (month && isValidYMD(y, month, day)) return formatYMD(y, month, day);
    }

    // 4. MMM DD, YYYY (e.g. "Dec 05, 2026")
    m = datePart.match(/^([A-Za-z]{3,9})\s+(\d{1,2}),?\s+(\d{4})$/);
    if (m) {
        const month = MONTH_MAP[m[1].toLowerCase()];
        const day = Number(m[2]);
        const y = Number(m[3]);
        if (month && isValidYMD(y, month, day)) return formatYMD(y, month, day);
    }

    return null;
}

function isValidYMD(y, m, d) {
    if (!Number.isInteger(y) || !Number.isInteger(m) || !Number.isInteger(d)) return false;
    if (y < 1990 || y > 2100 || m < 1 || m > 12 || d < 1 || d > 31) return false;
    const dt = new Date(Date.UTC(y, m - 1, d));
    return dt.getUTCFullYear() === y && dt.getUTCMonth() === m - 1 && dt.getUTCDate() === d;
}

function formatYMD(y, m, d) {
    return `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
}

/**
 * Parse currency amount strings like "₹ 1,23,456.78 Cr", "(500.00)", "1,250.00 Dr", "-450".
 * @param {string|number} rawAmount
 * @returns {{ value: number, flag: 'cr'|'dr'|null } | null}
 */
export function parseStatementAmount(rawAmount) {
    if (rawAmount === null || rawAmount === undefined || rawAmount === '') return null;
    if (typeof rawAmount === 'number') {
        if (!Number.isFinite(rawAmount)) return null;
        return {
            value: Math.abs(Math.round(rawAmount * 100) / 100),
            flag: rawAmount < 0 ? 'dr' : null
        };
    }

    let str = String(rawAmount).trim();
    if (!str || /^[-–—]+$/.test(str)) return null;

    let flag = null;
    if (/\b(cr|credit)\b/i.test(str)) flag = 'cr';
    else if (/\b(dr|debit)\b/i.test(str)) flag = 'dr';

    const isParenNegative = /^\(.*\)$/.test(str);
    const compactSigned = str.replace(/\b(cr|dr|credit|debit|inr|rs\.?)\b/gi, '').replace(/[₹$€£\s]/g, '');
    const hasLeadingMinus = /^-/.test(compactSigned);
    const hasTrailingMinus = /-$/ .test(compactSigned) && !/^-+$/.test(compactSigned);

    // Strip currency symbols, Cr/Dr labels, parentheses, whitespace, and signs
    let cleaned = str
        .replace(/\b(cr|dr|credit|debit|inr|rs\.?)\b/gi, '')
        .replace(/[₹$€£()\s+]/g, '')
        .replace(/^-|-$/g, '');

    // Handle European decimal format (e.g., "1.234,56") vs Indian/US format ("1,23,456.78")
    if (/^\d{1,3}(\.\d{3})+(,\d{1,2})?$/.test(cleaned)) {
        cleaned = cleaned.replace(/\./g, '').replace(',', '.');
    } else {
        cleaned = cleaned.replace(/,/g, '');
    }

    if (!cleaned || !/^-?\d+(\.\d+)?$/.test(cleaned)) return null;

    const num = Math.abs(parseFloat(cleaned));
    if (!Number.isFinite(num)) return null;

    if (!flag && (isParenNegative || hasLeadingMinus || hasTrailingMinus)) {
        flag = 'dr';
    }

    return {
        value: Math.round(num * 100) / 100,
        flag
    };
}

/**
 * Known declarative bank statement profiles used to improve header matching,
 * noise-line filtering, and metadata extraction.
 */
export const BANK_PROFILES = [
    {
        id: 'hdfc-bank',
        name: 'HDFC Bank',
        sourceType: 'bank',
        dateOrder: 'dmy',
        match: (text) => (
            (/withdrawal\s*amt/i.test(text) && /deposit\s*amt/i.test(text)) ||
            (/chq\.?\s*\/?\s*ref\.?\s*no\.?/i.test(text) && /closing\s*balance/i.test(text)) ||
            (/hdfc\s*bank/i.test(text) && /statement\s*of\s*account/i.test(text))
        ),
        skipLinePatterns: [
            /^from\s*:\s*\d{1,2}[-/.]\d{1,2}[-/.]\d{2,4}/i,
            /^statement\s+of\s+account/i,
            /^page\s+no\.?\s*:/i,
            /^account\s+branch\b/i,
            /^hdfc\s+bank\s+limited\b/i,
            /^statement\s+summary\b/i,
            /^generated\s+on\b/i,
            /^registered\s+office\b/i,
            /^\*+\s*end\s+of\s+statement/i,
            /^contents\s+of\s+this\s+statement/i
        ]
    },
    {
        id: 'icici-bank',
        name: 'ICICI Bank',
        sourceType: 'bank',
        dateOrder: 'dmy',
        match: (text) => (
            (/transaction\s+remarks/i.test(text) && /withdrawal\s+amount/i.test(text)) ||
            (/icici\s+bank/i.test(text) && /deposit\s+amount/i.test(text))
        ),
        skipLinePatterns: [
            /^legends\s+for\s+transactions/i,
            /^statement\s+of\s+transactions/i
        ]
    },
    {
        id: 'sbi-bank',
        name: 'SBI',
        sourceType: 'bank',
        dateOrder: 'dmy',
        match: (text) => (
            /state\s+bank\s+of\s+india/i.test(text) ||
            (/txn\s+date/i.test(text) && /ref\s+no\.?\s*\/?\s*cheque\s+no\.?/i.test(text))
        ),
        skipLinePatterns: [
            /^account\s+summary/i,
            /^\*\*this\s+is\s+a\s+computer\s+generated/i
        ]
    },
    {
        id: 'axis-bank',
        name: 'Axis Bank',
        sourceType: 'bank',
        dateOrder: 'dmy',
        match: (text) => (
            /axis\s+bank/i.test(text) && (/tran\s+date/i.test(text) || /particulars/i.test(text))
        ),
        skipLinePatterns: [
            /^legends\s*:/i,
            /^statement\s+of\s+account/i
        ]
    }
];

const GENERIC_SKIP_LINE_PATTERNS = [
    /^page\s+\d+(\s+of\s+\d+)?$/i,
    /^page\s+no\.?\s*:/i,
    /^from\s*:\s*\d{1,2}[-/.]\d{1,2}[-/.]\d{2,4}\s+to\s*:/i,
    /^statement\s+of\s+account\b/i,
    /^statement\s+summary\b/i,
    /^date\s+(narration|particulars|description|transaction)/i,
    /^txn\s+date\s+(value\s+date|description|narration)/i,
    /^(opening|closing)\s+balance\b/i,
    /^total(\s+debit|\s+credit|\s+amount|\s*:)?$/i,
    /^\*+\s*end\s+of\s+statement/i,
    /^generated\s+(on|by)\b/i,
    /^this\s+is\s+a\s+computer[- ]generated/i
];

/**
 * Detect matching bank statement profile from sample text or header rows.
 * @param {string|Array<Array<any>>} input
 * @returns {Object|null}
 */
export function detectBankProfile(input) {
    let sampleText = '';
    if (typeof input === 'string') {
        sampleText = input.slice(0, 4000);
    } else if (Array.isArray(input)) {
        sampleText = input
            .slice(0, 40)
            .map(row => (Array.isArray(row) ? row.join(' ') : String(row || '')))
            .join(' ')
            .slice(0, 4000);
    }
    if (!sampleText) return null;

    for (const profile of BANK_PROFILES) {
        if (profile.match(sampleText)) {
            return profile;
        }
    }
    return null;
}

function isNoiseStatementLine(line, profile = null) {
    const trimmed = String(line || '').trim();
    if (!trimmed) return true;
    if (GENERIC_SKIP_LINE_PATTERNS.some(rx => rx.test(trimmed))) return true;
    if (profile?.skipLinePatterns?.some(rx => rx.test(trimmed))) return true;
    return false;
}

const COMPLETE_WORD_ENDINGS = new Set([
    'FROM', 'TO', 'BY', 'OF', 'IN', 'AT', 'ON', 'FOR', 'AND', 'OR', 'THE', 'WITH',
    'PAYMENT', 'PAY', 'SCAN', 'TRAIN', 'TICKET', 'REWARDS', 'REWARD', 'PAYOUT',
    'BIKE', 'AMOUNT', 'CASH', 'ORDER', 'BILL', 'RENT', 'SALARY', 'REFUND', 'CARD',
    'BANK', 'PRIVATE', 'LIMITED', 'LTD', 'INDIA', 'DIGITAL', 'TECH', 'FUELS', 'FUEL',
    'ELECTRICAL', 'PHARMACY', 'SUPERMARKET', 'TRANSFER', 'CREDIT', 'DEBIT', 'RECEIVED',
    'SENT', 'PAID', 'MONTHLY', 'SUBSCRIPTION', 'LOAN', 'EMI', 'INSURANCE', 'SIP',
    'DINESH', 'KUMAR', 'PANCHAYAT', 'RAJ', 'SALEM', 'SRI', 'VENKATESWARA', 'GOOGLE'
]);

/**
 * Join multi-line wrapped narration fragments while repairing mid-word wraps
 * typical of fixed-width bank PDFs (e.g. "10DEC2"+"6", "@H"+"DFCBANK", "SBIN0"+"007201", "PHO"+"NE").
 * @param {string} prevText
 * @param {string} nextText
 * @returns {string}
 */
export function joinWrappedNarration(prevText, nextText) {
    const prev = String(prevText || '').trim();
    const next = String(nextText || '').trim();
    if (!prev) return next;
    if (!next) return prev;

    const prevLastToken = (prev.split(/[\s-]+/).pop() || '').trim();
    const nextFirstToken = (next.split(/[\s-]+/)[0] || '').trim();
    const upperLast = prevLastToken.toUpperCase();

    // Case 1: Broken VPA/email domain right after or before '@' (e.g. "DATA@H" + "DFCBANK", "ISAI@OKHDFC" + "BANK", "EVIL" + "@OKICICI")
    if (
        (/@[A-Za-z0-9.]{0,12}$/.test(prev) && /^[A-Za-z0-9]/.test(next)) ||
        (/[A-Za-z0-9*]$/.test(prev) && /^@[A-Za-z0-9]/.test(next))
    ) {
        return `${prev}${next}`;
    }

    // Case 2: Broken IFSC code split across line (e.g. "SBIN0" + "007201", "YESB0" + "YBLUPI", "KV" + "BL0001187")
    if (/(?:^|-)([A-Z]{4}0)$/i.test(prev) && /^[A-Z0-9]{3,}/i.test(next)) {
        return `${prev}${next}`;
    }
    if (/(?:^|-)([A-Z]{2,3})$/i.test(prev) && /^[A-Z]{2,3}0[A-Z0-9]{3,}/i.test(next)) {
        return `${prev}${next}`;
    }

    // Case 3: Broken compact POS timestamp date (e.g. "10DEC2" + "6 20:59:30")
    if (/\b\d{1,2}[A-Za-z]{3}\d$/.test(prev) && /^\d(\s|$)/.test(next)) {
        return `${prev}${next}`;
    }

    // Case 4: Broken numeric UTR/ref split inside UPI narration (e.g. "6712" + "02234281-SCAN")
    if (/-\d{3,8}$/.test(prev) && /^\d{3,9}(?:-|$)/.test(next)) {
        return `${prev}${next}`;
    }

    // Case 5: Broken single-word ending onto a tiny trailing fragment (e.g. "PAYMENT FROM PHO" + "NE")
    if (
        prev.length >= 34 &&
        /^[A-Za-z]{1,4}$/.test(nextFirstToken) &&
        nextFirstToken === next &&
        /^[A-Za-z]{2,6}$/.test(prevLastToken) &&
        !COMPLETE_WORD_ENDINGS.has(upperLast) &&
        !['UPI', 'PAY', 'NEFT', 'IMPS', 'RTGS', 'POS', 'ATM', 'ATW', 'EMI', 'SIP', 'BY', 'TO', 'IN'].includes(upperLast)
    ) {
        return `${prev}${next}`;
    }

    // Case 6: Masked VPA split across lines (e.g. "***************" + "**********5209@HDFCBANK")
    if (/\*{3,}$/.test(prev) && /^\*/.test(next)) {
        return `${prev}${next}`;
    }

    return `${prev} ${next}`;
}

function toDisplayTitleCase(text) {
    const trimmed = String(text || '').trim().replace(/\s+/g, ' ');
    if (!trimmed) return '';
    if (trimmed === trimmed.toUpperCase() && /[A-Z]/.test(trimmed)) {
        return trimmed
            .toLowerCase()
            .replace(/\b\w/g, c => c.toUpperCase());
    }
    return trimmed;
}

/**
 * Extract structured merchant name and optional remark from noisy UPI/POS/ATW/NEFT narrations.
 * Handles HDFC, ICICI, SBI, and generic Indian/global statement formats.
 * @param {string} rawDesc
 * @returns {{ merchant: string, remark: string }}
 */
export function extractNarrationDetails(rawDesc) {
    if (!rawDesc || typeof rawDesc !== 'string') return { merchant: '', remark: '' };
    const normalized = rawDesc.trim().replace(/\s+/g, ' ');
    let desc = normalized;
    let remark = '';

    // 1. Slash-delimited UPI (e.g. UPI/DR/423819012345/SWIGGY/YESB/swiggy@okaxis)
    const upiSlash = normalized.match(/^UPI\/(?:DR|CR)?\/?\d*\/([^/]+)(?:\/|$)/i);
    if (upiSlash && upiSlash[1] && !/^\d+$/.test(upiSlash[1])) {
        desc = upiSlash[1].trim();
        return {
            merchant: toDisplayTitleCase(desc).slice(0, 65).trim(),
            remark: ''
        };
    }

    // 2. HDFC ATM Withdrawal: ATW-531209XXXXXX4495-S1DV0361-THENI
    const atwMatch = normalized.match(/^(?:ATW|NWD)-[X*\d]+-[A-Za-z0-9]+-(.+)$/i);
    if (atwMatch && atwMatch[1]) {
        const location = toDisplayTitleCase(atwMatch[1].replace(/[-_]+/g, ' ').trim());
        return {
            merchant: `ATM Withdrawal${location ? ` - ${location}` : ''}`.slice(0, 65),
            remark: normalized.slice(0, 3).toUpperCase()
        };
    }

    // 3. HDFC POS with compact timestamp: POS 531209XXXXXX4495 000000005285 10DEC26 20:59:30 SALEM SRI VENKATESWARA FUELS
    const hdfcPosMatch = normalized.match(/^POS\s+[X*\d]+\s+\d+\s+\d{1,2}[A-Za-z]{3}\d{2,4}\s+\d{1,2}:\d{2}(?::\d{2})?\s+(.+)$/i);
    if (hdfcPosMatch && hdfcPosMatch[1]) {
        return {
            merchant: toDisplayTitleCase(hdfcPosMatch[1].trim()).slice(0, 65),
            remark: 'POS'
        };
    }

    // 4. Dash-delimited UPI (e.g. HDFC: UPI-<MERCHANT>-<VPA>-<IFSC>-<UTR>-<REMARK>)
    const upiDashMatch = normalized.match(/^UPI-([^-@*]+?)\s*-(.+)$/i);
    if (upiDashMatch && upiDashMatch[1]) {
        const candidateMerchant = upiDashMatch[1].trim();
        const restPart = upiDashMatch[2].trim();
        if (candidateMerchant.length >= 2 && !/^\d+$/.test(candidateMerchant)) {
            const utrRemarkMatch = restPart.match(/(?:^|[-/])\d{10,16}-(.+)$/);
            if (utrRemarkMatch && utrRemarkMatch[1]) {
                remark = toDisplayTitleCase(utrRemarkMatch[1].replace(/[-_]+/g, ' ').trim()).slice(0, 60);
            }
            return {
                merchant: toDisplayTitleCase(candidateMerchant).slice(0, 65),
                remark
            };
        }
    }

    // 5. Generic cleanup fallback
    desc = normalized
        .replace(/^(?:UPI|IMPS|NEFT|RTGS|POS|ATM|ATW|ACH|NACH|SI|BIL|ECOM|INTL)[\s:/-]+/i, '')
        .replace(/[^\s/-]+@[a-zA-Z0-9.-]+/g, ' ')
        .replace(/\b\d{6,}\b/g, ' ')
        .replace(/\b(?:YESB|HDFC|ICIC|SBIN|UTIB|KKBK|IDFB|AXIS|OKAXIS|OKHDFCBANK|OKICICI|YBL|IBL|AXL|PAYTM|KVBL)\b/gi, ' ')
        .replace(/\b(?:IN|IND|BLR|MUM|DEL|HYD|CHE|PUN|BANGALORE|MUMBAI|DELHI|CHENNAI|GURGAON)\s*$/i, '')
        .replace(/[*#|_@]+/g, ' ')
        .replace(/[-/]{2,}/g, ' ')
        .replace(/^[\s\-/]+|[\s\-/]+$/g, '')
        .replace(/\s+/g, ' ')
        .trim();

    if (!desc || desc.length < 2) {
        desc = normalized.slice(0, 60);
    }

    return {
        merchant: toDisplayTitleCase(desc).slice(0, 65).trim(),
        remark
    };
}

/**
 * Clean noisy UPI/NEFT/IMPS/POS/ATW narration into a readable merchant/payee name.
 * @param {string} rawDesc
 * @returns {string}
 */
export function cleanMerchantName(rawDesc) {
    return extractNarrationDetails(rawDesc).merchant;
}

/**
 * Categorize a single transaction deterministically.
 * @param {string} description
 * @param {'debit'|'credit'} direction
 * @param {string} [sourceType] - 'bank' | 'credit-card' | 'auto'
 * @returns {{ category: string, targetType: 'expense'|'investment'|'income'|'ignore', confidence: 'high'|'medium'|'low', merchant: string }}
 */
export function categorizeTransaction(description, direction = 'debit', sourceType = 'auto') {
    const raw = String(description || '');
    const lower = raw.toLowerCase();
    const details = extractNarrationDetails(raw);
    const merchant = details.merchant || raw.trim() || 'Transaction';
    const remark = details.remark || '';

    // Handle credit card payment / refund nuances
    if (direction === 'credit') {
        if (sourceType === 'credit-card' && /payment|thank you|neft|imps|upi|bbps|autopay|received/i.test(lower)) {
            return {
                category: 'Card Payment & Transfers',
                targetType: 'ignore',
                confidence: 'high',
                merchant,
                remark
            };
        }
    }

    for (const rule of COMPILED_CATEGORY_RULES) {
        if (rule.direction && rule.direction !== direction) continue;
        if (rule.patterns.some(rx => rx.test(lower))) {
            // If it's a credit (e.g. Swiggy refund), treat as Refund & Cashback unless Salary/Income
            if (direction === 'credit' && rule.targetType === 'expense') {
                return {
                    category: 'Refund & Cashback',
                    targetType: 'income',
                    confidence: 'medium',
                    merchant,
                    remark
                };
            }
            return {
                category: rule.category,
                targetType: rule.targetType,
                confidence: rule.confidence,
                merchant,
                remark
            };
        }
    }

    if (direction === 'credit') {
        return {
            category: 'Salary & Income',
            targetType: 'income',
            confidence: 'low',
            merchant,
            remark
        };
    }

    return {
        category: 'Other',
        targetType: 'expense',
        confidence: 'low',
        merchant,
        remark
    };
}

/**
 * Detect header row and column indices from a 2D array of statement rows.
 * Prefers transaction date over value date and captures Chq./Ref.No. when present.
 * @param {Array<Array<any>>} rows
 * @returns {{ headerIndex: number, mapping: { date: number, valueDate: number, description: number, refNo: number, debit: number, credit: number, amount: number, type: number, balance: number } } | null}
 */
export function detectTabularColumns(rows) {
    if (!Array.isArray(rows) || rows.length === 0) return null;

    const maxScan = Math.min(rows.length, 40);
    let bestIndex = -1;
    let bestMapping = null;
    let bestScore = 0;

    for (let i = 0; i < maxScan; i++) {
        const row = rows[i];
        if (!Array.isArray(row) || row.length < 3) continue;

        const mapping = {
            date: -1,
            valueDate: -1,
            description: -1,
            refNo: -1,
            debit: -1,
            credit: -1,
            amount: -1,
            type: -1,
            balance: -1
        };
        let txnDateExplicit = false;

        row.forEach((cell, colIdx) => {
            const h = String(cell ?? '').trim().toLowerCase().replace(/\s+/g, ' ');
            if (!h) return;

            if (/\b(txn\s*date|trans\s*date|tran\s*date|transaction\s*date|posting\s*date|tx\s*date)\b/.test(h)) {
                if (!txnDateExplicit) {
                    if (mapping.date !== -1 && mapping.valueDate === -1) mapping.valueDate = mapping.date;
                    mapping.date = colIdx;
                    txnDateExplicit = true;
                }
            } else if (/\b(value\s*date|value\s*dt|val\s*date)\b/.test(h)) {
                if (mapping.valueDate === -1) mapping.valueDate = colIdx;
                if (mapping.date === -1) mapping.date = colIdx;
            } else if (mapping.date === -1 && /\bdate\b/.test(h)) {
                mapping.date = colIdx;
            } else if (mapping.refNo === -1 && /\b(chq|cheque|ref\.?\s*no|utr|reference(\s*no)?|chq\.?\s*\/?\s*ref)\b/.test(h)) {
                mapping.refNo = colIdx;
            } else if (mapping.description === -1 && /\b(narration|description|particulars|details|merchant|remarks|transaction\s*details|transaction\s*remarks)\b/.test(h)) {
                mapping.description = colIdx;
            } else if (mapping.debit === -1 && /\b(debit|withdrawal|withdrawals|dr\s*amount|dr\s*amt|debit\s*amount|withdrawal\s*amt|spent|paid\s*out)\b/.test(h)) {
                mapping.debit = colIdx;
            } else if (mapping.credit === -1 && /\b(credit|deposit|deposits|cr\s*amount|cr\s*amt|credit\s*amount|deposit\s*amt|received)\b/.test(h)) {
                mapping.credit = colIdx;
            } else if (mapping.balance === -1 && /\b(balance|closing\s*bal|closing\s*balance|running\s*bal|avail\s*bal)\b/.test(h)) {
                mapping.balance = colIdx;
            } else if (mapping.type === -1 && /^(type|dr\/cr|cr\/dr|d\/c|indicator)$/.test(h)) {
                mapping.type = colIdx;
            } else if (mapping.amount === -1 && /\b(amount|txn\s*amount|transaction\s*amount|amt)\b/.test(h)) {
                mapping.amount = colIdx;
            }
        });

        let score = 0;
        if (mapping.date !== -1) score += 3;
        if (mapping.description !== -1) score += 3;
        if (mapping.debit !== -1 || mapping.credit !== -1) score += 3;
        if (mapping.debit !== -1 && mapping.credit !== -1) score += 1;
        if (mapping.amount !== -1) score += 2;
        if (mapping.balance !== -1) score += 1;
        if (mapping.refNo !== -1) score += 1;

        if (score > bestScore && mapping.date !== -1 && (mapping.debit !== -1 || mapping.credit !== -1 || mapping.amount !== -1)) {
            bestScore = score;
            bestIndex = i;
            bestMapping = mapping;
        }
    }

    if (bestIndex === -1) return null;
    return { headerIndex: bestIndex, mapping: bestMapping };
}

/**
 * Reconcile parsed transactions against their running balance column.
 * - Detects ascending (oldest-first) vs descending (newest-first) statement order.
 * - Auto-corrects debit vs credit direction whenever running balance math proves it.
 * - Reports exact verification counts so users can trust extracted totals.
 *
 * @param {Array<Object>} transactions
 * @param {{ openingBalance?: number|null, sourceType?: string, tolerance?: number }} [options]
 * @returns {{ transactions: Array<Object>, reconciliation: { checked: number, verified: number, mismatches: number, autoCorrected: number, detectedOrder: 'ascending'|'descending'|'unknown', openingBalance: number|null, closingBalance: number|null }, closingBalance: number|null }}
 */
export function reconcileRunningBalances(transactions, options = {}) {
    if (!Array.isArray(transactions) || transactions.length === 0) {
        return {
            transactions: [],
            reconciliation: {
                checked: 0,
                verified: 0,
                mismatches: 0,
                autoCorrected: 0,
                detectedOrder: 'unknown',
                openingBalance: options.openingBalance ?? null,
                closingBalance: null
            },
            closingBalance: null
        };
    }

    const tol = options.tolerance ?? 0.05;
    const sourceType = options.sourceType || 'bank';
    const balanceIndices = [];
    transactions.forEach((tx, idx) => {
        if (typeof tx.balance === 'number' && Number.isFinite(tx.balance)) {
            balanceIndices.push(idx);
        }
    });

    if (balanceIndices.length < 2) {
        const lastBal = balanceIndices.length === 1 ? transactions[balanceIndices[0]].balance : null;
        return {
            transactions,
            reconciliation: {
                checked: 0,
                verified: 0,
                mismatches: 0,
                autoCorrected: 0,
                detectedOrder: 'unknown',
                openingBalance: options.openingBalance ?? null,
                closingBalance: lastBal
            },
            closingBalance: lastBal
        };
    }

    const scoreOrder = (ordered) => {
        let exactDirMatches = 0;
        let absAmountMatches = 0;
        for (let i = 1; i < ordered.length; i++) {
            const prev = ordered[i - 1];
            const curr = ordered[i];
            const delta = curr.balance - prev.balance;
            const amt = Number(curr.amount || 0);
            const expectedSigned = curr.direction === 'credit' ? amt : -amt;
            if (Math.abs(delta - expectedSigned) <= tol) {
                exactDirMatches++;
                absAmountMatches++;
            } else if (Math.abs(Math.abs(delta) - amt) <= tol) {
                absAmountMatches++;
            }
        }
        return { exactDirMatches, absAmountMatches };
    };

    const forwardItems = balanceIndices.map(i => transactions[i]);
    const reversedItems = [...forwardItems].reverse();
    const fwdScore = scoreOrder(forwardItems);
    const revScore = scoreOrder(reversedItems);

    const isDescending = (
        revScore.absAmountMatches > fwdScore.absAmountMatches ||
        (revScore.absAmountMatches === fwdScore.absAmountMatches && revScore.exactDirMatches > fwdScore.exactDirMatches)
    );

    const chronoIndices = isDescending ? [...balanceIndices].reverse() : [...balanceIndices];
    const updated = transactions.map(tx => ({ ...tx }));
    let checked = 0;
    let verified = 0;
    let mismatches = 0;
    let autoCorrected = 0;

    // Optionally verify row 0 against explicit openingBalance
    if (typeof options.openingBalance === 'number' && Number.isFinite(options.openingBalance)) {
        const firstIdx = chronoIndices[0];
        const firstTx = updated[firstIdx];
        const delta = firstTx.balance - options.openingBalance;
        const amt = Number(firstTx.amount || 0);
        checked++;
        if (Math.abs(delta - (-amt)) <= tol) {
            verified++;
            if (firstTx.direction !== 'debit') {
                firstTx.direction = 'debit';
                firstTx.directionAutoCorrected = true;
                autoCorrected++;
                const cat = categorizeTransaction(firstTx.rawDescription, 'debit', sourceType);
                Object.assign(firstTx, { merchant: cat.merchant, remark: cat.remark, category: cat.category, targetType: cat.targetType, confidence: cat.confidence, selected: cat.targetType !== 'ignore' });
            }
            firstTx.balanceVerified = true;
        } else if (Math.abs(delta - amt) <= tol) {
            verified++;
            if (firstTx.direction !== 'credit') {
                firstTx.direction = 'credit';
                firstTx.directionAutoCorrected = true;
                autoCorrected++;
                const cat = categorizeTransaction(firstTx.rawDescription, 'credit', sourceType);
                Object.assign(firstTx, { merchant: cat.merchant, remark: cat.remark, category: cat.category, targetType: cat.targetType, confidence: cat.confidence, selected: cat.targetType !== 'ignore' });
            }
            firstTx.balanceVerified = true;
        } else {
            mismatches++;
            firstTx.balanceVerified = false;
        }
    } else {
        updated[chronoIndices[0]].balanceVerified = null;
    }

    for (let k = 1; k < chronoIndices.length; k++) {
        const prevTx = updated[chronoIndices[k - 1]];
        const currIdx = chronoIndices[k];
        const currTx = updated[currIdx];
        const delta = Math.round((currTx.balance - prevTx.balance) * 100) / 100;
        const amt = Number(currTx.amount || 0);
        checked++;

        if (Math.abs(delta - (-amt)) <= tol) {
            verified++;
            if (currTx.direction !== 'debit') {
                currTx.direction = 'debit';
                currTx.directionAutoCorrected = true;
                autoCorrected++;
                const cat = categorizeTransaction(currTx.rawDescription, 'debit', sourceType);
                Object.assign(currTx, { merchant: cat.merchant, remark: cat.remark, category: cat.category, targetType: cat.targetType, confidence: cat.confidence, selected: cat.targetType !== 'ignore' });
            }
            currTx.balanceVerified = true;
        } else if (Math.abs(delta - amt) <= tol) {
            verified++;
            if (currTx.direction !== 'credit') {
                currTx.direction = 'credit';
                currTx.directionAutoCorrected = true;
                autoCorrected++;
                const cat = categorizeTransaction(currTx.rawDescription, 'credit', sourceType);
                Object.assign(currTx, { merchant: cat.merchant, remark: cat.remark, category: cat.category, targetType: cat.targetType, confidence: cat.confidence, selected: cat.targetType !== 'ignore' });
            }
            currTx.balanceVerified = true;
        } else {
            mismatches++;
            currTx.balanceVerified = false;
        }
    }

    const closingBalance = updated[chronoIndices[chronoIndices.length - 1]].balance;

    return {
        transactions: assignTransactionFingerprints(updated),
        reconciliation: {
            checked,
            verified,
            mismatches,
            autoCorrected,
            detectedOrder: isDescending ? 'descending' : 'ascending',
            openingBalance: options.openingBalance ?? null,
            closingBalance
        },
        closingBalance
    };
}

/**
 * Parse normalized transactions from tabular rows (CSV or Excel).
 * @param {Array<Array<any>>} rows
 * @param {{ sourceType?: 'bank'|'credit-card'|'auto', customMapping?: Object, headerIndex?: number, bankProfile?: Object|null, openingBalance?: number|null }} [options]
 * @returns {{ transactions: Array<Object>, detectedMapping: Object|null, headerIndex: number, statementType: 'bank'|'credit-card', closingBalance: number|null, bankProfile: Object|null, reconciliation: Object|null }}
 */
export function parseTabularTransactions(rows, options = {}) {
    if (!Array.isArray(rows) || rows.length === 0) {
        return { transactions: [], detectedMapping: null, headerIndex: -1, statementType: 'bank', closingBalance: null, bankProfile: null, reconciliation: null };
    }

    const bankProfile = options.bankProfile ?? detectBankProfile(rows);
    const detected = detectTabularColumns(rows);
    const mapping = options.customMapping || detected?.mapping || null;
    const headerIndex = options.customMapping
        ? (options.headerIndex ?? (detected?.headerIndex ?? 0))
        : (detected?.headerIndex ?? -1);

    if (!mapping || headerIndex < 0) {
        return { transactions: [], detectedMapping: null, headerIndex: -1, statementType: 'bank', closingBalance: null, bankProfile, reconciliation: null };
    }

    let sourceType = options.sourceType || 'auto';
    if (sourceType === 'auto') {
        const headerText = (rows[headerIndex] || []).join(' ').toLowerCase();
        sourceType = bankProfile?.sourceType || (
            (mapping.debit === -1 && mapping.credit === -1 && mapping.amount !== -1) || /card|merchant/.test(headerText)
                ? 'credit-card'
                : 'bank'
        );
    }

    const transactions = [];
    let lastBalance = null;
    let detectedOpeningBalance = options.openingBalance ?? null;

    for (let i = headerIndex + 1; i < rows.length; i++) {
        const row = rows[i];
        if (!Array.isArray(row) || row.every(c => String(c ?? '').trim() === '')) continue;

        const rawDesc = mapping.description !== -1 ? String(row[mapping.description] ?? '').trim() : '';

        if (/^(opening\s+balance|balance\s+b\/f|brought\s+forward)/i.test(rawDesc) && mapping.balance !== -1) {
            const obParsed = parseStatementAmount(row[mapping.balance]);
            if (obParsed && obParsed.value >= 0) {
                detectedOpeningBalance = obParsed.flag === 'dr' ? -obParsed.value : obParsed.value;
            }
            continue;
        }

        const dateStr = normalizeStatementDate(row[mapping.date]);
        if (!dateStr) continue;

        if (/^(opening|closing)\s+balance$/i.test(rawDesc)) continue;
        const effectiveDesc = rawDesc || (mapping.refNo !== -1 && row[mapping.refNo] ? `Ref ${String(row[mapping.refNo]).trim()}` : 'Bank Transaction');

        let amount = 0;
        let direction = 'debit';

        const debitParsed = mapping.debit !== -1 ? parseStatementAmount(row[mapping.debit]) : null;
        const creditParsed = mapping.credit !== -1 ? parseStatementAmount(row[mapping.credit]) : null;
        const singleParsed = mapping.amount !== -1 ? parseStatementAmount(row[mapping.amount]) : null;
        const typeCell = mapping.type !== -1 ? String(row[mapping.type] ?? '').trim().toLowerCase() : '';

        if (debitParsed && debitParsed.value > 0 && (!creditParsed || creditParsed.value === 0)) {
            amount = debitParsed.value;
            direction = 'debit';
        } else if (creditParsed && creditParsed.value > 0 && (!debitParsed || debitParsed.value === 0)) {
            amount = creditParsed.value;
            direction = 'credit';
        } else if (debitParsed && debitParsed.value > 0 && creditParsed && creditParsed.value > 0) {
            // Rare malformed shift where both columns got populated: pick the smaller plausible txn amount
            if (debitParsed.value <= creditParsed.value) {
                amount = debitParsed.value;
                direction = 'debit';
            } else {
                amount = creditParsed.value;
                direction = 'credit';
            }
        } else if (singleParsed && singleParsed.value > 0) {
            amount = singleParsed.value;
            if (singleParsed.flag === 'cr' || /^(cr|credit|c)$/.test(typeCell)) {
                direction = 'credit';
            } else if (singleParsed.flag === 'dr' || /^(dr|debit|d)$/.test(typeCell)) {
                direction = 'debit';
            } else {
                direction = 'debit';
            }
        } else {
            continue;
        }

        let rowBalance = null;
        if (mapping.balance !== -1) {
            const balParsed = parseStatementAmount(row[mapping.balance]);
            if (balParsed && balParsed.value >= 0) {
                rowBalance = balParsed.flag === 'dr' ? -balParsed.value : balParsed.value;
                lastBalance = rowBalance;
            }
        }

        const refNo = (mapping.refNo !== undefined && mapping.refNo !== -1)
            ? String(row[mapping.refNo] ?? '').trim()
            : '';

        const categorized = categorizeTransaction(effectiveDesc, direction, sourceType);

        const tx = {
            id: `stmt_${i}_${dateStr}`,
            date: dateStr,
            month: dateStr.slice(0, 7),
            rawDescription: effectiveDesc,
            merchant: categorized.merchant,
            remark: categorized.remark || '',
            refNo,
            balance: rowBalance,
            category: categorized.category,
            targetType: categorized.targetType,
            confidence: categorized.confidence,
            direction,
            amount,
            isDuplicate: false,
            selected: categorized.targetType !== 'ignore'
        };
        transactions.push(tx);
    }

    const withFingerprints = assignTransactionFingerprints(transactions);
    const resolvedType = sourceType === 'auto' ? 'bank' : sourceType;

    // Reconcile running balances on bank statements when 2+ balance cells are present
    const reconciled = resolvedType === 'bank'
        ? reconcileRunningBalances(withFingerprints, { openingBalance: detectedOpeningBalance, sourceType: resolvedType })
        : { transactions: withFingerprints, reconciliation: null, closingBalance: lastBalance };

    return {
        transactions: reconciled.transactions,
        detectedMapping: mapping,
        headerIndex,
        statementType: resolvedType,
        closingBalance: reconciled.closingBalance ?? lastBalance,
        bankProfile,
        reconciliation: reconciled.reconciliation
    };
}

/**
 * Parse transactions from extracted PDF text lines (bank or credit card statements).
 * Handles single-line and wrapped two-line narrations commonly output by Indian bank/card PDFs.
 *
 * Examples matched:
 * - "12/08/2026 UPI-SWIGGY-12345 450.00 24,500.00"
 * - "05 Aug 2026 AMAZON PAY INDIA 1,299.00 Dr"
 * - "05/08/2026 BBPS CREDIT CARD PAYMENT 15,000.00 Cr"
 *
 * @param {string[]} lines
 * @param {{ sourceType?: 'bank'|'credit-card'|'auto' }} [options]
 * @returns {{ transactions: Array<Object>, statementType: 'bank'|'credit-card', closingBalance: number|null }}
 */
export function parsePdfTextLines(lines, options = {}) {
    if (!Array.isArray(lines) || lines.length === 0) {
        return { transactions: [], statementType: 'bank', closingBalance: null };
    }

    const profile = options.bankProfile ?? detectBankProfile(lines.slice(0, 40).join(' '));
    const fullText = lines.slice(0, 40).join(' ').toLowerCase();
    let sourceType = options.sourceType || 'auto';
    if (sourceType === 'auto') {
        sourceType = profile?.sourceType || (
            /(credit\s*card|statement\s*summary|minimum\s*amount\s*due|total\s*amount\s*due|credit\s*limit)/.test(fullText)
                ? 'credit-card'
                : 'bank'
        );
    }

    const dateStartRegex = /^(?:\d{1,4}\s+)?(\d{1,2}[-/.]\d{1,2}[-/.]\d{2,4}|\d{4}[-/.]\d{1,2}[-/.]\d{1,2}|\d{1,2}[\s-][A-Za-z]{3,9}[\s-]\d{2,4})\b\s*(.*)$/;
    // Prefer amounts with decimal point or Cr/Dr/currency prefix; avoid peeling long 10-18 digit integer ref numbers
    const trailingAmountRegex = /(?:^|\s)((?:₹|rs\.?|inr)?\s*[-+(]?(?:\d[\d,]*\.\d{1,2}|\d{1,3}(?:,\d{2,3})+(?:\.\d{1,2})?|\d{1,7})\)?(?:\s*(?:cr|dr))?)\s*$/i;
    const trailingDateRegex = /(?:^|\s)(\d{1,2}[-/.]\d{1,2}[-/.]\d{2,4}|\d{4}[-/.]\d{1,2}[-/.]\d{1,2})\s*$/;
    const trailingRefRegex = /(?:^|\s)(0{4,}\d{3,}|\d{10,18})\s*$/;

    // Merge continuation lines onto the preceding dated line, skipping page banners & footers
    const mergedLines = [];
    for (const rawLine of lines) {
        const line = String(rawLine || '').trim().replace(/\s+/g, ' ');
        if (!line || isNoiseStatementLine(line, profile)) continue;
        if (dateStartRegex.test(line)) {
            mergedLines.push(line);
        } else if (mergedLines.length > 0) {
            const prevHasAmount = trailingAmountRegex.test(mergedLines[mergedLines.length - 1]);
            if (!prevHasAmount || !trailingAmountRegex.test(line)) {
                mergedLines[mergedLines.length - 1] = joinWrappedNarration(mergedLines[mergedLines.length - 1], line);
            }
        }
    }

    const transactions = [];
    let lastBalance = null;
    let detectedOpeningBalance = null;

    mergedLines.forEach((line, idx) => {
        const dm = line.match(dateStartRegex);
        if (!dm) return;

        const dateStr = normalizeStatementDate(dm[1]);
        if (!dateStr) return;

        let rest = dm[2].trim();
        // Skip optional second date (Value Date) at start of rest
        const secondDate = rest.match(dateStartRegex);
        if (secondDate && normalizeStatementDate(secondDate[1])) {
            rest = secondDate[2].trim();
        }

        // Peel up to 3 trailing numeric tokens (e.g., [Amount, Balance] or [Debit, Credit, Balance])
        const trailingTokens = [];
        let working = rest;
        for (let k = 0; k < 3; k++) {
            const am = working.match(trailingAmountRegex);
            if (!am) break;
            const parsed = parseStatementAmount(am[1]);
            if (!parsed) break;
            trailingTokens.unshift({ raw: am[1].trim(), ...parsed });
            working = working.slice(0, am.index).trim();
        }

        if (trailingTokens.length === 0) return;

        // Peel optional mid-row Value Date & Chq./Ref.No. (e.g. HDFC flat lines: "... 0000488687401334 11/12/26")
        let refNo = '';
        const midDate = working.match(trailingDateRegex);
        if (midDate && normalizeStatementDate(midDate[1])) {
            working = working.slice(0, midDate.index).trim();
            const midRef = working.match(trailingRefRegex);
            if (midRef) {
                refNo = midRef[1].trim();
                working = working.slice(0, midRef.index).trim();
            }
        }

        const rawDesc = working.trim() || (refNo ? `Ref ${refNo}` : 'Bank Transaction');
        if (/^(opening\s+balance|balance\s+b\/f|brought\s+forward)/i.test(rawDesc)) {
            detectedOpeningBalance = trailingTokens[trailingTokens.length - 1].value;
            return;
        }
        if (/^(closing|carried\s+forward)/i.test(rawDesc)) return;

        let amountToken = trailingTokens[0];
        let direction = 'debit';
        let rowBalance = null;

        if (sourceType === 'bank' && trailingTokens.length >= 2) {
            // Usually [TxnAmount, RunningBalance] or [Debit, Credit, RunningBalance]
            const balanceCand = trailingTokens[trailingTokens.length - 1];
            if (balanceCand.value >= 0) {
                rowBalance = balanceCand.flag === 'dr' ? -balanceCand.value : balanceCand.value;
                lastBalance = rowBalance;
            }

            if (trailingTokens.length === 3) {
                if (trailingTokens[0].value > 0 && trailingTokens[1].value === 0) {
                    amountToken = trailingTokens[0];
                    direction = 'debit';
                } else if (trailingTokens[1].value > 0 && trailingTokens[0].value === 0) {
                    amountToken = trailingTokens[1];
                    direction = 'credit';
                } else {
                    amountToken = trailingTokens[0];
                    direction = amountToken.flag === 'cr' ? 'credit' : 'debit';
                }
            } else {
                amountToken = trailingTokens[0];
                direction = amountToken.flag === 'cr' ? 'credit' : 'debit';
            }
        } else {
            // Credit card statement: typically 1 trailing token (e.g., "1,299.00" or "1,299.00 Cr")
            amountToken = trailingTokens[trailingTokens.length - 1];
            direction = amountToken.flag === 'cr' ? 'credit' : 'debit';
        }

        if (!amountToken || amountToken.value <= 0) return;

        // Heuristic: if bank line didn't carry Cr/Dr flag, check narration for credit indicators
        if (direction === 'debit' && !amountToken.flag && /\b(neft[\s-]*cr|rtgs[\s-]*cr|salary|refund|cashback|rewards?\s*payout|interest\s*cr|credit\s*by)\b/i.test(rawDesc)) {
            direction = 'credit';
        }

        const categorized = categorizeTransaction(rawDesc, direction, sourceType);

        transactions.push({
            id: `pdf_${idx}_${dateStr}`,
            date: dateStr,
            month: dateStr.slice(0, 7),
            rawDescription: rawDesc,
            merchant: categorized.merchant,
            remark: categorized.remark || '',
            refNo,
            balance: rowBalance,
            category: categorized.category,
            targetType: categorized.targetType,
            confidence: categorized.confidence,
            direction,
            amount: amountToken.value,
            isDuplicate: false,
            selected: categorized.targetType !== 'ignore'
        });
    });

    const withFingerprints = assignTransactionFingerprints(transactions);
    const reconciled = sourceType === 'bank'
        ? reconcileRunningBalances(withFingerprints, { openingBalance: detectedOpeningBalance, sourceType })
        : { transactions: withFingerprints, reconciliation: null, closingBalance: lastBalance };

    return {
        transactions: reconciled.transactions,
        statementType: sourceType,
        closingBalance: reconciled.closingBalance ?? lastBalance,
        bankProfile: profile,
        reconciliation: reconciled.reconciliation,
        extractionMode: 'lines'
    };
}

const DECIMAL_AMOUNT_TOKEN_RE = /^\(?-?(?:₹|rs\.?|inr)?\s*\d[\d,]*\.\d{2}\)?(?:\s*(?:cr|dr))?$/i;

/**
 * Group raw PDF.js text items into visual rows while preserving adjusted X/XEnd coordinates
 * and merging fragmented touching numeric/date tokens (e.g. "450." + "61", "10/12" + "/26").
 * @param {Array<{ str: string, transform: number[], width?: number }>} items
 * @param {number} [yTolerance=3.5]
 * @returns {Array<{ y: number, items: Array<{ text: string, x: number, xEnd: number, y: number, width: number }> }>}
 */
function splitPackedPdfItem(it) {
    const rawStr = it.str;
    const rawX = Number(it.transform[4]) || 0;
    const y = Number(it.transform[5]) || 0;
    const rawWidth = Number(it.width);
    const fullWidth = Number.isFinite(rawWidth) && rawWidth > 0 ? rawWidth : rawStr.length * 4.5;
    const charW = rawStr.length > 0 ? fullWidth / rawStr.length : 0;

    // Split items where PDF.js packed multiple columns into one string separated by 2+ spaces
    const chunks = [];
    const multiSpaceRe = /\S(?:.*?\S)?(?=\s{2,}|$)/g;
    let match;
    if (/\s{2,}/.test(rawStr.trim())) {
        while ((match = multiSpaceRe.exec(rawStr)) !== null) {
            const text = match[0].trim();
            if (!text) continue;
            const x = rawX + match.index * charW;
            const width = Math.max(0.5, match[0].length * charW);
            chunks.push({ text, x, xEnd: x + width, y, width });
        }
    }

    if (chunks.length > 0) return chunks;

    const text = rawStr.trim();
    const leadSpaces = rawStr.length - rawStr.trimStart().length;
    const trailSpaces = rawStr.length - rawStr.trimEnd().length;
    const x = rawX + leadSpaces * charW;
    const width = Math.max(0.5, fullWidth - (leadSpaces + trailSpaces) * charW);
    return [{ text, x, xEnd: x + width, y, width }];
}

function groupPdfItemsIntoRows(items, yTolerance = 3.5) {
    if (!Array.isArray(items) || items.length === 0) return [];

    const validItems = [];
    for (const it of items) {
        if (!it || typeof it.str !== 'string' || it.str.trim() === '' || !Array.isArray(it.transform)) continue;
        validItems.push(...splitPackedPdfItem(it));
    }

    if (validItems.length === 0) return [];

    validItems.sort((a, b) => {
        if (Math.abs(a.y - b.y) <= yTolerance) {
            return a.x - b.x;
        }
        return b.y - a.y;
    });

    const rows = [];
    for (const item of validItems) {
        const lastRow = rows[rows.length - 1];
        if (lastRow && Math.abs(lastRow.y - item.y) <= yTolerance) {
            lastRow.items.push(item);
        } else {
            rows.push({ y: item.y, items: [item] });
        }
    }

    // Sort left-to-right and stitch touching split numeric/date fragments (e.g. "444," + "847.71", "10/12" + "/26")
    return rows.map(row => {
        row.items.sort((a, b) => a.x - b.x);
        const merged = [];
        for (const it of row.items) {
            const prev = merged[merged.length - 1];
            const gap = prev ? it.x - prev.xEnd : Infinity;
            const isTouchingNumSplit = prev && gap >= -2 && gap <= 1.8 && (
                (/^\d[\d,]*[.,]$/.test(prev.text) && /^\d/.test(it.text)) ||
                (/^\d{1,2}[-/.]\d{1,2}[-/.]?$/.test(prev.text) && /^[-/.]?\d{1,4}$/.test(it.text))
            );
            if (isTouchingNumSplit) {
                prev.text = `${prev.text}${it.text}`;
                prev.xEnd = Math.max(prev.xEnd, it.xEnd);
                prev.width = prev.xEnd - prev.x;
            } else {
                merged.push({ ...it });
            }
        }
        return { y: row.y, items: merged };
    });
}

/**
 * Classify a single PDF header label into a canonical column role.
 * @param {string} label
 * @returns {'date'|'valueDate'|'description'|'refNo'|'debit'|'credit'|'amount'|'type'|'balance'|null}
 */
function classifyHeaderLabel(label) {
    const h = String(label || '').trim().toLowerCase().replace(/\s+/g, ' ');
    if (!h) return null;
    const compact = h.replace(/[^a-z0-9/]/g, '');
    if (/\b(txn\s*date|trans\s*date|tran\s*date|transaction\s*date|posting\s*date|post\s*date|tx\s*date)\b/.test(h)) return 'date';
    if (/\b(value\s*date|value\s*dt|val\s*date|val\s*dt)\b/.test(h)) return 'valueDate';
    if (/^date$/.test(h)) return 'date';
    if (/\b(chq|cheque|ref\.?\s*no|utr|reference(\s*no)?|chq\.?\s*\/?\s*ref)\b/.test(h) || /chq\/refno/.test(compact)) return 'refNo';
    if (/\b(narration|description|particulars|details|merchant|remarks|transaction\s*details|transaction\s*remarks)\b/.test(h)) return 'description';
    if (/\b(withdrawal|withdrawals|withdrwl|debit|debits|dr\.?\s*amt|dr\.?\s*amount|withdrawal\s*amt|debit\s*amount|spent|paid\s*out)\b/.test(h) || /^dr\.?$/.test(h)) return 'debit';
    if (/\b(deposit|deposits|credit|credits|cr\.?\s*amt|cr\.?\s*amount|deposit\s*amt|credit\s*amount|received|paid\s*in)\b/.test(h) || /^cr\.?$/.test(h)) return 'credit';
    if (/\b(closing\s*balance|closing\s*bal|running\s*bal|avail\s*bal|balance|bal\.?)\b/.test(h)) return 'balance';
    if (/^(type|dr\/cr|cr\/dr|d\/c|indicator)$/.test(h)) return 'type';
    if (/\b(txn\s*amount|transaction\s*amount|amount|amt\.?)\b/.test(h)) return 'amount';
    return null;
}

/**
 * Group horizontally close header tokens into column anchors (e.g. "Withdrawal" + "Amt." -> one column).
 * Handles 1- to 4-line stacked PDF headers (including vertically centered single labels like "Date").
 */
function detectPdfColumnLayout(rows) {
    const maxScan = Math.min(rows.length, 120);
    let bestLayout = null;
    let bestScore = 0;

    const tryBuildColumns = (headerItems) => {
        const sorted = [...headerItems].sort((a, b) => a.x - b.x);
        const clusters = [];
        for (const item of sorted) {
            const prev = clusters[clusters.length - 1];
            const hGap = prev ? item.x - prev.xEnd : Infinity;
            const overlapsX = prev && item.x <= prev.xEnd + 6 && item.xEnd >= prev.xStart - 6;
            const prevRole = prev ? classifyHeaderLabel(prev.label) : null;
            const itemRole = classifyHeaderLabel(item.text);
            const isStackedDiffLine = overlapsX && Math.abs(item.y - prev.y) > 0.5;
            const distinctKnownSameLine = prev && Math.abs(item.y - prev.y) <= 0.5 && prevRole !== null && itemRole !== null && prevRole !== itemRole;
            const sameRole = prev && classifyHeaderLabel(`${prev.label} ${item.text}`) !== null && itemRole === null;
            if (prev && !distinctKnownSameLine && ((hGap >= -6 && hGap <= 6) || isStackedDiffLine || (sameRole && hGap <= 18))) {
                prev.label = `${prev.label} ${item.text}`.replace(/\s+/g, ' ').trim();
                prev.xStart = Math.min(prev.xStart, item.x);
                prev.xEnd = Math.max(prev.xEnd, item.xEnd);
                prev.y = Math.min(prev.y, item.y);
            } else {
                clusters.push({
                    label: item.text,
                    xStart: item.x,
                    xEnd: item.xEnd,
                    y: item.y
                });
            }
        }

        const matchedCols = [];
        for (const cl of clusters) {
            const role = classifyHeaderLabel(cl.label);
            if (role) {
                matchedCols.push({ ...cl, role });
            }
        }

        const roles = new Set(matchedCols.map(c => c.role));
        const hasDate = roles.has('date') || roles.has('valueDate');
        const hasAmt = roles.has('debit') || roles.has('credit') || roles.has('amount');
        if (!hasDate || !hasAmt || matchedCols.length < 3) return null;

        let score = matchedCols.length * 2;
        if (roles.has('date')) score += 3;
        if (roles.has('description')) score += 3;
        if (roles.has('debit') && roles.has('credit')) score += 4;
        if (roles.has('balance')) score += 2;
        if (roles.has('refNo')) score += 2;

        // If only valueDate existed, promote it to date
        if (!roles.has('date') && roles.has('valueDate')) {
            const vd = matchedCols.find(c => c.role === 'valueDate');
            if (vd) vd.role = 'date';
        }

        matchedCols.sort((a, b) => a.xStart - b.xStart);
        const columns = buildColumnsWithBounds(matchedCols);
        return { columns, score };
    };

    for (let i = 0; i < maxScan; i++) {
        // Ignore banner lines like "From : 01/12/2026 To : 20/12/2026"
        const lineText = rows[i].items.map(it => it.text).join(' ');
        if (/^from\s*:/i.test(lineText.trim())) continue;

        const single = tryBuildColumns(rows[i].items);
        if (single && single.score > bestScore) {
            bestScore = single.score;
            bestLayout = { headerRowIndex: i, headerRowsConsumed: 1, columns: single.columns };
        }
        // Try 2- to 4-row stacked header band (handles vertically-centered single labels alongside wrapped 2-line headers)
        const stackedItems = [...rows[i].items];
        let consumed = 1;
        for (let k = 1; k <= 3 && i + k < maxScan; k++) {
            const nextRow = rows[i + k];
            if (Math.abs(rows[i].y - nextRow.y) > 28) break;
            if (nextRow.items.some(it => normalizeStatementDate(it.text) !== null || DECIMAL_AMOUNT_TOKEN_RE.test(it.text))) break;
            stackedItems.push(...nextRow.items);
            consumed = k + 1;
            const stacked = tryBuildColumns(stackedItems);
            if (stacked && stacked.score > bestScore + 1) {
                bestScore = stacked.score;
                bestLayout = { headerRowIndex: i, headerRowsConsumed: consumed, columns: stacked.columns };
            }
        }
    }

    return bestLayout;
}

function buildColumnsWithBounds(matchedCols) {
    const sorted = [...matchedCols].sort((a, b) => a.xStart - b.xStart);
    return sorted.map((col, idx) => {
        const prev = sorted[idx - 1];
        const next = sorted[idx + 1];

        let minX = -Infinity;
        if (prev) {
            if (prev.role === 'description') {
                minX = col.xStart - 6;
            } else {
                minX = (prev.xEnd + col.xStart) / 2;
            }
        }

        let maxX = Infinity;
        if (next) {
            if (col.role === 'description') {
                maxX = next.xStart - 6;
            } else {
                maxX = (col.xEnd + next.xStart) / 2;
            }
        }

        return {
            index: idx,
            role: col.role,
            label: col.label,
            xStart: col.xStart,
            xEnd: col.xEnd,
            minX,
            maxX
        };
    });
}

/**
 * Cluster 1D numeric coordinates (e.g. right-edge xEnd of decimal amounts) into column anchors.
 */
function clusterByX(items, getVal, tolerance = 10) {
    const sorted = [...items].sort((a, b) => getVal(a) - getVal(b));
    const clusters = [];
    for (const item of sorted) {
        const v = getVal(item);
        const last = clusters[clusters.length - 1];
        if (last && Math.abs(v - last.center) <= tolerance) {
            last.items.push(item);
            last.center = last.items.reduce((s, it) => s + getVal(it), 0) / last.items.length;
            last.minXStart = Math.min(last.minXStart, item.x);
            last.maxXEnd = Math.max(last.maxXEnd, item.xEnd);
            last.count = last.items.length;
        } else {
            clusters.push({
                center: v,
                minXStart: item.x,
                maxXEnd: item.xEnd,
                items: [item],
                count: 1
            });
        }
    }
    return clusters;
}

/**
 * Refine header-detected numeric column boundaries using actual right-edge xEnd clusters
 * from decimal currency amounts across all pages (handles misaligned or centered PDF headers).
 */
function refineNumericColumnsFromData(columns, groupedPages, headerPageIdx, headerRowEnd) {
    const numericRoles = new Set(['debit', 'credit', 'amount', 'balance']);
    const numericCols = columns.filter(c => numericRoles.has(c.role));
    if (numericCols.length < 2) return { columns, numericClusterCenters: [] };

    const leftCutoff = Math.max(
        0,
        ...columns.filter(c => !numericRoles.has(c.role) && c.role !== 'description').map(c => c.xEnd + 2),
        columns.find(c => c.role === 'description')?.xStart ?? 0
    );

    const amountItems = [];
    for (let p = headerPageIdx; p < groupedPages.length; p++) {
        const rows = groupedPages[p];
        const startR = p === headerPageIdx ? headerRowEnd : 0;
        for (let r = startR; r < rows.length; r++) {
            const hasDateOnRow = rows[r].items.some(it => normalizeStatementDate(it.text) !== null);
            if (!hasDateOnRow) continue;
            for (const it of rows[r].items) {
                if (DECIMAL_AMOUNT_TOKEN_RE.test(it.text) && it.x >= leftCutoff - 15) {
                    amountItems.push(it);
                }
            }
        }
    }

    if (amountItems.length < 2) return { columns, numericClusterCenters: [] };

    const clusters = clusterByX(amountItems, it => it.xEnd, 12);
    const centers = clusters.map(c => Math.round(c.center));

    // Only apply cluster override when cluster count cleanly matches numeric column count (e.g. Debit, Credit, Balance)
    if (clusters.length === numericCols.length) {
        const updated = columns.map(c => ({ ...c }));
        const numIndices = updated
            .map((c, idx) => (numericRoles.has(c.role) ? idx : -1))
            .filter(idx => idx !== -1);

        numIndices.forEach((colIdx, k) => {
            const cl = clusters[k];
            updated[colIdx].xEnd = cl.center;
            updated[colIdx].xStart = Math.min(updated[colIdx].xStart, cl.minXStart);
        });

        for (let k = 0; k < numIndices.length; k++) {
            const idx = numIndices[k];
            const prevCl = k > 0 ? clusters[k - 1] : null;
            const currCl = clusters[k];
            const nextCl = k + 1 < numIndices.length ? clusters[k + 1] : null;

            if (prevCl) {
                const boundary = prevCl.maxXEnd < currCl.minXStart
                    ? (prevCl.maxXEnd + currCl.minXStart) / 2
                    : (prevCl.center + currCl.center) / 2;
                updated[idx].minX = boundary;
            } else {
                const prevNonNum = updated[idx - 1];
                if (prevNonNum) {
                    const boundary = prevNonNum.xEnd < currCl.minXStart
                        ? (prevNonNum.xEnd + currCl.minXStart) / 2
                        : currCl.minXStart - 8;
                    updated[idx].minX = boundary;
                    updated[idx - 1].maxX = boundary;
                }
            }
            if (nextCl) {
                const boundary = currCl.maxXEnd < nextCl.minXStart
                    ? (currCl.maxXEnd + nextCl.minXStart) / 2
                    : (currCl.center + nextCl.center) / 2;
                updated[idx].maxX = boundary;
            } else {
                updated[idx].maxX = Infinity;
            }
        }
        return { columns: updated, numericClusterCenters: centers };
    }

    return { columns, numericClusterCenters: centers };
}

/**
 * Fallback column inference directly from data coordinates when a PDF omits recognizable headers
 * (e.g., cropped page 2+, image/vector header, or unusual bank label wording).
 */
function inferColumnsFromDataClusters(groupedPages) {
    const datedRows = [];
    for (const rows of groupedPages) {
        for (const row of rows) {
            const firstItem = row.items[0];
            if (!firstItem || normalizeStatementDate(firstItem.text) === null) continue;
            const amtItems = row.items.filter(it => DECIMAL_AMOUNT_TOKEN_RE.test(it.text));
            if (amtItems.length >= 1) {
                datedRows.push({ row, dateItem: firstItem, amtItems });
            }
        }
    }

    if (datedRows.length < 2) return null;

    const allAmtItems = datedRows.flatMap(d => d.amtItems);
    const amtClusters = clusterByX(allAmtItems, it => it.xEnd, 14);
    if (amtClusters.length < 1 || amtClusters.length > 3) return null;

    const dateXStart = Math.min(...datedRows.map(d => d.dateItem.x));
    const dateXEnd = Math.max(...datedRows.map(d => d.dateItem.xEnd));
    const firstAmtLeft = amtClusters[0].minXStart;

    const cols = [
        { role: 'date', label: 'Date', xStart: dateXStart, xEnd: dateXEnd },
        { role: 'description', label: 'Narration', xStart: dateXEnd + 4, xEnd: Math.max(dateXEnd + 40, firstAmtLeft - 10) }
    ];

    if (amtClusters.length === 3) {
        cols.push(
            { role: 'debit', label: 'Withdrawal Amt.', xStart: amtClusters[0].minXStart, xEnd: amtClusters[0].center },
            { role: 'credit', label: 'Deposit Amt.', xStart: amtClusters[1].minXStart, xEnd: amtClusters[1].center },
            { role: 'balance', label: 'Closing Balance', xStart: amtClusters[2].minXStart, xEnd: amtClusters[2].center }
        );
    } else if (amtClusters.length === 2) {
        cols.push(
            { role: 'amount', label: 'Amount', xStart: amtClusters[0].minXStart, xEnd: amtClusters[0].center },
            { role: 'balance', label: 'Closing Balance', xStart: amtClusters[1].minXStart, xEnd: amtClusters[1].center }
        );
    } else {
        cols.push(
            { role: 'amount', label: 'Amount', xStart: amtClusters[0].minXStart, xEnd: amtClusters[0].center }
        );
    }

    const columns = buildColumnsWithBounds(cols);
    // Use exact data cluster boundaries between numeric columns
    const numIdxs = columns
        .map((c, idx) => (['debit', 'credit', 'amount', 'balance'].includes(c.role) ? idx : -1))
        .filter(idx => idx !== -1);
    for (let k = 0; k < numIdxs.length - 1; k++) {
        const leftCl = amtClusters[k];
        const rightCl = amtClusters[k + 1];
        const boundary = leftCl.maxXEnd < rightCl.minXStart
            ? (leftCl.maxXEnd + rightCl.minXStart) / 2
            : (leftCl.center + rightCl.center) / 2;
        columns[numIdxs[k]].maxX = boundary;
        columns[numIdxs[k + 1]].minX = boundary;
    }

    return {
        headerRowIndex: 0,
        headerRowsConsumed: 0,
        columns,
        numericClusterCenters: amtClusters.map(c => Math.round(c.center))
    };
}

function assignItemToColumn(item, columns) {
    const itemMid = (item.x + item.xEnd) / 2;
    for (const col of columns) {
        if (col.role === 'date' || col.role === 'description') {
            if (item.x >= col.minX && item.x < col.maxX) return col.index;
        } else if (col.role === 'debit' || col.role === 'credit' || col.role === 'amount' || col.role === 'balance') {
            if (item.xEnd >= col.minX && item.xEnd < col.maxX) return col.index;
        } else if (itemMid >= col.minX && itemMid < col.maxX) {
            return col.index;
        }
    }

    let bestIdx = 0;
    let bestDist = Infinity;
    for (const col of columns) {
        const isNum = col.role === 'debit' || col.role === 'credit' || col.role === 'amount' || col.role === 'balance';
        const anchor = isNum ? col.xEnd : col.xStart;
        const dist = Math.abs((isNum ? item.xEnd : item.x) - anchor);
        if (dist < bestDist) {
            bestDist = dist;
            bestIdx = col.index;
        }
    }
    return bestIdx;
}

/**
 * Extract structured transactions from multi-page PDF.js textContent items using X-coordinate column bucketing.
 * - Handles 1- to 4-line stacked PDF column headers & scans up to 120 rows per page.
 * - Refines Debit/Credit/Balance column boundaries using actual right-edge xEnd clusters from decimal amounts.
 * - Carries detected column boundaries across continuation pages that omit repeated headers.
 * - Recovers split-Y rows (e.g. vertically centered date vs amount) and repairs mid-word wrapped narrations.
 * - Falls back to data-driven X-cluster inference if headers are missing, then flat line parsing as a last resort.
 *
 * @param {Array<Array<{ str: string, transform: number[], width?: number }>>} pagesItems
 * @param {{ sourceType?: 'bank'|'credit-card'|'auto', yTolerance?: number }} [options]
 * @returns {{ transactions: Array<Object>, statementType: 'bank'|'credit-card', closingBalance: number|null, bankProfile: Object|null, reconciliation: Object|null, extractionMode: 'columns'|'data-clusters'|'lines' }}
 */
export function parsePdfPagesWithColumns(pagesItems, options = {}) {
    if (!Array.isArray(pagesItems) || pagesItems.length === 0) {
        return {
            transactions: [],
            statementType: 'bank',
            closingBalance: null,
            bankProfile: null,
            reconciliation: null,
            extractionMode: 'lines'
        };
    }

    const yTolerance = options.yTolerance ?? 3.5;
    const groupedPages = pagesItems.map(items => groupPdfItemsIntoRows(items, yTolerance));

    const firstLines = groupedPages
        .slice(0, 2)
        .flatMap(rows => rows.slice(0, 60).map(r => r.items.map(i => i.text).join(' ')));
    const bankProfile = detectBankProfile(firstLines.join(' '));

    let activeLayout = null;
    let headerPageIdx = -1;
    let extractionMode = 'columns';

    for (let p = 0; p < groupedPages.length; p++) {
        const found = detectPdfColumnLayout(groupedPages[p]);
        if (found) {
            activeLayout = found;
            headerPageIdx = p;
            break;
        }
    }

    if (activeLayout) {
        const refined = refineNumericColumnsFromData(
            activeLayout.columns,
            groupedPages,
            headerPageIdx,
            activeLayout.headerRowIndex + activeLayout.headerRowsConsumed
        );
        activeLayout = { ...activeLayout, columns: refined.columns };
    } else {
        const inferred = inferColumnsFromDataClusters(groupedPages);
        if (inferred) {
            activeLayout = inferred;
            headerPageIdx = 0;
            extractionMode = 'data-clusters';
        } else {
            const flatLines = pagesItems.flatMap(items => reconstructPdfLines(items, yTolerance));
            return parsePdfTextLines(flatLines, { ...options, bankProfile });
        }
    }

    const { columns } = activeLayout;
    const roleIdx = {};
    columns.forEach(col => {
        if (roleIdx[col.role] === undefined) roleIdx[col.role] = col.index;
    });

    const tableRows = [columns.map(c => c.label)];
    let currentRow = null;
    let pendingDateCells = null;
    let pendingDateGap = 0;
    let openingBalance = null;

    const flushCurrentRow = () => {
        if (currentRow && currentRow.some(c => c !== '')) {
            tableRows.push(currentRow);
        }
        currentRow = null;
    };

    for (let p = headerPageIdx; p < groupedPages.length; p++) {
        const rows = groupedPages[p];
        const startRow = p === headerPageIdx
            ? activeLayout.headerRowIndex + activeLayout.headerRowsConsumed
            : 0;

        for (let r = startRow; r < rows.length; r++) {
            const fullLine = rows[r].items.map(i => i.text).join(' ').replace(/\s+/g, ' ').trim();
            if (!fullLine) continue;

            // Capture explicit opening balance if present before skipping it
            if (/^(opening\s+balance|balance\s+b\/f|brought\s+forward)/i.test(fullLine)) {
                const lastAmtItem = [...rows[r].items].reverse().find(it => DECIMAL_AMOUNT_TOKEN_RE.test(it.text));
                const obParsed = lastAmtItem ? parseStatementAmount(lastAmtItem.text) : null;
                if (obParsed && obParsed.value >= 0) {
                    openingBalance = obParsed.flag === 'dr' ? -obParsed.value : obParsed.value;
                }
                continue;
            }

            if (isNoiseStatementLine(fullLine, bankProfile)) {
                continue;
            }

            // Skip repeated table header rows on continuation pages
            if (p > headerPageIdx && classifyHeaderLabel(rows[r].items[0]?.text) === 'date' && rows[r].items.some(i => ['debit', 'credit', 'balance', 'description'].includes(classifyHeaderLabel(i.text)))) {
                continue;
            }

            const cells = new Array(columns.length).fill('');
            for (const item of rows[r].items) {
                const colIdx = assignItemToColumn(item, columns);
                cells[colIdx] = cells[colIdx] ? `${cells[colIdx]} ${item.text}`.trim() : item.text;
            }

            const rawDateCell = roleIdx.date !== undefined ? cells[roleIdx.date] : '';
            let parsedDate = normalizeStatementDate(rawDateCell);
            // Safety net: if PDF.js merged Date + Narration with a single space in the Date column (e.g. "10/12/26 POS FUEL")
            if (!parsedDate && rawDateCell) {
                const leadDateMatch = rawDateCell.match(/^(\d{1,2}[-/.]\d{1,2}[-/.]\d{2,4}|\d{4}[-/.]\d{1,2}[-/.]\d{1,2}|\d{1,2}[\s-][A-Za-z]{3,9}[\s-]\d{2,4})\s+(.+)$/);
                if (leadDateMatch) {
                    const candidateDate = normalizeStatementDate(leadDateMatch[1]);
                    if (candidateDate) {
                        parsedDate = candidateDate;
                        cells[roleIdx.date] = leadDateMatch[1].trim();
                        if (roleIdx.description !== undefined) {
                            cells[roleIdx.description] = `${leadDateMatch[2].trim()} ${cells[roleIdx.description] || ''}`.trim();
                        }
                    }
                }
            }
            const hasAmount = (
                (roleIdx.debit !== undefined && parseStatementAmount(cells[roleIdx.debit])?.value > 0) ||
                (roleIdx.credit !== undefined && parseStatementAmount(cells[roleIdx.credit])?.value > 0) ||
                (roleIdx.amount !== undefined && parseStatementAmount(cells[roleIdx.amount])?.value > 0)
            );
            const hasBalance = roleIdx.balance !== undefined && parseStatementAmount(cells[roleIdx.balance]) !== null;

            if (parsedDate && (hasAmount || hasBalance)) {
                flushCurrentRow();
                pendingDateCells = null;
                pendingDateGap = 0;
                currentRow = cells;
            } else if (parsedDate && !hasAmount && !hasBalance) {
                // Split-Y row: Date appeared slightly above/below its Amount/Balance line
                flushCurrentRow();
                pendingDateCells = cells;
                pendingDateGap = 0;
            } else if (!parsedDate && (hasAmount || hasBalance) && pendingDateCells) {
                // Merge amount/balance line with pendingDateCells
                const merged = [...pendingDateCells];
                for (let c = 0; c < columns.length; c++) {
                    if (!cells[c]) continue;
                    if (c === roleIdx.description && merged[c]) {
                        merged[c] = joinWrappedNarration(merged[c], cells[c]);
                    } else if (!merged[c]) {
                        merged[c] = cells[c];
                    } else {
                        merged[c] = `${merged[c]} ${cells[c]}`.trim();
                    }
                }
                pendingDateCells = null;
                pendingDateGap = 0;
                currentRow = merged;
            } else if (!parsedDate && !hasAmount && !hasBalance) {
                if (pendingDateCells && pendingDateGap < 3) {
                    pendingDateGap++;
                    if (roleIdx.description !== undefined && cells[roleIdx.description]) {
                        pendingDateCells[roleIdx.description] = joinWrappedNarration(
                            pendingDateCells[roleIdx.description],
                            cells[roleIdx.description]
                        );
                    }
                    if (roleIdx.refNo !== undefined && cells[roleIdx.refNo]) {
                        pendingDateCells[roleIdx.refNo] = `${pendingDateCells[roleIdx.refNo]}${cells[roleIdx.refNo]}`.trim();
                    }
                } else if (currentRow) {
                    // Continuation line for wrapped Narration (also works seamlessly across page breaks)
                    if (roleIdx.description !== undefined && cells[roleIdx.description]) {
                        currentRow[roleIdx.description] = joinWrappedNarration(
                            currentRow[roleIdx.description],
                            cells[roleIdx.description]
                        );
                    }
                    if (roleIdx.refNo !== undefined && cells[roleIdx.refNo]) {
                        currentRow[roleIdx.refNo] = `${currentRow[roleIdx.refNo]}${cells[roleIdx.refNo]}`.trim();
                    }
                }
            }
        }
    }
    flushCurrentRow();

    const parsed = parseTabularTransactions(tableRows, {
        sourceType: options.sourceType || 'auto',
        bankProfile,
        openingBalance
    });

    if (parsed.transactions.length === 0) {
        const flatLines = pagesItems.flatMap(items => reconstructPdfLines(items, yTolerance));
        return parsePdfTextLines(flatLines, { ...options, bankProfile });
    }

    return {
        transactions: parsed.transactions,
        statementType: parsed.statementType,
        closingBalance: parsed.closingBalance,
        bankProfile: parsed.bankProfile || bankProfile,
        reconciliation: parsed.reconciliation,
        extractionMode
    };
}

/**
 * Reconstruct sorted text lines from PDF.js textContent items using Y/X coordinates.
 * @param {Array<{ str: string, transform: number[] }>} items
 * @param {number} [yTolerance=3]
 * @returns {string[]}
 */
export function reconstructPdfLines(items, yTolerance = 3) {
    if (!Array.isArray(items) || items.length === 0) return [];

    const validItems = items
        .filter(it => it && typeof it.str === 'string' && it.str.trim() !== '' && Array.isArray(it.transform))
        .map(it => ({
            text: it.str,
            x: Number(it.transform[4]) || 0,
            y: Number(it.transform[5]) || 0
        }));

    if (validItems.length === 0) return [];

    // Sort top-to-bottom (higher Y first in PDF coordinate space), then left-to-right
    validItems.sort((a, b) => {
        if (Math.abs(a.y - b.y) <= yTolerance) {
            return a.x - b.x;
        }
        return b.y - a.y;
    });

    const rows = [];
    for (const item of validItems) {
        const lastRow = rows[rows.length - 1];
        if (lastRow && Math.abs(lastRow.y - item.y) <= yTolerance) {
            lastRow.items.push(item);
        } else {
            rows.push({ y: item.y, items: [item] });
        }
    }

    return rows.map(row => {
        row.items.sort((a, b) => a.x - b.x);
        return row.items.map(i => i.text.trim()).join(' ').replace(/\s+/g, ' ').trim();
    }).filter(Boolean);
}

/**
 * Compute a deterministic dual-FNV1a fingerprint for a parsed transaction.
 * @param {{ date?: string, direction?: string, amount?: number, rawDescription?: string, merchant?: string }} tx
 * @param {number} [occurrence=0]
 * @returns {string}
 */
export function computeTransactionFingerprint(tx, occurrence = 0) {
    const date = String(tx?.date || '').trim();
    const direction = String(tx?.direction || 'debit').trim().toLowerCase();
    const amount = Number(tx?.amount || 0).toFixed(2);
    const desc = String(tx?.rawDescription || tx?.merchant || '')
        .toLowerCase()
        .replace(/\s+/g, ' ')
        .trim();
    const canonical = `${date}|${direction}|${amount}|${desc}`;

    let h1 = 0x811c9dc5;
    let h2 = 0x9e3779b9;
    for (let i = 0; i < canonical.length; i++) {
        const ch = canonical.charCodeAt(i);
        h1 ^= ch;
        h1 = Math.imul(h1, 0x01000193) >>> 0;
        h2 ^= (ch + i) & 0xff;
        h2 = Math.imul(h2, 0x85ebca6b) >>> 0;
    }
    return `imp_${h1.toString(16).padStart(8, '0')}${h2.toString(16).padStart(8, '0')}_${occurrence}`;
}

/**
 * Assign unique deterministic fingerprints to parsed transactions (handling identical same-day rows via occurrence counter).
 * @param {Array<Object>} transactions
 * @returns {Array<Object>}
 */
export function assignTransactionFingerprints(transactions) {
    if (!Array.isArray(transactions)) return [];
    const seenBaseCounts = new Map();

    return transactions.map(tx => {
        const baseKey = `${tx.date || ''}|${tx.direction || 'debit'}|${Number(tx.amount || 0).toFixed(2)}|${String(tx.rawDescription || tx.merchant || '').toLowerCase().replace(/\s+/g, ' ').trim()}`;
        const occurrence = seenBaseCounts.get(baseKey) || 0;
        seenBaseCounts.set(baseKey, occurrence + 1);
        return {
            ...tx,
            fingerprint: computeTransactionFingerprint(tx, occurrence)
        };
    });
}

function getDaysBetweenDates(dateA, dateB) {
    if (!dateA || !dateB) return Infinity;
    const normA = normalizeStatementDate(dateA);
    const normB = normalizeStatementDate(dateB);
    if (!normA || !normB) return Infinity;
    const msA = Date.parse(`${normA}T00:00:00Z`);
    const msB = Date.parse(`${normB}T00:00:00Z`);
    if (Number.isNaN(msA) || Number.isNaN(msB)) return Infinity;
    return Math.abs(msA - msB) / 86400000;
}

const NAME_STOPWORDS = new Set(['order', 'payment', 'india', 'private', 'limited', 'ltd', 'pvt', 'store', 'online', 'the', 'and', 'for', 'from', 'via']);

function extractMeaningfulTokens(name) {
    return String(name || '')
        .toLowerCase()
        .replace(/[^a-z0-9\s]/g, ' ')
        .split(/\s+/)
        .filter(tok => tok.length >= 3 && !NAME_STOPWORDS.has(tok) && !/^\d+$/.test(tok));
}

function areMerchantNamesSimilar(nameA, nameB) {
    const a = String(nameA || '').toLowerCase().replace(/\s+/g, ' ').trim();
    const b = String(nameB || '').toLowerCase().replace(/\s+/g, ' ').trim();
    if (!a || !b) return false;
    if (a === b || a.includes(b) || b.includes(a)) return true;

    const tokensA = extractMeaningfulTokens(a);
    const tokensB = new Set(extractMeaningfulTokens(b));
    if (tokensA.length === 0 || tokensB.size === 0) return false;
    return tokensA.some(tok => tokensB.has(tok));
}

/**
 * Mark potential duplicate transactions against existing financeData (expenses, categories, income).
 * Uses exact `importFingerprint` matching first, then tight date-proximity + merchant-name matching
 * for manually entered records.
 *
 * @param {Array<Object>} transactions
 * @param {Object} financeData
 * @returns {Array<Object>}
 */
export function markDuplicateTransactions(transactions, financeData = {}) {
    if (!Array.isArray(transactions)) return [];

    const existingExpenses = Object.values(financeData.expenses || {});
    const existingCategories = Object.values(financeData.categories || {});
    const existingIncome = financeData.income || {};

    // Collect known fingerprints with their recorded amounts so exact re-imports also verify amount
    const expenseFingerprints = new Map();
    existingExpenses.forEach(exp => {
        if (!exp?.importFingerprint) return;
        const amounts = [];
        if (exp.balances && typeof exp.balances === 'object') {
            Object.values(exp.balances).forEach(v => {
                const n = Number(v);
                if (Number.isFinite(n)) amounts.push(n);
            });
        }
        const ob = Number(exp.outstandingBalance);
        if (Number.isFinite(ob)) amounts.push(ob);
        expenseFingerprints.set(exp.importFingerprint, amounts);
    });

    const investmentFingerprints = new Map();
    existingCategories.forEach(cat => {
        Object.values(cat?.items || {}).forEach(item => {
            if (!item?.importFingerprint) return;
            const amt = Number(item.amount);
            investmentFingerprints.set(item.importFingerprint, Number.isFinite(amt) ? amt : null);
        });
    });

    const amountsMatch = (a, b) => Math.abs(Number(a) - Number(b)) <= 0.01;

    const withFingerprints = transactions.every(t => Boolean(t.fingerprint))
        ? transactions
        : assignTransactionFingerprints(transactions);

    return withFingerprints.map(tx => {
        const txMonth = tx.month || (tx.date ? tx.date.slice(0, 7) : '');
        const txMerchant = tx.merchant || '';
        const txRaw = tx.rawDescription || '';

        let isDuplicate = false;
        let duplicateReason = '';
        let amountMatchWarning = '';

        const txRefNo = typeof tx.refNo === 'string' && tx.refNo.trim().length >= 8 && !/^0+$/.test(tx.refNo.trim())
            ? tx.refNo.trim()
            : '';

        if (tx.targetType === 'expense') {
            if (tx.fingerprint && expenseFingerprints.has(tx.fingerprint)) {
                const fpAmounts = expenseFingerprints.get(tx.fingerprint);
                if (fpAmounts.length === 0 || fpAmounts.some(a => amountsMatch(a, tx.amount))) {
                    isDuplicate = true;
                    duplicateReason = 'Exact match (fingerprint + amount)';
                }
            }
            if (!isDuplicate && txRefNo) {
                const refMatch = existingExpenses.some(exp => {
                    if (!exp || exp.deletedMonths?.[txMonth]) return false;
                    if (typeof exp.notes !== 'string' || !exp.notes.includes(`Ref: ${txRefNo}`)) return false;
                    const expAmt = Number(exp.balances?.[txMonth] ?? exp.outstandingBalance ?? 0);
                    return amountsMatch(expAmt, tx.amount);
                });
                if (refMatch) {
                    isDuplicate = true;
                    duplicateReason = 'Same Ref No. + amount';
                }
            }
            if (!isDuplicate) {
                const exactManualMatch = existingExpenses.some(exp => {
                    if (!exp || exp.deletedMonths?.[txMonth]) return false;
                    // Skip records that carry a different import fingerprint (e.g. a distinct second swipe)
                    if (exp.importFingerprint && exp.importFingerprint !== tx.fingerprint) return false;

                    const hasMonthEntry = (exp.balances && exp.balances[txMonth] !== undefined) || exp.createdMonth === txMonth;
                    if (!hasMonthEntry && exp.expenseDate?.slice(0, 7) !== txMonth) return false;

                    const expAmt = Number(exp.balances?.[txMonth] ?? exp.outstandingBalance ?? 0);
                    if (!amountsMatch(expAmt, tx.amount)) return false;

                    const nameMatches = areMerchantNamesSimilar(txMerchant, exp.name) ||
                        areMerchantNamesSimilar(txRaw, exp.name) ||
                        (exp.notes && areMerchantNamesSimilar(txMerchant, exp.notes));
                    if (!nameMatches) return false;

                    if (exp.expenseDate) {
                        return getDaysBetweenDates(tx.date, exp.expenseDate) <= 3;
                    }
                    return true;
                });
                if (exactManualMatch) {
                    isDuplicate = true;
                    duplicateReason = 'Same amount, merchant & date';
                } else {
                    // Soft warning (keeps row selected): same exact amount within ±3 days on a differently named expense
                    const softExp = existingExpenses.find(exp => {
                        if (!exp || exp.deletedMonths?.[txMonth]) return false;
                        if (exp.importFingerprint && exp.importFingerprint !== tx.fingerprint) return false;
                        const hasMonthEntry = (exp.balances && exp.balances[txMonth] !== undefined) || exp.createdMonth === txMonth;
                        if (!hasMonthEntry && exp.expenseDate?.slice(0, 7) !== txMonth) return false;
                        const expAmt = Number(exp.balances?.[txMonth] ?? exp.outstandingBalance ?? 0);
                        if (!amountsMatch(expAmt, tx.amount)) return false;
                        return exp.expenseDate ? getDaysBetweenDates(tx.date, exp.expenseDate) <= 3 : false;
                    });
                    if (softExp) {
                        amountMatchWarning = `Same amount as "${softExp.name}" (${softExp.expenseDate})`;
                    }
                }
            }
        } else if (tx.targetType === 'investment') {
            if (tx.fingerprint && investmentFingerprints.has(tx.fingerprint)) {
                const fpAmt = investmentFingerprints.get(tx.fingerprint);
                if (fpAmt === null || amountsMatch(fpAmt, tx.amount)) {
                    isDuplicate = true;
                    duplicateReason = 'Exact match (fingerprint + amount)';
                }
            }
            if (!isDuplicate && txRefNo) {
                const refMatch = existingCategories.some(cat =>
                    Object.values(cat?.items || {}).some(item => {
                        if (!item || item.month !== txMonth) return false;
                        if (typeof item.notes !== 'string' || !item.notes.includes(`Ref: ${txRefNo}`)) return false;
                        return amountsMatch(item.amount || 0, tx.amount);
                    })
                );
                if (refMatch) {
                    isDuplicate = true;
                    duplicateReason = 'Same Ref No. + amount';
                }
            }
            if (!isDuplicate) {
                const exactManualMatch = existingCategories.some(cat => {
                    const items = Object.values(cat?.items || {});
                    return items.some(item => {
                        if (!item || item.month !== txMonth) return false;
                        if (item.importFingerprint && item.importFingerprint !== tx.fingerprint) return false;

                        const itemAmt = Number(item.amount || 0);
                        if (!amountsMatch(itemAmt, tx.amount)) return false;

                        const nameMatches = areMerchantNamesSimilar(txMerchant, item.name) ||
                            areMerchantNamesSimilar(txRaw, item.name);
                        if (!nameMatches) return false;

                        // If item.date is an explicit non-1st-of-month date, verify proximity within ±3 days
                        if (item.date && !item.date.endsWith('-01') && tx.date) {
                            return getDaysBetweenDates(tx.date, item.date) <= 3;
                        }
                        return true;
                    });
                });
                if (exactManualMatch) {
                    isDuplicate = true;
                    duplicateReason = 'Same amount, merchant & date';
                }
            }
        } else if (tx.targetType === 'income') {
            const monthInc = existingIncome[txMonth];
            if (tx.fingerprint && monthInc?.importedFingerprints?.[tx.fingerprint]) {
                isDuplicate = true;
                duplicateReason = 'Exact match (fingerprint + amount)';
            }
        }

        const nextSelected = tx.userToggled
            ? tx.selected
            : (isDuplicate ? false : tx.targetType !== 'ignore');

        return {
            ...tx,
            isDuplicate,
            duplicateReason,
            amountMatchWarning,
            selected: nextSelected
        };
    });
}
